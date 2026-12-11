import { ErrorCodes, fail } from "../errors.js";
import { SeatPoolIndex } from "../structures/seat-pool-index.js";
import { isValidIsoDate } from "../core/dates.js";

export const SUPPORTED_STRATEGIES = Object.freeze(["ORDERED_FIRST_FIT"]);
export const SUPPORTED_INVENTORY_MODES = Object.freeze(["DISJOINT_POOLS"]);
export const CANDIDATE_STATUSES = Object.freeze(["ACTIVE", "WITHDRAWN"]);

/**
 * The only things a roster entry's `requires` may test, and how:
 *   'list' -> the candidate's fact must be ONE OF the listed values
 *             (for specialClaims: the candidate must hold at least one of them)
 *   'flag' -> the candidate's fact must be true (the rule value must be exactly true)
 * Different keys are combined with AND. Anything else is rejected, never guessed.
 */
export const REQUIREMENT_KINDS = Object.freeze({
  verticalCategory: "list",
  region: "list",
  specialClaims: "list",
  rural: "flag",
  kannadaMedium: "flag",
  govtEligible: "flag",
});

const isObject = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const isText = (v) => typeof v === "string" && v.trim() !== "";
const isTextList = (v) =>
  Array.isArray(v) && v.every(isText) && new Set(v).size === v.length;

// ---------------------------------------------------------------- rule set

function validateRequires(code, requires) {
  if (!isObject(requires)) {
    fail(
      ErrorCodes.INVALID_RULESET,
      `roster code ${code}: requires must be an object ({} = open to all)`,
      { code },
    );
  }
  for (const [key, value] of Object.entries(requires)) {
    if (!Object.hasOwn(REQUIREMENT_KINDS, key)) {
      fail(
        ErrorCodes.UNSUPPORTED_POLICY,
        `roster code ${code}: unsupported requirement "${key}"`,
        { code, key },
      );
    }
    const ok =
      REQUIREMENT_KINDS[key] === "flag"
        ? value === true
        : isTextList(value) && value.length > 0;
    if (!ok) {
      fail(
        ErrorCodes.INVALID_RULESET,
        `roster code ${code}: bad value for requirement "${key}"`,
        { code, key },
      );
    }
  }
}

/** Returns Map<seatCode, rosterPosition>. Position 0 is tried first. */
function validateRuleSet(ruleSet) {
  if (!isObject(ruleSet))
    fail(ErrorCodes.INVALID_RULESET, "ruleSet must be an object");
  for (const field of ["id", "version"]) {
    if (!isText(ruleSet[field]))
      fail(
        ErrorCodes.INVALID_RULESET,
        `ruleSet.${field} must be a non-empty string`,
        { field },
      );
  }
  if (!SUPPORTED_STRATEGIES.includes(ruleSet.strategy)) {
    fail(
      ErrorCodes.UNSUPPORTED_POLICY,
      `unsupported strategy "${ruleSet.strategy}"`,
      { strategy: ruleSet.strategy },
    );
  }
  if (!SUPPORTED_INVENTORY_MODES.includes(ruleSet.inventoryMode)) {
    fail(
      ErrorCodes.UNSUPPORTED_POLICY,
      `unsupported inventory mode "${ruleSet.inventoryMode}"`,
      {
        inventoryMode: ruleSet.inventoryMode,
      },
    );
  }
  if (!Array.isArray(ruleSet.roster) || ruleSet.roster.length === 0) {
    fail(
      ErrorCodes.INVALID_RULESET,
      "ruleSet.roster must be a non-empty array",
    );
  }

  const rosterPosition = new Map();
  ruleSet.roster.forEach((entry, index) => {
    if (!isObject(entry) || !isText(entry.code)) {
      fail(
        ErrorCodes.INVALID_RULESET,
        `roster[${index}] needs a non-empty code`,
        { index },
      );
    }
    if (rosterPosition.has(entry.code)) {
      fail(ErrorCodes.INVALID_RULESET, `duplicate roster code ${entry.code}`, {
        code: entry.code,
      });
    }
    validateRequires(entry.code, entry.requires);
    rosterPosition.set(entry.code, index);
  });
  return rosterPosition;
}

// ---------------------------------------------------------------- candidates

function validateFacts(id, facts) {
  const bad = (what) =>
    fail(ErrorCodes.INVALID_CANDIDATE, `candidate ${id}: ${what}`, {
      candidateId: id,
    });
  if (!isObject(facts)) bad("facts must be an object");
  if (!isText(facts.verticalCategory))
    bad("facts.verticalCategory must be a non-empty string");
  for (const flag of ["rural", "kannadaMedium", "govtEligible"]) {
    if (typeof facts[flag] !== "boolean")
      bad(`facts.${flag} must be true or false`);
  }
  if (facts.region !== null && !isText(facts.region))
    bad("facts.region must be a non-empty string or null");
  if (!isTextList(facts.specialClaims))
    bad("facts.specialClaims must be a list of distinct non-empty strings");
}

function validatePreferences(c) {
  if (typeof c.preferencesLocked !== "boolean") {
    fail(
      ErrorCodes.INVALID_CANDIDATE,
      `candidate ${c.id}: preferencesLocked must be true or false`,
      { candidateId: c.id },
    );
  }
  if (!Array.isArray(c.preferences)) {
    fail(
      ErrorCodes.INVALID_PREFERENCES,
      `candidate ${c.id}: preferences must be an array`,
      { candidateId: c.id },
    );
  }
  const seen = new Set();
  c.preferences.forEach((p, index) => {
    if (!isObject(p) || !isText(p.collegeId) || !isText(p.branchId)) {
      fail(
        ErrorCodes.INVALID_PREFERENCES,
        `candidate ${c.id}: preference ${index} needs collegeId and branchId`,
        {
          candidateId: c.id,
          index,
        },
      );
    }
    const key = JSON.stringify([p.collegeId, p.branchId]);
    if (seen.has(key)) {
      fail(
        ErrorCodes.INVALID_PREFERENCES,
        `candidate ${c.id}: ${p.collegeId}/${p.branchId} listed twice`,
        {
          candidateId: c.id,
          index,
        },
      );
    }
    seen.add(key);
  });
}

function validateHolding(c, pools, heldCount) {
  const h = c.currentHolding;
  if (h === null) return;
  if (
    !isObject(h) ||
    !isText(h.poolId) ||
    typeof h.upgradeRequested !== "boolean"
  ) {
    fail(
      ErrorCodes.INVALID_HOLDING,
      `candidate ${c.id}: currentHolding must be null or { poolId, upgradeRequested }`,
      {
        candidateId: c.id,
      },
    );
  }
  if (pools.get(h.poolId) === undefined) {
    fail(
      ErrorCodes.INVALID_HOLDING,
      `candidate ${c.id}: holds unknown pool ${h.poolId}`,
      {
        candidateId: c.id,
        poolId: h.poolId,
      },
    );
  }
  heldCount.set(h.poolId, (heldCount.get(h.poolId) ?? 0) + 1);
}

function validateCandidate(c, pools, heldCount) {
  if (!isObject(c) || !isText(c.id))
    fail(
      ErrorCodes.INVALID_CANDIDATE,
      "every candidate needs a non-empty string id",
    );
  if (!Number.isSafeInteger(c.rank) || c.rank < 1) {
    fail(
      ErrorCodes.INVALID_CANDIDATE,
      `candidate ${c.id}: rank must be a whole number >= 1`,
      { candidateId: c.id, rank: c.rank },
    );
  }
  if (c.dateOfBirth !== undefined && !isValidIsoDate(c.dateOfBirth)) {
    fail(
      ErrorCodes.INVALID_DATE_OF_BIRTH,
      `candidate ${c.id}: dateOfBirth must be a real YYYY-MM-DD date`,
      {
        candidateId: c.id,
        dateOfBirth: c.dateOfBirth,
      },
    );
  }
  if (!CANDIDATE_STATUSES.includes(c.status)) {
    fail(
      ErrorCodes.INVALID_CANDIDATE,
      `candidate ${c.id}: status must be ACTIVE or WITHDRAWN`,
      { candidateId: c.id },
    );
  }
  validateFacts(c.id, c.facts);
  validatePreferences(c);
  if (c.currentHolding === undefined) {
    fail(
      ErrorCodes.INVALID_HOLDING,
      `candidate ${c.id}: currentHolding is required (use null for none)`,
      { candidateId: c.id },
    );
  }
  validateHolding(c, pools, heldCount);
}

// ---------------------------------------------------------------- entry point

/**
 * Check the WHOLE context before any allocation starts. Throws E3Error on the
 * first problem. On success returns what the engine needs next:
 *   pools          a fresh SeatPoolIndex (working inventory, input untouched)
 *   rosterPosition Map<seatCode, position>  (0 = tried first)
 * Rank ties are NOT checked here; orderCandidates (Step 4) does that.
 */
export function validateContext(context) {
  if (!isObject(context))
    fail(ErrorCodes.INVALID_CONTEXT, "context must be an object");
  for (const field of ["roundId", "academicYear"]) {
    if (!isText(context[field]))
      fail(
        ErrorCodes.INVALID_CONTEXT,
        `context.${field} must be a non-empty string`,
        { field },
      );
  }
  if (context.snapshotId !== undefined && !isText(context.snapshotId)) {
    fail(
      ErrorCodes.INVALID_CONTEXT,
      "context.snapshotId must be a non-empty string when given",
      { field: "snapshotId" },
    );
  }

  const rosterPosition = validateRuleSet(context.ruleSet);

  const pools = new SeatPoolIndex(context.seatPools); // throws INVALID_POOL / DUPLICATE_POOL
  for (const p of context.seatPools) {
    if (!rosterPosition.has(p.seatCode)) {
      fail(
        ErrorCodes.UNKNOWN_SEAT_CODE,
        `pool ${p.id} uses seat code ${p.seatCode}, which is not in the roster`,
        {
          poolId: p.id,
          seatCode: p.seatCode,
        },
      );
    }
  }

  if (!Array.isArray(context.candidates))
    fail(ErrorCodes.INVALID_CONTEXT, "context.candidates must be an array");
  const ids = new Set();
  const heldCount = new Map();
  for (const c of context.candidates) {
    validateCandidate(c, pools, heldCount);
    if (ids.has(c.id))
      fail(
        ErrorCodes.DUPLICATE_CANDIDATE_ID,
        `duplicate candidate id ${c.id}`,
        { candidateId: c.id },
      );
    ids.add(c.id);
  }

  // availableSeats is NET of current holdings, so holdings can't exceed occupied seats.
  for (const [poolId, holdings] of heldCount) {
    const p = pools.get(poolId);
    const occupied = p.totalSeats - p.availableSeats;
    if (holdings > occupied) {
      fail(
        ErrorCodes.HOLDINGS_EXCEED_CAPACITY,
        `pool ${poolId}: ${holdings} holdings but only ${occupied} occupied seats`,
        {
          poolId,
          holdings,
          occupied,
        },
      );
    }
  }

  return { pools, rosterPosition };
}
