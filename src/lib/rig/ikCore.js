// 96 P2 (PROTOTYPE) — THE IK SOLVER, pure (three's maths only, no scene): the guest's api.ik sends the
// chain's current local poses and gets local rotations back. It runs HERE, on the host, because the
// same solve inside the QuickJS sandbox cost ~0.35 ms per leg on a desktop (4 legs ≈ 1.4 ms) — a
// phone-class CPU at ×4 tipped a walk script over the 8 ms script budget and it was paused.
//
//   chain of 3 [upper, lower, end]: analytic two-bone; `pole` (world) = where the knee points
//   (default: where it points now). Longer chains: CCD, `iterations` (default 12).
//   `limits` {boneIndex: max degrees from rest}; `fromRest` (default true) = start from the rest
//   rotations, so the answer is a function of the target alone (no twist creeping frame to frame).

import * as THREE from 'three';

/** @typedef {{p: THREE.Vector3, q: THREE.Quaternion, s: number}} Trs */

/** @param {Trs} a @param {Trs} b @returns {Trs} */
const tmul = (a, b) => ({ p: b.p.clone().multiplyScalar(a.s).applyQuaternion(a.q).add(a.p), q: a.q.clone().multiply(b.q), s: a.s * b.s });
/** @param {number[]} a p3 q4 s? @returns {Trs} */
export const trs = (a) => ({ p: new THREE.Vector3(a[0], a[1], a[2]), q: new THREE.Quaternion(a[3], a[4], a[5], a[6]), s: a.length > 7 ? a[7] : 1 });

// job: chain = bone indices root first (each the parent of the next); par = parent index per bone
// (-1 = top); base = a top bone's parent relative to the object (p3 q4 s); root = the object's world
// transform (p3 q4 s); loc = current local p3 q4 of every bone on the chain and above it; rest =
// rest local p3 q4 of the chain bones; target / pole in world space.
/**
 * @typedef {{chain: number[], par: number[], base: (number[] | null)[], root: number[],
 *   loc: Record<number, number[]>, rest?: Record<number, number[]>, target: number[],
 *   pole?: number[] | null, limits?: Record<number, number>, iterations?: number,
 *   fromRest?: boolean, solver?: string}} IkJob
 */
/**
 * @param {IkJob} job
 * @returns {{q: Record<number, number[]>, miss: number} | {error: string}}
 */
export function solveIk(job) {
	const { chain, par, base } = job;
	if (!Array.isArray(chain) || chain.length < 2) return { error: 'ik: chain needs 2 or more bones' };
	const root = trs(job.root);
	/** @type {Map<number, {p: THREE.Vector3, q: THREE.Quaternion}>} */
	const local = new Map();
	for (const [k, v] of Object.entries(job.loc ?? {})) local.set(Number(k), { p: new THREE.Vector3(v[0], v[1], v[2]), q: new THREE.Quaternion(v[3], v[4], v[5], v[6]) });
	for (const i of chain) if (!local.has(i)) return { error: 'ik: missing pose for bone ' + i };
	const restQ = (/** @type {number} */ i) => {
		const r = job.rest?.[i];
		return r ? new THREE.Quaternion(r[3], r[4], r[5], r[6]) : new THREE.Quaternion();
	};
	if (job.fromRest !== false) for (const i of chain.slice(0, -1)) /** @type {any} */ (local.get(i)).q.copy(restQ(i));
	/** @type {Map<number, Trs>} */
	let memo = new Map();
	/** @param {number} i @returns {Trs} */
	const world = (i) => {
		const held = memo.get(i);
		if (held) return held;
		const l = local.get(i);
		if (!l) throw new Error('ik: missing pose for bone ' + i);
		const b = base[i];
		const parent = par[i] >= 0 ? world(par[i]) : tmul(root, b ? trs(b) : { p: new THREE.Vector3(), q: new THREE.Quaternion(), s: 1 });
		const w = tmul(parent, { p: l.p, q: l.q, s: 1 });
		memo.set(i, w);
		return w;
	};
	const parentQ = (/** @type {number} */ i) => (par[i] >= 0 ? world(par[i]).q : tmul(root, base[i] ? trs(/** @type {number[]} */ (base[i])) : { p: new THREE.Vector3(), q: new THREE.Quaternion(), s: 1 }).q);
	/** turn bone i so its WORLD rotation becomes dq × (its world rotation) */
	const turn = (/** @type {number} */ i, /** @type {THREE.Quaternion} */ dq) => {
		const wq = dq.clone().multiply(world(i).q);
		/** @type {any} */ (local.get(i)).q.copy(parentQ(i).clone().invert().multiply(wq)).normalize();
		memo = new Map(); // a small chain: recomputing beats tracking what moved
	};
	const limit = (/** @type {number} */ i) => {
		const max = job.limits?.[i];
		if (!(Number(max) >= 0)) return;
		const q = /** @type {any} */ (local.get(i)).q;
		const r = restQ(i);
		const rel = r.clone().invert().multiply(q);
		const a = 2 * Math.acos(Math.min(1, Math.abs(rel.w)));
		const m = (Number(max) * Math.PI) / 180;
		if (a > m && a > 1e-9) q.copy(r.clone().slerp(q, m / a));
		memo = new Map();
	};
	const target = new THREE.Vector3().fromArray(job.target);
	const tip = chain[chain.length - 1];
	if (chain.length === 3 && job.solver !== 'ccd') {
		const [a, b, c] = chain;
		const A = world(a).p.clone(), B = world(b).p.clone(), C = world(c).p.clone();
		const l1 = B.distanceTo(A), l2 = C.distanceTo(B);
		const dv = target.clone().sub(A);
		const full = dv.length();
		const d = Math.min(Math.max(full, Math.abs(l1 - l2) + 1e-4, 1e-4), (l1 + l2) * 0.9999);
		const dir = full > 1e-6 ? dv.clone().divideScalar(full) : new THREE.Vector3(0, -1, 0);
		const h = job.pole ? new THREE.Vector3().fromArray(job.pole).sub(A) : B.clone().sub(A);
		let perp = h.clone().sub(dir.clone().multiplyScalar(h.dot(dir)));
		if (perp.lengthSq() < 1e-10) perp = Math.abs(dir.y) < 0.9 ? new THREE.Vector3(0, 1, 0).sub(dir.clone().multiplyScalar(dir.y)) : new THREE.Vector3(1, 0, 0);
		perp.normalize();
		const cosA = Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)));
		const knee = A.clone().addScaledVector(dir, l1 * cosA).addScaledVector(perp, l1 * Math.sqrt(1 - cosA * cosA));
		turn(a, new THREE.Quaternion().setFromUnitVectors(B.clone().sub(A).normalize(), knee.clone().sub(A).normalize()));
		limit(a);
		const B2 = world(b).p.clone(), C2 = world(c).p.clone();
		const goal = A.clone().addScaledVector(dir, d);
		turn(b, new THREE.Quaternion().setFromUnitVectors(C2.sub(B2).normalize(), goal.sub(B2).normalize()));
		limit(b);
	} else {
		const iters = Math.max(1, Math.min(32, Number(job.iterations) || 12));
		for (let it = 0; it < iters; it++) {
			for (let k = chain.length - 2; k >= 0; k--) {
				const j = chain[k];
				const J = world(j).p.clone(), E = world(tip).p.clone();
				const u = E.sub(J), w = target.clone().sub(J);
				if (u.lengthSq() < 1e-12 || w.lengthSq() < 1e-12) continue;
				turn(j, new THREE.Quaternion().setFromUnitVectors(u.normalize(), w.normalize()));
				limit(j);
			}
			if (world(tip).p.distanceTo(target) < 1e-4) break;
		}
	}
	/** @type {Record<number, number[]>} */
	const q = {};
	for (const i of chain.slice(0, -1)) q[i] = /** @type {any} */ (local.get(i)).q.toArray();
	return { q, miss: world(tip).p.distanceTo(target) };
}
