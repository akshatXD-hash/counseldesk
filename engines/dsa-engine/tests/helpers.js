// Shared test helpers. Not a test file itself (name does not end in .test.js).

/** Recursively freeze a value so any accidental mutation throws in strict mode. */
export function deepFreeze(value) {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

/** Build a valid pool; override any field. */
export function pool(overrides = {}) {
  return {
    id: "P1",
    collegeId: "C1",
    branchId: "B1",
    seatCode: "GM",
    totalSeats: 2,
    availableSeats: 2,
    ...overrides,
  };
}

/** Small seeded PRNG (mulberry32): the same seed always gives the same sequence. Floats in [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher-Yates shuffle driven by a supplied rng. Returns a NEW array. */
export function shuffled(items, rng) {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** A valid candidate; override any field. Facts are fixture values, not KEA policy. */
export function candidate(overrides = {}) {
  return {
    id: "S1",
    rank: 1,
    status: "ACTIVE",
    facts: {
      verticalCategory: "GM",
      rural: false,
      kannadaMedium: false,
      govtEligible: true,
      region: null,
      specialClaims: [],
    },
    preferencesLocked: true,
    preferences: [{ collegeId: "C1", branchId: "B1" }],
    currentHolding: null,
    ...overrides,
  };
}

/** A valid rule set with a tiny FIXTURE roster (GM first, then SCG). Not KEA's real roster. */
export function ruleSet(overrides = {}) {
  return {
    id: "RS-TEST",
    version: "1",
    strategy: "ORDERED_FIRST_FIT",
    inventoryMode: "DISJOINT_POOLS",
    roster: [
      { code: "GM", requires: {} },
      { code: "SCG", requires: { verticalCategory: ["SC"] } },
    ],
    ...overrides,
  };
}

/** A valid allocation context; override any top-level field. */
export function context(overrides = {}) {
  return {
    roundId: "R1",
    academicYear: "2026-27",
    snapshotId: "snap-1",
    ruleSet: ruleSet(),
    seatPools: [pool()],
    candidates: [candidate()],
    ...overrides,
  };
}
