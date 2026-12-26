// A COAT BY RULE (pure, lazy): how long an animal's fur is and which way it lies, worked out from its skeleton at rest. It makes the same four
// numbers a point as a painted `_fur` (furCore.js), so nothing else has to know. Every screen works it out from the
// record (`rule`, `areas`), so it is never sent or saved. No animal's own measures are in here: all of it is said in
// shares of a leg, a tail, an ear or the head.

import { weld } from './coatCore.js';
import { AREAS, usual } from './furCore.js';

/** @typedef {{ name: string, parent: number, at: number[], half?: number }} Bone at = its joint at rest, in the mesh's own space;
 * half = a helper that turns with bone `half` (rig/halfLive.js): its skin counts as that bone's, and it is no bone of its own */
/** @typedef {{ at: number[], radius: number }} Eye */
/** bones of one leg or tail that count: every point is measured against each of them */
const LINKS = 64;
/** what else is said of each point: lock = hairs draw into locks | close = short hairs, but many | hair = the way (3) and the length, in the mesh's own
 * units, of long hair on top of the coat: a mane, a forelock, a horse's tail; null without any
 * @typedef {{ lock: Float32Array, close: Float32Array, hair: Float32Array | null, tone: number }} Parts tone = the point whose colour the long hair has, the middle of the tail: a mane is the tail's colour */

/** what a bone belongs to, by its name @param {string} name */
export function roleOf(name) {
	const n = name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
	if (/ear(?!th)/.test(n) && !/fore ?arm/.test(n)) return 'ear';
	if (/tail/.test(n)) return 'tail';
	if (/jaw|chin|mouth/.test(n)) return 'jaw';
	if (/head|skull|muzzle|snout/.test(n)) return 'head';
	if (/neck/.test(n)) return 'neck';
	if (/toe|paw|hoof/.test(n)) return 'toe';
	if (/upper|lower|foot|thigh|shin|calf|knee|elbow|leg|arm|hock|wrist|ankle|shoulder/.test(n)) return 'leg';
	return 'body';
}

const dot = (/** @type {ArrayLike<number>} */ a, /** @type {ArrayLike<number>} */ b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (/** @type {ArrayLike<number>} */ a, /** @type {ArrayLike<number>} */ b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mix = (/** @type {number[]} */ a, /** @type {number} */ s, /** @type {number[]} */ b, /** @type {number} */ t) => [a[0] * s + b[0] * t, a[1] * s + b[1] * t, a[2] * s + b[2] * t];
const unit = (/** @type {number[]} */ a) => {
	const l = Math.hypot(a[0], a[1], a[2]);
	return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};
const cross = (/** @type {number[]} */ a, /** @type {number[]} */ b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const step = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ x) => {
	const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
	return t * t * (3 - 2 * t);
};
/** a curve through points [x, y] in order of x @param {number[][]} c @param {number} x */
const curve = (c, x) => {
	if (x <= c[0][0]) return c[0][1];
	for (let i = 1; i < c.length; i++) if (x <= c[i][0]) return c[i - 1][1] + ((c[i][1] - c[i - 1][1]) * (x - c[i - 1][0])) / (c[i][0] - c[i - 1][0]);
	return c[c.length - 1][1];
};

/** soft lumps over a place, -1 to 1 @param {number} x @param {number} y @param {number} z */
const lumps = (x, y, z) => (Math.sin(x * 1.7 + 2 * Math.sin(y * 1.3)) + Math.sin(y * 2.1 + z * 1.9 + 1.5 * Math.sin(x * 0.9 + z))) / 2;

/** THE LENGTHS, in shares of the record's own: along each part from where it starts to its tip. The one table to tune. */
export const COAT = Object.freeze({
	back: 0.43, belly: 0.46, chest: 0.62, neck: 0.5,
	/** how much longer the fold before the thigh is: it hangs over the thin skin there */ flank: 0.46,
	/** and the same along the whole lower edge of the body: or its underside shows as a bare slab in the shade */ hem: 0.42,
	/** a ruff is layered: this much longer here and shorter there */ layers: 0.22,
	/** hip or shoulder to toe */ leg: [[0, 0.42], [0.2, 0.38], [0.4, 0.29], [0.6, 0.25], [0.8, 0.19], [0.92, 0.14], [1, 0.09]],
	/** more behind the thigh */ feather: 0.16,
	tail: [[0, 0.47], [0.12, 0.61], [0.35, 0.83], [0.7, 0.86], [0.9, 0.7], [1, 0.48]],
	/** skull to nose */ head: [[0, 0.29], [0.15, 0.2], [0.3, 0.13], [0.5, 0.085], [0.75, 0.055], [1, 0.035]],
	/** the ruff, hanging back and down behind the jaw */ cheek: 0.5,
	ear: [[0, 0.14], [0.25, 0.07], [1, 0.055]], inner: [[0, 0.34], [0.35, 0.16], [0.7, 0.07], [1, 0.035]],
	/** long hair, in shares of how tall the legs are: withers to poll, over the forehead, the tail from root to tip */ mane: [[0, 0.24], [0.3, 0.42], [1, 0.4]], forelock: 0.3, switch: /* they all end near the hocks, or it hangs in tiers */ [[0, 0.66], [0.4, 0.5], [1, 0.34]]
});

/** @param {{ position: Float32Array, normal: Float32Array, index: ArrayLike<number> | null, skinIndex: ArrayLike<number>, skinWeight: ArrayLike<number>,
 * bones: Bone[], eyes?: Eye[], areas?: Record<string, number> | null, parts?: Parts | null }} o parts = filled in here when given
 * @returns {Float32Array | null} four a point as `_fur`, or null: no four legs and a head to go by */
export function coatByRule({ position, normal, index, skinIndex, skinWeight, bones, eyes = [], areas = null, parts = null }) {
	const n = position.length / 3;
	const real = (/** @type {number} */ i) => bones[i]?.half ?? i;
	const role = bones.map((b) => (b.half === undefined ? roleOf(b.name) : ''));
	// what is named as nothing takes after what it hangs on, past the body
	for (let i = 0; i < bones.length; i++) if (role[i] === 'body' && bones[i].parent >= 0 && bones[i].parent < i && ['head', 'ear', 'tail'].includes(role[bones[i].parent])) role[i] = role[bones[i].parent];
	const first = (/** @type {string} */ r) => role.findIndex((x, i) => x === r && (bones[i].parent < 0 || role[bones[i].parent] !== r));
	const head = first('head');
	const kids = bones.map((_, i) => bones.flatMap((b, j) => (b.parent === i && b.half === undefined ? [j] : [])));
	// a leg that names no toe ends in its last bone
	const toes = role.flatMap((r, i) => (r === 'toe' || (r === 'leg' && !kids[i].some((k) => role[k] === 'leg' || role[k] === 'toe')) ? [i] : []));
	if (head < 0 || !toes.length) return null;

	// THE ANIMAL'S OWN AXES: up from its feet, forward to its head
	const mean = (/** @type {number[]} */ l) => l.reduce((s, i) => mix(s, 1, bones[i].at, 1 / l.length), [0, 0, 0]);
	const feet = mean(toes);
	const tops = role.flatMap((r, i) => (r === 'leg' && bones[i].parent >= 0 && role[bones[i].parent] !== 'leg' ? [i] : []));
	if (!tops.length) return null;
	const trunk = mean(tops);
	let up = unit(sub(trunk, feet));
	const tail0 = first('tail');
	const ahead = sub(bones[head].at, tail0 >= 0 ? bones[tail0].at : trunk);
	const side = unit(cross(up, ahead));
	// legs lean: up is square to the line between the front and the back feet
	const [front, back] = [toes.filter((i) => dot(sub(bones[i].at, feet), ahead) > 0), toes.filter((i) => dot(sub(bones[i].at, feet), ahead) <= 0)];
	const ground = front.length && back.length ? sub(mean(front), mean(back)) : ahead;
	const fwd = unit(mix(ground, 1, side, -dot(ground, side)));
	up = cross(fwd, side);
	const tall = dot(sub(trunk, feet), up);
	if (!(tall > 1e-6)) return null;

	// how far each bone reaches past its joint: a tip has no joint of its own
	const heavy = new Int32Array(n);
	for (let i = 0; i < n; i++) {
		let b = 0;
		for (let k = 1; k < 4; k++) if (skinWeight[i * 4 + k] > skinWeight[i * 4 + b]) b = k;
		heavy[i] = real(skinIndex[i * 4 + b]);
	}
	/** @param {number} b @param {number[]} way @param {(r: string) => boolean} [mine] */
	const reach = (b, way, mine) => {
		let far = 0;
		for (let i = 0; i < n; i++) if (mine ? mine(role[heavy[i]]) : heavy[i] === b) far = Math.max(far, dot(sub(position.subarray(i * 3, i * 3 + 3), bones[b].at), way));
		return far;
	};

	/** each chain (leg, tail, ear) as a line from its root to its tip @type {Map<number, { pts: number[][], sum: number[], total: number, role: string, rear: boolean }>} */
	const line = new Map();
	role.forEach((r, i) => {
		if (!['leg', 'tail', 'ear'].includes(r) || (bones[i].parent >= 0 && role[bones[i].parent] === r)) return;
		const pts = [bones[i].at];
		let b = i;
		const chain = [i];
		for (;;) {
			const next = kids[b].find((k) => role[k] === r || (r === 'leg' && role[k] === 'toe'));
			if (next === undefined || chain.length >= LINKS) break;
			pts.push(bones[(b = next)].at);
			chain.push(b);
		}
		const from = pts.length > 1 ? pts[pts.length - 2] : null;
		let way = from ? unit(sub(bones[b].at, from)) : up;
		if (r === 'ear' && !from) {
			// an ear is one bone: its tip is the point farthest from the skull
			let far = 0;
			let tip = mix(bones[i].at, 1, up, tall * 0.2);
			for (let v = 0; v < n; v++) if (heavy[v] === i) {
				const p = position.subarray(v * 3, v * 3 + 3);
				const d = Math.hypot(...sub(p, bones[head].at));
				if (d > far) [far, tip] = [d, Array.from(p)];
			}
			way = unit(sub(tip, bones[i].at));
		}
		if (r === 'leg') way = mix(up, -1, way, 0);
		const more = reach(b, way);
		if (more > 1e-6) pts.push(mix(bones[b].at, 1, way, more));
		const sum = [0];
		for (let k = 1; k < pts.length; k++) sum.push(sum[k - 1] + Math.hypot(...sub(pts[k], pts[k - 1])));
		const it = { pts, sum, total: sum[sum.length - 1] || 1, role: r, rear: dot(sub(bones[i].at, trunk), fwd) < 0 };
		for (const c of chain) line.set(c, it);
	});
	/** the place on a line next to a point: how far along it and which way it goes there */
	const along = (/** @type {{ pts: number[][], sum: number[], total: number }} */ l, /** @type {ArrayLike<number>} */ p) => {
		let best = Infinity;
		let t = 0;
		const way = [0, 0, 0];
		const near = [];
		for (let k = 1; k < l.pts.length; k++) {
			const d = sub(l.pts[k], l.pts[k - 1]);
			const m = dot(d, d) || 1;
			const q = Math.min(1, Math.max(0, dot(sub(p, l.pts[k - 1]), d) / m));
			const e = Math.hypot(...sub(p, mix(l.pts[k - 1], 1, d, q)));
			near.push([e, ...unit(d)]);
			if (e < best) [best, t] = [e, (l.sum[k - 1] + q * Math.sqrt(m)) / l.total];
		}
		// round a joint the way turns softly
		for (const [e, x, y, z] of near) {
			const w = 1 / (0.02 * l.total + e) ** 4;
			for (const [k, v] of [x, y, z].entries()) way[k] += v * w;
		}
		return { t, way: unit(way), off: best };
	};

	// THE HEAD: from the skull to the nose
	// a muzzle without a bone of its own often hangs on the jaw: without it the foremost point of the head is a brow
	const jawed = reach(head, fwd, (r) => r === 'jaw') > reach(head, fwd, (r) => r === 'head') * 1.05;
	const isHead = (/** @type {string} */ r) => r === 'head' || (jawed && r === 'jaw');
	const nose = (() => {
		const far = reach(head, fwd, isHead);
		let s = [0, 0, 0];
		let m = 0;
		for (let i = 0; i < n; i++) if (isHead(role[heavy[i]])) {
			const p = Array.from(position.subarray(i * 3, i * 3 + 3));
			if (dot(sub(p, bones[head].at), fwd) > far * 0.96) [s, m] = [mix(s, 1, p, 1), m + 1];
		}
		return m ? mix(s, 1 / m, s, 0) : mix(bones[head].at, 1, fwd, far);
	})();
	const skull = Math.hypot(...sub(nose, bones[head].at)) || tall * 0.4;
	const inside = mix(nose, 1, fwd, -0.12 * skull);
	const muzzle = unit(sub(nose, bones[head].at));
	const eyeAt = eyes.filter((e) => Math.hypot(...sub(e.at, bones[head].at)) < skull * 1.3);
	const hinds = [...new Set(line.values())].filter((l) => l.role === 'leg' && l.rear).slice(0, 8).map((l) => l.pts[0]);
	const area = (/** @type {string} */ k) => (typeof areas?.[k] === 'number' && Number.isFinite(areas[k]) ? Math.min(2, Math.max(0, areas[k])) : usual(k));
	const of = Object.fromEntries(AREAS.map((k) => [k, area(k)]));

	const out = new Float32Array(n * 4);
	if (parts) parts.hair = of.mane > 0 ? new Float32Array(n * 4) : null;
	const crest = [...new Set(role.flatMap((r, i) => (r === 'neck' ? [i] : [])))].map((i) => bones[i].at);
	let middle = Infinity;
	const withers = crest[0] ?? trunk;
	const nape = unit(sub(bones[head].at, withers));
	/** how far up the neck a point is, 0 at the withers, 1 at the skull */
	const upNeck = (/** @type {ArrayLike<number>} */ p) => dot(sub(p, withers), nape) / neckLong;
	const neckLong = Math.hypot(...sub(bones[head].at, withers)) || tall;
	for (let i = 0; i < n; i++) {
		const p = position.subarray(i * 3, i * 3 + 3);
		const m = [normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]];
		const down = -dot(m, up);
		let len = 0;
		let sum = 0;
		let lock = 0;
		let close = 0;
		let way = [0, 0, 0];
		const sided = dot(sub(p, trunk), side) < 0 ? -1 : 1;
		for (let k = 0; k < 4; k++) {
			const w = skinWeight[i * 4 + k];
			if (!(w > 0)) continue;
			const b = real(skinIndex[i * 4 + k]);
			const r = role[b] ?? 'body';
			let l = 0;
			let d = [0, 0, 0];
			if (r === 'head' || r === 'jaw') {
				const x = Math.min(1, Math.max(0, dot(sub(p, bones[head].at), muzzle) / skull));
				// the ruff: from under the ears down, behind the corner of the mouth; none on the crown
				const low = step(0.2, -0.05, dot(sub(p, bones[head].at), up) / skull);
				const cheek = low * step(0.5, 0.2, x) * step(0.05, 0.4, Math.abs(dot(m, side)));
				l = (curve(COAT.head, x) + COAT.cheek * cheek) * of.face;
				d = unit(sub(p, inside));
				d = mix(d, 1, fwd, -0.35);
				const back = step(0.22, 0.02, x); // behind the ears it lies as the neck does: away from the skull is straight out there
				d = mix(unit(d), 1 - back, mix(fwd, -0.8, up, -0.72), back);
				d = mix(d, 1, mix(up, -0.75, side, 0.15 * sided), cheek);
				close += w * 0.6; // few broad short hairs read as scales
				for (const e of eyeAt) {
					const g = sub(p, e.at);
					const c = Math.hypot(...g) / e.radius;
					d = mix(d, 1, unit(g), 1.1 * step(2.6, 1.1, c));
					l *= 1 - 0.55 * step(2.6, 1.3, c);
				}
			} else if (r === 'ear') {
				const at = line.get(b);
				if (!at) continue;
				const { t } = along(at, p);
				const tip = unit(sub(at.pts[at.pts.length - 1], at.pts[0]));
				// the open side of an ear looks forward and out
				const open = unit(mix(fwd, 0.8, side, 0.6 * sided));
				const inner = step(0.1, 0.6, dot(m, open)) * step(0.02, 0.2, t);
				l = (curve(COAT.ear, t) * (1 - inner) + curve(COAT.inner, t) * inner) * of.ears;
				d = mix(tip, 1, open, inner * 0.35);
			} else if (r === 'tail') {
				const at = line.get(b);
				if (!at) continue;
				const { t, way: go } = along(at, p);
				l = curve(COAT.tail, t) * of.tail;
				lock += w * 0.4;
				d = go;
			} else if (r === 'leg' || r === 'toe') {
				const at = line.get(b) ?? line.get(bones[b].parent);
				if (!at) continue;
				const { t, way: go } = along(at, p);
				const rear = step(0.1, 0.8, -dot(m, fwd));
				l = (curve(COAT.leg, t) + COAT.feather * rear * step(0.75, 0.35, t) * (at.rear ? 1 : 0.35)) * of.legs;
				const paw = step(0.86, 0.95, t);
				// a thigh still lies as the flank does
				const thigh = step(0.34, 0.08, t);
				d = mix(mix(mix(go, 0.35, up, -0.75), 1, fwd, -0.18), 1 - paw, mix(fwd, 1, up, -0.35), paw);
				d = mix(d, 1 - thigh, mix(fwd, -1, up, -0.55), thigh);
				// nothing sticks out from under a paw
				l *= 1 - paw * step(0.2, 0.7, down);
				close += w * step(0.15, 0.45, t);
			} else {
				const chest = r === 'neck' ? step(0.2, 0.8, down * 0.75 + dot(m, fwd) * 0.6) : step(0.45, 0.85, dot(m, fwd) * 0.8 + down * 0.6) * step(0, 0.25, dot(sub(p, trunk), fwd) / tall);
				const under = step(0.35, 0.8, down);
				const layer = 1 + COAT.layers * chest * lumps((dot(sub(p, trunk), fwd) / tall) * 13, (dot(sub(p, trunk), up) / tall) * 13, (dot(sub(p, trunk), side) / tall) * 13);
				l = r === 'neck' ? (COAT.neck + (COAT.chest - COAT.neck) * chest) * of.neck : (COAT.back * of.back) * (1 - under) + COAT.belly * of.belly * under;
				if (r !== 'neck') l += (COAT.chest * of.neck - l) * chest;
				l *= layer;
				if (r === 'neck') l *= 1 - 0.12 * step(0.55, 1, upNeck(p)); // it runs out into the face
				d = r === 'neck' ? mix(fwd, -0.8, up, -0.72) : mix(fwd, -1, up, -0.38);
				d = mix(d, 1, mix(fwd, 0.2, up, -1.2), chest);
				lock += w * Math.max(0.4, chest, r === 'neck' ? 0 : step(-0.45, 0.1, down)); // soft tufts all over, locks where it hangs
			}
			if ((r === 'body' || r === 'leg') && hinds.length) {
				// the fold between belly and thigh: longer, and combed down over it
				let fold = 0;
				for (const h of hinds) {
					const g = sub(p, h);
					const [x, y, z] = [dot(g, fwd) / tall, dot(g, up) / tall, dot(g, side) / tall];
					fold = Math.max(fold, step(-0.05, 0.12, x) * step(0.62, 0.34, x) * step(0.16, 0, y) * step(-0.5, -0.3, y) * step(0.45, 0.25, Math.abs(z)));
				}
				const hem = r === 'body' ? step(-0.15, 0.35, down) * step(0.98, 0.7, down) : 0;
				l += Math.max(COAT.flank * fold, COAT.hem * hem) * of.belly;
				d = mix(unit(d), 1, up, -0.7 * Math.max(fold, hem));
				lock += w * fold * (r === 'leg' ? 0.7 : 0);
			}
			len += l * w;
			sum += w;
			way = mix(way, 1, unit(d), w);
		}
		way = sum ? mix(way, 1 / sum, way, 0) : mix(fwd, -1, up, -0.4);
		const q = unit(mix(way, 1, m, -dot(way, m)));
		out.set([q[0], q[1], q[2], sum ? len / sum : COAT.back], i * 4);
		if (!parts) continue;
		parts.lock[i] = Math.min(1, lock);
		parts.close[i] = Math.min(1, close);
		if (!parts.hair) continue;
		// LONG HAIR: a strip along the crest that falls to one side, the forehead's falls forward, a tail's all round
		const r = role[heavy[i]];
		const at = r === 'tail' ? line.get(heavy[i]) : null;
		const thin = Math.abs(dot(sub(p, trunk), side)) / tall;
		if (at) {
			const { t, way: go } = along(at, p);
			if (Math.abs(t - 0.5) < middle) [middle, parts.tone] = [Math.abs(t - 0.5), i];
			parts.hair.set([...unit(mix(go, 0.5, up, -1)), curve(COAT.switch, t) * tall * of.mane], i * 4);
		} else if ((r === 'neck' || r === 'head') && dot(m, up) + (r === 'head' ? 0.4 : -0.5) * dot(m, fwd) > 0.45) {
			const x = dot(sub(p, bones[head].at), muzzle) / skull;
			const t = upNeck(p);
			// from between the ears, running out in a point over the forehead: no straight edge
			if (x > -0.16 && thin < 0.034 * step(0.14, -0.1, x + 0.05 * lumps(p[0] * 40, p[1] * 40, p[2] * 40))) parts.hair.set([...unit(mix(mix(muzzle, 1, side, 0.05), 1, up, 0.16)), COAT.forelock * tall * of.mane], i * 4);
			else if (t > -0.02 && x <= -0.16 && thin < 0.035) parts.hair.set([...unit(mix(mix(side, 1, fwd, -0.15), 1, up, 0.02)) /* up and over, or it sinks into the neck */, curve(COAT.mane, t) * (0.45 + 0.55 * step(0.1, 0.4, -x)) /* shorter to the ears, or its end stands out */ * tall * of.mane], i * 4);
		}
	}
	soften(out, position, normal, index, 9);
	// WHAT STAYS BARE, after the softening, or it would grow in again: the nose, the lids, and loose small pieces (claws, teeth)
	const { island, size } = pieces(position, index);
	const most = size.reduce((a, b) => Math.max(a, b), 0);
	for (let i = 0; i < n; i++) {
		const p = position.subarray(i * 3, i * 3 + 3);
		let keep = size[island[i]] < most * 0.12 ? 0 : 1;
		const g = sub(p, nose);
		const tip = Math.hypot(dot(g, fwd) * 1.1, dot(g, side) * 1.0, dot(g, up) * 1.2) / skull;
		keep *= step(0.055, 0.085, tip);
		for (const e of eyeAt) keep *= step(1.18, 1.4, Math.hypot(...sub(p, e.at)) / e.radius);
		out[i * 4 + 3] = Math.min(1, Math.max(0, out[i * 4 + 3] * keep));
	}
	return out;
}

/** @param {Float32Array} position @param {ArrayLike<number> | null} index @returns {{ island: Int32Array, size: number[] }} the piece of each point, how big each is; a thin one (a whisker) counts by its skin, not by its length */
export function pieces(position, index) {
	const { id, count } = weld(position);
	const up = Int32Array.from({ length: count }, (_, i) => i);
	const top = (/** @type {number} */ i) => {
		while (up[i] !== i) i = up[i] = up[up[i]];
		return i;
	};
	const many = index?.length ?? id.length;
	for (let t = 0; t + 2 < many; t += 3) {
		const a = top(id[index ? index[t] : t]), b = top(id[index ? index[t + 1] : t + 1]), c = top(id[index ? index[t + 2] : t + 2]);
		up[b] = a;
		up[top(c)] = a;
	}
	/** @type {Map<number, number>} */
	const name = new Map();
	/** @type {number[][]} */
	const box = [];
	const island = new Int32Array(id.length);
	for (let i = 0; i < id.length; i++) {
		const r = top(id[i]);
		let k = name.get(r);
		if (k === undefined) {
			name.set(r, (k = box.length));
			box.push([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
		}
		island[i] = k;
		for (let e = 0; e < 3; e++) {
			box[k][e] = Math.min(box[k][e], position[i * 3 + e]);
			box[k][e + 3] = Math.max(box[k][e + 3], position[i * 3 + e]);
		}
	}
	const skin = new Float64Array(box.length);
	for (let t = 0; t + 2 < many; t += 3) {
		const [a, b, c] = [0, 1, 2].map((k) => (index ? index[t + k] : t + k));
		const at = (/** @type {number} */ i) => position.subarray(i * 3, i * 3 + 3);
		skin[island[a]] += Math.hypot(...cross(sub(at(b), at(a)), sub(at(c), at(a)))) / 2;
	}
	return { island, size: box.map((b, k) => Math.min(Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]), 1.8 * Math.sqrt(skin[k]))) };
}

/** where two parts meet the coat turns softly: each point takes after its neighbours a few times
 * @param {Float32Array} coat @param {Float32Array} position @param {Float32Array} normal @param {ArrayLike<number> | null} index @param {number} rounds */
function soften(coat, position, normal, index, rounds) {
	const { id, count } = weld(position);
	const many = index?.length ?? id.length;
	let now = new Float32Array(count * 4);
	const face = new Float32Array(count * 3);
	const seen = new Float32Array(count);
	for (let i = 0; i < id.length; i++) {
		for (let k = 0; k < 4; k++) now[id[i] * 4 + k] += coat[i * 4 + k];
		for (let k = 0; k < 3; k++) face[id[i] * 3 + k] += normal[i * 3 + k];
		seen[id[i]]++;
	}
	for (let i = 0; i < count; i++) for (let k = 0; k < 4; k++) now[i * 4 + k] /= seen[i];
	for (let r = 0; r < rounds; r++) {
		const next = now.slice();
		const w = new Float32Array(count).fill(1);
		for (let t = 0; t + 2 < many; t += 3) {
			const v0 = id[index ? index[t] : t], v1 = id[index ? index[t + 1] : t + 1], v2 = id[index ? index[t + 2] : t + 2];
			for (let e = 0; e < 6; e++) {
				const a = e < 2 ? v0 : e < 4 ? v1 : v2;
				const b = e === 0 || e === 5 ? v1 : e === 1 || e === 3 ? v2 : v0;
				if (a === b) continue;
				for (let k = 0; k < 4; k++) next[a * 4 + k] += now[b * 4 + k] * 0.5;
				w[a] += 0.5;
			}
		}
		for (let i = 0; i < count; i++) for (let k = 0; k < 4; k++) next[i * 4 + k] /= w[i];
		now = next;
	}
	for (let i = 0; i < id.length; i++) {
		const j = id[i];
		const m = unit([face[j * 3], face[j * 3 + 1], face[j * 3 + 2]]);
		const d = [now[j * 4], now[j * 4 + 1], now[j * 4 + 2]];
		const q = unit(mix(d, 1, m, -dot(d, m)));
		coat.set([q[0], q[1], q[2], now[j * 4 + 3]], i * 4);
	}
}

/** Eyes from the parts that are called so: each round piece is one @param {Float32Array} position @param {ArrayLike<number> | null} index @returns {Eye[]} */
export function eyesOf(position, index) {
	const { island, size } = pieces(position, index);
	const most = size.reduce((a, b) => Math.max(a, b), 0);
	return size.flatMap((s, k) => {
		if (s < most * 0.6 || size.length > 64) return [];
		const lo = [Infinity, Infinity, Infinity];
		const hi = [-Infinity, -Infinity, -Infinity];
		for (let i = 0; i < island.length; i++) if (island[i] === k) for (let e = 0; e < 3; e++) {
			lo[e] = Math.min(lo[e], position[i * 3 + e]);
			hi[e] = Math.max(hi[e], position[i * 3 + e]);
		}
		return [{ at: mix(lo, 0.5, hi, 0.5), radius: Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2 }];
	});
}
