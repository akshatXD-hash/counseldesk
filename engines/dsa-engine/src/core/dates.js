// Date-of-birth helpers. Dates are plain "YYYY-MM-DD" strings.
//
// Why strings and not Date objects?
//   * ISO dates sort correctly as text ("2005-03-09" < "2006-01-01"), so
//     comparing two of them is a single string comparison: no parsing,
//     no timezone bugs, no allocation.
//   * They are JSON-friendly and identical on every machine.

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** Number of days in a month (month is 1..12). */
export function daysInMonth(year, month) {
  return month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month - 1];
}

/** True only for a real calendar date written exactly as YYYY-MM-DD. */
export function isValidIsoDate(value) {
  if (typeof value !== "string") return false;
  const m = ISO_DATE.exec(value);
  if (m === null) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  return day <= daysInMonth(year, month);
}

/**
 * Order two VALID ISO dates by age.
 *   negative -> a is OLDER (born earlier)  -> a goes first
 *   positive -> a is younger
 *   0        -> same birth date
 * Callers must validate first (isValidIsoDate); this does no checking.
 */
export function compareDob(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}
