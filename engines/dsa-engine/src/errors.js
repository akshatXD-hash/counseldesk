// Typed errors. Every failure carries a stable, machine-readable `code`
// so callers (E1, tests) can branch on the code, never on message text.
export const ErrorCodes = Object.freeze({
  // context / rule set
  INVALID_CONTEXT: "INVALID_CONTEXT",
  INVALID_RULESET: "INVALID_RULESET",
  UNSUPPORTED_POLICY: "UNSUPPORTED_POLICY",
  INVALID_OPTION: "INVALID_OPTION",
  // seat pools
  INVALID_POOL: "INVALID_POOL",
  DUPLICATE_POOL: "DUPLICATE_POOL",
  UNKNOWN_POOL: "UNKNOWN_POOL",
  UNKNOWN_SEAT_CODE: "UNKNOWN_SEAT_CODE",
  POOL_UNDERFLOW: "POOL_UNDERFLOW",
  POOL_OVERFLOW: "POOL_OVERFLOW",
  // candidates
  INVALID_CANDIDATE: "INVALID_CANDIDATE",
  DUPLICATE_CANDIDATE_ID: "DUPLICATE_CANDIDATE_ID",
  INVALID_DATE_OF_BIRTH: "INVALID_DATE_OF_BIRTH",
  AMBIGUOUS_RANK_TIE: "AMBIGUOUS_RANK_TIE",
  INVALID_PREFERENCES: "INVALID_PREFERENCES",
  INVALID_HOLDING: "INVALID_HOLDING",
  HOLDINGS_EXCEED_CAPACITY: "HOLDINGS_EXCEED_CAPACITY",
});

export class E3Error extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = "E3Error";
    this.code = code;
    this.details = details;
  }
}

/** Throw a typed error. Used as: if (somethingWrong) fail(code, message, details); */
export function fail(code, message, details) {
  throw new E3Error(code, message, details);
}
