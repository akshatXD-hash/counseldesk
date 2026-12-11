import { test } from "node:test";
import assert from "node:assert/strict";
import * as e3 from "../src/index.js";
import { candidate, context, pool } from "./helpers.js";

test("the public API exposes exactly these names", () => {
  assert.deepEqual(Object.keys(e3).sort(), [
    "E3Error",
    "ENGINE_VERSION",
    "ErrorCodes",
    "Outcomes",
    "REQUIREMENT_KINDS",
    "SUPPORTED_INVENTORY_MODES",
    "SUPPORTED_STRATEGIES",
    "allocateRound",
    "validateContext",
  ]);
});

test("allocateRound works through the public entry point", () => {
  const out = e3.allocateRound(
    context({ candidates: [candidate()], seatPools: [pool()] }),
  );
  assert.equal(out.decisions[0].outcome, e3.Outcomes.ALLOTTED);
});

test("errors thrown through the public API carry public error codes", () => {
  assert.throws(
    () => e3.allocateRound(context({ roundId: "" })),
    (e) => e instanceof e3.E3Error && e.code === e3.ErrorCodes.INVALID_CONTEXT,
  );
});

test("ENGINE_VERSION is a semantic version string", () => {
  assert.match(e3.ENGINE_VERSION, /^\d+\.\d+\.\d+$/);
});
