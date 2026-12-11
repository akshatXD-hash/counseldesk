// REFERENCE ORACLE: a deliberately slow, simple, independent allocator.
//
// It shares NO code with src/. No Maps, no heap, no index, no compiled roster,
// no early exits. It just lists every option and picks the best one, the way
// you would by hand. If the fast engine ever disagrees with this, one of them
// has a bug, and this one is much easier to reason about.
//
// It assumes the context is VALID (the engine's validator is tested separately).

function isEligible(facts, requires) {
  for (const key of Object.keys(requires)) {
    const wanted = requires[key];
    const actual = facts[key];
    if (wanted === true) {
      if (actual !== true) return false;
    } else if (Array.isArray(actual)) {
      if (!actual.some((v) => wanted.includes(v))) return false;
    } else if (!wanted.includes(actual)) {
      return false;
    }
  }
  return true;
}

function better(a, b) {
  // true if position a is strictly better (smaller) than position b
  if (a.preferenceIndex !== b.preferenceIndex)
    return a.preferenceIndex < b.preferenceIndex;
  return a.rosterPosition < b.rosterPosition;
}

function byMerit(a, b) {
  if (a.rank !== b.rank) return a.rank - b.rank;
  return a.dateOfBirth < b.dateOfBirth
    ? -1
    : a.dateOfBirth > b.dateOfBirth
      ? 1
      : 0;
}

/** Every free seat this candidate could take, as { pool, preferenceIndex, rosterPosition }. */
function allOptions(candidate, roster, pools) {
  const options = [];
  candidate.preferences.forEach((pref, preferenceIndex) => {
    roster.forEach((entry, rosterPosition) => {
      if (!isEligible(candidate.facts, entry.requires)) return;
      for (const pool of pools) {
        if (
          pool.collegeId === pref.collegeId &&
          pool.branchId === pref.branchId &&
          pool.seatCode === entry.code &&
          pool.availableSeats > 0
        ) {
          options.push({ pool, preferenceIndex, rosterPosition });
        }
      }
    });
  });
  return options;
}

function bestOf(options) {
  let best = null;
  for (const o of options) if (best === null || better(o, best)) best = o;
  return best;
}

export function referenceAllocate(context) {
  const roster = context.ruleSet.roster;
  const pools = context.seatPools.map((p) => ({ ...p }));
  const candidates = [...context.candidates].sort(byMerit);
  const decisions = [];

  for (const c of candidates) {
    const row = (outcome, reason, seat = null, previous = null) =>
      decisions.push({
        candidateId: c.id,
        outcome,
        reason,
        poolId: seat?.id ?? null,
        previousPoolId: previous?.id ?? null,
      });

    if (c.status === "WITHDRAWN") {
      row("SKIPPED", c.currentHolding ? "WITHDRAWN_WITH_HOLDING" : "WITHDRAWN");
      continue;
    }

    if (c.currentHolding) {
      const heldPool = pools.find((p) => p.id === c.currentHolding.poolId);
      if (!c.preferencesLocked) {
        row("RETAINED", "PREFERENCES_NOT_LOCKED", heldPool);
        continue;
      }
      if (!c.currentHolding.upgradeRequested) {
        row("RETAINED", "UPGRADE_NOT_REQUESTED", heldPool);
        continue;
      }

      let heldIndex = c.preferences.findIndex(
        (p) =>
          p.collegeId === heldPool.collegeId &&
          p.branchId === heldPool.branchId,
      );
      if (heldIndex === -1) heldIndex = c.preferences.length; // held seat = implicit last option
      const heldPosition = {
        preferenceIndex: heldIndex,
        rosterPosition: roster.findIndex((e) => e.code === heldPool.seatCode),
      };

      const best = bestOf(
        allOptions(c, roster, pools).filter((o) => better(o, heldPosition)),
      );
      if (best === null) {
        row("RETAINED", "NO_BETTER_SEAT", heldPool);
        continue;
      }
      best.pool.availableSeats -= 1;
      heldPool.availableSeats += 1;
      row("UPGRADED", "BETTER_SEAT_FOUND", best.pool, heldPool);
      continue;
    }

    if (!c.preferencesLocked) {
      row("SKIPPED", "PREFERENCES_NOT_LOCKED");
      continue;
    }
    if (c.preferences.length === 0) {
      row("UNALLOCATED", "NO_PREFERENCES");
      continue;
    }
    if (!roster.some((e) => isEligible(c.facts, e.requires))) {
      row("UNALLOCATED", "NO_ELIGIBLE_SEAT_CODE");
      continue;
    }

    const best = bestOf(allOptions(c, roster, pools));
    if (best === null) {
      row("UNALLOCATED", "NO_SEAT_AVAILABLE");
      continue;
    }
    best.pool.availableSeats -= 1;
    row("ALLOTTED", "SEAT_ALLOTTED", best.pool);
  }

  return {
    decisions,
    seatsLeft: Object.fromEntries(pools.map((p) => [p.id, p.availableSeats])),
  };
}
