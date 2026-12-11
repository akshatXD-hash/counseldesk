import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { allocateRound } from "../src/index.js";

// Every *.json file in fixtures/scenarios/ becomes one test. Add a file -> get a test.
const DIR = fileURLToPath(new URL("../fixtures/scenarios/", import.meta.url));
const files = readdirSync(DIR)
  .filter((f) => f.endsWith(".json"))
  .sort();

test("the scenarios folder is not empty", () => {
  assert.ok(files.length > 0, `no *.json files found in ${DIR}`);
});

for (const file of files) {
  const scenario = JSON.parse(readFileSync(join(DIR, file), "utf8"));

  test(`${file}: ${scenario.name}`, () => {
    assert.ok(
      scenario.context && scenario.expected,
      `${file} needs "context" and "expected"`,
    );
    const out = allocateRound(scenario.context);

    const actual = out.decisions.map((d) => [
      d.candidateId,
      d.outcome,
      d.reason,
      d.seat?.poolId ?? null,
    ]);
    assert.deepEqual(actual, scenario.expected.decisions);

    const left = Object.fromEntries(
      out.seatPools.map((p) => [p.id, p.availableSeats]),
    );
    assert.deepEqual(left, scenario.expected.seatsLeft);

    const counted = Object.values(out.counters.byOutcome).reduce(
      (a, b) => a + b,
      0,
    );
    assert.equal(counted, scenario.context.candidates.length);
  });
}
