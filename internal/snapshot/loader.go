package snapshot

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"sync"

	"os-engine/internal/clients/httpx"
	"os-engine/internal/ports"
)

type SnapshotSource interface {
	FetchSnapshot(ctx context.Context, round int) (json.RawMessage, error)
	PendingStudents(ctx context.Context, round int) ([]ports.Job, error)
}

type ContextSink interface {
	ports.Planner
	LoadContext(ctx context.Context, round int, payload any) error
}

type Loader struct {
	source SnapshotSource
	sink   ContextSink

	mu       sync.Mutex
	e3Loaded map[int]bool
}

func NewLoader(source SnapshotSource, sink ContextSink) *Loader {
	return &Loader{
		source:   source,
		sink:     sink,
		e3Loaded: make(map[int]bool),
	}
}

func (l *Loader) LoadRound(ctx context.Context, round int) error {
	raw, err := l.source.FetchSnapshot(ctx, round)
	if err != nil {
		var se *httpx.StatusError
		if errors.As(err, &se) && se.StatusCode == http.StatusNotFound {
			l.setLoaded(round, false)
			return nil
		}
		return err
	}
	if err := l.sink.LoadContext(ctx, round, raw); err != nil {
		l.setLoaded(round, false)
		return nil
	}
	l.setLoaded(round, true)
	return nil
}

func (l *Loader) RoundJobs(ctx context.Context, round int) ([]ports.Job, error) {
	if l.isLoaded(round) {
		jobs, err := l.sink.RoundJobs(ctx, round)
		if err == nil {
			return jobs, nil
		}
	}
	return l.source.PendingStudents(ctx, round)
}

func (l *Loader) Propose(ctx context.Context, j ports.Job) (ports.PoolID, error) {
	if !l.isLoaded(j.Round) {
		return "", nil
	}
	return l.sink.Propose(ctx, j)
}

func (l *Loader) setLoaded(round int, v bool) {
	l.mu.Lock()
	l.e3Loaded[round] = v
	l.mu.Unlock()
}

func (l *Loader) isLoaded(round int) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.e3Loaded[round]
}
