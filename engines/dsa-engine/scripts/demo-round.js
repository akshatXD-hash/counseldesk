// Run one small KCET-style round and print what happened.
// Usage: npm run demo
// ALL data here is a made-up FIXTURE. Codes, roster order and rules are
// PROVISIONAL examples, not KEA policy.

import { allocateRound } from "../src/index.js";

const open = {
  verticalCategory: "GM",
  rural: false,
  kannadaMedium: false,
  govtEligible: true,
  region: null,
  specialClaims: [],
};
const sc = { ...open, verticalCategory: "SC" };
const scRural = { ...sc, rural: true };
const kannada = { ...open, kannadaMedium: true };

const prefs = (...dests) =>
  dests.map(([collegeId, branchId]) => ({ collegeId, branchId }));
const seat = (
  id,
  collegeId,
  branchId,
  seatCode,
  totalSeats,
  availableSeats = totalSeats,
) => ({
  id,
  collegeId,
  branchId,
  seatCode,
  totalSeats,
  availableSeats,
});

const context = {
  roundId: "DEMO-R2",
  academicYear: "2026-27",
  snapshotId: "demo-snapshot-001",
  ruleSet: {
    id: "DEMO-RULES",
    version: "1",
    strategy: "ORDERED_FIRST_FIT",
    inventoryMode: "DISJOINT_POOLS",
    roster: [
      { code: "GM", requires: {} },
      { code: "GMK", requires: { kannadaMedium: true } },
      { code: "GMR", requires: { rural: true } },
      { code: "SCG", requires: { verticalCategory: ["SC"] } },
      { code: "SCR", requires: { verticalCategory: ["SC"], rural: true } },
    ],
  },
  seatPools: [
    seat("E001-CS-GM", "E001", "CS", "GM", 2),
    seat("E001-CS-GMK", "E001", "CS", "GMK", 1),
    seat("E001-CS-SCG", "E001", "CS", "SCG", 1),
    seat("E001-CS-SCR", "E001", "CS", "SCR", 1),
    seat("E002-CS-GM", "E002", "CS", "GM", 2, 1), // one seat already held (by H1)
    seat("E002-EC-GM", "E002", "EC", "GM", 2),
  ],
  candidates: [
    {
      id: "A1",
      rank: 10,
      status: "ACTIVE",
      facts: open,
      preferencesLocked: true,
      preferences: prefs(["E001", "CS"], ["E002", "CS"]),
      currentHolding: null,
    },
    {
      id: "A2",
      rank: 25,
      dateOfBirth: "2007-03-01",
      status: "ACTIVE",
      facts: open,
      preferencesLocked: true,
      preferences: prefs(["E001", "CS"], ["E002", "EC"]),
      currentHolding: null,
    },
    {
      id: "A3",
      rank: 25,
      dateOfBirth: "2006-11-20",
      status: "ACTIVE",
      facts: open,
      preferencesLocked: true,
      preferences: prefs(["E001", "CS"], ["E002", "EC"]),
      currentHolding: null,
    },
    {
      id: "K1",
      rank: 40,
      status: "ACTIVE",
      facts: kannada,
      preferencesLocked: true,
      preferences: prefs(["E001", "CS"]),
      currentHolding: null,
    },
    {
      id: "H1",
      rank: 55,
      status: "ACTIVE",
      facts: sc,
      preferencesLocked: true,
      preferences: prefs(["E001", "CS"], ["E002", "CS"]),
      currentHolding: { poolId: "E002-CS-GM", upgradeRequested: true },
    },
    {
      id: "S1",
      rank: 70,
      status: "ACTIVE",
      facts: scRural,
      preferencesLocked: true,
      preferences: prefs(["E001", "CS"]),
      currentHolding: null,
    },
    {
      id: "G1",
      rank: 80,
      status: "ACTIVE",
      facts: open,
      preferencesLocked: true,
      preferences: prefs(["E002", "CS"]),
      currentHolding: null,
    },
    {
      id: "W1",
      rank: 5,
      status: "WITHDRAWN",
      facts: open,
      preferencesLocked: true,
      preferences: prefs(["E001", "CS"]),
      currentHolding: null,
    },
  ],
};

const result = allocateRound(context);
const where = (s) => (s ? `${s.collegeId}/${s.branchId} ${s.seatCode}` : "-");

console.log(
  `Round ${result.roundId}  (rules ${result.ruleSetId} v${result.ruleSetVersion}, snapshot ${result.snapshotId})\n`,
);
console.log("Decisions, in the order they were made:");
console.table(
  result.decisions.map((d) => ({
    candidate: d.candidateId,
    rank: d.rank,
    outcome: d.outcome,
    reason: d.reason,
    seat: where(d.seat),
    choice: d.seat?.preferenceIndex != null ? d.seat.preferenceIndex + 1 : "-",
    previous: where(d.previousSeat),
  })),
);
console.log("Seats after the round:");
console.table(
  result.seatPools.map(({ id, totalSeats, availableSeats }) => ({
    pool: id,
    total: totalSeats,
    left: availableSeats,
  })),
);
console.log("Counters:", JSON.stringify(result.counters));
