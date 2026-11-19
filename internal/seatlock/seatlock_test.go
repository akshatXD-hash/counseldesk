package seatlock

import (
	"context"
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
