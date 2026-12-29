// Mist banks and light beams, the numbers only: pure (no three, no DOM), so every device computes the same air from the
// node data and the shared clock. airLook.js draws it; airGate.js is all a page boots with.

/** the most banks and beams drawn at once, the nearest first: this device's limit */
export const MAX_AIR = 24;
export const MAX_AIR_LIGHT = 10;

/** @param {any} v @param {number} lo @param {number} hi @param {number} d */
const num = (v, lo, hi, d) => {
	const n = v === null || v === '' || typeof v === 'boolean' ? NaN : Number(v);
	return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
/** @param {any} v @param {string} d */
const colour = (v, d) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : d);
/** @param {any} v */
const on = (v) => v !== false && v !== 0;

/**
 * A Mist Bank node's data (from a peer or a file) in range.
 * @param {any} d @returns {{width: number, height: number, depth: number, amount: number, drift: number, color: string}}
 */
export function mistOf(d) {
	return {
		width: num(d?.width, 0.5, 600, 20),
		height: num(d?.height, 0.2, 100, 3),
		depth: num(d?.depth, 0.5, 600, 12),
		amount: on(d?.enabled) ? num(d?.amount, 0, 1, 0.5) : 0,
		drift: num(d?.drift, -10, 10, 0.4),
		color: colour(d?.color, '#f2f5f8')
	};
}

/**
 * A Light Beam node's data in range.
 * @param {any} d @returns {{from: 'sun' | 'object', rays: number, length: number, width: number, area: number, spread: number, strength: number, color: string}}
 */
export function beamOf(d) {
	return {
		from: d?.from === 'object' ? 'object' : 'sun',
		rays: Math.round(num(d?.rays, 1, 16, 5)),
		length: num(d?.length, 0.5, 600, 20),
		width: num(d?.width, 0.05, 60, 1.5),
		area: num(d?.area, 0, 300, 8),
		spread: num(d?.spread, 0, 1, 0),
		strength: on(d?.enabled) ? num(d?.strength, 0, 1, 0.4) : 0,
		color: colour(d?.color, '#ffe9c4')
	};
}

/** the same 0..1 for the same (k, salt) everywhere @param {number} k @param {number} salt */
export function hash(k, salt) {
	let h = Math.imul(k + 1, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b);
	h = Math.imul(h ^ (h >>> 15), 0xc2b2ae35);
	return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/** @param {number} a @param {number} b @param {number} x */
export const smooth = (a, b, x) => {
	const t = Math.min(1, Math.max(0, (x - a) / (b - a || 1e-6)));
	return t * t * (3 - 2 * t);
};

/** puffs in a bank: enough to close it, fewer on a phone or headset @param {{width: number, depth: number, height: number}} m @param {boolean} light */
export function puffCount(m, light) {
	const long = Math.max(m.width, m.depth), short = Math.max(Math.min(m.width, m.depth), m.height);
	const n = 14 + 14 * Math.min(2.5, long / short);
	return Math.round(light ? n * 0.4 : n);
}

/** a bank is 3 to 5 clouds with open air between them, not one even veil @param {{width: number, depth: number}} m */
export const cloudsOf = (m) => Math.min(5, Math.max(3, Math.round((m.width / Math.max(m.depth, 1)) * 2)));

/**
 * Puff k of a bank at `time`: its place (metres from the bank's middle), width, height and how much of it shows. It drifts
 * along the bank and comes in again at the other end, faded out at both, so nothing pops.
 * @param {ReturnType<typeof mistOf>} m @param {number} k @param {number} time
 */
export function mistPuff(m, k, time) {
	const clouds = cloudsOf(m), g = k % clouds, inCloud = hash(k, 1) - 0.5;
	const run = ((g + 0.5 + (hash(g, 21) - 0.5) * 0.45 + inCloud * (0.45 + 0.25 * hash(g, 22))) / clouds + (time * m.drift) / m.width) % 1;
	const u = (run < 0 ? run + 1 : run) * 2 - 1;
	// inside an ellipse: thinner towards the ends and sides
	const round = Math.sqrt(Math.max(0, 1 - u * u));
	const side = Math.max(-1, Math.min(1, (hash(g, 23) * 2 - 1) * 0.6 + (hash(k, 2) * 2 - 1) * 0.55)) * round;
	// each cloud has its own height, and is highest near its middle
	const high = (0.55 + 0.75 * hash(g, 24)) * (1 - 0.9 * inCloud * inCloud * 2);
	const lift = hash(k, 3);
	const big = 0.7 + 0.6 * hash(k, 4);
	const wide = Math.max(m.height, 0.38 * Math.max(Math.min(m.width, m.depth), Math.max(m.width, m.depth) * 0.45)) * big;
	const breath = Math.sin(time * 0.13 + hash(k, 5) * 6.283);
	return {
		p: [(u * m.width) / 2, ((lift * high - 0.5) * 0.62) * m.height + breath * 0.06 * m.height, (side * m.depth) / 2],
		wide,
		tall: m.height * (0.6 + 0.6 * hash(k, 6)) * (0.55 + 0.5 * high),
		flip: hash(k, 7) > 0.5,
		alpha: m.amount * 0.6 * smooth(0, 0.35, 1 - Math.abs(u)) * (1 - 0.45 * lift) * (0.85 + 0.15 * breath)
	};
}

/**
 * Ray k of a beam: where it starts beside the object (two axes across the beam, metres), its width and its strength now.
 * One ray stands in the middle; more are spread over the area, each with a slow shimmer of its own.
 * @param {ReturnType<typeof beamOf>} b @param {number} k @param {number} time
 */
export function beamRay(b, k, time) {
	const one = b.rays === 1;
	const turn = hash(k, 11) * 6.283, far = one ? 0 : Math.sqrt((k + 0.5) / b.rays) * (b.area / 2);
	return {
		x: Math.cos(turn) * far,
		y: Math.sin(turn) * far,
		width: b.width * (one ? 1 : 0.5 + hash(k, 12)),
		length: b.length * (one ? 1 : 0.75 + 0.25 * hash(k, 13)),
		alpha: b.strength * (one ? 1 : 0.55 + 0.45 * hash(k, 14)) * (0.82 + 0.18 * Math.sin(time * (0.17 + 0.2 * hash(k, 15)) + k * 2.4))
	};
}

// ---- the light in the air -------------------------------------------------------------------------------------------

/** @typedef {{sky: number[], sun: {dir: number[], color: number[]} | null}} AirLight colours linear; dir = towards the sun, world */

/**
 * The scene's light as air sees it: the strongest directional light, and the even light of sky and surroundings.
 * Read a few times a second at most (it walks the scene). A dark scene gives dark air, so mist never glows at night.
 * @param {any} scene @returns {AirLight}
 */
export function readAirLight(scene) {
	const sky = [0, 0, 0];
	/** @type {any} */
	let best = null;
	const add = (/** @type {any} */ c, /** @type {number} */ k) => {
		sky[0] += c.r * k;
		sky[1] += c.g * k;
		sky[2] += c.b * k;
	};
	scene?.traverseVisible?.((/** @type {any} */ o) => {
		if (!o.isLight || !(o.intensity > 0)) return;
		if (o.isDirectionalLight) {
			if (!best || o.intensity > best.intensity) best = o;
		} else if (o.isHemisphereLight) {
			add(o.color, o.intensity * 0.65);
			add(o.groundColor, o.intensity * 0.35);
		} else if (o.isAmbientLight) add(o.color, o.intensity);
	});
	const env = scene?.environment ? num(scene.environmentIntensity, 0, 10, 1) : 0;
	for (let i = 0; i < 3; i++) sky[i] = sky[i] / Math.PI + env * 0.6;
	if (!best) return { sky, sun: null };
	const a = best.matrixWorld.elements, b = best.target?.matrixWorld?.elements;
	const d = [a[12] - (b?.[12] ?? 0), a[13] - (b?.[13] ?? 0), a[14] - (b?.[14] ?? 0)];
	const len = Math.hypot(d[0], d[1], d[2]);
	if (!(len > 1e-6) || !Number.isFinite(len)) return { sky, sun: null };
	const k = best.intensity / Math.PI;
	return { sky, sun: { dir: d.map((v) => v / len), color: [best.color.r * k, best.color.g * k, best.color.b * k] } };
}

/**
 * The same light on one side of a puff: warmer and brighter where it faces the sun, cooler where it turns away.
 * @param {AirLight} light @param {number[]} rgb what mistLight gave @param {number} to -1 away from the sun .. 1 towards it @param {number[]} out 3 numbers, written
 */
export function mistSide(light, rgb, to, out) {
	const s = light.sun;
	if (!s) {
		for (let i = 0; i < 3; i++) out[i] = rgb[i];
		return out;
	}
	const most = Math.max(s.color[0], s.color[1], s.color[2], 1e-6), cold = Math.max(light.sky[0], light.sky[1], light.sky[2], 1e-6);
	const strong = Math.min(1, most / (cold * 1.5)); // a weak sun has no sides
	for (let i = 0; i < 3; i++) {
		const warm = 1.32 * (0.6 + (0.4 * s.color[i]) / most), cool = 0.74 * (0.55 + (0.45 * light.sky[i]) / cold);
		out[i] = rgb[i] * (1 + ((to > 0 ? warm : cool) - 1) * Math.abs(to) * strong);
	}
	const cut = Math.min(1, 1.5 / Math.max(out[0], out[1], out[2], 1e-6)); // together, as below
	for (let i = 0; i < 3; i++) out[i] *= cut;
	return out;
}

/**
 * How bright a bit of mist is, looked at along `view` (unit, from the eye): the sky from all sides, and the sun far more
 * when it stands behind the mist than when it is at your back. That is the gold edge of a valley in the morning.
 * @param {AirLight} light @param {number[]} view @param {number[]} out 3 numbers, written
 */
export function mistLight(light, view, out) {
	const s = light.sun;
	const c = s ? Math.max(0, view[0] * s.dir[0] + view[1] * s.dir[1] + view[2] * s.dir[2]) : 0;
	const k = 0.5 + 1.1 * c * c * c * c;
	for (let i = 0; i < 3; i++) out[i] = light.sky[i] * 1.8 + (s ? s.color[i] * k : 0);
	// too bright: the three together. Cut off one by one, red and green both ended at 1.4 and gold mist turned mint-white
	const cut = Math.min(1, 1.4 / Math.max(out[0], out[1], out[2], 1e-6));
	for (let i = 0; i < 3; i++) out[i] *= cut;
	return out;
}
