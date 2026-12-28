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
import { filmMs, filmWall } from '../filmClock.js';
import { normalizeConstraint, chainAbove } from './constraintCore.js';
import { groupsFor, chooseSteps, landingPoint, bodyFit, liftCurve, easeStep, reachLift, slopeStride, stanceLift, swingClear, heelRise, SWAY, CROUCH } from './gaitCore.js';
import { gaitPlants } from './gaitPlants.js';
import { probeGround, rebuildGround, beginGroundFrame, markGroundDirty, groundStats, resetGroundForTest } from './walkGround.js';
import { chooseLanding } from './walkLanding.js';

const RESCAN_MS = 1000;

/**
 * @typedef {import('./gaitCore.js').Gait} Gait
 * @typedef {{
 *   foot: THREE.Object3D | null, ownerUuid: string, cid: string, kind: string, hip: THREE.Object3D | null,
 *   reach: number, home: THREE.Vector3, toe: number, heel: number,
 *   planted: THREE.Vector3, on: THREE.Object3D | null, onLocal: THREE.Vector3, nrm: THREE.Vector3,
 *   swing: null | {from: THREE.Vector3, to: THREE.Vector3, t: number, on: THREE.Object3D | null, locked: boolean,
 *     nFrom: THREE.Vector3, nTo: THREE.Vector3, profile: number[][] | null, span: number, heel0: number},
 *   homeW: THREE.Vector3, homePrev: THREE.Vector3, vel: THREE.Vector3, ready: boolean
 * }} LegState
 * @typedef {{root: THREE.Object3D, raw: any, entry: any, cid: string, gait: Gait, legs: LegState[], groups: number[],
 *   fit: {lift: number, pitch: number, roll: number, sway: number}, steps: number, still: number, active: boolean, missing: string[]}} Body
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
/** plant()'s own inverse: `_inv` is the frame's rootInv, and a landing used to overwrite it mid-frame (the hull then fit
 * the feet in the ground's frame for one frame: a jolt at every landing on a mesh that is not at the origin) */
const _onInv = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);
const _pole = new THREE.Vector3();
/** the one override patch the feet are handed in (setConstraintOverride copies what it keeps) @type {any} */
const patch = { point: null, pole: null, tipUp: null, tipFrom: null, at: 0 };
const _up = new THREE.Vector3();
const _n = new THREE.Vector3();
const _f = new THREE.Vector3();
const _side = new THREE.Vector3();
const _hp = new THREE.Vector3();
/** a biped's swing target is never nearer its hip than this share of the leg (the lab's fold line is a half) */
const HALF = 0.52;

/** "uuid|id" -> the hull pose this frame (constraintRuntime applies it when it runs the walk entry) */
/** @type {Map<string, {lift: number, pitch: number, roll: number, sway?: number}>} */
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

/** how far a foot reaches ahead of its foot joint: its longest bone below (a toe), 0 for a tip @param {THREE.Object3D | null} foot */
function toeOf(foot) {
	let L = 0;
	if (!foot) return L;
	const at = foot.getWorldPosition(new THREE.Vector3());
	for (const c of foot.children) if (/** @type {any} */ (c).isBone) L = Math.max(L, c.getWorldPosition(new THREE.Vector3()).distanceTo(at));
	return L;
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
				toe: toeOf(foot),
				heel: 0,
				planted: old?.planted.clone() ?? new THREE.Vector3(),
				on: old?.on ?? null,
				onLocal: old?.onLocal.clone() ?? new THREE.Vector3(),
				nrm: old?.nrm.clone() ?? new THREE.Vector3(0, 1, 0),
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
			fit: prev?.fit ?? { lift: 0, pitch: 0, roll: 0, sway: 0 },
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

/** plant a leg at a world point on `on` @param {LegState} leg @param {THREE.Vector3} p @param {THREE.Object3D | null} on
 * @param {THREE.Vector3 | null} [normal] the ground's normal there */
function plant(leg, p, on, normal = null) {
	leg.planted.copy(p);
	leg.on = on;
	if (normal) leg.nrm.copy(normal);
	if (on) {
		on.updateWorldMatrix(true, false);
		leg.onLocal.copy(p).applyMatrix4(_onInv.copy(on.matrixWorld).invert());
	}
}

/** feet back to "not planted": the next frame the walk is on, they plant under their homes @param {Body} b */
function rest(b) {
	for (const leg of b.legs) {
		leg.ready = false;
		leg.swing = null;
	}
	b.fit.lift = b.fit.pitch = b.fit.roll = b.fit.sway = 0;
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
		lastNow = filmMs(now);
		gaitStats.bodies = gaitStats.active = gaitStats.legs = 0;
		return 0;
	}
	const t0 = performance.now();
	beginGroundFrame();
	const clock = filmMs(now);
	const dt = lastNow < 0 ? 1 / 60 : Math.min(0.1, Math.max(0, (clock - lastNow) / 1000));
	lastNow = clock;
	if (dt > 0) frameMs += (Math.min(50, dt * 1000) - frameMs) * 0.05;
	const clockSec = filmWall() / 1000;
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
	// two legs: one foot always down, the hull on the stance foot, the swing foot over what lies ahead (gaitCore's TWO
	// LEGS); four, six and eight legs walk as they did
	const biped = legs.length === 2;
	/** @type {Gait} */
	let gait = pace === 1 && mode === b.gait.mode ? b.gait : { ...b.gait, stepTime: b.gait.stepTime / pace, mode };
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
			plant(leg, _v.copy(leg.homeW).setY(g ? g.y + soleOf(leg, scale) : leg.homeW.y), g?.on ?? null, g?.normal ?? null);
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
	// a biped on a slope takes shorter steps (the ground under its planted feet)
	if (biped) {
		let ny = 1;
		for (const l of legs) if (!l.swing) ny = Math.min(ny, l.nrm.y);
		const k = slopeStride(ny);
		if (k < 1) gait = { ...gait, stride: gait.stride * k };
	}
	// 2. who lifts this frame (in the body's own units: a scaled bug strides in its own metres)
	const state = legs.map((l) => ({ err: Math.hypot(l.homeW.x - l.planted.x, l.homeW.z - l.planted.z) / scale, swinging: !!l.swing }));
	const period = gait.stepTime * 2.2;
	const moving = legs.some((l) => l.vel.lengthSq() > 0.0004 * scale * scale);
	b.still = moving ? 0 : b.still + dt;
	// standing still: the feet step onto their homes exactly (no lead along a velocity that is only decaying)
	const resting = b.still > 0.25;
	const lift = chooseSteps(state, b.groups, gait, gait.mode === 'clock' ? { phase: (clockSec / period) % 1 } : null, resting, biped);
	for (const i of lift) {
		const leg = legs[i];
		leg.swing = { from: leg.planted.clone(), to: leg.planted.clone(), t: 0, on: null, locked: false, nFrom: leg.nrm.clone(), nTo: leg.nrm.clone(), profile: null, span: 0, heel0: leg.heel };
		leg.heel = 0;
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
				const pick = chooseLanding(from, reachW * 3, leg, root, sg, ground, biped ? { ahead: BIPED_AHEAD, sole: soleOf(leg, scale), edgeOk: true, toe: leg.toe } : { sole: soleOf(leg, scale) });
				s.to.copy(pick.point);
				s.to.y += soleOf(leg, scale);
				s.on = pick.on;
				s.nTo.copy(pick.normal);
				s.locked = true;
				if (s.on) {
					s.on.updateWorldMatrix(true, false);
					leg.onLocal.copy(s.to).applyMatrix4(_m.copy(s.on.matrixWorld).invert());
				}
				if (biped) groundAlong(leg, s, reachW, ground);
			} else {
				const g = probeGround(from, reachW * 3, ground);
				s.to.set(land[0], g ? g.y + soleOf(leg, scale) : leg.homeW.y, land[2]);
				s.on = g?.on ?? null;
				if (g) s.nTo.copy(g.normal);
				// a biped's unchecked aim never sinks past the leg's reach (a hole: the landing check moves it off when
				// it runs; until then the foot would follow it down out of reach)
				if (biped && leg.hip) {
					const hy = _w.setFromMatrixPosition(leg.hip.matrixWorld).y;
					if (hy - s.to.y > leg.reach * 0.97) s.to.y = Math.max(s.to.y, s.from.y);
				}
				if (biped && !s.profile) groundAlong(leg, s, reachW, ground);
			}
		} else if (s.on && s.on.parent) {
			// a locked landing on a moving thing moves with it
			s.on.updateWorldMatrix(true, false);
			s.to.copy(leg.onLocal).applyMatrix4(s.on.matrixWorld);
		}
		leg.planted.lerpVectors(s.from, s.to, easeStep(s.t));
		if (s.t >= 1) {
			leg.swing = null;
			plant(leg, s.to, s.on, s.nTo);
			gaitPlants.seen.set(root.uuid, now);
			if (!resting) gaitPlants.hear?.(root, leg.planted, s.on, leg.vel.length(), legs.length); // world sounds
		}
	}
	// 4. the hull on its feet (body frame), kept within every leg's reach
	const feet = legs.map((l) => {
		const p = (l.swing ? l.swing.to : l.planted).clone().applyMatrix4(rootInv);
		return [p.x, p.y, p.z];
	});
	let fit;
	let sway = 0;
	if (biped) {
		// the stance foot carries the body: its height (both feet's when both are down), a little crouched; the hips
		// shift over it while the other foot swings
		const reach = (legs[0].reach + legs[1].reach) / 2 / scale;
		let want = stanceLift(legs.map((l) => { const p = _f.copy(l.swing ? l.swing.from : l.planted).applyMatrix4(rootInv); return [p.x, p.y, p.z]; }), legs.map((l) => !!l.swing), gait.legs, CROUCH * reach);
		const up = legs.findIndex((l) => l.swing);
		if (up >= 0) {
			const s = /** @type {NonNullable<LegState['swing']>} */ (legs[up].swing);
			sway = SWAY * gait.legs[1 - up].home[0] * liftCurve(s.t);
			// the hull rides at least as high as the swinging foot's own support, from its take-off to its landing (it
			// would leave the swing leg folded under it otherwise): stepping up it rises as the swing goes; stepping down
			// it waits for the landing (the stance leg's reach lowers it)
			const off = _f.copy(s.from).applyMatrix4(rootInv).y - gait.legs[up].home[1];
			const land = feet[up][1] - gait.legs[up].home[1];
			want = Math.max(want, off + (land - off) * easeStep(s.t) - CROUCH * reach);
		}
		fit = { lift: want, pitch: 0, roll: 0 };
	} else fit = bodyFit(feet, gait.legs, gait.follow);
	const k = Math.min(1, dt * 10);
	b.fit.lift += (fit.lift - b.fit.lift) * k;
	b.fit.pitch += (fit.pitch - b.fit.pitch) * k;
	b.fit.roll += (fit.roll - b.fit.roll) * k;
	b.fit.sway += (sway - b.fit.sway) * Math.min(1, dt * 14);
	const key = root.uuid + '|' + b.cid;
	const lastLift = poses.get(key)?.lift ?? 0;
	// the hips where this frame's pose puts them: last frame's, less its lift, plus this frame's sway (a long frame
	// swings the hips sideways in one go)
	const swayBy = b.fit.sway - (poses.get(key)?.sway ?? 0);
	const hips = legs.map((l) => {
		// a biped's swing foot counts once its landing is picked: aimed at a hole, it would pull the hull down into
		// reach of it, and the landing check (is it within the leg's reach?) would then pass it
		if (!l.hip || (biped && l.swing && !l.swing.locked)) return null;
		const h = _v.setFromMatrixPosition(l.hip.matrixWorld).applyMatrix4(rootInv);
		return [h.x + swayBy, h.y - lastLift, h.z];
	});
	if (biped) {
		// the swinging leg never folds under half: the hull stands at least that far above the swinging foot (a step up
		// lifts the foot before the smoothed lift catches up)
		const up = legs.findIndex((l) => l.swing);
		const hip = up >= 0 ? hips[up] ?? (legs[up].hip ? (() => { const h = _v.setFromMatrixPosition(/** @type {THREE.Object3D} */ (legs[up].hip).matrixWorld).applyMatrix4(rootInv); return [h.x + swayBy, h.y - lastLift, h.z]; })() : null) : null;
		if (hip) {
			const sp = swingPoint(legs[up], /** @type {NonNullable<LegState['swing']>} */ (legs[up].swing), gait, scale, _f).applyMatrix4(rootInv);
			const R = (UNFOLD * legs[up].reach) / scale;
			const flat = Math.hypot(sp.x - hip[0], sp.z - hip[2]);
			if (flat < R) b.fit.lift = Math.max(b.fit.lift, sp.y - hip[1] + Math.sqrt(R * R - flat * flat));
		}
		// the stance heel rises (the foot pivots on its toe) when the hull climbs past what the flat foot reaches
		for (let i = 0; i < 2; i++) {
			const l = legs[i];
			const h = l.swing ? 0 : heelRise(b.fit.lift, feet[i], hips[i], l.reach / scale, (l.toe * 0.6) / scale);
			l.heel += (h - l.heel) * Math.min(1, dt * 20);
			if (!l.swing) feet[i][1] += l.heel;
		}
	}
	b.fit.lift = reachLift(b.fit.lift, feet, hips, legs.map((l) => l.reach / scale));
	const pose = poses.get(key);
	if (pose) (pose.lift = b.fit.lift), (pose.pitch = b.fit.pitch), (pose.roll = b.fit.roll), (pose.sway = b.fit.sway);
	else poses.set(key, { lift: b.fit.lift, pitch: b.fit.pitch, roll: b.fit.roll, sway: b.fit.sway });
	// 5. the feet to the IK (an ik2 with no pole of its own bends its knee up and out; a biped's knee bends forward, its
	//    sole lies on the ground); the override copies the points
	let n = 0;
	_w.setFromMatrixPosition(root.matrixWorld);
	if (biped) {
		_up.set(0, 1, 0).transformDirection(root.matrixWorld);
		_f.set(0, 0, 1).transformDirection(root.matrixWorld);
		_side.set(1, 0, 0).transformDirection(root.matrixWorld);
	}
	for (const leg of legs) {
		if (!leg.cid) continue;
		_p.copy(leg.planted);
		patch.tipUp = patch.tipFrom = null;
		/** the heel off the ground (a biped's toe-off), world units */
		let heel = 0;
		if (leg.swing) {
			const s = leg.swing;
			if (biped) {
				heel = s.heel0 * scale * (1 - easeStep(Math.min(1, s.t * 2)));
				swingPoint(leg, s, gait, scale, _p);
				// never closer to the hip than half the leg, by construction: the hip where this frame's pose puts it
				// (last frame's, moved by the change in lift and sway); a foot aimed nearer (a ledge the step passes
				// over, higher than the leg can clear) rides lower instead of folding the knee shut
				if (leg.hip) {
					const hp = _hp.setFromMatrixPosition(leg.hip.matrixWorld).addScaledVector(_up, (b.fit.lift - lastLift) * scale).addScaledVector(_side, swayBy * scale);
					const R = HALF * leg.reach, dx = _p.x - hp.x, dz = _p.z - hp.z;
					const flat = Math.hypot(dx, dz);
					if (flat < R && _p.distanceTo(hp) < R) _p.y = Math.min(_p.y, hp.y - Math.sqrt(R * R - flat * flat));
				}
			} else _p.y += gait.stepHeight * scale * liftCurve(s.t);
		} else if (biped) {
			heel = leg.heel * scale;
			_p.y += heel;
		}
		patch.point = _p;
		patch.at = now;
		patch.pole = null;
		if (leg.kind === 'ik2' && leg.hip) {
			const hip = _pole.setFromMatrixPosition(leg.hip.matrixWorld);
			if (biped) patch.pole = hip.addScaledVector(_f, leg.reach);
			else {
				const out = _v.subVectors(hip, _w).setY(0);
				if (out.lengthSq() < 1e-10) out.set(0, 0, 1);
				out.normalize();
				patch.pole = hip.addScaledVector(out, leg.reach * 0.5).addScaledVector(UP, leg.reach);
			}
		}
		if (biped) {
			patch.tipFrom = _up;
			patch.tipUp = leg.swing ? _n.copy(leg.swing.nFrom).lerp(leg.swing.nTo, easeStep(leg.swing.t)).normalize() : _n.copy(leg.nrm);
			// heel up, toe down: the sole tips forward about the toe
			if (heel > 0 && leg.toe > 0) _n.addScaledVector(_f, Math.min(1, heel / leg.toe) * 1.2).normalize();
		}
		setOverride(leg.ownerUuid, leg.cid, patch);
		n++;
	}
	return n;
}

/** a biped's swinging leg keeps its foot at least this share of the leg from its hip (the lab's fold line is a half) */
const UNFOLD = 0.55;

/**
 * Where a biped's swinging foot is now (world): along the step, over what it passes (the clearance) or on its arc,
 * whichever is higher, plus the heel it took off with coming down. @param {LegState} leg
 * @param {NonNullable<LegState['swing']>} s @param {Gait} gait @param {number} scale @param {THREE.Vector3} out
 */
function swingPoint(leg, s, gait, scale, out) {
	const arc = gait.stepHeight * scale * liftCurve(s.t);
	out.copy(leg.planted);
	out.y += Math.max(arc, clearAt(leg, s, scale) * Math.min(1, 3 * liftCurve(s.t))) + s.heel0 * scale * (1 - easeStep(Math.min(1, s.t * 2)));
	return out;
}

/** a biped's landing tries past the planned lead (walkLanding): over a gap rather than into it */
const BIPED_AHEAD = [1.5, 1.75, 2, 2.5, 3];
/** samples along a step for the swing foot's clearance (two sets a step) */
const ALONG = 8;

/**
 * The ground tops along a step, from its take-off to its landing (gaitCore.swingClear reads them).
 * @param {LegState} leg @param {NonNullable<LegState['swing']>} s @param {number} reachW @param {any} ground
 */
function groundAlong(leg, s, reachW, ground) {
	const dx = s.to.x - s.from.x, dz = s.to.z - s.from.z;
	const span = Math.hypot(dx, dz);
	s.span = span;
	if (span < 1e-4) {
		s.profile = [];
		return;
	}
	// the foot's own reach past its ends: the toe ahead of the first sample, the heel behind the last
	const top = Math.max(s.from.y, s.to.y) + reachW;
	/** @type {number[][]} */
	const out = [];
	for (let i = 0; i <= ALONG; i++) {
		const u = i / ALONG;
		const g = probeGround(_v.set(s.from.x + dx * u, top, s.from.z + dz * u), reachW * 4, ground);
		out.push([u, g.y]);
	}
	// past the landing by a toe's length (the toe comes down there)
	const ahead = 1 + leg.toe / span;
	const g = probeGround(_v.set(s.from.x + dx * ahead, top, s.from.z + dz * ahead), reachW * 4, ground);
	out.push([ahead, g.y]);
	s.profile = out;
}

/** how far above the straight take-off-to-landing line the swing foot must ride now @param {LegState} leg
 * @param {NonNullable<LegState['swing']>} s @param {number} scale */
function clearAt(leg, s, scale) {
	if (!s.profile || !s.profile.length || s.span < 1e-4) return 0;
	const u = easeStep(s.t);
	return swingClear(s.profile, u, leg.planted.y, { toe: (leg.toe * 1.2) / s.span, heel: (leg.toe * 0.3) / s.span, sole: soleOf(leg, scale), ramp: 1.2 * s.span, margin: 0.01 * scale });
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
		feet: b.legs.map((l) => ({ foot: l.foot?.name ?? '', hip: l.hip?.name ?? '', ik: !!l.cid, kind: l.kind, reach: l.reach, planted: l.planted.toArray(), swinging: !!l.swing, home: l.homeW.toArray(), on: l.on?.name ?? '', heel: l.heel }))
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
