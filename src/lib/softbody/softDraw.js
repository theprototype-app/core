// Cloth and ropes as DRAWN, the pure half (imports nothing): a finer sheet through the simulated points,
// normals, a stranded rope or a smooth cable along a curve, and where each link of a chain sits.

/** a middle point on the curve through p1 and p2 (Catmull-Rom at one half) @param {number} a @param {number} b @param {number} c @param {number} d */
const mid = (a, b, c, d) => (9 * (b + c) - a - d) / 16;

/**
 * A sheet at twice its grid, on a smooth surface through the simulated points: folds round off instead of
 * showing the cells. Every second row and column is the simulated one.
 * @param {ArrayLike<number>} p @param {number} nu @param {number} nv
 * @param {Float32Array} out (2nu-1)(2nv-1) xyz
 */
export function refineSheet(p, nu, nv, out) {
	const mu = nu * 2 - 1;
	const mv = nv * 2 - 1;
	// across: the simulated rows
	for (let j = 0; j < nv; j++)
		for (let i = 0; i < mu; i++) {
			const o = (j * 2 * mu + i) * 3;
			const b = (j * nu + (i >> 1)) * 3;
			for (let q = 0; q < 3; q++) {
				if (!(i & 1)) {
					out[o + q] = p[b + q];
					continue;
				}
				const c = b + 3;
				const left = i > 1 ? p[b - 3 + q] : 2 * p[b + q] - p[c + q];
				const right = i < mu - 2 ? p[c + 3 + q] : 2 * p[c + q] - p[b + q];
				out[o + q] = mid(left, p[b + q], p[c + q], right);
			}
		}
	// down: the rows between
	const row = mu * 3;
	for (let j = 1; j < mv; j += 2)
		for (let k = 0; k < row; k++) {
			const o = j * row + k;
			const b = out[o - row];
			const c = out[o + row];
			const above = j > 1 ? out[o - 3 * row] : 2 * b - c;
			const below = j < mv - 2 ? out[o + 3 * row] : 2 * c - b;
			out[o] = mid(above, b, c, below);
		}
	return out;
}

/** smooth normals @param {ArrayLike<number>} p @param {ArrayLike<number>} tris @param {Float32Array} out */
export function normalsOf(p, tris, out) {
	out.fill(0);
	for (let t = 0; t < tris.length; t += 3) {
		const a = tris[t] * 3;
		const b = tris[t + 1] * 3;
		const c = tris[t + 2] * 3;
		const ux = p[b] - p[a];
		const uy = p[b + 1] - p[a + 1];
		const uz = p[b + 2] - p[a + 2];
		const vx = p[c] - p[a];
		const vy = p[c + 1] - p[a + 1];
		const vz = p[c + 2] - p[a + 2];
		const x = uy * vz - uz * vy;
		const y = uz * vx - ux * vz;
		const z = ux * vy - uy * vx;
		for (const k of [a, b, c]) {
			out[k] += x;
			out[k + 1] += y;
			out[k + 2] += z;
		}
	}
	for (let i = 0; i < out.length; i += 3) {
		const l = Math.hypot(out[i], out[i + 1], out[i + 2]) || 1;
		out[i] /= l;
		out[i + 1] /= l;
		out[i + 2] /= l;
	}
	return out;
}

/**
 * Every triangle cut in four, `times` over, in order (triangle t becomes 4t..4t+3, so material groups only
 * scale). Works on drawn vertices, so uvs keep their seams.
 * @param {Float32Array} positions @param {Float32Array} uvs @param {Uint32Array} index
 */
export function quarter(positions, uvs, index) {
	const p = Array.from(positions);
	const uv = Array.from(uvs);
	/** @type {number[]} */
	const out = [];
	/** @type {Map<number, number>} */
	const seen = new Map();
	const span = positions.length / 3;
	/** @param {number} a @param {number} b */
	const half = (a, b) => {
		const key = Math.min(a, b) * span + Math.max(a, b);
		let v = seen.get(key);
		if (v === undefined) {
			v = p.length / 3;
			seen.set(key, v);
			for (let q = 0; q < 3; q++) p.push((p[a * 3 + q] + p[b * 3 + q]) / 2);
			for (let q = 0; q < 2; q++) uv.push((uv[a * 2 + q] + uv[b * 2 + q]) / 2);
		}
		return v;
	};
	for (let t = 0; t < index.length; t += 3) {
		const [a, b, c] = [index[t], index[t + 1], index[t + 2]];
		const [ab, bc, ca] = [half(a, b), half(b, c), half(c, a)];
		out.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
	}
	return { positions: new Float32Array(p), uvs: new Float32Array(uv), index: new Uint32Array(out) };
}

/**
 * A smooth curve through a rope's points, `m` places evenly along its points.
 * @param {ArrayLike<number>} p @param {number} m @param {Float32Array} out m xyz
 */
export function ropeCurve(p, m, out) {
	const n = p.length / 3;
	for (let i = 0; i < m; i++) {
		const s = (i / (m - 1)) * (n - 1);
		const k = Math.min(n - 2, Math.floor(s));
		const t = s - k;
		for (let q = 0; q < 3; q++) {
			const b = p[k * 3 + q];
			const c = p[k * 3 + 3 + q];
			const a = k > 0 ? p[k * 3 - 3 + q] : 2 * b - c;
			const d = k < n - 2 ? p[k * 3 + 6 + q] : 2 * c - b;
			out[i * 3 + q] = 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * (b - c) + d - a) * t * t * t);
		}
	}
	return out;
}

export const STRANDS = 3;
/** how a rope or cable is cut: sides around, rings along, and how far one strand runs for a full turn
 * @param {string} style @param {number} radius @param {number} length @param {boolean} low */
export function tubePlan(style, radius, length, low) {
	const strands = style === 'rope' && !low;
	const sides = strands ? 18 : low ? 6 : 10;
	const lay = radius * 9;
	const rings = Math.max(8, Math.min(low ? 120 : strands ? 700 : 240, Math.ceil(strands ? (length / lay) * 12 : length / Math.max(0.02, radius * 3)) + 1));
	// a very long rope has too few rings for its true lay: the strands run longer rather than break up
	const turns = strands ? Math.min(length / lay, (rings - 1) / 8) : 0;
	return { sides, rings, turns, strands };
}
/** @param {number} rings @param {number} sides (each ring closes on a second copy of its first vertex, for the uv) */
export function tubeIndex(rings, sides) {
	const w = sides + 1;
	const out = new Uint32Array((rings - 1) * sides * 6);
	for (let r = 0, k = 0; r < rings - 1; r++)
		for (let s = 0; s < sides; s++) {
			const a = r * w + s;
			out.set([a, a + 1, a + w, a + 1, a + w + 1, a + w], k);
			k += 6;
		}
	return out;
}
/**
 * @param {ArrayLike<number>} c the curve @param {{u: Float32Array, v: Float32Array}} f its frames
 * @param {number} radius @param {{sides: number, rings: number, turns: number, strands: boolean}} plan
 * @param {Float32Array} pos @param {Float32Array} nrm
 */
export function writeTube(c, f, radius, plan, pos, nrm) {
	const { sides, rings, turns, strands } = plan;
	for (let r = 0, k = 0; r < rings; r++) {
		const twist = (r / (rings - 1)) * turns * Math.PI * 2;
		for (let s = 0; s <= sides; s++, k += 3) {
			const th = (s / sides) * Math.PI * 2;
			const cs = Math.cos(th + twist);
			const sn = Math.sin(th + twist);
			let rad = radius;
			let nx = cs;
			let ny = sn;
			if (strands) {
				// three round strands side by side, turning along the rope: each side of the outline lies on the
				// strand it faces, with a sharp groove where two meet
				const third = (Math.PI * 2) / STRANDS;
				const mid = Math.round(th / third) * third;
				const off = th - mid;
				const half = radius / 2;
				rad = half * Math.cos(off) + Math.sqrt(Math.max(0, half * half * (1 - Math.sin(off) ** 2)));
				if (Math.abs(Math.abs(off) - third / 2) > 1e-6) {
					nx = cs * rad - Math.cos(mid + twist) * half;
					ny = sn * rad - Math.sin(mid + twist) * half;
				}
			}
			const l = Math.hypot(nx, ny);
			for (let q = 0; q < 3; q++) {
				const u = f.u[r * 3 + q];
				const v = f.v[r * 3 + q];
				pos[k + q] = c[r * 3 + q] + (u * cs + v * sn) * rad;
				nrm[k + q] = (u * nx + v * ny) / l;
			}
		}
	}
}

/** the links of a chain @param {number} radius of the bar @param {number} length @param {boolean} low
 * @returns {{count: number, pitch: number, size: number}} size = how much bigger than true a very long chain's links are */
export function chainPlan(radius, length, low) {
	const true_ = Math.max(1, Math.round(length / (radius * 6)));
	const count = Math.min(low ? 160 : 600, true_);
	return { count, pitch: length / count, size: length / count / (radius * 6) };
}
/**
 * One link's matrix (column major) at place `s` 0..1 along the curve, every second one turned a quarter.
 * @param {ArrayLike<number>} c @param {{t: Float32Array, u: Float32Array, v: Float32Array}} f @param {number} s
 * @param {boolean} turned @param {number} size @param {number[]} m
 */
export function linkMatrix(c, f, s, turned, size, m) {
	const n = c.length / 3;
	const x = s * (n - 1);
	const k = Math.min(n - 2, Math.floor(x));
	const w = x - k;
	const near = (w < 0.5 ? k : k + 1) * 3;
	const [a, b] = turned ? [f.v, f.u] : [f.u, f.v];
	const sign = turned ? -1 : 1;
	for (let q = 0; q < 3; q++) {
		m[q] = f.t[near + q] * size;
		m[4 + q] = a[near + q] * size * sign;
		m[8 + q] = b[near + q] * size;
		m[12 + q] = c[k * 3 + q] * (1 - w) + c[k * 3 + 3 + q] * w;
	}
	m[3] = m[7] = m[11] = 0;
	m[15] = 1;
	return m;
}
/**
 * One link lying along x in the xy plane: a round bar bent into a stadium.
 * @param {number} r the bar's radius @param {boolean} low
 */
export function linkShape(r, low) {
	const bend = r * 2.5;
	const straight = r * 1.5;
	const arc = low ? 4 : 8;
	const sides = low ? 5 : 8;
	/** @type {number[][]} centre line: x, y, outward x, outward y */
	const path = [];
	for (let i = 0; i <= arc; i++) {
		const t = -Math.PI / 2 + (i / arc) * Math.PI;
		path.push([straight + bend * Math.cos(t), bend * Math.sin(t), Math.cos(t), Math.sin(t)]);
	}
	for (let i = 0; i <= arc; i++) {
		const t = Math.PI / 2 + (i / arc) * Math.PI;
		path.push([-straight + bend * Math.cos(t), bend * Math.sin(t), Math.cos(t), Math.sin(t)]);
	}
	const n = path.length;
	const pos = [];
	const nrm = [];
	const uv = [];
	const index = [];
	for (let i = 0; i <= n; i++) {
		const [x, y, ox, oy] = path[i % n];
		for (let s = 0; s <= sides; s++) {
			const th = (s / sides) * Math.PI * 2;
			const [cs, sn] = [Math.cos(th), Math.sin(th)];
			nrm.push(ox * cs, oy * cs, sn);
			pos.push(x + ox * cs * r, y + oy * cs * r, sn * r);
			uv.push(i / n, s / sides);
			if (i < n && s < sides) {
				const a = i * (sides + 1) + s;
				const b = a + sides + 1;
				index.push(a, b, a + 1, a + 1, b, b + 1);
			}
		}
	}
	return { positions: new Float32Array(pos), normals: new Float32Array(nrm), uvs: new Float32Array(uv), index: new Uint32Array(index) };
}
