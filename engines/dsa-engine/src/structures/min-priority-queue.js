import { ErrorCodes, fail } from "../errors.js";

/**
 * Binary min-heap driven by a comparator: compare(a, b) < 0 means "a comes out first".
 * Stored in one flat array: children of index i live at 2i+1 and 2i+2, parent at (i-1)>>1.
 *
 *   push O(log n)   pop O(log n)   peek O(1)   from(array) O(n)
 *
 * Items the comparator calls equal come out in an unspecified (but repeatable) order.
 */
export class MinPriorityQueue {
  #items = [];
  #compare;

  constructor(compare) {
    if (typeof compare !== "function")
      fail(
        ErrorCodes.INVALID_OPTION,
        "MinPriorityQueue needs a compare function",
      );
    this.#compare = compare;
  }

  /** Build a heap from an array in O(n) (bottom-up heapify). The array is copied. */
  static from(items, compare) {
    const q = new MinPriorityQueue(compare);
    q.#items = items.slice();
    for (let i = (q.#items.length >> 1) - 1; i >= 0; i--) q.#down(i);
    return q;
  }

  get size() {
    return this.#items.length;
  }

  isEmpty() {
    return this.#items.length === 0;
  }

  /** The smallest item without removing it (undefined if empty). */
  peek() {
    return this.#items[0];
  }

  push(item) {
    this.#items.push(item);
    this.#up(this.#items.length - 1);
  }

  /** Remove and return the smallest item (undefined if empty). */
  pop() {
    const a = this.#items;
    if (a.length === 0) return undefined;
    const top = a[0];
    const last = a.pop();
    if (a.length > 0) {
      a[0] = last;
      this.#down(0);
    }
    return top;
  }

  // "Hole" technique: lift the moving item out, slide parents/children into the gap,
  // write the item once at the end. Fewer writes than swapping at every level.
  #up(i) {
    const a = this.#items;
    const cmp = this.#compare;
    const item = a[i];
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (cmp(item, a[parent]) >= 0) break;
      a[i] = a[parent];
      i = parent;
    }
    a[i] = item;
  }

  #down(i) {
    const a = this.#items;
    const cmp = this.#compare;
    const n = a.length;
    const item = a[i];
    for (;;) {
      let child = 2 * i + 1;
      if (child >= n) break;
      if (child + 1 < n && cmp(a[child + 1], a[child]) < 0) child++;
      if (cmp(a[child], item) >= 0) break;
      a[i] = a[child];
      i = child;
    }
    a[i] = item;
  }
}
