// 65 WALK ON LEGS — the scene half (from the 108 K2 gait spike). Once a frame, BEFORE the constraints run
// (constraintRuntime calls tickGait at the top of its pass, so this rides the constraint chunk: no new lazy chunk):
//   1. every object with a `walk` constraint (gaitCore's fields) gets its legs' HOME points from its own world matrix;
//   2. a foot that must step asks the ground (walkGround.js) where its landing point is, lifts and travels there over
//      `stepTime` on a sine arc; a planted foot stays where it was planted, riding the thing it stands on (a moving
//      platform carries it);
//   3. each foot's point goes to its IK entry as a per-tab `point` override (constraintRuntime), so the EXISTING ik2 /
//      ikchain solves the leg (an ik2 with no pole of its own also gets an auto pole: knees up and out); there is no
//      second IK;
//   4. the hull lift and tilt is handed to the walk entry itself (`walkPoseFor`), which the constraint runtime applies
//      over the hull's BASE pose with its one base rule, so saves, undo and peers never see a gait pose.
// Nothing here sends: the feet are this tab's own. Only the body's motion travels (a path, a player, physics).
//
// THE GOVERNOR: the walkers nearest the camera walk; when the pass (gait + solve) runs over its budget (the larger of
// 3 ms and 30 % of the frame) the farthest ones drop to "legs at rest" (no foot points, hull on its base) until the pass
// is cheap again; well under budget, a quarter more walk each second.

import { get } from 'svelte/store';
import * as THREE from 'three';
import { globalCamera } from '../../stores/sceneStore';
import { sessionNow } from '../sessionClock';
import { normalizeConstraint, chainAbove } from './constraintCore.js';
import { groupsFor, chooseSteps, landingPoint, bodyFit, liftCurve, easeStep, reachLift } from './gaitCore.js';
import { probeGround, rebuildGround, beginGroundFrame, markGroundDirty, groundStats, resetGroundForTest } from './walkGround.js';
import { chooseLanding } from './walkLanding.js';

const RESCAN_MS = 1000;

/**
 * @typedef {import('./gaitCore.js').Gait} Gait
 * @typedef {{
 *   foot: THREE.Object3D | null, ownerUuid: string, cid: string, kind: string, hip: THREE.Object3D | null,
 *   reach: number, home: THREE.Vector3,
 *   planted: THREE.Vector3, on: THREE.Object3D | null, onLocal: THREE.Vector3,
 *   swing: null | {from: THREE.Vector3, to: THREE.Vector3, t: number, on: THREE.Object3D | null, locked: boolean},
 *   homeW: THREE.Vector3, homePrev: THREE.Vector3, vel: THREE.Vector3, ready: boolean
 * }} LegState
 * @typedef {{root: THREE.Object3D, raw: any, entry: any, cid: string, gait: Gait, legs: LegState[], groups: number[],
 *   fit: {lift: number, pitch: number, roll: number}, steps: number, still: number, active: boolean, missing: string[]}} Body
 */

/** @type {Map<string, Body>} root uuid -> body */
let bodies = new Map();
let lastScan = -Infinity;
let lastNow = -1;
let dirty = true;
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _p = new THREE.Vector3();
const _inv = new THREE.Matrix4();
const _m = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);
const _pole = new THREE.Vector3();
/** the one override patch the feet are handed in (setConstraintOverride copies what it keeps) @type {any} */
const patch = { point: null, pole: null, at: 0 };

/** "uuid|id" -> the hull pose this frame (constraintRuntime applies it when it runs the walk entry) */
/** @type {Map<string, {lift: number, pitch: number, roll: number}>} */
const poses = new Map();

/** stats for the cost rows and the governor */
export const gaitStats = { bodies: 0, active: 0, legs: 0, rays: 0, ms: 0, frames: 0, passMs: 0, passEma: 0, maxActive: Infinity, budgetMs: 5, dropped: 0 };

/** THE GOVERNOR's numbers. The pass budget is the larger of `minMs` and `share` of the measured frame (5 ms at 60 Hz,
 * 3 ms at 120 Hz): on the HONOR line 50 walkers on ik2 cost 4.9 ms and still held 60 fps, so a fixed 3 ms dropped half of
 * them for nothing. `overFrames` over it before walkers drop, `underFrames` well under before more walk; `floor` always walk. */
export const GOVERNOR = { minMs: 3, share: 0.3, overFrames: 20, underFrames: 60, floor: 2, cap: 64 };
/** the frame interval, smoothed (ms) */
let frameMs = 1000 / 60;
let overRun = 0;
let underRun = 0;

export function markGaitDirty() {
	dirty = true;
	markGroundDirty();
}

/** a named node inside the body: the first in traversal order (constraintRuntime's nodeIn rule, so a foot is the node
 * its IK entry's tip is) @param {THREE.Object3D} object @param {string} name @returns {THREE.Object3D | null} */
function named(object, name) {
	if (!name) return object;
	/** @type {THREE.Object3D | null} */
	let found = null;
	object.traverse((n) => {
		if (found || n === object) return;
		if (n.name === name) found = n;
	});
	return /** @type {THREE.Object3D | null} */ (found);
}

/** The IK entry whose tip is `foot`, on the body or on any node inside it. @param {THREE.Object3D} root @param {THREE.Object3D} foot */
export function ikEntryFor(root, foot) {
	/** @type {{owner: THREE.Object3D, c: any} | null} */
	let hit = null;
	root.traverse((n) => {
		if (hit) return;
		const list = n.userData?.constraints;
		if (!Array.isArray(list)) return;
		for (const raw of list) {
			if (!raw || (raw.kind !== 'ik2' && raw.kind !== 'ikchain') || raw.mute === true) continue;
			if (named(n, typeof raw.bone === 'string' ? raw.bone : '') === foot) {
				hit = { owner: n, c: normalizeConstraint(raw) };
				return;
			}
		}
	});
	return /** @type {{owner: THREE.Object3D, c: any} | null} */ (hit);
}

/** a leg's length at rest: the joints and the tip in a line @param {THREE.Object3D[]} joints @param {THREE.Object3D} tip */
function chainLength(joints, tip) {
	let L = 0;
	const pts = [...joints, tip].map((n) => n.getWorldPosition(new THREE.Vector3()));
	for (let i = 1; i < pts.length; i++) L += pts[i].distanceTo(pts[i - 1]);
	return L;
}

/** @param {any} group @param {number} now */
function rescan(group, now) {
	/** @type {Map<string, Body>} */
	const next = new Map();
	/** @type {THREE.Object3D[]} */
	const roots = [];
	group?.traverse?.((/** @type {THREE.Object3D} */ o) => {
		const list = o.userData?.constraints;
		if (Array.isArray(list) && list.some((c) => c?.kind === 'walk')) roots.push(o);
	});
	group?.updateMatrixWorld?.(true);
	for (const root of roots) {
		const raw = root.userData.constraints;
		const prev = bodies.get(root.uuid);
		if (prev && prev.raw === raw && prev.root === root) {
			next.set(root.uuid, prev);
			continue;
		}
		const entry = normalizeConstraint(raw.find((/** @type {any} */ c) => c?.kind === 'walk'));
		if (!entry) continue;
		const gait = /** @type {Gait} */ (/** @type {any} */ (entry));
		/** @type {LegState[]} */
		const legs = [];
		/** @type {string[]} */
		const missing = [];
		for (const l of gait.legs) {
			const foot = named(root, l.foot);
			const ik = foot ? ikEntryFor(root, foot) : null;
			const joints = foot && ik ? chainAbove(foot, ik.c.kind === 'ik2' ? 2 : ik.c.count, group) : null;
			if (!foot || !ik || !joints) missing.push(l.foot);
			const old = prev?.legs.find((x) => x.foot === foot && foot);
			legs.push({
				foot,
				ownerUuid: ik?.owner.uuid ?? '',
				cid: joints ? ik?.c.id ?? '' : '',
				kind: ik?.c.kind ?? '',
				hip: joints ? joints[0] : null,
				reach: joints && foot ? chainLength(joints, foot) : 0,
				home: new THREE.Vector3(...l.home),
				planted: old?.planted.clone() ?? new THREE.Vector3(),
				on: old?.on ?? null,
				onLocal: old?.onLocal.clone() ?? new THREE.Vector3(),
				swing: null,
				homeW: new THREE.Vector3(),
				homePrev: old?.homePrev.clone() ?? new THREE.Vector3(),
				vel: old?.vel.clone() ?? new THREE.Vector3(),
				ready: !!old?.ready
			});
		}
		next.set(root.uuid, {
			root,
			raw,
			entry,
			cid: entry.id,
			gait,
			legs,
			groups: groupsFor(gait.legs),
			fit: prev?.fit ?? { lift: 0, pitch: 0, roll: 0 },
			steps: prev?.steps ?? 0,
			still: 0,
			active: prev?.active ?? true,
			missing
		});
	}
	bodies = next;
	for (const k of [...poses.keys()]) if (!bodies.has(k.split('|')[0])) poses.delete(k);
	rebuildGround(group, new Set(roots));
	lastScan = now;
	dirty = false;
}

/** plant a leg at a world point on `on` @param {LegState} leg @param {THREE.Vector3} p @param {THREE.Object3D | null} on */
function plant(leg, p, on) {
	leg.planted.copy(p);
	leg.on = on;
	if (on) {
		on.updateWorldMatrix(true, false);
		leg.onLocal.copy(p).applyMatrix4(_inv.copy(on.matrixWorld).invert());
	}
}

/** feet back to "not planted": the next frame the walk is on, they plant under their homes @param {Body} b */
function rest(b) {
	for (const leg of b.legs) {
		leg.ready = false;
		leg.swing = null;
	}
	b.fit.lift = b.fit.pitch = b.fit.roll = 0;
	poses.delete(b.root.uuid + '|' + b.cid);
}

/**
 * Which bodies walk this frame: the nearest to the camera, at most `max`. @param {Body[]} list @param {number} max
 * @returns {Set<Body>}
 */
function pickActive(list, max) {
	if (list.length <= max) return new Set(list);
	const cam = /** @type {any} */ (get(globalCamera));
	const at = cam?.getWorldPosition ? cam.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3();
	const d = list.map((b) => ({ b, d: b.root.getWorldPosition(_v).distanceToSquared(at) }));
	d.sort((x, y) => x.d - y.d || (x.b.root.uuid < y.b.root.uuid ? -1 : 1));
	return new Set(d.slice(0, Math.max(0, max)).map((e) => e.b));
}

/**
 * The governor, after a pass: over budget for a while = fewer walkers (scaled by how far over); well under for a
 * while = one more. @param {number} passMs @param {number} walkers
 */
export function governPass(passMs, walkers) {
	gaitStats.passEma = gaitStats.passEma ? gaitStats.passEma * 0.9 + passMs * 0.1 : passMs;
	const budget = Math.max(GOVERNOR.minMs, GOVERNOR.share * frameMs);
	gaitStats.budgetMs = budget;
	if (gaitStats.passEma > budget && walkers > GOVERNOR.floor) {
		underRun = 0;
		if (++overRun >= GOVERNOR.overFrames) {
			overRun = 0;
			const now = Math.min(walkers, gaitStats.maxActive);
			gaitStats.maxActive = Math.max(GOVERNOR.floor, Math.min(now - 1, Math.floor((now * 0.85 * budget) / gaitStats.passEma)));
			gaitStats.passEma = budget; // measure the new count afresh
		}
	} else if (gaitStats.passEma < budget * 0.6 && gaitStats.maxActive !== Infinity) {
		// well under budget for a second: a quarter more walkers (at least one), until all walk again
		overRun = 0;
		if (++underRun >= GOVERNOR.underFrames) {
			underRun = 0;
			const next = Math.max(gaitStats.maxActive + 1, Math.ceil(gaitStats.maxActive * 1.25));
			gaitStats.maxActive = next >= Math.min(GOVERNOR.cap, walkers) ? Infinity : next;
			gaitStats.passEma = 0;
		}
	} else {
		overRun = Math.max(0, overRun - 1);
		underRun = 0;
	}
}

/**
 * The frame's pass. `setOverride(ownerUuid, cid, patch)` is constraintRuntime's override writer; `liveOverride` reads
 * the walk entry's own override (a flow node: on / off, pace, mode).
 * @param {any} group @param {number} now
 * @param {(uuid: string, id: string, patch: any) => void} setOverride
 * @param {(uuid: string, id: string, now: number) => any} liveOverride
 * @param {{physicsRunning?: boolean}} [opts]
 */
export function tickGait(group, now, setOverride, liveOverride, opts = {}) {
	if (dirty || now - lastScan > RESCAN_MS) rescan(group, now);
	if (!bodies.size) {
		lastNow = now;
		gaitStats.bodies = gaitStats.active = gaitStats.legs = 0;
		return 0;
	}
	const t0 = performance.now();
	beginGroundFrame();
	const dt = lastNow < 0 ? 1 / 60 : Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
	lastNow = now;
	if (dt > 0) frameMs += (Math.min(50, dt * 1000) - frameMs) * 0.05;
	const clockSec = sessionNow() / 1000;
	let legsRun = 0;
	/** @type {Body[]} */
	const on = [];
	for (const b of bodies.values()) {
		if (!b.root.parent) continue;
		const ov = liveOverride(b.root.uuid, b.cid, now);
		const weight = ov && Number.isFinite(ov.weight) ? ov.weight : b.entry.weight;
		if (b.entry.mute || !(weight > 0)) {
			if (b.legs.some((l) => l.ready)) rest(b);
			continue;
		}
		on.push(b);
	}
	const active = pickActive(on, gaitStats.maxActive);
	gaitStats.dropped = on.length - active.size;
	for (const b of on) {
		if (!active.has(b)) {
			if (b.active) rest(b);
			b.active = false;
			continue;
		}
		b.active = true;
		const ov = liveOverride(b.root.uuid, b.cid, now);
		legsRun += stepBody(b, dt, clockSec, now, setOverride, ov?.walk ?? null, opts);
	}
	gaitStats.bodies = bodies.size;
	gaitStats.active = active.size;
	gaitStats.rays = groundStats.rays;
	gaitStats.legs = legsRun;
	gaitStats.ms += performance.now() - t0;
	gaitStats.frames++;
	return legsRun;
}

/** how high a leg's foot joint rests above the body's ground (body origin), world units @param {LegState} leg @param {number} scale */
const soleOf = (leg, scale) => Math.max(0, leg.home.y) * scale;

/**
 * One body's frame. @param {Body} b @param {number} dt @param {number} clockSec @param {number} now
 * @param {(uuid: string, id: string, patch: any) => void} setOverride @param {{pace?: number, mode?: string} | null} live
 * @param {{physicsRunning?: boolean}} opts
 */
function stepBody(b, dt, clockSec, now, setOverride, live, opts) {
	const { root, legs } = b;
	const pace = live && Number.isFinite(live.pace) && /** @type {number} */ (live.pace) > 0 ? Math.min(4, Math.max(0.25, /** @type {number} */ (live.pace))) : 1;
	const mode = live?.mode === 'distance' || live?.mode === 'clock' ? live.mode : b.gait.mode;
	/** @type {Gait} */
	const gait = pace === 1 && mode === b.gait.mode ? b.gait : { ...b.gait, stepTime: b.gait.stepTime / pace, mode };
	// the body's whole tree once (hips, feet: read straight off their matrices below; getWorldPosition would
	// re-update every ancestor on every call)
	root.updateWorldMatrix(true, true);
	const rootInv = _inv.copy(root.matrixWorld).invert();
	const scale = _w.setFromMatrixScale(root.matrixWorld).y || 1;
	const reachW = Math.max(0.3, gait.stride * 3) * scale;
	const ground = { physicsRunning: !!opts.physicsRunning, skip: root };
	// 1. homes, their velocities, and how far each planted foot is from its home. A foot joint that rests above the
	//    body's ground (a rigged model's ankle or toe joint, inside the shoe) plants that high above the ground, or
	//    the soles sink and the body sinks with them; a bug's tips rest on it (0)
	for (const leg of legs) {
		leg.homeW.copy(leg.home).applyMatrix4(root.matrixWorld);
		if (!leg.ready) {
			const g = probeGround(_v.copy(leg.homeW).setY(leg.homeW.y + reachW), reachW * 3, ground);
			plant(leg, _v.copy(leg.homeW).setY(g ? g.y + soleOf(leg, scale) : leg.homeW.y), g?.on ?? null);
			leg.homePrev.copy(leg.homeW);
			leg.vel.set(0, 0, 0);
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
	// 2. who lifts this frame (in the body's own units: a scaled bug strides in its own metres)
	const state = legs.map((l) => ({ err: Math.hypot(l.homeW.x - l.planted.x, l.homeW.z - l.planted.z) / scale, swinging: !!l.swing }));
	const period = gait.stepTime * 2.2;
	const moving = legs.some((l) => l.vel.lengthSq() > 0.0004 * scale * scale);
	b.still = moving ? 0 : b.still + dt;
	// standing still: the feet step onto their homes exactly (no lead along a velocity that is only decaying)
	const resting = b.still > 0.25;
	const lift = chooseSteps(state, b.groups, gait, gait.mode === 'clock' ? { phase: (clockSec / period) % 1 } : null, resting);
	for (const i of lift) {
		const leg = legs[i];
		leg.swing = { from: leg.planted.clone(), to: leg.planted.clone(), t: 0, on: null, locked: false };
		b.steps++;
	}
	// 3. swinging feet travel; the landing is re-aimed every frame (the body keeps moving) until the step is past its
	//    middle, when the landing checks pick the spot once (walkLanding.js: the surface's slope, an edge, the reach)
	for (const leg of legs) {
		const s = leg.swing;
		if (!s) continue;
		s.t = Math.min(1, s.t + dt / gait.stepTime);
		if (!s.locked) {
			const sg = { ...gait, stride: gait.stride * scale };
			const land = landingPoint([leg.homeW.x, leg.homeW.y, leg.homeW.z], resting ? [0, 0, 0] : [leg.vel.x, leg.vel.y, leg.vel.z], sg);
			const from = _p.set(land[0], leg.homeW.y + b.fit.lift * scale + reachW, land[2]);
			if (s.t >= 0.55) {
				const pick = chooseLanding(from, reachW * 3, leg, root, sg, ground);
				s.to.copy(pick.point);
				s.to.y += soleOf(leg, scale);
				s.on = pick.on;
				s.locked = true;
				if (s.on) {
					s.on.updateWorldMatrix(true, false);
					leg.onLocal.copy(s.to).applyMatrix4(_m.copy(s.on.matrixWorld).invert());
				}
			} else {
				const g = probeGround(from, reachW * 3, ground);
				s.to.set(land[0], g ? g.y + soleOf(leg, scale) : leg.homeW.y, land[2]);
				s.on = g?.on ?? null;
			}
		} else if (s.on && s.on.parent) {
			// a locked landing on a moving thing moves with it
			s.on.updateWorldMatrix(true, false);
			s.to.copy(leg.onLocal).applyMatrix4(s.on.matrixWorld);
		}
		leg.planted.lerpVectors(s.from, s.to, easeStep(s.t));
		if (s.t >= 1) {
			leg.swing = null;
			plant(leg, s.to, s.on);
		}
	}
	// 4. the hull on its feet (body frame), kept within every leg's reach
	const feet = legs.map((l) => {
		const p = (l.swing ? l.swing.to : l.planted).clone().applyMatrix4(rootInv);
		return [p.x, p.y, p.z];
	});
	const fit = bodyFit(feet, gait.legs, gait.follow);
	const k = Math.min(1, dt * 10);
	b.fit.lift += (fit.lift - b.fit.lift) * k;
	b.fit.pitch += (fit.pitch - b.fit.pitch) * k;
	b.fit.roll += (fit.roll - b.fit.roll) * k;
	const key = root.uuid + '|' + b.cid;
	const lastLift = poses.get(key)?.lift ?? 0;
	const hips = legs.map((l) => {
		if (!l.hip) return null;
		const h = _v.setFromMatrixPosition(l.hip.matrixWorld).applyMatrix4(rootInv);
		return [h.x, h.y - lastLift, h.z];
	});
	b.fit.lift = reachLift(b.fit.lift, feet, hips, legs.map((l) => l.reach / scale));
	const pose = poses.get(key);
	if (pose) (pose.lift = b.fit.lift), (pose.pitch = b.fit.pitch), (pose.roll = b.fit.roll);
	else poses.set(key, { lift: b.fit.lift, pitch: b.fit.pitch, roll: b.fit.roll });
	// 5. the feet to the IK (an ik2 with no pole of its own bends its knee up and out); the override copies the points
	let n = 0;
	_w.setFromMatrixPosition(root.matrixWorld);
	for (const leg of legs) {
		if (!leg.cid) continue;
		_p.copy(leg.planted);
		if (leg.swing) _p.y += gait.stepHeight * scale * liftCurve(leg.swing.t);
		patch.point = _p;
		patch.at = now;
		patch.pole = null;
		if (leg.kind === 'ik2' && leg.hip) {
			const hip = _pole.setFromMatrixPosition(leg.hip.matrixWorld);
			const out = _v.subVectors(hip, _w).setY(0);
			if (out.lengthSq() < 1e-10) out.set(0, 0, 1);
			out.normalize();
			patch.pole = hip.addScaledVector(out, leg.reach * 0.5).addScaledVector(UP, leg.reach);
		}
		setOverride(leg.ownerUuid, leg.cid, patch);
		n++;
	}
	return n;
}

/** The hull pose the walk entry `id` on `uuid` lays this frame, or null (resting / off). @param {string} uuid @param {string} id */
export function walkPoseFor(uuid, id) {
	return poses.get(uuid + '|' + id) ?? null;
}

/** Why a walk entry does nothing (the Inspector's status line), '' when it walks. @param {string} uuid */
export function walkStatusFor(uuid) {
	const b = bodies.get(uuid);
	if (!b) return '';
	if (b.legs.length < 2) return 'no legs';
	if (b.missing.length) return 'missing legs: ' + b.missing.slice(0, 4).join(', ');
	if (!b.active && gaitStats.dropped > 0) return 'resting (far away)';
	return '';
}

/** debug: every body's feet (world) and step count, for the suites */
export function gaitDebug() {
	return [...bodies.values()].map((b) => ({
		uuid: b.root.uuid,
		name: b.root.name,
		steps: b.steps,
		mode: b.gait.mode,
		active: b.active,
		missing: [...b.missing],
		fit: { ...b.fit },
		feet: b.legs.map((l) => ({ foot: l.foot?.name ?? '', ik: !!l.cid, kind: l.kind, reach: l.reach, planted: l.planted.toArray(), swinging: !!l.swing, home: l.homeW.toArray(), on: l.on?.name ?? '' }))
	}));
}

export function resetGaitStats() {
	gaitStats.rays = 0;
	gaitStats.ms = 0;
	gaitStats.passMs = 0;
	gaitStats.frames = 0;
	groundStats.rays = groundStats.tested = groundStats.rapier = 0;
}

/** the governor starts over: every walker walks, the pass is measured afresh (a new scene; the lab's rows) */
export function resetGovernor() {
	overRun = underRun = 0;
	gaitStats.maxActive = Infinity;
	gaitStats.passEma = 0;
	gaitStats.dropped = 0;
}

/** tests: forget everything, governor included */
export function resetGaitForTest() {
	bodies = new Map();
	poses.clear();
	dirty = true;
	lastNow = -1;
	overRun = underRun = 0;
	gaitStats.maxActive = Infinity;
	gaitStats.passEma = 0;
	gaitStats.dropped = 0;
	frameMs = 1000 / 60;
	resetGroundForTest();
}
