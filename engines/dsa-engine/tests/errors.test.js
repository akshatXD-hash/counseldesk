import { test } from "node:test";
import assert from "node:assert/strict";
import { E3Error, ErrorCodes, fail } from "../src/errors.js";

test("E3Error carries code, message and details", () => {
  const err = new E3Error(ErrorCodes.INVALID_CONTEXT, "bad context", {
    field: "roundId",
  });
  assert.ok(err instanceof Error);
  assert.equal(err.name, "E3Error");
  assert.equal(err.code, "INVALID_CONTEXT");
  assert.equal(err.message, "bad context");
  assert.deepEqual(err.details, { field: "roundId" });
});

test("fail() throws an E3Error with the given code", () => {
  assert.throws(
    () => fail(ErrorCodes.INVALID_POOL, "nope"),
    (e) => e instanceof E3Error && e.code === "INVALID_POOL",
  );
});

test("ErrorCodes is frozen and every value equals its own key", () => {
  assert.ok(Object.isFrozen(ErrorCodes));
  for (const [key, value] of Object.entries(ErrorCodes))
    assert.equal(value, key);
});
