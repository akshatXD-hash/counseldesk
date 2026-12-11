package engine

import (
	"context"
	"errors"
	"sort"
	"sync"

	"os-engine/internal/ports"
	"os-engine/internal/retry"
)

type State string

const (
	NotStarted State = "NOT_STARTED"
	Running    State = "RUNNING"
	Completed  State = "COMPLETED"
	Failed     State = "FAILED"
	Cancelled  State = "CANCELLED"
)

var (
	ErrBadRound    = errors.New("round must be 1, 2 or 3")
	ErrBusy        = errors.New("another round is running")
	ErrOutOfOrder  = errors.New("previous round is not completed")
	ErrAlreadyDone = errors.New("round already completed")
)

type Status struct {
	Round       int    `json:"round"`
	State       State  `json:"state"`
	Total       int    `json:"total"`
	Processed   int    `json:"processed"`
	Allotted    int    `json:"allotted"`
	Unallocated int    `json:"unallocated"`
	Failed      int    `json:"failed"`
	QueueDepth  int    `json:"queueDepth"`
	Error       string `json:"error,omitempty"`
}

type Round struct {
	number int
	cancel context.CancelFunc
	done   chan struct{}

	mu      sync.Mutex
	st      Status
	queue   chan item
	results []ports.Result
}

type item struct {
	idx  int
	job  ports.Job
	pool ports.PoolID
}

func (r *Round) Status() Status {
	r.mu.Lock()
	defer r.mu.Unlock()
	st := r.st
	st.QueueDepth = len(r.queue)
	return st
}

func (r *Round) Wait()   { <-r.done }
func (r *Round) Cancel() { r.cancel() }

func (r *Round) Results(offset, limit int) []ports.Result {
	r.mu.Lock()
	defer r.mu.Unlock()
	offset = min(max(offset, 0), len(r.results))
	end := min(offset+max(limit, 0), len(r.results))
	out := make([]ports.Result, end-offset)
	copy(out, r.results[offset:end])
	return out
}

func (r *Round) record(res ports.Result) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.results = append(r.results, res)
	r.st.Processed++
	switch res.Outcome {
	case ports.Allotted:
		r.st.Allotted++
	case ports.Unallocated:
		r.st.Unallocated++
	default:
		r.st.Failed++
	}
}

func (r *Round) finish(s State, err error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.st.State = s
	if err != nil {
		r.st.Error = err.Error()
	}
}

func (e *Engine) Round(n int) *Round {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.rounds[n]
}

func (e *Engine) AllRoundStatuses() []Status {
	e.mu.Lock()
	defer e.mu.Unlock()
	out := make([]Status, 0, 3)
	for n := 1; n <= 3; n++ {
		if r := e.rounds[n]; r != nil {
			out = append(out, r.Status())
		} else {
			out = append(out, Status{Round: n, State: NotStarted})
		}
	}
	return out
}

func (e *Engine) StartRound(n int) (*Round, error) {
	if n < 1 || n > 3 {
		return nil, ErrBadRound
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	for _, r := range e.rounds {
		if r.Status().State == Running {
			return nil, ErrBusy
		}
	}
	if old := e.rounds[n]; old != nil && old.Status().State == Completed {
		return nil, ErrAlreadyDone
	}
	if n > 1 {
		if prev := e.rounds[n-1]; prev == nil || prev.Status().State != Completed {
			return nil, ErrOutOfOrder
		}
	}

	ctx, cancel := context.WithTimeout(context.Background(), e.cfg.RoundTimeout)
	r := &Round{number: n, cancel: cancel, done: make(chan struct{})}
	r.st = Status{Round: n, State: Running}
	e.rounds[n] = r
	go func() {
		defer cancel()
		defer close(r.done)
		e.run(ctx, r, n)
	}()
	return r, nil
}

func (e *Engine) propose(ctx context.Context, j ports.Job) ports.PoolID {
	var pool ports.PoolID
	_, err := retry.Do(ctx, e.cfg.Attempts, e.cfg.Backoff, retryable, func() error {
		ctx, cancel := context.WithTimeout(ctx, e.cfg.JobTimeout)
		defer cancel()
		var err error
		pool, err = e.planner.Propose(ctx, j)
		return err
	})
	if err != nil {
		return ""
	}
	return pool
}

func (e *Engine) run(ctx context.Context, r *Round, n int) {
	e.mu.Lock()
	loader := e.loader
	e.mu.Unlock()
	if loader != nil {
		if err := loader.LoadRound(ctx, n); err != nil {
			r.finish(Failed, err)
			return
		}
	}
	jobs, err := e.planner.RoundJobs(ctx, n)
	if err != nil {
		r.finish(Failed, err)
		return
	}
	for i := range jobs {
		jobs[i].Round = n
	}
	sort.SliceStable(jobs, func(i, j int) bool {
		if jobs[i].Rank != jobs[j].Rank {
			return jobs[i].Rank < jobs[j].Rank
		}
		if jobs[i].Sequence != 0 && jobs[j].Sequence != 0 {
			return jobs[i].Sequence < jobs[j].Sequence
		}
		return false
	})

	queue := make(chan item, e.cfg.QueueSize)
	ready := make(chan item, e.cfg.QueueSize)
	r.mu.Lock()
	r.st.Total = len(jobs)
	r.queue = queue
	r.mu.Unlock()

	go func() {
		defer close(queue)
		for i, j := range jobs {
			select {
			case queue <- item{idx: i, job: j}:
			case <-ctx.Done():
				return
			}
		}
	}()

	var wg sync.WaitGroup
	for w := 0; w < e.cfg.Workers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for it := range queue {
				it.pool = e.propose(ctx, it.job)
				select {
				case ready <- it:
				case <-ctx.Done():
					return
				}
			}
		}()
	}
	go func() { wg.Wait(); close(ready) }()

	pending := make(map[int]item)
	next := 0
loop:
	for it := range ready {
		pending[it.idx] = it
		for {
			p, ok := pending[next]
			if !ok {
				break
			}
			delete(pending, next)
			if !e.commit(ctx, r, p) {
				break loop
			}
			next++
		}
	}

	switch {
	case next == len(jobs):
		r.finish(Completed, nil)
	case errors.Is(ctx.Err(), context.DeadlineExceeded):
		r.finish(Failed, errors.New("round timed out"))
	default:
		r.finish(Cancelled, nil)
	}
}

func (e *Engine) commit(ctx context.Context, r *Round, it item) bool {
	res, tries, err := e.allocate(ctx, r.number, it.job.StudentID, it.pool)
	if err != nil {
		if ctx.Err() != nil {
			return false
		}
		res = ports.Result{StudentID: it.job.StudentID, Outcome: ports.Failed}
		e.logFailure(Failure{
			StudentID: it.job.StudentID,
			Round:     r.number,
			Attempts:  tries,
			Error:     err.Error(),
		})
	}
	r.record(res)
	return true
}
