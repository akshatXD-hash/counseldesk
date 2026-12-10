# Implementation phases

## Phase 1 — schema foundation (complete)

All three source files were reviewed. The initial eleven models, fixtures,
offline tests and synthetic student generator were implemented.

## Phase 2 — E1 transaction services (implemented)

Reference checks, configuration, preferences, rank-ordered allocation, acceptance,
release, upgrade, round transitions, results, auditing and reconciliation are now
implemented. CounsellingCycle and SeatHolding extend the schema to thirteen models.
Atlas integration tests cover real transactions and three rounds. The engine uses
the existing cluster; no local MongoDB download is required.

The coordinator serializes mutations per academic year. Rank, eligibility and
capacity freeze after opening. Reservation changes use new rule versions for later
rounds. Performance targets remain unmeasured.

## Phase 3 — E2 and E3 integration

Integrate bounded workers, retries, cancellation, progress tracking and optimized
merit/preference logic through the authenticated `/internal/v1` HTTP routes or trusted in-process
`backend/services/index.js` calls. Preserve rank order and
E1's authoritative checks. Measure 10,000-student and 500-user targets. The current
selector and coordinator provide a correctness baseline.

## Phase 4 — E4 authentication and portals

The backend implements login, rotating persistent sessions, role/ownership
checks, shared rate limiting, strict HTTP validation and all documented routes.
AuthSession, RefreshCredential and RateLimit extend the schema to sixteen models.
The Render Blueprint, health checks, bootstrap CLI and bounded shutdown are ready.
Atlas integration tests exercise the API and session persistence across restarts.

React dashboards, password reset, self-registration and allotment letters remain.
Resolve payment and certificate-verification scope before implementing them.

## Phase 5 — operational handover

Configure and deploy Render, then verify readiness and login on the public URL.
Exercise backup/restore, privacy controls and usability. Process restart and
persisted sessions are covered by the local HTTP/Atlas integration suite. Define
monitoring and reconciliation procedures and complete requirements traceability.
Official counselling rules, real admissions and rank generation remain out of scope.
