// Scene wind, the PURE half: the wind at a point. Lazy (with windRuntime); the normalizer is windOf.js.
// Everything is a function of the shared clock, so two peers see the same gust and
// no gust is ever sent. `time` is the flow tick's shared seconds (seconds of the UTC day).

/**
 * @typedef {{direction: number, strength: number, gust: number}} Wind
 *   direction: degrees the wind blows TOWARD about +y (0 = +x, 90 = -z), strength: m/s, gust: 0..1
 * @typedef {{shape: 'fan' | 'tunnel' | 'blast', pos: number[], dir: number[], strength: number,
 *   length: number, radius: number, falloff: number}} WindZone  world space, dir = a unit vector
 */

import { MAX_WIND, num } from './windOf.js';
export { MAX_WIND, windOf } from './windOf.js';
/** scene wind and zones together never pass this (m/s) */
export const MAX_WIND_TOTAL = 60;

const TAU = 2 * Math.PI;
// whole cycles per day, so nothing jumps when the clock wraps at UTC midnight
const GUST_A = TAU * 0.31;
const GUST_B = TAU * 0.135;
/** the two gust frequencies in rad/s, for a shader that integrates the gust itself */
export const GUST_RATES = Object.freeze([GUST_A, GUST_B]);

/**
 * The gust at a place, a multiplier about 1 (0.4..1.6 at gust 1). Gusts travel downwind at the
 * wind's own speed, so a field shows them rolling by.
 * @param {Wind} wind @param {number} x @param {number} z @param {number} time
 */
export function gustFactor(wind, x, z, time) {
	if (!wind.gust) return 1;
	const a = (wind.direction * Math.PI) / 180;
	const lag = (x * Math.cos(a) - z * Math.sin(a)) / Math.max(2, wind.strength);
	return 1 + wind.gust * 0.6 * (0.6 * Math.sin(GUST_A * (time - lag)) + 0.4 * Math.sin(GUST_B * (time - lag) + 1.7));
}

/**
 * The gust's two phases at a place and time, wrapped to 0..2pi: what a shader needs to carry a particle through
 * its whole life (32-bit floats cannot hold the seconds of a day times a frequency).
 * @param {Wind} wind @param {number} x @param {number} z @param {number} time @returns {[number, number]}
 */
export function gustPhases(wind, x, z, time) {
	const a = (wind.direction * Math.PI) / 180;
	const t = time - (x * Math.cos(a) - z * Math.sin(a)) / Math.max(2, wind.strength);
	const wrap = (/** @type {number} */ v) => ((v % TAU) + TAU) % TAU;
	return [wrap(GUST_A * t), wrap(GUST_B * t + 1.7)];
}

/**
 * How far the air has carried a particle by `age`, in seconds of steady wind: the gust integrated in closed form over
 * its life, so a live drop never jumps when the gust changes. `now` = its age when `phases` were taken (a trail asks
 * for younger ages of the same particle). The particle shaders hold the same line (particleShader.js,
 * cinematic/fxCover.js).
 * @param {number[]} phases @param {number} gust @param {number} age @param {number} now
 */
export function carriedSeconds(phases, gust, age, now = age) {
	const a = phases[0] - GUST_A * now;
	const b = phases[1] - GUST_B * now;
	return age + gust * 0.6 * ((0.6 / GUST_A) * (Math.cos(a) - Math.cos(a + GUST_A * age)) + (0.4 / GUST_B) * (Math.cos(b) - Math.cos(b + GUST_B * age)));
}

/** seconds a particle takes to be blown along (smoke leaves the chimney upwards, then streams away) */
export const PICKUP = 0.5;
/** the part of the air's way a particle of this age has made, 0..1; the particle shaders hold the same line @param {number} age */
export const pickedUp = (age) => 1 - (PICKUP * (1 - Math.exp(-age / PICKUP))) / Math.max(age, 1e-3);

/**
 * What one zone adds at a point. fan: strongest at the blades, spreading and fading along its
 * length; tunnel: even from end to end; blast: outwards from the middle in every direction.
 * @param {WindZone} q @param {number} x @param {number} y @param {number} z @param {number[]} out added to
 */
function addZone(q, x, y, z, out) {
	const dx = x - q.pos[0];
	const dy = y - q.pos[1];
	const dz = z - q.pos[2];
	const soft = Math.max(1e-3, q.falloff);
	if (q.shape === 'blast') {
		const r = Math.hypot(dx, dy, dz);
		if (r >= q.radius || r < 1e-6) return;
		const k = (q.strength * Math.min(1, (q.radius - r) / (q.radius * soft))) / r;
		out[0] += dx * k;
		out[1] += dy * k;
		out[2] += dz * k;
		return;
	}
	const along = dx * q.dir[0] + dy * q.dir[1] + dz * q.dir[2];
	if (along < 0 || along > q.length) return;
	const t = along / q.length;
	const fan = q.shape === 'fan';
	const radius = q.radius * (fan ? 1 + t : 1);
	const off = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - along * along));
	if (off >= radius) return;
	const k = q.strength * Math.min(1, (radius - off) / (radius * soft)) * (fan ? 1 - t : 1);
	out[0] += q.dir[0] * k;
	out[1] += q.dir[1] * k;
	out[2] += q.dir[2] * k;
}

/** at most this many zones blow at once, first by node id, so every device keeps the same ones */
export const MAX_ZONES = 16;
export const ZONE_SHAPES = Object.freeze(['fan', 'tunnel', 'blast']);
/** the way a zone's object faces @type {Record<string, [number, number, number]>} */
export const ZONE_AXES = Object.freeze({ '+z': [0, 0, 1], '-z': [0, 0, -1], '+x': [1, 0, 0], '-x': [-1, 0, 0], '+y': [0, 1, 0], '-y': [0, -1, 0] });

/**
 * A Wind Zone node's data as a zone (data from a peer or a file: known shape, finite and in range).
 * @param {any} data @param {number[]} pos @param {number[]} dir a unit vector, world space
 * @returns {WindZone | null} null for a place that is no place (not finite, or over 1000 km out): its air would be NaN
 */
export function zoneOf(data, pos, dir) {
	const d = data ?? {};
	if (!pos.every((v) => Math.abs(v) <= 1e6) || !dir.every((v) => Math.abs(v) <= 2)) return null;
	return {
		shape: ZONE_SHAPES.includes(d.shape) ? d.shape : 'fan',
		pos,
		dir,
		strength: d.enabled === false || d.enabled === 0 ? 0 : num(d.strength, 8, -MAX_WIND, MAX_WIND),
		length: num(d.length, 6, 0.1, 200),
		radius: num(d.radius, 1.5, 0.05, 100),
		falloff: num(d.falloff, 0.5, 0, 1)
	};
}

/** a wind as an outside reader wants it: speed (m/s) and heading (degrees, 0 = +x, 90 = -z) @param {number[]} v */
export function windReading(v) {
	const flat = Math.hypot(v[0], v[2]);
	return { speed: Math.hypot(v[0], v[1], v[2]), direction: flat < 1e-6 ? 0 : (Math.atan2(-v[2], v[0]) * 180) / Math.PI };
}

/**
 * The wind at a point (m/s, world space): the scene's wind with its gust, plus every zone.
 * @param {Wind | null} wind @param {WindZone[] | null | undefined} zones
 * @param {number} x @param {number} y @param {number} z @param {number} time @param {number[]} [out]
 */
export function windVector(wind, zones, x, y, z, time, out = [0, 0, 0]) {
	out[0] = out[1] = out[2] = 0;
	if (wind) {
		const a = (wind.direction * Math.PI) / 180;
		const s = wind.strength * gustFactor(wind, x, z, time);
		out[0] = Math.cos(a) * s;
		out[2] = -Math.sin(a) * s;
	}
	if (zones) for (const q of zones) addZone(q, x, y, z, out);
	const len = Math.hypot(out[0], out[1], out[2]);
	if (len > MAX_WIND_TOTAL) for (let i = 0; i < 3; i++) out[i] *= MAX_WIND_TOTAL / len;
	return out;
}

/**
 * The scene wind (m/s) as a push (m/s^2) on something springy: a steady lean downwind with a shiver
 * on top, so hair streams and trembles. Written into `v`. @param {number[]} v @param {number} follow 0..1
 * @param {number} time s @param {number} [phase] a different shiver per bone
 */
export function airPush(v, follow, time, phase = 0) {
	const k = 2 * follow * (1 + 0.3 * Math.sin(time * 5.3 + phase) + 0.2 * Math.sin(time * 8.9 + phase * 1.7));
	v[0] *= k;
	v[1] *= k;
	v[2] *= k;
	return v;
}
