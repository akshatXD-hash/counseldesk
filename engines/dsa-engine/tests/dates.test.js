import { test } from "node:test";
import assert from "node:assert/strict";
import {
  compareDob,
  daysInMonth,
  isLeapYear,
  isValidIsoDate,
} from "../src/core/dates.js";

test("isLeapYear follows the Gregorian rules", () => {
  assert.equal(isLeapYear(2008), true);
  assert.equal(isLeapYear(2000), true); // divisible by 400
  assert.equal(isLeapYear(1900), false); // divisible by 100 but not 400
  assert.equal(isLeapYear(2007), false);
});

test("daysInMonth is right for every month, including February in leap years", () => {
  const normal = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  normal.forEach((d, i) => assert.equal(daysInMonth(2007, i + 1), d));
  assert.equal(daysInMonth(2008, 2), 29);
});

test("accepts real calendar dates", () => {
  for (const ok of [
    "2007-05-14",
    "2008-02-29",
    "2000-02-29",
    "1999-12-31",
    "2007-01-01",
  ]) {
    assert.equal(isValidIsoDate(ok), true, ok);
  }
});

test("rejects impossible calendar dates", () => {
  for (const bad of [
    "2007-02-29",
    "1900-02-29",
    "2007-13-01",
    "2007-00-10",
    "2007-04-31",
    "2007-04-00",
    "0000-01-01",
  ]) {
    assert.equal(isValidIsoDate(bad), false, bad);
  }
});

test("rejects anything that is not exactly YYYY-MM-DD text", () => {
  const bad = [
    "2007-4-5",
    "07-04-05",
    "2007/04/05",
    " 2007-04-05",
    "2007-04-05 ",
    "2007-04-05T00:00:00Z",
    "",
    null,
    undefined,
    20070405,
    new Date("2007-04-05"),
  ];
  for (const b of bad) assert.equal(isValidIsoDate(b), false, String(b));
});

test("compareDob: older (earlier) date sorts first", () => {
  assert.ok(compareDob("2005-01-01", "2006-01-01") < 0);
  assert.ok(compareDob("2006-03-01", "2006-02-28") > 0);
  assert.ok(compareDob("2006-02-01", "2006-02-02") < 0);
  assert.equal(compareDob("2006-02-02", "2006-02-02"), 0);
  const sorted = ["2007-05-14", "2006-12-31", "2007-01-01"].sort(compareDob);
  assert.deepEqual(sorted, ["2006-12-31", "2007-01-01", "2007-05-14"]);
});

test("every day from 2000 to 2012 is valid and strictly increasing as text", () => {
  const end = Date.UTC(2012, 11, 31);
  let prev = null;
  for (let t = Date.UTC(2000, 0, 1); t <= end; t += 86_400_000) {
    const iso = new Date(t).toISOString().slice(0, 10);
    assert.equal(isValidIsoDate(iso), true, iso);
    if (prev !== null)
      assert.ok(compareDob(prev, iso) < 0, `${prev} !< ${iso}`);
    prev = iso;
  }
});

test("the day after a month ends is invalid, for every month of 2000-2012", () => {
  const pad = (n) => String(n).padStart(2, "0");
  for (let y = 2000; y <= 2012; y++) {
    for (let m = 1; m <= 12; m++) {
      const last = daysInMonth(y, m);
      assert.equal(isValidIsoDate(`${y}-${pad(m)}-${pad(last)}`), true);
      assert.equal(isValidIsoDate(`${y}-${pad(m)}-${pad(last + 1)}`), false);
    }
  }
});
