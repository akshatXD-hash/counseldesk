import { ErrorCodes, fail } from "../errors.js";

const isText = (v) => typeof v === "string" && v.trim() !== "";
const isCount = (v) => Number.isInteger(v) && v >= 0;

/**
 * In-memory seat inventory for one allocation run.
 *
 *   #byId   : poolId  -> state
 *   #byDest : collegeId -> branchId -> seatCode -> state   (nested Maps)
 *
 * Nested Maps (not joined strings) mean ("a","bc") and ("ab","c") can never
 * collide. Every lookup is O(1). It works on COPIES of the input pools, so the
 * caller's objects are never mutated.
 *
 * `state` objects are handed out by get/forDestination/find so the hot loop can
 * read `availableSeats` without extra lookups. Treat them as READ-ONLY: change
 * inventory only through consume() / release().
 */
export class SeatPoolIndex {
  #byId = new Map();
  #byDest = new Map();

  constructor(pools) {
    if (!Array.isArray(pools))
      fail(ErrorCodes.INVALID_POOL, "seatPools must be an array");
    for (const p of pools) this.#add(p);
  }

  #add(p) {
    if (p === null || typeof p !== "object")
      fail(ErrorCodes.INVALID_POOL, "pool must be an object");
    const { id, collegeId, branchId, seatCode, totalSeats, availableSeats } = p;
    for (const [name, value] of [
      ["id", id],
      ["collegeId", collegeId],
      ["branchId", branchId],
      ["seatCode", seatCode],
    ]) {
      if (!isText(value))
        fail(
          ErrorCodes.INVALID_POOL,
          `pool.${name} must be a non-empty string`,
          { poolId: id },
        );
    }
    if (
      !isCount(totalSeats) ||
      !isCount(availableSeats) ||
      availableSeats > totalSeats
    ) {
      fail(
        ErrorCodes.INVALID_POOL,
        "totalSeats/availableSeats must be integers with 0 <= available <= total",
        { poolId: id },
      );
    }
    if (this.#byId.has(id))
      fail(ErrorCodes.DUPLICATE_POOL, `duplicate pool id ${id}`, {
        poolId: id,
      });

    let branches = this.#byDest.get(collegeId);
    if (!branches) this.#byDest.set(collegeId, (branches = new Map()));
    let codes = branches.get(branchId);
    if (!codes) branches.set(branchId, (codes = new Map()));
    if (codes.has(seatCode)) {
      fail(
        ErrorCodes.DUPLICATE_POOL,
        `duplicate pool for ${collegeId}/${branchId}/${seatCode}`,
        { poolId: id },
      );
    }

    const state = {
      id,
      collegeId,
      branchId,
      seatCode,
      totalSeats,
      availableSeats,
    };
    this.#byId.set(id, state);
    codes.set(seatCode, state);
  }

  get size() {
    return this.#byId.size;
  }

  /** The pool state for an id, or undefined. */
  get(id) {
    return this.#byId.get(id);
  }

  /** Map<seatCode, state> for one (college, branch), or undefined. Hot-path lookup. */
  forDestination(collegeId, branchId) {
    return this.#byDest.get(collegeId)?.get(branchId);
  }

  /** One pool by (college, branch, seatCode), or undefined. */
  find(collegeId, branchId, seatCode) {
    return this.#byDest.get(collegeId)?.get(branchId)?.get(seatCode);
  }

  /** Take one seat. Throws if the pool is unknown or already empty. */
  consume(id) {
    const s = this.#byId.get(id);
    if (!s) fail(ErrorCodes.UNKNOWN_POOL, `unknown pool ${id}`, { poolId: id });
    if (s.availableSeats <= 0)
      fail(ErrorCodes.POOL_UNDERFLOW, `pool ${id} has no seats left`, {
        poolId: id,
      });
    s.availableSeats--;
  }

  /** Give one seat back. Throws if the pool is unknown or already full. */
  release(id) {
    const s = this.#byId.get(id);
    if (!s) fail(ErrorCodes.UNKNOWN_POOL, `unknown pool ${id}`, { poolId: id });
    if (s.availableSeats >= s.totalSeats)
      fail(ErrorCodes.POOL_OVERFLOW, `pool ${id} is already full`, {
        poolId: id,
      });
    s.availableSeats++;
  }

  /** Plain copies of every pool, in the order they were supplied. */
  snapshot() {
    return Array.from(this.#byId.values(), (s) => ({ ...s }));
  }
}
