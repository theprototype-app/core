// THE BUILD KIT, as text: what a `build_with_code` program can call (evaluated after BRIDGE_PRELUDE, in a guest
// of its own, in a worker). It is our own small geometry code: no three, no host functions, no bridge call.
//
// A PART is a list of ITEMS {pos, idx, uv, col, fur, mat, crease, wrap, name}; every method changes the part in place
// and returns it. `add(part)` puts it in the result. NOTHING here is trusted: a program can replace any of it, so
// the host (buildCodeCore.js) checks every number again. Normals, merging, welding, normal maps and the touching
// check are done by the host, natively, from this plain data.
export const GUEST_BUILD = String.raw`
(function () {
	'use strict';
	const G = globalThis;
	const def = (name, value) => Object.defineProperty(G, name, { value, writable: true, configurable: true, enumerable: false });
	const { PI, sin, cos, tan, sqrt, abs, floor, min, max, hypot, atan2, round, imul } = Math;
	const LIM = G.__limits;
	delete G.__limits;
	const fail = (m) => { throw new Error(m); };
	const num = (v, d, what) => { if (v === undefined) return d; if (typeof v !== 'number' || !isFinite(v)) fail(what + ' must be a number, not ' + String(v)); return v; };
	const whole = (v, d, lo, hi, what) => { v = round(num(v, d, what)); if (v < lo || v > hi) fail(what + ': ' + lo + ' to ' + hi + ', not ' + v); return v; };

	// ---- numbers, vectors, colours ----
	const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
	const lerp = (a, b, t) => a + (b - a) * t;
	const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
	const V = {
		add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
		sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
		mul: (a, k) => [a[0] * k, a[1] * k, a[2] * k],
		dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
		cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
		len: (a) => hypot(a[0], a[1], a[2]),
		norm: (a) => { const l = hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
		lerp: (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
	};
	const colours = new Map();
	const rgb = (c) => {
		if (Array.isArray(c)) return c;
		let out = colours.get(c);
		if (out) return out;
		let m = typeof c === 'string' && /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c);
		if (!m) fail('a colour is "#rrggbb" or [r, g, b] in 0..1, not ' + String(c));
		m = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
		out = [0, 2, 4].map((i) => parseInt(m.slice(i, i + 2), 16) / 255);
		if (colours.size < 4096) colours.set(c, out);
		return out;
	};
	const mix = (a, b, t) => { a = rgb(a); b = rgb(b); return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]; };

	// ---- seeded random and noise ----
	let state = (G.__seed >>> 0) || 1;
	const SEED = state;
	delete G.__seed;
	const random = () => { state = (state + 0x6d2b79f5) | 0; let t = imul(state ^ (state >>> 15), 1 | state); t = (t + imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
	const rand = (a = 1, b) => (b === undefined ? random() * a : a + random() * (b - a));
	const pick = (list) => list[floor(random() * list.length)];
	const hash = (x, y, z) => { let h = imul(x, 374761393) ^ imul(y, 668265263) ^ imul(z, 1440662683) ^ SEED; h = imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
	// the corners of the cells drawn last: the next pixel is nearly always in one of them, and four or eight hashes
	// cost more than the rest of the noise. One line = one cell: x0, y0, z, the wrapped far sides, then its corners
	const cellAt = new Int32Array(256 * 6).fill(0x7fffffff), cellOf = new Float64Array(256 * 8);
	// value noise, -1..1; px / py = the period in cells (tileable), 0 = none
	const vnoise = (x, y, z, px, py) => {
		const xi = floor(x), yi = floor(y), zi = floor(z);
		let fx = x - xi, fy = y - yi, fz = z - zi;
		fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
		let x0 = xi, x1 = xi + 1, y0 = yi, y1 = yi + 1;
		if (px) { x0 = ((x0 % px) + px) % px; x1 = (x0 + 1) % px; }
		if (py) { y0 = ((y0 % py) + py) % py; y1 = (y0 + 1) % py; }
		const line = (x0 * 7 + y0 * 57 + zi * 101) & 255, k = line * 6, m = line * 8;
		if (cellAt[k] !== x0 || cellAt[k + 1] !== y0 || cellAt[k + 2] !== zi || cellAt[k + 3] !== x1 || cellAt[k + 4] !== y1) {
			cellAt[k] = x0; cellAt[k + 1] = y0; cellAt[k + 2] = zi; cellAt[k + 3] = x1; cellAt[k + 4] = y1; cellAt[k + 5] = 0;
			cellOf[m] = hash(x0, y0, zi); cellOf[m + 1] = hash(x1, y0, zi); cellOf[m + 2] = hash(x0, y1, zi); cellOf[m + 3] = hash(x1, y1, zi);
		}
		const a = cellOf[m], b = cellOf[m + 1], c = cellOf[m + 2];
		const lo = a + (b - a) * fx + (c - a + (a - b - c + cellOf[m + 3]) * fx) * fy;
		if (fz === 0) return lo * 2 - 1;
		if (cellAt[k + 5] === 0) {
			cellAt[k + 5] = cellAt[k + 2] === zi ? 1 : 0; // a z that is no int32 (NaN) is not kept
			cellOf[m + 4] = hash(x0, y0, zi + 1); cellOf[m + 5] = hash(x1, y0, zi + 1); cellOf[m + 6] = hash(x0, y1, zi + 1); cellOf[m + 7] = hash(x1, y1, zi + 1);
		}
		fz = fz * fz * (3 - 2 * fz);
		const e = cellOf[m + 4], f = cellOf[m + 5], g = cellOf[m + 6];
		const hi = e + (f - e) * fx + (g - e + (e - f - g + cellOf[m + 7]) * fx) * fy;
		return (lo + (hi - lo) * fz) * 2 - 1;
	};
	const noise = (x, y = 0, z = 0) => vnoise(x, y, z, 0, 0);
	const fbm = (x, y = 0, z = 0, octaves = 4) => { let s = 0, a = 0.5, n = 0; for (let i = 0; i < octaves; i++) { s += a * vnoise(x, y, z, 0, 0); n += a; a /= 2; x *= 2; y *= 2; z *= 2; } return s / n; };
	// for textures: repeats at the edges. fu / fv = whole cells across the tile
	const tileNoise = (u, v, fu = 8, octaves = 3, fv = fu) => {
		// inside a texture, at the pixel being drawn (the usual call): from a row worked out at once, about 6x faster
		if (u === nowU && v === nowV && (fu | 0) === fu && (fv | 0) === fv && fu > 0 && fv > 0 && fu <= 1024 && fv <= 1024 && octaves >= 1 && octaves <= 8 && (octaves | 0) === octaves) {
			const key = (octaves * 1025 + fv) * 1025 + fu;
			let f = rowsOf.get(key);
			if (!f) rowsOf.set(key, (f = { y: -1, row: new Float32Array(nowW) }));
			if (f.y !== nowY) { f.y = nowY; noiseRow(f.row, v, fu, fv, octaves); }
			return f.row[nowX];
		}
		fu = max(1, round(fu)); fv = max(1, round(fv));
		let s = 0, a = 0.5, n = 0;
		for (let i = 0; i < octaves; i++) {
			const L = latticeOf(fu, fv, i);
			if (L) {
				const x = u * fu, y = v * fv, xi = floor(x), yi = floor(y);
				let fx = x - xi, fy = y - yi, x0 = xi % fu, y0 = yi % fv;
				fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
				if (x0 < 0) x0 += fu; if (y0 < 0) y0 += fv;
				const x1 = x0 + 1 === fu ? 0 : x0 + 1, r0 = y0 * fu, r1 = y0 + 1 === fv ? 0 : r0 + fu, p = L[r0 + x0], q = L[r0 + x1], c = L[r1 + x0];
				s += a * ((p + (q - p) * fx + (c - p + (p - q - c + L[r1 + x1]) * fx) * fy) * 2 - 1);
			} else s += a * vnoise(u * fu, v * fv, i, fu, fv);
			n += a; a /= 2; fu *= 2; fv *= 2;
		}
		return s / n;
	};
	// the pixel being drawn (Texture), and the noise rows made for this texture
	let nowU = NaN, nowV = NaN, nowX = 0, nowY = 0, nowW = 0;
	const rowsOf = new Map();
	const noiseRow = (row, v, fu, fv, octaves) => {
		const w = row.length;
		let a = 0.5, n = 0;
		row.fill(0);
		for (let i = 0; i < octaves; i++) {
			const y = v * fv, yi = floor(y), y0 = yi % fv, y1 = (y0 + 1) % fv;
			let fy = y - yi; fy = fy * fy * (3 - 2 * fy);
			// one line of the lattice, already mixed between its two rows; only as far as the pixels reach
			for (let x = 0, at = -1, p = 0, q = 0; x < w; x++) {
				const X = ((x + 0.5) / w) * fu, xi = floor(X);
				if (xi !== at) {
					const x1 = (xi + 1) % fu, c = hash(x1, y0, i);
					if (xi === at + 1 && at >= 0) p = q; else { const b = hash(xi, y0, i); p = b + (hash(xi, y1, i) - b) * fy; }
					q = c + (hash(x1, y1, i) - c) * fy;
					at = xi;
				}
				const f = X - xi;
				row[x] += a * ((p + (q - p) * f * f * (3 - 2 * f)) * 2 - 1);
			}
			n += a; a /= 2; fu *= 2; fv *= 2;
		}
		for (let x = 0; x < w; x++) row[x] /= n;
	};
	// the random numbers of one repeating lattice, kept: a lookup instead of four hashes
	const lattices = new Map();
	const latticeOf = (fu, fv, z) => {
		if (fu * fv > 65536) return null;
		const key = (z * 65537 + fv) * 65537 + fu;
		let L = lattices.get(key);
		if (L === undefined) {
			if (lattices.size >= 48) return null;
			L = { uses: 0, table: null };
			lattices.set(key, L);
		}
		if (L.table) return L.table;
		if (++L.uses * 4 < fu * fv) return null; // not worth a table yet
		const T = (L.table = new Float32Array(fu * fv));
		for (let y = 0, k = 0; y < fv; y++) for (let x = 0; x < fu; x++) T[k++] = hash(x, y, z);
		return T;
	};
	// tileable cells (leather, pebbles, scales): {d: 0 at a cell's middle, edge: 0 at a border, id: 0..1}
	const cells = (u, v, f = 8) => {
		f = max(1, round(f));
		const x = u * f, y = v * f, xi = floor(x), yi = floor(y);
		const A = latticeOf(f, f, 77), B = latticeOf(f, f, 78);
		let d1 = 9, d2 = 9, id = 0;
		for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) {
			const cx = (((xi + i) % f) + f) % f, cy = (((yi + j) % f) + f) % f, r = A ? A[cy * f + cx] : hash(cx, cy, 77);
			const dx = xi + i + r - x, dy = yi + j + (B ? B[cy * f + cx] : hash(cx, cy, 78)) - y, d = dx * dx + dy * dy;
			if (d < d1) { d2 = d1; d1 = d; id = r; } else if (d < d2) d2 = d;
		}
		return { d: sqrt(d1), edge: sqrt(d2) - sqrt(d1), id };
	};

	// ---- lines: 2D outlines and 3D paths ----
	const isPts = (p, dim, least, what) => { if (!Array.isArray(p) || p.length < least || !p.every((q) => Array.isArray(q) && q.length >= dim && q.every((n) => typeof n === 'number' && isFinite(n)))) fail(what + ': at least ' + least + ' points of ' + dim + ' numbers'); return p; };
	const curve = (points, n = 32, closed = false) => {
		const dim = points[0]?.length === 2 ? 2 : 3;
		isPts(points, dim, 2, 'curve');
		n = whole(n, 32, 1, 4096, 'curve n');
		const m = points.length, segs = closed ? m : m - 1, out = [];
		const at = (i) => (closed ? points[((i % m) + m) % m] : i < 0 ? points[0].map((v, k) => 2 * v - points[1][k]) : i >= m ? points[m - 1].map((v, k) => 2 * v - points[m - 2][k]) : points[i]);
		for (let i = 0; i < n + (closed ? 0 : 1); i++) {
			const t = (i / n) * segs, s = min(floor(t), segs - 1), f = t - s, a = at(s - 1), b = at(s), c = at(s + 1), d = at(s + 2);
			const q = [];
			for (let k = 0; k < dim; k++) q.push(0.5 * (2 * b[k] + (c[k] - a[k]) * f + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * f * f + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * f * f * f));
			out.push(q);
		}
		return out;
	};
	const circle = (r = 1, n = 24, ry = r) => Array.from({ length: n }, (_, i) => [r * cos((i / n) * 2 * PI), ry * sin((i / n) * 2 * PI)]);
	// round the corners of an outline (closed) or a path ({closed: false}); 2D or 3D points
	const fillet = (points, r, seg = 4, closed = true) => {
		if (seg && typeof seg === 'object') { if (seg.closed !== undefined) closed = seg.closed !== false; seg = seg.segments; }
		seg = whole(seg, 4, 1, 64, 'fillet segments');
		const dim = points?.[0]?.length === 3 ? 3 : 2;
		isPts(points, dim, closed ? 3 : 2, 'fillet');
		const n = points.length, out = [], P = points.map((p) => [p[0], p[1], dim === 3 ? p[2] : 0]), put = (q) => out.push(dim === 3 ? q : [q[0], q[1]]);
		P.forEach((p, i) => {
			if (!closed && (i === 0 || i === n - 1)) return put(p);
			const a = V.sub(P[(i + n - 1) % n], p), b = V.sub(P[(i + 1) % n], p), la = V.len(a), lb = V.len(b), ua = V.norm(a), ub = V.norm(b);
			const half = Math.acos(clamp(V.dot(ua, ub), -1, 1)) / 2;
			if (!(r > 0) || half > PI / 2 - 0.02 || half < 0.02) return put(p);
			const d = min(r / tan(half), la * 0.49, lb * 0.49), rr = d * tan(half), o = V.add(p, V.mul(V.norm(V.add(ua, ub)), rr / sin(half)));
			const s = V.sub(V.add(p, V.mul(ua, d)), o), e = V.sub(V.add(p, V.mul(ub, d)), o), turn = PI - 2 * half, k = sin(turn);
			for (let j = 0; j <= seg; j++) { const t = (turn * j) / seg; put(V.add(o, V.add(V.mul(s, sin(turn - t) / k), V.mul(e, sin(t) / k)))); }
		});
		return out;
	};
	// the same line as n points at even distances
	const resample = (points, n = 32, closed = false) => {
		const dim = points?.[0]?.length === 3 ? 3 : 2;
		isPts(points, dim, 2, 'resample'); n = whole(n, 32, 2, 4096, 'resample n');
		const line = closed ? points.concat([points[0]]) : points, far = [0];
		for (let i = 1; i < line.length; i++) far.push(far[i - 1] + hypot(...line[i].map((v, k) => v - line[i - 1][k])));
		const out = [], total = far[far.length - 1];
		for (let i = 0, j = 1; i < n; i++) {
			const at = (total * i) / (closed ? n : n - 1);
			while (j < line.length - 1 && far[j] < at) j++;
			const t = clamp((at - far[j - 1]) / (far[j] - far[j - 1] || 1));
			out.push(line[j].map((v, k) => lerp(line[j - 1][k], v, t)));
		}
		return out;
	};
	const rect = (w, h, r = 0, seg = 4) => fillet([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]], r, seg);
	const area2 = (p) => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; };
	// an outline and its holes as ONE outline: each hole is joined by a cut to the nearest corner that sees it
	const bridged = (outer, holes) => {
		let ring = outer.slice();
		const inside = (q, l) => { let c = false; for (let i = 0, j = l.length - 1; i < l.length; j = i++) if (l[i][1] > q[1] !== l[j][1] > q[1] && q[0] < ((l[j][0] - l[i][0]) * (q[1] - l[i][1])) / (l[j][1] - l[i][1]) + l[i][0]) c = !c; return c; };
		const crosses = (a, b, c, d) => { const s = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); return s(a, b, c) * s(a, b, d) < 0 && s(c, d, a) * s(c, d, b) < 0; };
		const left = holes.slice().sort((a, b) => max(...b.map((p) => p[0])) - max(...a.map((p) => p[0])));
		for (const [k, hole] of left.entries()) {
			const lines = [ring, ...left.slice(k)];
			if (!hole.every((q) => inside(q, outer))) fail('extrude: hole ' + holes.indexOf(hole) + ' is not inside the outline');
			let best = null;
			const tries = [];
			ring.forEach((p, i) => hole.forEach((q, j) => tries.push([hypot(p[0] - q[0], p[1] - q[1]), i, j])));
			tries.sort((a, b) => a[0] - b[0]);
			for (const [, i, j] of tries) if (lines.every((l) => l.every((c, m) => !crosses(ring[i], hole[j], c, l[(m + 1) % l.length])))) { best = [i, j]; break; }
			if (!best) fail('extrude: hole ' + holes.indexOf(hole) + ' crosses another hole or the outline');
			const [i, j] = best;
			ring = [...ring.slice(0, i + 1), ...hole.slice(j), ...hole.slice(0, j + 1), ...ring.slice(i)];
		}
		return ring;
	};
	// ear clipping of a simple outline -> index triples, wound counter-clockwise
	const triangulate = (p, most = 1024) => {
		const left = p.map((_, i) => i), out = [];
		if (p.length > most) fail('an outline has at most ' + most + ' points');
		if (area2(p) < 0) left.reverse();
		const side = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
		const at = (q, r) => q[0] === r[0] && q[1] === r[1];
		let guard = 0;
		for (let i = 0; left.length > 3; ) {
			const n = left.length, ia = left[(i + n - 1) % n], ib = left[i % n], ic = left[(i + 1) % n], a = p[ia], b = p[ib], c = p[ic];
			let ear = side(a, b, c) > 1e-14;
			if (ear) for (const k of left) if (k !== ia && k !== ib && k !== ic && !at(p[k], a) && !at(p[k], b) && !at(p[k], c) && side(a, b, p[k]) >= 0 && side(b, c, p[k]) >= 0 && side(c, a, p[k]) >= 0) { ear = false; break; }
			if (ear || guard > n) { if (ear || side(a, b, c) !== 0) out.push(ia, ib, ic); left.splice(i % n, 1); guard = 0; i = i % n; } else { i = (i + 1) % n; guard++; }
		}
		out.push(left[0], left[1], left[2]);
		return out;
	};

	// ---- parts ----
	let tris = 0;
	const f32 = (a) => (a instanceof Float32Array ? a : new Float32Array(a));
	const item = (pos, idx, uv, wrap) => ({ pos: f32(pos), idx: idx instanceof Uint32Array ? idx : new Uint32Array(idx), uv: uv ? f32(uv) : null, col: null, fur: null, mat: null, crease: 35, wrap: wrap || null, name: '' });
	const copy = (it) => ({ ...it, pos: it.pos.slice(), idx: it.idx.slice(), uv: it.uv && it.uv.slice(), col: it.col && it.col.slice(), fur: it.fur && it.fur.slice(), wrap: it.wrap && it.wrap.slice() });
	/** an id per vertex: the same for vertices at the same place */
	const placeIds = (pos) => {
		const n = pos.length / 3;
		let size = 1; while (size < n * 2) size *= 2;
		const table = new Int32Array(size).fill(-1), ids = new Int32Array(n), q = (v) => round(v * 1e5);
		for (let i = 0; i < n; i++) {
			const x = q(pos[i * 3]), y = q(pos[i * 3 + 1]), z = q(pos[i * 3 + 2]);
			let h = (imul(x, 73856093) ^ imul(y, 19349663) ^ imul(z, 83492791)) & (size - 1);
			for (;;) { const j = table[h]; if (j < 0) { table[h] = i; ids[i] = i; break; } if (q(pos[j * 3]) === x && q(pos[j * 3 + 1]) === y && q(pos[j * 3 + 2]) === z) { ids[i] = j; break; } h = (h + 1) & (size - 1); }
		}
		return ids;
	};
	/** smooth normals, the same for every vertex at one place (so a displaced surface never tears) */
	const normalsOf = (it) => {
		const p = it.pos, ids = placeIds(p), sum = new Float32Array(p.length), t = it.idx;
		for (let i = 0; i < t.length; i += 3) {
			const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
			const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
			const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
			for (let k = 0; k < 3; k++) { const d = ids[t[i + k]] * 3; sum[d] += nx; sum[d + 1] += ny; sum[d + 2] += nz; }
		}
		const out = new Float32Array(p.length);
		for (let i = 0; i < ids.length; i++) { const d = ids[i] * 3, l = hypot(sum[d], sum[d + 1], sum[d + 2]) || 1; out[i * 3] = sum[d] / l; out[i * 3 + 1] = sum[d + 1] / l; out[i * 3 + 2] = sum[d + 2] / l; }
		return out;
	};
	const flip = (it) => { const t = it.idx; for (let i = 0; i < t.length; i += 3) { const b = t[i + 1]; t[i + 1] = t[i + 2]; t[i + 2] = b; } };
	const xyz = (x, y, z, what) => (Array.isArray(x) ? isPts([x], 3, 1, what)[0] : [num(x, 0, what), num(y, 0, what), num(z, 0, what)]);

	const only = (o, keys, what) => { const bad = Object.keys(o).find((k) => !keys.includes(k)); if (bad) fail(what + ': no "' + bad + '" (' + keys.join(', ') + ')'); return o; };
	const span = (o, k, lo, hi, what) => { const v = num(o[k], undefined, what + ' ' + k); if (v !== undefined && !(v >= lo && v <= hi)) fail(what + ' ' + k + ': ' + lo + ' to ' + hi + ', not ' + v); };

	class Part {
		constructor(items) { this.items = items; }
		each(fn) { for (const it of this.items) { const p = it.pos; for (let i = 0; i < p.length; i += 3) fn(p, i); } return this; }
		// each, for a turn or a stretch: the way the hair lies goes with it (four numbers a point: x, y, z, length)
		turned(fn) { for (const it of this.items) if (it.fur) for (let i = 0; i < it.fur.length; i += 4) fn(it.fur, i); return this.each(fn); }
		clone() { return new Part(this.items.map(copy)); }
		move(x, y, z) { const m = xyz(x, y, z, 'move'); return this.each((p, i) => { p[i] += m[0]; p[i + 1] += m[1]; p[i + 2] += m[2]; }); }
		// degrees, about x, then y, then z, around the origin
		rotate(x, y, z) {
			const d = xyz(x, y, z, 'rotate').map((a) => (a * PI) / 180), [a, b, c] = d.map(cos), [s, t, u] = d.map(sin);
			return this.turned((p, i) => { let X = p[i], Y = p[i + 1], Z = p[i + 2], n = Y * a - Z * s; Z = Y * s + Z * a; Y = n; n = X * b + Z * t; Z = -X * t + Z * b; X = n; p[i] = X * c - Y * u; p[i + 1] = X * u + Y * c; p[i + 2] = Z; });
		}
		// turns the part's own up (+Y) to the direction
		aim(x, y, z) {
			const d = V.norm(xyz(x, y, z, 'aim')), side = abs(d[1]) > 0.999 ? [1, 0, 0] : V.norm(V.cross([0, 1, 0], d)), up = V.cross(side, d);
			return this.turned((p, i) => { const X = p[i], Y = p[i + 1], Z = p[i + 2]; for (let k = 0; k < 3; k++) p[i + k] = side[k] * X + d[k] * Y + up[k] * Z; });
		}
		scale(x, y = x, z = x) {
			const s = xyz(x, y, z, 'scale'), k = Math.cbrt(abs(s[0] * s[1] * s[2]));
			this.turned((p, i) => { p[i] *= s[0]; p[i + 1] *= s[1]; p[i + 2] *= s[2]; });
			for (const it of this.items) { if (s[0] * s[1] * s[2] < 0) flip(it); if (it.uv && it.wrap) { for (let i = 0; i < it.uv.length; i++) it.uv[i] *= k; it.wrap = it.wrap.map((w) => w * k); } }
			return this;
		}
		// a mirrored COPY on the other side of the plane x = at (or y, z)
		mirror(axis = 'x', at = 0) {
			const k = 'xyz'.indexOf(axis); if (k < 0) fail('mirror: "x", "y" or "z"');
			const m = this.clone().each((p, i) => { p[i + k] = 2 * at - p[i + k]; });
			for (const it of m.items) if (it.fur) for (let i = k; i < it.fur.length; i += 4) it.fur[i] = -it.fur[i];
			m.items.forEach(flip);
			return m;
		}
		// any deformation: fn([x, y, z]) -> [x, y, z]
		warp(fn) { return this.each((p, i) => { const q = fn([p[i], p[i + 1], p[i + 2]]); p[i] = q[0]; p[i + 1] = q[1]; p[i + 2] = q[2]; }); }
		// push the surface out along its normal: fn([x, y, z], normal) -> metres
		displace(fn) {
			for (const it of this.items) { const n = normalsOf(it), p = it.pos, src = p.slice(); for (let i = 0; i < p.length; i += 3) { const d = fn([src[i], src[i + 1], src[i + 2]], [n[i], n[i + 1], n[i + 2]]); p[i] += n[i] * d; p[i + 1] += n[i + 1] * d; p[i + 2] += n[i + 2] * d; } }
			return this;
		}
		material(m) { if (!(m instanceof Material)) m = new Material(typeof m === 'string' ? { color: m } : m || {}); for (const it of this.items) it.mat = m; return this; }
		// vertex colour, multiplied with the material: a colour, or fn([x, y, z], normal) -> colour
		color(c) {
			for (const it of this.items) {
				const n = typeof c === 'function' ? normalsOf(it) : null, p = it.pos;
				it.col = new Float32Array(p.length);
				for (let i = 0; i < p.length; i += 3) it.col.set(rgb(n ? c([p[i], p[i + 1], p[i + 2]], [n[i], n[i + 1], n[i + 2]]) : c).slice(0, 3), i);
			}
			return this;
		}
		// where hair grows once the object has fur: how long, 0 (bare) to 1, or fn([x, y, z], normal) -> that, or [x, y, z, how long] with the way it lies
		fur(f = 1) {
			for (const it of this.items) {
				const n = typeof f === 'function' ? normalsOf(it) : null, p = it.pos;
				it.fur = new Float32Array((p.length / 3) * 4);
				for (let i = 0, j = 0; i < p.length; i += 3, j += 4) {
					const q = n ? f([p[i], p[i + 1], p[i + 2]], [n[i], n[i + 1], n[i + 2]]) : f, v = Array.isArray(q) ? q : [0, 0, 0, q];
					if (v.length !== 4 || !v.every((x) => typeof x === 'number' && isFinite(x))) fail('fur: a length 0 to 1, [x, y, z, length], or a function that gives one of them');
					it.fur.set(v, j);
				}
			}
			return this;
		}
		// "box" = metres, by the way each face looks; "x" | "y" | "z" = one picture fitted on the part seen along that axis; fn(p, n) -> [u, v]
		uv(mode = 'box') {
			const b = this.bounds();
			for (const it of this.items) {
				if (mode === 'turn') { // a quarter turn: a grain that ran round a leg runs along it
					if (!it.uv) fail('uv("turn"): this part has no texture coordinates yet: uv("box") first');
					for (let i = 0; i < it.uv.length; i += 2) { const u = it.uv[i]; it.uv[i] = it.uv[i + 1]; it.uv[i + 1] = -u; }
					if (it.wrap) it.wrap = [it.wrap[1], it.wrap[0]];
				} else if (mode === 'box') { // per face, so vertices are split
					const p = it.pos, t = it.idx, P = new Float32Array(t.length * 3), U = new Float32Array(t.length * 2), C = it.col && new Float32Array(t.length * 3), F = it.fur && new Float32Array(t.length * 4), I = new Uint32Array(t.length);
					for (let i = 0; i < t.length; i += 3) {
						const a = [0, 1, 2].map((k) => p.slice(t[i + k] * 3, t[i + k] * 3 + 3)), n = V.cross(V.sub(a[1], a[0]), V.sub(a[2], a[0])), m = n.map(abs);
						const k = m[0] > m[1] && m[0] > m[2] ? 0 : m[1] > m[2] ? 1 : 2, s = n[k] < 0 ? -1 : 1;
						for (let j = 0; j < 3; j++) { const q = a[j], o = i + j; I[o] = o; P.set(q, o * 3); U[o * 2] = k === 0 ? -q[2] * s : k === 1 ? q[0] : q[0] * s; U[o * 2 + 1] = k === 1 ? -q[2] * s : q[1]; if (C) for (let c = 0; c < 3; c++) C[o * 3 + c] = it.col[t[o] * 3 + c]; if (F) for (let c = 0; c < 4; c++) F[o * 4 + c] = it.fur[t[o] * 4 + c]; }
					}
					Object.assign(it, { pos: P, idx: I, uv: U, col: C, fur: F, wrap: [0, 0] });
				} else {
					const p = it.pos, k = 'xyz'.indexOf(mode), n = typeof mode === 'function' ? normalsOf(it) : null;
					if (!n && k < 0) fail('uv: "box", "turn", "x", "y", "z" or a function');
					const h = k === 0 ? 2 : 0, w = k === 1 ? 2 : 1, U = new Float32Array((p.length / 3) * 2);
					for (let i = 0, j = 0; i < p.length; i += 3, j += 2) {
						const q = n ? mode([p[i], p[i + 1], p[i + 2]], [n[i], n[i + 1], n[i + 2]]) : [(p[i + h] - b.min[h]) / (b.size[h] || 1), (p[i + w] - b.min[w]) / (b.size[w] || 1)];
						U[j] = k === 0 ? 1 - q[0] : q[0]; U[j + 1] = k === 1 ? 1 - q[1] : q[1];
					}
					it.uv = U; it.wrap = null;
				}
			}
			return this;
		}
		// split every side longer than this many metres (wear and shade need points to hold them); the shape stays
		refine(edge) {
			edge = num(edge, 0.05, 'refine'); if (!(edge > 0)) fail('refine: metres, above 0');
			const most = edge * edge * 1.000001;
			for (const it of this.items) for (let pass = 0; pass < 80; pass++) {
				const p = it.pos, t = it.idx, n = p.length / 3, mids = new Map(), from = [], T = [];
				const key = (a, b) => (a < b ? a * n + b : b * n + a), mid = (a, b) => mids.get(key(a, b)) ?? -1;
				const far = (a, b) => { const x = p[a * 3] - p[b * 3], y = p[a * 3 + 1] - p[b * 3 + 1], z = p[a * 3 + 2] - p[b * 3 + 2]; return x * x + y * y + z * z; };
				// two flat triangles that share their longest edge are a quad: its diagonal is turned when the other one is
				// shorter, and never cut (cutting it multiplies the triangles of a bevel's long thin strips)
				const longest = (i) => { const x = far(t[i], t[i + 1]), y = far(t[i + 1], t[i + 2]), z = far(t[i + 2], t[i]); return x >= y && x >= z ? 0 : y >= z ? 1 : 2; };
				// how alike two triangles face, -1..1 (plain numbers: this runs for every pair)
				const alike = (a, b, c, d, e, f) => {
					a *= 3; b *= 3; c *= 3; d *= 3; e *= 3; f *= 3;
					let ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
					const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
					ux = p[e] - p[d]; uy = p[e + 1] - p[d + 1]; uz = p[e + 2] - p[d + 2]; vx = p[f] - p[d]; vy = p[f + 1] - p[d + 1]; vz = p[f + 2] - p[d + 2];
					const X = uy * vz - uz * vy, Y = uz * vx - ux * vz, Z = ux * vy - uy * vx;
					return (x * X + y * Y + z * Z) / (sqrt((x * x + y * y + z * z) * (X * X + Y * Y + Z * Z)) || 1);
				};
				const mate = new Map(), diagonal = new Int8Array(t.length / 3).fill(-1);
				for (let i = 0; i < t.length; i += 3) {
					const e = longest(i), a = t[i + e], b = t[i + (e + 1) % 3], k = key(a, b), j = mate.get(k);
					if (j === undefined) { mate.set(k, i); continue; }
					mate.set(k, -1);
					if (j < 0) continue;
					const f = longest(j), c = t[i + (e + 2) % 3], d = t[j + (f + 2) % 3];
					if (t[j + f] !== b || c === d || !(alike(a, b, c, b, a, d) > 0.9998)) continue;
					diagonal[i / 3] = e; diagonal[j / 3] = f;
					if (!(far(c, d) < far(a, b) * 0.999) || !(alike(c, a, d, a, b, c) > 0.9) || !(alike(d, b, c, a, b, c) > 0.9)) continue;
					t[i] = c; t[i + 1] = a; t[i + 2] = d; t[j] = d; t[j + 1] = b; t[j + 2] = c;
					diagonal[i / 3] = 2; diagonal[j / 3] = 2;
				}
				for (let i = 0; i < t.length; i += 3) {
					let q = 0, r = 0, l = most;
					for (let e = 0; e < 3; e++) { const a = t[i + e], b = t[i + (e + 1) % 3], d = far(a, b); if (e !== diagonal[i / 3] && d > l) { l = d; q = a; r = b; } }
					if (q === r) continue;
					const k = key(q, r);
					if (!mids.has(k)) { mids.set(k, n + from.length / 2); from.push(q, r); }
				}
				if (!from.length) break;
				for (let i = 0; i < t.length; i += 3) {
					let a = t[i], b = t[i + 1], c = t[i + 2], ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
					const cuts = (ab >= 0) + (bc >= 0) + (ca >= 0);
					if (cuts === 3) T.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
					else if (!cuts) T.push(a, b, c);
					else {
						// turned so that ab is cut, and with two cuts bc as well
						while (ab < 0 || (cuts === 2 && bc < 0)) { [a, b, c] = [b, c, a]; [ab, bc, ca] = [bc, ca, ab]; }
						if (cuts === 1) T.push(a, ab, c, ab, b, c); else T.push(ab, b, bc, a, ab, bc, a, bc, c);
					}
					if (T.length / 3 > LIM.triangles) fail('refine: over ' + LIM.triangles + ' triangles: a longer edge than ' + edge);
				}
				const grown = (src, k) => { if (!src) return null; const o = new Float32Array((n + from.length / 2) * k); o.set(src); for (let i = 0; i < from.length; i += 2) for (let j = 0; j < k; j++) o[(n + i / 2) * k + j] = (src[from[i] * k + j] + src[from[i + 1] * k + j]) / 2; return o; };
				Object.assign(it, { pos: grown(p, 3), uv: grown(it.uv, 2), col: grown(it.col, 3), fur: grown(it.fur, 4), idx: new Uint32Array(T) });
			}
			return this;
		}
		// paint that follows the shape, worked out after the program: {rule: "edges" | "cavity" | "contact", color, width, angle, uneven, patch, strength}
		wear(o = {}) {
			only(o, ['rule', 'color', 'width', 'angle', 'uneven', 'patch', 'strength'], 'wear');
			if (!['edges', 'cavity', 'contact'].includes(o.rule)) fail('wear rule: one of edges, cavity, contact');
			for (const [k, lo, hi] of [['width', 0, 10], ['angle', 1, 89], ['uneven', 0, 1], ['patch', 0, 10], ['strength', 0, 1]]) span(o, k, lo, hi, 'wear');
			const w = { ...o, color: rgb(o.color === undefined ? '#8a7f70' : o.color).slice(0, 3) };
			for (const it of this.items) it.wear = [...(it.wear || []), w];
			return this;
		}
		// this part is cloth: after the program it settles on everything added before it
		drape(o = {}) {
			only(o, ['pins', 'weight', 'stiffness', 'thickness'], 'drape');
			for (const k of ['weight', 'stiffness', 'thickness']) span(o, k, 0, 1, 'drape');
			for (const it of this.items) it.drape = { ...o };
			return this;
		}
		// edges sharper than this many degrees stay hard (35 unless you say); smooth(180) = none, flat() = all
		smooth(deg = 180) { deg = num(deg, 180, 'smooth'); for (const it of this.items) it.crease = deg; return this; }
		flat() { return this.smooth(0); }
		name(n) { for (const it of this.items) it.name = String(n).slice(0, 40); return this; }
		bounds() {
			const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
			this.each((p, i) => { for (let k = 0; k < 3; k++) { if (p[i + k] < lo[k]) lo[k] = p[i + k]; if (p[i + k] > hi[k]) hi[k] = p[i + k]; } });
			return { min: lo, max: hi, size: V.sub(hi, lo), center: V.mul(V.add(lo, hi), 0.5) };
		}
		// n places spread over the surface: [{at, normal}]
		points(n) {
			const list = [], sums = []; let sum = 0;
			for (const it of this.items) for (let i = 0; i < it.idx.length; i += 3) { const [a, b, c] = [0, 1, 2].map((k) => Array.from(it.pos.slice(it.idx[i + k] * 3, it.idx[i + k] * 3 + 3))), x = V.cross(V.sub(b, a), V.sub(c, a)); sum += V.len(x); sums.push(sum); list.push([a, b, c, x]); }
			return Array.from({ length: whole(n, 1, 0, 50000, 'points n') }, () => {
				const r = random() * sum; let lo = 0, hi = sums.length - 1;
				while (lo < hi) { const m = (lo + hi) >> 1; if (sums[m] < r) lo = m + 1; else hi = m; }
				const [a, b, c, x] = list[lo]; let s = random(), t = random(); if (s + t > 1) { s = 1 - s; t = 1 - t; }
				return { at: V.add(a, V.add(V.mul(V.sub(b, a), s), V.mul(V.sub(c, a), t))), normal: V.norm(x) };
			});
		}
	}
	const partsIn = (list) => list.flat(Infinity).map((p) => (p instanceof Part ? p : fail('expected a part, got ' + (p === null ? 'null' : typeof p))));
	const merge = (...list) => new Part(partsIn(list).flatMap((p) => p.items));
	const mesh = (positions, indices, uvs) => {
		const p = (Array.isArray(positions) && Array.isArray(positions[0]) ? positions.flat() : positions), t = Array.isArray(indices) && Array.isArray(indices[0]) ? indices.flat() : indices;
		if (!p || !t || p.length % 3 || t.length % 3) fail('mesh(positions, indices): 3 numbers per vertex, 3 indices per triangle');
		const u = uvs && (Array.isArray(uvs[0]) ? uvs.flat() : uvs);
		return new Part([item(p, t, u && u.length === (p.length / 3) * 2 ? u : null)]);
	};

	// ---- shapes: a grid of points is what most of them are ----
	// rows of points -> quads. closedU: the last point of a row joins its first (a seam column is added for the texture)
	const sheet = (rows, closedU, closedV) => {
		const nv = rows.length + (closedV ? 1 : 0), nu = rows[0].length + (closedU ? 1 : 0), pos = new Float32Array(nu * nv * 3), uv = new Float32Array(nu * nv * 2), idx = [];
		if (nu * nv > LIM.vertices) fail('that surface has ' + nu * nv + ' points: at most ' + LIM.vertices);
		const at = (i, j) => rows[j % rows.length][i % rows[0].length];
		const wideU = new Float32Array(nv); let vAt = 0, wide = 0;
		for (let j = 0; j < nv; j++) { let u = 0; for (let i = 1; i < nu; i++) { const a = at(i - 1, j), b = at(i, j); u += hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]); } wideU[j] = u; if (u > wide) wide = u; }
		for (let j = 0; j < nv; j++) {
			if (j) { let s = 0; for (let i = 0; i < nu; i++) { const a = at(i, j - 1), b = at(i, j); s += hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]); } vAt += s / nu; }
			for (let i = 0; i < nu; i++) { const q = at(i, j), k = j * nu + i; pos[k * 3] = q[0]; pos[k * 3 + 1] = q[1]; pos[k * 3 + 2] = q[2]; uv[k * 2] = (i / (nu - 1)) * wide; uv[k * 2 + 1] = vAt; }
		}
		for (let j = 0; j < nv - 1; j++) for (let i = 0; i < nu - 1; i++) { const a = j * nu + i, b = a + 1, c = a + nu, d = c + 1; idx.push(a, b, d, a, d, c); }
		const it = item(pos, idx, uv, [closedU ? wide : 0, closedV ? vAt : 0]);
		// a row drawn to one point (a pole) makes triangles with no area
		const t = it.idx, keep = []; const same = (a, b) => abs(pos[a * 3] - pos[b * 3]) + abs(pos[a * 3 + 1] - pos[b * 3 + 1]) + abs(pos[a * 3 + 2] - pos[b * 3 + 2]) < 1e-9;
		for (let i = 0; i < t.length; i += 3) if (!same(t[i], t[i + 1]) && !same(t[i + 1], t[i + 2]) && !same(t[i], t[i + 2])) keep.push(t[i], t[i + 1], t[i + 2]);
		it.idx = new Uint32Array(keep);
		return it;
	};
	// a flat cap over ring (3D points), looking along dir (roughly)
	const cap = (ring, dir) => {
		const n = V.norm(dir), a = V.norm(abs(n[1]) < 0.9 ? V.cross([0, 1, 0], n) : V.cross([1, 0, 0], n)), b = V.cross(n, a);
		const flat = ring.map((p) => [V.dot(p, a), V.dot(p, b)]);
		return item(ring.flat(), triangulate(flat), flat.flat(), [0, 0]);
	};
	const grid = (fn, nu = 24, nv = 24, o = {}) => {
		nu = whole(nu, 24, 1, 1024, 'grid nu'); nv = whole(nv, 24, 1, 1024, 'grid nv');
		const rows = [];
		for (let j = 0; j < nv + (o.closedV ? 0 : 1); j++) { const row = []; for (let i = 0; i < nu + (o.closedU ? 0 : 1); i++) { const q = fn(i / nu, j / nv); if (!Array.isArray(q) || q.length < 3) fail('grid: the function returns [x, y, z]'); row.push(q); } rows.push(row); }
		const top = sheet(rows, o.closedU, o.closedV);
		const thick = num(o.thickness, 0, 'thickness');
		if (!thick) return new Part([top]);
		// a second skin under the first, and a rim where the sheet is open
		const n = normalsOf(top), under = copy(top), p = under.pos;
		for (let i = 0; i < p.length; i++) p[i] -= n[i] * thick;
		flip(under);
		const w = nu + 1, h = nv + 1, items = [top, under], q3 = (it, k) => Array.from(it.pos.slice(k * 3, k * 3 + 3));
		const rim = (ks) => items.push(sheet([ks.map((k) => q3(under, k)), ks.map((k) => q3(top, k))], false, false));
		const seq = (len, f) => Array.from({ length: len }, (_, i) => f(i));
		if (!o.closedV) { rim(seq(w, (i) => i)); rim(seq(w, (i) => (h - 1) * w + w - 1 - i)); }
		if (!o.closedU) { rim(seq(h, (j) => (h - 1 - j) * w)); rim(seq(h, (j) => j * w + w - 1)); }
		return new Part(items);
	};
	const lathe = (points, o = {}) => {
		isPts(points, 2, 2, 'lathe');
		if (o.bevel) points = fillet(points, o.bevel, o.bevelSegments || 4, false);
		const seg = whole(o.segments, 48, 3, 512, 'segments'), arc = (num(o.arc, 360, 'arc') * PI) / 180, full = arc >= 2 * PI - 1e-6;
		const up = points[points.length - 1][1] >= points[0][1];
		const rows = (up ? points : points.slice().reverse()).map(([r, y]) => Array.from({ length: seg + (full ? 0 : 1) }, (_, i) => { const a = -(i / seg) * arc; return [r * cos(a), y, r * sin(a)]; }));
		return new Part([sheet(rows, full, false)]);
	};
	const cylinder = (r = 0.5, h = 1, o = {}) => {
		num(r, 0, 'cylinder radius'); num(h, 0, 'cylinder height');
		const t = num(o.top, r, 'top'), b = num(o.bevel, 0, 'bevel');
		return lathe(fillet([[0, -h / 2], [r, -h / 2], [t, h / 2], [0, h / 2]], min(b, h * 0.49), o.bevelSegments || 3, false), { segments: o.segments || 40, arc: o.arc });
	};
	const sphere = (r = 0.5, o = {}) => { num(r, 0, 'sphere radius'); const n = whole(o.segments, 32, 4, 256, 'segments'), m = max(3, round(n / 2)); return lathe(Array.from({ length: m + 1 }, (_, i) => [i === 0 || i === m ? 0 : r * sin((i / m) * PI), -r * cos((i / m) * PI)]), { segments: n }); };
	const torus = (R = 0.5, r = 0.1, o = {}) => tube(circle(R, o.segments || 48).map(([x, z]) => [x, 0, z]), r, { closed: true, segments: o.sides || 16 });
	// a box with rounded edges; div = extra cuts per flat side (for displace / warp)
	const box = (w = 1, h = 1, d = 1, o = {}) => {
		[w, h, d].forEach((v, i) => num(v, 0, 'box ' + ['width', 'height', 'depth'][i]));
		const half = [w / 2, h / 2, d / 2], b = clamp(num(o.bevel, 0, 'bevel'), 0, min(...half) * 0.999), s = b > 0 ? whole(o.segments, 3, 1, 32, 'segments') : 0;
		const div = (Array.isArray(o.div) ? o.div : [o.div, o.div, o.div]).map((v) => whole(v, 1, 1, 256, 'div')), inner = half.map((v) => v - b);
		const line = (k) => { const out = []; for (let i = s; i > 0; i--) out.push(-inner[k] - b * tan(((i / s) * PI) / 4)); for (let i = 0; i <= div[k]; i++) out.push(lerp(-inner[k], inner[k], i / div[k])); for (let i = 1; i <= s; i++) out.push(inner[k] + b * tan(((i / s) * PI) / 4)); return out; };
		const L = [0, 1, 2].map(line), items = [];
		for (let k = 0; k < 3; k++) for (const sign of [1, -1]) {
			const a = (k + 1) % 3, c = (k + 2) % 3, A = L[a], C = L[c], pos = [], uv = [], idx = [];
			const uAxis = k === 0 ? 2 : 0;
			for (const y of C) for (const x of A) {
				const q = [0, 0, 0]; q[k] = sign * half[k]; q[a] = x; q[c] = y;
				if (b > 0) { const i = q.map((v, m) => clamp(v, -inner[m], inner[m])), e = V.sub(q, i), l = V.len(e) || 1; for (let m = 0; m < 3; m++) q[m] = i[m] + (e[m] / l) * b; }
				pos.push(...q);
				const own = a === uAxis ? x : y, other = a === uAxis ? y : x;
				uv.push(k === 0 ? -own * sign : k === 2 ? own * sign : own, k === 1 ? -other * sign : other);
			}
			const n = A.length;
			for (let j = 0; j < C.length - 1; j++) for (let i = 0; i < n - 1; i++) { const p = j * n + i; if (sign > 0) idx.push(p, p + 1, p + n + 1, p, p + n + 1, p + n); else idx.push(p, p + n + 1, p + 1, p, p + n, p + n + 1); }
			items.push({ pos, uv, idx });
		}
		const pos = [], uv = [], idx = [];
		for (const it of items) { const o0 = pos.length / 3; for (const v of it.pos) pos.push(v); for (const v of it.uv) uv.push(v); for (const v of it.idx) idx.push(v + o0); }
		return new Part([item(pos, idx, uv, [0, 0])]);
	};
	// frames that do not twist along a path
	const frames = (path, closed) => {
		const n = path.length, tan0 = path.map((_, i) => { const a = path[closed ? (i + n - 1) % n : max(0, i - 1)], b = path[closed ? (i + 1) % n : min(n - 1, i + 1)]; return V.norm(V.sub(b, a)); });
		let N = V.norm(V.cross(abs(tan0[0][1]) < 0.9 ? [0, 1, 0] : [0, 0, 1], tan0[0]));
		const out = tan0.map((t) => { N = V.norm(V.sub(N, V.mul(t, V.dot(N, t)))); return { t, n: N, b: V.cross(t, N) }; });
		if (closed) { // spread the angle left at the end over the loop
			const e = out[0].n, last = V.norm(V.sub(N, V.mul(tan0[0], V.dot(N, tan0[0])))), a = atan2(V.dot(V.cross(last, e), tan0[0]), V.dot(last, e));
			out.forEach((f, i) => { const k = (a * i) / n, c = cos(k), s = sin(k), x = f.n, y = f.b; f.n = V.add(V.mul(x, c), V.mul(y, s)); f.b = V.sub(V.mul(y, c), V.mul(x, s)); });
		}
		return out;
	};
	// a 2D outline carried along a path; scale(t) and twist(t) (degrees) change it on the way
	const sweep = (outline, path, o = {}) => {
		isPts(outline, 2, 2, 'sweep outline'); isPts(path, 3, 2, 'sweep path');
		const open = o.open === true, line = !open && area2(outline) < 0 ? outline.slice().reverse() : outline, F = frames(path, o.closed), n = path.length;
		const rows = path.map((p, i) => {
			const t = i / (o.closed ? n : n - 1), k = typeof o.scale === 'function' ? o.scale(t) : num(o.scale, 1, 'scale'), kk = Array.isArray(k) ? k : [k, k], a = ((typeof o.twist === 'function' ? o.twist(t) : num(o.twist, 0, 'twist') * t) * PI) / 180, c = cos(a), s = sin(a), f = F[i];
			return line.map(([x, y]) => { x *= kk[0]; y *= kk[1]; const X = x * c - y * s, Y = x * s + y * c; return [0, 1, 2].map((m) => p[m] + f.n[m] * X + f.b[m] * Y); });
		});
		return new Part(capped(rows, !open, o.closed, o.caps !== false && !open));
	};
	const capped = (rows, closedU, closedV, caps) => {
		const items = [sheet(rows, closedU, closedV)];
		if (caps && !closedV) {
			const mid = (r) => V.mul(r.reduce((a, b) => V.add(a, b), [0, 0, 0]), 1 / r.length), wide = (r) => { const m = mid(r); return max(...r.map((p) => V.len(V.sub(p, m)))); };
			const last = rows.length - 1, dirAt = (r, m0, m1) => { const d = V.sub(m1, m0); let c = [0, 0, 0]; for (let i = 1; i + 1 < r.length; i++) c = V.add(c, V.cross(V.sub(r[i], r[0]), V.sub(r[i + 1], r[0]))); return V.dot(c, d) < 0 ? V.mul(c, -1) : V.len(c) ? c : d; };
			if (wide(rows[0]) > 1e-6) items.push(cap(rows[0], dirAt(rows[0], mid(rows[1]), mid(rows[0]))));
			if (wide(rows[last]) > 1e-6) items.push(cap(rows[last], dirAt(rows[last], mid(rows[last - 1]), mid(rows[last]))));
		}
		return items;
	};
	const tube = (path, radius = 0.05, o = {}) => {
		const r = typeof radius === 'function' ? radius : () => num(radius, 0.05, 'radius');
		return sweep(circle(1, whole(o.segments, 16, 3, 128, 'segments')), path, { closed: o.closed, caps: o.caps, scale: (t) => max(r(t), 0) });
	};
	// a skin over rings: each an array of 3D points, all the same length, in order
	const loft = (rings, o = {}) => {
		if (!Array.isArray(rings) || rings.length < 2) fail('loft: at least 2 rings');
		rings.forEach((r, i) => { isPts(r, 3, 2, 'loft ring ' + i); if (r.length !== rings[0].length) fail('loft: ring ' + i + ' has ' + r.length + ' points, ring 0 has ' + rings[0].length); });
		const it = capped(rings, o.open !== true, o.closed, o.caps !== false && o.open !== true);
		// wound so that it looks outward
		let v = 0; const p = it[0].pos, t = it[0].idx, c = V.mul(rings.flat().reduce((a, b) => V.add(a, b), [0, 0, 0]), 1 / rings.flat().length);
		for (let i = 0; i < t.length; i += 3) { const [a, b, d] = [0, 1, 2].map((k) => V.sub(Array.from(p.slice(t[i + k] * 3, t[i + k] * 3 + 3)), c)); v += V.dot(a, V.cross(b, d)); }
		if (v < 0 && o.open !== true) flip(it[0]);
		return new Part(it);
	};
	// a 2D outline (x, y) given depth along z, centred, with rounded edges; holes = outlines cut right through
	const extrude = (outline, depth = 0.1, o = {}) => {
		isPts(outline, 2, 3, 'extrude');
		const line = area2(outline) < 0 ? outline.slice().reverse() : outline, n = line.length, b = clamp(num(o.bevel, 0, 'bevel'), 0, depth * 0.499), s = b > 0 ? whole(o.segments, 3, 1, 16, 'segments') : 0;
		const inset = (d) => line.map((p, i) => { const a = line[(i + n - 1) % n], c = line[(i + 1) % n], l1 = hypot(p[0] - a[0], p[1] - a[1]) || 1, l2 = hypot(c[0] - p[0], c[1] - p[1]) || 1, n1 = [-(p[1] - a[1]) / l1, (p[0] - a[0]) / l1], n2 = [-(c[1] - p[1]) / l2, (c[0] - p[0]) / l2], k = d / max(0.3, 1 + n1[0] * n2[0] + n1[1] * n2[1]); return [p[0] + (n1[0] + n2[0]) * k, p[1] + (n1[1] + n2[1]) * k]; });
		if (o.holes !== undefined) {
			if (!Array.isArray(o.holes)) fail('extrude holes: a list of outlines');
			const holes = o.holes.map((q) => { isPts(q, 2, 3, 'extrude hole'); return area2(q) > 0 ? q.slice().reverse() : q; }), z = depth / 2;
			const wall = (l, d = 0) => new Part([sheet([l.map(([x, y]) => [x, y, -z + d]), l.map(([x, y]) => [x, y, z - d])], true, false)]);
			const face = bridged(inset(b), holes), t = triangulate(face, 4096), flat = face.flat(), items = [];
			for (const sign of [1, -1]) { const it = item(face.flatMap(([x, y]) => [x, y, sign * z]), t, flat, [0, 0]); if (sign < 0) flip(it); items.push(it); }
			const rim = b > 0 ? extrude(line, depth, { bevel: b, segments: o.segments }).items.slice(0, 1) : wall(line).items;
			return new Part([...items, ...rim, ...holes.flatMap((q) => wall(q).items)]);
		}
		const rows = [];
		for (let i = 0; i <= s; i++) { const a = s ? (i / s) * (PI / 2) : PI / 2; rows.push(inset(b * (1 - sin(a))).map(([x, y]) => [x, y, -depth / 2 + b * (1 - cos(a))])); }
		for (let i = s; i >= 0; i--) { const a = s ? (i / s) * (PI / 2) : PI / 2; rows.push(inset(b * (1 - sin(a))).map(([x, y]) => [x, y, depth / 2 - b * (1 - cos(a))])); }
		return new Part([sheet(rows, true, false), cap(rows[0], [0, 0, -1]), cap(rows[rows.length - 1], [0, 0, 1])]);
	};
	// copies of a part: at(i) -> {at, normal?, rotate?, scale?, color?} (or an array of those, as points() gives)
	const scatter = (part, n, at) => {
		const list = Array.isArray(n) ? n : Array.from({ length: whole(n, 1, 0, 50000, 'scatter n') }, (_, i) => at(i)), size = part.items.reduce((s, it) => s + it.idx.length / 3, 0);
		if (size * list.length > LIM.triangles) fail('scatter would make ' + list.length + ' x ' + size + ' = ' + size * list.length + ' triangles, at most ' + LIM.triangles + ' in all: fewer copies, or a part with fewer segments');
		return merge(list.filter(Boolean).map((p) => { const c = part.clone(); if (p.color !== undefined) c.color(p.color); if (p.scale !== undefined) Array.isArray(p.scale) ? c.scale(...p.scale) : c.scale(p.scale); if (p.rotate) c.rotate(p.rotate); if (p.normal) c.aim(p.normal); return c.move(p.at || [0, 0, 0]); }));
	};

	// a straight bar from a to b: width across, height up (as far as the direction allows)
	const beam = (a, b, w = 0.05, h = w, o = {}) => {
		if (h && typeof h === 'object') { o = h; h = w; }
		isPts([a, b], 3, 2, 'beam');
		const d = V.sub(b, a), l = V.len(d);
		if (!(l > 0)) fail('beam: its two ends are at one place');
		const t = V.norm(d), side = V.norm(V.cross(abs(t[1]) > 0.999 ? [0, 0, 1] : [0, 1, 0], t)), up = V.cross(t, side), m = V.mul(V.add(a, b), 0.5);
		return box(w, h, l, o).each((p, i) => { const X = p[i], Y = p[i + 1], Z = p[i + 2]; for (let k = 0; k < 3; k++) p[i + k] = m[k] + side[k] * X + up[k] * Y + t[k] * Z; });
	};

	// ---- cut(part, tool): the part without what is inside the tool (both closed). BSP trees, no recursion ----
	const cornersOf = (it, src) => {
		const polys = [];
		for (let i = 0; i < it.idx.length; i += 3) {
			const v = [0, 1, 2].map((k) => { const j = it.idx[i + k], c = [it.pos[j * 3], it.pos[j * 3 + 1], it.pos[j * 3 + 2], it.uv ? it.uv[j * 2] : 0, it.uv ? it.uv[j * 2 + 1] : 0, ...(it.col ? it.col.slice(j * 3, j * 3 + 3) : [1, 1, 1])]; if (it.fur) c.push(...it.fur.slice(j * 4, j * 4 + 4)); return c; });
			const x = V.cross(V.sub(v[1], v[0]), V.sub(v[2], v[0])), l = V.len(x);
			if (l > 1e-14) { const n = V.mul(x, 1 / l); polys.push({ v, n, w: V.dot(n, v[0]), src, of: v, id: polys.length }); }
		}
		return polys;
	};
	const flipped = (q) => ({ ...q, v: q.v.slice().reverse(), n: V.mul(q.n, -1), w: -q.w });
	const cut = (part, tool) => {
		const A = partsIn([part])[0], B = partsIn([tool])[0], size = max(...A.bounds().size, ...B.bounds().size), eps = max(size * 2e-6, 1e-8);
		const count = (q) => q.items.reduce((s, it) => s + it.idx.length / 3, 0);
		if (count(A) > 6000 || count(B) > 3000) fail('cut: ' + count(A) + ' and ' + count(B) + ' triangles, at most 6000 and 3000: cut before adding detail');
		const split = (node, q, front, back) => {
			let kind = 0; const ds = q.v.map((c) => { const d = V.dot(node.n, c) - node.w, k = d < -eps ? 2 : d > eps ? 1 : 0; kind |= k; return d; });
			if (kind === 0) return (V.dot(node.n, q.n) > 0 ? front : back).push(q);
			if (kind === 1) return front.push(q);
			if (kind === 2) return back.push(q);
			const f = [], b = [];
			q.v.forEach((c, i) => {
				const j = (i + 1) % q.v.length, d = ds[i], e = ds[j];
				if (d >= -eps) f.push(c); if (d <= eps) b.push(c);
				if ((d > eps && e < -eps) || (d < -eps && e > eps)) { const t = d / (d - e), m = c.map((v, k) => v + (q.v[j][k] - v) * t); f.push(m); b.push(m); }
			});
			if (f.length > 2) front.push({ ...q, v: f }); if (b.length > 2) back.push({ ...q, v: b });
		};
		const tree = (polys) => {
			const top = {}, todo = [[top, polys]];
			while (todo.length) {
				const [node, list] = todo.pop(), at = list[list.length >> 1], front = [], back = [];
				node.n = at.n; node.w = at.w;
				for (const q of list) if (q !== at && (abs(V.dot(node.n, q.v[0]) - node.w) > eps || abs(V.dot(node.n, q.v[1]) - node.w) > eps || q.v.some((c) => abs(V.dot(node.n, c) - node.w) > eps))) split(node, q, front, back);
				if (front.length) todo.push([(node.front = {}), front]);
				if (back.length) todo.push([(node.back = {}), back]);
			}
			return top;
		};
		// what lies outside the tree's solid (or, inside = true, in it)
		const clip = (top, polys, inside) => {
			const kept = [], todo = [[top, polys]];
			while (todo.length) {
				const [node, list] = todo.pop(), front = [], back = [];
				for (const q of list) split(node, q, front, back);
				if (front.length) { if (node.front) todo.push([node.front, front]); else if (!inside) kept.push(...front); }
				if (back.length) { if (node.back) todo.push([node.back, back]); else if (inside) kept.push(...back); }
			}
			return kept;
		};
		const pa = A.items.flatMap((it, i) => cornersOf(it, i)), pb = B.items.flatMap((it, i) => cornersOf(it, i));
		if (!pa.length || !pb.length) return A;
		const box2 = B.bounds(), near = [], far = [];
		for (const q of pa) (q.v.every((c) => c[0] < box2.min[0] - eps) || q.v.every((c) => c[0] > box2.max[0] + eps) || q.v.every((c) => c[1] < box2.min[1] - eps) || q.v.every((c) => c[1] > box2.max[1] + eps) || q.v.every((c) => c[2] < box2.min[2] - eps) || q.v.every((c) => c[2] > box2.max[2] + eps) ? far : near).push(q);
		if (!near.length) return A;
		const area = (v) => { let s = 0; for (let i = 1; i + 1 < v.length; i++) s += V.len(V.cross(V.sub(v[i], v[0]), V.sub(v[i + 1], v[0]))); return s; };
		// a triangle the tool only sliced, without taking any of it, goes back in one piece
		const left = new Map();
		for (const q of clip(tree(pb), near, false)) { const g = left.get(q.of); if (g) g.push(q); else left.set(q.of, [q]); }
		const keep = far.slice();
		for (const [of, g] of left) { const sum = g.reduce((s, q) => s + area(q.v), 0); if (g.length > 1 && sum > area(of) * (1 - 1e-6)) keep.push({ ...g[0], v: of }); else keep.push(...g); }
		const inner = clip(tree(pa), pb, true).map(flipped);
		const made = (list, like, mat, hasUv, hasCol) => {
			const pos = [], uv = [], col = [], fur = [], idx = [];
			for (const q of list) { const o0 = pos.length / 3; for (const c of q.v) { pos.push(c[0], c[1], c[2]); uv.push(c[3], c[4]); col.push(c[5], c[6], c[7]); } for (let i = 1; i + 1 < q.v.length; i++) idx.push(o0, o0 + i, o0 + i + 1); }
			if (like.fur) for (const q of list) for (const c of q.v) fur.push(c[8], c[9], c[10], c[11]);
			return { ...item(pos, idx, hasUv ? uv : null, like.wrap), col: hasCol ? f32(col) : null, fur: like.fur ? f32(fur) : null, mat, crease: like.crease, name: like.name, wear: like.wear, drape: like.drape };
		};
		const items = A.items.map((it, i) => made(keep.filter((q) => q.src === i), it, it.mat, !!it.uv, !!it.col)).concat(B.items.map((it, i) => ({ ...made(inner.filter((q) => q.src === i), it, it.mat || A.items[0].mat, !!it.uv, !!it.col), name: it.name || A.items[0].name }))).filter((it) => it.idx.length);
		if (!items.length) fail('cut: the tool took the whole part away');
		A.items = items;
		return A;
	};

	// ---- lettering: a small single-line alphabet, 4 wide and 6 high. A stroke is points "xy"; strokes are split by a space ----
	const GLYPHS = { A: '002640 1232', B: '000636454433033342410100', C: '4536160501103041', D: '00062644422000', E: '46060040 0333', F: '460600 0333', G: '45361605011030414323', H: '0006 4046 0343', I: '1030 2026 1636', J: '46413010 1001', K: '0006 4603 1440', L: '060040', M: '0006234640', N: '00064046', O: '103041453616050110', P: '000636454433 3303', Q: '103041453616050110 2240', R: '000636454433 3303 2340', S: '45361605043342413010 1001', T: '0646 2620', U: '060110304146', V: '062046', W: '0610233046', X: '0046 0640', Y: '062346 2320', Z: '06460040', 0: '103041453616050110 0145', 1: '052620 1030', 2: '051636454400 0040', 3: '0516364544334241301001 1333', 4: '30360242', 5: '460603334241301001', 6: '4536160501103041423303', 7: '064610', 8: '133342413010010213040516364544 4433', 9: '4333040516364541301001', '.': '2021', ',': '2110', '-': '1333', '+': '1333 2224', '/': '0046', ':': '2122 2425', '!': '2021 2326', '?': '05163645442322 2021', '&': '4015263514010010203042', "'": '2624', '(': '36151130', ')': '16353110', '#': '1016 3036 0242 0444', '%': '0046 0506 4041', '*': '2125 1234 1432' };
	// the strokes of a line of text, height tall, starting at x = 0 on the line y = 0: 2D paths
	const letters = (text, height = 0.1) => {
		const k = num(height, 0.1, 'letters height') / 6, out = [];
		let x = 0;
		for (const ch of String(text).toUpperCase().slice(0, 200)) {
			const g = GLYPHS[ch];
			if (g) for (const stroke of g.split(' ')) { const line = []; for (let i = 0; i < stroke.length; i += 2) line.push([(x + +stroke[i]) * k, +stroke[i + 1] * k]); out.push(line); }
			else if (ch !== ' ') fail('letters: no "' + ch + '" (A to Z, 0 to 9 and . , - + / : ! ? & \' ( ) # % *)');
			x += ch === ' ' ? 4 : 6;
		}
		return out;
	};
	// lettering for a texture: (u, v) -> 0..1, 1 on a stroke. The text is centred; width = how much of u it fills,
	// aspect = the surface's width / height, weight = stroke thickness (of the letter height)
	const textMask = (text, o = {}) => {
		const lines = letters(text, 6), wide = max(1, ...lines.flat().map((p) => p[0])), fill = num(o.width, 0.8, 'width'), aspect = num(o.aspect, 1, 'aspect'), r = num(o.weight, 0.14, 'weight') * 3;
		const k = wide / fill, cu = num(o.u, 0.5, 'u'), cv = num(o.v, 0.5, 'v'), W = wide > 6 ? 1024 : 512, H = max(8, min(1024, round((W * (6 + 4 * r)) / (wide + 4 * r)))), px = (wide + 4 * r) / W, M = new Float32Array(W * H);
		// drawn once, in a strip round the text
		for (const l of lines) for (let i = 0; i + 1 < l.length; i++) {
			const [ax, ay] = l[i], [bx, by] = l[i + 1], dx = bx - ax, dy = by - ay, ll = dx * dx + dy * dy || 1, py = (6 + 4 * r) / H;
			for (let y = max(0, floor((min(ay, by) + r) / py)); y <= min(H - 1, (max(ay, by) + 3 * r) / py); y++) for (let x = max(0, floor((min(ax, bx) + r) / px)); x <= min(W - 1, (max(ax, bx) + 3 * r) / px); x++) {
				const X = (x + 0.5) * px - 2 * r, Y = (y + 0.5) * py - 2 * r, t = clamp(((X - ax) * dx + (Y - ay) * dy) / ll), d = hypot(X - ax - dx * t, Y - ay - dy * t), m = clamp((r - d) / (px * 1.5) + 0.5);
				if (m > M[y * W + x]) M[y * W + x] = m;
			}
		}
		return (u, v) => {
			const x = floor((((u - cu) * k + wide / 2 + 2 * r) / (wide + 4 * r)) * W), y = floor((((v - cv) * (k / aspect) + 3 + 2 * r) / (6 + 4 * r)) * H);
			return x < 0 || y < 0 || x >= W || y >= H ? 0 : M[y * W + x];
		};
	};

	// ---- materials and textures ----
	const TEX_KEYS = ['color', 'rough', 'metal', 'height', 'alpha'];
	const byte = (v) => (v <= 0 ? 0 : v >= 1 ? 255 : (v * 255 + 0.5) | 0);
	class Texture {
		// fn(u, v) -> {color, rough, metal, height, alpha}: give what you use, the same keys for every pixel
		constructor(size, fn, o = {}) {
			const [w, h] = (Array.isArray(size) ? size : [size, size]).map((s) => whole(s, 512, 4, LIM.texture, 'texture size'));
			if (typeof fn !== 'function') fail('texture(size, (u, v) => ({color, rough, height}))');
			textures.push(this);
			let px = 0; for (const t of textures) px += t.w ? t.w * t.h : w * h;
			if (textures.length > LIM.textures) fail('at most ' + LIM.textures + ' textures');
			if (px > LIM.pixels) fail('textures: ' + px + ' pixels in all, at most ' + LIM.pixels);
			this.w = w; this.h = h; this.bump = num(o.bump, 0.02, 'bump');
			const first = fn(0.5 / w, 1 - 0.5 / h);
			if (!first || typeof first !== 'object' || Array.isArray(first)) fail('texture: the function returns {color, rough, metal, height}');
			const bad = Object.keys(first).find((k) => !TEX_KEYS.includes(k));
			if (bad) fail('texture: no "' + bad + '" (color, rough, metal, height, alpha)');
			const n = w * h, has = (k) => first[k] !== undefined;
			const C = has('color') || has('alpha') ? new Uint8Array(n * 4) : null, R = has('rough') || has('metal') ? new Uint8Array(n * 2) : null, H = has('height') ? new Float32Array(n) : null;
			this.has = { rough: has('rough'), metal: has('metal'), alpha: has('alpha') };
			const outerW = nowW;
			rowsOf.clear(); nowW = w;
			for (let y = 0, i = 0; y < h; y++) { const v = (nowV = 1 - (y + 0.5) / h); nowY = y; for (let x = 0; x < w; x++, i++) {
				nowX = x;
				const q = fn((nowU = (x + 0.5) / w), v);
				if (C) { const c = q.color === undefined ? WHITE : typeof q.color === 'string' ? rgb(q.color) : q.color, k = i * 4; C[k] = byte(c[0]); C[k + 1] = byte(c[1]); C[k + 2] = byte(c[2]); C[k + 3] = q.alpha === undefined ? 255 : byte(q.alpha); }
				if (R) { R[i * 2] = q.rough === undefined ? 255 : byte(q.rough); R[i * 2 + 1] = q.metal === undefined ? 0 : byte(q.metal); }
				if (H) H[i] = q.height;
			} }
			nowU = nowV = NaN; nowW = outerW; rowsOf.clear();
			this.color = C; this.orm = R; this.height = H;
		}
	}
	const WHITE = [1, 1, 1], textures = [];
	const MAT_KEYS = ['color', 'rough', 'metal', 'texture', 'tile', 'emissive', 'glow', 'opacity', 'doubleSide', 'bump', 'name', 'relief'];
	class Material {
		constructor(o = {}) {
			const bad = Object.keys(o).find((k) => !MAT_KEYS.includes(k));
			if (bad) fail('material: no "' + bad + '" (' + MAT_KEYS.join(', ') + ')');
			if (o.relief !== undefined) { if (!o.relief || typeof o.relief !== 'object') fail('material relief: {kind, scale, depth}'); only(o.relief, ['kind', 'scale', 'depth'], 'material relief'); }
			if (o.texture !== undefined && !(o.texture instanceof Texture)) fail('material texture: what texture() returned');
			this.o = { ...o, ...(o.color !== undefined ? { color: rgb(o.color).slice(0, 3) } : {}), ...(o.emissive !== undefined ? { emissive: rgb(o.emissive).slice(0, 3) } : {}) };
		}
	}

	// ---- the result ----
	const out = [];
	// said here too (the host checks everything again): here the message has the line of the add
	const check = (it) => {
		const which = it.name ? 'add "' + it.name + '": ' : 'add: ', n = it.pos.length / 3;
		for (let i = 0; i < it.pos.length; i++) if (!isFinite(it.pos[i])) fail(which + 'point ' + floor(i / 3) + ' has a ' + 'xyz'[i % 3] + ' that is not a number (NaN or infinite)');
		for (let i = 0; i < it.idx.length; i++) if (it.idx[i] >= n) fail(which + 'a triangle uses point ' + it.idx[i] + ' of ' + n);
	};
	/** the largest parts by name, with their triangles */
	const costs = () => {
		const by = new Map();
		for (const it of out) { const k = it.name || 'no name', g = by.get(k) || { n: 0, t: 0 }; g.n++; g.t += it.idx.length / 3; by.set(k, g); }
		const list = [...by].sort((a, b) => b[1].t - a[1].t);
		return list.slice(0, 6).map(([k, g]) => k + ' ' + g.t + (g.n > 1 ? ' (' + g.n + ' pieces)' : '')).join(', ') + (list.length > 6 ? ', ' + (list.length - 6) + ' more' : '');
	};
	const add = (...list) => { const part = merge(list); for (const it of part.items) { check(it); tris += it.idx.length / 3; out.push(it); if (tris > LIM.triangles) fail('over ' + LIM.triangles + ' triangles. So far: ' + costs() + '. Use fewer segments or copies'); } if (out.length > LIM.items) fail('over ' + LIM.items + ' pieces'); return part; };
	// soft contact shading over the whole result, worked out after the program
	let shading = null;
	const shade = (o = {}) => { only(o, ['reach', 'strength', 'ground'], 'shade'); span(o, 'reach', 0, 10, 'shade'); span(o, 'strength', 0, 1, 'shade'); shading = { ...o }; };
	const lines = [];
	const log = (...a) => { if (lines.length < 40) lines.push(a.map((v) => { try { return typeof v === 'string' ? v : JSON.stringify(v) ?? String(v); } catch { return String(v); } }).join(' ').slice(0, 300)); };
	const api = { clamp, lerp, smoothstep, vec: V, mix, rgb, random, rand, pick, noise, fbm, tileNoise, cells, curve, circle, rect, fillet, merge, mesh, grid, lathe, cylinder, sphere, torus, box, sweep, tube, loft, extrude, scatter, resample, beam, cut, letters, textMask, add, shade, log, texture: (size, fn, o) => new Texture(size, fn, o), material: (o) => new Material(o) };
	// which helper is running: what the answer names when the time runs out
	let step = '', textureNo = 0;
	for (const k of Object.keys(api)) {
		const fn = api[k];
		if (!/^(grid|lathe|cylinder|sphere|torus|box|sweep|tube|loft|extrude|scatter|beam|cut|textMask|merge|add|texture)$/.test(k)) { def(k, fn); continue; }
		def(k, (...a) => { const before = step; step = k === 'texture' ? 'texture ' + ++textureNo + ' (' + (Array.isArray(a[0]) ? a[0].slice(0, 2).map(Number).join(' x ') : Number(a[0])) + ' px)' : k; const v = fn(...a); step = before; return v; });
	}
	def('__where', () => (step ? 'in ' + step + '; ' : '') + (textures.length ? textures.length + ' textures so far, ' : '') + tris + ' triangles added');
	def('console', { log, info: log, warn: log, error: log });
	def('__lines', () => JSON.stringify(lines));
	def('__finish', () => {
		const table = {}, keys = [];
		const put = (a) => { if (!a) return -1; const key = 'b' + keys.length; table[key] = a.byteOffset === 0 && a.byteLength === a.buffer.byteLength ? a.buffer : a.slice().buffer; keys.push(key); return keys.length - 1; };
		const mats = [], texs = [], wears = [];
		const worn = (w) => { let k = wears.indexOf(w); if (k < 0) k = wears.push(w) - 1; return k; };
		const items = out.map((it) => { const m = it.mat || DEFAULT; let k = mats.indexOf(m); if (k < 0) k = mats.push(m) - 1; return { pos: put(it.pos), idx: put(it.idx), uv: put(it.uv), col: put(it.col), fur: put(it.fur), mat: k, crease: it.crease, wrap: it.wrap, name: it.name, ...(it.wear ? { wear: it.wear.map(worn) } : {}), ...(it.drape ? { drape: it.drape } : {}) }; });
		const materials = mats.map((m) => { const t = m.o.texture; let k = -1; if (t) { k = texs.indexOf(t); if (k < 0) k = texs.push(t) - 1; } return { ...m.o, texture: k }; });
		const meta = { items, materials, textures: texs.map((t) => ({ w: t.w, h: t.h, bump: t.bump, has: t.has, color: put(t.color), orm: put(t.orm), height: put(t.height) })), wears, shade: shading, keys };
		def('__buffers', table);
		return JSON.stringify(meta);
	});
	const DEFAULT = new Material({ color: '#b8b8b8', rough: 0.7 });
})();
`;
