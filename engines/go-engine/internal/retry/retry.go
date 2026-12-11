package retry

import (
	"context"
	"time"
)

func Do(ctx context.Context, attempts int, wait time.Duration, retryable func(error) bool, fn func() error) (int, error) {
	for tries := 1; ; tries++ {
		err := fn()
		if err == nil || !retryable(err) || tries >= attempts {
			return tries, err
		}
		select {
		case <-time.After(wait):
			wait *= 2
		case <-ctx.Done():
			return tries, ctx.Err()
		}
	}
}
