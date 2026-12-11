import { test } from "node:test";
import assert from "node:assert/strict";
import { SeatPoolIndex } from "../src/structures/seat-pool-index.js";
import { E3Error } from "../src/errors.js";
import { deepFreeze, pool } from "./helpers.js";

const code = (c) => (e) => e instanceof E3Error && e.code === c;

test("builds from pools; get() and size work", () => {
  const idx = new SeatPoolIndex([
    pool({ id: "P1" }),
    pool({ id: "P2", seatCode: "SCG" }),
  ]);
  assert.equal(idx.size, 2);
  assert.equal(idx.get("P2").seatCode, "SCG");
  assert.equal(idx.get("NOPE"), undefined);
});

test("forDestination() and find() return undefined (not throw) when nothing matches", () => {
  const idx = new SeatPoolIndex([pool()]);
  assert.equal(idx.forDestination("C1", "B1").get("GM").id, "P1");
  assert.equal(idx.find("C1", "B1", "GM").id, "P1");
  assert.equal(idx.forDestination("C9", "B1"), undefined);
  assert.equal(idx.forDestination("C1", "B9"), undefined);
  assert.equal(idx.find("C1", "B1", "SCG"), undefined);
});

test("ids that would collide if joined as strings stay separate", () => {
  const idx = new SeatPoolIndex([
    pool({ id: "A", collegeId: "a", branchId: "bc" }),
    pool({ id: "B", collegeId: "ab", branchId: "c" }),
  ]);
  assert.equal(idx.find("a", "bc", "GM").id, "A");
  assert.equal(idx.find("ab", "c", "GM").id, "B");
});

test("consume() decrements; consuming an empty pool throws POOL_UNDERFLOW", () => {
  const idx = new SeatPoolIndex([pool({ totalSeats: 1, availableSeats: 1 })]);
  idx.consume("P1");
  assert.equal(idx.get("P1").availableSeats, 0);
  assert.throws(() => idx.consume("P1"), code("POOL_UNDERFLOW"));
  assert.equal(idx.get("P1").availableSeats, 0); // unchanged after the failure
});

test("release() increments; releasing a full pool throws POOL_OVERFLOW", () => {
  const idx = new SeatPoolIndex([pool({ totalSeats: 2, availableSeats: 1 })]);
  idx.release("P1");
  assert.equal(idx.get("P1").availableSeats, 2);
  assert.throws(() => idx.release("P1"), code("POOL_OVERFLOW"));
});

test("consume()/release() on an unknown pool throw UNKNOWN_POOL", () => {
  const idx = new SeatPoolIndex([pool()]);
  assert.throws(() => idx.consume("X"), code("UNKNOWN_POOL"));
  assert.throws(() => idx.release("X"), code("UNKNOWN_POOL"));
});

test("a pool with zero seats is allowed", () => {
  const idx = new SeatPoolIndex([pool({ totalSeats: 0, availableSeats: 0 })]);
  assert.throws(() => idx.consume("P1"), code("POOL_UNDERFLOW"));
});

test("duplicate pool id and duplicate (college, branch, seatCode) are rejected", () => {
  assert.throws(
    () => new SeatPoolIndex([pool(), pool()]),
    code("DUPLICATE_POOL"),
  );
  assert.throws(
    () => new SeatPoolIndex([pool({ id: "P1" }), pool({ id: "P2" })]),
    code("DUPLICATE_POOL"),
  );
});

test("invalid pools are rejected with INVALID_POOL", () => {
  const bad = [
    null,
    pool({ id: "" }),
    pool({ collegeId: undefined }),
    pool({ seatCode: "  " }),
    pool({ totalSeats: -1, availableSeats: 0 }),
    pool({ totalSeats: 2.5, availableSeats: 1 }),
    pool({ totalSeats: 2, availableSeats: 3 }),
    pool({ totalSeats: "2" }),
  ];
  for (const p of bad)
    assert.throws(
      () => new SeatPoolIndex([p]),
      code("INVALID_POOL"),
      JSON.stringify(p),
    );
  assert.throws(() => new SeatPoolIndex("nope"), code("INVALID_POOL"));
});

test("never mutates the input pools (frozen input still works)", () => {
  const input = deepFreeze([pool({ totalSeats: 2, availableSeats: 2 })]);
  const idx = new SeatPoolIndex(input);
  idx.consume("P1");
  assert.equal(input[0].availableSeats, 2);
  assert.equal(idx.get("P1").availableSeats, 1);
});

test("snapshot() returns copies in input order; editing them does not affect the index", () => {
  const idx = new SeatPoolIndex([
    pool({ id: "P2", seatCode: "SCG" }),
    pool({ id: "P1" }),
  ]);
  const snap = idx.snapshot();
  assert.deepEqual(
    snap.map((s) => s.id),
    ["P2", "P1"],
  );
  snap[0].availableSeats = 0;
  assert.equal(idx.get("P2").availableSeats, 2);
});
