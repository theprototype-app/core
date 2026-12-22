// Scene wind, the PURE half (imports nothing): the normalizer every boundary uses and the wind
// at a point. Everything is a function of the shared clock, so two peers see the same gust and
// no gust is ever sent. `time` is the flow tick's shared seconds (seconds of the UTC day).

/**
 * @typedef {{direction: number, strength: number, gust: number}} Wind
 *   direction: degrees the wind blows TOWARD about +y (0 = +x, 90 = -z), strength: m/s, gust: 0..1
 * @typedef {{shape: 'fan' | 'tunnel' | 'blast', pos: number[], dir: number[], strength: number,
 *   length: number, radius: number, falloff: number}} WindZone  world space, dir = a unit vector
 */

export const MAX_WIND = 40;
/** scene wind and zones together never pass this (m/s) */
export const MAX_WIND_TOTAL = 60;

const TAU = 2 * Math.PI;
// whole cycles per day, so nothing jumps when the clock wraps at UTC midnight
const GUST_A = TAU * 0.31;
const GUST_B = TAU * 0.135;

/** @param {any} v @param {number} d @param {number} lo @param {number} hi */
const num = (v, d, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

/**
 * The one normalizer (wire, save, undo, tool): known keys only, finite and in range.
 * @param {any} raw @returns {Wind | null} null = still air
 */
export function windOf(raw) {
	if (!raw || typeof raw !== 'object') return null;
	const strength = num(raw.strength, 0, 0, MAX_WIND);
	if (!strength) return null;
	const deg = num(raw.direction, 0, -1e6, 1e6);
	const direction = deg >= -180 && deg <= 180 ? deg : ((((deg + 180) % 360) + 360) % 360) - 180;
	return { direction, strength, gust: num(raw.gust, 0.5, 0, 1) };
}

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
