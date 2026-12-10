package ports

import (
	"context"
	"errors"
)

type PoolID string

type Outcome string

const (
	Allotted    Outcome = "ALLOTTED"
	Unallocated Outcome = "UNALLOCATED"
	Failed      Outcome = "FAILED"
)

type Job struct {
	Sequence  int    `json:"sequence,omitempty"`
	Rank      int    `json:"rank"`
	StudentID string `json:"studentId"`
	Round     int    `json:"round,omitempty"`
}

type Result struct {
	StudentID string  `json:"studentId"`
	Outcome   Outcome `json:"outcome"`
	PoolID    PoolID  `json:"poolId,omitempty"`
}

type Request struct {
	StudentID    string
	Round        int
	RequestID    string
	ProposedPool PoolID
}

type SeatRequest struct {
	StudentID string
	Round     int
	PoolID    PoolID
	RequestID string
}

type UpgradeRequest struct {
	StudentID string
	Round     int
	OldPool   PoolID
	NewPool   PoolID
	RequestID string
}

var (
	ErrRankOrder   = errors.New("RANK_ORDER_REQUIRED")
	ErrStale       = errors.New("STALE_DECISION")
	ErrTransient   = errors.New("TRANSIENT_FAILURE")
	ErrUnsupported = errors.New("UNSUPPORTED_OPERATION")
)

type Planner interface {
	RoundJobs(ctx context.Context, round int) ([]Job, error)
	Propose(ctx context.Context, j Job) (PoolID, error)
}

type Store interface {
	ProcessStudent(ctx context.Context, r Request) (Result, error)
	Release(ctx context.Context, r SeatRequest) error
	Upgrade(ctx context.Context, r UpgradeRequest) (bool, error)
}

type RoundLoader interface {
	LoadRound(ctx context.Context, round int) error
}
