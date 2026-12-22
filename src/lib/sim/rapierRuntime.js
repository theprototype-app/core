// THE PHYSICS ENGINE AS THE APP LOADS IT: rapier plus what the app needs around it since 0.20. physics.js warmup() imports
// this module and nothing else does, so all of it is one lazy chunk and none of it is in the boot; the app reaches the
// functions on the RAPIER object it already passes around.
// The SIMD build: 0.20+ solves four contacts at a time, and the plain build emulates that (twice as slow in a pile).
import { World } from '@dimforge/rapier3d-simd-compat';
export * from '@dimforge/rapier3d-simd-compat';

// how far ahead a contact is looked for, in m: rapier 0.19's value. 0.20+ looks 2 cm ahead, and a ball that rolled into
// a wall then crept back up to a metre instead of stopping there, contacts fired early, and near misses fired too.
const CONTACT_REACH = 0.002;

/** The simulation's world. @param {number} gravity along y */
export function simWorld(gravity) {
	const world = new World({ x: 0, y: gravity, z: 0 });
	world.integrationParameters.normalizedPredictionDistance = CONTACT_REACH;
	return world;
}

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

/**
 * fix-batch-1 #14: the world-space normal of a contact that just started (its sign is
 * irrelevant to the caller), or null when rapier holds no manifold for the pair — the
 * caller then falls back to the vertical, the old landing assumption.
 * @param {any} world @param {number} h1 @param {number} h2 @returns {{x: number, y: number, z: number} | null}
 */
export function contactNormal(world, h1, h2) {
	const c1 = world?.getCollider(h1);
	const c2 = world?.getCollider(h2);
	if (!c1 || !c2) return null;
	/** @type {{x: number, y: number, z: number} | null} */
	let n = null;
	world.contactPair(c1, c2, (/** @type {any} */ manifold) => {
		if (n || !manifold.numContacts()) return;
		const v = manifold.normal();
		n = { x: v.x, y: v.y, z: v.z };
	});
	return n;
}

/**
 * 102 M3: where a contact that just started touches, in world space, and the normal of the
 * OTHER collider's surface there (pointing out of it, toward `mover`). Null when rapier holds
 * no manifold for the pair. Initiator-local (only the stepping peer has contacts).
 * @param {any} world @param {number} mover @param {number} other @returns {{point: number[], normal: number[]} | null}
 */
export function contactPlace(world, mover, other) {
	const c1 = world?.getCollider(mover);
	const c2 = world?.getCollider(other);
	if (!c1 || !c2) return null;
	/** @type {{point: number[], normal: number[]} | null} */
	let out = null;
	try {
		world.contactPair(c1, c2, (/** @type {any} */ manifold, /** @type {boolean} */ flipped) => {
			if (out || !manifold.numContacts()) return;
			const n = manifold.normal();
			// the manifold's normal points from its first collider to its second: first = the mover
			// unless flipped, and the surface we want faces the mover
			const s = flipped ? 1 : -1;
			// null when a body of the pair is gone (rapier 0.20+): the geometric contact below still knows
			const v = manifold.numSolverContacts() > 0 ? manifold.solverContactPoint(0) : null;
			let p = v ? [v.x, v.y, v.z] : null;
			if (!p) {
				const first = flipped ? c2 : c1;
				const l = manifold.localContactPoint1(0);
				if (l) {
					const t = first.translation();
					const q = first.rotation();
					// rotate the local point by the collider's quaternion, then translate
					const ix = q.w * l.x + q.y * l.z - q.z * l.y;
					const iy = q.w * l.y + q.z * l.x - q.x * l.z;
					const iz = q.w * l.z + q.x * l.y - q.y * l.x;
					const iw = -q.x * l.x - q.y * l.y - q.z * l.z;
					p = [
						ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y + t.x,
						iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z + t.y,
						iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x + t.z
					];
				}
			}
			if (p && p.every(Number.isFinite)) out = { point: p, normal: [n.x * s, n.y * s, n.z * s] };
		});
	} catch {
		return null;
	}
	return out;
}
