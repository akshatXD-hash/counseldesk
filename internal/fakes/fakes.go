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

func (s *Store) AddStudent(id string, rank int, prefs ...ports.PoolID) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.students[id] = studentMeta{
		id:    id,
		rank:  rank,
		prefs: slices.Clone(prefs),
	}
}

func (s *Store) AddStudents(n int, seed int64) {
	s.mu.Lock()
	var poolIDs []ports.PoolID
	for id := range s.pools {
		poolIDs = append(poolIDs, id)
	}
	slices.Sort(poolIDs)
	s.mu.Unlock()

	r := rand.New(rand.NewSource(seed))
	for i := 1; i <= n; i++ {
		id := fmt.Sprintf("S%05d", i)
		var prefs []ports.PoolID
		if len(poolIDs) > 0 {
			shuffled := slices.Clone(poolIDs)
			r.Shuffle(len(shuffled), func(i, j int) {
				shuffled[i], shuffled[j] = shuffled[j], shuffled[i]
			})
			prefCount := min(3, len(shuffled))
			prefs = shuffled[:prefCount]
		}
		s.AddStudent(id, i, prefs...)
	}
}

func (s *Store) Inject(student string, n int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.injected[student] = n
}

func (s *Store) checkInjected(student string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	n, ok := s.injected[student]
	if !ok || n == 0 {
		return nil
	}
	if n > 0 {
		s.injected[student]--
	}
	return fmt.Errorf("%w: simulated failure for %s", ports.ErrTransient, student)
}

func (s *Store) Hold(student string, pool ports.PoolID) {
	s.mu.Lock()
	p := s.pools[pool]
	s.holdings[student] = pool
	s.mu.Unlock()
	if p != nil {
		p.take(false)
	}
}

func (s *Store) Holding(student string) ports.PoolID {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.holdings[student]
}

func (s *Store) Prefs(student string) []ports.PoolID {
	s.mu.Lock()
	defer s.mu.Unlock()
	st, ok := s.students[student]
	if !ok {
		return nil
	}
	return slices.Clone(st.prefs)
}

func (s *Store) Order() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.order)
}

func (s *Store) Jobs() []ports.Job {
	s.mu.Lock()
	defer s.mu.Unlock()
	var list []ports.Job
	for _, st := range s.students {
		list = append(list, ports.Job{
			Rank:      st.rank,
			StudentID: st.id,
		})
	}
	slices.SortFunc(list, func(a, b ports.Job) int {
		return a.Rank - b.Rank
	})
	return list
}
