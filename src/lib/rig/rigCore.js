// 96 B1/B2 (PROTOTYPE) — BONES BY TOOL, the PURE half: a bone list an agent wrote (names, parents,
// heads in the object's own space) checked and normalised, chain helpers (a tail, a neck, a leg),
// and AUTOMATIC SKIN WEIGHTS by distance to each bone's segment with a soft blend at the joints
// (max 4 influences, normalised). No three.js scene objects here, so the unit suite runs it in node.
//
// Rest pose = bone HEADS only, every rest rotation identity. A bone's local position is its head
// minus its parent's head. That keeps the tool shape tiny for an agent (no orientations to get
// right) and makes IK / scripts work in the object's axes ("+y is up, +z is the fox's nose").

export const MAX_BONES = 64;
export const MAX_INFLUENCES = 4;
const NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,47}$/;

/**
 * @typedef {{name: string, parent?: string | null, head: number[], tail?: number[]}} BoneIn
 * @typedef {{name: string, parent: number, head: number[], tail: number[]}} Bone   parent = index or -1
 */

const finite3 = (/** @type {any} */ v) => Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Number.isFinite(x));
const sub = (/** @type {number[]} */ a, /** @type {number[]} */ b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (/** @type {number[]} */ a, /** @type {number[]} */ b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (/** @type {number[]} */ a, /** @type {number} */ s) => [a[0] * s, a[1] * s, a[2] * s];
const len = (/** @type {number[]} */ a) => Math.hypot(a[0], a[1], a[2]);

/**
 * A chain helper: `count` bones from `from` to `to` (a tail, a neck, a leg), named name1..nameN, the
 * first one parented to `parent`. `points` (≥ 2 heads) replaces from/to/count for a bent chain.
 * The last bone's tail is `to` (or the last point), so a 3-bone tail ends at the tip.
 * @param {{name: string, parent?: string | null, from?: number[], to?: number[], count?: number, points?: number[][]}} c
 * @returns {{bones: BoneIn[]} | {error: string}}
 */
export function chainBones(c) {
	const base = String(c?.name ?? '');
	if (!NAME_RE.test(base + '1')) return { error: 'chain name: letters, digits and _ (start with a letter)' };
	/** @type {number[][]} */
	let pts;
	if (Array.isArray(c.points)) {
		if (c.points.length < 2 || !c.points.every(finite3)) return { error: 'chain ' + base + ': points = 2 or more [x, y, z]' };
		pts = c.points.map((p) => [...p]);
	} else {
		if (!finite3(c.from) || !finite3(c.to)) return { error: 'chain ' + base + ': from and to = [x, y, z]' };
		const n = Math.max(1, Math.min(16, Math.round(Number(c.count ?? 3))));
		const from = /** @type {number[]} */ (c.from), to = /** @type {number[]} */ (c.to);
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
 * Check + order a bone list: unique names, parents that exist, no cycles, ≤ MAX_BONES. Output is
 * parent-before-child, with a tail for every bone (given; else the one child's head; else the child
 * whose name shares the longest prefix; a leaf continues its parent's direction for 60 % of its length).
 * @param {BoneIn[]} list @returns {{bones: Bone[]} | {error: string}}
 */
export function normalizeBones(list) {
	if (!Array.isArray(list) || !list.length) return { error: 'bones: a list of {name, parent, head: [x, y, z]}' };
	if (list.length > MAX_BONES) return { error: 'bones: at most ' + MAX_BONES };
	const byName = new Map();
	for (const b of list) {
		const name = String(b?.name ?? '');
		if (!NAME_RE.test(name)) return { error: 'bone name "' + name.slice(0, 40) + '": letters, digits and _ (start with a letter, ≤ 48)' };
		if (byName.has(name)) return { error: 'bone "' + name + '" is listed twice' };
		if (!finite3(b.head)) return { error: 'bone "' + name + '": head = [x, y, z] in the object\'s own space' };
		if (b.tail !== undefined && !finite3(b.tail)) return { error: 'bone "' + name + '": tail = [x, y, z]' };
		byName.set(name, b);
	}
	for (const b of list) if (b.parent != null && b.parent !== '' && !byName.has(String(b.parent))) return { error: 'bone "' + b.name + '": no parent "' + b.parent + '"' };
	// parent-first order (a cycle never reaches a root)
	/** @type {BoneIn[]} */
	const ordered = [];
	const placed = new Set();
	let guard = 0;
	while (ordered.length < list.length && guard++ <= list.length) {
		for (const b of list) {
			if (placed.has(b.name)) continue;
			const p = b.parent == null || b.parent === '' ? null : String(b.parent);
			if (p === null || placed.has(p)) {
				ordered.push(b);
				placed.add(b.name);
			}
		}
	}
	if (ordered.length < list.length) return { error: 'bones: the parents make a loop' };
	const index = new Map(ordered.map((b, i) => [b.name, i]));
	/** @type {Bone[]} */
	const bones = ordered.map((b) => ({
		name: b.name,
		parent: b.parent == null || b.parent === '' ? -1 : /** @type {number} */ (index.get(String(b.parent))),
		head: [...b.head],
		tail: b.tail ? [...b.tail] : []
	}));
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
		else if (b.parent >= 0) {
			const ph = bones[b.parent].head;
			const d = sub(b.head, ph);
			b.tail = add(b.head, scale(d, 0.6));
		} else b.tail = [...b.head];
	}
	return { bones };
}

/** squared distance from p to segment a-b, and the 0..1 place along it */
function segDist(/** @type {number[]} */ p, /** @type {number[]} */ a, /** @type {number[]} */ b) {
	const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
	const apx = p[0] - a[0], apy = p[1] - a[1], apz = p[2] - a[2];
	const l2 = abx * abx + aby * aby + abz * abz;
	const t = l2 > 1e-12 ? Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / l2)) : 0;
	const dx = apx - abx * t, dy = apy - aby * t, dz = apz - abz * t;
	return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * B2: automatic weights. For each vertex, the distance to every bone segment; the nearest bone gets
 * 1, every other bone `exp(-((d - dmin) / band)^2)` where band = blend × the nearest bone's length
 * (a soft joint whose width follows the bone size); the 4 largest are kept and normalised; tiny
 * ones (< 2 %) dropped. `allowed` (optional, per vertex) limits a vertex to some bones — the "this
 * part only follows these bones" rule for models made of separate parts.
 * @param {ArrayLike<number>} positions xyz × n, in the same space as the bone heads
 * @param {Bone[]} bones @param {{blend?: number, allowed?: (vertex: number) => number[] | null}} [opts]
 * @returns {{skinIndex: Uint16Array, skinWeight: Float32Array, perBone: number[]}}
 *   perBone = how many vertices each bone leads (its largest weight), for the report
 */
export function autoWeights(positions, bones, opts = {}) {
	const n = Math.floor(positions.length / 3);
	const blend = Math.max(0.02, Math.min(2, Number(opts.blend ?? 0.2)));
	const lengths = bones.map((b) => Math.max(1e-4, len(sub(b.tail, b.head))));
	const skinIndex = new Uint16Array(n * 4);
	const skinWeight = new Float32Array(n * 4);
	const perBone = bones.map(() => 0);
	const all = bones.map((_, i) => i);
	const d = new Float64Array(bones.length);
	const p = [0, 0, 0];
	for (let v = 0; v < n; v++) {
		p[0] = positions[v * 3];
		p[1] = positions[v * 3 + 1];
		p[2] = positions[v * 3 + 2];
		const cand = opts.allowed?.(v) ?? all;
		const use = cand.length ? cand : all;
		let best = use[0];
		for (const i of use) {
			d[i] = segDist(p, bones[i].head, bones[i].tail);
			if (d[i] < d[best]) best = i;
		}
		const band = blend * lengths[best];
		/** @type {[number, number][]} */
		const w = [];
		for (const i of use) {
			const x = (d[i] - d[best]) / band;
			const wi = i === best ? 1 : Math.exp(-x * x);
			if (wi > 0.02) w.push([i, wi]);
		}
		w.sort((a, b) => b[1] - a[1]);
		const top = w.slice(0, MAX_INFLUENCES);
		const sum = top.reduce((s, [, x]) => s + x, 0) || 1;
		top.forEach(([i, x], k) => {
			skinIndex[v * 4 + k] = i;
			skinWeight[v * 4 + k] = x / sum;
		});
		perBone[top[0][0]]++;
	}
	return { skinIndex, skinWeight, perBone };
}

/**
 * Which bones a PART (one mesh of a model made of separate meshes) may follow: the bones whose
 * segment passes through the part's bounds grown by `grow` × its size. None = every bone.
 * @param {{min: number[], max: number[]}} box @param {Bone[]} bones @param {number} [grow]
 * @returns {number[]}
 */
export function bonesInBox(box, bones, grow = 0.15) {
	const size = sub(box.max, box.min);
	const g = Math.max(size[0], size[1], size[2]) * grow;
	const lo = box.min.map((v) => v - g), hi = box.max.map((v) => v + g);
	const out = [];
	for (let i = 0; i < bones.length; i++) {
		const { head, tail } = bones[i];
		// sample the segment: cheap and enough for a prototype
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

/** local rest positions: head minus the parent's head (identity rest rotations) @param {Bone[]} bones */
export function restLocals(bones) {
	return bones.map((b) => (b.parent >= 0 ? sub(b.head, bones[b.parent].head) : [...b.head]));
}
