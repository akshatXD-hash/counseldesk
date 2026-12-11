// E3 benchmark: candidate ordering (sort vs heap) and full allocation rounds.
//
// Usage:   npm run benchmark            (full: 5 warm-ups + 30 timed runs per case)
//          npm run benchmark -- --quick (2 warm-ups + 10 timed runs, for a fast check)
//
// Everything is deterministic (fixed seeds). Timings are IN-MEMORY ONLY: they say
// nothing about MongoDB, E1 transactions, E2 workers or 500 concurrent web users.

import os from "node:os";
import assert from "node:assert/strict";
import { allocateRound } from "../src/index.js";
import { orderCandidates } from "../src/core/order-candidates.js";

const QUICK = process.argv.includes("--quick");
const WARMUP = QUICK ? 2 : 5;
const RUNS = QUICK ? 10 : 30;
const SIZES = [250, 1000, 5000, 10000];
const PREFERENCE_COUNTS = [10, 25];

// ------------------------------------------------------------------ data

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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

/** A KCET-sized fake round: 60 colleges x 6 branches, ~8 seat codes each. */
function buildContext(candidateCount, preferenceCount, seed) {
  const rng = mulberry32(seed);
  const pick = (list) => list[Math.floor(rng() * list.length)];

  const destinations = [];
  for (let c = 1; c <= 60; c++)
    for (const b of ["CS", "EC", "ME", "CV", "EE", "IS"])
      destinations.push({ collegeId: `E${c}`, branchId: b });

  const seatPools = [];
  for (const d of destinations) {
    for (const entry of ROSTER) {
      if (entry.code === "GM" || rng() < 0.6) {
        const total = 1 + Math.floor(rng() * 10);
        seatPools.push({
          id: `${d.collegeId}-${d.branchId}-${entry.code}`,
          ...d,
          seatCode: entry.code,
          totalSeats: total,
          availableSeats: total,
        });
      }
    }
  }

  const candidates = [];
  const index = destinations.map((_, i) => i);
  let rank = 0;
  for (let i = 0; i < candidateCount; i++) {
    if (i === 0 || rng() > 0.05) rank++; // ~5% share a rank -> age decides
    for (let k = 0; k < preferenceCount; k++) {
      // partial Fisher-Yates: k distinct random destinations
      const j = k + Math.floor(rng() * (index.length - k));
      [index[k], index[j]] = [index[j], index[k]];
    }
    const day = i % 10000;
    candidates.push({
      id: `S${i}`,
      rank,
      dateOfBirth: `${2004 + Math.floor(day / 336)}-${String(1 + (Math.floor(day / 28) % 12)).padStart(2, "0")}-${String(1 + (day % 28)).padStart(2, "0")}`,
      status: "ACTIVE",
      facts: {
        verticalCategory: pick(["GM", "GM", "GM", "SC", "ST"]),
        rural: rng() < 0.4,
        kannadaMedium: rng() < 0.3,
        govtEligible: true,
        region: pick([null, null, "KK", "RK"]),
        specialClaims: rng() < 0.05 ? ["NCC"] : [],
      },
      preferencesLocked: true,
      preferences: index.slice(0, preferenceCount).map((n) => destinations[n]),
      currentHolding: null,
    });
  }
  // Shuffle so the engine really has to order them.
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }

  return {
    roundId: "BENCH",
    academicYear: "2026-27",
    ruleSet: {
      id: "BENCH-RULES",
      version: "1",
      strategy: "ORDERED_FIRST_FIT",
      inventoryMode: "DISJOINT_POOLS",
      roster: ROSTER,
    },
    seatPools,
    candidates,
  };
}

// ------------------------------------------------------------------ timing

function measure(fn) {
  for (let i = 0; i < WARMUP; i++) fn();
  const samples = [];
  for (let i = 0; i < RUNS; i++) {
    const start = process.hrtime.bigint();
    fn();
    samples.push(Number(process.hrtime.bigint() - start) / 1e6); // ms
  }
  samples.sort((a, b) => a - b);
  const at = (q) =>
    samples[Math.min(samples.length - 1, Math.ceil(q * samples.length) - 1)];
  return { min: samples[0], median: at(0.5), p95: at(0.95) };
}

/** Rough extra heap used by ONE call (needs --expose-gc; otherwise null). */
function heapDeltaMB(fn) {
  if (typeof globalThis.gc !== "function") return null;
  globalThis.gc();
  const before = process.memoryUsage().heapUsed;
  const keep = fn(); // keep the result alive while measuring
  const after = process.memoryUsage().heapUsed;
  if (keep === undefined) return null;
  return (after - before) / (1024 * 1024);
}

const ms = (n) => n.toFixed(2);
const mb = (n) => (n === null ? "n/a" : n.toFixed(1));

// ------------------------------------------------------------------ run

console.log("E3 benchmark (in-memory only)");
console.log(
  `node ${process.version} | ${os.platform()} ${os.arch()} | ${os.cpus()[0]?.model ?? "unknown CPU"} x${os.cpus().length}`,
);
console.log(
  `warm-up ${WARMUP}, timed runs ${RUNS}${QUICK ? " (quick mode)" : ""} | gc ${typeof globalThis.gc === "function" ? "on" : "off"}\n`,
);

console.log("1) Candidate ordering only: sort vs heap (times in ms)");
const orderingRows = [];
for (const n of SIZES) {
  const base = buildContext(n, 1, 1000 + n).candidates;
  const inputs = {
    random: base,
    sorted: orderCandidates(base, "sort"),
    reversed: orderCandidates(base, "sort").toReversed(),
  };
  for (const [label, list] of Object.entries(inputs)) {
    assert.deepEqual(
      orderCandidates(list, "heap").map((c) => c.id),
      orderCandidates(list, "sort").map((c) => c.id),
    );
    const sort = measure(() => orderCandidates(list, "sort"));
    const heap = measure(() => orderCandidates(list, "heap"));
    orderingRows.push({
      candidates: n,
      input: label,
      "sort median": ms(sort.median),
      "sort p95": ms(sort.p95),
      "heap median": ms(heap.median),
      "heap p95": ms(heap.p95),
      "heap / sort": (heap.median / sort.median).toFixed(2) + "x",
    });
  }
}
console.table(orderingRows);

console.log(
  "\n2) Full allocation round: validate + order + eligibility + select (times in ms)",
);
const roundRows = [];
for (const prefs of PREFERENCE_COUNTS) {
  for (const n of SIZES) {
    const context = buildContext(n, prefs, 5000 + n + prefs);
    const viaSort = allocateRound(context, { orderingMethod: "sort" });
    assert.deepEqual(
      allocateRound(context, { orderingMethod: "heap" }),
      viaSort,
    ); // identical decisions
    const sort = measure(() =>
      allocateRound(context, { orderingMethod: "sort" }),
    );
    const heap = measure(() =>
      allocateRound(context, { orderingMethod: "heap" }),
    );
    roundRows.push({
      candidates: n,
      prefs,
      pools: context.seatPools.length,
      allotted: viaSort.counters.byOutcome.ALLOTTED,
      "sort median": ms(sort.median),
      "sort p95": ms(sort.p95),
      "heap median": ms(heap.median),
      "heap p95": ms(heap.p95),
      "heap MB": mb(
        heapDeltaMB(() => allocateRound(context, { orderingMethod: "heap" })),
      ),
      "sort MB": mb(
        heapDeltaMB(() => allocateRound(context, { orderingMethod: "sort" })),
      ),
    });
  }
}
console.table(roundRows);

console.log(
  "\nChecks passed: heap and sort produced identical orders and identical round results in every case.",
);
console.log(
  "Scope: single process, in-memory, no I/O. Not a measure of database or web-request performance.",
);
