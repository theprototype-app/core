// THE BUILT-IN SURFACES OF DEEP RELIEF: a height picture with the colour, roughness and metal that belong to it, drawn
// from a seed. Pure maths (no three, no DOM; tests/unit/reliefPatterns.test.js), every one repeats without a seam.
// A pattern answers one point: (u, v) in 0..1 of one repeat -> P (height, colour, roughness, metal). Colours are sRGB.

/** what a pattern writes for the point asked @type {{h: number, r: number, g: number, b: number, rough: number, metal: number}} */
const P = { h: 0, r: 0, g: 0, b: 0, rough: 1, metal: 0 };

/** @param {number} x @param {number} y @param {number} s a whole-number hash, 0..1 */
function hash(x, y, s) {
	let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 2147483647 ^ 0x5bd1e995);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
	return ((h ^ (h >>> 14)) >>> 0) / 4294967296;
}
const mod = (/** @type {number} */ a, /** @type {number} */ n) => ((a % n) + n) % n;
const clamp = (/** @type {number} */ x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ t) => a + (b - a) * t;
const smooth = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ x) => {
	const t = clamp((x - a) / (b - a));
	return t * t * (3 - 2 * t);
};

/** value noise that repeats every (nx, ny) cells @param {number} x @param {number} y @param {number} nx @param {number} ny @param {number} s */
function noise(x, y, nx, ny, s) {
	const ix = Math.floor(x), iy = Math.floor(y);
	let fx = x - ix, fy = y - iy;
	fx = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
	fy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
	const x0 = mod(ix, nx), x1 = mod(ix + 1, nx), y0 = mod(iy, ny), y1 = mod(iy + 1, ny);
	return mix(mix(hash(x0, y0, s), hash(x1, y0, s), fx), mix(hash(x0, y1, s), hash(x1, y1, s), fx), fy);
}
/** layers of it, 0..1 round 0.5 @param {number} u @param {number} v @param {number} nx @param {number} ny @param {number} o @param {number} s */
function fbm(u, v, nx, ny, o, s) {
	let sum = 0, amp = 0.5, all = 0;
	for (let i = 0; i < o; i++) {
		sum += amp * noise(u * nx, v * ny, nx, ny, s + i * 17);
		all += amp;
		amp *= 0.5;
		nx *= 2;
		ny *= 2;
	}
	return sum / all;
}

/** the nearest cell of a jittered grid and the true distance to its border, in cells */
const V = { id: 0, x: 0, y: 0, edge: 0, near: 0 };
/** @param {number} x @param {number} y @param {number} nx @param {number} ny @param {number} jitter @param {number} s */
function cells(x, y, nx, ny, jitter, s) {
	const ix = Math.floor(x), iy = Math.floor(y);
	let bx = 0, by = 0, best = 9, cx = 0, cy = 0;
	const at = (/** @type {number} */ gx, /** @type {number} */ gy, /** @type {number} */ k) => 0.5 + jitter * (hash(mod(gx, nx), mod(gy, ny), s + k) - 0.5);
	for (let j = -1; j <= 1; j++)
		for (let i = -1; i <= 1; i++) {
			const dx = ix + i + at(ix + i, iy + j, 0) - x, dy = iy + j + at(ix + i, iy + j, 1) - y;
			const d = dx * dx + dy * dy;
			if (d < best) {
				best = d;
				bx = dx;
				by = dy;
				cx = ix + i;
				cy = iy + j;
			}
		}
	let edge = 9;
	for (let j = -2; j <= 2; j++)
		for (let i = -2; i <= 2; i++) {
			if (!i && !j) continue;
			const dx = cx + i + at(cx + i, cy + j, 0) - x, dy = cy + j + at(cx + i, cy + j, 1) - y;
			const ex = dx - bx, ey = dy - by;
			const l = Math.sqrt(ex * ex + ey * ey);
			if (l > 1e-6) edge = Math.min(edge, ((bx + dx) * ex + (by + dy) * ey) / (2 * l));
		}
	V.id = hash(mod(cx, nx), mod(cy, ny), s + 5);
	V.x = -bx;
	V.y = -by;
	V.edge = edge;
	V.near = Math.sqrt(best);
}

/** @param {number[]} a @param {number[]} b @param {number} t @param {number} k brightness */
function paint(a, b, t, k) {
	P.r = clamp(mix(a[0], b[0], t) * k);
	P.g = clamp(mix(a[1], b[1], t) * k);
	P.b = clamp(mix(a[2], b[2], t) * k);
}

/** distance to the border of a box of half size (hx, hy) with round corners, inside > 0
 * @param {number} x @param {number} y @param {number} hx @param {number} hy @param {number} r */
function inBox(x, y, hx, hy, r) {
	const qx = Math.abs(x) - hx + r, qy = Math.abs(y) - hy + r;
	return r - Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - Math.min(Math.max(qx, qy), 0);
}

/**
 * name, what a person reads, metres of one repeat, depth in metres, the function.
 * `grit` = how grainy the material is close up (0 = none).
 * @type {Record<string, {label: string, metres: number, depth: number, grit?: number, at: (u: number, v: number, s: number) => void}>}
 */
export const PATTERNS = {
	cobbles: {
		label: 'Cobblestones',
		metres: 1.6,
		depth: 0.05,
		grit: 1,
		at(u, v, s) {
			const wx = (fbm(u, v, 6, 6, 2, s + 90) - 0.5) * 0.5, wy = (fbm(u, v, 6, 6, 2, s + 91) - 0.5) * 0.5;
			cells(u * 10 + wx, v * 10 + wy, 10, 10, 0.72, s);
			const { id, x, y, edge } = V;
			const grain = fbm(u, v, 48, 48, 4, s + 3), lumps = fbm(u, v, 22, 22, 3, s + 8);
			const e = edge - 0.055 - 0.05 * (lumps - 0.5);
			const dome = e > 0 ? Math.sqrt(1 - (1 - clamp(e / 0.34)) ** 2) : 0;
			const tilt = (x * (hash(0, 1, id * 1e6) - 0.5) + y * (hash(1, 0, id * 1e6) - 0.5)) * 0.35;
			const sand = 0.1 * fbm(u, v, 40, 40, 3, s + 4);
			const stone = 0.3 + dome * (0.5 + 0.16 * id) + tilt * dome + 0.12 * (lumps - 0.5) + 0.05 * (grain - 0.5);
			const on = smooth(0, 0.035, e);
			P.h = clamp(mix(sand, stone, on));
			const k = (0.78 + 0.4 * hash(3, 3, id * 1e6)) * (0.82 + 0.36 * grain) * (0.85 + 0.3 * lumps);
			if (on > 0.5) paint([0.57, 0.55, 0.53], hash(7, 1, id * 1e6) > 0.7 ? [0.64, 0.54, 0.45] : [0.47, 0.5, 0.55], hash(2, 5, id * 1e6), k * (0.75 + 0.3 * dome));
			else paint([0.23, 0.2, 0.15], [0.2, 0.24, 0.11], smooth(0.45, 0.65, fbm(u, v, 7, 7, 3, s + 6)), 0.6 + 0.8 * grain);
			P.rough = on > 0.5 ? mix(0.92, 0.4 + 0.3 * lumps, dome * dome) + 0.16 * (grain - 0.5) : 0.97; // feet polish the crown
		}
	},
	bricks: {
		label: 'Brick wall',
		metres: 1.0,
		depth: 0.018,
		grit: 0.9,
		at(u, v, s) {
			const rows = 14, cols = 4;
			const wob = (fbm(u, v, 10, 14, 3, s + 9) - 0.5) * 0.09;
			const y = v * rows + wob, row = Math.floor(y);
			const x = u * cols + (mod(row, 2) ? 0.5 : 0) + wob * 0.3, col = Math.floor(x);
			const id = hash(mod(col, cols), mod(row, rows), s);
			const id2 = hash(mod(col, cols), mod(row, rows), s + 1);
			const grain = fbm(u, v, 90, 90, 3, s + 2), chips = fbm(u, v, 26, 26, 3, s + 3);
			// in units of a brick's height: a brick is 3.5 high-units wide
			const d = inBox((x - col - 0.5) * 3.5, y - row - 0.5, 1.75 - 0.075, 0.5 - 0.075, 0.07) - 0.09 * smooth(0.6, 0.85, chips);
			const face = smooth(0, 0.07, d);
			const pit = smooth(0.7, 0.86, fbm(u, v, 60, 60, 2, s + 12));
			P.h = clamp(mix(0.12 + 0.1 * grain, 0.72 + 0.22 * id + 0.1 * (chips - 0.5) + 0.06 * (grain - 0.5) - 0.22 * pit, face));
			if (face > 0.5) paint([0.56, 0.24, 0.16], id2 > 0.82 ? [0.3, 0.17, 0.15] : [0.66, 0.36, 0.24], id2, (0.78 + 0.3 * id) * (0.78 + 0.44 * grain) * (1 - 0.3 * pit));
			else paint([0.62, 0.59, 0.54], [0.5, 0.47, 0.42], grain, 0.85 + 0.2 * chips);
			P.rough = face > 0.5 ? 0.66 + 0.24 * chips + 0.14 * (grain - 0.5) - 0.12 * (id2 > 0.82 ? 1 : 0) : 0.96; // a hard-fired brick shines
		}
	},
	blocks: {
		label: 'Stone blocks',
		metres: 2.4,
		depth: 0.05,
		grit: 1,
		at(u, v, s) {
			const rows = 6;
			const wob = (fbm(u, v, 8, 8, 3, s + 9) - 0.5) * 0.07;
			const y = v * rows + wob, row = Math.floor(y), r = mod(row, rows);
			// three or four blocks a course, their joints moved about
			const n = 3 + (hash(r, 0, s) > 0.5 ? 1 : 0), shift = hash(r, 1, s);
			const x = mod(u + shift + wob * 0.05, 1) * n;
			let col = Math.floor(x);
			const joint = (/** @type {number} */ k) => k + (hash(r, mod(k, n) + 2, s) - 0.5) * 0.5;
			if (x < joint(col)) col--;
			else if (x >= joint(col + 1)) col++;
			const a = joint(col), b = joint(col + 1);
			const id = hash(r, mod(col, n), s + 20), wide = rows / n;
			const grain = fbm(u, v, 64, 64, 4, s + 2), lumps = fbm(u, v, 14, 14, 4, s + 3), chisel = Math.abs(fbm(u, v, 9, 30, 3, s + 4) - 0.5) * 2;
			const d = inBox((x - (a + b) / 2) * wide, y - row - 0.5, ((b - a) / 2) * wide - 0.045, 0.455, 0.09) - 0.06 * smooth(0.55, 0.8, lumps);
			const face = smooth(0, 0.13, d);
			P.h = clamp(mix(0.05 + 0.08 * grain, 0.62 + 0.26 * id + 0.3 * (lumps - 0.5) + 0.1 * (chisel - 0.3) + 0.06 * (grain - 0.5), face * (0.7 + 0.3 * smooth(0, 0.35, d))));
			if (face > 0.4) paint([0.66, 0.61, 0.53], [0.56, 0.55, 0.52], id, (0.8 + 0.3 * hash(r, mod(col, n), s + 31)) * (0.74 + 0.5 * grain) * (0.86 + 0.28 * lumps));
			else paint([0.24, 0.22, 0.18], [0.21, 0.24, 0.14], lumps, 0.8 + 0.4 * grain);
			P.rough = face > 0.4 ? 0.98 - 0.34 * smooth(0.35, 0.7, lumps) + 0.14 * (grain - 0.5) : 0.97;
		}
	},
	stone: {
		label: 'Rough stone',
		metres: 1.5,
		depth: 0.03,
		grit: 1,
		at(u, v, s) {
			// one hewn face, no joints: broad hollows, a few tool marks and chipped spots
			const lumps = fbm(u, v, 5, 5, 5, s + 3), grain = fbm(u, v, 40, 40, 4, s + 2), stain = fbm(u, v, 4, 4, 4, s + 5);
			cells(u * 9 + lumps * 1.5, v * 9 + lumps * 1.5, 9, 9, 0.95, s);
			const facet = V.id, ridge = smooth(0, 0.16, V.edge), chip = smooth(0.62, 0.78, fbm(u, v, 12, 12, 3, s + 7));
			P.h = clamp(0.12 + 1.05 * (lumps - 0.2) + 0.14 * facet * ridge - 0.2 * chip + 0.08 * (grain - 0.5));
			paint([0.67, 0.62, 0.54], [0.5, 0.49, 0.46], stain, (0.8 + 0.34 * lumps) * (0.84 + 0.32 * grain) * (1 - 0.16 * chip));
			P.rough = 0.94 - 0.3 * smooth(0.4, 0.75, P.h) + 0.12 * (grain - 0.5);
		}
	},
	planks: {
		label: 'Wooden planks',
		metres: 1.2,
		depth: 0.014,
		grit: 0.3,
		at(u, v, s) {
			const n = 7, x = u * n, col = Math.floor(x), c = mod(col, n), f = x - col - 0.5;
			const end = hash(c, 1, s), y = mod(v + end, 1), id = hash(c, 2, s);
			// the grain runs along the board and bends round a knot
			const kx = (hash(c, 3, s) - 0.5) * 0.5, ky = 0.2 + 0.6 * hash(c, 4, s);
			const kd = Math.hypot((f - kx) * 1.0, (y - ky) * 9), knot = Math.exp(-kd * kd * 9);
			const bend = (fbm(u, v, n, 3, 3, s + 40) - 0.5) * 1.6 + knot * 0.9 * Math.sign(f - kx || 1);
			const rings = noise((f + bend * 0.12) * 16 + c * 31, v * 2, 4096, 2, s + 6);
			const fibre = fbm(u, v, 160, 8, 3, s + 7);
			const line = smooth(0.55, 0.95, rings) * 0.7 + 0.3 * fibre;
			const d = Math.min(0.5 - Math.abs(f) - 0.02, Math.min(y, 1 - y) * n * 1.15 - 0.015);
			const board = smooth(0, 0.05, d);
			const nail = Math.min(Math.hypot(Math.abs(f) - 0.3, (y - 0.035) * n), Math.hypot(Math.abs(f) - 0.3, (y - 0.965) * n));
			const head = 1 - smooth(0.028, 0.036, nail);
			P.h = clamp(board * (0.8 + 0.14 * (id - 0.5) - 0.5 * f * f - 0.2 * line + 0.08 * (fibre - 0.5) - 0.05 * knot + 0.06 * head));
			paint([0.5, 0.35, 0.21], [0.31, 0.19, 0.1], clamp(line * 0.8 + knot * 0.8), (0.72 + 0.5 * id) * (0.85 + 0.25 * fibre) * (0.35 + 0.65 * board));
			P.rough = 0.7 + 0.2 * line;
			if (head > 0.5) {
				paint([0.2, 0.18, 0.17], [0.32, 0.2, 0.13], fibre, 1);
				P.rough = 0.5;
				P.metal = 1;
			}
		}
	},
	rooftiles: {
		label: 'Roof tiles',
		metres: 1.2,
		depth: 0.045,
		grit: 0.8,
		at(u, v, s) {
			const cols = 6, rows = 6;
			let top = 0, best = -1, id = 0, tone = 0, side = 0;
			// each row lies over the one below it: the highest tile over this point is the one seen
			for (let k = 0; k <= 1; k++) {
				const y = v * rows + k * 0.42, row = Math.floor(y), fy = y - row; // 0 = the tile's lower lip
				const x = u * cols + (mod(row, 2) ? 0.5 : 0), col = Math.floor(x), fx = x - col - 0.5;
				const i = hash(mod(col, cols), mod(row, rows), s);
				const lip = 0.33 - Math.sqrt(Math.max(0, 0.25 - fx * fx)) * 0.66 + (i - 0.5) * 0.05; // a round lower edge
				const inside = fy - lip * (k ? 1 : 1);
				const h = inside > 0 && Math.abs(fx) < 0.485 ? 0.92 - 0.6 * fy - 0.5 * fx * fx + (i - 0.5) * 0.08 - 0.16 * (1 - smooth(0, 0.06, inside)) - k * 0.42 * 0.6 + k * 0.1 : 0.04;
				if (h > top || best < 0) {
					top = Math.max(top, h);
					best = k;
					id = i;
					tone = hash(mod(col, cols), mod(row, rows), s + 1);
					side = fx;
				}
			}
			const grain = fbm(u, v, 70, 70, 4, s + 2), moss = smooth(0.58, 0.75, fbm(u, v, 9, 9, 4, s + 3));
			P.h = clamp(top + 0.05 * (grain - 0.5) + moss * 0.04);
			paint([0.62, 0.28, 0.17], tone > 0.8 ? [0.38, 0.2, 0.16] : [0.7, 0.39, 0.24], tone, (0.75 + 0.35 * id) * (0.78 + 0.44 * grain) * (1 - 0.25 * Math.abs(side)));
			if (moss > 0) {
				P.r = mix(P.r, 0.25, moss * 0.8);
				P.g = mix(P.g, 0.29, moss * 0.8);
				P.b = mix(P.b, 0.13, moss * 0.8);
			}
			P.rough = 0.8 + 0.18 * grain;
		}
	},
	cracked: {
		label: 'Cracked earth',
		metres: 1.8,
		depth: 0.05,
		grit: 0.8,
		at(u, v, s) {
			const wx = (fbm(u, v, 9, 9, 3, s + 9) - 0.5) * 0.9, wy = (fbm(u, v, 9, 9, 3, s + 10) - 0.5) * 0.9;
			cells(u * 6 + wx, v * 6 + wy, 6, 6, 0.95, s);
			const big = V.edge, id = V.id;
			cells(u * 17 + wx * 1.4, v * 17 + wy * 1.4, 17, 17, 0.95, s + 60);
			const fine = V.edge;
			const grain = fbm(u, v, 60, 60, 4, s + 2), dust = fbm(u, v, 12, 12, 3, s + 3);
			const width = 0.03 + 0.05 * dust;
			const e = big - width;
			const plate = smooth(0, 0.05, e);
			const hair = 1 - smooth(0.02, 0.055, fine) * 1;
			const curl = Math.exp(-Math.max(e, 0) * 9) * 0.2; // drying lifts the edges
			P.h = clamp(mix(0.02 + 0.08 * grain, 0.66 + 0.12 * id + curl + 0.14 * (dust - 0.5) + 0.06 * (grain - 0.5) - 0.2 * hair, plate));
			paint([0.6, 0.47, 0.33], [0.52, 0.39, 0.27], id, (0.55 + 0.45 * plate) * (0.82 + 0.34 * grain) * (0.9 + 0.2 * dust) * (1 - 0.22 * hair));
			P.rough = 0.95;
		}
	},
	panels: {
		label: 'Metal panels',
		metres: 2.0,
		depth: 0.03,
		at(u, v, s) {
			// a square cut in two, again and again, stops at a random size: a panel
			let x0 = 0, y0 = 0, w = 1, hh = 1, key = s;
			for (let i = 0; i < 6; i++) {
				const stop = hash(i, key, 77);
				if (i > 2 && stop < 0.38) break;
				const at = 0.5 + Math.round((hash(i, key, 78) - 0.5) * 2) * 0.125;
				if (w >= hh) {
					if (u - x0 < w * at) (w *= at), (key = key * 2 + 1);
					else (x0 += w * at), (w *= 1 - at), (key = key * 2 + 2);
				} else if (v - y0 < hh * at) (hh *= at), (key = key * 2 + 1);
				else (y0 += hh * at), (hh *= 1 - at), (key = key * 2 + 2);
				key = key % 100003;
			}
			const id = hash(key, 3, s), kind = hash(key, 4, s);
			const x = u - x0 - w / 2, y = v - y0 - hh / 2;
			const d = inBox(x, y, w / 2 - 0.004, hh / 2 - 0.004, 0.012);
			const grain = fbm(u, v, 120, 12, 3, s + 2), wear = fbm(u, v, 14, 14, 4, s + 3);
			let h = 0.6 + 0.3 * id;
			let tint = 1;
			if (kind > 0.72 && Math.min(w, hh) > 0.09) {
				// an air vent: slats
				const inner = smooth(0.018, 0.022, d), slat = Math.abs(mod((w > hh ? x : y) * 42, 1) - 0.5) * 2;
				h -= inner * (0.15 + 0.42 * smooth(0.25, 0.75, slat));
				tint = 1 - 0.35 * inner;
			} else if (kind > 0.45) {
				h -= 0.14 * smooth(0.022, 0.03, d); // a sunk field
				tint = kind > 0.58 ? 1 : 0.8;
			}
			const bx = w / 2 - 0.014 - Math.abs(x), by = hh / 2 - 0.014 - Math.abs(y), bolt = 1 - smooth(0.0042, 0.006, Math.hypot(bx, by));
			h += bolt * 0.07;
			const on = smooth(0, 0.006, d);
			P.h = clamp(on * h + 0.012 * (wear - 0.5));
			const edge = (1 - smooth(0.002, 0.009, d)) * on * smooth(0.4, 0.6, wear);
			paint([0.42, 0.45, 0.48], id > 0.86 ? [0.62, 0.36, 0.12] : [0.34, 0.37, 0.41], id > 0.86 ? 1 : id, (0.3 + 0.7 * on) * tint * (0.88 + 0.2 * grain) * (0.86 + 0.28 * wear) + 0.35 * edge);
			P.metal = id > 0.86 && !edge ? 0.2 : 1;
			P.rough = clamp(0.34 + 0.2 * grain + 0.22 * smooth(0.5, 0.7, wear) + 0.3 * (1 - on));
		}
	},
	hextiles: {
		label: 'Hexagon tiles',
		metres: 1.2,
		depth: 0.012,
		at(u, v, s) {
			// 8 columns by 14 half rows is within 1 % of regular hexagons and repeats
			const nx = 8, ny = 14, x = u * nx, y = (v * ny) / 2;
			const q = 0.8660254 * (ny / 2 / nx) * 1.0;
			let bx = 9, by = 9, id = 0, best = 99;
			for (let k = 0; k <= 1; k++) {
				const cx = Math.floor(x + (k ? 0 : 0.5)) + (k ? 0.5 : 0), cy = Math.floor(y + (k ? 0 : 0.5)) + (k ? 0.5 : 0);
				const dx = x - cx, dy = (y - cy) * 1.7320508 * (q / q);
				const dd = dx * dx + dy * dy;
				if (dd < best) {
					best = dd;
					bx = dx;
					by = dy;
					id = hash(mod(Math.round(cx * 2), nx * 2), mod(Math.round(cy * 2), ny), s);
				}
			}
			const ax = Math.abs(bx), ay = Math.abs(by), d = 0.5 - Math.max(ax, ax * 0.5 + ay * 0.8660254);
			const grain = fbm(u, v, 90, 90, 3, s + 2), glaze = fbm(u, v, 12, 12, 3, s + 3);
			const on = smooth(0.03, 0.05, d);
			P.h = clamp(on * (0.62 + 0.28 * smooth(0.03, 0.13, d) + 0.08 * (id - 0.5) + 0.05 * (glaze - 0.5)) + (1 - on) * (0.12 + 0.12 * grain));
			if (on > 0.5) paint([0.09, 0.27, 0.33], id > 0.75 ? [0.72, 0.68, 0.58] : [0.12, 0.42, 0.44], id, 0.86 + 0.3 * glaze);
			else paint([0.62, 0.6, 0.56], [0.48, 0.46, 0.43], grain, 1);
			P.rough = on > 0.5 ? 0.16 + 0.12 * glaze : 0.92;
		}
	},
	carved: {
		label: 'Carved stone',
		metres: 1.0,
		depth: 0.05,
		grit: 0.8,
		at(u, v, s) {
			const x = u - 0.5, y = v - 0.5, r = Math.hypot(x, y), a = Math.atan2(y, x);
			const grain = fbm(u, v, 70, 70, 4, s + 2), worn = fbm(u, v, 10, 10, 4, s + 3);
			const petals = (/** @type {number} */ n, /** @type {number} */ from, /** @type {number} */ to, /** @type {number} */ turn) => {
				const t = clamp((r - from) / (to - from)), f = Math.abs(mod((a / Math.PI / 2) * n + turn, 1) - 0.5) * 2;
				const wide = Math.sin(Math.PI * Math.min(1, t ** 0.7)) * 0.92;
				const k = clamp((wide - f) / 0.35);
				return r > from && r < to ? Math.sqrt(k) * (0.6 + 0.4 * t) - 0.12 * smooth(0.12, 0, f) * (k > 0 ? 1 : 0) : 0;
			};
			const ring = (/** @type {number} */ at, /** @type {number} */ w) => Math.sqrt(clamp(1 - ((r - at) / w) ** 2));
			let h = 0.12;
			h = Math.max(h, 0.62 * petals(8, 0.06, 0.29, 0.5), 0.82 * petals(8, 0.05, 0.24, 0));
			h = Math.max(h, 0.9 * Math.sqrt(clamp(1 - (r / 0.065) ** 2)), 0.62 * ring(0.325, 0.022), 0.5 * ring(0.375, 0.012));
			// beads round the ring, leaves in the corners, a frame shared by neighbours
			const bead = Math.abs(mod((a / Math.PI / 2) * 40, 1) - 0.5) / 40;
			h = Math.max(h, 0.55 * Math.sqrt(clamp(1 - (Math.hypot(r - 0.35, bead * 2.2) / 0.011) ** 2)));
			const cx = 0.5 - Math.abs(x), cy = 0.5 - Math.abs(y), c = Math.hypot(cx - 0.035, cy - 0.035), ca = Math.atan2(cy, cx) - Math.PI / 4;
			const leaf = clamp(1 - Math.abs(ca) / (0.62 * Math.sin(Math.PI * clamp((c - 0.02) / 0.2))));
			if (c > 0.02 && c < 0.22) h = Math.max(h, 0.7 * Math.sqrt(leaf) - 0.1 * smooth(0.12, 0, Math.abs(ca)) * (leaf > 0 ? 1 : 0));
			const frame = Math.min(cx, cy);
			h = Math.max(h, 0.98 * smooth(0.034, 0.026, frame));
			const chip = smooth(0.66, 0.82, worn);
			P.h = clamp(h - 0.25 * chip * h + 0.05 * (grain - 0.5) + 0.05 * (worn - 0.5));
			paint([0.68, 0.61, 0.5], [0.52, 0.47, 0.4], worn, (0.62 + 0.42 * smooth(0.05, 0.5, P.h)) * (0.82 + 0.34 * grain));
			P.rough = 0.95 - 0.33 * smooth(0.3, 0.8, P.h) + 0.12 * (grain - 0.5); // hands polish what stands out
		}
	}
};

/** What a stone shows close up: mineral grains, dark and light flecks, pores. Laid over any pattern.
 * @param {number} u @param {number} v @param {number} s @param {number} k
 * @param {{color: Uint8ClampedArray, height: Uint8ClampedArray, surface: Uint8ClampedArray}} d @param {number} i where */
function grit(u, v, s, k, d, i) {
	// bent a little, or the pores line up with the picture's own rows
	const bu = (noise(u * 70, v * 70, 70, 70, s + 205) - 0.5) * 0.004, bv = (noise(u * 70, v * 70, 70, 70, s + 206) - 0.5) * 0.004;
	u += bu;
	v += bv;
	const fine = noise(u * 330, v * 330, 330, 330, s + 201) - 0.5, mid = noise(u * 150, v * 150, 150, 150, s + 202) - 0.5;
	const fleck = noise(u * 240, v * 240, 240, 240, s + 203);
	const pale = smooth(0.8, 0.93, fleck), dark = 1 - smooth(0.06, 0.2, fleck);
	const pore = smooth(0.78, 0.92, noise(u * 95, v * 95, 95, 95, s + 204));
	const light = 1 + k * (0.34 * fine + 0.2 * mid + 0.3 * pale - 0.32 * dark - 0.3 * pore);
	for (let c = 0; c < 3; c++) d.color[i + c] *= light;
	d.height[i] = d.height[i + 1] = d.height[i + 2] = d.height[i] + 255 * k * (0.028 * fine + 0.024 * mid - 0.05 * pore);
	d.surface[i + 1] += 255 * k * (0.12 * mid - 0.14 * pale + 0.1 * pore);
}

/** How steep the relief is at every pixel: 0 = a face, 1 = the side of a stone. A side shows a few pixels of the picture
 * drawn out over its whole height, so whatever is speckled there turns into streaks.
 * @param {Uint8ClampedArray} height @param {number} size @param {number} k rise over run of one grey level per pixel */
function steepness(height, size, k) {
	const out = new Float32Array(size * size);
	const at = (/** @type {number} */ x, /** @type {number} */ y) => height[(mod(y, size) * size + mod(x, size)) * 4];
	for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i++) out[i] = smooth(0.45, 1.3, (Math.hypot(at(x + 2, y) - at(x - 2, y), at(x, y + 2) - at(x, y - 2)) / 4) * k);
	return out;
}

/** The colour round a pixel, evened out. @param {Uint8ClampedArray} from @param {number} size @param {number} x @param {number} y @param {number} c */
function around(from, size, x, y, c) {
	let sum = 0;
	for (let j = -6; j <= 6; j += 3) for (let i = -6; i <= 6; i += 3) sum += from[(mod(y + j, size) * size + mod(x + i, size)) * 4 + c];
	return sum / 25;
}
export const PATTERN_NAMES = Object.keys(PATTERNS);

/**
 * Draw one. `height` and `rough` / `metal` come back as glTF packs them: rough in green, metal in blue.
 * @param {string} name @param {{size?: number, seed?: number, pause?: () => Promise<void>, tint?: number[] | null}} [o]
 * `pause` is awaited now and then, so a page stays alive; `tint` (sRGB 0..1) recolours it, light and dark kept
 */
export async function drawPattern(name, { size = 1024, seed = 1, pause, tint = null } = {}) {
	const at = Object.hasOwn(PATTERNS, name) ? PATTERNS[name].at : null;
	if (!at) return null;
	const n = size * size * 4;
	const color = new Uint8ClampedArray(n), height = new Uint8ClampedArray(n), surface = new Uint8ClampedArray(n);
	const s = (Math.abs(Math.trunc(seed)) % 1e6) * 131 + 7;
	const k = PATTERNS[name].grit ?? 0;
	let since = Date.now(), metal = false;
	for (let y = 0, i = 0; y < size; y++) {
		for (let x = 0; x < size; x++, i += 4) {
			P.metal = 0;
			at((x + 0.5) / size, 1 - (y + 0.5) / size, s);
			if (tint) {
				const l = (0.3 * P.r + 0.59 * P.g + 0.11 * P.b) / 0.42;
				P.r = tint[0] * l;
				P.g = tint[1] * l;
				P.b = tint[2] * l;
			}
			color[i] = P.r * 255;
			color[i + 1] = P.g * 255;
			color[i + 2] = P.b * 255;
			height[i] = height[i + 1] = height[i + 2] = P.h * 255;
			surface[i] = 255;
			surface[i + 1] = P.rough * 255;
			surface[i + 2] = P.metal * 255;
			color[i + 3] = height[i + 3] = surface[i + 3] = 255;
			if (P.metal) metal = true;
		}
		if (pause && Date.now() - since > 12) {
			await pause();
			since = Date.now();
		}
	}
	if (k) {
		const { metres, depth } = PATTERNS[name];
		const steep = steepness(height, size, (depth / 255) * (size / metres)), plain = color.slice();
		for (let y = 0, i = 0; y < size; y++) {
			for (let x = 0; x < size; x++, i++) {
				const t = steep[i];
				if (t > 0) for (let c = 0; c < 3; c++) color[i * 4 + c] = mix(plain[i * 4 + c], around(plain, size, x, y, c) * (0.45 + 0.6 * (height[i * 4] / 255)), t); // dirt gathers low on a side
				grit((x + 0.5) / size, 1 - (y + 0.5) / size, s, k * (1 - 0.92 * t), { color, height, surface }, i * 4);
			}
			if (pause && Date.now() - since > 12) {
				await pause();
				since = Date.now();
			}
		}
	}
	return { size, color, height, surface, metal, metres: PATTERNS[name].metres, depth: PATTERNS[name].depth };
}
