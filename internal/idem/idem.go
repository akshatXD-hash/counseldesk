package idem

import (
	"context"
	"sync"
)

type entry[T any] struct {
	done chan struct{}
	val  T
	err  error
}

type Cache[T any] struct {
	mu sync.Mutex
	m  map[string]*entry[T]
}

func New[T any]() *Cache[T] {
	return &Cache[T]{m: make(map[string]*entry[T])}
}

func (c *Cache[T]) Do(ctx context.Context, key string, fn func() (T, error)) (val T, replayed bool, err error) {
	for {
		c.mu.Lock()
		e, ok := c.m[key]
		if !ok {
			e = &entry[T]{done: make(chan struct{})}
			c.m[key] = e
			c.mu.Unlock()

			e.val, e.err = fn()
			if e.err != nil {
				c.mu.Lock()
				delete(c.m, key)
				c.mu.Unlock()
			}
			close(e.done)
			return e.val, false, e.err
		}
		c.mu.Unlock()

		select {
		case <-e.done:
			if e.err == nil {
				return e.val, true, nil
			}
		case <-ctx.Done():
			return val, false, ctx.Err()
		}
	}
}
