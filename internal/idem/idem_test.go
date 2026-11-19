package idem

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestDoRunsOnce(t *testing.T) {
	c := New[int]()
	var runs int64
	var replayedCount int64
	var wg sync.WaitGroup

	ctx := context.Background()
	for i := 0; i < 50; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			val, replayed, err := c.Do(ctx, "k1", func() (int, error) {
				atomic.AddInt64(&runs, 1)
				time.Sleep(10 * time.Millisecond)
				return 42, nil
			})
			if err != nil {
				t.Errorf("unexpected error: %v", err)
			}
			if val != 42 {
				t.Errorf("val = %d, want 42", val)
			}
			if replayed {
				atomic.AddInt64(&replayedCount, 1)
			}
		}()
	}
	wg.Wait()

	if r := atomic.LoadInt64(&runs); r != 1 {
		t.Fatalf("runs = %d, want 1", r)
	}
	if rc := atomic.LoadInt64(&replayedCount); rc != 49 {
		t.Fatalf("replayedCount = %d, want 49", rc)
	}
}

func TestFailureNotCached(t *testing.T) {
	c := New[string]()
	failErr := errors.New("temporary error")

	_, replayed, err := c.Do(context.Background(), "k2", func() (string, error) {
		return "", failErr
	})
	if !errors.Is(err, failErr) || replayed {
		t.Fatalf("expected failErr and replayed=false, got %v, %v", err, replayed)
	}

	val, replayed, err := c.Do(context.Background(), "k2", func() (string, error) {
		return "success", nil
	})
	if err != nil || replayed || val != "success" {
		t.Fatalf("expected fresh success, got val=%q replayed=%v err=%v", val, replayed, err)
	}
}

func TestWaiterHonoursContext(t *testing.T) {
	c := New[int]()
	block := make(chan struct{})
	defer close(block)

	go func() {
		_, _, _ = c.Do(context.Background(), "k3", func() (int, error) {
			<-block
			return 100, nil
		})
	}()

	time.Sleep(10 * time.Millisecond)

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()

	_, _, err := c.Do(ctx, "k3", func() (int, error) {
		return 200, nil
	})
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected deadline exceeded, got %v", err)
	}
}
