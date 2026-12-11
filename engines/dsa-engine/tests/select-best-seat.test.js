import { test } from "node:test";
import assert from "node:assert/strict";
import {
  comparePosition,
  selectBestSeat,
} from "../src/algorithms/select-best-seat.js";
import { SeatPoolIndex } from "../src/structures/seat-pool-index.js";
import { mulberry32, pool } from "./helpers.js";

// FIXTURE roster order: GM (0), SCG (1), SCR (2). Not KEA policy.
const ROSTER_POSITION = new Map([
  ["GM", 0],
  ["SCG", 1],
  ["SCR", 2],
]);
const SC_RURAL = ["GM", "SCG", "SCR"];
const GM_ONLY = ["GM"];
const prefs = (...dests) =>
  dests.map(([collegeId, branchId]) => ({ collegeId, branchId }));

function select(poolList, preferences, eligibleCodes, limit = null) {
  const pools = new SeatPoolIndex(poolList);
  return {
    pools,
    seat: selectBestSeat({
      preferences,
      eligibleCodes,
      pools,
      rosterPosition: ROSTER_POSITION,
      limit,
    }),
  };
}

test("comparePosition: preference decides first, roster breaks ties", () => {
  assert.ok(
    comparePosition(
      { preferenceIndex: 0, rosterPosition: 2 },
      { preferenceIndex: 1, rosterPosition: 0 },
    ) < 0,
  );
  assert.ok(
    comparePosition(
      { preferenceIndex: 1, rosterPosition: 0 },
      { preferenceIndex: 1, rosterPosition: 1 },
    ) < 0,
  );
  assert.equal(
    comparePosition(
      { preferenceIndex: 1, rosterPosition: 1 },
      { preferenceIndex: 1, rosterPosition: 1 },
    ),
    0,
  );
});

test("takes the first eligible available seat at the first preference", () => {
  const { seat } = select([pool()], prefs(["C1", "B1"]), GM_ONLY);
  assert.deepEqual(seat, {
    poolId: "P1",
    collegeId: "C1",
    branchId: "B1",
    seatCode: "GM",
    preferenceIndex: 0,
    rosterPosition: 0,
  });
});

test("falls through to the next preference when the first is full", () => {
  const { seat } = select(
    [
      pool({ id: "P1", availableSeats: 0 }),
      pool({ id: "P2", collegeId: "C2" }),
    ],
    prefs(["C1", "B1"], ["C2", "B1"]),
    GM_ONLY,
  );
  assert.equal(seat.poolId, "P2");
  assert.equal(seat.preferenceIndex, 1);
});

test("preference-major: a reserved seat at preference 1 beats GM at preference 2", () => {
  const { seat } = select(
    [
      pool({ id: "P1", availableSeats: 0 }),
      pool({ id: "P2", seatCode: "SCG" }),
      pool({ id: "P3", collegeId: "C2" }),
    ],
    prefs(["C1", "B1"], ["C2", "B1"]),
    SC_RURAL,
  );
  assert.equal(seat.poolId, "P2");
  assert.equal(seat.seatCode, "SCG");
});

test("within one preference, roster order decides (GM before SCG)", () => {
  const { seat } = select(
    [pool({ id: "P1", seatCode: "SCG" }), pool({ id: "P2", seatCode: "GM" })],
    prefs(["C1", "B1"]),
    SC_RURAL,
  );
  assert.equal(seat.seatCode, "GM");
});

test("a seat the candidate is not eligible for is never chosen", () => {
  const { seat } = select(
    [pool({ seatCode: "SCG" })],
    prefs(["C1", "B1"]),
    GM_ONLY,
  );
  assert.equal(seat, null);
});

test("null when nothing fits: unknown destination, no preferences, no eligible codes, zero seats", () => {
  assert.equal(select([pool()], prefs(["C9", "B9"]), GM_ONLY).seat, null);
  assert.equal(select([pool()], [], GM_ONLY).seat, null);
  assert.equal(select([pool()], prefs(["C1", "B1"]), []).seat, null);
  assert.equal(
    select(
      [pool({ totalSeats: 0, availableSeats: 0 })],
      prefs(["C1", "B1"]),
      GM_ONLY,
    ).seat,
    null,
  );
});

test("selection never consumes a seat and returns a plain copy, not the pool state", () => {
  const { pools, seat } = select(
    [pool({ totalSeats: 1, availableSeats: 1 })],
    prefs(["C1", "B1"]),
    GM_ONLY,
  );
  assert.equal(pools.get("P1").availableSeats, 1);
  assert.notEqual(seat, pools.get("P1"));
});

test("limit: only seats strictly better than the held position are returned", () => {
  const twoPrefs = [pool({ id: "P1" }), pool({ id: "P2", collegeId: "C2" })];
  const order = prefs(["C1", "B1"], ["C2", "B1"]);
  // Holding GM at preference 2 -> preference 1 GM is better.
  assert.equal(
    select(twoPrefs, order, GM_ONLY, { preferenceIndex: 1, rosterPosition: 0 })
      .seat.poolId,
    "P1",
  );
  // Holding GM at preference 1 -> nothing can beat it, even though P2 is free.
  assert.equal(
    select(twoPrefs, order, GM_ONLY, { preferenceIndex: 0, rosterPosition: 0 })
      .seat,
    null,
  );
});

test("limit: same preference, better roster code counts as better (SCG -> GM)", () => {
  const pools = [
    pool({ id: "P1", seatCode: "GM" }),
    pool({ id: "P2", seatCode: "SCG" }),
  ];
  const held = { preferenceIndex: 0, rosterPosition: 1 }; // holds SCG at preference 1
  const { seat } = select(pools, prefs(["C1", "B1"]), SC_RURAL, held);
  assert.equal(seat.seatCode, "GM");
});

test("limit: a worse seat is never returned, even if it is the only one free", () => {
  const pools = [
    pool({ id: "P1", seatCode: "GM", availableSeats: 0 }),
    pool({ id: "P2", seatCode: "SCR" }),
  ];
  const held = { preferenceIndex: 0, rosterPosition: 1 }; // holds SCG; SCR (2) is worse
  assert.equal(select(pools, prefs(["C1", "B1"]), SC_RURAL, held).seat, null);
});

test("matches a brute-force search on 2000 random cases (with and without a limit)", () => {
  const rng = mulberry32(11);
  const colleges = ["C1", "C2", "C3"];
  const codes = ["GM", "SCG", "SCR"];

  for (let round = 0; round < 2000; round++) {
    const poolList = [];
    let n = 0;
    for (const c of colleges) {
      for (const code of codes) {
        if (rng() < 0.7) {
          const total = Math.floor(rng() * 3);
          poolList.push(
            pool({
              id: `P${n++}`,
              collegeId: c,
              seatCode: code,
              totalSeats: total,
              availableSeats: Math.floor(rng() * (total + 1)),
            }),
          );
        }
      }
    }
    const order = colleges
      .filter(() => rng() < 0.8)
      .map((c) => ({ collegeId: c, branchId: "B1" }));
    const eligible = codes.filter(() => rng() < 0.6);
    const limit =
      rng() < 0.5
        ? {
            preferenceIndex: Math.floor(rng() * 3),
            rosterPosition: Math.floor(rng() * 3),
          }
        : null;

    // Brute force: list EVERY candidate seat, keep the best one.
    let best = null;
    order.forEach(({ collegeId, branchId }, i) => {
      for (const code of eligible) {
        const p = poolList.find(
          (x) =>
            x.collegeId === collegeId &&
            x.branchId === branchId &&
            x.seatCode === code,
        );
        if (!p || p.availableSeats === 0) continue;
        const pos = {
          preferenceIndex: i,
          rosterPosition: ROSTER_POSITION.get(code),
        };
        if (limit && comparePosition(pos, limit) >= 0) continue;
        if (!best || comparePosition(pos, best) < 0)
          best = { ...pos, poolId: p.id };
      }
    });

    const { seat } = select(poolList, order, eligible, limit);
    assert.equal(seat?.poolId ?? null, best?.poolId ?? null, `round ${round}`);
  }
});
