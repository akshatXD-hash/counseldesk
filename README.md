# CounselDesk

JavaScript/Mongoose DBMS engine for engineering college seat allocation. The schema,
E1 transaction services and authenticated HTTP API are implemented. The backend
is ready to configure on Render; E2 worker orchestration, E3 optimizations and the
frontend portals remain separate integration phases.

## Setup

Use Node.js 24.18.0, pinned in `.node-version`:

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

Initialization must run with application writers stopped. It adds the 16 model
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
  models/          Sixteen Mongoose schemas
  services/        E1 transaction and data services
  controllers/     HTTP handlers delegating to E1 services
  middlewares/     Authentication, authorization, rate limits and errors
  routes/          Public, student, admin and internal API routes
  validation/      Strict HTTP input schemas
  app.js           Express application
  server.js        Startup, readiness and graceful shutdown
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
500-user performance targets have not been measured. Frontend, allotment letters,
backup automation and the actual Render deployment remain separate. Password reset,
self-registration and admin-management screens are not implemented.
Rank, eligibility and capacities freeze once counselling opens. Later-round rule
changes require a new RuleSet version. Payments and certificate-review workflows
remain pending the Gate 0/Gate 1 scope decision.

- [Source analysis](docs/requirements-analysis.md)
- [Schema dictionary](docs/schema.md)
- [Remaining phases](docs/phases.md)

## Run the HTTP API

Copy `backend/.env.example` to ignored `backend/.env`, then set your Atlas URI,
database name, frontend origin and a random `INTERNAL_API_TOKEN`. Generate the
worker secret with:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

With application writers stopped, initialize the database and provision an admin:

```sh
npm run db:init
npm run admin:create
npm start
```

Before `admin:create`, set `BOOTSTRAP_ADMIN_NAME`, `BOOTSTRAP_ADMIN_EMAIL` and
`BOOTSTRAP_ADMIN_PASSWORD` in the local ignored environment file or operator
environment. Use a password of at least 10 characters and at most 72 UTF-8 bytes.
The command creates an ACTIVE SUPER_ADMIN and refuses an existing email. Remove
these bootstrap values after provisioning. The server does not provision accounts
or run migrations/seeds on startup. It checks that all collections and required
indexes exist and fails startup if initialization is missing.

The default URL is `http://localhost:10000`. Login using the admin you provisioned.
Create login-capable students through `POST /api/v1/admin/students`. Synthetic
seed passwords are discarded; those records cannot be used as shared demo logins.

## Render deployment

The checked-in [render.yaml](render.yaml) configures a Node web service on `main`.
Import this repository as a Render Blueprint and enter the prompted Atlas URI,
database name and frontend origins. Render generates the worker secret. Alternatively,
create a Web Service with the following settings:

| Setting | Value |
| --- | --- |
| Repository / branch | `akshatXD-hash/dbms-engine` / `main` |
| Root directory | Leave blank: use the repository root and npm workspaces |
| Build command | `npm ci` |
| Start command | `npm start` |
| HTTP health check | `/health/ready` |
| Node version | `24.18.0` via `.node-version` |
| Listener | `0.0.0.0` on Render's `PORT` (local default 10000) |

Before the first successful deployment, run `npm run db:init` and
`npm run admin:create` from your machine against the intended Atlas database.
Existing installations need `db:init` again to add the three HTTP-support
collections. Stop writers during initialization. Grant Atlas network access to
your operator machine and the Render service's
[outbound IP ranges](https://render.com/docs/outbound-ip-addresses).

The Blueprint uses Render's Free plan for initial demos. Free services sleep
after inactivity and do not provide shell access or one-off jobs, so perform
initialization externally. Choose a suitable paid plan before relying on production
availability. See [Render Free limitations](https://render.com/docs/free).

### Environment variables

| Variable | Value / purpose |
| --- | --- |
| `NODE_ENV` | `production` on Render |
| `MONGODB_URI` | Secret Atlas connection string; replica set required |
| `MONGODB_DB_NAME` | Explicit database name for this environment |
| `CORS_ORIGINS` | Comma-separated exact frontend origins, e.g. `https://portal.example.com`; no trailing slash, wildcard or path; HTTPS required in production |
| `INTERNAL_API_TOKEN` | Random 32–256 character letters/digits/underscore/hyphen worker secret; never include in frontend code |
| `TRUST_PROXY_HOPS` | `1` for Render's proxy; `0` locally; review if adding another proxy |
| `ACCESS_TOKEN_SECONDS` | Default `900`, allowed 60–3600 |
| `REFRESH_TOKEN_SECONDS` | Default `604800`, allowed 3600–2592000 |
| `PORT` | Supplied by Render; do not hardcode the deployment port |

Use Render's [environment settings](https://render.com/docs/configure-environment-variables)
for secrets. The CLI scripts accept injected variables without requiring an
environment file. Sessions, refresh credentials and rate limits persist in Atlas
across restarts. Rotate the worker secret in both the API and E2/E3 configuration;
redeploy the API to activate it. No signing-key variables are needed: user tokens
are opaque credentials, with only their SHA-256 digests stored in MongoDB.

After deployment, verify `GET /health/ready` returns 200, log in, and check
`GET /api/v1/auth/me` with the returned bearer token. The readiness check pings
Atlas with a two-second upper bound and returns 503 when unavailable or draining.
SIGTERM/SIGINT stop new connections, allow bounded draining, and disconnect MongoDB.
See [Render health checks](https://render.com/docs/health-checks).
This repository configuration does not itself create or deploy a Render service.

### Troubleshooting startup

On Render, `.env not found. Continuing without it.` is expected: the server reads
the variables configured in the service's Environment settings. Startup failures
now log a JSON `startup_failed` event with a safe `stage`, `code` and action message.
No connection strings, secret values or raw driver errors are logged.

Configuration codes identify the setting to correct. `MONGODB_AUTH_FAILED` means
check database credentials/authSource; `MONGODB_UNREACHABLE` means check the cluster,
hostname and network access; `MONGODB_PERMISSION_DENIED` means check database roles.
`DATABASE_NOT_INITIALIZED` or `DATABASE_INDEX_MISSING` identifies the collection
that needs initialization. Run `npm run db:init` during maintenance against the
same database named in Render, then redeploy. Administrator accounts are not
required for startup or public health checks.

## Implemented HTTP endpoints

All body-bearing requests use `Content-Type: application/json`. Protected routes
use `Authorization: Bearer <accessToken>`; internal routes use the worker secret
in that header. IDs are MongoDB ObjectIds. Unknown fields, operator objects,
invalid enums/dates/IDs and invalid pagination are rejected with 400. JSON bodies
are limited to 256 KiB. All responses use `Cache-Control: no-store`.

Paginated lists return `{ items, page, limit, hasMore }`. Defaults are page 1 and
limit 25, with maximum page 10000 and limit 100. Years are starting-year integers,
such as 2026 for 2026–27. Date-times use ISO 8601 with a timezone; dateOfBirth uses
`YYYY-MM-DD`. The exact accepted fields are defined in
[HTTP validation schemas](backend/validation/http.js).

### Health

| Method / path | Access | Response |
| --- | --- | --- |
| `GET /health/live` | Public | `200 { "status": "ok" }`; no database query |
| `GET /health/ready` | Public / Render | `200 { "status": "ready" }` or `503 { "status": "unavailable" }` |

### Authentication

| Method / path | Body / result |
| --- | --- |
| `POST /api/v1/auth/students/login` | `{ academicYear, email, password }` |
| `POST /api/v1/auth/admins/login` | `{ email, password }`; requires ACTIVE admin |
| `POST /api/v1/auth/refresh` | `{ refreshToken }`; rotates both credentials |
| `POST /api/v1/auth/logout` | Access token required; no body; revokes session immediately, returns 204 |
| `GET /api/v1/auth/me` | Access token required; sanitized identity and role |

Login and refresh return `{ accessToken, refreshToken, tokenType: 'Bearer',
accessExpiresAt, refreshExpiresAt, account }`. Access tokens last 15 minutes by
default. The refresh session has a fixed seven-day lifetime by default. Refresh
invalidates the previous access token. Reusing a consumed refresh token revokes
the entire session, including its newest credentials. Coordinate refresh calls
in the client so only one runs at a time; a lost refresh response may require a
new login. Logout invalidates both access and refresh credentials immediately.

Roles and student IDs come from the authenticated account, never caller-supplied
actor fields. Admin routes require ACTIVE SUPER_ADMIN or COUNSELLING_ADMIN.
AUDITOR is not granted these routes. Student routes derive ownership from the
session, including the academic-year boundary.

### Public catalogue (base `/api/v1`)

| Method / path | Query / response |
| --- | --- |
| `GET /colleges` | Optional `academicYear`, `type`, exact `location`, `page`, `limit`; active institutions |
| `GET /colleges/:collegeId` | Active institution including source metadata |
| `GET /colleges/:collegeId/branches` | Optional `page`, `limit`; active programmes |
| `GET /seat-pools` | Required `academicYear`; optional `college`, `branch`, `category`, `page`, `limit`; pools with active college/branch details |
| `GET /rounds` | Required `academicYear`; optional `page`, `limit`; public schedule/status |
| `GET /rounds/:roundId` | Public schedule/status and decision window |

The college year filter matches `matrixListings.academicYear`. Official college
metadata is visible independently of seat pools. The 229 official institutions
still have no imported official programmes, quotas or capacities. Synthetic
colleges without matrix listings appear when the college year filter is omitted.

### Student routes (base `/api/v1/me`)

| Method / path | Body / response |
| --- | --- |
| `GET /rounds/:roundId/preferences` | Own list and `__v`; 404 if no list exists |
| `PUT /rounds/:roundId/preferences` | `{ choices: [{ college, branch }], expectedVersion? }` |
| `POST /rounds/:roundId/preferences/lock` | No body; locks current list |
| `GET /rounds/:roundId/result` | Published outcome and populated allocation |
| `GET /allocations` | Optional `page`, `limit`; own published allocation history |
| `POST /allocations/:allocationId/decisions` | `{ roundId, action }`; ACCEPT / RELEASE / REQUEST_UPGRADE |

Omit `expectedVersion` for the first preference save; use the returned `__v`
for edits. Choices are ordered, limited to 1000, and editable only before locking
and the preference deadline. A held seat must remain in the next round's list.
Students cannot view results before publication. Decisions require the published
round's open decision window. REQUEST_UPGRADE retains the current seat until a
successful later upgrade; RELEASE does not permanently withdraw the student.

### Administrator routes (base `/api/v1/admin`)

| Method / path | Body / response |
| --- | --- |
| `POST /students` | `{ data, password }`; student fields excluding passwordHash; returns 201 |
| `PATCH /students/:studentId/verification` | `{ verificationStatus, eligibilityGroups }` |
| `POST /colleges` | `{ data }`; college metadata; returns 201 |
| `POST /branches` | `{ data }`; college ObjectId and programme fields; returns 201 |
| `POST /rule-sets` | `{ data }`; year, version, name and ordered seatCategories; returns 201 |
| `PUT /seat-pools` | `{ data: { academicYear, college, branch, category, totalSeats } }` |
| `POST /rounds` | `{ data }`; year, roundNumber, name, ruleSet, startDate, preferenceDeadline, endDate; returns 201 |
| `PATCH /rounds/:roundId/status` | `{ status }`; advances round lifecycle |
| `GET /students/:studentId/rounds/:roundId/result` | Outcome, including preview before publication |
| `GET /students/:studentId/allocations` | Optional `page`, `limit`; student allocation history |
| `GET /audit-events` | Required `academicYear`; optional `page`, `limit` |
| `GET /reconciliation` | Required `academicYear`; read-only seat consistency report |

The server supplies the actor and request ID. Student eligibility and pool
capacity freeze once counselling opens; rule changes create new versions.
Callers cannot supply vacancy counters, hashes, allocation state or audit actors.
Round transitions follow DRAFT → OPEN → LOCKED → PROCESSING → COMPLETED → PUBLISHED.
Completion/publication requires an outcome for every participating student.

### Internal worker routes (base `/internal/v1`)

| Method / path | Body / response |
| --- | --- |
| `GET /rounds/:roundId/pending-students` | Optional `afterRank` (default 0), `limit` (default 25, maximum 100); `{ items, limit, hasMore, nextAfterRank }` |
| `POST /rounds/:roundId/students/:studentId/process` | Optional `{ proposedSeatMatrixId }`; persisted RoundResult |

Use `INTERNAL_API_TOKEN`, not a student/admin token. The server grants SYSTEM
only after worker authentication. Fetch pending students only in PROCESSING;
results are in ascending rank, excluding WITHDRAWN and already processed students,
including unverified students and those without locked choices. Process each
student in rank order before advancing the cursor. On failures, retry or restart
from afterRank 0 to avoid skipping unprocessed ranks. Replays return the saved
result. E3 proposals are checked against authoritative preferences and vacancies.
E2 still owns durable scheduling, backoff, monitoring and cancellation; no whole
round runs inside one HTTP request. Admin credentials control round transitions.

### Errors and limits

Errors use `{ error: { code, message, requestId } }`. Validation returns 400,
missing/expired credentials 401, unauthorized roles/owners 403, missing resources
404, state/uniqueness/version conflicts 409, oversized bodies 413, unsupported
content types 415, throttling 429 and database unavailability 503. Unexpected
errors return a generic 500 without driver details or stack traces.

Supply an optional `X-Request-Id` of 1–100 letters, digits, dots, underscores,
colons or hyphens. It is echoed and used for audits, not a general idempotency key.
Only explicit service replay guarantees apply. Logs omit bodies, URLs, passwords,
tokens and connection strings. CORS allows configured frontend origins only;
server-to-server requests without Origin remain allowed and require credentials
on protected routes.

MongoDB-backed fixed-window limits persist across restarts and instances:

| Scope | Limit |
| --- | --- |
| All `/api/v1` requests | 300/minute per IP |
| Login | 30/15 minutes per IP and 10/15 minutes per account/login type/year |
| Refresh | 60/15 minutes per IP |
| Authenticated internal worker requests | 600/minute per IP |

429 responses include `Retry-After`. Health checks are outside these limits.
Shared college networks may need reviewed limit tuning before a large rollout.

## Verification and remaining rollout work

```sh
npm test
npm run schema:check
npm run test:integration
npm audit --omit=dev
```

Tests cover strict validation, auth/role/ownership boundaries, expiry, refresh
rotation and concurrent reuse, shared rate limits, API counselling flow, official
college reads, transaction replay, reconciliation, server close/restart and
persistent sessions. Integration tests use temporary Atlas databases only.

Remaining rollout work: configure Render/Atlas access, initialize the target
database, provision credentials, deploy and smoke-test the public URL. Connect
frontend portals and E2/E3 workers, verify official programme/seat/rule data before
real allotments, measure the load targets, and complete backup/restore operations.
See the [E1 integration guide](docs/dbms-services.md) for service semantics.
