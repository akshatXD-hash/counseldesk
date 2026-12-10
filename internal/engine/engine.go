package engine

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"os-engine/internal/idem"
	"os-engine/internal/ports"
	"os-engine/internal/retry"
	"os-engine/internal/seatlock"
)

type Config struct {
	Workers      int
	QueueSize    int
	Attempts     int
	Backoff      time.Duration
	JobTimeout   time.Duration
	RoundTimeout time.Duration
}

func DefaultConfig() Config {
	return Config{
		Workers:      8,
		QueueSize:    64,
		Attempts:     3,
		Backoff:      20 * time.Millisecond,
		JobTimeout:   5 * time.Second,
		RoundTimeout: 5 * time.Minute,
	}
}

type Failure struct {
	StudentID string `json:"studentId"`
	Round     int    `json:"round"`
	Attempts  int    `json:"attempts"`
	Error     string `json:"error"`
}

type Engine struct {
	cfg     Config
	planner ports.Planner
	store   ports.Store
	loader  ports.RoundLoader
	locks   *seatlock.Locker
	allocs  *idem.Cache[ports.Result]
	moves   *idem.Cache[bool]

	mu       sync.Mutex
	rounds   map[int]*Round
	failures []Failure
}

func New(cfg Config, p ports.Planner, s ports.Store) *Engine {
	cfg.Workers = max(cfg.Workers, 1)
	cfg.QueueSize = max(cfg.QueueSize, 1)
	cfg.Attempts = max(cfg.Attempts, 1)
	return &Engine{
		cfg:     cfg,
		planner: p,
		store:   s,
		locks:   seatlock.New(),
		allocs:  idem.New[ports.Result](),
		moves:   idem.New[bool](),
		rounds:  make(map[int]*Round),
	}
}

func (e *Engine) SetRoundLoader(l ports.RoundLoader) {
	e.mu.Lock()
	e.loader = l
	e.mu.Unlock()
}

func (e *Engine) logFailure(f Failure) {
	e.mu.Lock()
	e.failures = append(e.failures, f)
	e.mu.Unlock()
}

func (e *Engine) Failures() []Failure {
	e.mu.Lock()
	defer e.mu.Unlock()
	out := make([]Failure, len(e.failures))
	copy(out, e.failures)
	return out
}

func (e *Engine) Allocate(ctx context.Context, round int, studentID string, pool ports.PoolID) (ports.Result, error) {
	res, _, err := e.allocate(ctx, round, studentID, pool)
	return res, err
}

func (e *Engine) allocate(ctx context.Context, round int, id string, pool ports.PoolID) (ports.Result, int, error) {
	key := fmt.Sprintf("%s:%d", id, round)
	req := ports.Request{StudentID: id, Round: round, RequestID: "e2-" + key, ProposedPool: pool}
	var pools []ports.PoolID
	if pool != "" {
		pools = []ports.PoolID{pool}
	}

	var tries int
	res, _, err := e.allocs.Do(ctx, key, func() (ports.Result, error) {
		var r ports.Result
		var err error
		tries, err = e.withLocks(ctx, pools, func(ctx context.Context) error {
			var perr error
			r, perr = e.process(ctx, req)
			return perr
		})
		return r, err
	})
	return res, tries, err
}

func (e *Engine) process(ctx context.Context, req ports.Request) (ports.Result, error) {
	res, err := e.store.ProcessStudent(ctx, req)
	if errors.Is(err, ports.ErrStale) {
		req.ProposedPool = ""
		return e.store.ProcessStudent(ctx, req)
	}
	return res, err
}

func (e *Engine) withLocks(ctx context.Context, pools []ports.PoolID, fn func(context.Context) error) (int, error) {
	return retry.Do(ctx, e.cfg.Attempts, e.cfg.Backoff, retryable, func() error {
		ctx, cancel := context.WithTimeout(ctx, e.cfg.JobTimeout)
		defer cancel()
		unlock, err := e.locks.Lock(ctx, pools...)
		if err != nil {
			return err
		}
		defer unlock()
		return fn(ctx)
	})
}

func retryable(err error) bool {
	return errors.Is(err, ports.ErrTransient) ||
		errors.Is(err, ports.ErrRankOrder) ||
		errors.Is(err, context.DeadlineExceeded)
}

func (e *Engine) Release(ctx context.Context, r ports.SeatRequest) error {
	key := fmt.Sprintf("%s:%d:release", r.StudentID, r.Round)
	r.RequestID = "e2-" + key
	_, _, err := e.moves.Do(ctx, key, func() (bool, error) {
		_, err := e.withLocks(ctx, []ports.PoolID{r.PoolID}, func(ctx context.Context) error {
			return e.store.Release(ctx, r)
		})
		return err == nil, err
	})
	return err
}

func (e *Engine) Upgrade(ctx context.Context, r ports.UpgradeRequest) (bool, error) {
	key := fmt.Sprintf("%s:%d:upgrade", r.StudentID, r.Round)
	r.RequestID = "e2-" + key
	ok, _, err := e.moves.Do(ctx, key, func() (bool, error) {
		var upgraded bool
		_, err := e.withLocks(ctx, []ports.PoolID{r.OldPool, r.NewPool}, func(ctx context.Context) error {
			var uerr error
			upgraded, uerr = e.store.Upgrade(ctx, r)
			return uerr
		})
		return upgraded, err
	})
	return ok, err
}
