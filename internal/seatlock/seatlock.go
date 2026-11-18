package seatlock

import (
	"context"
	"slices"
	"sync"

	"github.com/aviraltrip/OS-Engine-Mini-Project/internal/ports"
)

type Locker struct {
	mu    sync.Mutex
	pools map[ports.PoolID]chan struct{}
}

func New() *Locker {
	return &Locker{pools: make(map[ports.PoolID]chan struct{})}
}

func (l *Locker) Lock(ctx context.Context, ids ...ports.PoolID) (unlock func(), err error) {
	ids = slices.Clone(ids)
	slices.Sort(ids)
	ids = slices.Compact(ids)

	var held []chan struct{}
	release := func() {
		for i := len(held) - 1; i >= 0; i-- {
			<-held[i]
		}
	}

	for _, id := range ids {
		ch := l.slot(id)
		select {
		case ch <- struct{}{}:
			held = append(held, ch)
		case <-ctx.Done():
			release()
			return nil, ctx.Err()
		}
	}

	var once sync.Once
	return func() { once.Do(release) }, nil
}

func (l *Locker) slot(id ports.PoolID) chan struct{} {
	l.mu.Lock()
	defer l.mu.Unlock()
	ch, ok := l.pools[id]
	if !ok {
		ch = make(chan struct{}, 1)
		l.pools[id] = ch
	}
	return ch
}
