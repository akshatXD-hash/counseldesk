import { test } from "node:test";
import assert from "node:assert/strict";
import { MinPriorityQueue } from "../src/structures/min-priority-queue.js";
import { E3Error } from "../src/errors.js";
import { mulberry32 } from "./helpers.js";

const asc = (a, b) => a - b;
const drain = (q) => {
  const out = [];
  while (!q.isEmpty()) out.push(q.pop());
  return out;
};

test("a compare function is required", () => {
  assert.throws(
    () => new MinPriorityQueue(),
    (e) => e instanceof E3Error && e.code === "INVALID_OPTION",
  );
  assert.throws(
    () => MinPriorityQueue.from([1], "nope"),
    (e) => e instanceof E3Error && e.code === "INVALID_OPTION",
  );
});

test("an empty queue: size 0, pop/peek give undefined", () => {
  const q = new MinPriorityQueue(asc);
  assert.equal(q.size, 0);
  assert.equal(q.isEmpty(), true);
  assert.equal(q.pop(), undefined);
  assert.equal(q.peek(), undefined);
});

test("one element goes in and comes out", () => {
  const q = new MinPriorityQueue(asc);
  q.push(7);
  assert.equal(q.peek(), 7);
  assert.equal(q.pop(), 7);
  assert.equal(q.isEmpty(), true);
});

test("pops in ascending order and tracks size", () => {
  const q = new MinPriorityQueue(asc);
  for (const n of [5, 3, 8, 1, 9, 2]) q.push(n);
  assert.equal(q.size, 6);
  assert.equal(q.peek(), 1);
  assert.deepEqual(drain(q), [1, 2, 3, 5, 8, 9]);
  assert.equal(q.size, 0);
});

test("duplicates are all returned", () => {
  const q = new MinPriorityQueue(asc);
  for (const n of [4, 4, 1, 4, 1]) q.push(n);
  assert.deepEqual(drain(q), [1, 1, 4, 4, 4]);
});

test("a different comparator changes the order (max-heap)", () => {
  const q = new MinPriorityQueue((a, b) => b - a);
  for (const n of [2, 9, 4]) q.push(n);
  assert.deepEqual(drain(q), [9, 4, 2]);
});

test("works with objects and a key comparator", () => {
  const q = new MinPriorityQueue((a, b) => a.rank - b.rank);
  q.push({ id: "C", rank: 3 });
  q.push({ id: "A", rank: 1 });
  q.push({ id: "B", rank: 2 });
  assert.deepEqual(
    drain(q).map((x) => x.id),
    ["A", "B", "C"],
  );
});

test("push after pop (interleaved) always yields the current minimum", () => {
  const rng = mulberry32(7);
  const q = new MinPriorityQueue(asc);
  const reference = [];
  for (let step = 0; step < 5000; step++) {
    if (reference.length === 0 || rng() < 0.6) {
      const n = Math.floor(rng() * 1000);
      q.push(n);
      reference.push(n);
    } else {
      reference.sort(asc);
      assert.equal(q.pop(), reference.shift());
    }
    assert.equal(q.size, reference.length);
  }
});

test("from() builds a valid heap in O(n), copies the array, and handles empty input", () => {
  const source = [9, 4, 7, 1, 8, 2, 6];
  const q = MinPriorityQueue.from(source, asc);
  assert.deepEqual(source, [9, 4, 7, 1, 8, 2, 6]); // source untouched
  assert.deepEqual(drain(q), [1, 2, 4, 6, 7, 8, 9]);
  assert.equal(MinPriorityQueue.from([], asc).pop(), undefined);
});

test("5000 random numbers drain fully sorted (push and from() agree with toSorted)", () => {
  const rng = mulberry32(99);
  const nums = Array.from({ length: 5000 }, () => Math.floor(rng() * 100000));
  const expected = nums.toSorted(asc);
  const pushed = new MinPriorityQueue(asc);
  for (const n of nums) pushed.push(n);
  assert.deepEqual(drain(pushed), expected);
  assert.deepEqual(drain(MinPriorityQueue.from(nums, asc)), expected);
});
