import { REQUIREMENT_KINDS } from "../validation/validate-context.js";

/**
 * Turn the validated roster into a fast, read-only form ONCE per run.
 * Each list requirement becomes a Set, so every check is O(1).
 *
 *   [{ code, position, checks: [{ key, kind, values }] }]   (roster order kept)
 */
export function compileRoster(roster) {
  return Object.freeze(
    roster.map((entry, position) =>
      Object.freeze({
        code: entry.code,
        position,
        checks: Object.freeze(
          Object.entries(entry.requires).map(([key, value]) =>
            Object.freeze({
              key,
              kind: REQUIREMENT_KINDS[key],
              values: REQUIREMENT_KINDS[key] === "list" ? new Set(value) : null,
            }),
          ),
        ),
      }),
    ),
  );
}

/** Does ONE requirement hold for these facts? */
function passes(check, facts) {
  if (check.kind === "flag") return facts[check.key] === true;
  const actual = facts[check.key];
  if (Array.isArray(actual)) return actual.some((v) => check.values.has(v)); // specialClaims: any-of
  return check.values.has(actual); // verticalCategory / region: one-of (null never matches)
}

/**
 * Which seat codes may this candidate claim? Computed ONCE per candidate,
 * because nothing here depends on the college or branch.
 *
 * Returns:
 *   codes    seat codes the candidate qualifies for, in ROSTER ORDER (priority)
 *   rejected [{ code, failed: [requirement keys that did not hold] }]  (diagnostics)
 */
export function resolveEligibility(facts, compiledRoster) {
  const codes = [];
  const rejected = [];
  for (const entry of compiledRoster) {
    const failed = [];
    for (const check of entry.checks) {
      if (!passes(check, facts)) failed.push(check.key);
    }
    if (failed.length === 0) codes.push(entry.code);
    else rejected.push({ code: entry.code, failed });
  }
  return { codes, rejected };
}
