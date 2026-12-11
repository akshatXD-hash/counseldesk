import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { allocateRound } from "../src/index.js";
import { referenceAllocate } from "./reference-oracle.js";
import { mulberry32, shuffled } from "./helpers.js";

// FIXTURE roster shaped like KCET codes. Not KEA policy.
const ROSTER = [
  { code: "GM", requires: {} },
  { code: "GMK", requires: { kannadaMedium: true } },
  { code: "GMR", requires: { rural: true } },
  { code: "GMH", requires: { region: ["KK"] } },
  { code: "SCG", requires: { verticalCategory: ["SC"] } },
  { code: "SCR", requires: { verticalCategory: ["SC"], rural: true } },
  { code: "STG", requires: { verticalCategory: ["ST"] } },
  { code: "NCC", requires: { specialClaims: ["NCC"], govtEligible: true } },
];

/** Engine output in the same compact shape the oracle returns. */
function engineView(context, orderingMethod = "sort") {
  const out = allocateRound(context, { orderingMethod });
  return {
    decisions: out.decisions.map((d) => ({
      candidateId: d.candidateId,
      outcome: d.outcome,
      reason: d.reason,
      poolId: d.seat?.poolId ?? null,
      previousPoolId: d.previousSeat?.poolId ?? null,
    })),
    seatsLeft: Object.fromEntries(
      out.seatPools.map((p) => [p.id, p.availableSeats]),
    ),
  };
}

const pad = (n) => String(n).padStart(2, "0");

/** A random but VALID context. Same seed -> same context. */
function randomContext(rng, size) {
  const pick = (list) => list[Math.floor(rng() * list.length)];
  const colleges = ["C1", "C2", "C3", "C4"].slice(0, 2 + Math.floor(rng() * 3));
  const branches = ["CS", "EC"];

  const seatPools = [];
  for (const collegeId of colleges) {
    for (const branchId of branches) {
      for (const entry of ROSTER) {
        if (rng() < 0.45) {
          seatPools.push({
            id: `${collegeId}-${branchId}-${entry.code}`,
            collegeId,
            branchId,
            seatCode: entry.code,
            totalSeats: Math.floor(rng() * 4),
            availableSeats: 0,
          });
        }
      }
    }
  }
  if (seatPools.length === 0)
    seatPools.push({
      id: "C1-CS-GM",
      collegeId: "C1",
      branchId: "CS",
      seatCode: "GM",
      totalSeats: 1,
      availableSeats: 0,
    });

  const held = new Map();
  const candidates = [];
  let rank = 0;
  for (let i = 0; i < size; i++) {
    if (i === 0 || rng() > 0.1) rank++; // ~10% share the previous rank -> age decides
    const day = 1 + i; // every candidate a different birth date, so ties are always separable
    const dateOfBirth = `${2004 + Math.floor(day / 300)}-${pad(1 + (Math.floor(day / 28) % 12))}-${pad(1 + (day % 28))}`;
    const facts = {
      verticalCategory: pick(["GM", "GM", "SC", "ST"]),
      rural: rng() < 0.4,
      kannadaMedium: rng() < 0.3,
      govtEligible: rng() < 0.85,
      region: pick([null, null, "KK", "RK"]),
      specialClaims: rng() < 0.15 ? ["NCC"] : [],
    };
    const preferences = shuffled(
      colleges.flatMap((collegeId) =>
        branches.map((branchId) => ({ collegeId, branchId })),
      ),
      rng,
    ).slice(0, Math.floor(rng() * 6));

    let currentHolding = null;
    if (rng() < 0.25) {
      const p = pick(seatPools);
      if ((held.get(p.id) ?? 0) < p.totalSeats) {
        held.set(p.id, (held.get(p.id) ?? 0) + 1);
        currentHolding = { poolId: p.id, upgradeRequested: rng() < 0.75 };
      }
    }
    candidates.push({
      id: `S${i}`,
      rank,
      dateOfBirth,
      status: rng() < 0.05 ? "WITHDRAWN" : "ACTIVE",
      facts,
      preferencesLocked: rng() < 0.93,
      preferences,
      currentHolding,
    });
  }

  // availableSeats = total - holders - (some seats occupied by people outside this list)
  for (const p of seatPools) {
    const free = p.totalSeats - (held.get(p.id) ?? 0);
    p.availableSeats = free - Math.floor(rng() * (free + 1) * 0.3);
  }

  return {
    roundId: "ORACLE",
    academicYear: "2026-27",
    ruleSet: {
      id: "ORACLE-RULES",
      version: "1",
      strategy: "ORDERED_FIRST_FIT",
      inventoryMode: "DISJOINT_POOLS",
      roster: ROSTER,
    },
    seatPools,
    candidates: shuffled(candidates, rng),
  };
}

test("the oracle itself reproduces every hand-checked scenario fixture", () => {
  const dir = fileURLToPath(new URL("../fixtures/scenarios/", import.meta.url));
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    const scenario = JSON.parse(readFileSync(join(dir, file), "utf8"));
    const oracle = referenceAllocate(scenario.context);
    assert.deepEqual(
      oracle.decisions.map((d) => [
        d.candidateId,
        d.outcome,
        d.reason,
        d.poolId,
      ]),
      scenario.expected.decisions,
      file,
    );
    assert.deepEqual(oracle.seatsLeft, scenario.expected.seatsLeft, file);
  }
});

test("engine == oracle on 1000 random small rounds (5-40 candidates)", () => {
  const rng = mulberry32(12345);
  for (let round = 0; round < 1000; round++) {
    const context = randomContext(rng, 5 + Math.floor(rng() * 36));
    assert.deepEqual(
      engineView(context),
      referenceAllocate(context),
      `round ${round}`,
    );
  }
});

test("engine == oracle on 20 larger rounds (300 candidates), with heap ordering too", () => {
  const rng = mulberry32(777);
  for (let round = 0; round < 20; round++) {
    const context = randomContext(rng, 300);
    const expected = referenceAllocate(context);
    assert.deepEqual(
      engineView(context, "sort"),
      expected,
      `round ${round} (sort)`,
    );
    assert.deepEqual(
      engineView(context, "heap"),
      expected,
      `round ${round} (heap)`,
    );
  }
});

test("the random rounds really exercise every outcome", () => {
  const rng = mulberry32(12345);
  const seen = new Set();
  for (let round = 0; round < 200; round++) {
    for (const d of referenceAllocate(randomContext(rng, 30)).decisions)
      seen.add(d.reason);
  }
  for (const reason of [
    "SEAT_ALLOTTED",
    "NO_SEAT_AVAILABLE",
    "NO_PREFERENCES",
    "PREFERENCES_NOT_LOCKED",
    "WITHDRAWN",
    "BETTER_SEAT_FOUND",
    "NO_BETTER_SEAT",
    "UPGRADE_NOT_REQUESTED",
  ]) {
    assert.ok(seen.has(reason), `random generator never produced ${reason}`);
  }
});
