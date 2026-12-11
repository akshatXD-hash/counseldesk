import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createE3Server } from "../server/app.js";
import { candidate, context, pool } from "./helpers.js";

let server;
let base;

before(async () => {
  server = createE3Server();
  await new Promise((resolve) => server.listen(0, resolve)); // port 0 = any free port
  base = `http://localhost:${server.address().port}`;
});

after(() => new Promise((resolve) => server.close(resolve)));

async function call(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body:
      body === undefined
        ? undefined
        : typeof body === "string"
          ? body
          : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

// Round snapshot used by several tests: 1 seat, 3 candidates (one withdrawn).
const ROUND_CONTEXT = context({
  snapshotId: "snap-http",
  seatPools: [pool({ id: "P1", totalSeats: 1, availableSeats: 1 })],
  candidates: [
    candidate({ id: "S2", rank: 20 }),
    candidate({ id: "S1", rank: 10 }),
    candidate({ id: "W1", rank: 5, status: "WITHDRAWN" }),
  ],
});

test("GET /health", async () => {
  const { status, json } = await call("GET", "/health");
  assert.equal(status, 200);
  assert.deepEqual(json, {
    success: true,
    data: { engine: "e3", status: "ok", version: "0.1.0" },
    error: null,
  });
});

test("POST /api/v1/allocate returns a full result, and E3 errors as 400 with the E3 code", async () => {
  const ok = await call("POST", "/api/v1/allocate", ROUND_CONTEXT);
  assert.equal(ok.status, 200);
  assert.equal(ok.json.data.decisions[1].candidateId, "S1");
  assert.equal(ok.json.data.snapshotId, "snap-http");

  const bad = await call("POST", "/api/v1/allocate", {
    ...ROUND_CONTEXT,
    roundId: "",
  });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.success, false);
  assert.equal(bad.json.error.code, "INVALID_CONTEXT");
});

test("malformed JSON is rejected with INVALID_JSON", async () => {
  const { status, json } = await call("POST", "/api/v1/allocate", "{ not json");
  assert.equal(status, 400);
  assert.equal(json.error.code, "INVALID_JSON");
});

test("round flow: load snapshot, then jobs and proposals for E2", async () => {
  const loaded = await call("PUT", "/api/v1/rounds/1/context", ROUND_CONTEXT);
  assert.equal(loaded.status, 200);
  assert.equal(loaded.json.data.jobs, 2); // the withdrawn candidate is not a job

  const status = await call("GET", "/api/v1/rounds/1");
  assert.equal(status.json.data.snapshotId, "snap-http");

  const jobs = await call("GET", "/api/v1/rounds/1/jobs");
  assert.deepEqual(jobs.json.data, [
    { sequence: 1, rank: 10, studentId: "S1" },
    { sequence: 2, rank: 20, studentId: "S2" },
  ]);

  const s1 = await call("GET", "/api/v1/rounds/1/proposals/S1");
  assert.equal(s1.json.data.poolId, "P1");
  assert.equal(s1.json.data.outcome, "ALLOTTED");

  const s2 = await call("GET", "/api/v1/rounds/1/proposals/S2");
  assert.equal(s2.json.data.poolId, ""); // no seat -> "" (E2 treats as "no proposal")
  assert.equal(s2.json.data.outcome, "UNALLOCATED");

  const missing = await call("GET", "/api/v1/rounds/1/proposals/NOPE");
  assert.equal(missing.status, 404);
  assert.equal(missing.json.error.code, "STUDENT_NOT_FOUND");
});

test("paginated results", async () => {
  await call("PUT", "/api/v1/rounds/2/context", ROUND_CONTEXT);
  const page = await call("GET", "/api/v1/rounds/2/results?offset=1&limit=1");
  assert.equal(page.json.data.total, 3);
  assert.equal(page.json.data.items.length, 1);
  assert.equal(page.json.data.items[0].candidateId, "S1");
  const bad = await call("GET", "/api/v1/rounds/2/results?limit=0");
  assert.equal(bad.json.error.code, "INVALID_REQUEST");
});

test("a bad snapshot is rejected and the previously loaded plan is kept", async () => {
  await call("PUT", "/api/v1/rounds/3/context", ROUND_CONTEXT);
  const bad = await call("PUT", "/api/v1/rounds/3/context", {
    ...ROUND_CONTEXT,
    seatPools: [pool({ seatCode: "XYZ" })],
  });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error.code, "UNKNOWN_SEAT_CODE");
  const still = await call("GET", "/api/v1/rounds/3");
  assert.equal(still.json.data.snapshotId, "snap-http");
});

test("DELETE clears a round; unloaded rounds return ROUND_NOT_LOADED", async () => {
  await call("PUT", "/api/v1/rounds/1/context", ROUND_CONTEXT);
  const cleared = await call("DELETE", "/api/v1/rounds/1");
  assert.deepEqual(cleared.json.data, { round: 1, cleared: true });
  const gone = await call("GET", "/api/v1/rounds/1/jobs");
  assert.equal(gone.status, 404);
  assert.equal(gone.json.error.code, "ROUND_NOT_LOADED");
});

test("round number must be 1, 2 or 3", async () => {
  const { status, json } = await call("GET", "/api/v1/rounds/4/jobs");
  assert.equal(status, 400);
  assert.equal(json.error.code, "INVALID_ROUND");
});

test("unknown routes are 404, wrong methods are 405", async () => {
  assert.equal((await call("GET", "/nope")).json.error.code, "NOT_FOUND");
  const wrong = await call("POST", "/health");
  assert.equal(wrong.status, 405);
  assert.equal(wrong.json.error.code, "METHOD_NOT_ALLOWED");
});

test("bodies over the size limit are refused with 413", async () => {
  const small = createE3Server({ maxBodyBytes: 100 });
  await new Promise((resolve) => small.listen(0, resolve));
  try {
    const res = await fetch(
      `http://localhost:${small.address().port}/api/v1/allocate`,
      {
        method: "POST",
        body: JSON.stringify(ROUND_CONTEXT),
      },
    );
    assert.equal(res.status, 413);
    assert.equal((await res.json()).error.code, "PAYLOAD_TOO_LARGE");
  } finally {
    await new Promise((resolve) => small.close(resolve));
  }
});
test("GET / lists the endpoints", async () => {
  const { status, json } = await call("GET", "/");
  assert.equal(status, 200);
  assert.equal(json.data.engine, "e3");
  assert.ok(json.data.endpoints.includes("GET    /api/v1/rounds/{n}/jobs"));
});
