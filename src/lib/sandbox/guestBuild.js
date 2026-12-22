// THE BUILD KIT, as text: what a `build_with_code` program can call (evaluated after BRIDGE_PRELUDE, in a guest
// of its own, in a worker). It is our own small geometry code: no three, no host functions, no bridge call.
//
// A PART is a list of ITEMS {pos, idx, uv, col, mat, crease, wrap, name}; every method changes the part in place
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
	// value noise, -1..1; px / py = the period in cells (tileable), 0 = none
	const vnoise = (x, y, z, px, py) => {
		const xi = floor(x), yi = floor(y), zi = floor(z);
		let fx = x - xi, fy = y - yi, fz = z - zi;
		fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
		let x0 = xi, x1 = xi + 1, y0 = yi, y1 = yi + 1;
		if (px) { x0 = ((x0 % px) + px) % px; x1 = (x0 + 1) % px; }
		if (py) { y0 = ((y0 % py) + py) % py; y1 = (y0 + 1) % py; }
		const a = hash(x0, y0, zi), b = hash(x1, y0, zi), c = hash(x0, y1, zi), d = hash(x1, y1, zi);
		const lo = a + (b - a) * fx + (c - a + (a - b - c + d) * fx) * fy;
		if (fz === 0) return lo * 2 - 1;
		fz = fz * fz * (3 - 2 * fz);
		const e = hash(x0, y0, zi + 1), f = hash(x1, y0, zi + 1), g = hash(x0, y1, zi + 1), h = hash(x1, y1, zi + 1);
		const hi = e + (f - e) * fx + (g - e + (e - f - g + h) * fx) * fy;
		return (lo + (hi - lo) * fz) * 2 - 1;
	};
	const noise = (x, y = 0, z = 0) => vnoise(x, y, z, 0, 0);
	const fbm = (x, y = 0, z = 0, octaves = 4) => { let s = 0, a = 0.5, n = 0; for (let i = 0; i < octaves; i++) { s += a * vnoise(x, y, z, 0, 0); n += a; a /= 2; x *= 2; y *= 2; z *= 2; } return s / n; };
	// for textures: repeats at the edges. fu / fv = whole cells across the tile
	const tileNoise = (u, v, fu = 8, octaves = 3, fv = fu) => { fu = max(1, round(fu)); fv = max(1, round(fv)); let s = 0, a = 0.5, n = 0; for (let i = 0; i < octaves; i++) { s += a * vnoise(u * fu, v * fv, i, fu, fv); n += a; a /= 2; fu *= 2; fv *= 2; } return s / n; };
	// tileable cells (leather, pebbles, scales): {d: 0 at a cell's middle, edge: 0 at a border, id: 0..1}
	const cells = (u, v, f = 8) => {
		f = max(1, round(f));
		const x = u * f, y = v * f, xi = floor(x), yi = floor(y);
		let d1 = 9, d2 = 9, id = 0;
		for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) {
			const cx = (((xi + i) % f) + f) % f, cy = (((yi + j) % f) + f) % f, r = hash(cx, cy, 77);
			const dx = xi + i + r - x, dy = yi + j + hash(cx, cy, 78) - y, d = dx * dx + dy * dy;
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
	const fillet = (points, r, seg = 4, closed = true) => {
		isPts(points, 2, 3, 'fillet');
		const n = points.length, out = [];
		points.forEach((p, i) => {
			if (!closed && (i === 0 || i === n - 1)) return out.push(p.slice());
			const a = points[(i + n - 1) % n], b = points[(i + 1) % n];
			const la = hypot(a[0] - p[0], a[1] - p[1]), lb = hypot(b[0] - p[0], b[1] - p[1]);
			const ua = [(a[0] - p[0]) / la, (a[1] - p[1]) / la], ub = [(b[0] - p[0]) / lb, (b[1] - p[1]) / lb];
			const c = clamp(ua[0] * ub[0] + ua[1] * ub[1], -1, 1), half = Math.acos(c) / 2;
			if (!(r > 0) || half > PI / 2 - 0.02 || half < 0.02) return out.push(p.slice());
			const d = min(r / tan(half), la * 0.49, lb * 0.49), rr = d * tan(half);
			const bis = [ua[0] + ub[0], ua[1] + ub[1]], bl = hypot(bis[0], bis[1]), k = rr / sin(half) / bl;
			const o = [p[0] + bis[0] * k, p[1] + bis[1] * k];
			const s = [p[0] + ua[0] * d - o[0], p[1] + ua[1] * d - o[1]], e = [p[0] + ub[0] * d - o[0], p[1] + ub[1] * d - o[1]];
			let turn = atan2(s[0] * e[1] - s[1] * e[0], s[0] * e[0] + s[1] * e[1]);
			for (let j = 0; j <= seg; j++) { const t = (turn * j) / seg; out.push([o[0] + s[0] * cos(t) - s[1] * sin(t), o[1] + s[0] * sin(t) + s[1] * cos(t)]); }
		});
		return out;
	};
	const rect = (w, h, r = 0, seg = 4) => fillet([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]], r, seg);
	const area2 = (p) => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; };
	// ear clipping of a simple outline -> index triples, wound counter-clockwise
	const triangulate = (p) => {
		const left = p.map((_, i) => i), out = [];
		if (p.length > 1024) fail('an outline has at most 1024 points');
		if (area2(p) < 0) left.reverse();
		const side = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
		let guard = 0;
		for (let i = 0; left.length > 3; ) {
			const n = left.length, ia = left[(i + n - 1) % n], ib = left[i % n], ic = left[(i + 1) % n], a = p[ia], b = p[ib], c = p[ic];
			let ear = side(a, b, c) > 1e-14;
			if (ear) for (const k of left) if (k !== ia && k !== ib && k !== ic && side(a, b, p[k]) >= 0 && side(b, c, p[k]) >= 0 && side(c, a, p[k]) >= 0) { ear = false; break; }
			if (ear || guard > n) { if (ear || side(a, b, c) !== 0) out.push(ia, ib, ic); left.splice(i % n, 1); guard = 0; i = i % n; } else { i = (i + 1) % n; guard++; }
		}
		out.push(left[0], left[1], left[2]);
		return out;
	};

	// ---- parts ----
	let tris = 0;
	const f32 = (a) => (a instanceof Float32Array ? a : new Float32Array(a));
	const item = (pos, idx, uv, wrap) => ({ pos: f32(pos), idx: idx instanceof Uint32Array ? idx : new Uint32Array(idx), uv: uv ? f32(uv) : null, col: null, mat: null, crease: 35, wrap: wrap || null, name: '' });
	const copy = (it) => ({ ...it, pos: it.pos.slice(), idx: it.idx.slice(), uv: it.uv && it.uv.slice(), col: it.col && it.col.slice(), wrap: it.wrap && it.wrap.slice() });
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

	class Part {
		constructor(items) { this.items = items; }
		each(fn) { for (const it of this.items) { const p = it.pos; for (let i = 0; i < p.length; i += 3) fn(p, i); } return this; }
		clone() { return new Part(this.items.map(copy)); }
		move(x, y, z) { const m = xyz(x, y, z, 'move'); return this.each((p, i) => { p[i] += m[0]; p[i + 1] += m[1]; p[i + 2] += m[2]; }); }
		// degrees, about x, then y, then z, around the origin
		rotate(x, y, z) {
			const d = xyz(x, y, z, 'rotate').map((a) => (a * PI) / 180), [a, b, c] = d.map(cos), [s, t, u] = d.map(sin);
			return this.each((p, i) => { let X = p[i], Y = p[i + 1], Z = p[i + 2], n = Y * a - Z * s; Z = Y * s + Z * a; Y = n; n = X * b + Z * t; Z = -X * t + Z * b; X = n; p[i] = X * c - Y * u; p[i + 1] = X * u + Y * c; p[i + 2] = Z; });
		}
		// turns the part's own up (+Y) to the direction
		aim(x, y, z) {
			const d = V.norm(xyz(x, y, z, 'aim')), side = abs(d[1]) > 0.999 ? [1, 0, 0] : V.norm(V.cross([0, 1, 0], d)), up = V.cross(side, d);
			return this.each((p, i) => { const X = p[i], Y = p[i + 1], Z = p[i + 2]; for (let k = 0; k < 3; k++) p[i + k] = side[k] * X + d[k] * Y + up[k] * Z; });
		}
		scale(x, y = x, z = x) {
			const s = xyz(x, y, z, 'scale'), k = Math.cbrt(abs(s[0] * s[1] * s[2]));
			this.each((p, i) => { p[i] *= s[0]; p[i + 1] *= s[1]; p[i + 2] *= s[2]; });
			for (const it of this.items) { if (s[0] * s[1] * s[2] < 0) flip(it); if (it.uv && it.wrap) { for (let i = 0; i < it.uv.length; i++) it.uv[i] *= k; it.wrap = it.wrap.map((w) => w * k); } }
			return this;
		}
		// a mirrored COPY on the other side of the plane x = at (or y, z)
		mirror(axis = 'x', at = 0) {
			const k = 'xyz'.indexOf(axis); if (k < 0) fail('mirror: "x", "y" or "z"');
			const m = this.clone().each((p, i) => { p[i + k] = 2 * at - p[i + k]; });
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
		// "box" = metres, by the way each face looks; "x" | "y" | "z" = one picture fitted on the part seen along that axis; fn(p, n) -> [u, v]
		uv(mode = 'box') {
			const b = this.bounds();
			for (const it of this.items) {
				if (mode === 'turn') { // a quarter turn: a grain that ran round a leg runs along it
					if (!it.uv) fail('uv("turn"): this part has no texture coordinates yet: uv("box") first');
					for (let i = 0; i < it.uv.length; i += 2) { const u = it.uv[i]; it.uv[i] = it.uv[i + 1]; it.uv[i + 1] = -u; }
					if (it.wrap) it.wrap = [it.wrap[1], it.wrap[0]];
				} else if (mode === 'box') { // per face, so vertices are split
					const p = it.pos, t = it.idx, P = new Float32Array(t.length * 3), U = new Float32Array(t.length * 2), C = it.col && new Float32Array(t.length * 3), I = new Uint32Array(t.length);
					for (let i = 0; i < t.length; i += 3) {
						const a = [0, 1, 2].map((k) => p.slice(t[i + k] * 3, t[i + k] * 3 + 3)), n = V.cross(V.sub(a[1], a[0]), V.sub(a[2], a[0])), m = n.map(abs);
						const k = m[0] > m[1] && m[0] > m[2] ? 0 : m[1] > m[2] ? 1 : 2, s = n[k] < 0 ? -1 : 1;
						for (let j = 0; j < 3; j++) { const q = a[j], o = i + j; I[o] = o; P.set(q, o * 3); U[o * 2] = k === 0 ? -q[2] * s : k === 1 ? q[0] : q[0] * s; U[o * 2 + 1] = k === 1 ? -q[2] * s : q[1]; if (C) for (let c = 0; c < 3; c++) C[o * 3 + c] = it.col[t[o] * 3 + c]; }
					}
					Object.assign(it, { pos: P, idx: I, uv: U, col: C, wrap: [0, 0] });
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
	// a 2D outline (x, y) given depth along z, centred, with rounded edges
	const extrude = (outline, depth = 0.1, o = {}) => {
		isPts(outline, 2, 3, 'extrude');
		const line = area2(outline) < 0 ? outline.slice().reverse() : outline, n = line.length, b = clamp(num(o.bevel, 0, 'bevel'), 0, depth * 0.499), s = b > 0 ? whole(o.segments, 3, 1, 16, 'segments') : 0;
		const inset = (d) => line.map((p, i) => { const a = line[(i + n - 1) % n], c = line[(i + 1) % n], l1 = hypot(p[0] - a[0], p[1] - a[1]) || 1, l2 = hypot(c[0] - p[0], c[1] - p[1]) || 1, n1 = [-(p[1] - a[1]) / l1, (p[0] - a[0]) / l1], n2 = [-(c[1] - p[1]) / l2, (c[0] - p[0]) / l2], k = d / max(0.3, 1 + n1[0] * n2[0] + n1[1] * n2[1]); return [p[0] + (n1[0] + n2[0]) * k, p[1] + (n1[1] + n2[1]) * k]; });
		const rows = [];
		for (let i = 0; i <= s; i++) { const a = s ? (i / s) * (PI / 2) : PI / 2; rows.push(inset(b * (1 - sin(a))).map(([x, y]) => [x, y, -depth / 2 + b * (1 - cos(a))])); }
		for (let i = s; i >= 0; i--) { const a = s ? (i / s) * (PI / 2) : PI / 2; rows.push(inset(b * (1 - sin(a))).map(([x, y]) => [x, y, depth / 2 - b * (1 - cos(a))])); }
		return new Part([sheet(rows, true, false), cap(rows[0], [0, 0, -1]), cap(rows[rows.length - 1], [0, 0, 1])]);
	};
	// copies of a part: at(i) -> {at, normal?, rotate?, scale?} (or an array of those, as points() gives)
	const scatter = (part, n, at) => {
		const list = Array.isArray(n) ? n : Array.from({ length: whole(n, 1, 0, 50000, 'scatter n') }, (_, i) => at(i)), size = part.items.reduce((s, it) => s + it.idx.length / 3, 0);
		if (size * list.length > LIM.triangles) fail('scatter would make ' + size * list.length + ' triangles: at most ' + LIM.triangles + ' in all');
		return merge(list.filter(Boolean).map((p) => { const c = part.clone(); if (p.scale !== undefined) Array.isArray(p.scale) ? c.scale(...p.scale) : c.scale(p.scale); if (p.rotate) c.rotate(p.rotate); if (p.normal) c.aim(p.normal); return c.move(p.at || [0, 0, 0]); }));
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
			for (let y = 0, i = 0; y < h; y++) { const v = 1 - (y + 0.5) / h; for (let x = 0; x < w; x++, i++) {
				const q = fn((x + 0.5) / w, v);
				if (C) { const c = q.color === undefined ? WHITE : typeof q.color === 'string' ? rgb(q.color) : q.color, k = i * 4; C[k] = byte(c[0]); C[k + 1] = byte(c[1]); C[k + 2] = byte(c[2]); C[k + 3] = q.alpha === undefined ? 255 : byte(q.alpha); }
				if (R) { R[i * 2] = q.rough === undefined ? 255 : byte(q.rough); R[i * 2 + 1] = q.metal === undefined ? 0 : byte(q.metal); }
				if (H) H[i] = q.height;
			} }
			this.color = C; this.orm = R; this.height = H;
		}
	}
	const WHITE = [1, 1, 1], textures = [];
	const MAT_KEYS = ['color', 'rough', 'metal', 'texture', 'tile', 'emissive', 'glow', 'opacity', 'doubleSide', 'bump', 'name'];
	class Material {
		constructor(o = {}) {
			const bad = Object.keys(o).find((k) => !MAT_KEYS.includes(k));
			if (bad) fail('material: no "' + bad + '" (' + MAT_KEYS.join(', ') + ')');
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
	const add = (...list) => { const part = merge(list); for (const it of part.items) { check(it); tris += it.idx.length / 3; if (tris > LIM.triangles) fail('over ' + LIM.triangles + ' triangles: use fewer segments or copies'); out.push(it); } if (out.length > LIM.items) fail('over ' + LIM.items + ' pieces'); return part; };
	const lines = [];
	const log = (...a) => { if (lines.length < 40) lines.push(a.map((v) => { try { return typeof v === 'string' ? v : JSON.stringify(v) ?? String(v); } catch { return String(v); } }).join(' ').slice(0, 300)); };
	const api = { clamp, lerp, smoothstep, vec: V, mix, rgb, random, rand, pick, noise, fbm, tileNoise, cells, curve, circle, rect, fillet, merge, mesh, grid, lathe, cylinder, sphere, torus, box, sweep, tube, loft, extrude, scatter, add, log, texture: (size, fn, o) => new Texture(size, fn, o), material: (o) => new Material(o) };
	for (const k of Object.keys(api)) def(k, api[k]);
	def('console', { log, info: log, warn: log, error: log });
	def('__lines', () => JSON.stringify(lines));
	def('__finish', () => {
		const table = {}, keys = [];
		const put = (a) => { if (!a) return -1; const key = 'b' + keys.length; table[key] = a.byteOffset === 0 && a.byteLength === a.buffer.byteLength ? a.buffer : a.slice().buffer; keys.push(key); return keys.length - 1; };
		const mats = [], texs = [];
		const items = out.map((it) => { const m = it.mat || DEFAULT; let k = mats.indexOf(m); if (k < 0) k = mats.push(m) - 1; return { pos: put(it.pos), idx: put(it.idx), uv: put(it.uv), col: put(it.col), mat: k, crease: it.crease, wrap: it.wrap, name: it.name }; });
		const materials = mats.map((m) => { const t = m.o.texture; let k = -1; if (t) { k = texs.indexOf(t); if (k < 0) k = texs.push(t) - 1; } return { ...m.o, texture: k }; });
		const meta = { items, materials, textures: texs.map((t) => ({ w: t.w, h: t.h, bump: t.bump, has: t.has, color: put(t.color), orm: put(t.orm), height: put(t.height) })), keys };
		def('__buffers', table);
		return JSON.stringify(meta);
	});
	const DEFAULT = new Material({ color: '#b8b8b8', rough: 0.7 });
})();
`;
