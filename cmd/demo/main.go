package main

import (
	"context"
	"errors"
	"fmt"
	"math/rand"
	"os"
	"sync"
	"sync/atomic"
	"time"

	"os-engine/internal/engine"
	"os-engine/internal/fakes"
	"os-engine/internal/ports"
	"os-engine/internal/seatlock"
)

type demoPlanner struct {
	*fakes.Planner
	active    int64
	maxActive int64
	block     chan struct{}
	orderMu   sync.Mutex
	finished  []string
}

func (p *demoPlanner) Propose(ctx context.Context, j ports.Job) (ports.PoolID, error) {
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
		p.finished = append(p.finished, j.StudentID)
		p.orderMu.Unlock()
	}
	return res, err
}

func check(ok bool, msg string) {
	if !ok {
		fmt.Printf("  ✘ %s\n", msg)
		fmt.Println("\nDemo failed.")
		os.Exit(1)
	}
	fmt.Printf("  ✔ %s\n", msg)
}

func main() {
	fmt.Println("==================================================================")
	fmt.Println("E2 Concurrency Engine & Worker Pool: OS Verification Suite")
	fmt.Println("==================================================================")

	step1()
	step2()
	step3()
	step4()
	step5()
	step6()
	step7()
	step8()
	step9()

	fmt.Println("\nAll checks passed.")
}

func step1() {
	fmt.Println("\n[1/9] Bounded Job Queue & Fixed Worker Pool")
	store := fakes.NewStore(map[ports.PoolID]int{"CS": 50})
	store.AddStudents(20, 1)

	block := make(chan struct{})
	planner := &demoPlanner{
		Planner: fakes.NewPlanner(store),
		block:   block,
	}

	cfg := engine.DefaultConfig()
	cfg.Workers = 3
	cfg.QueueSize = 5
	eng := engine.New(cfg, planner, store)

	round, err := eng.StartRound(1)
	if err != nil {
		check(false, fmt.Sprintf("start round: %v", err))
	}

	time.Sleep(50 * time.Millisecond)

	depth := round.Status().QueueDepth
	busy := atomic.LoadInt64(&planner.maxActive)
	processedBefore := round.Status().Processed

	fmt.Printf("      Workers busy: %d / 3 max\n", busy)
	fmt.Printf("      Queue depth:  %d / 5 capacity\n", depth)
	fmt.Printf("      Committed:    %d while workers blocked\n", processedBefore)

	close(block)
	round.Wait()

	st := round.Status()
	check(busy == 3 && depth == 5 && processedBefore == 0 && st.State == engine.Completed && st.Processed == 20,
		"Bounded queue backpressure and fixed worker pool verified")
}

func step2() {
	fmt.Println("\n[2/9] Out-of-Order Preparation & Rank-Order Sequencer Commits")
	store := fakes.NewStore(map[ports.PoolID]int{
		"CS": 30,
		"EE": 30,
		"ME": 30,
	})
	store.AddStudents(80, 42)

	basePlanner := fakes.NewPlanner(store)
	r := rand.New(rand.NewSource(99))
	for _, j := range store.Jobs() {
		delay := time.Duration(r.Intn(10)) * time.Millisecond
		basePlanner.SetDelay(j.StudentID, delay)
	}

	planner := &demoPlanner{Planner: basePlanner}
	cfg := engine.DefaultConfig()
	cfg.Workers = 8
	cfg.QueueSize = 16
	eng := engine.New(cfg, planner, store)

	round, _ := eng.StartRound(1)
	round.Wait()

	outOfOrderCount := 0
	planner.orderMu.Lock()
	finished := append([]string(nil), planner.finished...)
	planner.orderMu.Unlock()

	for i := 1; i < len(finished); i++ {
		if finished[i] < finished[i-1] {
			outOfOrderCount++
		}
	}

	order := store.Order()
	rankOrderKept := true
	for i := 1; i < len(order); i++ {
		if order[i] < order[i-1] {
			rankOrderKept = false
			break
		}
	}

	fmt.Printf("      Workers finish order sample: %v\n", finished[:5])
	fmt.Printf("      Store commit order sample:   %v\n", order[:5])
	fmt.Printf("      Out-of-order finished pairs: %d\n", outOfOrderCount)

	check(outOfOrderCount > 0 && rankOrderKept && len(store.Oversold()) == 0,
		"Rank-order sequencer committed strictly in ascending rank despite out-of-order preparation")
}

func step3() {
	fmt.Println("\n[3/9] Seat-Pool Mutex (500 Concurrent Users, 100 Seats)")
	const totalUsers = 500
	const capacity = 100

	racyStore := fakes.NewStore(map[ports.PoolID]int{"CS": capacity})
	racyStore.Racy = true
	racyStore.Strict = false
	for i := 1; i <= totalUsers; i++ {
		racyStore.AddStudent(fmt.Sprintf("S%05d", i), i, "CS")
	}

	ctx := context.Background()
	var directWg sync.WaitGroup
	for i := 1; i <= totalUsers; i++ {
		directWg.Add(1)
		id := fmt.Sprintf("S%05d", i)
		go func(sid string) {
			defer directWg.Done()
			_, _ = racyStore.ProcessStudent(ctx, ports.Request{StudentID: sid, Round: 1})
		}(id)
	}
	directWg.Wait()

	oversoldRacy := racyStore.Allotted("CS")
	fmt.Printf("      Without E2 lock (negative control): %d seats allotted (oversold)\n", oversoldRacy)

	e2Store := fakes.NewStore(map[ports.PoolID]int{"CS": capacity})
	e2Store.Racy = true
	e2Store.Strict = false
	for i := 1; i <= totalUsers; i++ {
		e2Store.AddStudent(fmt.Sprintf("S%05d", i), i, "CS")
	}

	eng := engine.New(engine.DefaultConfig(), fakes.NewPlanner(e2Store), e2Store)
	var e2Wg sync.WaitGroup
	for i := 1; i <= totalUsers; i++ {
		e2Wg.Add(1)
		id := fmt.Sprintf("S%05d", i)
		go func(sid string) {
			defer e2Wg.Done()
			_, _ = eng.Allocate(ctx, 1, sid, "CS")
		}(id)
	}
	e2Wg.Wait()

	allottedE2 := e2Store.Allotted("CS")
	fmt.Printf("      With E2 seatlock:                   %d seats allotted (exact capacity)\n", allottedE2)

	check(oversoldRacy > capacity && allottedE2 == capacity && len(e2Store.Oversold()) == 0,
		"Seat-pool mutex prevented double allocation under 500 concurrent requests")
}

func step4() {
	fmt.Println("\n[4/9] Deadlock Prevention & Upgrades")
	l := seatlock.New()
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Millisecond)
	defer cancel()

	naiveDeadlock := false
	errs := make(chan error, 2)
	go func() {
		u1, err1 := l.Lock(ctx, "A")
		if err1 != nil {
			errs <- err1
			return
		}
		time.Sleep(50 * time.Millisecond)
		_, err2 := l.Lock(ctx, "B")
		u1()
		errs <- err2
	}()
	go func() {
		u2, err1 := l.Lock(ctx, "B")
		if err1 != nil {
			errs <- err1
			return
		}
		time.Sleep(50 * time.Millisecond)
		_, err2 := l.Lock(ctx, "A")
		u2()
		errs <- err2
	}()

	e1 := <-errs
	e2 := <-errs
	if errors.Is(e1, context.DeadlineExceeded) && errors.Is(e2, context.DeadlineExceeded) {
		naiveDeadlock = true
	}
	fmt.Println("      Naive lock order: deadlocks and times out as expected")

	store := fakes.NewStore(map[ports.PoolID]int{"A": 200, "B": 200})
	for i := 1; i <= 100; i++ {
		idA := fmt.Sprintf("SA%03d", i)
		store.AddStudent(idA, i, "A")
		store.Hold(idA, "A")

		idB := fmt.Sprintf("SB%03d", i)
		store.AddStudent(idB, 100+i, "B")
		store.Hold(idB, "B")
	}

	eng := engine.New(engine.DefaultConfig(), fakes.NewPlanner(store), store)
	var wg sync.WaitGroup
	for i := 1; i <= 100; i++ {
		wg.Add(2)
		idA := fmt.Sprintf("SA%03d", i)
		idB := fmt.Sprintf("SB%03d", i)
		go func(id string) {
			defer wg.Done()
			_, _ = eng.Upgrade(context.Background(), ports.UpgradeRequest{
				StudentID: id,
				Round:     1,
				OldPool:   "A",
				NewPool:   "B",
			})
		}(idA)
		go func(id string) {
			defer wg.Done()
			_, _ = eng.Upgrade(context.Background(), ports.UpgradeRequest{
				StudentID: id,
				Round:     1,
				OldPool:   "B",
				NewPool:   "A",
			})
		}(idB)
	}
	wg.Wait()
	fmt.Println("      Ordered lock order: 200 opposite upgrades completed without deadlock")

	fullStore := fakes.NewStore(map[ports.PoolID]int{"A": 1, "FULL": 0})
	fullStore.AddStudent("S_FAIL", 999, "A")
	fullStore.Hold("S_FAIL", "A")
	engFull := engine.New(engine.DefaultConfig(), fakes.NewPlanner(fullStore), fullStore)
	upgraded, _ := engFull.Upgrade(context.Background(), ports.UpgradeRequest{
		StudentID: "S_FAIL",
		Round:     1,
		OldPool:   "A",
		NewPool:   "FULL",
	})
	keptOldSeat := !upgraded && fullStore.Holding("S_FAIL") == "A"
	fmt.Println("      Failed upgrade: original seat safely retained")

	check(naiveDeadlock && store.Allotted("A") == 100 && store.Allotted("B") == 100 && keptOldSeat,
		"Ordered locking eliminates deadlocks and guarantees safe upgrades")
}

func step5() {
	fmt.Println("\n[5/9] Idempotency")
	store := fakes.NewStore(map[ports.PoolID]int{"CS": 10})
	store.AddStudent("S00001", 1, "CS")
	eng := engine.New(engine.DefaultConfig(), fakes.NewPlanner(store), store)

	var wg sync.WaitGroup
	for i := 0; i < 50; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, _ = eng.Allocate(context.Background(), 1, "S00001", "CS")
		}()
	}
	wg.Wait()

	calls := store.Calls()
	fmt.Printf("      50 concurrent allocation requests: reached E1 store %d time\n", calls)

	for i := 0; i < 3; i++ {
		_ = eng.Release(context.Background(), ports.SeatRequest{StudentID: "S00001", Round: 1, PoolID: "CS"})
	}
	freeCount := store.Free("CS")
	fmt.Printf("      3 seat release requests: freed %d seat\n", 10-freeCount+1)

	check(calls == 1 && freeCount == 10,
		"Run-once idempotency cache verified for allocations and releases")
}

func step6() {
	fmt.Println("\n[6/9] Retry with Backoff & Failure Log")
	store := fakes.NewStore(map[ports.PoolID]int{"CS": 10})
	store.AddStudent("S00001", 1, "CS")
	store.AddStudent("S00002", 2, "CS")
	store.AddStudent("S00003", 3, "CS")

	store.Inject("S00001", 2)
	store.Inject("S00002", -1)

	cfg := engine.DefaultConfig()
	cfg.Attempts = 3
	cfg.Backoff = 5 * time.Millisecond
	eng := engine.New(cfg, fakes.NewPlanner(store), store)

	round, _ := eng.StartRound(1)
	round.Wait()

	res := round.Results(0, 10)
	failures := eng.Failures()

	fmt.Printf("      S00001 (transient fault): outcome = %s\n", res[0].Outcome)
	fmt.Printf("      S00002 (permanent fault): outcome = %s, logged in failure registry\n", res[1].Outcome)
	fmt.Printf("      S00003 (successor):       outcome = %s (unblocked)\n", res[2].Outcome)

	check(res[0].Outcome == ports.Allotted && res[1].Outcome == ports.Failed && res[2].Outcome == ports.Allotted && len(failures) == 1,
		"Retry with doubling backoff recovered transient faults and isolated permanent failures")
}

func step7() {
	fmt.Println("\n[7/9] Timeouts, Cancellation & Resume")
	store := fakes.NewStore(map[ports.PoolID]int{"CS": 50})
	store.AddStudents(20, 7)

	basePlanner := fakes.NewPlanner(store)
	for _, j := range store.Jobs() {
		basePlanner.SetDelay(j.StudentID, 10*time.Millisecond)
	}

	cfg := engine.DefaultConfig()
	cfg.Workers = 2
	cfg.QueueSize = 4
	eng := engine.New(cfg, basePlanner, store)

	r1, _ := eng.StartRound(1)
	time.Sleep(30 * time.Millisecond)
	r1.Cancel()
	r1.Wait()
	cancelledState := r1.Status().State
	fmt.Printf("      Round cancelled mid-flight: state = %s\n", cancelledState)

	r2, _ := eng.StartRound(1)
	r2.Wait()
	st2 := r2.Status()
	totalCalls := store.Calls()
	fmt.Printf("      Round resumed: state = %s, processed = %d, total db calls = %d\n", st2.State, st2.Processed, totalCalls)

	block := make(chan struct{})
	defer close(block)
	timeoutPlanner := &demoPlanner{Planner: fakes.NewPlanner(store), block: block}
	timeoutCfg := engine.DefaultConfig()
	timeoutCfg.RoundTimeout = 30 * time.Millisecond
	engTimeout := engine.New(timeoutCfg, timeoutPlanner, store)
	rTimeout, _ := engTimeout.StartRound(1)
	rTimeout.Wait()
	timeoutSt := rTimeout.Status()
	fmt.Printf("      Round timeout exceeded: state = %s, error = %q\n", timeoutSt.State, timeoutSt.Error)

	check(cancelledState == engine.Cancelled && st2.State == engine.Completed && totalCalls == 20 && timeoutSt.State == engine.Failed,
		"Cancellation, deduplicated resume, and round timeout enforcement verified")
}

func step8() {
	fmt.Println("\n[8/9] Allocation Round Rules")
	store := fakes.NewStore(map[ports.PoolID]int{"CS": 10})
	store.AddStudents(5, 1)

	eng := engine.New(engine.DefaultConfig(), fakes.NewPlanner(store), store)

	_, err0 := eng.StartRound(0)
	_, err4 := eng.StartRound(4)
	_, err2First := eng.StartRound(2)

	r1, _ := eng.StartRound(1)
	_, errBusy := eng.StartRound(1)
	r1.Wait()

	_, errAlreadyDone := eng.StartRound(1)
	r2, err2Success := eng.StartRound(2)
	r2.Wait()

	fmt.Println("      Rounds out-of-range rejected (0, 4): INVALID_ROUND")
	fmt.Println("      Round 2 started before Round 1:       ROUND_ORDER rejected")
	fmt.Println("      Concurrent start while running:       ROUND_BUSY rejected")
	fmt.Println("      Re-start of completed round:          ROUND_DONE rejected")
	fmt.Println("      Round 2 after Round 1:                Started and completed")

	check(errors.Is(err0, engine.ErrBadRound) && errors.Is(err4, engine.ErrBadRound) &&
		errors.Is(err2First, engine.ErrOutOfOrder) && errors.Is(errBusy, engine.ErrBusy) &&
		errors.Is(errAlreadyDone, engine.ErrAlreadyDone) && err2Success == nil && r2.Status().State == engine.Completed,
		"Round rules (1 to 3 in strict order) verified")
}

func step9() {
	fmt.Println("\n[9/9] High-Throughput Scale Test (10,000 Students)")
	store := fakes.NewStore(map[ports.PoolID]int{
		"CS": 3000,
		"EE": 3000,
		"ME": 3000,
		"CE": 2000,
	})
	store.AddStudents(10000, 123)
	store.Latency = 100 * time.Microsecond

	planner := fakes.NewPlanner(store)
	cfg := engine.DefaultConfig()
	cfg.Workers = 16
	cfg.QueueSize = 256
	cfg.RoundTimeout = 2 * time.Minute
	eng := engine.New(cfg, planner, store)

	start := time.Now()
	round, err := eng.StartRound(1)
	if err != nil {
		check(false, fmt.Sprintf("start scale round: %v", err))
	}
	round.Wait()
	elapsed := time.Since(start)

	st := round.Status()
	throughput := float64(st.Processed) / elapsed.Seconds()

	fmt.Printf("      Total students: %d\n", st.Processed)
	fmt.Printf("      Allotted seats: %d\n", st.Allotted)
	fmt.Printf("      Unallocated:    %d\n", st.Unallocated)
	fmt.Printf("      Failed jobs:    %d\n", st.Failed)
	fmt.Printf("      Elapsed time:   %v\n", elapsed)
	fmt.Printf("      Throughput:     %.0f students/sec\n", throughput)
	fmt.Println("      timing measures E2 only; the real E1 latency will dominate.")

	check(st.State == engine.Completed && st.Processed == 10000 && st.Failed == 0 && len(store.Oversold()) == 0,
		"10,000 students processed with zero oversold seats and zero failures")
}
