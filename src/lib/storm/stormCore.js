// THE STORM, pure (no three, no stores): when and where lightning strikes, the shape of a bolt, how bright the sky
// gets and what the thunder sounds like. Everything is a function of (storm, session clock), so every device in a
// session agrees without a message per strike.
import { stormOf, STORM_RATE_MAX } from './stormState.js';

/** @typedef {import('./stormState.js').Storm} Storm */
/** @typedef {{slot: number, at: number, kind: 'bolt'|'sheet', x: number, y: number, z: number, distance: number, seed: number, power: number}} Strike */

export const SPEED_OF_SOUND = 343;

const base = { bolts: 0.6, thunder: 0.8, clouds: 0.7, color: '#cfd8ff', seed: 1 };
/** @type {Record<string, Storm>} */
export const STORM_PRESETS = Object.freeze({
	distant: { ...base, intensity: 0.4, rate: 5, near: 2500, far: 5000, bolts: 0.35, thunder: 0.5, clouds: 0.5 },
	rolling: { ...base, intensity: 0.7, rate: 7, near: 700, far: 3000 },
	violent: { ...base, intensity: 1, rate: 14, near: 150, far: 1600, bolts: 0.75, thunder: 1, clouds: 0.9 }
});

/** What a person or the AI asked for: a preset name, 'off' / null, or fields (over a `preset`).
 * @param {any} ask @returns {Storm | null | undefined} undefined = not understood */
export function stormFrom(ask) {
	if (ask === null || ask === 'off') return null;
	if (typeof ask === 'string') return Object.hasOwn(STORM_PRESETS, ask) ? { ...STORM_PRESETS[ask] } : undefined;
	if (!ask || typeof ask !== 'object' || Array.isArray(ask)) return undefined;
	const { preset, ...fields } = ask;
	const under = preset === undefined ? STORM_PRESETS.rolling : Object.hasOwn(STORM_PRESETS, preset) ? STORM_PRESETS[preset] : undefined;
	return under && stormOf({ ...under, ...fields });
}

/** A seeded stream of 0..1 numbers (mulberry32). @param {number} seed */
export function rng(seed) {
	let a = seed | 0;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** @param {number} a @param {number} b */
const mix = (a, b) => Math.imul(a ^ (b + 0x9e3779b9), 0x85ebca6b) ^ (b >>> 13);

/** @param {Storm} storm */
const period = (storm) => 60 / Math.min(STORM_RATE_MAX, storm.rate);

/** One strike per slot, somewhere in the middle 80 % of it (so two are never closer than a fifth of a slot).
 * @param {Storm} storm @param {number} slot @returns {Strike} */
export function strikeInSlot(storm, slot) {
	const seed = mix(storm.seed | 0, slot | 0);
	const r = rng(seed);
	const at = (slot + 0.1 + 0.8 * r()) * period(storm);
	const bearing = r() * Math.PI * 2;
	// even over the AREA, not the radius: most strikes are far ones, as in a real storm
	const distance = Math.sqrt(storm.near ** 2 + r() * (storm.far ** 2 - storm.near ** 2));
	const kind = r() < storm.bolts ? 'bolt' : 'sheet';
	return { slot, at, kind, x: Math.cos(bearing) * distance, y: 0, z: Math.sin(bearing) * distance, distance, seed, power: 0.6 + 0.4 * r() };
}

/** The strikes with from <= at < to (seconds on the session clock), oldest first, at most the last 64.
 * @param {Storm | null} storm @param {number} from @param {number} to @returns {Strike[]} */
export function strikesBetween(storm, from, to) {
	if (!storm || !(to > from)) return [];
	const p = period(storm);
	const last = Math.floor(to / p);
	// a clock beyond whole numbers (a peer's bad one) has no slots
	if (!Number.isSafeInteger(last)) return [];
	/** @type {Strike[]} */
	const out = [];
	for (let slot = Math.max(Math.floor(from / p), last - 63); slot <= last; slot++) {
		const s = strikeInSlot(storm, slot);
		if (s.at >= from && s.at < to) out.push(s);
	}
	return out;
}

/** @param {Storm} storm @param {number} now @returns {Strike} */
export function nextStrike(storm, now) {
	return strikesBetween(storm, now, now + 2 * period(storm))[0];
}

/**
 * When On Lightning pulses: the newest moment at or before `now`, or with `ahead` > 0 the next one inside that window.
 * Thunder counts from the middle of the scene, so everyone gets the same moment.
 * @param {Storm | null} storm @param {number} now @param {{ahead?: number, on?: string, within?: number}} [o] @returns {number | null}
 */
export function strikeMoment(storm, now, o = {}) {
	if (!storm) return null;
	const thunder = o.on === 'thunder', ahead = o.ahead ?? 0;
	const from = now - 2 * period(storm) - (thunder ? storm.far / SPEED_OF_SOUND : 0);
	let best = null;
	for (const s of strikesBetween(storm, from, now + ahead + 1e-6)) {
		if (o.within && s.distance > o.within) continue;
		const at = s.at + (thunder ? s.distance / SPEED_OF_SOUND : 0);
		if (ahead > 0 ? at <= now || at > now + ahead : at > now) continue;
		if (best === null || (ahead > 0 ? at < best : at > best)) best = at;
	}
	return best;
}

/** A strike someone asked for (the Lightning node, Test strike) @param {number[]} p @param {number} seed @param {number} at @returns {Strike} */
export function strikeAt(p, seed, at) {
	return { slot: -1, at, kind: 'bolt', x: p[0], y: p[1], z: p[2], distance: Math.hypot(p[0], p[2]), seed: seed | 0, power: 1 };
}

const MAIN_LEVELS = 7; // 128 segments
export const BOLT_STRIDE = 8; // ax ay az bx by bz width along

/**
 * A bolt from (0,1,0) to (0,0,0), to be scaled to the cloud height: seeded midpoint displacement, then branches off
 * the main channel and off those. Main first, big branches next: a smaller budget only loses the small ones.
 * `along` 0..1 = how far down the leader has come (a branch starts at its parent's value), for the growth.
 * `near`: seen from close by, the last quarter of the channel is broken up further (its own dice, so the rest of the
 * bolt is the same for the person far away).
 * @param {number} seed @param {number} maxSegments @param {boolean} [near]
 */
export function boltShape(seed, maxSegments, near = false) {
	const r = rng(seed ^ 0x51ab);
	/** @type {number[]} */
	const data = [];
	/** @param {number[]} a @param {number[]} b @param {number} levels @param {number} rough */
	const path = (a, b, levels, rough, dice = r) => {
		let pts = [a, b];
		let amp = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) * rough;
		for (let l = 0; l < levels; l++, amp *= 0.58) {
			const next = [pts[0]];
			for (let i = 1; i < pts.length; i++) {
				const p = pts[i - 1], q = pts[i];
				next.push([(p[0] + q[0]) / 2 + (dice() - 0.5) * amp, (p[1] + q[1]) / 2 + (dice() - 0.5) * amp * 0.35, (p[2] + q[2]) / 2 + (dice() - 0.5) * amp], q);
			}
			pts = next;
		}
		return pts;
	};
	/** @param {number[][]} pts @param {number} w0 @param {number} w1 @param {number} u0 @param {number} u1 */
	const emit = (pts, w0, w1, u0, u1) => {
		const n = pts.length - 1;
		if (data.length / BOLT_STRIDE + n > maxSegments) return false;
		for (let i = 0; i < n; i++) data.push(...pts[i], ...pts[i + 1], w0 + ((w1 - w0) * i) / n, u0 + ((u1 - u0) * i) / n);
		return true;
	};
	const trunk = path([0, 1, 0], [0, 0, 0], MAIN_LEVELS, 0.42);
	const cut = trunk.length - 33;
	const own = rng(seed ^ 0x77e1);
	const fine = near ? trunk.slice(cut + 1).flatMap((q, i) => path(trunk[cut + i], q, maxSegments < 500 ? 2 : 3, 0.5, own).slice(1)) : [];
	emit(near ? [...trunk.slice(0, cut + 1), ...fine] : trunk, 1, 0.8, 0, 1);
	const main = data.length / BOLT_STRIDE;
	/** Forks lean away from the channel and keep to their side, so they spread and seldom cross.
	 * @param {number[][]} from @param {number} count @param {number} len @param {number} levels @param {number} width @param {number} u0 @param {number} u1 @param {number | null} way */
	const branches = (from, count, len, levels, width, u0, u1, way = null) => {
		const out = [];
		for (let i = 0; i < count; i++) {
			const at = Math.floor((0.08 + 0.72 * r()) * (from.length - 1));
			const a = from[at], turn = way === null ? r() * Math.PI * 2 : way + (r() - 0.5) * 1.6, reach = len * (0.4 + 0.6 * r());
			const lean = 1 + r();
			const b = [a[0] + Math.cos(turn) * reach * lean, Math.max(0.02, a[1] - reach), a[2] + Math.sin(turn) * reach * lean];
			const ua = u0 + ((u1 - u0) * at) / (from.length - 1);
			out.push({ pts: path(a, b, levels, 0.32), way: turn, width: width * (0.3 + 1.2 * r() * r()), ua, ub: Math.min(1, ua + reach) });
		}
		return out.sort((p, q) => q.pts.length - p.pts.length);
	};
	const first = branches(trunk, 5 + Math.floor(r() * 4), 0.46, 5, 0.34, 0, 1);
	// close by, a few short forks where the eye is
	const hair = near
		? Array.from({ length: 5 }, (_, i) => {
				const a = fine[Math.floor(fine.length * (0.5 + 0.11 * i))], way = own() * Math.PI * 2, len = 0.015 + 0.035 * own();
				return path(a, [a[0] + Math.cos(way) * len, Math.max(0, a[1] - len * 0.8), a[2] + Math.sin(way) * len], 4, 0.34, own);
			})
		: [];
	for (const h of hair) emit(h, 0.3, 0.02, 0.9, 1);
	const second = first.flatMap((b) => branches(b.pts, 1 + Math.floor(r() * 2), 0.18, 3, 0.16, b.ua, b.ub, b.way));
	// stop at the first that does not fit, so a smaller budget is always a PREFIX of a larger one
	for (const b of [...first, ...second]) if (!emit(b.pts, b.width, 0.02, b.ua, b.ub)) break;
	return { data: Float32Array.from(data), count: data.length / BOLT_STRIDE, stride: BOLT_STRIDE, main };
}

/** the leader reaches the ground in this long */
export const LEADER_SECONDS = 0.05;

/** The SKY and the light on the scene, 0..1, `t` seconds after the strike. It rises ONCE per strike and only falls
 * after that, so one strike is one flash (a real one flickers: left out for photosensitive viewers).
 * @param {number} t @param {boolean} reduced */
export function skyLevel(t, reduced) {
	if (!(t > 0)) return 0;
	if (reduced) return t < 2.4 ? 0.18 * Math.sin((Math.PI * t) / 2.4) ** 2 : 0;
	if (t < LEADER_SECONDS) return (t / LEADER_SECONDS) ** 2;
	const d = t - LEADER_SECONDS;
	const v = 0.65 * Math.exp(-d / 0.07) + 0.35 * Math.exp(-d / 0.32);
	return v < 0.002 ? 0 : v;
}

/** The bolt's own brightness 0..1. A close bolt covers enough of the view to count as a flash itself, so it too rises
 * once and only falls; the seed says how long its channel glows. @param {number} t @param {number} seed */
export function boltLevel(t, seed) {
	if (!(t > 0) || t > 1.2) return 0;
	const glow = 0.08 + 0.08 * rng(seed ^ 0x2f1b)();
	const v = Math.min(1, t / 0.01) * Math.exp(-Math.max(0, t - LEADER_SECONDS * 1.6) / glow);
	return v < 0.004 ? 0 : v;
}

/** Thunder as THIS listener hears it. @param {number} metres */
export function thunderFor(metres) {
	const d = Number.isFinite(metres) ? Math.max(0, metres) : 0;
	return {
		delay: d / SPEED_OF_SOUND,
		gain: 1 / (1 + d / 900),
		cutoff: Math.max(140, 9000 / (1 + d / 220)),
		/** the sharp crack is gone by about a kilometre */
		crack: Math.max(0, 1 - d / 1200) ** 2,
		seconds: Math.min(9, 2.2 + d / 700)
	};
}
