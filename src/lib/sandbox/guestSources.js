// boot-diet-191 — the guest-side SOURCES the scripts guest evaluates (the maths, the bones), off the boot path.
// engine.js loads this module together with the engine and sets the runtime only after it, so whenever
// sandboxNow() hands a runtime back, these strings are there too (scripts.js scriptGuest). Unchanged text.
export { GUEST_MATH } from './guestMath.js';
export { GUEST_RIG } from './guestRig.js';
export { BRIDGE_PRELUDE, OPEN_PRELUDE, LOCKDOWN_PRELUDE } from './guestBridge.js';
export { guestMemory, watched, hostError, sweep, nextTask, tick, inTurn, blame, clockedEngine, instantiateWith } from './guestEngine.js';
