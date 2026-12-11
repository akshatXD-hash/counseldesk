import { ErrorCodes, fail } from "../errors.js";
import { MinPriorityQueue } from "../structures/min-priority-queue.js";
import { compareDob, isValidIsoDate } from "./dates.js";

/**
 * The one merit order used everywhere:
 *   1. smaller rank first (rank 1 is best), ALWAYS decisive when ranks differ
 *   2. same rank -> older candidate (earlier dateOfBirth) first
 * Expects validated candidates (integer rank; dateOfBirth is ISO text or absent).
 * Returns 0 when it cannot separate two candidates; see assertUnambiguousOrder.
 */
export function compareCandidates(a, b) {
  if (a.rank !== b.rank) return a.rank - b.rank;
  const x = a.dateOfBirth;
  const y = b.dateOfBirth;
  return typeof x === "string" && typeof y === "string" ? compareDob(x, y) : 0;
}

/**
 * Walk an already-sorted list once (O(n)). Two neighbours with the same rank are
 * only acceptable if BOTH have valid, DIFFERENT birth dates. Anything else is a
 * tie we refuse to guess (KEA itself falls back to a draw of lots there).
 */
export function assertUnambiguousOrder(sorted) {
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const cur = sorted[i];
    if (prev.rank !== cur.rank) continue;
    const separable =
      isValidIsoDate(prev.dateOfBirth) &&
      isValidIsoDate(cur.dateOfBirth) &&
      compareDob(prev.dateOfBirth, cur.dateOfBirth) !== 0;
    if (!separable) {
      fail(
        ErrorCodes.AMBIGUOUS_RANK_TIE,
        `candidates ${prev.id} and ${cur.id} share rank ${cur.rank} and age cannot separate them`,
        {
          rank: cur.rank,
          candidateIds: [prev.id, cur.id],
        },
      );
    }
  }
}

/** Heapify in O(n), then pop everything in order: O(n log n) overall. */
function orderWithHeap(candidates) {
  const queue = MinPriorityQueue.from(candidates, compareCandidates);
  const out = [];
  while (!queue.isEmpty()) out.push(queue.pop());
  return out;
}

/**
 * A NEW array in merit order. The input array and its objects are never touched.
 * method: 'sort' (default) or 'heap'. Both give the identical order; 'heap' exists
 * so the benchmark can compare them.
 */
export function orderCandidates(candidates, method = "sort") {
  let ordered;
  if (method === "sort") ordered = candidates.toSorted(compareCandidates);
  else if (method === "heap") ordered = orderWithHeap(candidates);
  else
    fail(
      ErrorCodes.INVALID_OPTION,
      `unknown ordering method "${method}" (use "sort" or "heap")`,
      { method },
    );
  assertUnambiguousOrder(ordered);
  return ordered;
}
