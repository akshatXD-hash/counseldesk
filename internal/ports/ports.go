package ports

import "context"

type PoolID int64

type Outcome string

const (
	Allotted    Outcome = "ALLOTTED"
	Unallocated Outcome = "UNALLOCATED"
	Failed      Outcome = "FAILED"
)

type Job struct {
	Rank      int
	StudentID string
	PoolIDs   []PoolID
}

type Result struct {
	StudentID string
	Outcome   Outcome
	PoolID    PoolID
}

type SeatRequest struct {
	StudentID string
	Round     int
	PoolID    PoolID
	IdemKey   string
}

type UpgradeRequest struct {
	StudentID string
	Round     int
	OldPool   PoolID
	NewPool   PoolID
	IdemKey   string
}

type JobProvider interface {
	RoundJobs(ctx context.Context, round int) ([]Job, error)
}

type SeatStore interface {
	Allocate(ctx context.Context, r SeatRequest) (bool, error)
	Release(ctx context.Context, r SeatRequest) error
	Upgrade(ctx context.Context, r UpgradeRequest) (bool, error)
	RoundResults(ctx context.Context, round int) ([]Result, error)
}
