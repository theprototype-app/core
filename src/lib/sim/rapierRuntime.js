// THE PHYSICS ENGINE AS THE APP LOADS IT: rapier plus what the app needs around it since 0.20. physics.js warmup() imports
// this module and nothing else does, so all of it is one lazy chunk and none of it is in the boot; the app reaches the
// functions on the RAPIER object it already passes around.
// The SIMD build: 0.20+ solves four contacts at a time, and the plain build emulates that (twice as slow in a pile).
import { QueryFilterFlags, World } from '@dimforge/rapier3d-simd-compat';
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

// rapier 0.20+ lets nothing turn more than an eighth of a circle in a step (47 rad/s at 60 Hz) and the JS API has no switch
// for it: a golf ball (6 cm) that rolls at 6 m/s spins at 100 rad/s and was braked to 2.7 m/s. The limit is per STEP, so a
// step with something that fast in it goes in up to four parts (188 rad/s).
const TURN_PER_STEP = 0.7;
const MOST_PARTS = 4;
// rapier 0.20+ never sweeps two CCD bodies against each other, so two thrown things went through one another. The contact
// looked for ahead (soft CCD) covers that pair. It is on only while such a body is in the way: a ball that looks ahead all
// the time is braked by every ramp and wall it comes near. Further than anything goes in a step (60 m/s = 1 m).
const CCD_REACH = 2;
const FAST = 3; // m/s: 5 cm in a step

const length = (/** @type {{x: number, y: number, z: number}} */ v) => Math.hypot(v.x, v.y, v.z);
const mix = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ t) => a + (b - a) * t;

/** is another CCD body in the way of this one within four steps: two for one that comes the other way, and rapier widens its search a step after it is told to */
function meetsCcd(/** @type {any} */ world, /** @type {any} */ body, /** @type {any} */ velocity, /** @type {number} */ dt) {
	for (let i = 0; i < body.numColliders(); i++) {
		const c = body.collider(i);
		if (c.isSensor()) continue;
		const other = (/** @type {any} */ o) => !!o.parent()?.isCcdEnabled();
		const flags = QueryFilterFlags.ONLY_DYNAMIC | QueryFilterFlags.EXCLUDE_SENSORS;
		if (world.castShape(c.translation(), c.rotation(), velocity, c.shape, 0, 4 * dt, true, flags, c.collisionGroups(), undefined, body, other)) return true;
	}
	return false;
}

// rapier 0.20+: a contact that a moved (kinematic) body starts with a SLEEPING one comes a step late and pushes little or not
// at all. A thick pusher makes up for it; a putter 4.5 cm thick went through a resting ball or pushed it backward. So what
// lies in its way is woken before it gets there, and what is slow enough to fall asleep in that very step is kept awake.
const NEAR = 0.02;
const DOZES = 0.4; // m/s: rapier lets a body slower than this fall asleep
const RIDES = 0.05; // m/s against the mover
const turn = (/** @type {any} */ q, /** @type {any} */ v) => {
	const x = 2 * (q.y * v.z - q.z * v.y), y = 2 * (q.z * v.x - q.x * v.z), z = 2 * (q.x * v.y - q.y * v.x);
	return { x: v.x + q.w * x + q.y * z - q.z * y, y: v.y + q.w * y + q.z * x - q.x * z, z: v.z + q.w * z + q.x * y - q.y * x };
};
const times = (/** @type {any} */ a, /** @type {any} */ b) => ({
	x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
	y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
	z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
	w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z
});

/** keep awake what this kinematic body reaches in the coming step */
function wakeAhead(/** @type {any} */ world, /** @type {any} */ body) {
	const p = body.translation(), q = body.rotation(), p2 = body.nextTranslation(), q2 = body.nextRotation();
	if (p.x === p2.x && p.y === p2.y && p.z === p2.z && q.x === q2.x && q.y === q2.y && q.z === q2.z && q.w === q2.w) return;
	const dq = times(q2, { x: -q.x, y: -q.y, z: -q.z, w: q.w });
	const seen = new Set();
	const dt = world.timestep;
	let way = { x: 0, y: 0, z: 0 };
	const dozes = (/** @type {any} */ o) => {
		const b = o.parent();
		if (!b || seen.has(b.handle)) return false;
		const v = b.linvel();
		if (length(v) > DOZES && !b.isSleeping()) return false;
		return Math.hypot(way.x / dt - v.x, way.y / dt - v.y, way.z / dt - v.z) > RIDES; // not what rides along on it
	};
	const flags = QueryFilterFlags.ONLY_DYNAMIC | QueryFilterFlags.EXCLUDE_SENSORS;
	for (let i = 0; i < body.numColliders(); i++) {
		const c = body.collider(i);
		if (c.isSensor()) continue;
		const at = c.translation();
		const r = turn(dq, { x: at.x - p.x, y: at.y - p.y, z: at.z - p.z });
		way = { x: p2.x + r.x - at.x, y: p2.y + r.y - at.y, z: p2.z + r.z - at.z };
		const rot = times(dq, c.rotation());
		for (let hit; (hit = world.castShape(at, rot, way, c.shape, NEAR, 1, true, flags, c.collisionGroups(), undefined, body, dozes)); ) {
			const found = hit.collider.parent();
			seen.add(found.handle);
			found.wakeUp();
		}
	}
}

/**
 * One step of the simulation, `world.timestep` long, with what rapier 0.20+ takes away put back (above).
 * @param {any} world @param {{body: any, ahead?: boolean}[]} entries the moving bodies
 * @param {any} queue @param {(h1: number, h2: number, started: boolean) => void} onContact
 */
export function stepWorld(world, entries, queue, onContact) {
	const dt = world.timestep;
	let spin = 0;
	for (const entry of entries) {
		const body = entry.body;
		if (body.isKinematic()) wakeAhead(world, body);
		if (!body.isDynamic()) continue;
		spin = Math.max(spin, length(body.angvel()));
		if (!entry.ahead && !body.isCcdEnabled()) continue;
		const v = body.linvel();
		const ahead = body.isCcdEnabled() && length(v) > FAST && meetsCcd(world, body, v, dt);
		if (ahead !== !!entry.ahead) body.setSoftCcdPrediction((entry.ahead = ahead) ? CCD_REACH : 0);
	}
	const parts = Math.min(MOST_PARTS, Math.max(1, Math.ceil((spin * dt) / TURN_PER_STEP)));
	// a platform is told where to be at the END of the step: in parts it goes there in parts, at its own speed
	const moves = parts === 1 ? [] : entries.filter((e) => e.body.isKinematic()).map(({ body }) => ({ body, p: body.translation(), q: body.rotation(), p2: body.nextTranslation(), q2: body.nextRotation() }));
	world.timestep = dt / parts;
	for (let i = 1; i <= parts; i++) {
		const t = i / parts;
		for (const { body, p, q, p2, q2 } of moves) {
			const near = q.x * q2.x + q.y * q2.y + q.z * q2.z + q.w * q2.w < 0 ? -1 : 1;
			const r = { x: mix(q.x, q2.x * near, t), y: mix(q.y, q2.y * near, t), z: mix(q.z, q2.z * near, t), w: mix(q.w, q2.w * near, t) };
			const l = Math.hypot(r.x, r.y, r.z, r.w);
			body.setNextKinematicTranslation({ x: mix(p.x, p2.x, t), y: mix(p.y, p2.y, t), z: mix(p.z, p2.z, t) });
			body.setNextKinematicRotation({ x: r.x / l, y: r.y / l, z: r.z / l, w: r.w / l });
		}
		world.step(queue);
		queue?.drainCollisionEvents(onContact); // each part: the queue empties itself at the next step
	}
	world.timestep = dt;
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
 * irrelevant to the caller), or null when rapier holds no manifold for the pair: the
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
