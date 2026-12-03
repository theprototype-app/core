// 96 R1 — BONES FOR A MESH YOU BUILT, the PURE half (a LEAF beside weightsCore: no three, no scene,
// so the unit suite runs it in node). A bone list an agent or a person wrote (names, parents, heads in
// the object's own space) is checked and ordered here, chains (a tail, a neck, a leg) are expanded,
// and each part's skin weights come from the SHIPPED automatic weights (57 M6 weightsCore.heatWeights:
// nearest bone, then diffusion over the part's own surface). Nothing here solves or weighs on its own.
//
// REST POSE = bone HEADS only, every rest rotation identity: a bone's local position is its head
// minus its parent's head. The tool shape stays tiny (no orientations to get right) and a script or
// an IK constraint works in the object's own axes ("+y is up, +z is the nose").
//
// THE SAVED ROW: `userData.builtBones = {v, bones, blend}` on the rigged root says what the tool
// built (the skeleton itself lives in the model's file, like every rigged import's). A row a NEWER
// app wrote (v > BUILT_BONES_VERSION) is kept verbatim and said once ("made with a newer version").

import { heatWeights } from './weightsCore.js';

export const MAX_BONES = 64;
export const MAX_CHAIN = 16;
export const BUILT_BONES_VERSION = 1;
export const BLEND_DEFAULT = 0.2;
const NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,47}$/;

/**
 * @typedef {{name: string, parent?: string | null, head: number[], tail?: number[]}} BoneIn
 * @typedef {{name: string, parent: number, head: number[], tail: number[]}} Bone   parent = index or -1
 * @typedef {{name: string, parent: string | null, head: number[], tail: number[]}} BoneRow   the saved shape
 */

const finite3 = (/** @type {any} */ v) => Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Number.isFinite(x));
const sub = (/** @type {number[]} */ a, /** @type {number[]} */ b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (/** @type {number[]} */ a, /** @type {number[]} */ b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (/** @type {number[]} */ a, /** @type {number} */ s) => [a[0] * s, a[1] * s, a[2] * s];
const len = (/** @type {number[]} */ a) => Math.hypot(a[0], a[1], a[2]);

/** joint softness, as a share of the bone length @param {any} v */
export function clampBlend(v) {
	const n = Number(v);
	return Number.isFinite(n) && v !== null && v !== '' ? Math.max(0, Math.min(2, n)) : BLEND_DEFAULT;
}

/**
 * A chain helper: `count` bones from `from` to `to` (a tail, a neck, a leg), named name1..nameN, the
 * first one parented to `parent`. `points` (2 or more joints) replaces from/to/count for a bent
 * chain. The last bone's tail is `to` (or the last point), so a 3-bone tail ends at the tip.
 * @param {{name: string, parent?: string | null, from?: number[], to?: number[], count?: number, points?: number[][]}} c
 * @returns {{bones: BoneIn[]} | {error: string}}
 */
export function chainBones(c) {
	const base = String(c?.name ?? '');
	if (!NAME_RE.test(base + '1')) return { error: 'chain name "' + base.slice(0, 40) + '": letters, digits and _ (start with a letter)' };
	/** @type {number[][]} */
	let pts;
	if (Array.isArray(c.points)) {
		if (c.points.length < 2 || c.points.length > MAX_CHAIN + 1 || !c.points.every(finite3)) return { error: 'chain ' + base + ': points = 2 to ' + (MAX_CHAIN + 1) + ' joints, each [x, y, z]' };
		pts = c.points.map((p) => [...p]);
	} else {
		if (!finite3(c.from) || !finite3(c.to)) return { error: 'chain ' + base + ': from and to = [x, y, z] (or points)' };
		const n = Math.max(1, Math.min(MAX_CHAIN, Math.round(Number(c.count ?? 3)) || 3));
		const from = /** @type {number[]} */ (c.from),
			to = /** @type {number[]} */ (c.to);
		pts = [];
		for (let i = 0; i <= n; i++) pts.push(add(from, scale(sub(to, from), i / n)));
	}
	/** @type {BoneIn[]} */
	const bones = [];
	for (let i = 0; i < pts.length - 1; i++)
		bones.push({ name: base + (i + 1), parent: i === 0 ? (c.parent ?? null) : base + i, head: pts[i], tail: pts[i + 1] });
	return { bones };
}

/**
 * The bone list of one call: `bones` plus every `chains` entry expanded.
 * @param {any} args @returns {{bones: BoneIn[]} | {error: string}}
 */
export function boneListOf(args) {
	/** @type {BoneIn[]} */
	const list = Array.isArray(args?.bones) ? [...args.bones] : [];
	for (const c of Array.isArray(args?.chains) ? args.chains : []) {
		const r = chainBones(c);
		if ('error' in r) return r;
		list.push(...r.bones);
	}
	return { bones: list };
}

/**
 * Check + order a bone list: unique names, parents that exist, no loop, at most MAX_BONES. The
 * result is parent-before-child, with a tail for every bone (given; else the one child's head; else
 * the child whose name shares the longest prefix; a leaf continues its parent's direction for 60 %
 * of that bone's length).
 * @param {BoneIn[]} list @returns {{bones: Bone[]} | {error: string}}
 */
export function normalizeBones(list) {
	if (!Array.isArray(list) || !list.length) return { error: 'bones: a list of {name, parent, head: [x, y, z]} (or chains)' };
	if (list.length > MAX_BONES) return { error: 'bones: at most ' + MAX_BONES + ' (got ' + list.length + ')' };
	/** @type {Map<string, BoneIn>} */
	const byName = new Map();
	for (const b of list) {
		const name = String(b?.name ?? '');
		if (!NAME_RE.test(name)) return { error: 'bone name "' + name.slice(0, 40) + '": letters, digits and _ (start with a letter, at most 48)' };
		if (byName.has(name)) return { error: 'bone "' + name + '" is listed twice' };
		if (!finite3(b.head)) return { error: 'bone "' + name + '": head = [x, y, z]' };
		if (b.tail !== undefined && b.tail !== null && !finite3(b.tail)) return { error: 'bone "' + name + '": tail = [x, y, z]' };
		byName.set(name, b);
	}
	const parentOf = (/** @type {BoneIn} */ b) => (b.parent === undefined || b.parent === null || b.parent === '' ? null : String(b.parent));
	for (const b of list) {
		const p = parentOf(b);
		if (p !== null && !byName.has(p)) return { error: 'bone "' + b.name + '": no parent "' + p.slice(0, 40) + '"' };
	}
	// parent-first order (a loop never reaches a root, so its bones are never placed)
	/** @type {BoneIn[]} */
	const ordered = [];
	const placed = new Set();
	for (let pass = 0; ordered.length < list.length && pass <= list.length; pass++) {
		for (const b of list) {
			if (placed.has(b.name)) continue;
			const p = parentOf(b);
			if (p === null || placed.has(p)) {
				ordered.push(b);
				placed.add(b.name);
			}
		}
	}
	if (ordered.length < list.length) return { error: 'bones: the parents make a loop' };
	const index = new Map(ordered.map((b, i) => [b.name, i]));
	/** @type {Bone[]} */
	const bones = ordered.map((b) => {
		const p = parentOf(b);
		return { name: b.name, parent: p === null ? -1 : /** @type {number} */ (index.get(p)), head: [...b.head], tail: b.tail ? [...b.tail] : [] };
	});
	const prefix = (/** @type {string} */ a, /** @type {string} */ b) => {
		let i = 0;
		while (i < a.length && a[i] === b[i]) i++;
		return i;
	};
	for (let i = 0; i < bones.length; i++) {
		const b = bones[i];
		if (b.tail.length) continue;
		const kids = bones.filter((k) => k.parent === i);
		if (kids.length === 1) b.tail = [...kids[0].head];
		else if (kids.length > 1) b.tail = [...kids.slice().sort((x, y) => prefix(y.name, b.name) - prefix(x.name, b.name))[0].head];
		else if (b.parent >= 0) b.tail = add(b.head, scale(sub(b.head, bones[b.parent].head), 0.6));
		else b.tail = [...b.head];
	}
	return { bones };
}

/** local rest positions: head minus the parent's head (identity rest rotations) @param {Bone[]} bones */
export function restLocals(bones) {
	return bones.map((b) => (b.parent >= 0 ? sub(b.head, bones[b.parent].head) : [...b.head]));
}

/**
 * Which bones a PART (one mesh of an object made of separate meshes) may follow: the bones whose
 * segment passes through the part's bounds grown by `grow` x its size. None = every bone.
 * @param {{min: number[], max: number[]}} box @param {Bone[]} bones @param {number} [grow]
 * @returns {number[]}
 */
export function bonesInBox(box, bones, grow = 0.15) {
	const size = sub(box.max, box.min);
	const g = Math.max(size[0], size[1], size[2]) * grow;
	const lo = box.min.map((v) => v - g),
		hi = box.max.map((v) => v + g);
	/** @type {number[]} */
	const out = [];
	for (let i = 0; i < bones.length; i++) {
		const { head, tail } = bones[i];
		for (let s = 0; s <= 8; s++) {
			const q = add(head, scale(sub(tail, head), s / 8));
			if (q.every((v, c) => v >= lo[c] && v <= hi[c])) {
				out.push(i);
				break;
			}
		}
	}
	return out;
}

/** mean edge length of a triangle list (what one diffusion step travels) @param {ArrayLike<number>} p @param {ArrayLike<number> | null} index */
function meanEdge(p, index) {
	const tris = index ? index.length / 3 : p.length / 9;
	let sum = 0,
		n = 0;
	const at = (/** @type {number} */ i) => (index ? index[i] : i) * 3;
	for (let t = 0; t < tris; t++) {
		for (let e = 0; e < 3; e++) {
			const a = at(t * 3 + e),
				b = at(t * 3 + ((e + 1) % 3));
			sum += Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]);
			n++;
		}
	}
	return n ? sum / n : 0;
}

/**
 * How many diffusion steps make a joint `blend` x (a typical bone length) wide on THIS mesh: one
 * step spreads about one edge x sqrt(rate), so a low-poly leg (edges as long as its joints are
 * wide) gets none and bends at the joint ring, and a dense mesh gets the soft band it needs.
 * @param {number} blend @param {number} boneLength @param {number} edge @param {number} [rate]
 */
export function blendSteps(blend, boneLength, edge, rate = 0.5) {
	if (!(edge > 0) || !(boneLength > 0) || !(blend > 0)) return 0;
	const reach = (blend * boneLength) / edge;
	return Math.max(0, Math.min(24, Math.round((reach * reach) / rate)));
}

/**
 * One part's skin weights: weightsCore.heatWeights over the bones it may follow.
 * @param {{positions: Float32Array, index: Uint32Array | Uint16Array | null}} mesh in the space of the bone heads
 * @param {Bone[]} bones @param {{blend?: number, allowed?: number[] | null}} [opts] allowed = bone indices (null / empty = all)
 * @returns {{skinIndex: Uint16Array, skinWeight: Float32Array, perBone: number[], steps: number}}
 *   perBone = how many vertices each bone leads (its largest weight), for the report
 */
export function partWeights(mesh, bones, opts = {}) {
	const allow = opts.allowed && opts.allowed.length ? new Set(opts.allowed) : null;
	const segs = bones.map((b, i) => (!allow || allow.has(i) ? { head: b.head, tail: b.tail } : null));
	const used = bones.filter((_, i) => segs[i]);
	const lengths = used.map((b) => len(sub(b.tail, b.head))).sort((a, b) => a - b);
	const typical = lengths.length ? lengths[Math.floor(lengths.length / 2)] : 0;
	const steps = blendSteps(clampBlend(opts.blend), typical, meanEdge(mesh.positions, mesh.index));
	// a bone this part may not follow is passed as null (heatWeights' own rule for a bone that must not deform)
	const w = heatWeights(mesh, /** @type {any} */ (segs), { steps });
	const n = mesh.positions.length / 3;
	const perBone = bones.map(() => 0);
	const first = segs.findIndex(Boolean);
	for (let v = 0; v < n; v++) {
		let best = 0;
		for (let k = 1; k < 4; k++) if (w.weights[v * 4 + k] > w.weights[v * 4 + best]) best = k;
		// a vertex heatWeights left without a bone (it had none to be near) follows the part's first bone
		if (!(w.weights[v * 4 + best] > 0) || !segs[w.joints[v * 4 + best]]) {
			w.joints[v * 4] = first;
			w.weights[v * 4] = 1;
			w.weights[v * 4 + 1] = w.weights[v * 4 + 2] = w.weights[v * 4 + 3] = 0;
			best = 0;
		}
		perBone[w.joints[v * 4 + best]]++;
	}
	return { skinIndex: w.joints, skinWeight: w.weights, perBone, steps };
}

const r4 = (/** @type {number} */ n) => Math.round(n * 1e4) / 1e4;

/** the saved row for a rig the tool built @param {Bone[]} bones @param {number} blend */
export function builtBonesRow(bones, blend) {
	return {
		v: BUILT_BONES_VERSION,
		blend: clampBlend(blend),
		bones: bones.map((b) => ({ name: b.name, parent: b.parent >= 0 ? bones[b.parent].name : null, head: b.head.map(r4), tail: b.tail.map(r4) }))
	};
}

/**
 * Read a saved `userData.builtBones` row. A row from a newer app is KEPT as it is (`newer: true`,
 * `raw` untouched) and never rewritten here; a row that is not one reads as null.
 * @param {any} raw
 * @returns {{v: number, newer: boolean, blend: number, bones: BoneRow[], raw: any} | null}
 */
export function readBuiltBones(raw) {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const v = Number(raw.v);
	if (!Number.isInteger(v) || v < 1) return null;
	if (v > BUILT_BONES_VERSION) return { v, newer: true, blend: BLEND_DEFAULT, bones: [], raw };
	/** @type {BoneRow[]} */
	const bones = [];
	for (const b of Array.isArray(raw.bones) ? raw.bones.slice(0, MAX_BONES) : []) {
		if (!b || !NAME_RE.test(String(b.name ?? '')) || !finite3(b.head)) continue;
		bones.push({ name: b.name, parent: typeof b.parent === 'string' && b.parent ? b.parent : null, head: [...b.head], tail: finite3(b.tail) ? [...b.tail] : [...b.head] });
	}
	return { v, newer: false, blend: clampBlend(raw.blend), bones, raw };
}
