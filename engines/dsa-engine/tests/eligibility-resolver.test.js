import { test } from "node:test";
import assert from "node:assert/strict";
import {
  compileRoster,
  resolveEligibility,
} from "../src/resolvers/eligibility-resolver.js";
import { candidate, deepFreeze, mulberry32 } from "./helpers.js";

// FIXTURE roster shaped like KCET codes. Order and rules are PROVISIONAL, not KEA policy.
const ROSTER = [
  { code: "GM", requires: {} },
  { code: "GMK", requires: { kannadaMedium: true } },
  { code: "GMR", requires: { rural: true } },
  { code: "GMH", requires: { region: ["KK"] } },
  { code: "SCG", requires: { verticalCategory: ["SC"] } },
  { code: "SCK", requires: { verticalCategory: ["SC"], kannadaMedium: true } },
  { code: "SCR", requires: { verticalCategory: ["SC"], rural: true } },
  { code: "NCC", requires: { specialClaims: ["NCC"], govtEligible: true } },
];
const compiled = compileRoster(ROSTER);
const facts = (overrides = {}) => ({ ...candidate().facts, ...overrides });
const codesFor = (f, roster = compiled) => resolveEligibility(f, roster).codes;

test("a plain GM candidate is eligible only for open codes", () => {
  assert.deepEqual(codesFor(facts()), ["GM"]);
});

test("an SC rural candidate gets every matching code, in roster order", () => {
  assert.deepEqual(codesFor(facts({ verticalCategory: "SC", rural: true })), [
    "GM",
    "GMR",
    "SCG",
    "SCR",
  ]);
});

test("an SC Kannada-medium candidate gets the K codes, not the R codes", () => {
  assert.deepEqual(
    codesFor(facts({ verticalCategory: "SC", kannadaMedium: true })),
    ["GM", "GMK", "SCG", "SCK"],
  );
});

test("requirements combine with AND: rural alone does not unlock SCR", () => {
  const codes = codesFor(facts({ rural: true }));
  assert.ok(codes.includes("GMR"));
  assert.ok(!codes.includes("SCR"));
});

test("region must match; null region matches nothing", () => {
  assert.ok(codesFor(facts({ region: "KK" })).includes("GMH"));
  assert.ok(!codesFor(facts({ region: "RK" })).includes("GMH"));
  assert.ok(!codesFor(facts({ region: null })).includes("GMH"));
});

test("specialClaims is any-of, and every other requirement still applies", () => {
  assert.ok(
    codesFor(facts({ specialClaims: ["SPORTS", "NCC"] })).includes("NCC"),
  );
  assert.ok(!codesFor(facts({ specialClaims: ["SPORTS"] })).includes("NCC"));
  assert.ok(
    !codesFor(facts({ specialClaims: ["NCC"], govtEligible: false })).includes(
      "NCC",
    ),
  );
});

test("rejected codes explain exactly which requirements failed", () => {
  const { rejected } = resolveEligibility(facts({ rural: true }), compiled);
  const byCode = Object.fromEntries(rejected.map((r) => [r.code, r.failed]));
  assert.deepEqual(byCode.SCR, ["verticalCategory"]);
  assert.deepEqual(byCode.SCK, ["verticalCategory", "kannadaMedium"]);
  assert.deepEqual(byCode.NCC, ["specialClaims"]);
  assert.equal(byCode.GMR, undefined); // eligible codes are not in rejected
});

test("priority comes from roster order, not from code names", () => {
  const reversed = compileRoster(ROSTER.toReversed());
  assert.deepEqual(
    codesFor(facts({ verticalCategory: "SC", rural: true }), reversed),
    ["SCR", "SCG", "GMR", "GM"],
  );
});

test("compileRoster keeps positions and never mutates the roster; facts are never mutated", () => {
  const roster = deepFreeze(structuredClone(ROSTER));
  const out = compileRoster(roster);
  assert.deepEqual(out.map((e) => [e.code, e.position]).slice(0, 3), [
    ["GM", 0],
    ["GMK", 1],
    ["GMR", 2],
  ]);
  assert.ok(Object.isFrozen(out) && Object.isFrozen(out[0]));
  const f = deepFreeze(
    facts({ verticalCategory: "SC", specialClaims: ["NCC"] }),
  );
  assert.doesNotThrow(() => resolveEligibility(f, out));
});

test("every code is either eligible or rejected, never both, never missing", () => {
  const { codes, rejected } = resolveEligibility(
    facts({ verticalCategory: "SC" }),
    compiled,
  );
  const all = [...codes, ...rejected.map((r) => r.code)].sort();
  assert.deepEqual(all, ROSTER.map((e) => e.code).sort());
});

test("matches a simple reference implementation on 2000 random candidates", () => {
  // Deliberately naive: re-reads the raw roster, uses arrays not Sets.
  const reference = (f) =>
    ROSTER.filter(({ requires }) =>
      Object.entries(requires).every(([key, value]) => {
        if (value === true) return f[key] === true;
        if (Array.isArray(f[key])) return f[key].some((v) => value.includes(v));
        return value.includes(f[key]);
      }),
    ).map((e) => e.code);

  const rng = mulberry32(7);
  const pick = (list) => list[Math.floor(rng() * list.length)];
  for (let i = 0; i < 2000; i++) {
    const f = facts({
      verticalCategory: pick(["GM", "SC", "ST", "2A"]),
      rural: rng() < 0.5,
      kannadaMedium: rng() < 0.5,
      govtEligible: rng() < 0.8,
      region: pick([null, "KK", "RK"]),
      specialClaims: rng() < 0.3 ? ["NCC"] : [],
    });
    assert.deepEqual(codesFor(f), reference(f), JSON.stringify(f));
  }
});
