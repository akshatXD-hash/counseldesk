package fakes

import (
	"context"
	"errors"
	"testing"
	"time"

	"os-engine/internal/ports"
)

func TestFakeStoreBasicAllocation(t *testing.T) {
	s := NewStore(map[ports.PoolID]int{"CS": 1, "EE": 1})
	s.AddStudent("S1", 1, "CS", "EE")
	s.AddStudent("S2", 2, "CS", "EE")

	ctx := context.Background()
	res1, err := s.ProcessStudent(ctx, ports.Request{StudentID: "S1", Round: 1})
	if err != nil || res1.Outcome != ports.Allotted || res1.PoolID != "CS" {
		t.Fatalf("expected S1 allotted CS, got %v, err=%v", res1, err)
	}

	res2, err := s.ProcessStudent(ctx, ports.Request{StudentID: "S2", Round: 1})
	if err != nil || res2.Outcome != ports.Allotted || res2.PoolID != "EE" {
		t.Fatalf("expected S2 allotted EE, got %v, err=%v", res2, err)
	}

	if s.Free("CS") != 0 || s.Allotted("CS") != 1 {
		t.Fatalf("CS pool counts incorrect: free=%d allotted=%d", s.Free("CS"), s.Allotted("CS"))
	}
}

func TestFakeStoreStrictRankOrder(t *testing.T) {
	s := NewStore(map[ports.PoolID]int{"CS": 10})
	s.AddStudent("S1", 1, "CS")
	s.AddStudent("S2", 2, "CS")

	ctx := context.Background()
	_, err := s.ProcessStudent(ctx, ports.Request{StudentID: "S2", Round: 1})
	if err != nil {
		t.Fatal(err)
	}

	_, err = s.ProcessStudent(ctx, ports.Request{StudentID: "S1", Round: 1})
	if !errors.Is(err, ports.ErrRankOrder) {
		t.Fatalf("expected ErrRankOrder, got %v", err)
	}
}

func TestFakeStoreProposedPoolStale(t *testing.T) {
	s := NewStore(map[ports.PoolID]int{"CS": 0})
	s.AddStudent("S1", 1, "CS")

	ctx := context.Background()
	_, err := s.ProcessStudent(ctx, ports.Request{StudentID: "S1", Round: 1, ProposedPool: "CS"})
	if !errors.Is(err, ports.ErrStale) {
		t.Fatalf("expected ErrStale, got %v", err)
	}
}

func TestFakeStoreReleaseAndUpgrade(t *testing.T) {
	s := NewStore(map[ports.PoolID]int{"CS": 1, "EE": 1})
	s.AddStudent("S1", 1, "CS")
	s.Hold("S1", "CS")

	ctx := context.Background()
	upgraded, err := s.Upgrade(ctx, ports.UpgradeRequest{
		StudentID: "S1",
		Round:     1,
		OldPool:   "CS",
		NewPool:   "EE",
	})
	if err != nil || !upgraded {
		t.Fatalf("expected upgrade to succeed, got %v, err=%v", upgraded, err)
	}
	if s.Holding("S1") != "EE" || s.Free("CS") != 1 || s.Free("EE") != 0 {
		t.Fatalf("unexpected state after upgrade")
	}

	err = s.Release(ctx, ports.SeatRequest{
		StudentID: "S1",
		Round:     1,
		PoolID:    "EE",
	})
	if err != nil {
		t.Fatal(err)
	}
	if s.Holding("S1") != "" || s.Free("EE") != 1 {
		t.Fatalf("unexpected state after release")
	}
}

func TestFakeStoreFaultInjection(t *testing.T) {
	s := NewStore(map[ports.PoolID]int{"CS": 5})
	s.AddStudent("S1", 1, "CS")
	s.Inject("S1", 2)

	ctx := context.Background()
	_, err1 := s.ProcessStudent(ctx, ports.Request{StudentID: "S1", Round: 1})
	if !errors.Is(err1, ports.ErrTransient) {
		t.Fatalf("expected ErrTransient on first call, got %v", err1)
	}

	_, err2 := s.ProcessStudent(ctx, ports.Request{StudentID: "S1", Round: 1})
	if !errors.Is(err2, ports.ErrTransient) {
		t.Fatalf("expected ErrTransient on second call, got %v", err2)
	}

	res3, err3 := s.ProcessStudent(ctx, ports.Request{StudentID: "S1", Round: 1})
	if err3 != nil || res3.Outcome != ports.Allotted {
		t.Fatalf("expected success on third call, got %v, err=%v", res3, err3)
	}
}

func TestFakePlannerProposal(t *testing.T) {
	s := NewStore(map[ports.PoolID]int{"CS": 1, "EE": 0})
	s.AddStudent("S1", 1, "EE", "CS")
	p := NewPlanner(s)

	prop, err := p.Propose(context.Background(), ports.Job{Rank: 1, StudentID: "S1"})
	if err != nil || prop != "CS" {
		t.Fatalf("expected proposal CS, got %v, err=%v", prop, err)
	}

	p.SetDelay("S1", 50*time.Millisecond)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Millisecond)
	defer cancel()

	_, err = p.Propose(ctx, ports.Job{Rank: 1, StudentID: "S1"})
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected context timeout, got %v", err)
	}
}
