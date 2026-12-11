// Public API of the E3 allocation engine. Other code (E1's adapter, scripts,
// benchmarks) imports from HERE, never from internal files, so internals can
// change without breaking callers.

export { allocateRound, Outcomes } from "./core/allocate-round.js";
export {
  validateContext,
  SUPPORTED_STRATEGIES,
  SUPPORTED_INVENTORY_MODES,
  REQUIREMENT_KINDS,
} from "./validation/validate-context.js";
export { E3Error, ErrorCodes } from "./errors.js";

/** Bump when the input or output contract changes, so E1 can detect a mismatch. */
export const ENGINE_VERSION = "0.1.0";
