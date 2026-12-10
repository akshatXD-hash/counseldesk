# CounselDesk

JavaScript/Mongoose DBMS engine for engineering college seat allocation. The schema
and E1 transaction services are implemented. E2 workers, E3 optimizations and E4's
authenticated HTTP APIs and portals are separate integration phases.

## Setup

Use Node.js 22 or later:

```sh
npm ci
npm test
npm run schema:check
```

Configure your existing Atlas connection in ignored `backend/.env`, using
`backend/.env.example`. No local MongoDB installation or download is needed.

```sh
npm run db:init
npm run test:integration
```

The integration suite creates a randomly named `counseldesk_test_*` database on
Atlas and deletes only that database when finished. It exercises real transactions,
rollback, duplicate requests, rank checks, release, upgrade and three rounds.
Your database user needs permission to create and drop that temporary database.

Initialization must run with application writers stopped. It adds the 13 model
collections/indexes and the seat-capacity validator. It backfills SeatHolding
records from active phase 1 allocations and retires only the old
`one_held_seat_per_student_year` partial Allocation index. Conflicting holdings
stop migration. Initialization is not atomic; resolve conflicts before rerunning.

## Implemented services

- Administrator-managed students, verification, colleges, branches, rules and pools.
- Reference validation, preference editing with version checks, locking and deadlines.
- Rank-ordered allocation with eligibility and authoritative vacancy checks.
- Atomic acceptance, release and upgrade, preserving the old seat on failure.
- Repeat-safe allocation results and seat decisions.
- Round transitions and complete-result publication.
- Audit history, published results and seat-count reconciliation.

Read the [service integration guide](docs/dbms-services.md) before connecting E2,
E3 or E4. Actors must come from trusted sessions, never browser request bodies.

## Structure

```text
backend/
  config/          Connection, initialization and database validation
  constants/       Workflow states
  models/          Thirteen Mongoose schemas
  services/        E1 transaction and data services
  controllers/     Reserved for E4 HTTP handlers
  middlewares/     Reserved for E4 authentication
  routes/          Reserved for E4 API routes
  fixtures/        Synthetic schema examples
  seeds/           Official college catalogue and synthetic student generator
  scripts/         Initialization, validation and demo setup
  tests/           Offline and Atlas integration tests
frontend/          Portal phase notes
docs/              Requirements, schema, services and phases
```

The layout follows the actual [Flexio repository](https://github.com/akshatXD-hash/flexio).
One repository and database are shared by the modules.

## Synthetic data

Generate a local file with 250 students, or choose 200–300:

```sh
npm run seed:students
npm run seed:students -- --count 300 --year 2026
```

Output is `backend/seeds/generated/students.json`, ignored by Git. Default data
has 200 verified, 25 pending and 25 rejected students, unique identities/ranks,
and independently salted bcrypt hashes of random discarded passwords. These are
allocation-test records, not shared login accounts. Categories are illustrative.

```sh
npm run seed:students -- --write
npm run seed:counselling
```

The second command imports the 229 official college/campus records described
below, then initializes the demonstration catalogue: the local student file (or
250 generated students if absent), two additional synthetic colleges, six demo
branches, 30 demo category pools with 150 seats, one synthetic administrator/rule
set, and three draft rounds. The six branches and 150 seats belong only to the
synthetic colleges. Official courses and quotas are not imported by this command.
Dates are relative to the first setup run. Preferences and allocation results are
not fabricated; submit choices and execute services to produce them.

Seed writes preserve existing records and timestamps. Email/rank conflicts roll
back the student batch. Seeds refuse changes after a round opens. Full demo setup
spans several operations and can be rerun after interruption; it does not reset
vacancies or overwrite existing records. Use a dedicated development database.

## Official college catalogue

The supplied Karnataka seat matrix, notification **ED 101 TEC 2026, 29 June 2026**,
is transcribed in
[`backend/seeds/data/karnataka-colleges-2026.json`](backend/seeds/data/karnataka-colleges-2026.json).
It contains **229 institutions/campuses from 241 summary listings**, with names,
locations, printed addresses where supplied, institution classifications and
per-listing PDF references for academic year 2026–27.

```sh
npm run seed:colleges
npm run seed:colleges -- --write
```

The first command validates the bundled catalogue without a database connection.
The second inserts it into the Atlas database configured in `backend/.env`. It
does not create students, branches, seat pools or rounds. Repeat runs preserve
existing IDs, timestamps and administrator edits; identity conflicts abort the
batch. Writes stop after a 2026 round leaves DRAFT.

`KA2026_*` identifiers are internal seed identifiers, **not official KEA college
codes**. Aided/unaided and government/higher-fee listings share college identities;
separately listed campuses retain separate records. Read the
[source mapping and import limits](docs/official-colleges.md) before importing
official branch capacities or reservation rules.

## Limits

Mutations are serialized per academic year for correctness. The 10,000-student and
500-user performance targets have not been measured. Authentication, HTTP routes,
frontend, allotment letters, backup automation and deployment remain separate.
Rank, eligibility and capacities freeze once counselling opens. Later-round rule
changes require a new RuleSet version. Payments and certificate-review workflows
remain pending the Gate 0/Gate 1 scope decision.

- [Source analysis](docs/requirements-analysis.md)
- [Schema dictionary](docs/schema.md)
- [Remaining phases](docs/phases.md)

## Render deployment status

**The HTTP API is still to be built.** This repository currently provides Mongoose
models, JavaScript services and CLI scripts. There is no Express dependency,
listening server, `start` script or implemented HTTP endpoint. The routes below
are the proposed E4 API contract, not URLs that work on the current checkout.
Render hosts the eventual API; the counselling routes are application requirements.

Before deploying, add `backend/app.js` for middleware and routes,
`backend/server.js` for startup/shutdown, and controllers in the existing
`backend/controllers/`, `backend/routes/` and `backend/middlewares/` folders.
Controllers should call the existing `dbms` services. Add the HTTP framework,
request validation, authentication, authorization, CORS and rate limiting.
Add a backend `start` script running `node server.js`, plus a root `start` script
delegating to `npm run start --workspace backend`.

### Render service settings

Use these settings **after implementing the server and start scripts**:

| Setting | Planned value |
| --- | --- |
| Service type / runtime | Web Service / Node |
| Repository / branch | `akshatXD-hash/dbms-engine` / `main` |
| Root directory | Repository root; leave the field blank to retain npm workspace resolution |
| Build command | `npm ci` |
| Start command | `npm start` (must be added first) |
| HTTP health check path | `/health/ready` (must be implemented first) |
| Listener | `0.0.0.0`, using `Number(process.env.PORT || 10000)` |
| Node version | Pin the version validated in CI; this change was tested on Node `24.18.0` |

Connect to Atlas once during startup. On SIGTERM, mark readiness false, stop
accepting requests, drain bounded in-flight work and disconnect MongoDB. Run
database initialization separately with application writers stopped; builds and
server startup must not run migrations or seed commands. See Render's
[Node deployment guide](https://render.com/docs/deploy-node-express-app) and
[web-service port requirements](https://render.com/docs/web-services#port-binding).

### Runtime environment

| Variable | Status / purpose |
| --- | --- |
| `MONGODB_URI` | Already read by E1; use the existing Atlas connection as a secret |
| `MONGODB_DB_NAME` | Already required by E1; choose the intended environment database explicitly |
| `NODE_ENV=production` | Configure for the future HTTP server |
| `PORT` | Read Render's supplied port in the future listener |
| `CORS_ORIGINS` | Proposed API setting; implement an explicit frontend-origin allowlist |
| `AUTH_SIGNING_KEY`, `AUTH_ISSUER`, `AUTH_AUDIENCE` | Proposed settings if using signed bearer tokens; implement signature, expiry and claim validation |
| `INTERNAL_API_TOKEN` | Proposed server-to-server credential for E2/E3; implement verification and rotation; never send it to a browser |

Only the two `MONGODB_*` variables are currently consumed by application code.
Store deployment credentials in Render's
[environment settings](https://render.com/docs/configure-environment-variables),
not in Git. Use the service's
[outbound IP ranges](https://render.com/docs/outbound-ip-addresses) for Atlas network
access. Keep database storage in Atlas and durable sessions/jobs in a persistent
store, rather than process memory.

Local `db:init` and `seed:counselling` npm scripts require `backend/.env` via
`--env-file`. In a deployment environment with injected variables, an operator can
run `node backend/scripts/init-db.js` from the repository root during maintenance.
Do not run synthetic counselling setup on a production database.

### Health endpoints

| Method / route to implement | Access | Required behavior |
| --- | --- | --- |
| `GET /health/live` | Public | `200 {"status":"ok"}` when the HTTP process is responsive; no database query |
| `GET /health/ready` | Public / Render | `200 {"status":"ready"}` only after startup and a bounded Atlas ping; `503 {"status":"unavailable"}` when unavailable or draining |

Use `/health/ready` as the Render HTTP health check and finish its database check
within a short timeout, such as two seconds. Return no credentials, topology or
driver errors. Render accepts successful HTTP health responses within five
seconds; see its [health-check documentation](https://render.com/docs/health-checks).

### Authentication endpoints

All authentication handlers and token/session persistence are new work.

| Method / route to implement | Access | Body / result |
| --- | --- | --- |
| `POST /api/v1/auth/students/login` | Public, rate limited | `{ academicYear, email, password }`; validate the student account and issue its session |
| `POST /api/v1/auth/admins/login` | Public, rate limited | `{ email, password }`; require an ACTIVE admin and issue its session |
| `POST /api/v1/auth/refresh` | Valid refresh credential | Rotate a persisted refresh credential and issue a new access token |
| `POST /api/v1/auth/logout` | Authenticated session | Revoke its refresh/session credentials; use bounded access-token expiry |
| `GET /api/v1/auth/me` | Authenticated | Return a sanitized identity and permitted role |

Middleware must derive `{ type: 'Student', id }` or `{ type: 'Admin', id }` from
verified credentials. Never accept `actor`, role, verification or rank claims from
request bodies as authority. Admin mutations require an ACTIVE SUPER_ADMIN or
COUNSELLING_ADMIN; the existing services do not grant AUDITOR access to their
admin reports. Synthetic seed passwords are discarded, so seeded students and the
demo administrator are not usable login accounts. Provision real credentials
through an authenticated account-management flow.

### Catalogue read endpoints

Base path: `/api/v1`. These routes can be public with sanitized responses.

| Method / route to implement | Query / result | Existing service or new work |
| --- | --- | --- |
| `GET /colleges` | `academicYear`, optional `type`, `location`, bounded `page`/`limit`; active institution metadata | New paginated College query; for the official year filter use `matrixListings.academicYear` |
| `GET /colleges/:collegeId` | Active institution and its source listings | New sanitized College lookup |
| `GET /colleges/:collegeId/branches` | Active programmes belonging to that college | New paginated Branch query |
| `GET /seat-pools` | Required `academicYear`; eligible catalogue pools with college/branch details | `reports.catalogue`; add bounded filtering/pagination in the read service |
| `GET /rounds` | Required `academicYear`; public schedule and status | New sanitized Round query |
| `GET /rounds/:roundId` | Public round schedule, status and decision window | New sanitized Round lookup |

The existing `reports.catalogue` returns seat pools, not a standalone list of all
colleges. The 229 official institutions have no imported official branch/seat
pools yet, so `/colleges` must query College separately. Use ObjectIds in route
parameters; `KA2026_*` source identifiers are not official KEA institution codes.

### Administrator catalogue endpoints

Base path: `/api/v1/admin`. Every route requires an authorized administrator.
The HTTP handlers are new; the listed service methods already exist.

| Method / route to implement | Body | E1 service |
| --- | --- | --- |
| `POST /students` | `{ data, password }`; Student fields excluding `passwordHash` | `catalogue.createStudent` |
| `PATCH /students/:studentId/verification` | `{ verificationStatus, eligibilityGroups }` | `catalogue.verifyStudent` |
| `POST /colleges` | `{ data }`; College fields including optional official metadata | `catalogue.createCollege` |
| `POST /branches` | `{ data }`; active college ObjectId and programme fields | `catalogue.createBranch` |
| `POST /rule-sets` | `{ data }`; year, version, name and ordered category rules | `catalogue.createRules` |
| `PUT /seat-pools` | `{ data: { academicYear, college, branch, category, totalSeats } }` | `catalogue.configurePool` |
| `POST /rounds` | `{ data }`; year, roundNumber, name, ruleSet and dates | `catalogue.createRound` |

The server supplies the actor and requestId. `configurePool` identifies a pool by
year, branch and category; callers cannot set `availableSeats`. Student eligibility
and capacity changes freeze once counselling starts. Rule-set changes create new
versions. Generic update/delete routes for allocations, holdings, results or
vacancies would bypass invariants and are not part of this contract.

### Student preferences and results

Base path: `/api/v1`. Require a Student session and derive studentId from it.

| Method / route to implement | Body / response | Existing service or new work |
| --- | --- | --- |
| `GET /me/rounds/:roundId/preferences` | Current choices, locked state and `__v` | New owner-authorized Preference read |
| `PUT /me/rounds/:roundId/preferences` | `{ choices: [{ college, branch }], expectedVersion? }` | `preferences.save` |
| `POST /me/rounds/:roundId/preferences/lock` | No student ID in body; lock the current list | `preferences.lock` |
| `GET /me/rounds/:roundId/result` | Published RoundResult and populated allocation | `reports.result` |
| `GET /me/allocations` | Published allocation history | `reports.history`; add bounded pagination |

Omit `expectedVersion` when first creating preferences; supply the returned `__v`
when editing. Choice order is preference order. Saving/locking is allowed only in
the preference window; locked lists cannot be edited. A held seat must remain in
the next list. Results stay unavailable to students until the round is published.

### Seat decisions and round lifecycle

| Method / full route to implement | Access | Body / E1 service |
| --- | --- | --- |
| `POST /api/v1/me/allocations/:allocationId/decisions` | Owning student | `{ roundId, action }`, action ACCEPT / RELEASE / REQUEST_UPGRADE; `allocations.decide` |
| `PATCH /api/v1/admin/rounds/:roundId/status` | Admin | `{ status }`; `rounds.transition` |
| `GET /api/v1/admin/students/:studentId/rounds/:roundId/result` | Admin | `reports.result`, including preview before publication |
| `GET /api/v1/admin/students/:studentId/allocations` | Admin | `reports.history`; add bounded pagination |
| `GET /api/v1/admin/audit-events` | Admin | Required `academicYear`; `reports.auditHistory`; add bounded pagination |
| `GET /api/v1/admin/reconciliation` | Admin | Required `academicYear`; `reports.reconcile`, read-only consistency report |

Round transitions follow DRAFT → OPEN → LOCKED → PROCESSING → COMPLETED →
PUBLISHED. Completion/publication requires an outcome for every participating
student. Decisions require a published result and an open decision window.
REQUEST_UPGRADE retains the current seat until a later successful upgrade;
RELEASE is not permanent student withdrawal. Keep these checks inside E1 services.

### Internal engine endpoints

These routes are for trusted E2/E3 backends, separate from browser access. Both
require verified server credentials with an allocation-processing scope.

| Method / route to implement | Contract | Existing service or new work |
| --- | --- | --- |
| `GET /internal/v1/rounds/:roundId/pending-students` | Bounded `afterRank`/`limit`; ascending-rank participants lacking RoundResult | New worker query excluding WITHDRAWN, including unverified students and students without locked choices |
| `POST /internal/v1/rounds/:roundId/students/:studentId/process` | Optional `{ proposedSeatMatrixId }`; return the persisted RoundResult | `allocations.processStudent`; server supplies SYSTEM actor after verifying worker credentials |

E2 owns durable job scheduling, retry/backoff and monitoring. Process higher-ranked
students first and reschedule RANK_ORDER_REQUIRED failures. E3's proposal is checked
against E1's authoritative vacancy and preference selection. A replay returns the
existing student/round result. Do not run a whole counselling round in one HTTP
request or grant SYSTEM to an ordinary admin/student request. Round transitions
remain admin-authorized through the existing transition service.

### HTTP contract and release checks

Allowlist input fields, validate ObjectIds/enums/dates, parse year and pagination
queries as bounded integers, and reject oversized JSON bodies. Use a validated
`X-Request-Id` of 1–100 characters or generate one on the server for audited calls.
It is a correlation ID, not a blanket idempotency key: only the service's explicit
replay guarantees apply. Return `201` for new resources, `200` for reads/actions
and `204` for successful logout. Map ServiceError using its `status` and `code`;
map validation failures to `400`, missing/invalid authentication to `401`, unique
conflicts to `409`, and unexpected errors to a sanitized `500` response such as
`{ "error": { "code": "INTERNAL_ERROR", "message": "Request failed", "requestId": "..." } }`.
Never return password hashes, token secrets, database URIs or stack traces.

Implementation/release checklist:

- [ ] Add the server, start scripts, HTTP framework and request validation.
- [ ] Implement authentication, durable session/refresh revocation, role and
  ownership middleware, login throttling and explicit frontend CORS configuration.
- [ ] Implement health handlers and the route/controller mappings above.
- [ ] Add safe paginated reads for colleges, branches, rounds, preferences and reports.
- [ ] Keep multi-record writes in E1 services; add HTTP integration tests for
  expired credentials, cross-student access, optimistic conflicts and replay behavior.
- [ ] Configure Render environment variables and Atlas access, initialize the
  database during maintenance, then verify readiness on a staging deployment.
- [ ] Run `npm test`, `npm run schema:check` and `npm run test:integration` against
  a suitably scoped test account; the integration suite creates temporary databases.
- [ ] Exercise login → preferences → lock → rank-ordered processing → publication
  → result → decision in staging, and verify shutdown/restart and reconciliation.
- [ ] Import verified official programmes, quotas and eligibility rules before
  offering real allotments; the current official seed provides institution metadata.

These are pending tasks. Committing this README does not deploy an HTTP service
or make any of the proposed endpoints available.
