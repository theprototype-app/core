// What of the hair is under a round brush on the screen, and a person's brush settings: the pure half of hairBrush.js.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { LIGHTS, SIZES, START, TOOLS, TURN, WHERE } from './hairToolsLayout.js';

const HEX = /^#[0-9a-f]{6}$/;
/** @typedef {{ tool: string, where: string, many: number, strength: number, share: number, from: string, turn: number, mirror: boolean, through: boolean | null, colours: string[], sizes: Record<string, number> }} HairBrush */
/** What was kept, field by field: another version may have written it. @param {any} raw @returns {HairBrush} */
export function brushOf(raw) {
	const has = (/** @type {{ value: string }[]} */ list, /** @type {any} */ v, /** @type {string} */ or) => (list.some((x) => x.value === v) ? v : or);
	const num = (/** @type {any} */ v, /** @type {number} */ lo, /** @type {number} */ hi, /** @type {number} */ or) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : or);
	return {
		tool: has(TOOLS, raw?.tool, START.tool),
		where: has(WHERE, raw?.where, START.where),
		many: Math.round(num(raw?.many, 1, 3, START.many)),
		strength: num(raw?.strength, 10, 100, START.strength),
		share: num(raw?.share, 5, 100, START.share),
		from: has(LIGHTS, raw?.from, START.from),
		turn: num(raw?.turn, TURN.min, TURN.max, START.turn),
		mirror: typeof raw?.mirror === 'boolean' ? raw.mirror : START.mirror,
		through: typeof raw?.through === 'boolean' ? raw.through : null,
		colours: START.colours.map((c, i) => (HEX.test(raw?.colours?.[i]) ? raw.colours[i] : c)),
		sizes: Object.fromEntries(TOOLS.map((t) => [t.value, num(raw?.sizes?.[t.value], SIZES.min, SIZES.max, t.size)]))
	};
}
/** the tools that put colour on, all but Take off */
export const colours = (/** @type {string} */ tool) => tool !== 'off';
/** how light a colour looks, 0..1 @param {string} hex */
const light = (hex) => [0.3, 0.59, 0.11].reduce((sum, much, i) => sum + (much * (parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) || 0)) / 255, 0);
/** Does a stroke colour what hangs under the hair one sees too? A light colour does if nobody chose: in wind the dark hair under it came through and cut the lock in pieces.
 * @param {HairBrush} b @param {string} own the hair's own colour @param {boolean | null} [chosen] */
export const goesThrough = (b, own, chosen = b.through) => (b.tool === 'colour' || b.tool === 'lights') && (chosen ?? Math.max(...b.colours.slice(0, b.many).map(light)) > light(own) + 0.12);
/** the brush as a stroke takes it @param {HairBrush} b */
export const strokeOf = (b) => ({
	...(b.many > 1 ? { colours: b.colours.slice(0, b.many), turn: b.turn / 100 } : { colour: b.colours[0] }),
	// two or three colours run from root to tip: they need the whole hair to do it
	where: /** @type {any} */ (b.tool === 'lights' ? b.from : b.tool === 'strand' || b.tool === 'inner' || (b.many > 1 && b.tool === 'colour') ? 'whole' : b.where),
	strength: b.tool === 'lights' ? b.share / 100 : b.tool === 'strand' ? 1 : b.strength / 100,
	layer: ['lights', 'inner', 'strand'].includes(b.tool) ? b.tool : 'hand',
	mirror: b.mirror,
	erase: b.tool === 'off'
});

/** a guide stands for the hair this far round it, radians: under that a stroke would leave gaps between two of them */
const GUIDE = 0.2;
/** hair that grows within 23 degrees of a lock is under it (a cosine). Within 14 a dark string still cut a light front lock in wind, within 32 the lock was half the side of the head */
const BESIDE = 0.92;

/**
 * The hair under a round spot on the screen.
 * @param {{ ways: any, tall: number, cover: number, guides: Float32Array | null, points: number, hit: any }[]} heads what hairToBrush says, and where the pointer's ray meets the mesh (world), or null
 * @param {any} camera @param {{ width: number, height: number }} view @param {number} x @param {number} y @param {number} r pixels, from the view's left top @param {number} at the map's middle
 * @param {'front' | 'one' | 'through' | 'all'} [how] front = the hair one sees; one = a single place, between the nearest hairs; through = what hangs under it too, down to the head (each place says whether it does); all = the same as one lot, but only what grows on that side of the head
 * @returns {{ places: [number[], number, boolean?][], size: number, long: number } | null}
 */
export function hairUnder(heads, camera, view, x, y, r, at, how = 'front') {
	const see = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements, P = camera.projectionMatrix.elements;
	/** how far in front of the camera, metres; and a pixel's size there */
	const depth = (/** @type {number[]} */ p, /** @type {any} */ e) => -(e[2] * p[0] + e[6] * p[1] + e[10] * p[2] + e[14]);
	const pixel = (/** @type {number} */ d) => (2 / P[5] / view.height) * (camera.isOrthographicCamera ? 1 : d);
	const e = camera.matrixWorldInverse.elements;
	/** @type {{ head: any, q: number, t: number, d: number, off: number, long: number }[]} */
	const found = [];
	let front = Infinity;
	for (const head of heads) {
		if (head.hit) front = Math.min(front, depth(head.hit.toArray(), e) + 0.02 * r * pixel(depth(head.hit.toArray(), e)));
		const g = head.guides, POINTS = head.points;
		if (!g) continue;
		for (let i = 0; i < g.length; i += POINTS * 3) {
			/** @type {any} */ let best = null;
			for (let k = 0; k < POINTS; k++) {
				const p = [g[i + k * 3], g[i + k * 3 + 1], g[i + k * 3 + 2]];
				const w = see[3] * p[0] + see[7] * p[1] + see[11] * p[2] + see[15];
				if (!(w > 0)) continue;
				const sx = ((see[0] * p[0] + see[4] * p[1] + see[8] * p[2] + see[12]) / w / 2 + 0.5) * view.width, sy = (0.5 - (see[1] * p[0] + see[5] * p[1] + see[9] * p[2] + see[13]) / w / 2) * view.height;
				const off = Math.hypot(sx - x, sy - y);
				if (off < (best?.off ?? Infinity)) best = { head, q: i, t: k / (POINTS - 1), d: depth(p, e), off };
			}
			if (best) found.push(best);
		}
	}
	// a small brush between two guides takes the nearest one
	const near = Math.min(...found.filter((f) => f.d <= front + 0.3).map((f) => f.off));
	const under = found.filter((f) => f.off <= Math.max(r, near < 2.5 * r ? near : 0));
	const first = Math.min(front, ...under.map((f) => f.d));
	/** the head's own size, metres */
	const scale = (/** @type {any} */ head) => 1 / Math.hypot(head.ways.elements[0], head.ways.elements[1], head.ways.elements[2]);
	const deep = (/** @type {any} */ f) => f.d > first + 0.35 * at * f.head.tall * scale(f.head);
	const v = new THREE.Vector3();
	const wayOf = (/** @type {any} */ f) => v.fromArray(f.head.guides, f.q).applyMatrix4(f.head.ways).toArray();
	const seen = under.filter((f) => (how === 'through' || how === 'all' ? f.d <= first + 0.9 * at * f.head.tall * scale(f.head) : !deep(f)) && f.d <= front + 1e-3);
	if (how === 'all') {
		// under a lock beside the face hangs the hair of the nape, far behind it: that is not this lock's
		const top = seen.filter((f) => !deep(f)).map((f) => new THREE.Vector3(...wayOf(f)).normalize());
		seen.splice(0, Infinity, ...seen.filter((f) => !deep(f) || top.some((w) => w.dot(new THREE.Vector3(...wayOf(f)).normalize()) > BESIDE)));
	}
	if (seen.length) {
		const one = seen.reduce((a, b) => (b.off < a.off ? b : a)), g = one.head.guides, POINTS = one.head.points, wide = r * pixel(one.d);
		let length = 0;
		for (let k = 1; k < POINTS; k++) length += Math.hypot(...[0, 1, 2].map((a) => g[one.q + k * 3 + a] - g[one.q + k * 3 - 3 + a]));
		if (how === 'one') {
			// guides are far apart: the strand is between those round the pointer, each counts the more the nearer it is, and only hair that grows beside the nearest
			const mid = wayOf(one), sum = [0, 0, 0];
			for (const f of seen) {
				const w = wayOf(f), beside = (w[0] * mid[0] + w[1] * mid[1] + w[2] * mid[2]) / Math.max(1e-9, Math.hypot(...w) * Math.hypot(...mid));
				if (f.head === one.head && beside > 0.9) for (let k = 0; k < 3; k++) sum[k] += w[k] / (f.off + 1) ** 2;
			}
			return { places: [[sum, one.t]], size: 0, long: 1 };
		}
		return {
			places: seen.map((f) => (how === 'through' && deep(f) ? [wayOf(f), f.t, true] : [wayOf(f), f.t])),
			size: Math.max(GUIDE, (0.6 * wide) / (at * one.head.tall * scale(one.head))),
			long: wide / Math.max(length, 1e-4)
		};
	}
	// no strands here: the paint on its surface, a hair as long as it goes down
	const bare = heads.find((h) => h.hit && !h.guides);
	if (!bare) return null;
	const way = v.copy(bare.hit).applyMatrix4(bare.ways).toArray(), wide = (r * pixel(depth(bare.hit.toArray(), e))) / scale(bare), t = (at - way[1] / bare.tall) / bare.cover;
	return t > 1.1 ? null : { places: [[way, Math.min(1, Math.max(0, t))]], size: wide / (at * bare.tall), long: wide / (bare.tall * bare.cover) };
}
