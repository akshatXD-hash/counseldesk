package fakes

import (
	"context"
	"errors"
	"fmt"
	"math/rand"
	"slices"
	"sync"
	"sync/atomic"
	"time"

	"os-engine/internal/ports"
)

type poolState struct {
	capacity int
	free     atomic.Int64
	allotted atomic.Int64
}

func (p *poolState) take(racy bool) bool {
	f := p.free.Load()
	if f <= 0 {
		return false
	}
	if racy {
		time.Sleep(2 * time.Millisecond)
	}
	p.free.Store(f - 1)
	p.allotted.Add(1)
	return true
}

func (p *poolState) give() {
	p.free.Add(1)
	p.allotted.Add(-1)
}

type studentMeta struct {
	id    string
	rank  int
	prefs []ports.PoolID
}

type Store struct {
	Strict  bool
	Racy    bool
	Latency time.Duration

	tx       sync.Mutex
	mu       sync.Mutex
	pools    map[ports.PoolID]*poolState
	students map[string]studentMeta
	order    []string
	results  map[string]ports.Result
	holdings map[string]ports.PoolID
	injected map[string]int
	lastRank map[int]int
	calls    atomic.Int64
}

func NewStore(capacities map[ports.PoolID]int) *Store {
	pools := make(map[ports.PoolID]*poolState, len(capacities))
	for id, cap := range capacities {
		ps := &poolState{capacity: cap}
		ps.free.Store(int64(cap))
		pools[id] = ps
	}
	return &Store{
		Strict:   true,
		pools:    pools,
		students: make(map[string]studentMeta),
		results:  make(map[string]ports.Result),
		holdings: make(map[string]ports.PoolID),
		injected: make(map[string]int),
		lastRank: make(map[int]int),
	}
}

func (s *Store) Free(pool ports.PoolID) int {
	s.mu.Lock()
	p := s.pools[pool]
	s.mu.Unlock()
	if p == nil {
		return 0
	}
	return int(p.free.Load())
}

func (s *Store) Allotted(pool ports.PoolID) int {
	s.mu.Lock()
	p := s.pools[pool]
	s.mu.Unlock()
	if p == nil {
		return 0
	}
	return int(p.allotted.Load())
}

func (s *Store) Capacity(pool ports.PoolID) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	p := s.pools[pool]
	if p == nil {
		return 0
	}
	return p.capacity
}

func (s *Store) Calls() int {
	return int(s.calls.Load())
}

func (s *Store) Oversold() []ports.PoolID {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []ports.PoolID
	for id, p := range s.pools {
		if int(p.allotted.Load()) > p.capacity {
			out = append(out, id)
		}
	}
	slices.Sort(out)
	return out
}
