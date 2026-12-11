import { test } from "node:test";
import assert from "node:assert/strict";
import { allocateRound } from "../src/core/allocate-round.js";
import { comparePosition } from "../src/algorithms/select-best-seat.js";
import { E3Error } from "../src/errors.js";
import {
  candidate,
  context,
  deepFreeze,
  mulberry32,
  pool,
  ruleSet,
  shuffled,
} from "./helpers.js";

// FIXTURE roster: GM (0), SCG (1), SCR (2). Order is PROVISIONAL, not KEA policy.
const RULES = ruleSet({
  roster: [
    { code: "GM", requires: {} },
    { code: "SCG", requires: { verticalCategory: ["SC"] } },
    { code: "SCR", requires: { verticalCategory: ["SC"], rural: true } },
  ],
});
const SC = {
  verticalCategory: "SC",
  rural: false,
  kannadaMedium: false,
  govtEligible: true,
  region: null,
  specialClaims: [],
};
const run = (candidates, seatPools, options) =>
  allocateRound(context({ ruleSet: RULES, candidates, seatPools }), options);
const summary = (out) =>
  out.decisions.map((d) => [d.candidateId, d.outcome, d.seat?.poolId ?? null]);
const left = (out, id) => out.seatPools.find((p) => p.id === id).availableSeats;
const code = (c) => (e) => e instanceof E3Error && e.code === c;
const prefs = (...colleges) =>
  colleges.map((collegeId) => ({ collegeId, branchId: "B1" }));
const held = (poolId, upgradeRequested) => ({ poolId, upgradeRequested });

// ------------------------------------------------------------ merit order

test("better rank chooses first, whatever the input order; decisions come out in merit order", () => {
  const out = run(
    [
      candidate({ id: "S3", rank: 30 }),
      candidate({ id: "S1", rank: 10 }),
      candidate({ id: "S2", rank: 20 }),
    ],
    [pool({ totalSeats: 2, availableSeats: 2 })],
  );
  assert.deepEqual(summary(out), [
    ["S1", "ALLOTTED", "P1"],
    ["S2", "ALLOTTED", "P1"],
    ["S3", "UNALLOCATED", null],
  ]);
  assert.equal(out.decisions[2].reason, "NO_SEAT_AVAILABLE");
  assert.equal(left(out, "P1"), 0);
});

test("same rank: the older candidate gets the last seat (age tie-break)", () => {
  const out = run(
    [
      candidate({ id: "young", rank: 5, dateOfBirth: "2007-08-01" }),
      candidate({ id: "old", rank: 5, dateOfBirth: "2006-02-10" }),
    ],
    [pool({ totalSeats: 1, availableSeats: 1 })],
  );
  assert.deepEqual(summary(out), [
    ["old", "ALLOTTED", "P1"],
    ["young", "UNALLOCATED", null],
  ]);
});

test("same rank that age cannot separate stops the whole run", () => {
  assert.throws(
    () =>
      run(
        [candidate({ id: "A", rank: 5 }), candidate({ id: "B", rank: 5 })],
        [pool()],
      ),
    code("AMBIGUOUS_RANK_TIE"),
  );
});

// ------------------------------------------------------------ quotas

test("a reserved seat goes to a worse-ranked eligible candidate, not a better-ranked ineligible one", () => {
  const out = run(
    [
      candidate({ id: "SC1", rank: 105, facts: SC }),
      candidate({ id: "GM2", rank: 102 }),
      candidate({ id: "GM1", rank: 100 }),
    ],
    [
      pool({ id: "P_GM", totalSeats: 1, availableSeats: 1 }),
      pool({ id: "P_SC", seatCode: "SCG", totalSeats: 1, availableSeats: 1 }),
    ],
  );
  assert.deepEqual(summary(out), [
    ["GM1", "ALLOTTED", "P_GM"],
    ["GM2", "UNALLOCATED", null],
    ["SC1", "ALLOTTED", "P_SC"],
  ]);
});

test("a high-ranked SC candidate takes GM first, saving SCG for the next SC candidate", () => {
  const out = run(
    [
      candidate({ id: "SC2", rank: 2, facts: SC }),
      candidate({ id: "SC1", rank: 1, facts: SC }),
    ],
    [
      pool({ id: "P_GM", totalSeats: 1, availableSeats: 1 }),
      pool({ id: "P_SC", seatCode: "SCG", totalSeats: 1, availableSeats: 1 }),
    ],
  );
  assert.deepEqual(summary(out), [
    ["SC1", "ALLOTTED", "P_GM"],
    ["SC2", "ALLOTTED", "P_SC"],
  ]);
});

test("preference beats quota: SCG at choice 1 beats GM at choice 2", () => {
  const out = run(
    [candidate({ id: "S1", facts: SC, preferences: prefs("C1", "C2") })],
    [
      pool({ id: "P1", availableSeats: 0, totalSeats: 1 }),
      pool({ id: "P2", seatCode: "SCG" }),
      pool({ id: "P3", collegeId: "C2" }),
    ],
  );
  assert.equal(out.decisions[0].seat.poolId, "P2");
});

// ------------------------------------------------------------ documented outcomes

test("every skip / unallocated reason, and withdrawn seats are not released", () => {
  const out = run(
    [
      candidate({ id: "W1", rank: 1, status: "WITHDRAWN" }),
      candidate({
        id: "W2",
        rank: 2,
        status: "WITHDRAWN",
        currentHolding: held("PH", false),
      }),
      candidate({ id: "U1", rank: 3, preferencesLocked: false }),
      candidate({ id: "N1", rank: 4, preferences: [] }),
      candidate({ id: "E1", rank: 5, preferences: prefs("C9") }),
    ],
    [pool({ id: "PH", collegeId: "C5", totalSeats: 1, availableSeats: 0 })],
  );
  assert.deepEqual(
    out.decisions.map((d) => [d.candidateId, d.outcome, d.reason]),
    [
      ["W1", "SKIPPED", "WITHDRAWN"],
      ["W2", "SKIPPED", "WITHDRAWN_WITH_HOLDING"],
      ["U1", "SKIPPED", "PREFERENCES_NOT_LOCKED"],
      ["N1", "UNALLOCATED", "NO_PREFERENCES"],
      ["E1", "UNALLOCATED", "NO_SEAT_AVAILABLE"],
    ],
  );
  assert.equal(left(out, "PH"), 0);
});

test("a candidate eligible for no roster code gets NO_ELIGIBLE_SEAT_CODE", () => {
  const scOnly = ruleSet({
    roster: [{ code: "SCG", requires: { verticalCategory: ["SC"] } }],
  });
  const out = allocateRound(
    context({
      ruleSet: scOnly,
      seatPools: [pool({ seatCode: "SCG" })],
      candidates: [candidate()],
    }),
  );
  assert.equal(out.decisions[0].reason, "NO_ELIGIBLE_SEAT_CODE");
});

// ------------------------------------------------------------ holdings and upgrades

test("holder without an upgrade request (or with unlocked preferences) is RETAINED, nothing debited", () => {
  const pools = [
    pool({ id: "P1" }),
    pool({ id: "P2", collegeId: "C2", totalSeats: 1, availableSeats: 0 }),
  ];
  for (const [over, reason] of [
    [{ currentHolding: held("P2", false) }, "UPGRADE_NOT_REQUESTED"],
    [
      { currentHolding: held("P2", true), preferencesLocked: false },
      "PREFERENCES_NOT_LOCKED",
    ],
  ]) {
    const out = run(
      [candidate({ preferences: prefs("C1", "C2"), ...over })],
      pools,
    );
    const d = out.decisions[0];
    assert.deepEqual(
      [d.outcome, d.reason, d.seat.poolId, d.seat.preferenceIndex],
      ["RETAINED", reason, "P2", 1],
    );
    assert.deepEqual([left(out, "P1"), left(out, "P2")], [2, 0]);
  }
});

test("upgrade to a better preference: consume the new seat, release the old one", () => {
  const out = run(
    [
      candidate({
        preferences: prefs("C1", "C2"),
        currentHolding: held("P2", true),
      }),
    ],
    [
      pool({ id: "P1", totalSeats: 1, availableSeats: 1 }),
      pool({ id: "P2", collegeId: "C2", totalSeats: 1, availableSeats: 0 }),
    ],
  );
  const d = out.decisions[0];
  assert.deepEqual(
    [d.outcome, d.seat.poolId, d.previousSeat.poolId],
    ["UPGRADED", "P1", "P2"],
  );
  assert.deepEqual([left(out, "P1"), left(out, "P2")], [0, 1]);
  assert.deepEqual(
    [out.counters.seatsConsumed, out.counters.seatsReleased],
    [1, 1],
  );
});

test("same preference, better roster code is an upgrade (SCG -> GM)", () => {
  const out = run(
    [candidate({ facts: SC, currentHolding: held("P_SC", true) })],
    [
      pool({ id: "P_GM", totalSeats: 1, availableSeats: 1 }),
      pool({ id: "P_SC", seatCode: "SCG", totalSeats: 1, availableSeats: 0 }),
    ],
  );
  assert.deepEqual(
    [out.decisions[0].outcome, out.decisions[0].seat.seatCode],
    ["UPGRADED", "GM"],
  );
  assert.equal(left(out, "P_SC"), 1);
});

test("no better seat free: RETAINED, never moved to a worse seat, never debited twice", () => {
  const out = run(
    [
      candidate({
        preferences: prefs("C1", "C2", "C3"),
        currentHolding: held("P2", true),
      }),
    ],
    [
      pool({ id: "P1", totalSeats: 1, availableSeats: 0 }),
      pool({ id: "P2", collegeId: "C2", totalSeats: 1, availableSeats: 0 }),
      pool({ id: "P3", collegeId: "C3" }),
    ],
  );
  assert.deepEqual(
    [out.decisions[0].outcome, out.decisions[0].reason],
    ["RETAINED", "NO_BETTER_SEAT"],
  );
  assert.deepEqual([left(out, "P2"), left(out, "P3")], [0, 2]);
});

test("held branch missing from the new list: held seat is the implicit last option", () => {
  const pools = (freeSeats) => [
    pool({ id: "P1", totalSeats: 1, availableSeats: freeSeats }),
    pool({ id: "PH", collegeId: "C9", totalSeats: 1, availableSeats: 0 }),
  ];
  const upgraded = run(
    [candidate({ preferences: prefs("C1"), currentHolding: held("PH", true) })],
    pools(1),
  );
  assert.deepEqual(
    [
      upgraded.decisions[0].outcome,
      upgraded.decisions[0].previousSeat.preferenceIndex,
    ],
    ["UPGRADED", null],
  );
  const kept = run(
    [candidate({ preferences: prefs("C1"), currentHolding: held("PH", true) })],
    pools(0),
  );
  assert.deepEqual(
    [kept.decisions[0].outcome, kept.decisions[0].seat.poolId],
    ["RETAINED", "PH"],
  );
});

test("a seat released by an upgrade goes to a LATER candidate; an EARLIER one is not revisited", () => {
  const out = run(
    [
      candidate({ id: "early", rank: 1, preferences: prefs("C2") }),
      candidate({
        id: "mover",
        rank: 2,
        preferences: prefs("C1", "C2"),
        currentHolding: held("P2", true),
      }),
      candidate({ id: "late", rank: 3, preferences: prefs("C2") }),
    ],
    [
      pool({ id: "P1", totalSeats: 1, availableSeats: 1 }),
      pool({ id: "P2", collegeId: "C2", totalSeats: 1, availableSeats: 0 }),
    ],
  );
  assert.deepEqual(summary(out), [
    ["early", "UNALLOCATED", null],
    ["mover", "UPGRADED", "P1"],
    ["late", "ALLOTTED", "P2"],
  ]);
});

// ------------------------------------------------------------ contract and safety

test("result echoes ids, counts outcomes, and returns pools in input order", () => {
  const out = run(
    [
      candidate({ id: "S1", rank: 1 }),
      candidate({ id: "S2", rank: 2, status: "WITHDRAWN" }),
    ],
    [pool({ id: "P2", collegeId: "C2" }), pool({ id: "P1" })],
  );
  assert.deepEqual(
    [
      out.roundId,
      out.academicYear,
      out.ruleSetId,
      out.ruleSetVersion,
      out.snapshotId,
    ],
    ["R1", "2026-27", "RS-TEST", "1", "snap-1"],
  );
  assert.deepEqual(
    out.seatPools.map((p) => p.id),
    ["P2", "P1"],
  );
  assert.deepEqual(out.counters, {
    candidates: 2,
    byOutcome: {
      ALLOTTED: 1,
      UPGRADED: 0,
      RETAINED: 0,
      UNALLOCATED: 0,
      SKIPPED: 1,
    },
    seatsConsumed: 1,
    seatsReleased: 0,
  });
});

test("bad input stops the run before anything is allocated", () => {
  assert.throws(
    () => run([candidate()], [pool({ seatCode: "XYZ" })]),
    code("UNKNOWN_SEAT_CODE"),
  );
  assert.throws(
    () => run([candidate()], [pool()], { orderingMethod: "quick" }),
    code("INVALID_OPTION"),
  );
});

test("frozen input is never mutated; repeated runs and heap vs sort give identical results", () => {
  const ctx = deepFreeze(
    context({
      ruleSet: RULES,
      seatPools: [
        pool({ id: "P1", totalSeats: 1, availableSeats: 1 }),
        pool({ id: "P2", seatCode: "SCG", totalSeats: 2, availableSeats: 1 }),
      ],
      candidates: [
        candidate({
          id: "A",
          rank: 3,
          facts: SC,
          currentHolding: held("P2", true),
        }),
        candidate({ id: "B", rank: 1 }),
        candidate({ id: "C", rank: 2, facts: SC }),
      ],
    }),
  );
  const first = allocateRound(ctx);
  assert.deepEqual(allocateRound(ctx), first);
  assert.deepEqual(allocateRound(ctx, { orderingMethod: "heap" }), first);
  assert.equal(ctx.seatPools[0].availableSeats, 1);
});

test("invariants hold on 50 random rounds of 300 candidates with holdings and upgrades", () => {
  const rng = mulberry32(2026);
  const pick = (list) => list[Math.floor(rng() * list.length)];
  const colleges = ["C1", "C2", "C3", "C4", "C5", "C6"];
  const codes = ["GM", "SCG", "SCR"];

  for (let round = 0; round < 50; round++) {
    // Pools, with some seats already held by candidates.
    const seatPools = [];
    for (const c of colleges)
      for (const sc of codes)
        seatPools.push(
          pool({
            id: `${c}-${sc}`,
            collegeId: c,
            seatCode: sc,
            totalSeats: 1 + Math.floor(rng() * 5),
            availableSeats: 0,
          }),
        );
    const holdersPerPool = new Map();

    const candidates = [];
    for (let i = 0; i < 300; i++) {
      const isSC = rng() < 0.3;
      const facts = {
        ...SC,
        verticalCategory: isSC ? "SC" : "GM",
        rural: rng() < 0.4,
      };
      const preferences = colleges
        .filter(() => rng() < 0.6)
        .map((collegeId) => ({ collegeId, branchId: "B1" }));
      let currentHolding = null;
      if (rng() < 0.2) {
        const p = pick(seatPools.filter((x) => x.seatCode === "GM" || isSC));
        if ((holdersPerPool.get(p.id) ?? 0) < p.totalSeats) {
          holdersPerPool.set(p.id, (holdersPerPool.get(p.id) ?? 0) + 1);
          currentHolding = { poolId: p.id, upgradeRequested: rng() < 0.7 };
        }
      }
      candidates.push(
        candidate({
          id: `S${i}`,
          rank: i + 1,
          facts,
          preferences,
          currentHolding,
          status: rng() < 0.05 ? "WITHDRAWN" : "ACTIVE",
        }),
      );
    }
    for (const p of seatPools)
      p.availableSeats = p.totalSeats - (holdersPerPool.get(p.id) ?? 0);

    const out = run(shuffled(candidates, rng), seatPools);
    const byId = new Map(candidates.map((c) => [c.id, c]));

    // 1. one decision each, in merit order
    assert.equal(out.decisions.length, candidates.length);
    out.decisions.forEach((d, i) => assert.equal(d.rank, i + 1));

    // 2. counters add up
    const total = Object.values(out.counters.byOutcome).reduce(
      (a, b) => a + b,
      0,
    );
    assert.equal(total, candidates.length);

    // 3. per-pool conservation: start - consumed + released = end, within [0, total]
    const delta = new Map();
    for (const d of out.decisions) {
      if (d.outcome === "ALLOTTED" || d.outcome === "UPGRADED")
        delta.set(d.seat.poolId, (delta.get(d.seat.poolId) ?? 0) - 1);
      if (d.outcome === "UPGRADED")
        delta.set(
          d.previousSeat.poolId,
          (delta.get(d.previousSeat.poolId) ?? 0) + 1,
        );
    }
    for (const p of out.seatPools) {
      const start = seatPools.find((x) => x.id === p.id).availableSeats;
      assert.equal(p.availableSeats, start + (delta.get(p.id) ?? 0));
      assert.ok(p.availableSeats >= 0 && p.availableSeats <= p.totalSeats);
    }

    // 4. every new seat is eligible and on the candidate's list; upgrades are strictly better
    for (const d of out.decisions) {
      if (d.outcome !== "ALLOTTED" && d.outcome !== "UPGRADED") continue;
      const c = byId.get(d.candidateId);
      if (d.seat.seatCode !== "GM")
        assert.equal(c.facts.verticalCategory, "SC");
      if (d.seat.seatCode === "SCR") assert.equal(c.facts.rural, true);
      assert.equal(
        c.preferences[d.seat.preferenceIndex].collegeId,
        d.seat.collegeId,
      );
      if (d.outcome === "UPGRADED") {
        const before = {
          preferenceIndex:
            d.previousSeat.preferenceIndex ?? c.preferences.length,
          rosterPosition: d.previousSeat.rosterPosition,
        };
        assert.ok(comparePosition(d.seat, before) < 0);
      }
    }
  }
});
