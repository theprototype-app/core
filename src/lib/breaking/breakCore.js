// What a breakable thing IS (its settings), what holds it up, and what a hit does to it. Pure: the peer that decides
// asks `strike`, everybody else only checks and applies the answer (`hitOf`).

import { PATTERNS, MAX_PIECES } from './fractureCore.js';

export { PATTERNS };
export const HOLDS = ['bottom', 'edges', 'back', 'none'];
/** hits one thing remembers in a run */
export const MAX_HITS = 64;

/**
 * @typedef {{pattern: string, pieces: number, strength: number, hold: string, inside: string, seed: number, grain: string,
 *   debris: number, dust: number, sound: number, chain: boolean}} Breakable
 * @typedef {{p: number[], d: number[], w: number, t: number, v?: number[], loose: number[], falls: number[][]}} Hit p and d in the
 *   object's own space; v = how it moved itself, world (left out when it stood); w = how hard, 1 = just enough; loose = knocked out one by one; falls = what nothing holds any
 *   more, each list one chunk
 */

/** a look to start from; every one of these can be changed after @type {Record<string, Partial<Breakable>>} */
export const BREAK_PRESETS = {
	glass: { pattern: 'glass', pieces: 90, strength: 0.15, hold: 'edges', inside: 'auto', debris: 8, dust: 0.1 },
	brick: { pattern: 'brick', pieces: 90, strength: 0.5, hold: 'bottom', inside: 'auto', debris: 20, dust: 0.7 },
	stone: { pattern: 'stone', pieces: 70, strength: 0.65, hold: 'bottom', inside: 'auto', debris: 20, dust: 0.8 },
	wood: { pattern: 'wood', pieces: 45, strength: 0.4, hold: 'edges', inside: 'auto', debris: 14, dust: 0.25 },
	pottery: { pattern: 'stone', pieces: 28, strength: 0.1, hold: 'none', inside: 'auto', debris: 12, dust: 0.3 }
};

/** @param {any} v @param {number} lo @param {number} hi @param {number} or */
const num = (v, lo, hi, or) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : or);
/** @template T @param {any} v @param {T[]} list @param {T} or @returns {T} */
const pick = (v, list, or) => (list.includes(v) ? v : or);

/** settings from anywhere (a file, a peer, the AI), made safe @param {any} raw @returns {Breakable | null} */
export function breakableOf(raw) {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const pattern = pick(raw.pattern, PATTERNS, 'stone');
	const base = /** @type {Breakable} */ (BREAK_PRESETS[pattern]);
	return {
		pattern,
		pieces: Math.round(num(raw.pieces, 4, MAX_PIECES, base.pieces)),
		strength: num(raw.strength, 0, 1, base.strength),
		hold: pick(raw.hold, HOLDS, base.hold),
		inside: raw.inside === 'same' || raw.inside === 'auto' || (typeof raw.inside === 'string' && /^#[0-9a-f]{6}$/i.test(raw.inside)) ? raw.inside : base.inside,
		seed: Math.round(num(raw.seed, 0, 9999, 1)),
		grain: pick(raw.grain, ['auto', 'x', 'y', 'z'], 'auto'),
		debris: num(raw.debris, 1, 120, base.debris),
		dust: num(raw.dust, 0, 1, base.dust),
		sound: num(raw.sound, 0, 1, 0.7),
		chain: raw.chain !== false
	};
}

/** the speed (m/s, of a 1 kg thing) that just breaks it: 1 for an eggshell, about 5 in the middle, 30 at the top @param {number} strength */
export const speedToBreak = (strength) => 30 ** strength;
/** how hard a hit was, 1 = just enough. A heavy thing needs less speed. @param {Breakable} cfg @param {number} speed m/s @param {number} [mass] kg */
export function powerOf(cfg, speed, mass = 1) {
	const weight = Math.min(5, Math.max(0.3, Math.cbrt(Math.max(0, mass))));
	return Math.min(20, (Math.max(0, speed) * weight) / speedToBreak(cfg.strength));
}

/**
 * @typedef {{ids: number[], center: Map<number, number[]>, links: Map<number, number[]>, held: Set<number>, reach: number,
 *   grip: Map<number, Map<number, number>>, high: Map<number, number>, stands: boolean}} Web
 *   reach: about the size of one piece; grip: by how much area each holds on to each; high: how high its middle is;
 *   stands: its weight goes down through it, to what it stands on
 */

/**
 * Who holds whom.
 * @param {{id: number, center: number[], volume: number, touches: {to: number, area: number}[], min: number[], max: number[]}[]} pieces
 * @param {string} hold @param {{up?: number[], scale?: number[]}} [world] up = the world's up in the object's space
 * @returns {Web}
 */
export function webOf(pieces, hold, world = {}) {
	const scale = world.scale ?? [1, 1, 1];
	const up = world.up ?? [0, 1, 0];
	const min = [0, 1, 2].map((k) => Math.min(...pieces.map((p) => p.min[k])));
	const max = [0, 1, 2].map((k) => Math.max(...pieces.map((p) => p.max[k])));
	const size = max.map((v, k) => (v - min[k]) * scale[k]);
	const eps = Math.max(...max.map((v, k) => v - min[k])) * 0.004;
	const have = new Set(pieces.map((p) => p.id));
	const areas = pieces.flatMap((p) => p.touches.map((t) => t.area)).sort((a, b) => a - b);
	// a corner that only just touches holds nothing
	const least = (areas[areas.length >> 1] ?? 0) * 0.04;
	/** @type {Map<number, Set<number>>} */
	const links = new Map(pieces.map((p) => [p.id, new Set()]));
	for (const p of pieces)
		for (const t of p.touches) {
			if (t.area < least || !have.has(t.to) || t.to === p.id) continue;
			links.get(p.id)?.add(t.to);
			links.get(t.to)?.add(p.id);
		}
	/** @type {Map<number, Map<number, number>>} */
	const grip = new Map(pieces.map((p) => [p.id, new Map()]));
	for (const p of pieces)
		for (const t of p.touches)
			if (links.get(p.id)?.has(t.to)) for (const [a, b] of [[p.id, t.to], [t.to, p.id]]) grip.get(a)?.set(b, Math.max(t.area, grip.get(a)?.get(b) ?? 0));
	/** @type {Set<number>} */
	const held = new Set();
	// "down" is the face that looks down where the object stands, however it was turned
	const k = [0, 1, 2].reduce((a, i) => (Math.abs(up[i]) > Math.abs(up[a]) ? i : a), 1);
	const thin = [0, 1, 2].reduce((a, i) => (size[i] < size[a] ? i : a), 0);
	const at = (/** @type {any} */ p, /** @type {number} */ i, /** @type {boolean} */ low) => (low ? p.min[i] <= min[i] + eps : p.max[i] >= max[i] - eps);
	for (const p of pieces) {
		if (hold === 'bottom' && at(p, k, up[k] > 0)) held.add(p.id);
		if (hold === 'back' && at(p, thin, true)) held.add(p.id);
		if (hold === 'edges') for (const i of [0, 1, 2]) if (i !== thin && (at(p, i, true) || at(p, i, false))) held.add(p.id);
	}
	const volume = size[0] * size[1] * size[2];
	const flat = size[thin] < Math.cbrt(volume / pieces.length) ? Math.sqrt(volume / Math.max(size[thin], 1e-6) / pieces.length) : Math.cbrt(volume / pieces.length);
	return { ids: pieces.map((p) => p.id), center: new Map(pieces.map((p) => [p.id, p.center.map((v, i) => v * scale[i])])), links: new Map([...links].map(([id, s]) => [id, [...s].sort((a, b) => a - b)])), held, reach: flat || 0.1,
		grip, high: new Map(pieces.map((p) => [p.id, p.center.reduce((n, v, i) => n + v * scale[i] * up[i], 0)])), stands: hold === 'bottom' };
}

/** what nothing holds up any more, as chunks that still hang together @param {Web} web @param {Set<number>} gone @returns {number[][]} */
export function unheld(web, gone) {
	/** @type {Set<number>} */
	const safe = new Set();
	/** @param {number} from @param {Set<number>} seen */
	const spread = (from, seen) => {
		const todo = [from];
		seen.add(from);
		const list = [from];
		while (todo.length)
			for (const to of web.links.get(/** @type {number} */ (todo.pop())) ?? [])
				if (!seen.has(to) && !gone.has(to)) {
					seen.add(to);
					todo.push(to);
					list.push(to);
				}
		return list;
	};
	for (const id of web.held) if (!gone.has(id) && !safe.has(id)) spread(id, safe);
	/** @type {Set<number>} */
	const seen = new Set();
	return web.ids.filter((id) => !gone.has(id) && !safe.has(id) && !seen.has(id)).map((id) => (seen.has(id) ? [] : spread(id, seen))).filter((l) => l.length);
}

/** a piece that has lost all but this share of its hold lets go */
const HANGS = 0.25;
/** what stands on less than this share of what it stood on comes down */
const NECK = 0.16;

/**
 * What cannot stay up though it still touches: pieces that hang on by a corner, and all that stands on a thin neck.
 * @param {Web} web @param {Set<number>} gone @returns {number[][]} chunks that come down
 */
export function weak(web, gone) {
	const out = new Set(gone);
	/** @type {number[][]} */
	const falls = [];
	for (let again = true; again; ) {
		again = false;
		for (const id of web.ids) {
			if (out.has(id) || web.held.has(id)) continue;
			let [was, is] = [0, 0];
			for (const [to, area] of web.grip.get(id) ?? []) {
				was += area;
				if (!out.has(to)) is += area;
			}
			// (what has nothing left at all is found below, with what hangs on it)
			if (!is || is >= was * HANGS) continue;
			out.add(id);
			falls.push([id]);
			again = true;
		}
	}
	if (web.stands) {
		const levels = web.ids.map((id) => web.high.get(id) ?? 0).sort((a, b) => a - b);
		for (let i = 1; i < 12; i++) {
			const level = levels[Math.floor((levels.length * i) / 12)];
			let [was, is] = [0, 0];
			for (const [id, by] of web.grip) {
				if ((web.high.get(id) ?? 0) >= level) continue;
				for (const [to, area] of by) {
					if ((web.high.get(to) ?? 0) < level) continue;
					was += area;
					if (!out.has(id) && !out.has(to)) is += area;
				}
			}
			if (!is || is >= was * NECK) continue;
			const under = new Set(web.ids.filter((id) => out.has(id) || (web.high.get(id) ?? 0) < level));
			for (const list of unheld({ ...web, held: new Set() }, under)) {
				falls.push(list);
				for (const id of list) out.add(id);
			}
			break;
		}
	}
	return [...falls, ...unheld(web, out)];
}

/**
 * What a hit takes out of it.
 * @param {Web} web @param {Breakable} cfg @param {Set<number>} gone what is out already
 * @param {{p: number[], w: number, radius?: number, all?: boolean}} blow p in the object's space times its scale;
 *   radius = a place that goes whatever its strength (a blast); all = the whole thing
 * @returns {{loose: number[], falls: number[][]} | null} null = it holds
 */
export function strike(web, cfg, gone, blow) {
	const left = web.ids.filter((id) => !gone.has(id));
	if (!left.length || (!blow.all && blow.w < 1)) return null;
	const far = (/** @type {number} */ id) => Math.hypot(.../** @type {number[]} */ (web.center.get(id)).map((v, k) => v - blow.p[k]));
	// stone and clay come apart into single pieces, boards and glass hold on to each other longer
	const hard = cfg.pattern === 'stone' || cfg.pattern === 'brick';
	if (blow.all) {
		// close by it is in single pieces, further out a few still hang together: a corner of a crate, the neck of a vase
		const at = left.map((id) => ({ id, far: far(id) })).sort((a, b) => a.far - b.far);
		const single = Math.ceil(left.length * (hard ? 0.7 : 0.5));
		const near = at.slice(0, single).map((p) => p.id);
		const rest = new Set(at.slice(single).map((p) => p.id));
		/** @type {number[][]} */
		const falls = [];
		for (const id of [...rest]) {
			if (!rest.delete(id)) continue;
			const list = [id];
			const most = 2 + ((id * 7 + cfg.seed) % (hard ? 2 : 4));
			for (let i = 0; i < list.length && list.length < most; i++) for (const to of web.links.get(list[i]) ?? []) if (list.length < most && rest.delete(to)) list.push(to);
			if (list.length > 1) falls.push(list);
			else near.push(id);
		}
		return { loose: near, falls };
	}
	// glass lets go further than brick does
	const give = cfg.pattern === 'glass' ? 1.5 : cfg.pattern === 'wood' ? 0.95 : cfg.pattern === 'stone' ? 1.1 : 0.8;
	const reach = Math.max(blow.radius ?? 0, web.reach * give * Math.sqrt(blow.w));
	const near = left.map((id) => ({ id, far: far(id) })).sort((a, b) => a.far - b.far);
	// a blow far from what is left of it hits nothing
	if (near[0].far > reach + web.reach * 1.5) return null;
	// a few of the pieces that sit in the frame stay in it, as teeth
	const tooth = (/** @type {{id: number, far: number}} */ p) => cfg.pattern === 'glass' && web.held.has(p.id) && p.far > reach * 0.5 && (p.id * 7 + cfg.seed) % 3 === 0 && !blow.radius;
	const loose = near.filter((p, i) => i === 0 || (p.far <= reach && !tooth(p))).map((p) => p.id);
	const falls = weak(web, new Set([...gone, ...loose]));
	return { loose, falls };
}

/** @param {any} v @param {number} most */
const place = (v, most) => (Array.isArray(v) && v.length === 3 && v.every((k) => typeof k === 'number' && Number.isFinite(k) && Math.abs(k) <= most) ? v.map(Number) : null);
/**
 * A hit somebody sent, checked: a piece comes loose once.
 * @param {any} raw @param {Set<number>} gone added to @returns {Hit | null}
 */
export function hitOf(raw, gone) {
	const p = place(raw?.p, 1e4);
	const d = place(raw?.d, 1.01);
	if (!p || !d || !Array.isArray(raw.loose) || !Array.isArray(raw.falls) || raw.falls.length > MAX_PIECES) return null;
	const fresh = (/** @type {any} */ list) => {
		/** @type {number[]} */
		const out = [];
		if (Array.isArray(list))
			for (const id of list.slice(0, MAX_PIECES))
				if (Number.isInteger(id) && id >= 0 && id < MAX_PIECES * 2 && !gone.has(id)) {
					gone.add(id);
					out.push(id);
				}
		return out;
	};
	const loose = fresh(raw.loose);
	const falls = raw.falls.map(fresh).filter((/** @type {number[]} */ l) => l.length);
	// (nothing new in it: it still counts as one of the list)
	const v = place(raw.v, 200);
	return { p, d, w: num(raw.w, 0, 20, 1), t: num(raw.t, 0, 86400, 0), ...(v && { v }), loose, falls };
}
