// HTTP layer for E3. Kept OUTSIDE src/ so the allocation core stays pure:
// all I/O, JSON parsing and in-memory round state live here, never in src/.
//
// Response envelope (same as E2):  { "success": bool, "data": ..., "error": null | { code, message, details? } }

import http from "node:http";
import {
  allocateRound,
  E3Error,
  ENGINE_VERSION,
  Outcomes,
} from "../src/index.js";

const VALID_ROUNDS = new Set([1, 2, 3]);

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function send(res, status, data, error = null) {
  const body = JSON.stringify({
    success: error === null,
    data: error === null ? data : null,
    error,
  });
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

/** Read the request body as JSON, refusing bodies larger than maxBytes. */
function readJson(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes)
        tooLarge = true; // keep draining so we can still reply
      else chunks.push(chunk);
    });
    req.on("end", () => {
      if (tooLarge)
        return reject(
          new HttpError(
            413,
            "PAYLOAD_TOO_LARGE",
            `request body exceeds ${maxBytes} bytes`,
          ),
        );
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(
          new HttpError(400, "INVALID_JSON", "request body is not valid JSON"),
        );
      }
    });
    req.on("error", reject);
  });
}

function parseRound(text) {
  const round = Number(text);
  if (!VALID_ROUNDS.has(round))
    throw new HttpError(400, "INVALID_ROUND", "round must be 1, 2 or 3");
  return round;
}

/** Turn one allocateRound() result into fast per-student lookups for E2. */
function buildPlan(round, result) {
  const byStudent = new Map();
  const jobs = [];
  for (const d of result.decisions) {
    byStudent.set(d.candidateId, d);
    if (d.outcome !== Outcomes.SKIPPED) {
      // sequence = strict processing order (unique even when two candidates share a rank)
      jobs.push({
        sequence: jobs.length + 1,
        rank: d.rank,
        studentId: d.candidateId,
      });
    }
  }
  return { round, result, byStudent, jobs };
}

function summary(plan) {
  const { result } = plan;
  return {
    round: plan.round,
    roundId: result.roundId,
    snapshotId: result.snapshotId,
    ruleSetId: result.ruleSetId,
    ruleSetVersion: result.ruleSetVersion,
    jobs: plan.jobs.length,
    counters: result.counters,
  };
}

function proposal(plan, studentId) {
  const d = plan.byStudent.get(studentId);
  if (d === undefined)
    throw new HttpError(
      404,
      "STUDENT_NOT_FOUND",
      `student ${studentId} is not in round ${plan.round}`,
    );
  const proposes =
    d.outcome === Outcomes.ALLOTTED || d.outcome === Outcomes.UPGRADED;
  return {
    round: plan.round,
    studentId,
    poolId: proposes ? d.seat.poolId : "", // "" = no proposal, as E2 expects
    previousPoolId:
      d.outcome === Outcomes.UPGRADED ? d.previousSeat.poolId : "",
    outcome: d.outcome,
    reason: d.reason,
    seat: d.seat,
  };
}

/**
 * Build the request handler. `plans` holds one computed plan per round, in memory.
 * Exported separately from the server so it can be reused or tested.
 */
export function createHandler({ maxBodyBytes = 50 * 1024 * 1024 } = {}) {
  const plans = new Map(); // round -> plan

  const requirePlan = (round) => {
    const plan = plans.get(round);
    if (plan === undefined)
      throw new HttpError(
        404,
        "ROUND_NOT_LOADED",
        `no snapshot loaded for round ${round}`,
      );
    return plan;
  };

  async function route(req, res) {
    const url = new URL(req.url, "http://localhost");
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const method = req.method;
    let m;

    // GET /   (service info: lists the endpoints)
    if (path === "/") {
      if (method !== "GET")
        throw new HttpError(405, "METHOD_NOT_ALLOWED", "use GET");
      return send(res, 200, {
        engine: "e3",
        version: ENGINE_VERSION,
        endpoints: [
          "GET    /health",
          "PUT    /api/v1/rounds/{n}/context",
          "GET    /api/v1/rounds/{n}",
          "GET    /api/v1/rounds/{n}/jobs",
          "GET    /api/v1/rounds/{n}/proposals/{studentId}",
          "GET    /api/v1/rounds/{n}/results?offset=0&limit=100",
          "DELETE /api/v1/rounds/{n}",
          "POST   /api/v1/allocate",
        ],
      });
    }

    // GET /health
    if (path === "/health") {
      if (method !== "GET")
        throw new HttpError(405, "METHOD_NOT_ALLOWED", "use GET");
      return send(res, 200, {
        engine: "e3",
        status: "ok",
        version: ENGINE_VERSION,
      });
    }

    // POST /api/v1/allocate   (stateless: full context in, full result out)
    if (path === "/api/v1/allocate") {
      if (method !== "POST")
        throw new HttpError(405, "METHOD_NOT_ALLOWED", "use POST");
      const context = await readJson(req, maxBodyBytes);
      return send(res, 200, allocateRound(context));
    }

    // PUT | GET | DELETE /api/v1/rounds/{n}
    if ((m = path.match(/^\/api\/v1\/rounds\/([^/]+)$/))) {
      const round = parseRound(m[1]);
      if (method === "GET") return send(res, 200, summary(requirePlan(round)));
      if (method === "DELETE") {
        plans.delete(round);
        return send(res, 200, { round, cleared: true });
      }
      throw new HttpError(405, "METHOD_NOT_ALLOWED", "use GET or DELETE");
    }

    // PUT /api/v1/rounds/{n}/context   (load a snapshot and compute the plan)
    if ((m = path.match(/^\/api\/v1\/rounds\/([^/]+)\/context$/))) {
      const round = parseRound(m[1]);
      if (method !== "PUT")
        throw new HttpError(405, "METHOD_NOT_ALLOWED", "use PUT");
      const context = await readJson(req, maxBodyBytes);
      const plan = buildPlan(round, allocateRound(context)); // throws E3Error on bad input; old plan kept
      plans.set(round, plan);
      return send(res, 200, summary(plan));
    }

    // GET /api/v1/rounds/{n}/jobs   (E2 Planner.RoundJobs)
    if ((m = path.match(/^\/api\/v1\/rounds\/([^/]+)\/jobs$/))) {
      const round = parseRound(m[1]);
      if (method !== "GET")
        throw new HttpError(405, "METHOD_NOT_ALLOWED", "use GET");
      return send(res, 200, requirePlan(round).jobs);
    }

    // GET /api/v1/rounds/{n}/proposals/{studentId}   (E2 Planner.Propose)
    if ((m = path.match(/^\/api\/v1\/rounds\/([^/]+)\/proposals\/([^/]+)$/))) {
      const round = parseRound(m[1]);
      if (method !== "GET")
        throw new HttpError(405, "METHOD_NOT_ALLOWED", "use GET");
      return send(
        res,
        200,
        proposal(requirePlan(round), decodeURIComponent(m[2])),
      );
    }

    // GET /api/v1/rounds/{n}/results?offset=0&limit=100
    if ((m = path.match(/^\/api\/v1\/rounds\/([^/]+)\/results$/))) {
      const round = parseRound(m[1]);
      if (method !== "GET")
        throw new HttpError(405, "METHOD_NOT_ALLOWED", "use GET");
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? 100);
      if (
        !Number.isInteger(offset) ||
        offset < 0 ||
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > 1000
      ) {
        throw new HttpError(
          400,
          "INVALID_REQUEST",
          "offset must be >= 0 and limit between 1 and 1000",
        );
      }
      const { decisions } = requirePlan(round).result;
      return send(res, 200, {
        total: decisions.length,
        offset,
        limit,
        items: decisions.slice(offset, offset + limit),
      });
    }

    throw new HttpError(404, "NOT_FOUND", `no route for ${method} ${path}`);
  }

  return async function handler(req, res) {
    try {
      await route(req, res);
    } catch (e) {
      if (e instanceof HttpError)
        return send(res, e.status, null, { code: e.code, message: e.message });
      if (e instanceof E3Error)
        return send(res, 400, null, {
          code: e.code,
          message: e.message,
          details: e.details ?? null,
        });
      send(res, 500, null, {
        code: "INTERNAL_ERROR",
        message: "unexpected server error",
      });
    }
  };
}

export function createE3Server(options) {
  return http.createServer(createHandler(options));
}
