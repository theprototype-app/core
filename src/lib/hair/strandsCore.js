// LONG HAIR, THE NUMBERS (pure, lazy). A mesh grows about a hundred GUIDE hairs that are simulated (gravity, wind, their own
// spring, the head they lie on); the thousands that are drawn are blends of the three nearest guides (hairStrands.js).
// Everything a hair hangs on is in the mesh's own space, so a scaled, turned or skinned head needs nothing extra: a guide
// is carried by one matrix, mesh space to world.

/** points along one guide */
export const POINTS = 12;
/** cells along one side of the distance grid */
const GRID = 24;

/** One guide as a smooth line of `rows` points (Catmull-Rom through its own), four numbers each: a curl needs more corners than the
 * simulation does. @param {ArrayLike<number>} from @param {number} o @param {Float32Array} out @param {number} at @param {number} rows */
export function smoothGuide(from, o, out, at, rows) {
	for (let r = 0; r < rows; r++) {
		const x = (r / (rows - 1)) * (POINTS - 1);
		const k = Math.min(POINTS - 2, Math.floor(x));
		const t = x - k;
		for (let c = 0; c < 3; c++) {
			const p1 = from[o + k * 3 + c];
			const p2 = from[o + k * 3 + 3 + c];
			const p0 = k ? from[o + k * 3 - 3 + c] : 2 * p1 - p2;
			const p3 = k < POINTS - 2 ? from[o + k * 3 + 6 + c] : 2 * p2 - p1;
			out[at + r * 4 + c] = p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
		}
	}
}

/** @param {number} seed @returns {() => number} 0..1, the same on every device */
export function randomOf(seed) {
	let s = (seed >>> 0) || 1;
	return () => {
		s ^= s << 13;
		s ^= s >>> 17;
		s ^= s << 5;
		s >>>= 0;
		return s / 4294967296;
	};
}

/** @typedef {{ position: ArrayLike<number>, normal: ArrayLike<number>, uv: ArrayLike<number> | null, index: ArrayLike<number> | null }} Surface plain arrays, three (uv: two) numbers a vertex
 * @typedef {{ count: number, at: Float32Array, normal: Float32Array, uv: Float32Array, vertex: Uint32Array }} Roots vertex = the nearest corner (a skinned root moves with its bones) */

/** Points spread over the surface where `grows` says so; any first part of the list is spread as well as the whole, so a level
 * of detail is just a shorter list. @param {Surface} s @param {number} count @param {number} seed
 * @param {(x: number, y: number, z: number) => boolean} grows @returns {Roots} */
export function scatterRoots(s, count, seed, grows) {
	const tris = Math.floor((s.index ? s.index.length : s.position.length / 3) / 3);
	const at = (/** @type {number} */ k) => (s.index ? s.index[k] : k);
	const p = s.position;
	const sums = new Float64Array(tris);
	let sum = 0;
	for (let t = 0; t < tris; t++) {
		const [a, b, c] = [at(t * 3) * 3, at(t * 3 + 1) * 3, at(t * 3 + 2) * 3];
		const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
		const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
		const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
		if (Number.isFinite(area)) sum += area;
		sums[t] = sum;
	}
	const out = { count: 0, at: new Float32Array(count * 3), normal: new Float32Array(count * 3), uv: new Float32Array(count * 2), vertex: new Uint32Array(count) };
	if (!(sum > 0)) return out;
	const random = randomOf(seed);
	const start = random();
	const tries = count * 12;
	// where to begin looking for a share of the area: the first triangle past each of `tris` even steps
	const guide = new Uint32Array(tris + 1);
	for (let g = 0, t = 0; g <= tris; g++) {
		while (t < tris - 1 && sums[t] <= (g / tris) * sum) t++;
		guide[g] = t;
	}
	for (let i = 0; i < tries && out.count < count; i++) {
		const want = ((start + i * 0.6180339887498949) % 1) * sum;
		let lo = guide[Math.floor((want / sum) * tris)];
		while (lo > 0 && sums[lo - 1] > want) lo--;
		while (lo < tris - 1 && sums[lo] <= want) lo++;
		let u = random();
		let v = random();
		if (u + v > 1) {
			u = 1 - u;
			v = 1 - v;
		}
		const w = 1 - u - v;
		const a = at(lo * 3), b = at(lo * 3 + 1), c = at(lo * 3 + 2);
		const x = p[a * 3] * w + p[b * 3] * u + p[c * 3] * v;
		const y = p[a * 3 + 1] * w + p[b * 3 + 1] * u + p[c * 3 + 1] * v;
		const z = p[a * 3 + 2] * w + p[b * 3 + 2] * u + p[c * 3 + 2] * v;
		if (!grows(x, y, z)) continue;
		const n = out.count++;
		const m = s.normal;
		const nx = m[a * 3] * w + m[b * 3] * u + m[c * 3] * v;
		const ny = m[a * 3 + 1] * w + m[b * 3 + 1] * u + m[c * 3 + 1] * v;
		const nz = m[a * 3 + 2] * w + m[b * 3 + 2] * u + m[c * 3 + 2] * v;
		const l = Math.hypot(nx, ny, nz) || 1;
		out.at[n * 3] = x;
		out.at[n * 3 + 1] = y;
		out.at[n * 3 + 2] = z;
		out.normal[n * 3] = nx / l;
		out.normal[n * 3 + 1] = ny / l;
		out.normal[n * 3 + 2] = nz / l;
		if (s.uv) for (let k = 0; k < 2; k++) out.uv[n * 2 + k] = s.uv[a * 2 + k] * w + s.uv[b * 2 + k] * u + s.uv[c * 2 + k] * v;
		out.vertex[n] = w >= u && w >= v ? a : u >= v ? b : c;
	}
	return out;
}

/** `count` of the roots, each as far from the others as it can be: the guides. @param {Roots} r @param {number} count @returns {number[]} */
export function pickGuides(r, count) {
	const n = Math.min(r.count, 3000);
	if (!n) return [];
	const far = new Float32Array(n).fill(Infinity);
	const out = [0];
	while (out.length < Math.min(count, n)) {
		const g = out[out.length - 1] * 3;
		let best = -1;
		let most = 0;
		for (let i = 0; i < n; i++) {
			const d = (r.at[i * 3] - r.at[g]) ** 2 + (r.at[i * 3 + 1] - r.at[g + 1]) ** 2 + (r.at[i * 3 + 2] - r.at[g + 2]) ** 2;
			if (d < far[i]) far[i] = d;
			if (far[i] > most) [most, best] = [far[i], i];
		}
		if (best < 0) break;
		out.push(best);
	}
	return out;
}

/** The three nearest of `points` to a place and how much each counts (they sum to 1; the nearest first).
 * @param {ArrayLike<number>} points @param {number} count @param {number} x @param {number} y @param {number} z @param {number[]} out [i, j, k, wi, wj, wk] */
export function nearestThree(points, count, x, y, z, out) {
	let [a, b, c] = [0, 0, 0];
	let [da, db, dc] = [Infinity, Infinity, Infinity];
	for (let i = 0; i < count; i++) {
		const d = (points[i * 3] - x) ** 2 + (points[i * 3 + 1] - y) ** 2 + (points[i * 3 + 2] - z) ** 2;
		if (d < da) [a, b, c, da, db, dc] = [i, a, b, d, da, db];
		else if (d < db) [b, c, db, dc] = [i, b, d, db];
		else if (d < dc) [c, dc] = [i, d];
	}
	if (count < 2) [b, db] = [a, Infinity];
	if (count < 3) [c, dc] = [a, Infinity];
	const [wa, wb, wc] = [1 / (da + 1e-9), 1 / (db + 1e-9), 1 / (dc + 1e-9)];
	const sum = wa + wb + wc;
	[out[0], out[1], out[2], out[3], out[4], out[5]] = [a, b, c, wa / sum, wb / sum, wc / sum];
	return out;
}

/** @typedef {{ min: number[], cell: number[], data: Float32Array }} Field how far outside the surface (below 0 = inside), on a grid round the mesh */

/** The mesh as a distance field, from points on it: good to about a cell, which a hair's thickness covers.
 * @param {Roots} on roots over the WHOLE surface @param {number[]} lo @param {number[]} hi its box @returns {Field} */
export function fieldOf(on, lo, hi) {
	const pad = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * 0.12 + 1e-6;
	const min = lo.map((v) => v - pad);
	const cell = hi.map((v, i) => (v + pad - min[i]) / (GRID - 1));
	const data = new Float32Array(GRID ** 3);
	// close to the surface the nearest point's own plane says it better than the way to the point
	const close = (Math.max(...cell) * 2) ** 2;
	for (let k = 0, o = 0; k < GRID; k++)
		for (let j = 0; j < GRID; j++)
			for (let i = 0; i < GRID; i++, o++) {
				const [x, y, z] = [min[0] + i * cell[0], min[1] + j * cell[1], min[2] + k * cell[2]];
				let best = Infinity;
				let side = 1;
				for (let n = 0; n < on.count * 3; n += 3) {
					const [dx, dy, dz] = [x - on.at[n], y - on.at[n + 1], z - on.at[n + 2]];
					const d = dx * dx + dy * dy + dz * dz;
					if (d < best) {
						best = d;
						side = dx * on.normal[n] + dy * on.normal[n + 1] + dz * on.normal[n + 2];
					}
				}
				data[o] = best < close ? side : side < 0 ? -Math.sqrt(best) : Math.sqrt(best);
			}
	return { min, cell, data };
}

/** Distance and the way out at a point: writes [d, nx, ny, nz]; past the grid it is simply outside.
 * @param {Field} f @param {number} x @param {number} y @param {number} z @param {number[]} out */
export function fieldAt(f, x, y, z, out) {
	const [u, v, w] = [(x - f.min[0]) / f.cell[0], (y - f.min[1]) / f.cell[1], (z - f.min[2]) / f.cell[2]];
	out[0] = 1e9;
	if (!(u >= 0 && v >= 0 && w >= 0 && u < GRID - 1 && v < GRID - 1 && w < GRID - 1)) return out;
	const [i, j, k] = [Math.floor(u), Math.floor(v), Math.floor(w)];
	const [a, b, c] = [u - i, v - j, w - k];
	const o = i + GRID * (j + GRID * k);
	const D = f.data;
	const G2 = GRID * GRID;
	const [p000, p100, p010, p110] = [D[o], D[o + 1], D[o + GRID], D[o + GRID + 1]];
	const [p001, p101, p011, p111] = [D[o + G2], D[o + G2 + 1], D[o + G2 + GRID], D[o + G2 + GRID + 1]];
	const lerp = (/** @type {number} */ p, /** @type {number} */ q, /** @type {number} */ t) => p + (q - p) * t;
	const y0 = lerp(lerp(p000, p100, a), lerp(p010, p110, a), b);
	const y1 = lerp(lerp(p001, p101, a), lerp(p011, p111, a), b);
	out[0] = lerp(y0, y1, c);
	const gx = lerp(lerp(p100 - p000, p110 - p010, b), lerp(p101 - p001, p111 - p011, b), c) / f.cell[0];
	const gy = lerp(lerp(p010 - p000, p110 - p100, a), lerp(p011 - p001, p111 - p101, a), c) / f.cell[1];
	const gz = (y1 - y0) / f.cell[2];
	const l = Math.hypot(gx, gy, gz) || 1;
	out[1] = gx / l;
	out[2] = gy / l;
	out[3] = gz / l;
	return out;
}

/** how much of a parting there is this far forward: all of it over the face, none behind the crown @param {number} z */
export const partedAt = (z) => Math.min(1, Math.max(0, 0.75 + z * 3));

/** The lock a hair belongs to: the nearest of the first `count` points, where some locks reach further than others: the same size
 * everywhere looks like feathers. @param {ArrayLike<number>} points @param {number} count @param {number} x @param {number} y @param {number} z */
export function lockAt(points, count, x, y, z) {
	let best = 0;
	let least = Infinity;
	for (let i = 0; i < count; i++) {
		const d = ((points[i * 3] - x) ** 2 + (points[i * 3 + 1] - y) ** 2 + (points[i * 3 + 2] - z) ** 2) * (0.4 + 1.8 * ((i * 0.7548776662) % 1));
		if (d < least) [least, best] = [d, i];
	}
	return best;
}

/** Which way the hair is combed where it leaves the head, in the head's frame (y up, z the face). Unit length is not needed.
 * @param {'down' | 'back' | 'parted'} comb @param {number} x @param {number} z from the middle @returns {[number, number, number]} */
export function combAt(comb, x, z) {
	if (comb === 'back') {
		// all of it runs to the crown, and from there out and down like the spokes of a wheel
		const b = Math.min(1, Math.max(0, (-0.08 - z) * 5));
		return [x * (0.4 + 1.8 * b) + 0.06 * b, -0.35 - 0.5 * b, -1 + 0.4 * b];
	}
	if (comb === 'parted') {
		// the parting ends at the crown: behind it the hair falls back and down, closed
		const front = partedAt(z);
		const side = (x < 0 ? -1.05 : 1.05) * front + Math.max(-0.7, Math.min(0.7, x * 2)) * (1 - front);
		// at the hairline it goes up and back before it falls: hair does not start flat across a forehead
		const edge = Math.min(1, Math.max(0, (z - 0.05) * 2.5));
		return [side * (1 - 0.3 * edge), -0.3 + 0.55 * edge, -0.45 - 0.55 * (1 - front) - 0.2 * edge];
	}
	const r = Math.hypot(x, z) || 1;
	return [(0.5 * x) / r, -1, (0.5 * z) / r];
}

/** How far down the head hair grows, on this side of it: `front` -1 back .. 1 face. A combed-back or parted head keeps its face free.
 * @param {number} cover @param {string} comb @param {number} front */
export const hairline = (cover, comb, front) => (comb === 'down' ? cover : cover * (1 - 0.6 * Math.min(1, Math.max(0, front * 1.4))));

/** @typedef {{ count: number, points: Float32Array, before: Float32Array, rest: Float32Array, grip: Float32Array, cut: Float32Array, step: number, ready: boolean }} Guides
 * points / before = world, rest = the combed shape in mesh space; grip = how firmly the comb holds a guide there (0..1: hair swept off a face); step = the length of one link, world; cut = the part of it each guide is left with */

/** @param {number} count @returns {Guides} */
export const guidesOf = (count) => ({ count, points: new Float32Array(count * POINTS * 3), before: new Float32Array(count * POINTS * 3), rest: new Float32Array(count * POINTS * 3), grip: new Float32Array(count), cut: new Float32Array(count).fill(1), step: 0.1, ready: false });

const hit = [0, 0, 0, 0];
/** mesh space to world (and back) for one guide: three.js column order, 16 numbers @param {ArrayLike<number>} m @param {number} o @param {number} x @param {number} y @param {number} z @param {number[]} out */
function carry(m, o, x, y, z, out) {
	out[0] = m[o] * x + m[o + 4] * y + m[o + 8] * z + m[o + 12];
	out[1] = m[o + 1] * x + m[o + 5] * y + m[o + 9] * z + m[o + 13];
	out[2] = m[o + 2] * x + m[o + 6] * y + m[o + 10] * z + m[o + 14];
}
const a3 = [0, 0, 0];
const b3 = [0, 0, 0];
const link = new Float64Array((POINTS - 1) * 3);
const [error, upper, pull] = [new Float64Array(POINTS - 1), new Float64Array(POINTS - 1), new Float64Array(POINTS - 1)];

/** Every link of one guide back to its length, all of them at once: solved one after the other, a hair whips and swings twice as fast as it should
 * (Han and Harada 2013). The root stays. @param {Float32Array} P @param {number} o @param {number} step */
export function keepLength(P, o, step) {
	const n = POINTS - 1;
	for (let j = 0; j < n; j++) {
		const q = o + j * 3;
		const [x, y, z] = [P[q + 3] - P[q], P[q + 4] - P[q + 1], P[q + 5] - P[q + 2]];
		const l = Math.hypot(x, y, z) || 1e-9;
		[link[j * 3], link[j * 3 + 1], link[j * 3 + 2]] = [x / l, y / l, z / l];
		error[j] = l - step;
	}
	// one line down, one line up: each link pulls only on the two beside it
	for (let j = 0; j < n; j++) {
		const side = j ? -(link[j * 3] * link[j * 3 - 3] + link[j * 3 + 1] * link[j * 3 - 2] + link[j * 3 + 2] * link[j * 3 - 1]) : 0;
		const d = (j ? 2 : 1) - (j ? side * upper[j - 1] : 0);
		const next = j < n - 1 ? -(link[j * 3] * link[j * 3 + 3] + link[j * 3 + 1] * link[j * 3 + 4] + link[j * 3 + 2] * link[j * 3 + 5]) : 0;
		const safe = d > 0.02 ? d : 0.02;
		upper[j] = next / safe;
		pull[j] = (error[j] - (j ? side * pull[j - 1] : 0)) / safe;
	}
	for (let j = n - 2; j >= 0; j--) pull[j] -= upper[j] * pull[j + 1];
	for (let j = 0; j < n; j++) {
		const q = o + j * 3;
		for (let c = 0; c < 3; c++) {
			const by = link[j * 3 + c] * pull[j];
			P[q + 3 + c] -= by;
			if (j) P[q + c] += by;
		}
	}
}

/**
 * One step of `h` seconds. Position based: move, pull toward the combed shape, keep the links' length, stay out of the head.
 * @param {Guides} g @param {ArrayLike<number>} to @param {ArrayLike<number>} back per guide: mesh space to world, and its inverse
 * @param {Field} field @param {{ hold: number, gravity: number, damping: number, wind: number[], gap: number, at?: ArrayLike<number>, fastest?: number, cling?: number }} p
 * wind = m/s^2, gap = how far off the head hair lies, mesh units, at = `to` on the way there, fastest = m/s, cling = how wet it sticks @param {number} h
 */
export function stepGuides(g, to, back, field, p, h) {
	const { points: P, before: B, rest } = g;
	const at = p.at ?? to; // where the head is by this step; `to` is where the frame ends
	const most = (p.fastest ?? Infinity) * h;
	const keep = Math.max(0, 1 - p.damping * h);
	const [gx, gy, gz] = [p.wind[0] * h * h, (p.wind[1] - 9.81 * p.gravity) * h * h, p.wind[2] * h * h];
	for (let i = 0; i < g.count; i++) {
		const o = i * POINTS * 3;
		const m = i * 16;
		const step = g.step * g.cut[i];
		carry(at, m, rest[o], rest[o + 1], rest[o + 2], a3);
		for (let c = 0; c < 3; c++) B[o + c] = P[o + c] = a3[c];
		// a little of each guide's own time in the wind, so a gust does not move them as one
		const own = 0.8 + 0.4 * ((i * 0.618) % 1);
		for (let k = 1; k < POINTS; k++) {
			const q = o + k * 3;
			const t = k / (POINTS - 1);
			const [x, y, z] = [P[q], P[q + 1], P[q + 2]];
			// air drags the tips along and the head shelters the roots
			const w = own * Math.min(1, t * 2);
			const [vx, vy, vz] = [x - B[q], y - B[q + 1], z - B[q + 2]];
			const v = Math.hypot(vx, vy, vz);
			const go = v > most ? (keep * most) / v : keep; // the head pulled it along: that is not a throw
			P[q] += vx * go + gx * w;
			P[q + 1] += Math.min(vy * go, most * 0.25) + gy; // a turning head throws hair out, hardly up over itself
			P[q + 2] += vz * go + gz * w;
			[B[q], B[q + 1], B[q + 2]] = [x, y, z];
			const pull = k === 1 ? 0.6 : p.hold ** 3 * 0.3 + p.hold ** 2 * 0.06 * (1 - t) + g.grip[i] * 0.12 * Math.max(0, 1 - t * 2.2);
			if (pull > 0) {
				carry(at, m, rest[q], rest[q + 1], rest[q + 2], a3);
				for (let c = 0; c < 3; c++) P[q + c] += (a3[c] - P[q + c]) * pull;
			}
		}
		for (let round = 0; round < 3; round++) {
			keepLength(P, o, step);
			if (round === 0) continue;
			for (let k = 1; k < POINTS; k++) {
				const q = o + k * 3;
				carry(back, m, P[q], P[q + 1], P[q + 2], a3);
				fieldAt(field, a3[0], a3[1], a3[2], hit);
				const deep = p.gap * (0.4 + 0.6 * Math.min(1, k / 3)) - hit[0];
				if (deep <= 0) {
					// soaked hair sticks to what it lies near
					const near = p.cling ? 1 + deep / (p.gap * 14) : 0;
					if (near <= 0) continue;
					const by = deep * near * /** @type {number} */ (p.cling);
					carry(to, m, a3[0] + hit[1] * by, a3[1] + hit[2] * by, a3[2] + hit[3] * by, b3);
					// not up under a chin: there it hangs free
					const [wx, wy, wz] = [b3[0] - P[q], b3[1] - P[q + 1], b3[2] - P[q + 2]];
					const held = Math.min(1, Math.max(0, 1 - (1.6 * wy) / (Math.hypot(wx, wy, wz) || 1)));
					P[q] += wx * held;
					P[q + 1] += wy * held;
					P[q + 2] += wz * held;
					continue;
				}
				carry(to, m, a3[0] + hit[1] * deep, a3[1] + hit[2] * deep, a3[2] + hit[3] * deep, b3);
				for (let c = 0; c < 3; c++) {
					P[q + c] = b3[c];
					B[q + c] += (b3[c] - B[q + c]) * 0.3; // it rubs
				}
			}
		}
	}
}

/** Comb the guides: from each root along the comb, bending over to hang, round the head; then let them settle.
 * @param {Guides} g @param {Roots} roots @param {number[]} ids the roots that are guides @param {ArrayLike<number>} to @param {ArrayLike<number>} back
 * @param {Field} field @param {{ length: number, hold: number, keep?: boolean, comb: (x: number, y: number, z: number) => number[], grip?: (x: number, y: number, z: number) => number, cut?: (x: number, y: number, z: number) => number, down: number[], gap: number, height: number }} p mesh units, mesh space; height = the head's
 * @param {number} worldStep one link in metres */
export function combGuides(g, roots, ids, to, back, field, p, worldStep) {
	g.step = worldStep;
	for (let i = 0; i < g.count; i++) {
		const r = ids[i] * 3;
		g.cut[i] = p.cut?.(roots.at[r], roots.at[r + 1], roots.at[r + 2]) ?? 1;
		const link = (p.length * g.cut[i]) / (POINTS - 1);
		const o = i * POINTS * 3;
		const n = [roots.normal[r], roots.normal[r + 1], roots.normal[r + 2]];
		const c = p.comb(roots.at[r], roots.at[r + 1], roots.at[r + 2]);
		const cl = Math.hypot(c[0], c[1], c[2]) || 1;
		const at = [roots.at[r], roots.at[r + 1], roots.at[r + 2]];
		g.rest.set(at, o);
		let far = 0;
		const grip = (g.grip[i] = p.grip?.(at[0], at[1], at[2]) ?? 0);
		for (let k = 1; k < POINTS; k++) {
			const t = k / (POINTS - 1);
			// limp hair lies down on the head and turns down within a third of it, however long it is; firm hair stands and keeps its way
			const firm = p.hold * p.hold;
			const out = (1 - t * (1 - 0.7 * firm)) * (0.1 + 1.6 * firm + 0.35 * p.hold * Math.max(0, 1 - k / 2));
			const gone = (k * link) / p.height;
			const limp = Math.max(0, gone - 0.06 - 0.12 * grip) * 3.2;
			const fall = Math.min(1, limp + (Math.max(0, t - 0.3 * grip) * 0.4 * (1 - 0.8 * firm) - limp) * Math.min(1, firm * 1.6));
			const d = [0, 1, 2].map((q) => n[q] * out + (c[q] / cl) * (1 - fall) * (1 - 0.75 * firm) + p.down[q] * (fall - 0.3 * firm * firm));
			// along the head, not into it
			fieldAt(field, at[0], at[1], at[2], hit);
			const into = d[0] * hit[1] + d[1] * hit[2] + d[2] * hit[3];
			if (hit[0] < p.height * 0.12 && into < 0) for (let q = 0; q < 3; q++) d[q] -= hit[q + 1] * into;
			const l = Math.hypot(d[0], d[1], d[2]) || 1;
			for (let q = 0; q < 3; q++) at[q] += (d[q] / l) * link;
			// how long this link is in the world: a head squeezed from the side has shorter hair there
			const m = i * 16;
			far += Math.hypot(...[0, 1, 2].map((q) => (to[m + q] * d[0] + to[m + 4 + q] * d[1] + to[m + 8 + q] * d[2]) / l)) * link;
			fieldAt(field, at[0], at[1], at[2], hit);
			const deep = p.gap - hit[0];
			if (deep > 0) for (let q = 0; q < 3; q++) at[q] += hit[q + 1] * deep;
			g.rest.set(at, o + k * 3);
		}
		if (far > 0) g.cut[i] = far / (worldStep * (POINTS - 1));
		// a slider moved: the hair in the air finds its new length and shape by itself
		for (let k = 0; k < POINTS && !(p.keep && g.ready); k++) {
			carry(to, i * 16, g.rest[o + k * 3], g.rest[o + k * 3 + 1], g.rest[o + k * 3 + 2], a3);
			g.points.set(a3, o + k * 3);
			g.before.set(a3, o + k * 3);
		}
	}
	g.ready = true;
}
