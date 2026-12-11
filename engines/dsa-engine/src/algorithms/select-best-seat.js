/**
 * A seat position: lower is better.
 *   preferenceIndex  0 = the candidate's first choice
 *   rosterPosition   0 = the highest-priority seat code in the roster
 * Compare preference first, then roster. Negative => a is better than b.
 */
export function comparePosition(a, b) {
  return (
    a.preferenceIndex - b.preferenceIndex || a.rosterPosition - b.rosterPosition
  );
}

/**
 * Find the best seat this candidate can take RIGHT NOW. Pure: it only looks,
 * it never consumes. The caller decides whether to consume the result.
 *
 *   preferences    [{ collegeId, branchId }] in the candidate's order
 *   eligibleCodes  seat codes from resolveEligibility(), already in roster order
 *   pools          the run's SeatPoolIndex
 *   rosterPosition Map<seatCode, position> from validateContext()
 *   limit          optional position; only seats STRICTLY better than it are returned
 *                  (used for upgrades: limit = the seat the candidate already holds)
 *
 * Returns null, or { poolId, collegeId, branchId, seatCode, preferenceIndex, rosterPosition }.
 *
 * Order of search = preference-major: every eligible code at preference 1,
 * then every eligible code at preference 2, and so on. First available wins.
 */
export function selectBestSeat({
  preferences,
  eligibleCodes,
  pools,
  rosterPosition,
  limit = null,
}) {
  const lastIndex =
    limit === null
      ? preferences.length - 1
      : Math.min(limit.preferenceIndex, preferences.length - 1);

  for (let i = 0; i <= lastIndex; i++) {
    const { collegeId, branchId } = preferences[i];
    const codesHere = pools.forDestination(collegeId, branchId); // one lookup per preference
    if (codesHere === undefined) continue;

    for (const seatCode of eligibleCodes) {
      const position = rosterPosition.get(seatCode);
      // At the held preference, stop once codes are no better than the held one.
      if (
        limit !== null &&
        i === limit.preferenceIndex &&
        position >= limit.rosterPosition
      )
        break;
      const pool = codesHere.get(seatCode);
      if (pool !== undefined && pool.availableSeats > 0) {
        return {
          poolId: pool.id,
          collegeId,
          branchId,
          seatCode,
          preferenceIndex: i,
          rosterPosition: position,
        };
      }
    }
  }
  return null;
}
