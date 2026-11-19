package seatlock

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"os-engine/internal/ports"
)

func TestMutualExclusion(t *testing.T) {
	l := New()
	count := 0
	var wg sync.WaitGroup
	for i := 0; i < 200; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			unlock, err := l.Lock(context.Background(), "CS")
			if err != nil {
				t.Error(err)
				return
			}
			count++
			unlock()
		}()
	}
	wg.Wait()
	if count != 200 {
		t.Fatalf("count = %d, want 200", count)
	}
}

func TestOppositeOrderNoDeadlock(t *testing.T) {
	l := New()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	var wg sync.WaitGroup
	for _, pair := range [][]ports.PoolID{{"A", "B"}, {"B", "A"}} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < 2000; i++ {
				unlock, err := l.Lock(ctx, pair...)
				if err != nil {
					t.Errorf("lock %v: %v", pair, err)
					return
				}
				unlock()
			}
		}()
	}
	wg.Wait()
}

func TestNaiveOrderDeadlocks(t *testing.T) {
	l := New()
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Millisecond)
	defer cancel()

	naiveLock := func(ctx context.Context, ids ...ports.PoolID) (func(), error) {
		var held []func()
		release := func() {
			for i := len(held) - 1; i >= 0; i-- {
				held[i]()
			}
		}
		for _, id := range ids {
			unlock, err := l.Lock(ctx, id)
			if err != nil {
				release()
				return nil, err
			}
			held = append(held, unlock)
			time.Sleep(50 * time.Millisecond)
		}
		return release, nil
	}

	errs := make(chan error, 2)
	go func() {
		_, err := naiveLock(ctx, "A", "B")
		errs <- err
	}()
	go func() {
		_, err := naiveLock(ctx, "B", "A")
		errs <- err
	}()

	err1 := <-errs
	err2 := <-errs
	if !errors.Is(err1, context.DeadlineExceeded) || !errors.Is(err2, context.DeadlineExceeded) {
		t.Fatalf("expected both to time out from deadlock, got %v and %v", err1, err2)
	}
}

func TestLockHonoursContext(t *testing.T) {
	l := New()
	unlock, err := l.Lock(context.Background(), "A")
	if err != nil {
		t.Fatal(err)
	}
	defer unlock()

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if _, err := l.Lock(ctx, "A"); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected deadline exceeded, got %v", err)
	}
}

func TestUnlockIsIdempotent(t *testing.T) {
	l := New()
	unlock, err := l.Lock(context.Background(), "A", "A")
	if err != nil {
		t.Fatal(err)
	}
	unlock()
	unlock()

	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	unlock2, err := l.Lock(ctx, "A")
	if err != nil {
		t.Fatalf("pool should be free: %v", err)
	}
	unlock2()
}
