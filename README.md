# E2: Worker Pool & Concurrency Engine (Go)

High-performance seat allocation concurrency engine built in Go standard library. Demonstrates core operating system principles: bounded queues, worker pools, rank-order reorder buffers, ordered mutexes, idempotency caches, and fault-tolerant retries.

## Commands

```bash
make run    # Starts the E2 HTTP server on :8080 (or PORT)
make demo   # Runs the 9-step OS concepts verification suite
make test   # Runs go vet and go test -race on all packages
```

## Concept Verification Matrix

| OS Concept | Implementation | Verification Test |
|---|---|---|
| Bounded producer-consumer job queue (backpressure) | `internal/engine/round.go` | `TestWorkerPoolAndQueueAreBounded` |
| Worker pool (fixed size) | `internal/engine/round.go` | `TestWorkerPoolAndQueueAreBounded` |
| Rank-order commit (sequencer / reorder buffer) | `internal/engine/round.go` | `TestRoundCommitsInRankOrder` |
| Seat-pool mutex | `internal/seatlock/`, `internal/engine/engine.go` | `TestSeatLockPreventsOverbooking` |
| Ordered locking, so no deadlock | `internal/seatlock/` | `TestOppositeOrderNoDeadlock`, `TestOppositeUpgradesDoNotDeadlock` |
| Idempotency (student + round) | `internal/idem/`, `internal/engine/engine.go` | `TestDoRunsOnce`, `TestRepeatedRequestsAreIdempotent` |
| Retry with backoff, failed-job log | `internal/retry/`, `internal/engine/` | `TestSucceedsAfterRetries`, `TestRetriesThenLogsFailure` |
| Timeouts, cancellation, resume | `internal/engine/round.go` | `TestRoundTimeout`, `TestCancelThenRestartResumes` |
| Round rules: 1 to 3, one at a time, in order | `internal/engine/round.go` | `TestRoundRules` |

## HTTP API

All responses conform to the standard envelope: `{"success": bool, "data": ..., "error": null | {"code", "message"}}`.

| Method | Path | Success | Errors |
|---|---|---|---|
| `GET` | `/health` | 200 `{engine, status}` | |
| `POST` | `/api/v1/rounds/{n}/start` | 202 status | 400 `INVALID_ROUND`, 409 `ROUND_BUSY` / `ROUND_ORDER` / `ROUND_DONE` |
| `GET` | `/api/v1/rounds/{n}` | 200 status | 404 `ROUND_NOT_STARTED`, 400 |
| `POST` | `/api/v1/rounds/{n}/cancel` | 200 final status | 404, 400 |
| `GET` | `/api/v1/rounds/{n}/results?offset=&limit=` | 200 list (limit defaults to 100) | 404, 400 |
| `POST` | `/api/v1/seats/release` body `{studentId, round, poolId}` | 200 `{released:true}` | 400 `INVALID_REQUEST`, 503 `STORE_UNAVAILABLE` |
| `POST` | `/api/v1/seats/upgrade` body `{studentId, round, oldPool, newPool}` | 200 `{upgraded:bool}` | 400, 503 |
| `GET` | `/api/v1/jobs/failed` | 200 failure list | |

## External Integration

E2 interfaces with other system components via two clean Go contracts defined in `internal/ports`:
- **E1 (DBMS Store)**: Owns ACID database persistence, final vacancy checks, and per-year write serialization. The real adapter (`internal/clients/e1http`) bridges to E1's Node service over HTTP, translating `RANK_ORDER_REQUIRED` to `ErrRankOrder`, `STALE_DECISION` to `ErrStale`, and network/5xx timeouts to `ErrTransient`.
- **E3 (DSA Planner)**: Produces sorted candidate job lists and heuristic seat proposals. The real adapter (`internal/clients/e3http`) queries E3 without modifying engine core logic.
