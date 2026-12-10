# E3: Merit-Based Allocation & Preference Engine (JavaScript)

E3 is the **decision engine** of the CounselDesk KCET seat-allotment system. Given a snapshot of
candidates, their locked preferences, the seat matrix and the quota rules, it decides **who gets
which seat** — in strict merit order, honouring every candidate's preference order and quota
eligibility, with age tie-breaks, reserved and horizontal quotas, and seat upgrades.

E3 is a **pure, synchronous, deterministic** core: no database, no network, no clock, no
randomness. The same input always produces the same decisions, so every allotment is
reproducible and auditable. It allocates **10,000 candidates × 25 preferences in ~76 ms** and is
verified against an independent reference allocator on 1,000+ randomized rounds.

The core is exposed to the rest of the system through a small, dependency-free **HTTP service**
that implements E2's `Planner` contract, deployed at **https://dsa-engine.onrender.com**.

> ⚠️ **Policy status.** Seat codes, roster order and quota rules in this repository are
> **fixtures** shaped like KCET codes, not confirmed KEA policy. Real rules plug in as data —
> see [`docs/policy-assumptions.md`](docs/policy-assumptions.md).

## How allocation works

```mermaid
flowchart TD
    A[Allocation context] --> B[validateContext<br/>check everything before any seat moves]
    B --> C[orderCandidates<br/>rank ↑, same rank → older first]
    C --> D[compileRoster<br/>quota rules → fast checks, once per run]
    D --> E{Next candidate<br/>in merit order}
    E -->|withdrawn| S[SKIPPED]
    E -->|holds a seat| H[Search only STRICTLY BETTER seats]
    E -->|fresh| F[resolveEligibility<br/>seat codes in roster priority]
    F --> G[selectBestSeat<br/>preference 1 → N, codes in roster order]
    H --> G
    G -->|found| K[consume seat<br/>upgrade: take new, then release old]
    G -->|none| U[UNALLOCATED / RETAINED]
    K --> E
    U --> E
    S --> E
    E -->|done| R[Decisions + final seat counts + counters]
```

---

## Architecture Overview

```
                ┌──────────────────────────────┐
                │      E4: Web / API Gateway   │
                └──────────────┬───────────────┘
                               │ HTTP REST
                               ▼
                ┌──────────────────────────────┐
                │ E2: Worker Pool & Concurrency│
                └───────┬──────────────┬───────┘
     Planner interface  │              │  Store interface
     (RoundJobs/Propose)▼              ▼  (Process/Release/Upgrade)
        ┌──────────────────────┐  ┌──────────────────────┐
        │  E3: DSA Engine      │  │  E1: DBMS Store      │
        │  HTTP on Render      │  │  ACID, final commit  │
        └──────────────────────┘  └──────────────────────┘
```

### Inside E3

```
┌──────────────────────────────────────────┐
│       E3: DSA Allocation Engine          │
│  ┌────────────────────────────────────┐  │
│  │ 0 server/app.js       (HTTP layer) │  │
│  ├────────────────────────────────────┤  │
│  │ 1 validateContext     (fail-fast)  │  │
│  │ 2 orderCandidates     (sort|heap)  │  │
│  │ 3 compileRoster       (Set checks) │  │
│  │ 4 resolveEligibility  (per cand.)  │  │
│  │ 5 selectBestSeat      (pref-major) │  │
│  │ 6 SeatPoolIndex       (nested Map) │  │
│  └────────────────────────────────────┘  │
└──────────────────────────────────────────┘
```

0. **server/app.js** is the only part that does I/O: HTTP, JSON and the in-memory round plans.
   It lives outside `src/`, so the allocation core below stays pure.
1. **validateContext** checks the entire input before a single seat moves. Any problem throws an
   `E3Error`; there is never a half-finished round.
2. **orderCandidates** puts candidates in merit order: rank ascending, same rank → older first.
3. **compileRoster** turns the quota rules into `Set`-based checks, once per round.
4. **resolveEligibility** works out which seat codes each candidate may claim, once per candidate.
5. **selectBestSeat** walks preference 1 → N, trying eligible codes in roster order; the first free
   seat wins. For upgrades it only considers seats **strictly better** than the one held.
6. **SeatPoolIndex** holds the working seat counts; `consume` / `release` are the only way to change them.

**Two rules decide every allotment:**

- **Merit first** — a better rank always chooses first, but only from seats it is eligible for.
  A reserved seat can go to a lower-ranked eligible candidate while a higher-ranked ineligible one
  goes unallocated.
- **Preference before quota** — a reserved seat at choice 1 beats an open seat at choice 2. Within
  one choice, the roster order decides which quota is tried first.

---

## DSA Concepts & Algorithms

### Data structures

| Concept | What E3 uses it for | Cost |
|---|---|---|
| **Binary min-heap** (priority queue) | Optional merit ordering. Array-backed tree (children at `2i+1`, `2i+2`), *hole technique* in sift-up/sift-down (half the writes of swapping), bottom-up **O(n) heapify** | build O(n), push/pop O(log n), peek O(1) |
| **Hash map** (`Map`), nested | Seat inventory `college → branch → seatCode → pool`. Nesting makes composite keys **collision-safe** (`"a"+"bc"` can't equal `"ab"+"c"`) | O(1) average lookup / update |
| **Hash map** (`Map`), per round | HTTP service caches each round's decisions by student ID, so every `Propose` call is a lookup, not a re-allocation | O(1) per proposal |
| **Hash set** (`Set`) | Quota rule values (O(1) membership), duplicate detection for IDs, preferences and roster codes | O(1) average |
| **Arrays as ordered lists** | Preferences in submitted order; roster order = quota priority | O(1) index access |
| **Immutable records** (`Object.freeze`, defensive copies) | Inputs are never mutated; the compiled roster is shared read-only by every candidate | — |

### Algorithms

| Concept | Where it appears | Cost |
|---|---|---|
| **Greedy serial dictatorship** | The core mechanism: candidates choose one at a time in priority (merit) order, each taking their best available option | O(N) candidates |
| **Comparison sort with a multi-key comparator** | Default merit ordering via native sort (adaptive TimSort): rank, then date of birth | O(n log n); ~O(n) on pre-sorted input |
| **Lexicographic tuple comparison** | Seat position `(preferenceIndex, rosterPosition)`; an upgrade must be strictly smaller | O(1) |
| **Search with early exit / pruning** | Seat search stops at the first free seat (provably the best, given the search order); upgrade search stops at the held position | O(P·E) worst case per candidate |
| **Precomputation** | Roster compiled once per round; eligibility computed once per candidate, not per preference; a whole round computed once per snapshot for the HTTP service | saves repeated work at every level |
| **Single linear scan after sorting** | Detects unresolvable rank ties by checking adjacent pairs only | O(n) |
| **Fail-fast validation** | Whole input checked before allocation; unknown rules are rejected, never guessed | O(N·P + pools + R) |
| **Calendar arithmetic** | Gregorian leap-year rule; ISO dates compared as strings (text order = calendar order) | O(1) |

### Testing & measurement techniques

| Technique | Purpose |
|---|---|
| **Differential testing** against a reference oracle | A second, deliberately naive allocator (no Maps, no heap, no early exit, no shared code) must agree exactly with the engine |
| **Brute-force verification** | Seat search vs exhaustive search; date validator vs every calendar day 2000–2012 |
| **Property / invariant testing** | Merit order, seat conservation, eligibility and strictly-better upgrades on randomized rounds |
| **Seeded PRNG** (`mulberry32`) + **Fisher–Yates shuffle** | Random but reproducible test data; partial Fisher–Yates for distinct preferences |
| **HTTP integration tests** | A real server on a random port, called with `fetch`, checking every endpoint, error code and the size limit |
| **Benchmarking methodology** | Warm-ups, 30 timed runs, `process.hrtime.bigint()`, median and p95, result-equality assertion |

### Overall complexity

N candidates · P preferences each · R roster codes · E eligible codes per candidate

```
Time:   O(N log N  +  N·R  +  N·P·E)       per round (once per loaded snapshot)
        O(1)                               per Propose call over HTTP
Space:  O(N + pools)
```

The linear `N·P·E` term dominates in practice — benchmark scaling is near-linear.

---

## DSA Concepts Verification

| Concept | Implementation Location | Verified By Test |
|---|---|---|
| Binary min-heap (push/pop, O(n) heapify) | `src/structures/min-priority-queue.js` | `push after pop (interleaved) always yields the current minimum` · `from() builds a valid heap in O(n), copies the array, and handles empty input` · `5000 random numbers drain fully sorted (push and from() agree with toSorted)` |
| Heap ordering ≡ sort ordering | `src/core/order-candidates.js` | `heap method returns exactly the same order as sort (rank + age ties, shuffled)` |
| Merit comparator (rank, then age) | `src/core/order-candidates.js` | `compareCandidates: a better (smaller) rank always wins, regardless of age` · `same rank is split by age: the older candidate comes first` |
| Unresolvable tie detection (linear scan) | `src/core/order-candidates.js` | `same rank and same birth date is ambiguous` |
| ISO date validation & comparison | `src/core/dates.js` | `every day from 2000 to 2012 is valid and strictly increasing as text` |
| Nested hash map, collision-safe keys | `src/structures/seat-pool-index.js` | `ids that would collide if joined as strings stay separate` |
| Capacity guards (no overselling) | `src/structures/seat-pool-index.js` | `consume() decrements; consuming an empty pool throws POOL_UNDERFLOW` · `release() increments; releasing a full pool throws POOL_OVERFLOW` |
| Immutability / defensive copies | `src/structures/seat-pool-index.js`, `src/core/allocate-round.js` | `never mutates the input pools (frozen input still works)` · `frozen input is never mutated; repeated runs and heap vs sort give identical results` |
| Set-based quota rules (AND across keys) | `src/resolvers/eligibility-resolver.js` | `requirements combine with AND: rural alone does not unlock SCR` · `priority comes from roster order, not from code names` |
| Quota resolver correctness | `src/resolvers/eligibility-resolver.js` | `matches a simple reference implementation on 2000 random candidates` |
| Preference-major greedy search | `src/algorithms/select-best-seat.js` | `preference-major: a reserved seat at preference 1 beats GM at preference 2` |
| Lexicographic upgrade bound | `src/algorithms/select-best-seat.js` | `limit: same preference, better roster code counts as better (SCG -> GM)` |
| Early-exit search ≡ exhaustive search | `src/algorithms/select-best-seat.js` | `matches a brute-force search on 2000 random cases (with and without a limit)` |
| Fail-fast validation | `src/validation/validate-context.js` | `roster requires: unknown keys are UNSUPPORTED_POLICY, bad values are INVALID_RULESET` · `holdings: shape, known pool, and never more holdings than occupied seats` |
| Merit with quotas | `src/core/allocate-round.js` | `a reserved seat goes to a worse-ranked eligible candidate, not a better-ranked ineligible one` |
| Upgrade: consume new, release old | `src/core/allocate-round.js` | `upgrade to a better preference: consume the new seat, release the old one` |
| Single-pass release semantics | `src/core/allocate-round.js` | `a seat released by an upgrade goes to a LATER candidate; an EARLIER one is not revisited` · `03-upgrade-chain.json: Upgrade chain inside one pass` |
| Randomized invariants | `tests/allocate-round.test.js` | `invariants hold on 50 random rounds of 300 candidates with holdings and upgrades` |
| Differential testing vs oracle | `tests/reference-oracle.js` | `engine == oracle on 1000 random small rounds (5-40 candidates)` · `engine == oracle on 20 larger rounds (300 candidates), with heap ordering too` |
| Compute-once plan, O(1) proposals over HTTP | `server/app.js` | `round flow: load snapshot, then jobs and proposals for E2` · `a bad snapshot is rejected and the previously loaded plan is kept` |

---

## HTTP API

**Base URL:** `https://dsa-engine.onrender.com` · locally `http://localhost:8081` (`npm start`)

Every response uses the same envelope as E2:

```json
{ "success": true,  "data": { ... }, "error": null }
{ "success": false, "data": null,    "error": { "code": "ROUND_NOT_LOADED", "message": "..." } }
```

| Method & path | Purpose |
|---|---|
| `GET /health` | Liveness: `{ engine: "e3", status: "ok", version }` |
| `PUT /api/v1/rounds/{n}/context` | Load a round snapshot (the `allocateRound` input). E3 computes the whole round once and keeps the plan in memory |
| `GET /api/v1/rounds/{n}` | Round summary: snapshotId, job count, counters |
| `GET /api/v1/rounds/{n}/jobs` | **E2 `RoundJobs`**: `[{ sequence, rank, studentId }]` in strict merit order (skipped candidates excluded) |
| `GET /api/v1/rounds/{n}/proposals/{studentId}` | **E2 `Propose`**: `{ poolId, previousPoolId, outcome, reason, seat }`; `poolId` is `""` when there is no proposal |
| `GET /api/v1/rounds/{n}/results?offset=0&limit=100` | Paginated decisions (limit 1–1000) |
| `DELETE /api/v1/rounds/{n}` | Clear a loaded round |
| `POST /api/v1/allocate` | Stateless: full context in, full result out |

`{n}` must be `1`, `2` or `3` (same rule as E2).

| Error code | HTTP | Cause |
|---|---|---|
| Any `E3Error` code (`INVALID_CONTEXT`, `UNKNOWN_SEAT_CODE`, …) | 400 | Invalid snapshot; a previously loaded plan is kept |
| `INVALID_JSON` · `INVALID_ROUND` · `INVALID_REQUEST` | 400 | Malformed body, round not 1–3, bad pagination |
| `ROUND_NOT_LOADED` · `STUDENT_NOT_FOUND` | 404 | No snapshot loaded for that round; student not in the round |
| `NOT_FOUND` · `METHOD_NOT_ALLOWED` | 404 / 405 | Unknown path or wrong method |
| `PAYLOAD_TOO_LARGE` | 413 | Body over the limit (default 50 MB, env `MAX_BODY_MB`) |
| `INTERNAL_ERROR` | 500 | Unexpected server error |

Example proposal (`GET /api/v1/rounds/1/proposals/U1`, upgrade-chain fixture):

```json
{
  "success": true,
  "data": {
    "round": 1, "studentId": "U1",
    "poolId": "A", "previousPoolId": "B",
    "outcome": "UPGRADED", "reason": "BETTER_SEAT_FOUND",
    "seat": { "poolId": "A", "collegeId": "A", "branchId": "CS", "seatCode": "GM", "preferenceIndex": 0, "rosterPosition": 0 }
  },
  "error": null
}
```

> **Hosting note:** the service runs on Render's free tier. It sleeps after ~15 minutes idle (the
> first request then takes ~30–50 s) and **loaded round plans are kept in memory**, so they are lost
> on sleep or redeploy. Load the round context immediately before starting a round.

---

## Guide for E2 (Worker Pool & Concurrency Engine)

> **Status: live** at `https://dsa-engine.onrender.com`.

E3 implements E2's `ports.Planner` interface over HTTP:

```go
type Planner interface {
    RoundJobs(ctx context.Context, round int) ([]Job, error)
    Propose(ctx context.Context, j Job) (PoolID, error)
}
```

| E2 call | E3 endpoint | Read |
|---|---|---|
| *(before the round)* | `PUT /api/v1/rounds/{n}/context` | `data.jobs`, `data.counters` |
| `RoundJobs(round)` | `GET /api/v1/rounds/{n}/jobs` | `data[]` → `Job{Rank, StudentID}`; use `sequence` as the commit order |
| `Propose(job)` | `GET /api/v1/rounds/{n}/proposals/{studentId}` | `data.poolId` (`""` = no proposal) |

- **Act only on `outcome` `ALLOTTED` or `UPGRADED`.** For `RETAINED` the student keeps their seat;
  E2 should not call `ProcessStudent` with an empty proposal, or E1's fallback could move them.
- **Upgrades:** `previousPoolId` → `UpgradeRequest.OldPool`, `poolId` → `UpgradeRequest.NewPool`.
- **Commit order:** two students can share a rank (age decides), so `sequence` — not `rank` — is
  the strictly increasing order E1 should enforce.
- **JSON** is camelCase (`studentId`, `poolId`). Go's `encoding/json` matches field names
  case-insensitively, so structs work without tags.
- Proposals come from a **snapshot**. If E1's data has changed, E1 rejects with `STALE_DECISION`
  and E2 falls back as documented in E2's guide.
- E3 is synchronous and single-threaded by design. Concurrency, retries, idempotency keys and
  backpressure belong to E2.

## Guide for E1 (DBMS / Storage Engine)

> **Status: planned contract.** E3's input is defined; the adapter that builds it from E1's
> database is not built yet.

E1 is the transactional authority. E3 never writes to the database. The round snapshot sent to
`PUT /api/v1/rounds/{n}/context` is built from E1's data:

| E1 data | E3 input field |
|---|---|
| Candidate rank, date of birth | `rank`, `dateOfBirth` |
| Verified category / rural / Kannada / region / special claims | `facts` (**verified claims only**) |
| Locked preference list | `preferencesLocked`, `preferences[]` |
| Current allotment + Choice 2 (upgrade) | `currentHolding: { poolId, upgradeRequested }` |
| Withdrawn (Choice 4) | `status: 'WITHDRAWN'` |
| Seat matrix | `seatPools[]` with `availableSeats` **net of seats already held** |
| Data version | `snapshotId` (echoed back in E3's output) |

E1 must still re-check every decision inside its transaction (vacancy, eligibility, commit order).
E1 can verify that a decision is **feasible**; it cannot verify it is **optimal** without
replaying the round in merit order or re-running E3.

## Guide for E4 (Web / Frontend)

E4 never calls E3 directly — results reach it through E2's API. E3's outcome and reason codes are
designed to be shown to students as-is:

| Outcome | Reason codes |
|---|---|
| `ALLOTTED` | `SEAT_ALLOTTED` |
| `UPGRADED` | `BETTER_SEAT_FOUND` |
| `RETAINED` | `UPGRADE_NOT_REQUESTED` · `NO_BETTER_SEAT` · `PREFERENCES_NOT_LOCKED` |
| `UNALLOCATED` | `NO_PREFERENCES` · `NO_ELIGIBLE_SEAT_CODE` · `NO_SEAT_AVAILABLE` |
| `SKIPPED` | `WITHDRAWN` · `WITHDRAWN_WITH_HOLDING` · `PREFERENCES_NOT_LOCKED` |

---

## Library API

```js
import { allocateRound, Outcomes, E3Error } from './src/index.js';

try {
  const result = allocateRound(context);            // optional: { orderingMethod: 'heap' }
  for (const d of result.decisions) {
    if (d.outcome === Outcomes.UPGRADED) console.log(d.candidateId, d.previousSeat, '→', d.seat);
  }
} catch (e) {
  if (e instanceof E3Error) console.error(e.code, e.details);   // nothing was allocated
}
```

### Input

```text
context
├─ roundId, academicYear           strings
├─ snapshotId?                     echoed back for E1
├─ ruleSet
│  ├─ id, version
│  ├─ strategy: 'ORDERED_FIRST_FIT'
│  ├─ inventoryMode: 'DISJOINT_POOLS'
│  └─ roster: [{ code, requires }]       array order = quota priority
├─ seatPools: [{ id, collegeId, branchId, seatCode, totalSeats, availableSeats }]
└─ candidates: [{
     id, rank, dateOfBirth?, status: 'ACTIVE' | 'WITHDRAWN',
     facts: { verticalCategory, rural, kannadaMedium, govtEligible, region, specialClaims[] },
     preferencesLocked, preferences: [{ collegeId, branchId }],
     currentHolding: null | { poolId, upgradeRequested }
   }]
```

Quota rules are **data, not code**. Keys combine with AND; anything unsupported is rejected:

```js
{ code: 'GM',  requires: {} }                                          // open to all
{ code: 'SCR', requires: { verticalCategory: ['SC'], rural: true } }   // SC and rural
{ code: 'GMH', requires: { region: ['KK'] } }                          // Kalyana-Karnataka region
```

### Output

```text
{ roundId, academicYear, ruleSetId, ruleSetVersion, snapshotId,
  decisions: [{ candidateId, rank, outcome, reason, seat, previousSeat }],   // merit order
  seatPools: [...final counts, input order],
  counters:  { candidates, byOutcome, seatsConsumed, seatsReleased } }
```

### Error Codes

Every failure is an `E3Error` with a stable `code` and structured `details`.

| Code | Cause |
|---|---|
| `INVALID_CONTEXT` | Missing or malformed top-level field |
| `INVALID_RULESET` · `UNSUPPORTED_POLICY` | Bad rule set, or a strategy / inventory mode / rule key E3 does not support |
| `INVALID_OPTION` | Unknown `orderingMethod` |
| `INVALID_POOL` · `DUPLICATE_POOL` · `UNKNOWN_SEAT_CODE` | Bad seat matrix entry, duplicate pool, or a seat code not in the roster |
| `UNKNOWN_POOL` · `POOL_UNDERFLOW` · `POOL_OVERFLOW` | Internal capacity guards (indicate a bug, never expected) |
| `INVALID_CANDIDATE` · `DUPLICATE_CANDIDATE_ID` · `INVALID_DATE_OF_BIRTH` | Bad candidate data |
| `AMBIGUOUS_RANK_TIE` | Same rank and age cannot separate them (KEA would use a draw of lots) |
| `INVALID_PREFERENCES` | Malformed or duplicate preferences |
| `INVALID_HOLDING` · `HOLDINGS_EXCEED_CAPACITY` | Bad current-seat data, or more holders than occupied seats |

---

## Performance

In-memory · Node 24 · Intel i7-11370H · median of 30 runs after 5 warm-ups

| Candidates (25 preferences) | Full round, median | p95 |
|---|---|---|
| 1,000 | 7.5 ms | 10.8 ms |
| 5,000 | 36.5 ms | 46.6 ms |
| **10,000** | **75.7 ms** | 96.2 ms |

| Ordering 10,000 candidates | Native sort | Binary min-heap |
|---|---|---|
| Shuffled input | 1.72 ms | 1.46 ms |
| Already rank-ordered | **0.29 ms** | 1.25 ms |

- Scaling is near-linear (5× candidates → 4.9× time).
- Ordering is ~2% of round time. Heap and sort tie on shuffled input; sort is 2–5× faster on
  pre-ordered input (what a database `ORDER BY rank` returns), so sort is the default.
- Over HTTP, a round is computed once when its snapshot is loaded; each `Propose` is then a map
  lookup.
- Figures exclude database and network time; they show E3 will not be the bottleneck, not that
  the whole system meets its end-to-end targets.

---

## Developer Commands

Requires **Node.js 22+**. No dependencies.

```bash
# Run all 124 tests (Node's built-in test runner)
npm test

# Re-run tests on every save
npm run test:watch

# Run one test file
node --test tests/reference-oracle.test.js

# Start the HTTP service on :8081 (or the PORT env var)
npm start

# Print a small KCET-style round (quotas, age tie-break, upgrade, release)
npm run demo

# Benchmark: sort vs heap, full rounds at 250 / 1,000 / 5,000 / 10,000 candidates
npm run benchmark
npm run benchmark -- --quick
```

## Project Structure

```text
src/                                 pure allocation core (no I/O)
├─ index.js                          public API
├─ errors.js                         E3Error + frozen ErrorCodes
├─ core/
│  ├─ allocate-round.js              round coordinator
│  ├─ order-candidates.js            merit order (sort | heap) + tie detection
│  └─ dates.js                       ISO date validation, age comparison
├─ structures/
│  ├─ seat-pool-index.js             nested-Map seat inventory
│  └─ min-priority-queue.js          binary min-heap
├─ validation/validate-context.js    fail-fast input gatekeeper
├─ resolvers/eligibility-resolver.js quota rules → eligible seat codes
└─ algorithms/select-best-seat.js    preference-major search, upgrade bound
server/                              HTTP service (the only I/O)
├─ app.js                            routes, envelope, per-round plans
└─ start.js                          npm start
tests/                               13 test files, helpers, reference oracle
fixtures/scenarios/                  hand-checked KCET-style rounds (JSON)
scripts/demo-round.js                npm run demo
benchmarks/run-benchmark.js          npm run benchmark
docs/                                decision log, policy assumptions
```

## Limitations & Roadmap

- [x] Planner HTTP service for E2's `RoundJobs` / `Propose`, deployed on Render
- [ ] Confirm seat codes, roster order and eligibility from official KEA documents
- [ ] E1 snapshot adapter and `snapshotId` staleness check
- [ ] Agree with E1/E2 on `sequence` as the commit order and on `RETAINED` handling
- [ ] Persist loaded round plans (currently in memory; lost on restart)
- [ ] Special-category phases and conversion of unfilled seats to GM
- [ ] Multi-pass rounds, only if official policy requires them

Current behaviour to be aware of: one pass per round (released seats reach later candidates
only); a withdrawn candidate's seat is not released by E3 (E1 owns cancellation). See
[`docs/decision-log.md`](docs/decision-log.md) for every design decision and its status.
