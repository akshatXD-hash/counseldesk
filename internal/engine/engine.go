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

func (e *Engine) logFailure(f Failure) {
	e.mu.Lock()
	e.failures = append(e.failures, f)
	e.mu.Unlock()
}

func (e *Engine) Failures() []Failure {
	e.mu.Lock()
	defer e.mu.Unlock()
	return append([]Failure(nil), e.failures...)
}
