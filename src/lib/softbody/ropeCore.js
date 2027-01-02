// Ropes, cables and chains, the PURE half (imports nothing): the normalizer, the curve a hanging rope
// takes, and the tube or links drawn along it.

/**
 * @typedef {{uuid?: string, at: number[]}} RopeEnd  at = a place in that object's space (no uuid: in the rope's own)
 * @typedef {{style: string, radius: number, length: number, a: RopeEnd, b: RopeEnd | null, still: boolean, load: boolean,
 *   wind: number, collide: boolean}} Rope  b null = the end hangs free
 */

export const ROPE_STYLES = Object.freeze(['rope', 'cable', 'chain']);
export const MAX_ROPE_LENGTH = 200;

const UUID = /^[\w-]{1,64}$/;
/** @param {any} v @param {number} lo @param {number} hi @param {number} d */
const num = (v, lo, hi, d) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

/** @param {any} raw @returns {RopeEnd | null} */
function endOf(raw) {
	if (!raw || typeof raw !== 'object') return null;
	const at = raw.at;
	if (!Array.isArray(at) || at.length !== 3 || !at.every((k) => typeof k === 'number' && Number.isFinite(k) && Math.abs(k) <= 1e4)) return null;
	/** @type {RopeEnd} */
	const end = { at: at.slice() };
	if (typeof raw.uuid === 'string' && UUID.test(raw.uuid)) end.uuid = raw.uuid;
	return end;
}

/**
 * The one normalizer (wire, save, undo, tool): known keys only, finite and in range.
 * @param {any} raw @returns {Rope | null} null = not a rope
 */
export function ropeOf(raw) {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const style = ROPE_STYLES.includes(raw.style) ? raw.style : 'rope';
	const b = endOf(raw.b);
	return {
		style,
		radius: num(raw.radius, 0.002, 1, style === 'chain' ? 0.03 : 0.02),
		length: num(raw.length, 0.05, MAX_ROPE_LENGTH, 2),
		a: endOf(raw.a) ?? { at: [0, 0, 0] },
		b,
		// a rope with a loose end has no still shape to keep but straight down
		still: raw.still === true,
		load: raw.load === true && b !== null,
		wind: num(raw.wind, 0, 3, 1),
		collide: raw.collide !== false
	};
}

/**
 * The curve of a rope of `length` between two points, hanging still. Taut when the points are further
 * apart than the rope is long. Points are spaced evenly ALONG the rope.
 * @param {number[]} a @param {number[]} b @param {number} length @param {number} n points, 2 at least
 * @returns {Float32Array} n xyz
 */
export function hang(a, b, length, n) {
	const out = new Float32Array(n * 3);
	const dx = b[0] - a[0];
	const dz = b[2] - a[2];
	const h = b[1] - a[1];
	const d = Math.hypot(dx, dz);
	const straight = Math.hypot(d, h);
	const last = n - 1;
	if (length <= straight * 1.0001) {
		for (let i = 0; i < n; i++) {
			const t = i / last;
			out[i * 3] = a[0] + dx * t;
			out[i * 3 + 1] = a[1] + h * t;
			out[i * 3 + 2] = a[2] + dz * t;
		}
		return out;
	}
	if (d < length * 1e-3) {
		// both ends over one another: down to the loop, and up again
		const down = (length - h) / 2;
		for (let i = 0; i < n; i++) {
			const s = (i / last) * length;
			const t = i / last;
			out[i * 3] = a[0] + dx * t;
			out[i * 3 + 1] = s <= down ? a[1] - s : a[1] - down + (s - down);
			out[i * 3 + 2] = a[2] + dz * t;
		}
		return out;
	}
	// sinh(k) / k = sqrt(length^2 - h^2) / d, k = d / 2c: one root, bisected
	const want = Math.sqrt(length * length - h * h) / d;
	let lo = 1e-6;
	let hi = 1;
	while (Math.sinh(hi) / hi < want && hi < 600) hi *= 2;
	for (let i = 0; i < 60; i++) {
		const k = (lo + hi) / 2;
		if (Math.sinh(k) / k < want) lo = k;
		else hi = k;
	}
	const c = d / (lo + hi);
	// where the lowest point sits, from the first end
	const low = d / 2 - c * Math.atanh(h / length);
	const s0 = c * Math.sinh(-low / c);
	const y0 = c * Math.cosh(-low / c);
	for (let i = 0; i < n; i++) {
		const x = low + c * Math.asinh((s0 + (i / last) * length) / c);
		out[i * 3] = a[0] + (dx * x) / d;
		out[i * 3 + 1] = a[1] + c * Math.cosh((x - low) / c) - y0;
		out[i * 3 + 2] = a[2] + (dz * x) / d;
	}
	return out;
}

/** particles for a swinging rope @param {number} length @param {number} cap */
export const ropePoints = (length, cap) => Math.max(4, Math.min(cap, Math.round(length * 6) + 1));

/**
 * A frame at every point that does not twist along the rope (each turned from the last by the bend only).
 * @param {ArrayLike<number>} p n xyz @returns {{t: Float32Array, u: Float32Array, v: Float32Array}}
 */
export function frames(p) {
	const n = p.length / 3;
	const t = new Float32Array(n * 3);
	const u = new Float32Array(n * 3);
	const v = new Float32Array(n * 3);
	let ux = 0;
	let uy = 0;
	let uz = 0;
	let px = 0;
	let py = -1;
	let pz = 0;
	for (let i = 0; i < n; i++) {
		const a = Math.max(0, i - 1) * 3;
		const b = Math.min(n - 1, i + 1) * 3;
		let x = p[b] - p[a];
		let y = p[b + 1] - p[a + 1];
		let z = p[b + 2] - p[a + 2];
		const len = Math.hypot(x, y, z);
		if (len > 1e-9) {
			x /= len;
			y /= len;
			z /= len;
		} else {
			x = px;
			y = py;
			z = pz;
		}
		if (i === 0) {
			// any direction square to the start, picked the same way on every device
			if (Math.abs(y) < 0.9) [ux, uy, uz] = [-z, 0, x];
			else [ux, uy, uz] = [0, z, -y];
		}
		const k = ux * x + uy * y + uz * z;
		let wx = ux - k * x;
		let wy = uy - k * y;
		let wz = uz - k * z;
		let l = Math.hypot(wx, wy, wz);
		if (l < 1e-6) {
			[wx, wy, wz] = Math.abs(y) < 0.9 ? [-z, 0, x] : [0, z, -y];
			l = Math.hypot(wx, wy, wz);
		}
		ux = wx / l;
		uy = wy / l;
		uz = wz / l;
		t.set([x, y, z], i * 3);
		u.set([ux, uy, uz], i * 3);
		v.set([y * uz - z * uy, z * ux - x * uz, x * uy - y * ux], i * 3);
		px = x;
		py = y;
		pz = z;
	}
	return { t, u, v };
}
