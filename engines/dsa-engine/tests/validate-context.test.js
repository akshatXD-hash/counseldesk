import { test } from "node:test";
import assert from "node:assert/strict";
import { validateContext } from "../src/validation/validate-context.js";
import { E3Error } from "../src/errors.js";
import { candidate, context, deepFreeze, pool, ruleSet } from "./helpers.js";

const code = (c) => (e) => e instanceof E3Error && e.code === c;
const facts = (overrides) => ({ ...candidate().facts, ...overrides });

test("a valid context returns a working pool index and the roster positions", () => {
  const { pools, rosterPosition } = validateContext(context());
  assert.equal(pools.size, 1);
  assert.equal(pools.get("P1").availableSeats, 2);
  assert.deepEqual(
    [...rosterPosition],
    [
      ["GM", 0],
      ["SCG", 1],
    ],
  );
});

test("frozen input is accepted and never mutated", () => {
  const input = deepFreeze(context());
  const { pools } = validateContext(input);
  pools.consume("P1");
  assert.equal(input.seatPools[0].availableSeats, 2);
});

test("context fields: roundId, academicYear required; snapshotId optional", () => {
  assert.throws(() => validateContext(null), code("INVALID_CONTEXT"));
  assert.throws(
    () => validateContext(context({ roundId: "" })),
    code("INVALID_CONTEXT"),
  );
  assert.throws(
    () => validateContext(context({ academicYear: undefined })),
    code("INVALID_CONTEXT"),
  );
  assert.throws(
    () => validateContext(context({ snapshotId: 42 })),
    code("INVALID_CONTEXT"),
  );
  assert.doesNotThrow(() =>
    validateContext(context({ snapshotId: undefined })),
  );
});

test("rule set: id/version required; unknown strategy or inventory mode is UNSUPPORTED_POLICY", () => {
  assert.throws(
    () => validateContext(context({ ruleSet: null })),
    code("INVALID_RULESET"),
  );
  assert.throws(
    () => validateContext(context({ ruleSet: ruleSet({ id: "" }) })),
    code("INVALID_RULESET"),
  );
  assert.throws(
    () => validateContext(context({ ruleSet: ruleSet({ version: 1 }) })),
    code("INVALID_RULESET"),
  );
  assert.throws(
    () =>
      validateContext(context({ ruleSet: ruleSet({ strategy: "BEST_FIT" }) })),
    code("UNSUPPORTED_POLICY"),
  );
  assert.throws(
    () =>
      validateContext(
        context({ ruleSet: ruleSet({ inventoryMode: "INTERLOCKING" }) }),
      ),
    code("UNSUPPORTED_POLICY"),
  );
});

test("roster: must be non-empty, codes unique, requires an object", () => {
  const withRoster = (roster) => context({ ruleSet: ruleSet({ roster }) });
  assert.throws(() => validateContext(withRoster([])), code("INVALID_RULESET"));
  assert.throws(
    () => validateContext(withRoster([{ requires: {} }])),
    code("INVALID_RULESET"),
  );
  assert.throws(
    () =>
      validateContext(
        withRoster([
          { code: "GM", requires: {} },
          { code: "GM", requires: {} },
        ]),
      ),
    code("INVALID_RULESET"),
  );
  assert.throws(
    () => validateContext(withRoster([{ code: "GM" }])),
    code("INVALID_RULESET"),
  );
});

test("roster requires: unknown keys are UNSUPPORTED_POLICY, bad values are INVALID_RULESET", () => {
  const withRequires = (requires) =>
    context({ ruleSet: ruleSet({ roster: [{ code: "GM", requires }] }) });
  assert.throws(
    () => validateContext(withRequires({ minimumAge: 17 })),
    code("UNSUPPORTED_POLICY"),
  );
  assert.throws(
    () => validateContext(withRequires({ toString: true })),
    code("UNSUPPORTED_POLICY"),
  );
  for (const bad of [
    { rural: false },
    { rural: "yes" },
    { verticalCategory: [] },
    { verticalCategory: "SC" },
    { region: ["KK", "KK"] },
    { specialClaims: [""] },
  ]) {
    assert.throws(
      () => validateContext(withRequires(bad)),
      code("INVALID_RULESET"),
      JSON.stringify(bad),
    );
  }
  assert.doesNotThrow(() =>
    validateContext(
      withRequires({
        verticalCategory: ["SC"],
        rural: true,
        kannadaMedium: true,
        govtEligible: true,
        region: ["KK"],
        specialClaims: ["NCC"],
      }),
    ),
  );
});

test("seat pools: index errors pass through; a pool code missing from the roster is UNKNOWN_SEAT_CODE", () => {
  assert.throws(
    () => validateContext(context({ seatPools: [pool({ totalSeats: -1 })] })),
    code("INVALID_POOL"),
  );
  assert.throws(
    () => validateContext(context({ seatPools: [pool(), pool()] })),
    code("DUPLICATE_POOL"),
  );
  assert.throws(
    () => validateContext(context({ seatPools: [pool({ seatCode: "STG" })] })),
    (e) => code("UNKNOWN_SEAT_CODE")(e) && e.details.seatCode === "STG",
  );
});

test("candidates: must be an array; ids must be unique", () => {
  assert.throws(
    () => validateContext(context({ candidates: "nope" })),
    code("INVALID_CONTEXT"),
  );
  assert.throws(
    () =>
      validateContext(
        context({
          candidates: [
            candidate({ id: "S1", rank: 1 }),
            candidate({ id: "S1", rank: 2 }),
          ],
        }),
      ),
    code("DUPLICATE_CANDIDATE_ID"),
  );
  assert.doesNotThrow(() => validateContext(context({ candidates: [] })));
});

test("candidate fields: id, rank, status and facts are checked", () => {
  const bad = [
    null,
    candidate({ id: "" }),
    candidate({ rank: 0 }),
    candidate({ rank: -3 }),
    candidate({ rank: 1.5 }),
    candidate({ rank: "7" }),
    candidate({ rank: Number.NaN }),
    candidate({ status: "GONE" }),
    candidate({ facts: undefined }),
    candidate({ facts: facts({ verticalCategory: "" }) }),
    candidate({ facts: facts({ rural: "yes" }) }),
    candidate({ facts: facts({ region: undefined }) }),
    candidate({ facts: facts({ region: "" }) }),
    candidate({ facts: facts({ specialClaims: ["NCC", "NCC"] }) }),
    candidate({ preferencesLocked: undefined }),
  ];
  for (const c of bad) {
    assert.throws(
      () => validateContext(context({ candidates: [c] })),
      code("INVALID_CANDIDATE"),
      JSON.stringify(c),
    );
  }
  assert.doesNotThrow(() =>
    validateContext(
      context({ candidates: [candidate({ facts: facts({ region: "KK" }) })] }),
    ),
  );
});

test("dateOfBirth: optional, but must be a real YYYY-MM-DD date when present", () => {
  assert.doesNotThrow(() =>
    validateContext(
      context({ candidates: [candidate({ dateOfBirth: "2007-05-14" })] }),
    ),
  );
  assert.throws(
    () =>
      validateContext(
        context({ candidates: [candidate({ dateOfBirth: "2007-02-29" })] }),
      ),
    code("INVALID_DATE_OF_BIRTH"),
  );
  assert.throws(
    () =>
      validateContext(
        context({ candidates: [candidate({ dateOfBirth: "14-05-2007" })] }),
      ),
    code("INVALID_DATE_OF_BIRTH"),
  );
});

test("preferences: array of {collegeId, branchId}, no duplicates; empty list allowed", () => {
  const withPrefs = (preferences) =>
    context({ candidates: [candidate({ preferences })] });
  assert.throws(
    () => validateContext(withPrefs("C1")),
    code("INVALID_PREFERENCES"),
  );
  assert.throws(
    () => validateContext(withPrefs([{ collegeId: "C1" }])),
    code("INVALID_PREFERENCES"),
  );
  assert.throws(
    () =>
      validateContext(
        withPrefs([
          { collegeId: "C1", branchId: "B1" },
          { collegeId: "C1", branchId: "B1" },
        ]),
      ),
    code("INVALID_PREFERENCES"),
  );
  assert.doesNotThrow(() => validateContext(withPrefs([])));
});

test("holdings: shape, known pool, and never more holdings than occupied seats", () => {
  const held = (poolId = "P1", upgradeRequested = false) => ({
    poolId,
    upgradeRequested,
  });
  const occupiedOne = [pool({ totalSeats: 2, availableSeats: 1 })];

  assert.throws(
    () =>
      validateContext(
        context({ candidates: [candidate({ currentHolding: undefined })] }),
      ),
    code("INVALID_HOLDING"),
  );
  assert.throws(
    () =>
      validateContext(
        context({
          candidates: [candidate({ currentHolding: { poolId: "P1" } })],
        }),
      ),
    code("INVALID_HOLDING"),
  );
  assert.throws(
    () =>
      validateContext(
        context({
          seatPools: occupiedOne,
          candidates: [candidate({ currentHolding: held("NOPE") })],
        }),
      ),
    code("INVALID_HOLDING"),
  );

  assert.doesNotThrow(() =>
    validateContext(
      context({
        seatPools: occupiedOne,
        candidates: [candidate({ currentHolding: held() })],
      }),
    ),
  );

  assert.throws(
    () =>
      validateContext(
        context({
          seatPools: occupiedOne,
          candidates: [
            candidate({ id: "S1", rank: 1, currentHolding: held() }),
            candidate({ id: "S2", rank: 2, currentHolding: held() }),
          ],
        }),
      ),
    (e) =>
      code("HOLDINGS_EXCEED_CAPACITY")(e) &&
      e.details.holdings === 2 &&
      e.details.occupied === 1,
  );
  assert.throws(
    () =>
      validateContext(
        context({ candidates: [candidate({ currentHolding: held() })] }),
      ), // pool fully available
    code("HOLDINGS_EXCEED_CAPACITY"),
  );
});
