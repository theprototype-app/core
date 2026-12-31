// 204: PAWS THAT STAND STILL. After the mixer has posed a four-legged animal, a paw that its clip puts on the ground is held
// where it came down in the WORLD, whatever the body does: starts, stops, turns, a peer's uneven updates. A paw too far
// from its place in the clip takes a real step there: up, over, down, never dragged. A paw in the air follows its clip.
// Every peer does this for itself from the pose it already has: nothing is sent, nothing is saved.
//
// A LEAF: three's maths and nodes only. The legs come with the blend of the Animation states graph (creatureGraph).
import { Quaternion, Vector3 } from 'three';

/** the first and the last part of a paw's way through the air: it goes straight up from its place, and straight down onto the next */
const RISE = 0.1, SINK = 0.27;
/** a paw that follows its clip is held from here on: any sooner and it hangs still in the air before it lands */
const TOUCH = 0.12;
const soft = (/** @type {number} */ k) => ((k = Math.min(1, Math.max(0, k))), k * k * (3 - 2 * k));

/** @typedef {{bones: string[], tip: number[], ground: number}} LegSpec upper, lower, foot and toe bone; where the paw ends, in the toe bone's space; its height at rest in the model's space */
/** @typedef {{b: any[], spec: LegSpec, front: boolean, side: number, len: number, a: Vector3, hold: Vector3 | null, off: Vector3, from: Vector3, step: number, down: boolean, high: number, was: Quaternion[] | null}} Leg */

const STEP_S = 0.24; // one catching-up step
const SETTLE_S = 0.07; // how fast a paw in the air goes back to its clip
/** in leg lengths: when a standing paw may step while the body moves, once it stands, when it must, and what is no walking at all */
const FAR = 0.26, HOME = 0.03, MUST = 0.5, GONE = 1.6;
const LOW = 0.009, LIFT = 0.1, CLEAR = 0.05; // when a paw counts as down if only its height tells; how high a catching-up step goes; the least a paw in the air is off the ground

const _u = new Vector3(), _l = new Vector3(), _f = new Vector3(), _to = new Vector3(), _n = new Vector3(), _v = new Vector3(), _w = new Vector3(), _up = new Vector3(), _by = new Vector3();
const _q = new Quaternion(), _p = new Quaternion(), _keep = new Quaternion(), _r = new Quaternion();

/** find the legs of a model; null = one of its bones is gone @param {any} root @param {LegSpec[]} specs */
export function newFeet(root, specs) {
	/** @type {Leg[]} */
	const legs = [];
	for (const spec of specs ?? []) {
		const b = spec.bones.map((n) => root.getObjectByName(n));
		if (b.length !== 4 || b.some((o) => !o?.parent)) return null;
		legs.push({ b, spec, front: legs.length < 2, side: legs.length % 2, len: 0, a: new Vector3(), hold: null, off: new Vector3(), from: new Vector3(), step: -1, down: false, high: 0, was: null });
	}
	return legs.length === 4 ? { root, legs, still: 0, going: 0, at: new Vector3() } : null;
}

/** give the bones back what the clips set, before the mixer runs again (it writes only what changed) @param {ReturnType<typeof newFeet>} feet */
export function releaseFeet(feet) {
	for (const g of feet?.legs ?? []) {
		if (g.was) for (let i = 0; i < 3; i++) g.b[i].quaternion.copy(g.was[i]);
		g.was = null;
	}
}

/** let go of every paw: the next picture starts from the clip @param {ReturnType<typeof newFeet>} feet */
export function resetFeet(feet) {
	for (const g of feet?.legs ?? []) (g.hold = null), (g.step = -1), g.off.set(0, 0, 0);
}

/** turn bone o by the world turn r @param {any} o @param {Quaternion} r */
function turn(o, r) {
	o.parent.getWorldQuaternion(_p);
	o.quaternion.premultiply(_r.copy(_p).invert().multiply(r).multiply(_p));
	o.updateWorldMatrix(false, false);
}

/** move a paw by `by` (world), knee kept in its own plane, paw kept level @param {Leg} g @param {Vector3} by */
function reach(g, by) {
	const [U, L, F, T] = g.b;
	g.was = [U.quaternion.clone(), L.quaternion.clone(), F.quaternion.clone()];
	F.getWorldQuaternion(_keep);
	_u.setFromMatrixPosition(U.matrixWorld), _l.setFromMatrixPosition(L.matrixWorld), _f.setFromMatrixPosition(F.matrixWorld);
	const l1 = _u.distanceTo(_l), l2 = _l.distanceTo(_f);
	_to.copy(_f).add(by).sub(_u);
	const d = Math.min(Math.max(_to.length(), Math.abs(l1 - l2) * 1.05), (l1 + l2) * 0.9985), was = _u.distanceTo(_f);
	const at = (/** @type {number} */ c) => Math.acos(Math.min(1, Math.max(-1, (l1 * l1 + l2 * l2 - c * c) / (2 * l1 * l2))));
	_v.copy(_u).sub(_l), _w.copy(_f).sub(_l);
	_n.crossVectors(_v, _w);
	if (_n.lengthSq() < 1e-12 * l1 * l1 * l2 * l2) return;
	turn(L, _q.setFromAxisAngle(_n.normalize(), at(d) - at(was)));
	F.updateWorldMatrix(false, false);
	_f.setFromMatrixPosition(F.matrixWorld);
	turn(U, _q.setFromUnitVectors(_v.copy(_f).sub(_u).normalize(), _to.normalize()));
	L.updateWorldMatrix(false, false);
	L.getWorldQuaternion(_p);
	F.quaternion.copy(_p.invert().multiply(_keep));
	F.updateWorldMatrix(false, false);
	T.updateWorldMatrix(false, false);
}

/**
 * Hold the standing paws, after the mixer posed the model.
 * @param {ReturnType<typeof newFeet>} feet @param {number} dt seconds since the last picture @param {number} speed m/s over the ground
 * @param {number[] | null} [air] per leg: how far it is through the air (0 .. 1), -1 = it stands. Without it a paw stands when it is low (idle)
 */
export function plantFeet(feet, dt, speed, air = null) {
	if (!feet) return;
	const { root, legs } = feet;
	root.updateWorldMatrix(true, false);
	_up.setFromMatrixColumn(root.matrixWorld, 1);
	const scale = _up.length();
	if (!(scale > 1e-9)) return;
	_up.divideScalar(scale);
	const base = _v.setFromMatrixPosition(root.matrixWorld).dot(_up);
	_w.setFromMatrixPosition(root.matrixWorld);
	feet.still = speed > 0.02 || _w.distanceTo(feet.at) > 1e-4 ? 0 : feet.still + dt;
	feet.at.copy(_w);
	feet.going = air ? Math.min(1, feet.going + dt / 0.12) : 0; // setting off: a paw goes up before it goes forward
	for (const [i, g] of legs.entries()) {
		g.b[0].updateWorldMatrix(true, false);
		for (let j = 1; j < 4; j++) g.b[j].updateWorldMatrix(false, false);
		g.b[3].localToWorld(g.a.fromArray(g.spec.tip));
		if (!g.len) g.len = _u.setFromMatrixPosition(g.b[0].matrixWorld).distanceTo(_l.setFromMatrixPosition(g.b[1].matrixWorld)) + _l.distanceTo(_f.setFromMatrixPosition(g.b[2].matrixWorld));
		const high = g.a.dot(_up) - base - g.spec.ground * scale, up = air?.[i] ?? -1;
		g.down = air ? up < 0 : high < LOW * g.len;
		// two clips mixed: a paw that stands is ON the ground, one in the air is clear of it
		g.high = (g.down ? 0 : Math.max(high, up > 0 ? feet.going * CLEAR * g.len * soft(up / RISE) * soft((1 - up) / SINK) : 0)) - high;
		if (g.step >= 0) continue;
		const low = high < 0.045 * g.len, free = air && !g.down && feet.going > 0.5 && !(low && (up < RISE || up > 1 - TOUCH));
		if (free || (!air && !g.down)) {
			g.hold = null;
			g.off.multiplyScalar(Math.exp(-dt / SETTLE_S));
			continue;
		}
		g.hold ??= g.a.clone().add(g.off);
		g.off.copy(g.hold).sub(g.a);
		g.off.addScaledVector(_up, -g.off.dot(_up)); // only over the ground: the height is the clip's
		if (g.off.length() > GONE * g.len) return resetFeet(feet); // moved by hand, or a jump in time
	}
	// who has to step: the paw furthest from its place first, never both of a pair, never more than two in the air
	const far = feet.still > 0.05 ? HOME : FAR, lifted = (/** @type {Leg} */ g) => g.step >= 0 || !g.down;
	for (const g of legs.filter((q) => q.hold && q.step < 0 && q.off.length() > far * q.len).sort((p, q) => q.off.length() / q.len - p.off.length() / p.len)) {
		const up = legs.filter(lifted), must = g.off.length() > MUST * g.len;
		if (!must && (up.length > 1 || up.some((q) => q.front === g.front || q.side === g.side))) continue;
		g.step = 0;
		g.from.copy(g.off);
		g.hold = null;
	}
	for (const g of legs) {
		let high = g.high;
		if (g.step >= 0) {
			g.step += dt / STEP_S;
			const k = Math.min(1, g.step), over = Math.min(1, Math.max(0, k - RISE) / (1 - SINK - RISE));
			if (over < 1) g.off.copy(g.from).multiplyScalar(1 - over * over * (3 - 2 * over));
			else (g.hold ??= g.a.clone()), g.off.copy(g.hold).sub(g.a).addScaledVector(_up, -_w.copy(g.hold).sub(g.a).dot(_up)); // over its place: straight down
			high = Math.max(high, g.high + Math.sin(Math.PI * k) ** 2 * LIFT * g.len);
			if (k >= 1) g.step = -1;
		}
		if (Math.abs(high) > 1e-6 || g.off.lengthSq() > 1e-12) reach(g, _by.copy(g.off).addScaledVector(_up, high));
	}
}
