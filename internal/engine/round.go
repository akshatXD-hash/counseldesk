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
	Running   State = "RUNNING"
	Completed State = "COMPLETED"
	Failed    State = "FAILED"
	Cancelled State = "CANCELLED"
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
	return append([]ports.Result(nil), r.results[offset:end]...)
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
