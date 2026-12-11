import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assertUnambiguousOrder,
  compareCandidates,
  orderCandidates,
} from "../src/core/order-candidates.js";
import { E3Error } from "../src/errors.js";
import { deepFreeze, mulberry32, shuffled } from "./helpers.js";

const c = (id, rank, dateOfBirth) =>
  dateOfBirth === undefined ? { id, rank } : { id, rank, dateOfBirth };
const ids = (list) => list.map((x) => x.id);
const ambiguous = (e) =>
  e instanceof E3Error && e.code === "AMBIGUOUS_RANK_TIE";

test("compareCandidates: a better (smaller) rank always wins, regardless of age", () => {
  const youngButBetterRank = c("A", 1, "2008-12-31");
  const olderButWorseRank = c("B", 2, "2000-01-01");
  assert.ok(compareCandidates(youngButBetterRank, olderButWorseRank) < 0);
});

test("compareCandidates: same rank -> older first; cannot separate -> 0", () => {
  assert.ok(
    compareCandidates(c("A", 5, "2006-01-01"), c("B", 5, "2007-01-01")) < 0,
  );
  assert.ok(
    compareCandidates(c("A", 5, "2007-01-01"), c("B", 5, "2006-01-01")) > 0,
  );
  assert.equal(
    compareCandidates(c("A", 5, "2006-01-01"), c("B", 5, "2006-01-01")),
    0,
  );
  assert.equal(compareCandidates(c("A", 5), c("B", 5, "2006-01-01")), 0);
});

test("orders by rank ascending", () => {
  assert.deepEqual(ids(orderCandidates([c("C", 3), c("A", 1), c("B", 2)])), [
    "A",
    "B",
    "C",
  ]);
});

test("empty and single-element lists work", () => {
  assert.deepEqual(orderCandidates([]), []);
  assert.deepEqual(ids(orderCandidates([c("A", 9)])), ["A"]);
});

test("same rank is split by age: the older candidate comes first", () => {
  const out = orderCandidates([
    c("young", 2, "2007-06-01"),
    c("old", 2, "2006-01-15"),
    c("first", 1),
    c("last", 3),
  ]);
  assert.deepEqual(ids(out), ["first", "old", "young", "last"]);
});

test("a three-way tie is ordered oldest -> youngest", () => {
  const out = orderCandidates([
    c("B", 7, "2006-05-05"),
    c("C", 7, "2007-01-01"),
    c("A", 7, "2005-12-31"),
  ]);
  assert.deepEqual(ids(out), ["A", "B", "C"]);
});

test("same rank and same birth date is ambiguous", () => {
  assert.throws(
    () => orderCandidates([c("A", 4, "2006-01-01"), c("B", 4, "2006-01-01")]),
    (e) =>
      ambiguous(e) &&
      e.details.rank === 4 &&
      e.details.candidateIds.length === 2,
  );
});

test("same rank with a missing or invalid birth date is ambiguous", () => {
  assert.throws(
    () => orderCandidates([c("A", 4), c("B", 4, "2006-01-01")]),
    ambiguous,
  );
  assert.throws(() => orderCandidates([c("A", 4), c("B", 4)]), ambiguous);
  assert.throws(
    () => orderCandidates([c("A", 4, "not-a-date"), c("B", 4, "2006-01-01")]),
    ambiguous,
  );
});

test("a missing birth date is fine when the rank is unique", () => {
  assert.deepEqual(ids(orderCandidates([c("B", 2), c("A", 1)])), ["A", "B"]);
});

test("does not mutate the input array or its objects (frozen input works)", () => {
  const input = deepFreeze([c("C", 3), c("A", 1), c("B", 2)]);
  const out = orderCandidates(input);
  assert.deepEqual(ids(input), ["C", "A", "B"]);
  assert.notEqual(out, input);
  assert.equal(out[0], input[1]); // same object references, new array
});

test("assertUnambiguousOrder passes on a clean sorted list", () => {
  assert.doesNotThrow(() =>
    assertUnambiguousOrder([
      c("A", 1),
      c("B", 2, "2006-01-01"),
      c("C", 2, "2007-01-01"),
    ]),
  );
});

test("2000 shuffled candidates always come out in rank order, whatever the input order", () => {
  const rng = mulberry32(42);
  const base = Array.from({ length: 2000 }, (_, i) => c(`C${i + 1}`, i + 1));
  for (let round = 0; round < 3; round++) {
    const out = orderCandidates(shuffled(base, rng));
    assert.ok(out.every((cand, i) => cand.rank === i + 1));
  }
});

test("heap method returns exactly the same order as sort (rank + age ties, shuffled)", () => {
  const rng = mulberry32(2024);
  const base = [];
  for (let r = 1; r <= 500; r++) {
    base.push(c(`R${r}a`, r, "2006-01-10"));
    base.push(c(`R${r}b`, r, "2006-01-11")); // same rank, one day younger
  }
  base.push(c("solo", 501));
  for (let round = 0; round < 3; round++) {
    const input = shuffled(base, rng);
    assert.deepEqual(
      ids(orderCandidates(input, "heap")),
      ids(orderCandidates(input, "sort")),
    );
  }
  assert.deepEqual(
    ids(orderCandidates(shuffled(base, rng), "heap")).slice(0, 4),
    ["R1a", "R1b", "R2a", "R2b"],
  );
});

test("heap method also rejects ambiguous ties", () => {
  assert.throws(
    () =>
      orderCandidates(
        [c("A", 4, "2006-01-01"), c("B", 4, "2006-01-01")],
        "heap",
      ),
    ambiguous,
  );
  assert.throws(
    () => orderCandidates([c("A", 4), c("B", 4)], "heap"),
    ambiguous,
  );
});

test("an unknown ordering method is rejected with INVALID_OPTION", () => {
  assert.throws(
    () => orderCandidates([c("A", 1)], "quick"),
    (e) => e instanceof E3Error && e.code === "INVALID_OPTION",
  );
});

test("heap ordering never mutates its input", () => {
  const input = deepFreeze([c("C", 3), c("A", 1), c("B", 2)]);
  assert.deepEqual(ids(orderCandidates(input, "heap")), ["A", "B", "C"]);
  assert.deepEqual(ids(input), ["C", "A", "B"]);
});
