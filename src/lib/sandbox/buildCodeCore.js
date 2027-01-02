// build_with_code, the HOST half of the arithmetic (pure: no svelte, no three, no DOM; it runs in the worker and in
// node). What a program made arrives as untrusted plain data (a JSON text and byte arrays): `validateBuild` checks
// every number, index, count and size, `assembleBuild` makes the normals, welds, merges by material and measures,
// `buildGlb` writes ONE indexed GLB whose shared textures are stored once. The GLB then takes the app's ordinary
// model import path, which checks it again.

/** a surface's wrap (how many times its texture goes round): 0 = not wrapped, else within these, so the scaling stays finite */
const WRAP_MIN = 1e-3;
const WRAP_MAX = 1e6;
/** the largest texture coordinate a part may give (scaled by at most 1 / the smallest tile: still a finite float) */
const UV_MAX = 1e6;

export const BUILD_LIMITS = Object.freeze({
	code: 60_000, // characters of program
	triangles: 150_000,
	vertices: 300_000, // in one surface, and after welding in all
	items: 20_000,
	materials: 16,
	textures: 12,
	texture: 1024, // pixels a side
	pixels: 4 * 1024 * 1024, // in all textures
	bytes: 96 * 1024 * 1024, // read back from the guest
	meta: 8 * 1024 * 1024, // characters of the JSON beside the bytes
	glb: 24 * 1024 * 1024,
	metres: 10_000,
	wears: 16, // kinds of wear, and at most 4 on one piece
	drapes: 8 // cloths
});
/** how long the program itself may run, and when its worker is terminated whatever it does */
export const BUILD_RUN_MS = 30_000;
export const BUILD_KILL_MS = 60_000;

const num = (/** @type {any} */ v, /** @type {number} */ d, /** @type {number} */ lo, /** @type {number} */ hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const whole = (/** @type {any} */ v, /** @type {number} */ hi) => Number.isInteger(v) && v >= 0 && v < hi;
const colour = (/** @type {any} */ c) => (Array.isArray(c) && c.length === 3 && c.every((v) => typeof v === 'number' && Number.isFinite(v)) ? c.map((v) => Math.min(1, Math.max(0, v))) : null);
const linear = (/** @type {number} */ c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const word = (/** @type {any} */ s) => String(typeof s === 'string' ? s : '').replace(/[^\w .,()+-]/g, '').slice(0, 40);

/**
 * @typedef {{pos: Float32Array, idx: Uint32Array, uv: Float32Array | null, col: Float32Array | null, fur: Float32Array | null, mat: number, crease: number, wrap: number[] | null, name: string, wear: number[], drape: Drape | null}} Item
 * @typedef {{color: number[], rough: number, metal: number, texture: number, tile: number, emissive: number[] | null, glow: number, opacity: number, doubleSide: boolean, bump: number, name: string, relief: {kind: string, scale?: number, depth?: number} | null, normals: number}} Mat
 * @typedef {{w: number, h: number, bump: number, has: any, color: Uint8Array | null, orm: Uint8Array | null, height: Float32Array | null}} Tex
 * @typedef {{pins: 'none' | 'corners' | 'top' | number[][], weight: number, stiffness: number, thickness: number}} Drape
 * @typedef {{rule: 'edges' | 'cavity' | 'contact', color: number[], width: number, angle: number, uneven: number, patch: number, strength: number}} Wear
 * @typedef {{reach: number, strength: number, ground: boolean}} Shade
 * @typedef {{items: Item[], materials: Mat[], textures: Tex[], wears: Wear[], shade: Shade | null}} Build
 */

/** the numbers of a mark, each absent or inside its range: the first wrong one in words @param {any} o @param {Record<string, [number, number]>} ranges */
const badNumber = (o, ranges) => {
	for (const [k, [lo, hi]] of Object.entries(ranges)) if (o[k] !== undefined && !(typeof o[k] === 'number' && o[k] >= lo && o[k] <= hi)) return k + ' is a number from ' + lo + ' to ' + hi;
	return null;
};
const plain = (/** @type {any} */ o) => !!o && typeof o === 'object' && !Array.isArray(o);
export const WEAR_RULES = Object.freeze(['edges', 'cavity', 'contact']);
/** the widths and sizes a mark may give, in metres; 0 = from the part's own size */
const SPAN = /** @type {[number, number]} */ ([0, 10]), SHARE = /** @type {[number, number]} */ ([0, 1]);

/** the wear a program asked for @param {any} list @returns {Wear[] | {error: string}} */
function wearsOf(list) {
	if (list === undefined) return [];
	if (!Array.isArray(list)) return { error: 'wear is not usable' };
	if (list.length > BUILD_LIMITS.wears) return { error: 'wear: at most ' + BUILD_LIMITS.wears + ' kinds (one call on a merged part is one)' };
	/** @type {Wear[]} */
	const out = [];
	for (const w of list) {
		if (!plain(w) || !WEAR_RULES.includes(w.rule)) return { error: 'wear: rule is one of ' + WEAR_RULES.join(', ') };
		const bad = badNumber(w, { width: SPAN, angle: [1, 89], uneven: SHARE, patch: SPAN, strength: SHARE });
		if (bad) return { error: 'wear: ' + bad };
		const c = colour(w.color);
		if (!c) return { error: 'wear: color is not a colour' };
		out.push({ rule: w.rule, color: c, width: w.width ?? 0, angle: w.angle ?? 20, uneven: w.uneven ?? 0.6, patch: w.patch ?? 0, strength: w.strength ?? 1 });
	}
	return out;
}

/** how a piece settles as cloth @param {any} d @returns {Drape | null | {error: string}} */
function drapeOf(d) {
	if (d === undefined || d === null) return null;
	if (!plain(d)) return { error: 'drape is not usable' };
	const bad = badNumber(d, { weight: SHARE, stiffness: SHARE, thickness: SHARE });
	if (bad) return { error: 'drape: ' + bad };
	const pins = d.pins ?? 'none';
	if (pins !== 'none' && pins !== 'corners' && pins !== 'top' && !(Array.isArray(pins) && pins.length > 0 && pins.length <= 64 && pins.every((p) => Array.isArray(p) && p.length === 3 && p.every((v) => typeof v === 'number' && Number.isFinite(v))))) return { error: 'drape: pins is "none", "corners", "top" or up to 64 places [x, y, z]' };
	return { pins: typeof pins === 'string' ? pins : pins.map((/** @type {number[]} */ p) => p.slice()), weight: d.weight ?? 0.5, stiffness: d.stiffness ?? 0.3, thickness: d.thickness ?? 0 };
}

/**
 * The guest's output -> typed, checked data, or an error in words. Nothing of `meta` is passed on as it came.
 * @param {any} meta the parsed JSON @param {Uint8Array[]} buffers @returns {Build | {error: string}}
 */
export function validateBuild(meta, buffers) {
	const L = BUILD_LIMITS;
	if (!meta || typeof meta !== 'object' || !Array.isArray(meta.items) || !Array.isArray(meta.materials) || !Array.isArray(meta.textures)) return { error: 'the program returned no usable result' };
	if (!meta.items.length) return { error: 'nothing was added: call add(part) for every part you want in the result' };
	if (meta.items.length > L.items) return { error: 'over ' + L.items + ' pieces' };
	if (meta.materials.length > L.materials) return { error: meta.materials.length + ' materials: at most ' + L.materials + ' (each is one mesh; use vertex colours or a texture for more colours)' };
	if (meta.textures.length > L.textures) return { error: 'over ' + L.textures + ' textures' };
	const wears = wearsOf(meta.wears);
	if ('error' in wears) return wears;
	/** @type {Shade | null} */
	let shade = null;
	if (meta.shade !== undefined && meta.shade !== null) {
		const bad = plain(meta.shade) ? badNumber(meta.shade, { reach: SPAN, strength: SHARE }) : 'not usable';
		if (bad) return { error: 'shade: ' + bad };
		shade = { reach: meta.shade.reach ?? 0, strength: meta.shade.strength ?? 0.8, ground: meta.shade.ground !== false };
	}
	let drapes = 0;
	/** @type {Set<number>} */
	const taken = new Set();
	/** a buffer as T, null when absent, undefined when wrong @param {any} at @param {any} T @param {number} [length] */
	const read = (at, T, length) => {
		if (at === -1) return null;
		// each buffer is read once: thousands of pieces naming one would be thousands of copies of it
		const b = whole(at, buffers.length) && !taken.has(at) ? buffers[at] : null;
		taken.add(at);
		if (!b || b.byteLength % T.BYTES_PER_ELEMENT) return undefined;
		const a = new T(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
		return length === undefined || a.length === length ? a : undefined;
	};
	/** @type {Tex[]} */
	const textures = [];
	let pixels = 0;
	for (const [i, t] of meta.textures.entries()) {
		const where = 'texture ' + i + ': ';
		if (!t || !whole(t.w, L.texture + 1) || !whole(t.h, L.texture + 1) || t.w < 4 || t.h < 4) return { error: where + '4 to ' + L.texture + ' pixels a side' };
		const n = t.w * t.h;
		if ((pixels += n) > L.pixels) return { error: 'textures: over ' + L.pixels + ' pixels in all' };
		const color = read(t.color, Uint8Array, n * 4), orm = read(t.orm, Uint8Array, n * 2), height = read(t.height, Float32Array, n);
		if (color === undefined || orm === undefined || height === undefined) return { error: where + 'its pixels do not fit its size' };
		if (height) for (let k = 0; k < n; k++) if (!Number.isFinite(height[k])) return { error: where + 'height is not a number at pixel ' + (k % t.w) + ', ' + Math.floor(k / t.w) };
		textures.push({ w: t.w, h: t.h, bump: num(t.bump, 0.02, -1, 1), has: { rough: t.has?.rough === true, metal: t.has?.metal === true, alpha: t.has?.alpha === true }, color, orm, height });
	}
	/** @type {Mat[]} */
	const materials = [];
	for (const [i, m] of meta.materials.entries()) {
		if (!m || typeof m !== 'object') return { error: 'material ' + i + ' is not usable' };
		for (const k of ['rough', 'metal', 'opacity', 'tile', 'glow', 'bump']) if (m[k] !== undefined && !(typeof m[k] === 'number' && Number.isFinite(m[k]))) return { error: 'material ' + i + ': ' + k + ' is not a number' };
		for (const k of ['color', 'emissive']) if (m[k] !== undefined && !colour(m[k])) return { error: 'material ' + i + ': ' + k + ' is not a colour' };
		if (m.texture !== -1 && !whole(m.texture, textures.length)) return { error: 'material ' + i + ': no such texture' };
		if (m.relief !== undefined && (!plain(m.relief) || typeof m.relief.kind !== 'string' || badNumber(m.relief, { scale: SPAN, depth: SHARE }))) return { error: 'material ' + i + ': relief is {kind, scale, depth}, the last two in metres' };
		const t = m.texture === -1 ? null : textures[m.texture];
		materials.push({
			relief: m.relief ? { kind: word(m.relief.kind), scale: m.relief.scale, depth: m.relief.depth } : null,
			normals: -1,
			color: colour(m.color) ?? [1, 1, 1],
			// a texture that carries roughness / metal is the value; the number then scales it
			rough: num(m.rough, t?.has.rough ? 1 : 0.7, 0, 1),
			metal: num(m.metal, t?.has.metal ? 1 : 0, 0, 1),
			texture: m.texture,
			tile: num(m.tile, 1, 0.0001, 1000),
			emissive: colour(m.emissive),
			glow: num(m.glow, 1, 0, 100),
			opacity: num(m.opacity, 1, 0, 1),
			doubleSide: m.doubleSide === true,
			bump: num(m.bump, 1, -10, 10),
			name: word(m.name)
		});
	}
	/** @type {Item[]} */
	const items = [];
	let triangles = 0;
	for (const [i, it] of meta.items.entries()) {
		const name = word(it?.name);
		const where = 'piece ' + i + (name ? ' ("' + name + '")' : '') + ': ';
		const pos = read(it?.pos, Float32Array), idx = read(it?.idx, Uint32Array);
		if (!pos || !idx || pos.length % 3 || idx.length % 3) return { error: where + 'its points or triangles are not usable' };
		const n = pos.length / 3;
		if (n > L.vertices) return { error: where + n + ' points, at most ' + L.vertices };
		triangles += idx.length / 3;
		if (triangles > L.triangles) return { error: 'over ' + L.triangles + ' triangles: use fewer segments or copies' };
		const uv = read(it.uv, Float32Array, n * 2), col = read(it.col, Float32Array, n * 3);
		if (uv === undefined || col === undefined) return { error: where + 'its uvs or colours do not fit its points' };
		for (let k = 0; k < pos.length; k++) {
			if (!Number.isFinite(pos[k])) return { error: where + 'point ' + Math.floor(k / 3) + ' has a ' + 'xyz'[k % 3] + ' that is not a number (NaN or infinite)' };
			if (Math.abs(pos[k]) > L.metres) return { error: where + 'a point is over ' + L.metres + ' m away' };
		}
		for (let k = 0; k < idx.length; k++) if (idx[k] >= n) return { error: where + 'a triangle uses point ' + idx[k] + ' of ' + n };
		if (uv) for (let k = 0; k < uv.length; k++) if (!(Math.abs(uv[k]) <= UV_MAX)) return { error: where + 'a uv is not a number, or over ' + UV_MAX };
		if (col) for (let k = 0; k < col.length; k++) if (!Number.isFinite(col[k])) return { error: where + 'a colour is not a number' };
		// hair: a way and a length a point, the way made one long and the length 0..1 (an absent key is none)
		const fur = it.fur === undefined ? null : read(it.fur, Float32Array, n * 4);
		if (fur === undefined) return { error: where + 'its fur does not fit its points' };
		if (fur) for (let k = 0; k < fur.length; k += 4) {
			const l = Math.hypot(fur[k], fur[k + 1], fur[k + 2]);
			if (!Number.isFinite(l) || !Number.isFinite(fur[k + 3])) return { error: where + 'its fur is not a number' };
			for (let j = 0; j < 3; j++) fur[k + j] = l > 1e-6 ? fur[k + j] / l : 0;
			fur[k + 3] = Math.min(1, Math.max(0, fur[k + 3]));
		}
		if (!whole(it.mat, materials.length)) return { error: where + 'no such material' };
		// per way round: too small to scale by = not wrapped that way (the tile scale stays), too large = the most
		const wrap = Array.isArray(it.wrap) && it.wrap.length === 2 && it.wrap.every((/** @type {any} */ v) => typeof v === 'number') ? it.wrap.map((/** @type {number} */ v) => (v >= WRAP_MIN ? Math.min(v, WRAP_MAX) : 0)) : null;
		const wear = it.wear ?? [];
		if (!Array.isArray(wear) || wear.length > 4 || !wear.every((w) => whole(w, wears.length))) return { error: where + 'its wear is not usable (at most 4 on one part)' };
		const drape = drapeOf(it.drape);
		if (drape && 'error' in drape) return { error: where + drape.error };
		if (drape && ++drapes > L.drapes) return { error: 'drape: at most ' + L.drapes + ' cloths' };
		items.push({ pos, idx, uv, col, fur, mat: it.mat, crease: num(it.crease, 35, 0, 180), wrap, name, wear: [...new Set(wear)], drape });
	}
	return { items, materials, textures, wears, shade };
}

/** one id per place (within `eps`) @param {Float32Array} pos @param {number} eps */
function placeIds(pos, eps) {
	const n = pos.length / 3;
	/** @type {Map<string, number>} */
	const seen = new Map();
	const ids = new Uint32Array(n);
	const q = (/** @type {number} */ v) => Math.round(v / eps);
	for (let i = 0; i < n; i++) {
		const key = q(pos[i * 3]) + ',' + q(pos[i * 3 + 1]) + ',' + q(pos[i * 3 + 2]);
		let id = seen.get(key);
		if (id === undefined) seen.set(key, (id = seen.size));
		ids[i] = id;
	}
	return { ids, count: seen.size };
}

/** most faces looked at around one place: past it a normal is made of the first ones (a fan of thousands is n squared) */
const FAN = 256;

/**
 * Corner normals with hard edges past `crease` degrees, area-weighted (large flat faces stay flat beside a bevel),
 * and the vertices split where they differ. Triangles without area are dropped.
 * @param {Item} it @param {number} eps
 */
export function creasedItem(it, eps) {
	const { pos, idx, uv, col, fur } = it;
	const { ids, count } = placeIds(pos, eps);
	const face = new Float32Array(idx.length); // the area-weighted normal of each triangle
	const unit = new Float32Array(idx.length);
	/** @type {number[]} */
	const kept = [];
	for (let i = 0; i < idx.length; i += 3) {
		const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
		if (ids[idx[i]] === ids[idx[i + 1]] || ids[idx[i + 1]] === ids[idx[i + 2]] || ids[idx[i]] === ids[idx[i + 2]]) continue;
		const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
		const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
		const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z);
		if (!(l > 1e-14)) continue;
		face[i] = x; face[i + 1] = y; face[i + 2] = z;
		unit[i] = x / l; unit[i + 1] = y / l; unit[i + 2] = z / l;
		kept.push(i);
	}
	// the triangles around each place
	const start = new Uint32Array(count + 1);
	for (const i of kept) for (let k = 0; k < 3; k++) start[ids[idx[i + k]] + 1]++;
	for (let i = 0; i < count; i++) start[i + 1] += start[i];
	const fill = start.slice(), around = new Uint32Array(kept.length * 3);
	for (const i of kept) for (let k = 0; k < 3; k++) around[fill[ids[idx[i + k]]]++] = i;
	const limit = Math.cos((it.crease * Math.PI) / 180) - 1e-6;
	/** @type {number[]} */ const P = [], N = [], U = [], C = [], F = [];
	const index = new Uint32Array(kept.length * 3);
	/** @type {Map<string, number>} */
	const made = new Map();
	let at = 0;
	for (const i of kept) for (let k = 0; k < 3; k++) {
		const v = idx[i + k], place = ids[v];
		let x = 0, y = 0, z = 0;
		for (let j = start[place], end = Math.min(start[place + 1], j + FAN); j < end; j++) {
			const f = around[j];
			if (unit[i] * unit[f] + unit[i + 1] * unit[f + 1] + unit[i + 2] * unit[f + 2] >= limit) { x += face[f]; y += face[f + 1]; z += face[f + 2]; }
		}
		let l = Math.hypot(x, y, z);
		if (!(l > 1e-14)) { x = unit[i]; y = unit[i + 1]; z = unit[i + 2]; l = 1; }
		x /= l; y /= l; z /= l;
		const key = place + '|' + Math.round(x * 500) + ',' + Math.round(y * 500) + ',' + Math.round(z * 500) + '|' + (uv ? Math.round(uv[v * 2] * 1e5) + ',' + Math.round(uv[v * 2 + 1] * 1e5) : '') + (col ? '|' + Math.round(col[v * 3] * 255) + ',' + Math.round(col[v * 3 + 1] * 255) + ',' + Math.round(col[v * 3 + 2] * 255) : '') + (fur ? '|' + [0, 1, 2, 3].map((j) => Math.round(fur[v * 4 + j] * 500)).join() : '');
		let to = made.get(key);
		if (to === undefined) {
			made.set(key, (to = made.size));
			P.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
			N.push(x, y, z);
			if (uv) U.push(uv[v * 2], uv[v * 2 + 1]);
			if (fur) F.push(fur[v * 4], fur[v * 4 + 1], fur[v * 4 + 2], fur[v * 4 + 3]);
			if (col) C.push(col[v * 3], col[v * 3 + 1], col[v * 3 + 2]);
		}
		index[at++] = to;
	}
	return { pos: P, nor: N, uv: uv ? U : null, col: col ? C : null, fur: fur ? F : null, idx: index };
}

/** floating pieces named in the answer */
const LOOSE_SHOWN = 12;
/** connected pieces, and which of them touch nothing (and do not stand on the ground, y = 0 or the lowest point): every surface is sampled into a grid about 1 % of the size
 * wide; pieces that share a cell or a neighbouring one touch. @param {Build} build @param {number[]} lo @param {number} size @param {number} eps */
export function looseParts(build, lo, size, eps) {
	const cell = Math.max(size / 100, 1e-6);
	/** @type {{name: string, item: number, lo: number[], hi: number[], tris: number}[]} */
	const pieces = [];
	/** @type {number[]} */
	const up = [];
	const root = (/** @type {number} */ i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
	/** @type {Map<number, number[]>} */
	const grid = new Map();
	const W = 128;
	const keyOf = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => (z * W + y) * W + x;
	let work = 0;
	for (const [n, it] of build.items.entries()) {
		const { ids, count } = placeIds(it.pos, eps);
		const link = new Uint32Array(count).map((_, i) => i);
		const top = (/** @type {number} */ i) => { while (link[i] !== i) i = link[i] = link[link[i]]; return i; };
		for (let i = 0; i < it.idx.length; i += 3) { const a = top(ids[it.idx[i]]); link[top(ids[it.idx[i + 1]])] = a; link[top(ids[it.idx[i + 2]])] = a; }
		/** @type {Map<number, number>} */
		const pieceOf = new Map();
		for (let i = 0; i < it.idx.length; i += 3) {
			const r = top(ids[it.idx[i]]);
			let p = pieceOf.get(r);
			if (p === undefined) { p = pieces.length; pieceOf.set(r, p); up.push(p); pieces.push({ name: it.name, item: n, lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity], tris: 0 }); }
			const piece = pieces[p];
			piece.tris++;
			const [a, b, c] = [0, 1, 2].map((k) => { const v = it.idx[i + k] * 3; return [it.pos[v], it.pos[v + 1], it.pos[v + 2]]; });
			for (const q of [a, b, c]) for (let k = 0; k < 3; k++) { if (q[k] < piece.lo[k]) piece.lo[k] = q[k]; if (q[k] > piece.hi[k]) piece.hi[k] = q[k]; }
			const long = Math.max(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), Math.hypot(b[0] - c[0], b[1] - c[1], b[2] - c[2]), Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2]));
			const steps = Math.min(200, Math.max(1, Math.ceil(long / cell)));
			if ((work += (steps * steps) / 2) > 6e6) return null; // too much surface to measure
			for (let s = 0; s <= steps; s++) for (let t = 0; t <= steps - s; t++) {
				const u = s / steps, v = t / steps, w = 1 - u - v;
				const key = keyOf(...(/** @type {[number, number, number]} */ ([0, 1, 2].map((k) => Math.floor((a[k] * w + b[k] * u + c[k] * v - lo[k]) / cell) + 1))));
				const there = grid.get(key);
				if (!there) grid.set(key, [p]);
				else if (!there.includes(p)) { if (there.length < 8) there.push(p); up[root(p)] = root(there[0]); }
			}
		}
	}
	for (const [key, there] of grid) for (const d of NEIGHBOURS) { const other = grid.get(key + d); if (other) for (const p of there) for (const q of other) up[root(p)] = root(q); }
	/** @type {Map<number, number[]>} */
	const groups = new Map();
	pieces.forEach((_, i) => { const r = root(i); (groups.get(r) ?? groups.set(r, []).get(r) ?? []).push(i); });
	const volume = (/** @type {number[]} */ g) => g.reduce((s, i) => s + pieces[i].tris, 0);
	const sorted = [...groups.values()].sort((a, b) => volume(b) - volume(a));
	const r3 = (/** @type {number} */ v) => Math.round(v * 1000) / 1000;
	// a part that stands on the ground by itself (a second leg, a shoe beside its pair) does not float
	const ground = Math.max(0, lo[1]) + cell;
	const apart = sorted.slice(1).filter((g) => !g.some((i) => pieces[i].lo[1] <= ground));
	return {
		pieces: pieces.length,
		looseCount: apart.length,
		loose: apart.slice(0, LOOSE_SHOWN).map((g) => ({
			...(pieces[g[0]].name ? { name: pieces[g[0]].name } : {}),
			piece: pieces[g[0]].item,
			center: [0, 1, 2].map((k) => r3((Math.min(...g.map((i) => pieces[i].lo[k])) + Math.max(...g.map((i) => pieces[i].hi[k]))) / 2)),
			size: [0, 1, 2].map((k) => r3(Math.max(...g.map((i) => pieces[i].hi[k])) - Math.min(...g.map((i) => pieces[i].lo[k]))))
		}))
	};
}
/** half of the 26 neighbours as key steps (the other half finds them) @type {number[]} */
const NEIGHBOURS = [];
for (let z = 0; z <= 1; z++) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) { const d = (z * 128 + y) * 128 + x; if (d > 0) NEIGHBOURS.push(d); }

/**
 * Checked data -> one mesh per material (indexed, with normals), and what it measures.
 * @param {Build} build
 */
export function assembleBuild(build) {
	const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
	for (const it of build.items) for (let i = 0; i < it.pos.length; i++) { const k = i % 3; if (it.pos[i] < lo[k]) lo[k] = it.pos[i]; if (it.pos[i] > hi[k]) hi[k] = it.pos[i]; }
	if (!(hi[0] >= lo[0])) return { error: 'nothing was added: the parts have no points' };
	const size = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
	const eps = Math.max(size * 1e-6, 1e-7);
	/** @type {any[]} */
	const meshes = [];
	let vertices = 0, triangles = 0;
	for (const [m, mat] of build.materials.entries()) {
		const mine = build.items.filter((it) => it.mat === m).map((it) => {
			const made = creasedItem(it, eps);
			const uv = made.uv;
			if (uv) {
				// metres -> tiles, and a whole number of tiles around a closed shape, so no seam shows
				const k = [0, 1].map((a) => { if (!it.wrap) return 1; const t = 1 / mat.tile, round = it.wrap[a]; return round > 0 ? Math.max(1, Math.round(round * t)) / round : t; });
				for (let i = 0; i < uv.length; i += 2) { uv[i] *= k[0]; uv[i + 1] = 1 - uv[i + 1] * k[1]; }
			}
			return made;
		});
		const nv = mine.reduce((s, p) => s + p.pos.length / 3, 0), ni = mine.reduce((s, p) => s + p.idx.length, 0);
		if (!ni) continue;
		vertices += nv; triangles += ni / 3;
		if (vertices > BUILD_LIMITS.vertices) return { error: 'over ' + BUILD_LIMITS.vertices + ' vertices after hard edges are split' };
		const hasUv = mine.some((p) => p.uv), hasCol = mine.some((p) => p.col), hasFur = mine.some((p) => p.fur);
		const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = hasUv ? new Float32Array(nv * 2) : null, col = hasCol ? new Uint8Array(nv * 4).fill(255) : null, fur = hasFur ? new Float32Array(nv * 4) : null, idx = new Uint32Array(ni);
		let v = 0, t = 0;
		for (const p of mine) {
			pos.set(p.pos, v * 3); nor.set(p.nor, v * 3);
			if (uv && p.uv) uv.set(p.uv, v * 2);
			if (fur && p.fur) fur.set(p.fur, v * 4); // a piece that said nothing is bare beside one that did
			if (col && p.col) for (let i = 0; i < p.pos.length / 3; i++) for (let k = 0; k < 3; k++) col[(v + i) * 4 + k] = Math.round(linear(Math.min(1, Math.max(0, p.col[i * 3 + k]))) * 255);
			for (let i = 0; i < p.idx.length; i++) idx[t + i] = p.idx[i] + v;
			v += p.pos.length / 3; t += p.idx.length;
		}
		meshes.push({ material: m, name: mat.name || (build.materials.length > 1 ? 'Material ' + (m + 1) : 'Mesh'), pos, nor, uv, col, fur, idx });
	}
	if (!triangles) return { error: 'every triangle is empty (its points are at one place or on one line)' };
	const r3 = (/** @type {number} */ x) => Math.round(x * 1000) / 1000;
	return { meshes, lo, hi, size, triangles, vertices, bounds: { min: lo.map(r3), max: hi.map(r3), size: hi.map((h, k) => r3(h - lo[k])) }, loose: looseParts(build, lo, size, eps) };
}

/**
 * One-sided parts that are an open sheet facing DOWN (a ground or a floor wound the wrong way): nobody sees them from
 * above. A closed part's faces cancel out, so only an open one is left with a direction.
 * @param {Build} build @returns {string[]} their names, at most 6
 */
export function facingDown(build) {
	/** @type {string[]} */
	const out = [];
	for (const [n, it] of build.items.entries()) {
		if (build.materials[it.mat]?.doubleSide) continue;
		const p = it.pos;
		let area = 0, down = 0;
		for (let t = 0; t < it.idx.length; t += 3) {
			const a = it.idx[t] * 3, b = it.idx[t + 1] * 3, c = it.idx[t + 2] * 3;
			const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
			const y = uz * vx - ux * vz;
			area += Math.hypot(uy * vz - uz * vy, y, ux * vy - uy * vx) / 2;
			down -= y / 2;
		}
		if (area > 0.01 && down > area * 0.6 && out.push(it.name || 'part ' + (n + 1)) >= 6) break;
	}
	return out;
}

/** a tangent-space normal map from heights (0..1 over one tile): `bump` = the height of 1 in tile widths. It tiles.
 * @param {Tex} t @returns {Uint8Array} rgb */
export function normalPixels(t) {
	const { w, h } = t, H = /** @type {Float32Array} */ (t.height), out = new Uint8Array(w * h * 3), kx = (t.bump * w) / 2, ky = (t.bump * h) / 2;
	for (let y = 0, i = 0; y < h; y++) {
		const above = ((y + h - 1) % h) * w, below = ((y + 1) % h) * w;
		for (let x = 0; x < w; x++, i += 3) {
			const dx = (H[y * w + ((x + 1) % w)] - H[y * w + ((x + w - 1) % w)]) * kx, dy = (H[above + x] - H[below + x]) * ky, l = Math.hypot(dx, dy, 1);
			out[i] = Math.round((-dx / l) * 127.5 + 127.5); out[i + 1] = Math.round((-dy / l) * 127.5 + 127.5); out[i + 2] = Math.round((1 / l) * 127.5 + 127.5);
		}
	}
	return out;
}

const CRC = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc = (/** @type {Uint8Array} */ b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** a PNG of 8-bit pixels (3 or 4 channels), the same bytes everywhere: no canvas @param {number} w @param {number} h @param {3 | 4} ch @param {Uint8Array} px */
export async function pngOf(w, h, ch, px) {
	const raw = new Uint8Array((w * ch + 1) * h);
	for (let y = 0; y < h; y++) {
		const o = y * (w * ch + 1), r = y * w * ch;
		raw[o] = 1; // each byte minus the one a pixel to the left
		for (let i = 0; i < w * ch; i++) raw[o + 1 + i] = px[r + i] - (i >= ch ? px[r + i - ch] : 0);
	}
	const data = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
	const chunk = (/** @type {string} */ type, /** @type {Uint8Array} */ body) => {
		const out = new Uint8Array(body.length + 12), view = new DataView(out.buffer);
		view.setUint32(0, body.length);
		for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
		out.set(body, 8);
		view.setUint32(body.length + 8, crc(out.subarray(4, body.length + 8)));
		return out;
	};
	const head = new Uint8Array(13), v = new DataView(head.buffer);
	v.setUint32(0, w); v.setUint32(4, h); head[8] = 8; head[9] = ch === 4 ? 6 : 2;
	return joined([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', data), chunk('IEND', new Uint8Array(0))]);
}
/** @param {Uint8Array[]} parts */
function joined(parts) {
	const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
	let at = 0;
	for (const p of parts) (out.set(p, at), (at += p.length));
	return out;
}

/**
 * One GLB: a root node, one indexed mesh per material, each texture stored once.
 * @param {Build} build @param {any} made assembleBuild's answer @param {string} name
 */
export async function buildGlb(build, made, name) {
	/** @type {Uint8Array[]} */
	const chunks = [];
	/** @type {any} */
	const g = { asset: { version: '2.0', generator: 'The Prototype build_with_code' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name, children: [] }], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [] };
	let at = 0;
	const view = (/** @type {Uint8Array} */ bytes, /** @type {number} */ target) => {
		g.bufferViews.push({ buffer: 0, byteOffset: at, byteLength: bytes.length, ...(target ? { target } : {}) });
		const pad = (4 - (bytes.length % 4)) % 4;
		chunks.push(bytes, new Uint8Array(pad));
		at += bytes.length + pad;
		return g.bufferViews.length - 1;
	};
	const accessor = (/** @type {any} */ a, /** @type {string} */ type, /** @type {number} */ componentType, /** @type {number} */ per, /** @type {any} */ extra = {}) => {
		g.accessors.push({ bufferView: view(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), type === 'SCALAR' ? 34963 : 34962), componentType, count: a.length / per, type, ...extra });
		return g.accessors.length - 1;
	};
	const image = async (/** @type {number} */ w, /** @type {number} */ h, /** @type {3 | 4} */ ch, /** @type {Uint8Array} */ px) => {
		g.images ??= []; g.textures ??= []; g.samplers ??= [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }];
		g.images.push({ mimeType: 'image/png', bufferView: view(await pngOf(w, h, ch, px), 0) });
		g.textures.push({ sampler: 0, source: g.images.length - 1 });
		return g.textures.length - 1;
	};
	const used = new Set(made.meshes.flatMap((/** @type {any} */ m) => [build.materials[m.material].texture, build.materials[m.material].normals]));
	// a picture whose heights went into a relief needs no normal map of its own
	const bumped = new Set(made.meshes.map((/** @type {any} */ m) => { const { normals, texture } = build.materials[m.material]; return normals < 0 ? texture : normals; }));
	/** @type {any[]} */
	const tex = [];
	for (const [i, t] of build.textures.entries()) {
		if (!used.has(i)) { tex.push(null); continue; }
		const n = t.w * t.h;
		/** @type {any} */
		const out = {};
		if (t.color) {
			let px = t.color;
			if (!t.has.alpha) { px = new Uint8Array(n * 3); for (let k = 0; k < n; k++) { px[k * 3] = t.color[k * 4]; px[k * 3 + 1] = t.color[k * 4 + 1]; px[k * 3 + 2] = t.color[k * 4 + 2]; } }
			out.color = await image(t.w, t.h, t.has.alpha ? 4 : 3, px);
		}
		if (t.orm) { const px = new Uint8Array(n * 3); for (let k = 0; k < n; k++) { px[k * 3] = 255; px[k * 3 + 1] = t.orm[k * 2]; px[k * 3 + 2] = t.orm[k * 2 + 1]; } out.orm = await image(t.w, t.h, 3, px); }
		if (t.height && bumped.has(i)) out.normal = await image(t.w, t.h, 3, normalPixels(t));
		tex.push(out);
	}
	for (const m of made.meshes) {
		const mat = build.materials[m.material], t = mat.texture < 0 ? null : tex[mat.texture], bump = mat.normals < 0 ? t : tex[mat.normals];
		/** @type {any} */
		const pbr = { baseColorFactor: [...mat.color.map(linear), mat.opacity], roughnessFactor: mat.rough, metallicFactor: mat.metal };
		if (t?.color !== undefined) pbr.baseColorTexture = { index: t.color };
		if (t?.orm !== undefined) pbr.metallicRoughnessTexture = { index: t.orm };
		/** @type {any} */
		const def = { name: m.name, pbrMetallicRoughness: pbr };
		if (bump?.normal !== undefined) def.normalTexture = { index: bump.normal, scale: mat.bump };
		if (mat.emissive) { def.emissiveFactor = mat.emissive.map(linear); if (mat.glow !== 1) { def.extensions = { KHR_materials_emissive_strength: { emissiveStrength: mat.glow } }; g.extensionsUsed = ['KHR_materials_emissive_strength']; } }
		if (mat.opacity < 1) def.alphaMode = 'BLEND';
		else if (mat.texture >= 0 && build.textures[mat.texture].has.alpha) { def.alphaMode = 'MASK'; def.alphaCutoff = 0.5; }
		if (mat.doubleSide) def.doubleSided = true;
		const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
		for (let i = 0; i < m.pos.length; i++) { const k = i % 3; if (m.pos[i] < min[k]) min[k] = m.pos[i]; if (m.pos[i] > max[k]) max[k] = m.pos[i]; }
		/** @type {any} */
		const attributes = { POSITION: accessor(m.pos, 'VEC3', 5126, 3, { min, max }), NORMAL: accessor(m.nor, 'VEC3', 5126, 3) };
		if (m.uv) attributes.TEXCOORD_0 = accessor(m.uv, 'VEC2', 5126, 2);
		if (m.col) attributes.COLOR_0 = accessor(m.col, 'VEC4', 5121, 4, { normalized: true });
		if (m.fur) attributes._FUR = accessor(m.fur, 'VEC4', 5126, 4); // fur/furCore.js reads it as `_fur`
		const small = m.pos.length / 3 <= 65535;
		const indices = accessor(small ? new Uint16Array(m.idx) : m.idx, 'SCALAR', small ? 5123 : 5125, 1);
		g.materials.push(def);
		g.meshes.push({ name: m.name, primitives: [{ attributes, indices, material: g.materials.length - 1 }] });
		g.nodes[0].children.push(g.nodes.push({ name: m.name, mesh: g.meshes.length - 1 }) - 1);
	}
	g.buffers.push({ byteLength: at });
	const pad4 = (/** @type {Uint8Array} */ b, /** @type {number} */ fill) => (b.length % 4 ? joined([b, new Uint8Array(4 - (b.length % 4)).fill(fill)]) : b);
	const json = pad4(new TextEncoder().encode(JSON.stringify(g)), 32), bin = joined(chunks);
	const head = new Uint8Array(12), hv = new DataView(head.buffer), jh = new Uint8Array(8), jv = new DataView(jh.buffer), bh = new Uint8Array(8), bv = new DataView(bh.buffer);
	hv.setUint32(0, 0x46546c67, true); hv.setUint32(4, 2, true); hv.setUint32(8, 28 + json.length + bin.length, true);
	jv.setUint32(0, json.length, true); jv.setUint32(4, 0x4e4f534a, true);
	bv.setUint32(0, bin.length, true); bv.setUint32(4, 0x004e4942, true);
	return joined([head, jh, json, bh, bin]);
}

/** the program's own file name in a stack */
export const CODE_FILE = 'code.js';
/** What a program threw, for the agent: the message, the line and column in ITS code, and that line.
 * @param {any} error @param {string} code */
export function codeError(error, code) {
	const text = String(error?.message ?? error).slice(0, 500);
	const at = /code\.js:(\d+)(?::(\d+))?/.exec(String(error?.stack ?? ''));
	const line = at ? Number(at[1]) : 0;
	// the engine knows only the function that was stopped, not the line inside it
	if (error?.interrupted) return { error: text + (line > 1 ? ' in the function that starts at line ' + line : ''), ...(line > 1 ? { line } : {}) };
	const source = line ? code.split('\n')[line - 1] : undefined;
	const name = error?.name && error.name !== 'Error' ? String(error.name).slice(0, 80) + ': ' : '';
	return { error: (line ? 'line ' + line + ': ' : '') + name + text, ...(line ? { line } : {}), ...(source !== undefined ? { source: source.trim().slice(0, 160) } : {}) };
}
