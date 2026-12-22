// 85 N5 — Wind Sway and Flowing Water, the PURE half (imports nothing): parameter clamps, the
// wind's gust curve and the uv scroll, so the three half (swayNodes.js) only moves numbers into
// uniforms. Everything is a function of the shared clock: two peers see the same gust.

/** @param {any} v @param {number} fallback @param {number} lo @param {number} hi */
export function clampNum(v, fallback, lo, hi) {
	const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
	if (!Number.isFinite(n)) return fallback;
	return n < lo ? lo : n > hi ? hi : n;
}

export const SWAY_DEFAULTS = Object.freeze({
	mode: 'plant',
	anchor: 'bottom',
	strength: 0.15,
	frequency: 0.6,
	gust: 0.5,
	direction: 0,
	wavelength: 1,
	flutter: 0.3
});

export const WATER_DEFAULTS = Object.freeze({
	speed: 0.1,
	direction: 0,
	swell: 0.03,
	swellSize: 2,
	ripples: true
});

/** the anchor faces, as (axis index, sign): bottom = -y … front = +z */
export const ANCHORS = /** @type {Record<string, [number, number]>} */ ({
	bottom: [1, -1],
	top: [1, 1],
	left: [0, -1],
	right: [0, 1],
	back: [2, -1],
	front: [2, 1]
});

/**
 * The gust envelope (0.4..1.6 around 1) at `time`: two slow incommensurate sines so it never
 * visibly repeats; `gust` 0 = a steady breeze. Pure of the clock (every peer the same gust).
 * @param {number} time @param {number} gust
 */
export function gustAt(time, gust) {
	const g = Math.max(0, Math.min(1, gust));
	const w = 0.6 * Math.sin(time * 0.31 * 2 * Math.PI) + 0.4 * Math.sin(time * 0.137 * 2 * Math.PI + 1.7);
	return 1 + g * 0.6 * w;
}

/** the wind speed (m/s) at which an object that follows the scene wind moves as much as its own numbers say */
export const WIND_REF = 5;
/** how hard it moves in this wind, 0..4: a gale bends a plant, it does not stretch it away @param {number[]} v m/s */
export const windRatio = (v) => Math.min(4, Math.hypot(v[0], v[1], v[2]) / WIND_REF);

/** the sway numbers of an object that follows the scene wind, for the wind `v` where it stands. The gust is
 * already in `v`. @param {any} data @param {number[]} v */
export function blownSway(data, v) {
	return { ...data, gust: 0, strength: clampNum(data?.strength, SWAY_DEFAULTS.strength, 0, 5) * windRatio(v) };
}

/**
 * Where the wind holds the free end of a cloth, as an offset in the object's frame: a hanging one (washing, a banner)
 * swings downwind and lifts, one on a pole stands out in a strong wind and droops in a light one. The cloth keeps its
 * length. @param {number[]} axis anchor to free end @param {number[]} side the cloth's flat side @param {number} len
 * @param {number[]} wind unit heading @param {number} speed m/s @param {number[]} up world up, all in the object's frame
 * @returns {number[]}
 */
export function clothBlow(axis, side, len, wind, speed, up) {
	const dot = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
	const push = (speed * speed) / (speed * speed + 49); // half way at 7 m/s
	const rise = dot(axis, up);
	if (rise > 0.7) return [0, 0, 0]; // held from below: nothing to swing
	if (rise < -0.7) {
		// it catches the wind with its flat side; along its own line it can only skew
		const n = dot(wind, side);
		const to = [0, 1, 2].map((i) => (wind[i] - side[i] * n) * 0.5 + side[i] * n);
		const a = 1.3 * push;
		const lift = (1 - Math.cos(a)) * Math.hypot(to[0], to[1], to[2]);
		return [0, 1, 2].map((i) => len * (Math.sin(a) * to[i] + lift * up[i]));
	}
	const a = (1 - push) * (1 - push);
	return [0, 1, 2].map((i) => len * ((Math.cos(a) - 1) * axis[i] - Math.sin(a) * up[i]));
}

/**
 * The wind sway's uniforms for one object: the anchor axis and range along it from local bounds,
 * the bend direction in the object's frame, and the per-frame drive. `windLocal` = the wind's
 * heading already turned into the object's frame by the caller (a unit 3-vector).
 * @param {any} data @param {{min: number[], max: number[]}} box @param {number[]} windLocal @param {number} time
 * @param {{speed: number, up: number[], seed?: number}} [air] the scene wind it follows: a cloth then hangs in it (clothBlow)
 */
export function swayParams(data, box, windLocal, time, air) {
	const d = SWAY_DEFAULTS;
	const mode = data?.mode === 'flag' ? 'flag' : 'plant';
	const anchor = ANCHORS[data?.anchor] ? data.anchor : mode === 'flag' ? 'left' : 'bottom';
	const [ai, sign] = ANCHORS[anchor];
	// the axis runs FROM the anchor face outwards
	const axis = [0, 0, 0];
	axis[ai] = -sign;
	const lo = box.min[ai];
	const hi = box.max[ai];
	const len = Math.max(1e-3, hi - lo);
	// the base along `axis`: the anchor face's coordinate in that signed axis
	const base = sign < 0 ? lo : -hi;
	// flag: it flaps along its THINNEST axis (a flag cloth), never the anchor axis
	const ext = [0, 1, 2].map((i) => box.max[i] - box.min[i]);
	let thin = 0;
	for (let i = 1; i < 3; i++) if (i !== ai && (thin === ai || ext[i] < ext[thin])) thin = i;
	if (thin === ai) thin = (ai + 1) % 3;
	const side = [0, 0, 0];
	side[thin] = 1;
	const strength = clampNum(data?.strength, d.strength, 0, 5);
	const frequency = clampNum(data?.frequency, d.frequency, 0, 10);
	const flutter = clampNum(data?.flutter, d.flutter, 0, 1);
	const k = 1 / clampNum(data?.wavelength, d.wavelength, 0.05, 50);
	const g = gustAt(time, clampNum(data?.gust, d.gust, 0, 1));
	// the bend direction: a plant bends WITH the wind (perpendicular to its axis); a flag waves on its side
	let bend = side;
	if (mode === 'plant') {
		const along = windLocal[0] * axis[0] + windLocal[1] * axis[1] + windLocal[2] * axis[2];
		const b = [windLocal[0] - along * axis[0], windLocal[1] - along * axis[1], windLocal[2] - along * axis[2]];
		const l = Math.hypot(b[0], b[1], b[2]);
		bend = l > 1e-4 ? b.map((x) => x / l) : side;
	}
	// phase wraps on the shared clock so float precision holds on a large session time
	const phase = (time * frequency) % 1000;
	const cloth = mode === 'flag' && !!air;
	const seed = air?.seed ?? 0; // also how heavy this piece is: a row of washing does not lift as one
	const cross = [0, 0, 0];
	cross[3 - ai - thin] = 1;
	return {
		mode: mode === 'flag' ? 1 : 0, axis, base, len, bend, k, phase, flutter, cross,
		// a cloth in the scene wind never waves wider than it is long enough for
		strength: cloth ? Math.min(strength * g, len * 0.22) : strength * g,
		blow: cloth ? [...clothBlow(axis, side, len, windLocal, air.speed * (0.7 + 0.6 * ((seed * 7.3) % 1)) * (1 + 0.22 * Math.sin(2 * Math.PI * ((time * 0.23) % 1000 + seed * 5))), air.up), 1 + seed] : [0, 0, 0, 0]
	};
}

/**
 * Flowing Water's uv offset at `time` for a map with `repeat` — the scroll wraps at one tile so
 * the number stays small; `speed` in tiles per second.
 * @param {any} data @param {number} time @returns {[number, number]}
 */
export function flowOffset(data, time) {
	const speed = clampNum(data?.speed, WATER_DEFAULTS.speed, -10, 10);
	const dir = (clampNum(data?.direction, 0, -360, 360) * Math.PI) / 180;
	const s = time * speed;
	const u = (((s * Math.cos(dir)) % 1) + 1) % 1;
	const v = (((s * Math.sin(dir)) % 1) + 1) % 1;
	return [u, v];
}
