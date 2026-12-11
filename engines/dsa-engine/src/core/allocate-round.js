import { validateContext } from "../validation/validate-context.js";
import { orderCandidates } from "./order-candidates.js";
import {
  compileRoster,
  resolveEligibility,
} from "../resolvers/eligibility-resolver.js";
import { selectBestSeat } from "../algorithms/select-best-seat.js";

export const Outcomes = Object.freeze({
  ALLOTTED: "ALLOTTED", // fresh candidate got a seat
  UPGRADED: "UPGRADED", // holder moved to a strictly better seat
  RETAINED: "RETAINED", // holder keeps the seat they had
  UNALLOCATED: "UNALLOCATED", // fresh candidate, no seat this round
  SKIPPED: "SKIPPED", // not processed (withdrawn, or preferences not locked)
});

/** A plain, self-describing seat for the output. preferenceIndex may be null (see heldPosition). */
function describeSeat(pool, preferenceIndex, rosterPosition) {
  return {
    poolId: pool.id,
    collegeId: pool.collegeId,
    branchId: pool.branchId,
    seatCode: pool.seatCode,
    preferenceIndex,
    rosterPosition,
  };
}

function decision(
  candidate,
  outcome,
  reason,
  seat = null,
  previousSeat = null,
) {
  return {
    candidateId: candidate.id,
    rank: candidate.rank,
    outcome,
    reason,
    seat,
    previousSeat,
  };
}

/**
 * Where does the held seat sit in the candidate's CURRENT preference list?
 * If the held college/branch is not listed, the held seat counts as the implicit
 * LAST option (after every listed preference), so any listed seat is an upgrade.
 * [PROVISIONAL: mirrors KEA's "held seat acts as the last option"; confirm in the booklet.]
 */
function heldPosition(candidate, heldPool, rosterPosition) {
  const index = candidate.preferences.findIndex(
    (p) =>
      p.collegeId === heldPool.collegeId && p.branchId === heldPool.branchId,
  );
  return {
    listed: index !== -1,
    preferenceIndex: index === -1 ? candidate.preferences.length : index,
    rosterPosition: rosterPosition.get(heldPool.seatCode),
  };
}

function decideHolder(candidate, ctx) {
  const { pools, rosterPosition, compiledRoster } = ctx;
  const holding = candidate.currentHolding;
  const heldPool = pools.get(holding.poolId);
  const held = heldPosition(candidate, heldPool, rosterPosition);
  const keep = describeSeat(
    heldPool,
    held.listed ? held.preferenceIndex : null,
    held.rosterPosition,
  );

  if (!candidate.preferencesLocked)
    return decision(
      candidate,
      Outcomes.RETAINED,
      "PREFERENCES_NOT_LOCKED",
      keep,
    );
  if (!holding.upgradeRequested)
    return decision(
      candidate,
      Outcomes.RETAINED,
      "UPGRADE_NOT_REQUESTED",
      keep,
    );

  const { codes } = resolveEligibility(candidate.facts, compiledRoster);
  const better = selectBestSeat({
    preferences: candidate.preferences,
    eligibleCodes: codes,
    pools,
    rosterPosition,
    limit: held,
  });
  if (better === null)
    return decision(candidate, Outcomes.RETAINED, "NO_BETTER_SEAT", keep);

  pools.consume(better.poolId); // take the new seat first...
  pools.release(heldPool.id); // ...then give the old one back (now visible to later ranks)
  return decision(
    candidate,
    Outcomes.UPGRADED,
    "BETTER_SEAT_FOUND",
    better,
    keep,
  );
}

function decideFresh(candidate, ctx) {
  const { pools, rosterPosition, compiledRoster } = ctx;
  if (!candidate.preferencesLocked)
    return decision(candidate, Outcomes.SKIPPED, "PREFERENCES_NOT_LOCKED");
  if (candidate.preferences.length === 0)
    return decision(candidate, Outcomes.UNALLOCATED, "NO_PREFERENCES");

  const { codes } = resolveEligibility(candidate.facts, compiledRoster);
  if (codes.length === 0)
    return decision(candidate, Outcomes.UNALLOCATED, "NO_ELIGIBLE_SEAT_CODE");

  const seat = selectBestSeat({
    preferences: candidate.preferences,
    eligibleCodes: codes,
    pools,
    rosterPosition,
  });
  if (seat === null)
    return decision(candidate, Outcomes.UNALLOCATED, "NO_SEAT_AVAILABLE");

  pools.consume(seat.poolId);
  return decision(candidate, Outcomes.ALLOTTED, "SEAT_ALLOTTED", seat);
}

function decide(candidate, ctx) {
  if (candidate.status === "WITHDRAWN") {
    // Seat is NOT released here; E1 owns withdrawal/cancellation. [PROVISIONAL]
    return decision(
      candidate,
      Outcomes.SKIPPED,
      candidate.currentHolding ? "WITHDRAWN_WITH_HOLDING" : "WITHDRAWN",
    );
  }
  return candidate.currentHolding
    ? decideHolder(candidate, ctx)
    : decideFresh(candidate, ctx);
}

/**
 * Run ONE allocation round. Pure and synchronous: same input -> same output.
 *
 *   1. validate everything (throws E3Error on bad input; nothing is allocated)
 *   2. order candidates by rank, then age   ('sort' default, or 'heap')
 *   3. compile the roster once
 *   4. ONE pass in merit order: each candidate gets exactly one decision
 *
 * A seat released by an upgrade is available to candidates processed AFTER it,
 * never to candidates already processed in this pass. [PROVISIONAL: single pass]
 */
export function allocateRound(context, { orderingMethod = "sort" } = {}) {
  const { pools, rosterPosition } = validateContext(context);
  const ordered = orderCandidates(context.candidates, orderingMethod);
  const ctx = {
    pools,
    rosterPosition,
    compiledRoster: compileRoster(context.ruleSet.roster),
  };

  const byOutcome = {
    ALLOTTED: 0,
    UPGRADED: 0,
    RETAINED: 0,
    UNALLOCATED: 0,
    SKIPPED: 0,
  };
  const decisions = [];
  for (const candidate of ordered) {
    const d = decide(candidate, ctx);
    byOutcome[d.outcome]++;
    decisions.push(d);
  }

  return {
    roundId: context.roundId,
    academicYear: context.academicYear,
    ruleSetId: context.ruleSet.id,
    ruleSetVersion: context.ruleSet.version,
    snapshotId: context.snapshotId ?? null,
    decisions,
    seatPools: pools.snapshot(),
    counters: {
      candidates: decisions.length,
      byOutcome,
      seatsConsumed: byOutcome.ALLOTTED + byOutcome.UPGRADED,
      seatsReleased: byOutcome.UPGRADED,
    },
  };
}
