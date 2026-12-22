// THE PHYSICS ENGINE AS THE APP LOADS IT: rapier plus what the app needs around it since 0.20. physics.js warmup() imports
// this module and nothing else does, so all of it is one lazy chunk and none of it is in the boot; the app reaches the
// functions on the RAPIER object it already passes around.
// The SIMD build: 0.20+ solves four contacts at a time, and the plain build emulates that (twice as slow in a pile).
export * from '@dimforge/rapier3d-simd-compat';

// rapier 0.20+ keeps a contact's old points while a pair moved less than 5 cm against each other, and a body on a
// turning platform then slid outward (1 m to 1.9 m from the middle in 10 s). There is no switch for it in the JS API,
// but a pair with an active hook is never kept. This is MODIFY_SOLVER_CONTACTS, whose hook the JS build leaves empty;
// FILTER_INTERSECTION_PAIRS would silence the triggers (no hook object = every pair refused).
// Set only while a body turns (freshContacts): a resting pile keeps the cheap path.
export const FRESH_CONTACTS = 4;
const TURNING = 0.02; // rad/s

/** @param {{fresh?: boolean, colliders: any[]}} entry @param {{x: number, y: number, z: number}} spin its angular velocity */
export function freshContacts(entry, spin) {
	const on = Math.hypot(spin.x, spin.y, spin.z) > TURNING;
	if (on === !!entry.fresh) return;
	entry.fresh = on;
	entry.colliders.forEach((/** @type {any} */ c) => c.setActiveHooks(on ? FRESH_CONTACTS : 0));
}

<<<<<<< HEAD
=======
// further than anything the app throws goes in one step (20 m/s = 0.33 m; Set Velocity's 60 m/s = 1 m)
const CCD_REACH = 2;
/**
 * Continuous collision on or off. rapier 0.20+ never sweeps two CCD bodies against each other, so with the scene's
 * switch on (every body has it), or for two thrown things, a fast body went through a thin one again. The contact
 * looked for ahead (soft CCD) covers that pair.
 * @param {any} body @param {boolean} on
 */
export function setCcd(body, on) {
	body.enableCcd(on);
	body.setSoftCcdPrediction(on ? CCD_REACH : 0);
}

>>>>>>> origin/lane/fx-rapier
/** a grounded step that got less than this share of the way it was asked is tried again on the level (sweepStep) */
const STALL_SHARE = 0.8;

/**
 * One step of the walker's sweep: rapier's controller, asked again on the level when it stalls. Since rapier 0.20 a
 * step over flat ground sometimes stops where it touches the ground under it (up to 1 step in 4 on the app's 1000 m
 * slab, so the walk was a third slower). The level step has no ground to stop at; it is taken only when it gets
 * further, so a real wall still holds. Exported for the unit tests.
 * @param {any} controller @param {any} capsule @param {{x: number, y: number, z: number}} want
 * @param {number} [flags] @param {number} [groups] @param {(collider: any) => boolean} [solid]
 * @returns {{moved: {x: number, y: number, z: number}, grounded: boolean}}
 */
export function sweepStep(controller, capsule, want, flags, groups, solid) {
	const take = (/** @type {{x: number, y: number, z: number}} */ d) => {
		controller.computeColliderMovement(capsule, d, flags, groups, solid);
		const m = controller.computedMovement();
		return { moved: { x: m.x, y: m.y, z: m.z }, grounded: !!controller.computedGrounded() };
	};
	const first = take(want);
	const asked = Math.hypot(want.x, want.z);
	const went = Math.hypot(first.moved.x, first.moved.z);
	if (!(want.y < 0) || !first.grounded || went >= asked * STALL_SHARE) return first;
	const level = take({ x: want.x, y: 0, z: want.z });
	if (Math.hypot(level.moved.x, level.moved.z) > went + 1e-4) return { moved: level.moved, grounded: true };
	return take(want); // the controller's own answers (collisions, grounded) are the first move's again
}
