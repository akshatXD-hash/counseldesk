package engine

import (
	"context"
	"math/rand"
	"sync/atomic"
	"testing"
	"time"

	"os-engine/internal/fakes"
	"os-engine/internal/ports"
)

type instrumentedPlanner struct {
	*fakes.Planner
	proposeOrder []string
	active       int64
	maxActive    int64
	block        chan struct{}
}

func (p *instrumentedPlanner) Propose(ctx context.Context, j ports.Job) (ports.PoolID, error) {
	curr := atomic.AddInt64(&p.active, 1)
	defer atomic.AddInt64(&p.active, -1)

	for {
		maxA := atomic.LoadInt64(&p.maxActive)
		if curr <= maxA || atomic.CompareAndSwapInt64(&p.maxActive, maxA, curr) {
			break
		}
	}

	if p.block != nil {
		select {
		case <-p.block:
		case <-ctx.Done():
			return "", ctx.Err()
		}
	}

	res, err := p.Planner.Propose(ctx, j)
	if err == nil {
		p.proposeOrder = append(p.proposeOrder, j.StudentID)
	}
	return res, err
}

func TestRoundCommitsInRankOrder(t *testing.T) {
	store := fakes.NewStore(map[ports.PoolID]int{
		"CS": 30,
		"EE": 30,
		"ME": 30,
	})
	store.AddStudents(80, 42)

	basePlanner := fakes.NewPlanner(store)
	r := rand.New(rand.NewSource(99))
	for _, j := range store.Jobs() {
		delay := time.Duration(r.Intn(15)) * time.Millisecond
		basePlanner.SetDelay(j.StudentID, delay)
	}

	planner := &instrumentedPlanner{Planner: basePlanner}
	cfg := DefaultConfig()
	cfg.Workers = 8
	cfg.QueueSize = 16
	eng := New(cfg, planner, store)

	round, err := eng.StartRound(1)
	if err != nil {
		t.Fatalf("start round: %v", err)
	}
	round.Wait()

	st := round.Status()
	if st.State != Completed {
		t.Fatalf("round state = %s, want %s (err: %s)", st.State, Completed, st.Error)
	}

	order := store.Order()
	if len(order) != 80 {
		t.Fatalf("processed %d students, want 80", len(order))
	}

	for i := 1; i < len(order); i++ {
		if order[i] < order[i-1] {
			t.Fatalf("store committed out of rank order at %d: %s after %s", i, order[i], order[i-1])
		}
	}

	outOfOrderFinishers := 0
	for i := 1; i < len(planner.proposeOrder); i++ {
		if planner.proposeOrder[i] < planner.proposeOrder[i-1] {
			outOfOrderFinishers++
		}
	}
	if outOfOrderFinishers == 0 {
		t.Fatalf("expected workers to finish proposals out of order, but they finished in order")
	}

	if oversold := store.Oversold(); len(oversold) > 0 {
		t.Fatalf("oversold pools: %v", oversold)
	}
}

func TestWorkerPoolAndQueueAreBounded(t *testing.T) {
	store := fakes.NewStore(map[ports.PoolID]int{"CS": 50})
	store.AddStudents(20, 1)

	basePlanner := fakes.NewPlanner(store)
	block := make(chan struct{})
	planner := &instrumentedPlanner{
		Planner: basePlanner,
		block:   block,
	}

	cfg := DefaultConfig()
	cfg.Workers = 3
	cfg.QueueSize = 5
	eng := New(cfg, planner, store)

	round, err := eng.StartRound(1)
	if err != nil {
		t.Fatalf("start round: %v", err)
	}

	time.Sleep(50 * time.Millisecond)

	st := round.Status()
	if st.QueueDepth != 5 {
		t.Fatalf("queue depth = %d, want 5", st.QueueDepth)
	}
	if maxA := atomic.LoadInt64(&planner.maxActive); maxA != 3 {
		t.Fatalf("max concurrent workers = %d, want 3", maxA)
	}

	close(block)
	round.Wait()

	if st := round.Status(); st.State != Completed {
		t.Fatalf("round state = %s, want %s", st.State, Completed)
	}
}
