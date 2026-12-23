// A HEIGHT PICTURE MADE FROM A PICTURE THE MATERIAL ALREADY HAS. Pure maths on RGBA pixels (reliefFrom.test.js).
//   normal map  the slopes are all there: they are added up again (Frankot and Chellappa, through a Fourier transform,
//               which also makes the result repeat without a seam). The depth comes out in true proportion.
//   colour      a guess: light is high, dark is deep, after taking out broad light and shade.

/** in-place FFT of `n` complex numbers at `o`, `step` apart @param {Float64Array} re @param {Float64Array} im @param {number} n @param {number} o @param {number} step @param {boolean} back */
function fft(re, im, n, o, step, back) {
	for (let i = 1, j = 0; i < n; i++) {
		let bit = n >> 1;
		for (; j & bit; bit >>= 1) j ^= bit;
		j ^= bit;
		if (i < j) {
			const a = o + i * step, b = o + j * step;
			[re[a], re[b]] = [re[b], re[a]];
			[im[a], im[b]] = [im[b], im[a]];
		}
	}
	for (let len = 2; len <= n; len <<= 1) {
		const ang = ((back ? 2 : -2) * Math.PI) / len, half = len >> 1;
		for (let k = 0; k < half; k++) {
			const c = Math.cos(ang * k), s = Math.sin(ang * k);
			for (let i = k; i < n; i += len) {
				const a = o + i * step, b = a + half * step;
				const x = re[b] * c - im[b] * s, y = re[b] * s + im[b] * c;
				re[b] = re[a] - x;
				im[b] = im[a] - y;
				re[a] += x;
				im[a] += y;
			}
		}
	}
}
/** @param {Float64Array} re @param {Float64Array} im @param {number} n @param {boolean} back */
function fft2(re, im, n, back) {
	for (let y = 0; y < n; y++) fft(re, im, n, y * n, 1, back);
	for (let x = 0; x < n; x++) fft(re, im, n, x, n, back);
}

/** Stretch to 0..255 between the 1st and 99th hundredth. @param {ArrayLike<number>} h @param {number} n */
function spread(h, n) {
	const sorted = Float64Array.from(h).sort();
	const lo = sorted[Math.floor(sorted.length * 0.01)], hi = sorted[Math.floor(sorted.length * 0.99)];
	const range = hi - lo;
	const out = new Uint8ClampedArray(n * n * 4);
	for (let i = 0; i < n * n; i++) {
		out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = range > 1e-9 ? ((h[i] - lo) / range) * 255 : 255;
		out[i * 4 + 3] = 255;
	}
	return { height: out, range };
}

/**
 * @param {ArrayLike<number>} px a tangent-space normal map, green up, n by n (n a power of two)
 * @param {number} n
 * @returns {{height: Uint8ClampedArray, range: number}} range = the height of the relief in widths of the picture
 */
export function heightFromNormals(px, n) {
	const p = new Float64Array(n * n), q = new Float64Array(n * n);
	const pi = new Float64Array(n * n), qi = new Float64Array(n * n);
	for (let i = 0; i < n * n; i++) {
		const x = px[i * 4] / 127.5 - 1, y = px[i * 4 + 1] / 127.5 - 1;
		const z = Math.max(0.12, Math.sqrt(Math.max(0, 1 - x * x - y * y))); // a two-channel map has no blue to read
		p[i] = -x / z; // height per pixel going right
		q[i] = y / z; // and going down the picture (green is up)
	}
	fft2(p, pi, n, false);
	fft2(q, qi, n, false);
	for (let v = 0; v < n; v++)
		for (let u = 0; u < n; u++) {
			const i = v * n + u;
			const wx = (2 * Math.PI * (u > n / 2 ? u - n : u)) / n, wy = (2 * Math.PI * (v > n / 2 ? v - n : v)) / n;
			const d = wx * wx + wy * wy;
			if (!d) {
				p[i] = pi[i] = 0;
				continue;
			}
			// H = -i (wx P + wy Q) / (wx^2 + wy^2)
			const a = (wx * p[i] + wy * q[i]) / d, b = (wx * pi[i] + wy * qi[i]) / d;
			p[i] = b;
			pi[i] = -a;
		}
	fft2(p, pi, n, true);
	const { height, range } = spread(p, n);
	return { height, range: range / (n * n) / n };
}

/** a blur that repeats at the edges: two passes of a running mean @param {Float64Array} src @param {number} n @param {number} r */
function blur(src, n, r) {
	let from = src;
	for (const [step, line] of [[1, n], [n, 1], [1, n], [n, 1]]) {
		const to = new Float64Array(n * n);
		for (let k = 0; k < n; k++) {
			const o = k * line;
			let sum = 0;
			for (let i = -r; i <= r; i++) sum += from[o + ((i + n) % n) * step];
			for (let i = 0; i < n; i++) {
				to[o + i * step] = sum / (2 * r + 1);
				sum += from[o + ((i + r + 1) % n) * step] - from[o + ((i - r + n) % n) * step];
			}
		}
		from = to;
	}
	return from;
}

/** @param {ArrayLike<number>} px sRGB pixels @param {number} n @returns {{height: Uint8ClampedArray, range: number}} */
export function heightFromColor(px, n) {
	const l = new Float64Array(n * n);
	for (let i = 0; i < n * n; i++) l[i] = (0.3 * px[i * 4] + 0.59 * px[i * 4 + 1] + 0.11 * px[i * 4 + 2]) / 255;
	const broad = blur(l, n, n >> 3), fine = blur(l, n, Math.max(1, n >> 8));
	for (let i = 0; i < n * n; i++) l[i] = fine[i] - 0.8 * broad[i];
	return spread(l, n);
}

/**
 * How many metres one unit of texture space covers on a mesh, each way: the mean over its area.
 * @param {{position: any, uv: any, index?: any}} g attributes (getX / getY / getZ, count) @param {number[]} m a 4x4 world matrix, by columns
 * @param {number[]} [range] filled with the smallest and the largest metres any face has
 * @returns {[number, number] | null} null when the UVs have no area
 */
export function uvMetres({ position, uv, index }, m, range) {
	const n = index ? index.count : position.count;
	const every = 3 * Math.max(1, Math.floor(n / 3 / 20000)); // a big mesh is sampled
	const P = (/** @type {number} */ i) => {
		const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
		return [m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z];
	};
	let area = 0, us = 0, vs = 0;
	for (let t = 0; t + 2 < n; t += every) {
		const [i, j, k] = index ? [index.getX(t), index.getX(t + 1), index.getX(t + 2)] : [t, t + 1, t + 2];
		const a = P(i), b = P(j), c = P(k);
		const e = b.map((x, d) => x - a[d]), f = c.map((x, d) => x - a[d]);
		const u1 = uv.getX(j) - uv.getX(i), v1 = uv.getY(j) - uv.getY(i), u2 = uv.getX(k) - uv.getX(i), v2 = uv.getY(k) - uv.getY(i);
		const det = u1 * v2 - u2 * v1;
		const w = Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]);
		if (Math.abs(det) < 1e-12 || !(w > 0)) continue;
		const su = Math.hypot(...e.map((x, d) => (x * v2 - f[d] * v1) / det)), sv = Math.hypot(...e.map((x, d) => (f[d] * u1 - x * u2) / det));
		us += w * su;
		vs += w * sv;
		if (range) (range[0] = Math.min(range[0] ?? su, su, sv)), (range[1] = Math.max(range[1] ?? su, su, sv));
		area += w;
	}
	return area > 0 && Number.isFinite(us + vs) ? [us / area, vs / area] : null;
}

/** Repeats of a picture `metres` wide over `size` metres: whole ones, so a closed shape meets itself; a small thing
 * shows part of one. @param {number} size @param {number} metres */
export const repeatsFor = (size, metres) => {
	const n = size / metres;
	return Math.max(0.02, Math.min(1000, n >= 1 ? Math.round(n) : +n.toFixed(3)));
};
