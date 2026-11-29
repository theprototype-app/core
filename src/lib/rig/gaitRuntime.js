// 108 K2 — GAIT SPIKE, the scene half. Once a frame, BEFORE the constraints run (constraintRuntime
// calls tickGait at the top of its pass, so this rides the constraint chunk: no new lazy chunk):
//   1. every object with `userData.gait` (gaitCore's record) gets its legs' HOME points from its
//      own world matrix;
//   2. a foot that must step asks the ground probe where its landing point is, lifts and travels
//      there over `stepTime` on a sine arc; a planted foot stays where it was planted, riding the
//      thing it stands on (a moving platform carries it);
//   3. each foot's point goes to its IK entry as a per-tab `point` override (constraintRuntime),
//      so the EXISTING ik2 / ikchain solves the leg; there is no second IK;
//   4. the hull (a child) is lifted and tilted on the feet, laid over its authored pose with the
//      constraint runtime's base rule (a pose someone else wrote becomes the new base), and parked
//      for every serializer, so a save never carries a gait pose.
// Nothing here sends: the feet are this tab's own (see the STATUS for what a second tab sees).
//
// THE PROBE. The walker has no ray (charController resolves the capsule with rapier's character
// controller, else the dungeon raster, else the ground plane), so the probe takes the same tiers
// a ray can: the scene's meshes (BVH-accelerated through bvhPicking's global raycast patch, the
// gait bodies themselves excluded), else the ground plane's height. A rapier castRay tier while a
// simulation runs is a real-row item (it needs physics.js's collider -> object map).

import { get } from 'svelte/store';
import * as THREE from 'three';
import { scenePhysicsGround } from '../scenePhysics';
import { sessionNow } from '../sessionClock';
import { registerParkHook } from '../parkHooks';
import { normalizeGait, groupsFor, chooseSteps, landingPoint, bodyFit, liftCurve, easeStep } from './gaitCore.js';

const RESCAN_MS = 1000;
const EPS = 1e-7;

/**
 * @typedef {{p: THREE.Vector3, q: THREE.Quaternion}} HullPose
 * @typedef {{
 *   foot: THREE.Object3D | null, ownerUuid: string, cid: string, home: THREE.Vector3,
 *   planted: THREE.Vector3, on: THREE.Object3D | null, onLocal: THREE.Vector3,
 *   swing: null | {from: THREE.Vector3, to: THREE.Vector3, t: number},
 *   homeW: THREE.Vector3, homePrev: THREE.Vector3, vel: THREE.Vector3, ready: boolean
 * }} LegState
 * @typedef {{root: THREE.Object3D, raw: any, gait: import('./gaitCore.js').Gait, hull: THREE.Object3D,
 *   legs: LegState[], groups: number[], fit: {lift: number, pitch: number, roll: number},
 *   base: HullPose | null, written: HullPose | null, steps: number, still: number}} Body
 */

/** @type {Map<string, Body>} */
let bodies = new Map();
let lastScan = -Infinity;
let lastNow = -1;
let dirty = true;
/** meshes the probe may hit (rebuilt with the scan) @type {THREE.Object3D[]} */
let ground = [];
const ray = new THREE.Raycaster();
const DOWN = new THREE.Vector3(0, -1, 0);
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _m = new THREE.Matrix4();
const _inv = new THREE.Matrix4();

/** stats for the spike's cost rows */
export const gaitStats = { bodies: 0, legs: 0, rays: 0, ms: 0, frames: 0, passMs: 0 };

export function markGaitDirty() {
	dirty = true;
}

/** @param {THREE.Object3D} object @param {string} name */
function named(object, name) {
	if (!name) return object;
	/** @type {THREE.Object3D | null} */
	let found = null;
	object.traverse((n) => {
		if (!found && n !== object && n.name === name) found = n;
	});
	return found;
}

/** the IK entry whose `bone` is `foot`, on the hull or anywhere inside the body @param {THREE.Object3D} root @param {string} foot */
function ikEntryFor(root, foot) {
	/** @type {{ownerUuid: string, cid: string} | null} */
	let hit = /** @type {any} */ (null);
	root.traverse((n) => {
		if (hit) return;
		const list = n.userData?.constraints;
		if (!Array.isArray(list)) return;
		const c = list.find((c) => c && (c.kind === 'ikchain' || c.kind === 'ik2') && c.bone === foot);
		if (c) hit = { ownerUuid: n.uuid, cid: c.id };
	});
	return /** @type {{ownerUuid: string, cid: string} | null} */ (hit);
}

/** @param {any} group @param {number} now */
function rescan(group, now) {
	/** @type {Map<string, Body>} */
	const next = new Map();
	/** @type {THREE.Object3D[]} */
	const roots = [];
	group?.traverse?.((/** @type {THREE.Object3D} */ o) => {
		if (o.userData?.gait) roots.push(o);
	});
	for (const root of roots) {
		const raw = root.userData.gait;
		const prev = bodies.get(root.uuid);
		if (prev && prev.raw === raw && prev.root === root) {
			next.set(root.uuid, prev);
			continue;
		}
		const gait = normalizeGait(raw);
		if (!gait) continue;
		const hull = named(root, gait.hull) ?? root;
		/** @type {LegState[]} */
		const legs = [];
		for (const l of gait.legs) {
			const ik = ikEntryFor(root, l.foot);
			legs.push({
				foot: named(root, l.foot),
				ownerUuid: ik?.ownerUuid ?? '',
				cid: ik?.cid ?? '',
				home: new THREE.Vector3(...l.home),
				planted: new THREE.Vector3(),
				on: null,
				onLocal: new THREE.Vector3(),
				swing: null,
				homeW: new THREE.Vector3(),
				homePrev: new THREE.Vector3(),
				vel: new THREE.Vector3(),
				ready: false
			});
		}
		if (prev && prev.hull === hull) letGoHull(prev);
		next.set(root.uuid, { root, raw, gait, hull, legs, groups: groupsFor(gait.legs), fit: { lift: 0, pitch: 0, roll: 0 }, base: null, written: null, steps: 0, still: 0 });
	}
	for (const [uuid, b] of bodies) if (!next.has(uuid)) letGoHull(b);
	bodies = next;
	// the probe's world: every visible mesh that is not part of a gait body
	const skip = new Set(roots);
	ground = [];
	group?.traverse?.((/** @type {any} */ o) => {
		if (!o.isMesh || !o.visible) return;
		for (let p = o; p && p !== group; p = p.parent) if (skip.has(p)) return;
		ground.push(o);
	});
	lastScan = now;
	dirty = false;
}

/**
 * Ground under a world point: the highest surface below `from` (within `depth`), with the object
 * hit (a planted foot rides it). @param {THREE.Vector3} from @param {number} depth
 * @returns {{y: number, on: THREE.Object3D | null}}
 */
function probe(from, depth) {
	gaitStats.rays++;
	ray.set(from, DOWN);
	ray.far = depth;
	ray.firstHitOnly = true;
	const hits = ray.intersectObjects(ground, false);
	if (hits.length) return { y: hits[0].point.y, on: hits[0].object };
	const gp = get(scenePhysicsGround);
	return { y: gp?.enabled ? Number(gp.height ?? 0) || 0 : 0, on: null };
}

/** plant a leg at a world point on `on` @param {LegState} leg @param {THREE.Vector3} p @param {THREE.Object3D | null} on */
function plant(leg, p, on) {
	leg.planted.copy(p);
	leg.on = on;
	if (on) {
		on.updateWorldMatrix(true, false);
		leg.onLocal.copy(p).applyMatrix4(_m.copy(on.matrixWorld).invert());
	}
}

/** @param {Body} b */
function letGoHull(b) {
	if (!b.base || !b.written) return;
	rebaseHull(b);
	b.base = null;
	b.written = null;
}

/** the constraint runtime's base rule, for the hull's two channels @param {Body} b */
function rebaseHull(b) {
	const h = b.hull;
	if (!b.base) {
		b.base = { p: h.position.clone(), q: h.quaternion.clone() };
		return;
	}
	const w = b.written;
	if (!w) return;
	for (const k of /** @type {const} */ (['x', 'y', 'z'])) {
		if (Math.abs(h.position[k] - w.p[k]) < EPS) h.position[k] = b.base.p[k];
		else b.base.p[k] = h.position[k];
	}
	const q = h.quaternion;
	if (Math.abs(q.x - w.q.x) < EPS && Math.abs(q.y - w.q.y) < EPS && Math.abs(q.z - w.q.z) < EPS && Math.abs(q.w - w.q.w) < EPS) q.copy(b.base.q);
	else b.base.q.copy(q);
}

/**
 * The frame's pass. `setPoint(ownerUuid, cid, point)` is constraintRuntime's override writer.
 * @param {any} group @param {number} now @param {(uuid: string, id: string, patch: any) => void} setPoint
 * @param {{physicsRunning?: boolean}} [opts]
 */
export function tickGait(group, now, setPoint, opts = {}) {
	if (dirty || now - lastScan > RESCAN_MS) rescan(group, now);
	if (!bodies.size) {
		lastNow = now;
		return 0;
	}
	const t0 = performance.now();
	const dt = lastNow < 0 ? 1 / 60 : Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
	lastNow = now;
	const clockPhase = ((sessionNow() / 1000) % 1e6);
	let legsRun = 0;
	for (const b of bodies.values()) {
		const { root, gait, legs, hull } = b;
		if (!root.parent) continue;
		root.updateWorldMatrix(true, false);
		const rootInv = _inv.copy(root.matrixWorld).invert();
		const reach = Math.max(0.3, gait.stride * 3);
		// 1. homes, their velocities, and how far each planted foot is from its home
		for (const leg of legs) {
			leg.homeW.copy(leg.home).applyMatrix4(root.matrixWorld);
			if (!leg.ready) {
				const g = probe(_v.copy(leg.homeW).setY(leg.homeW.y + b.fit.lift + reach), reach * 3);
				plant(leg, _v.copy(leg.homeW).setY(g.y), g.on);
				leg.homePrev.copy(leg.homeW);
				leg.ready = true;
			}
			if (dt > 0) leg.vel.lerp(_v.subVectors(leg.homeW, leg.homePrev).divideScalar(dt), Math.min(1, dt * 12));
			leg.homePrev.copy(leg.homeW);
			// a planted foot rides what it stands on
			if (!leg.swing && leg.on && leg.on.parent) {
				leg.on.updateWorldMatrix(true, false);
				leg.planted.copy(leg.onLocal).applyMatrix4(leg.on.matrixWorld);
			}
		}
		// 2. who lifts this frame
		const state = legs.map((l) => ({ err: Math.hypot(l.homeW.x - l.planted.x, l.homeW.z - l.planted.z), swinging: !!l.swing }));
		const period = gait.stepTime * 2.2;
		// standing still for a moment: the feet settle back under the body (a quarter stride is enough to step)
		const moving = legs.some((l) => l.vel.lengthSq() > 0.0004);
		b.still = moving ? 0 : b.still + dt;
		const lift = chooseSteps(state, b.groups, gait, gait.mode === 'clock' ? { phase: (clockPhase / period) % 1 } : null, b.still > 0.25);
		for (const i of lift) {
			const leg = legs[i];
			leg.swing = { from: leg.planted.clone(), to: leg.planted.clone(), t: 0 };
			b.steps++;
		}
		// 3. swinging feet travel (their landing re-aimed every frame: the body keeps moving)
		for (const leg of legs) {
			const s = leg.swing;
			if (!s) continue;
			s.t = Math.min(1, s.t + dt / gait.stepTime);
			const land = landingPoint([leg.homeW.x, leg.homeW.y, leg.homeW.z], [leg.vel.x, leg.vel.y, leg.vel.z], gait);
			// from the body's own height down (the body rides the ground: a ramp may be far above the path)
			const g = probe(_v.set(land[0], leg.homeW.y + b.fit.lift + reach, land[2]), reach * 3);
			s.to.set(land[0], g.y, land[2]);
			const e = easeStep(s.t);
			leg.planted.lerpVectors(s.from, s.to, e);
			if (s.t >= 1) {
				leg.swing = null;
				plant(leg, s.to, g.on);
			}
		}
		// 4. the hull on its feet (body frame), then the feet to the IK
		const feet = legs.map((l) => {
			const p = (l.swing ? l.swing.to : l.planted).clone().applyMatrix4(rootInv);
			return [p.x, p.y, p.z];
		});
		const fit = bodyFit(feet, gait.legs, gait.follow);
		const k = Math.min(1, dt * 10);
		b.fit.lift += (fit.lift - b.fit.lift) * k;
		b.fit.pitch += (fit.pitch - b.fit.pitch) * k;
		b.fit.roll += (fit.roll - b.fit.roll) * k;
		if (hull !== root) {
			rebaseHull(b);
			const base = /** @type {HullPose} */ (b.base);
			hull.position.copy(base.p);
			hull.position.y += b.fit.lift;
			hull.quaternion.copy(_q.setFromEuler(_e.set(b.fit.pitch, 0, b.fit.roll))).multiply(base.q);
			hull.updateMatrix();
			b.written = { p: hull.position.clone(), q: hull.quaternion.clone() };
		}
		for (const leg of legs) {
			if (!leg.cid) continue;
			const p = leg.planted.clone();
			if (leg.swing) p.y += gait.stepHeight * liftCurve(leg.swing.t);
			setPoint(leg.ownerUuid, leg.cid, { point: p, at: now });
			legsRun++;
		}
	}
	gaitStats.bodies = bodies.size;
	gaitStats.legs = legsRun;
	gaitStats.ms += performance.now() - t0;
	gaitStats.frames++;
	return legsRun;
}

/** debug: every body's feet (world) and step count, for the spike's suites */
export function gaitDebug() {
	return [...bodies.values()].map((b) => ({
		uuid: b.root.uuid,
		name: b.root.name,
		steps: b.steps,
		mode: b.gait.mode,
		fit: { ...b.fit },
		feet: b.legs.map((l) => ({ foot: l.foot?.name ?? '', ik: !!l.cid, planted: l.planted.toArray(), swinging: !!l.swing, home: l.homeW.toArray() }))
	}));
}

export function resetGaitStats() {
	gaitStats.rays = 0;
	gaitStats.ms = 0;
	gaitStats.passMs = 0;
	gaitStats.frames = 0;
}

/** every serializer: the hulls back on their authored pose @returns {(() => void) | null} */
function park() {
	/** @type {[Body, HullPose][]} */
	const lifted = [];
	for (const b of bodies.values()) {
		if (!b.base || !b.written || b.hull === b.root) continue;
		const now = { p: b.hull.position.clone(), q: b.hull.quaternion.clone() };
		rebaseHull(b);
		b.hull.updateMatrix();
		lifted.push([b, now]);
	}
	if (!lifted.length) return null;
	return () => {
		for (const [b, p] of lifted) {
			b.hull.position.copy(p.p);
			b.hull.quaternion.copy(p.q);
			b.hull.updateMatrix();
			b.written = { p: p.p.clone(), q: p.q.clone() };
		}
	};
}
let unregister = registerParkHook(park);

/** tests */
export function resetGaitForTest() {
	for (const b of bodies.values()) letGoHull(b);
	bodies = new Map();
	dirty = true;
	lastNow = -1;
	unregister();
	unregister = registerParkHook(park);
}
