// Fine relief: a small surface structure (weave, grain, leather, stone, hammered, brushed, grit) as a normal map in
// real metres, fitted to one repeat of the object's own texture space, so it tiles and no tiling has to change. Pure
// maths (tests/unit/reliefCore.test.js); meshBake.js puts the image on the material.

/** kind -> its usual feature size and depth, in metres */
export const RELIEFS = Object.freeze({
	weave: { scale: 0.006, depth: 0.0008 },
	grain: { scale: 0.02, depth: 0.002 },
	leather: { scale: 0.008, depth: 0.0008 },
	stone: { scale: 0.04, depth: 0.004 },
	hammered: { scale: 0.03, depth: 0.0025 },
	brushed: { scale: 0.008, depth: 0.0012 },
	grit: { scale: 0.008, depth: 0.0008 }
});

/** a repeatable 0..1 number for a cell @param {number} x @param {number} y @param {number} s */
function cellHash(x, y, s) {
	let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1440662683);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** @param {number} a @param {number} n */
const wrap = (a, n) => ((a % n) + n) % n;

/** value noise that repeats every (nx, ny) cells @param {number} x @param {number} y @param {number} nx @param {number} ny @param {number} s */
function tileNoise(x, y, nx, ny, s) {
	const xi = Math.floor(x), yi = Math.floor(y);
	const fx = x - xi, fy = y - yi;
	const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
	const x0 = wrap(xi, nx), x1 = wrap(xi + 1, nx), y0 = wrap(yi, ny), y1 = wrap(yi + 1, ny);
	const a = cellHash(x0, y0, s) * (1 - sx) + cellHash(x1, y0, s) * sx;
	const b = cellHash(x0, y1, s) * (1 - sx) + cellHash(x1, y1, s) * sx;
	return a * (1 - sy) + b * sy;
}

/** distances to the nearest two points, one jittered point a cell, repeating @param {number} x @param {number} y @param {number} nx @param {number} ny @param {number} s */
function tileCells(x, y, nx, ny, s) {
	const xi = Math.floor(x), yi = Math.floor(y);
	let d1 = 9, d2 = 9;
	for (let j = -1; j <= 1; j++)
		for (let i = -1; i <= 1; i++) {
			const cx = wrap(xi + i, nx), cy = wrap(yi + j, ny);
			const px = xi + i + 0.15 + 0.7 * cellHash(cx, cy, s), py = yi + j + 0.15 + 0.7 * cellHash(cx, cy, s + 1);
			const d = Math.hypot(px - x, py - y);
			if (d < d1) (d2 = d1), (d1 = d);
			else if (d < d2) d2 = d;
		}
	return [d1, d2];
}

/**
 * The height (0..1) of a relief at (u, v) of one repeat that holds nx by ny features.
 * @param {string} kind @param {number} u @param {number} v @param {number} nx @param {number} ny @param {number} seed
 */
export function reliefHeight(kind, u, v, nx, ny, seed) {
	const x = u * nx, y = v * ny;
	switch (kind) {
		case 'weave': {
			// plain weave: each thread is round and rides over and under the crossing ones (nx, ny are even: reliefPlan)
			const sx = Math.sin(x * Math.PI), sy = Math.sin(y * Math.PI);
			const up = Math.floor(x) % 2 ? -sy : sy, across = Math.floor(y) % 2 ? -sx : sx;
			const warp = Math.sqrt(Math.abs(sx)) * (0.6 + 0.4 * up), weft = Math.sqrt(Math.abs(sy)) * (0.6 - 0.4 * across);
			return Math.max(warp, weft) * (0.88 + 0.12 * tileNoise(x, y, nx, ny, seed));
		}
		case 'grain': {
			// long fibres along v
			const ly = Math.max(1, Math.round(ny / 8));
			const n = tileNoise(x, v * ly, nx, ly, seed) * 0.6 + tileNoise(x * 3, v * ly * 2, nx * 3, ly * 2, seed + 7) * 0.4;
			return 1 - Math.abs(n * 2 - 1);
		}
		case 'leather': {
			const [d1, d2] = tileCells(x, y, nx, ny, seed);
			const e = Math.min(1, (d2 - d1) * 3);
			return e * (2 - e) * (0.85 + 0.15 * tileNoise(x * 3, y * 3, nx * 3, ny * 3, seed + 3));
		}
		case 'stone': {
			let h = 0, a = 0.5;
			for (let k = 0, f = 1; k < 4; k++, f *= 2, a /= 2) h += a * tileNoise(x * f, y * f, nx * f, ny * f, seed + k * 13);
			const [d] = tileCells(x * 2, y * 2, nx * 2, ny * 2, seed + 91);
			return Math.max(0, h - 0.35 * Math.max(0, 1 - d * 4));
		}
		case 'hammered': {
			const [d] = tileCells(x, y, nx, ny, seed);
			return Math.min(1, d * d * 1.6);
		}
		case 'brushed': {
			// fine streaks along u
			const lx = Math.max(1, Math.round(nx / 24));
			return tileNoise(u * lx, y * 2, lx, ny * 2, seed) * 0.6 + tileNoise(u * lx * 3, y, lx * 3, ny, seed + 5) * 0.4;
		}
		default:
			return tileNoise(x, y, nx, ny, seed) * 0.5 + tileNoise(x * 2, y * 2, nx * 2, ny * 2, seed + 9) * 0.5;
	}
}

/** the pixels one feature needs to be drawn at all */
const MIN_PX = 5;

/**
 * Check a request and fit it to the surface: how many features one repeat holds, and the image size.
 * @param {{kind?: any, scale?: any, depth?: any, size?: any}} raw @param {number[]} metres one texture repeat on the surface, along u and v
 * @returns {{error: string} | {kind: string, scale: number, depth: number, size: number, nx: number, ny: number, metres: number[], coarser: boolean}}
 */
export function reliefPlan(raw, metres) {
	const kind = String(raw?.kind ?? '');
	if (!Object.hasOwn(RELIEFS, kind)) return { error: 'kind: one of ' + Object.keys(RELIEFS).join(', ') };
	const usual = /** @type {any} */ (RELIEFS)[kind];
	const scale = raw.scale === undefined ? usual.scale : Number(raw.scale);
	if (!(scale > 0) || scale > 10) return { error: 'scale: metres, the size of one feature, above 0 and at most 10' };
	const depth = raw.depth === undefined ? (usual.depth * scale) / usual.scale : Number(raw.depth);
	if (!(depth > 0) || depth > 1) return { error: 'depth: metres, above 0 and at most 1' };
	if (!(metres[0] > 0) || !(metres[1] > 0)) return { error: 'its texture space has no size to fit the relief to; unwrap it first' };
	const fit = [metres[0] / scale, metres[1] / scale];
	const asked = raw.size === undefined ? 0 : Number(raw.size);
	if (raw.size !== undefined && ![256, 512, 1024].includes(asked)) return { error: 'size: 256, 512 or 1024 pixels' };
	const size = asked || (Math.max(...fit) * 8 <= 512 ? 512 : 1024);
	const most = Math.floor(size / MIN_PX / 2) * 2;
	const [nx, ny] = fit.map((n) => Math.max(2, Math.min(most, Math.round(n / 2) * 2)));
	return { kind, scale: Math.max(metres[0] / nx, metres[1] / ny), depth, size, nx, ny, metres, coarser: Math.max(...fit) > most * 1.2 };
}

/**
 * The normal map of a planned relief, RGBA, top row first. `flipY` as the texture will be shown (false = glTF style);
 * `invertGreen` stores -y, for a material the app shows with a negative normalScale.y (meshBakeCore has the same rule).
 * @param {{kind: string, depth: number, size: number, nx: number, ny: number, metres: number[]}} plan
 * @param {{flipY?: boolean, invertGreen?: boolean, seed?: number}} [opts] @returns {Uint8ClampedArray}
 */
export function reliefNormals(plan, opts = {}) {
	const { kind, depth, size, nx, ny, metres } = plan;
	const flipY = opts.flipY !== false;
	const seed = opts.seed ?? 1;
	const h = new Float32Array(size * size);
	for (let y = 0; y < size; y++)
		for (let x = 0; x < size; x++) h[y * size + x] = reliefHeight(kind, (x + 0.5) / size, flipY ? 1 - (y + 0.5) / size : (y + 0.5) / size, nx, ny, seed) * depth;
	const out = new Uint8ClampedArray(size * size * 4);
	const du = (2 * metres[0]) / size, dv = ((flipY ? -2 : 2) * metres[1]) / size;
	for (let y = 0; y < size; y++) {
		const up = ((y + size - 1) % size) * size, down = ((y + 1) % size) * size;
		for (let x = 0; x < size; x++) {
			const nX = -(h[y * size + ((x + 1) % size)] - h[y * size + ((x + size - 1) % size)]) / du;
			const nY = (-(h[down + x] - h[up + x]) / dv) * (opts.invertGreen ? -1 : 1);
			const l = Math.hypot(nX, nY, 1);
			const o = (y * size + x) * 4;
			out[o] = Math.round((nX / l / 2 + 0.5) * 255);
			out[o + 1] = Math.round((nY / l / 2 + 0.5) * 255);
			out[o + 2] = Math.round((1 / l / 2 + 0.5) * 255);
			out[o + 3] = 255;
		}
	}
	return out;
}
