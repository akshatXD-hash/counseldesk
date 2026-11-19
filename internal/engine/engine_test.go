package engine

import (
	"context"
	"errors"
	"math/rand"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"os-engine/internal/fakes"
	"os-engine/internal/ports"
)

type instrumentedPlanner struct {
	*fakes.Planner
	orderMu      sync.Mutex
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
		p.orderMu.Lock()
		p.proposeOrder = append(p.proposeOrder, j.StudentID)
		p.orderMu.Unlock()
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

	planner.orderMu.Lock()
	proposeOrder := append([]string(nil), planner.proposeOrder...)
	planner.orderMu.Unlock()

	outOfOrderFinishers := 0
	for i := 1; i < len(proposeOrder); i++ {
		if proposeOrder[i] < proposeOrder[i-1] {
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

func TestSeatLockPreventsOverbooking(t *testing.T) {
	const totalUsers = 500
	const capacity = 100

	racyStore := fakes.NewStore(map[ports.PoolID]int{"CS": capacity})
	racyStore.Racy = true
	racyStore.Strict = false
	for i := 1; i <= totalUsers; i++ {
		id := fakes.NewStore(nil)
		_ = id
		racyStore.AddStudent(string(rune(i)), i, "CS")
	}

	var directWg sync.WaitGroup
	ctx := context.Background()
	for i := 1; i <= totalUsers; i++ {
		directWg.Add(1)
		sid := string(rune(i))
		go func(id string) {
			defer directWg.Done()
			_, _ = racyStore.ProcessStudent(ctx, ports.Request{StudentID: id, Round: 1})
		}(sid)
	}
	directWg.Wait()

	if len(racyStore.Oversold()) == 0 && racyStore.Allotted("CS") <= capacity {
		t.Fatalf("expected negative control to oversell racy store")
	}

	e2Store := fakes.NewStore(map[ports.PoolID]int{"CS": capacity})
	e2Store.Racy = true
	e2Store.Strict = false
	for i := 1; i <= totalUsers; i++ {
		e2Store.AddStudent(string(rune(i)), i, "CS")
	}

	eng := New(DefaultConfig(), fakes.NewPlanner(e2Store), e2Store)
	var e2Wg sync.WaitGroup
	for i := 1; i <= totalUsers; i++ {
		e2Wg.Add(1)
		sid := string(rune(i))
		go func(id string) {
			defer e2Wg.Done()
			_, _ = eng.Allocate(ctx, 1, id, "CS")
		}(sid)
	}
	e2Wg.Wait()

	if oversold := e2Store.Oversold(); len(oversold) > 0 {
		t.Fatalf("e2 allowed oversold pools: %v", oversold)
	}
	if all := e2Store.Allotted("CS"); all != capacity {
		t.Fatalf("allotted = %d, want exactly %d", all, capacity)
	}
}

func TestOppositeUpgradesDoNotDeadlock(t *testing.T) {
	store := fakes.NewStore(map[ports.PoolID]int{"A": 200, "B": 200})
	for i := 1; i <= 100; i++ {
		idA := string(rune(1000 + i))
		store.AddStudent(idA, i, "A")
		store.Hold(idA, "A")

		idB := string(rune(2000 + i))
		store.AddStudent(idB, 100+i, "B")
		store.Hold(idB, "B")
	}

	eng := New(DefaultConfig(), fakes.NewPlanner(store), store)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	var wg sync.WaitGroup
	errs := make(chan error, 200)

	for i := 1; i <= 100; i++ {
		wg.Add(1)
		idA := string(rune(1000 + i))
		go func(id string) {
			defer wg.Done()
			ok, err := eng.Upgrade(ctx, ports.UpgradeRequest{
				StudentID: id,
				Round:     1,
				OldPool:   "A",
				NewPool:   "B",
			})
			if err != nil || !ok {
				errs <- err
			}
		}(idA)

		wg.Add(1)
		idB := string(rune(2000 + i))
		go func(id string) {
			defer wg.Done()
			ok, err := eng.Upgrade(ctx, ports.UpgradeRequest{
				StudentID: id,
				Round:     1,
				OldPool:   "B",
				NewPool:   "A",
			})
			if err != nil || !ok {
				errs <- err
			}
		}(idB)
	}

	wg.Wait()
	close(errs)

	for err := range errs {
		t.Fatalf("upgrade error: %v", err)
	}

	if store.Allotted("A") != 100 || store.Allotted("B") != 100 {
		t.Fatalf("unexpected pool counts after upgrades: A=%d, B=%d", store.Allotted("A"), store.Allotted("B"))
	}
}

func TestFailedUpgradeKeepsOldSeat(t *testing.T) {
	store := fakes.NewStore(map[ports.PoolID]int{"A": 1, "B": 0})
	store.AddStudent("S1", 1, "A")
	store.Hold("S1", "A")

	eng := New(DefaultConfig(), fakes.NewPlanner(store), store)
	upgraded, err := eng.Upgrade(context.Background(), ports.UpgradeRequest{
		StudentID: "S1",
		Round:     1,
		OldPool:   "A",
		NewPool:   "B",
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if upgraded {
		t.Fatalf("expected upgrade to fail due to full pool")
	}

	if store.Holding("S1") != "A" {
		t.Fatalf("expected student to keep old seat A, got %s", store.Holding("S1"))
	}
	if store.Free("A") != 0 || store.Allotted("A") != 1 {
		t.Fatalf("seat A counts modified on failed upgrade")
	}
}

func TestRepeatedRequestsAreIdempotent(t *testing.T) {
	store := fakes.NewStore(map[ports.PoolID]int{"CS": 10})
	store.AddStudent("S1", 1, "CS")
	eng := New(DefaultConfig(), fakes.NewPlanner(store), store)

	ctx := context.Background()
	var wg sync.WaitGroup
	results := make([]ports.Result, 50)
	for i := 0; i < 50; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			res, err := eng.Allocate(ctx, 1, "S1", "CS")
			if err != nil {
				t.Errorf("allocate error: %v", err)
			}
			results[idx] = res
		}(i)
	}
	wg.Wait()

	if calls := store.Calls(); calls != 1 {
		t.Fatalf("store calls = %d, want 1", calls)
	}
	for _, r := range results {
		if r.Outcome != ports.Allotted || r.PoolID != "CS" {
			t.Fatalf("unexpected result: %v", r)
		}
	}

	for i := 0; i < 3; i++ {
		err := eng.Release(ctx, ports.SeatRequest{
			StudentID: "S1",
			Round:     1,
			PoolID:    "CS",
		})
		if err != nil {
			t.Fatalf("release error: %v", err)
		}
	}

	if store.Holding("S1") != "" {
		t.Fatalf("seat should be released, still holding %s", store.Holding("S1"))
	}
	if store.Free("CS") != 10 {
		t.Fatalf("free count = %d, want 10", store.Free("CS"))
	}
}

func TestRetriesThenLogsFailure(t *testing.T) {
	store := fakes.NewStore(map[ports.PoolID]int{"CS": 10})
	store.AddStudent("S1", 1, "CS")
	store.AddStudent("S2", 2, "CS")
	store.AddStudent("S3", 3, "CS")

	store.Inject("S1", 2)
	store.Inject("S2", -1)

	cfg := DefaultConfig()
	cfg.Attempts = 3
	cfg.Backoff = 5 * time.Millisecond
	eng := New(cfg, fakes.NewPlanner(store), store)

	round, err := eng.StartRound(1)
	if err != nil {
		t.Fatalf("start round: %v", err)
	}
	round.Wait()

	res := round.Results(0, 10)
	if len(res) != 3 {
		t.Fatalf("got %d results, want 3", len(res))
	}

	if res[0].StudentID != "S1" || res[0].Outcome != ports.Allotted {
		t.Fatalf("S1 should be allotted on 3rd try, got %v", res[0])
	}
	if res[1].StudentID != "S2" || res[1].Outcome != ports.Failed {
		t.Fatalf("S2 should fail, got %v", res[1])
	}
	if res[2].StudentID != "S3" || res[2].Outcome != ports.Allotted {
		t.Fatalf("S3 should succeed without being blocked, got %v", res[2])
	}

	failures := eng.Failures()
	if len(failures) != 1 {
		t.Fatalf("failures count = %d, want 1", len(failures))
	}
	if failures[0].StudentID != "S2" || failures[0].Attempts != 3 {
		t.Fatalf("unexpected failure record: %v", failures[0])
	}
}

func TestCancelThenRestartResumes(t *testing.T) {
	store := fakes.NewStore(map[ports.PoolID]int{"CS": 50})
	store.AddStudents(20, 7)

	basePlanner := fakes.NewPlanner(store)
	for _, j := range store.Jobs() {
		basePlanner.SetDelay(j.StudentID, 10*time.Millisecond)
	}

	cfg := DefaultConfig()
	cfg.Workers = 2
	cfg.QueueSize = 4
	eng := New(cfg, basePlanner, store)

	r1, err := eng.StartRound(1)
	if err != nil {
		t.Fatalf("start r1: %v", err)
	}

	time.Sleep(30 * time.Millisecond)
	r1.Cancel()
	r1.Wait()

	st1 := r1.Status()
	if st1.State != Cancelled {
		t.Fatalf("expected r1 Cancelled, got %s", st1.State)
	}
	callsAfterR1 := store.Calls()

	r2, err := eng.StartRound(1)
	if err != nil {
		t.Fatalf("restart round 1: %v", err)
	}
	r2.Wait()

	st2 := r2.Status()
	if st2.State != Completed || st2.Processed != 20 {
		t.Fatalf("expected r2 Completed with 20 processed, got state=%s processed=%d", st2.State, st2.Processed)
	}

	totalCalls := store.Calls()
	if totalCalls != 20 {
		t.Fatalf("total store calls = %d, want 20 (had %d before resume)", totalCalls, callsAfterR1)
	}
}

func TestRoundTimeout(t *testing.T) {
	store := fakes.NewStore(map[ports.PoolID]int{"CS": 10})
	store.AddStudents(5, 1)

	basePlanner := fakes.NewPlanner(store)
	block := make(chan struct{})
	defer close(block)
	planner := &instrumentedPlanner{
		Planner: basePlanner,
		block:   block,
	}

	cfg := DefaultConfig()
	cfg.RoundTimeout = 30 * time.Millisecond
	eng := New(cfg, planner, store)

	r, err := eng.StartRound(1)
	if err != nil {
		t.Fatalf("start round: %v", err)
	}
	r.Wait()

	st := r.Status()
	if st.State != Failed || st.Error != "round timed out" {
		t.Fatalf("expected Failed with 'round timed out', got state=%s error=%q", st.State, st.Error)
	}
}

func TestRoundRules(t *testing.T) {
	store := fakes.NewStore(map[ports.PoolID]int{"CS": 10})
	store.AddStudents(5, 1)

	basePlanner := fakes.NewPlanner(store)
	block := make(chan struct{})
	planner := &instrumentedPlanner{
		Planner: basePlanner,
		block:   block,
	}

	eng := New(DefaultConfig(), planner, store)

	if _, err := eng.StartRound(0); !errors.Is(err, ErrBadRound) {
		t.Fatalf("round 0: want ErrBadRound, got %v", err)
	}
	if _, err := eng.StartRound(4); !errors.Is(err, ErrBadRound) {
		t.Fatalf("round 4: want ErrBadRound, got %v", err)
	}
	if _, err := eng.StartRound(2); !errors.Is(err, ErrOutOfOrder) {
		t.Fatalf("round 2 before round 1: want ErrOutOfOrder, got %v", err)
	}

	r1, err := eng.StartRound(1)
	if err != nil {
		t.Fatalf("start round 1: %v", err)
	}

	if _, err := eng.StartRound(1); !errors.Is(err, ErrBusy) {
		t.Fatalf("start while running: want ErrBusy, got %v", err)
	}

	close(block)
	r1.Wait()

	if _, err := eng.StartRound(1); !errors.Is(err, ErrAlreadyDone) {
		t.Fatalf("restart completed round 1: want ErrAlreadyDone, got %v", err)
	}

	r2, err := eng.StartRound(2)
	if err != nil {
		t.Fatalf("start round 2 after round 1 completed: %v", err)
	}
	r2.Wait()
	if r2.Status().State != Completed {
		t.Fatalf("round 2 state = %s, want Completed", r2.Status().State)
	}
}

func TestTenThousandStudents(t *testing.T) {
	if testing.Short() {
		t.Skip("skipping scale test in short mode")
	}

	store := fakes.NewStore(map[ports.PoolID]int{
		"CS": 3000,
		"EE": 3000,
		"ME": 3000,
		"CE": 2000,
	})
	store.AddStudents(10000, 123)

	planner := fakes.NewPlanner(store)
	cfg := DefaultConfig()
	cfg.Workers = 16
	cfg.QueueSize = 256
	cfg.RoundTimeout = 2 * time.Minute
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
	if st.Processed != 10000 {
		t.Fatalf("processed = %d, want 10000", st.Processed)
	}

	order := store.Order()
	if len(order) != 10000 {
		t.Fatalf("committed count = %d, want 10000", len(order))
	}
	for i := 1; i < len(order); i++ {
		if order[i] < order[i-1] {
			t.Fatalf("store committed out of rank order at %d: %s after %s", i, order[i], order[i-1])
		}
	}

	if oversold := store.Oversold(); len(oversold) > 0 {
		t.Fatalf("oversold pools: %v", oversold)
	}
}
