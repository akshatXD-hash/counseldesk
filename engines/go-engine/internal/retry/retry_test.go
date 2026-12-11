package retry

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestSucceedsAfterRetries(t *testing.T) {
	errTransient := errors.New("transient")
	calls := 0
	tries, err := Do(context.Background(), 5, 5*time.Millisecond, func(err error) bool {
		return errors.Is(err, errTransient)
	}, func() error {
		calls++
		if calls < 3 {
			return errTransient
		}
		return nil
	})

	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if tries != 3 || calls != 3 {
		t.Fatalf("tries=%d calls=%d, want 3", tries, calls)
	}
}

func TestGivesUpAfterAttempts(t *testing.T) {
	errTransient := errors.New("transient")
	calls := 0
	tries, err := Do(context.Background(), 3, 5*time.Millisecond, func(err error) bool {
		return errors.Is(err, errTransient)
	}, func() error {
		calls++
		return errTransient
	})

	if !errors.Is(err, errTransient) {
		t.Fatalf("expected transient error, got %v", err)
	}
	if tries != 3 || calls != 3 {
		t.Fatalf("tries=%d calls=%d, want 3", tries, calls)
	}
}

func TestDoesNotRetryOtherErrors(t *testing.T) {
	errFatal := errors.New("fatal")
	calls := 0
	tries, err := Do(context.Background(), 3, 5*time.Millisecond, func(err error) bool {
		return false
	}, func() error {
		calls++
		return errFatal
	})

	if !errors.Is(err, errFatal) {
		t.Fatalf("expected fatal error, got %v", err)
	}
	if tries != 1 || calls != 1 {
		t.Fatalf("tries=%d calls=%d, want 1", tries, calls)
	}
}

func TestStopsWhenContextEnds(t *testing.T) {
	errTransient := errors.New("transient")
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Millisecond)
	defer cancel()

	calls := 0
	tries, err := Do(ctx, 5, 50*time.Millisecond, func(err error) bool {
		return errors.Is(err, errTransient)
	}, func() error {
		calls++
		return errTransient
	})

	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected deadline exceeded, got %v", err)
	}
	if calls != 1 || tries != 1 {
		t.Fatalf("calls=%d tries=%d, want 1", calls, tries)
	}
}
