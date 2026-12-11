package snapshot

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"

	"os-engine/internal/clients/httpx"
	"os-engine/internal/ports"
)

type fakeSource struct {
	snap    json.RawMessage
	snapErr error
	pending []ports.Job
}

func (f *fakeSource) FetchSnapshot(context.Context, int) (json.RawMessage, error) {
	return f.snap, f.snapErr
}

func (f *fakeSource) PendingStudents(context.Context, int) ([]ports.Job, error) {
	return f.pending, nil
}

type fakeSink struct {
	jobs []ports.Job
	pool ports.PoolID
}

func (f *fakeSink) LoadContext(context.Context, int, any) error { return nil }
func (f *fakeSink) RoundJobs(context.Context, int) ([]ports.Job, error) {
	return f.jobs, nil
}
func (f *fakeSink) Propose(context.Context, ports.Job) (ports.PoolID, error) {
	return f.pool, nil
}

func TestLoaderWithSnapshotAndFallback(t *testing.T) {
	ctx := context.Background()

	src := &fakeSource{
		snap:    json.RawMessage(`{"roundId":"1"}`),
		pending: []ports.Job{{Rank: 1, StudentID: "FALLBACK"}},
	}
	sink := &fakeSink{
		jobs: []ports.Job{{Rank: 1, StudentID: "E3_JOB", Round: 1}},
		pool: "CS",
	}

	loader := NewLoader(src, sink)
	if err := loader.LoadRound(ctx, 1); err != nil {
		t.Fatalf("LoadRound: %v", err)
	}
	jobs, err := loader.RoundJobs(ctx, 1)
	if err != nil || len(jobs) != 1 || jobs[0].StudentID != "E3_JOB" {
		t.Fatalf("expected E3 jobs, got %+v (%v)", jobs, err)
	}
	pool, err := loader.Propose(ctx, jobs[0])
	if err != nil || pool != "CS" {
		t.Fatalf("expected CS, got %q (%v)", pool, err)
	}

	src.snapErr = &httpx.StatusError{StatusCode: http.StatusNotFound}
	if err := loader.LoadRound(ctx, 2); err != nil {
		t.Fatalf("LoadRound fallback: %v", err)
	}
	jobs, err = loader.RoundJobs(ctx, 2)
	if err != nil || len(jobs) != 1 || jobs[0].StudentID != "FALLBACK" {
		t.Fatalf("expected fallback jobs, got %+v (%v)", jobs, err)
	}
	pool, err = loader.Propose(ctx, ports.Job{Round: 2, StudentID: "FALLBACK"})
	if err != nil || pool != "" {
		t.Fatalf("expected empty proposal on fallback, got %q (%v)", pool, err)
	}
}
