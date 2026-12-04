// Roadmap 85 G5/G6 — the PURE half of edit_mesh and create_mesh (imports only the pure narrow answer; the unit layer runs it).
//
// edit_mesh addresses parts of a mesh the way a person picks them, without a session: FACES are the units
// the face tools see (faceEdit's partition — a quad, a triangle, an authored n-gon), VERTICES are welded
// positions (the key faceEdit and meshEdit agree on). A selection is by index, by normal direction, by a
// box, or all; filters AND together. create_mesh turns vertex / face data into triangles with every index
// checked and the caps applied.

import { narrowAnswer } from '../agent/narrowAnswer.js';

/** welded position key — faceEdit's keyOf (1e-4 grid) @param {{x: number, y: number, z: number}} v */
export const vertexKey = (v) => `${Math.round(v.x * 1e4)},${Math.round(v.y * 1e4)},${Math.round(v.z * 1e4)}`;

/** how many faces / vertices a selection preview lists */
/** create_mesh caps */
export const MESH_MAX_VERTICES = 20000;
export const MESH_MAX_FACES = 20000;
export const MESH_MAX_CORNERS = 32;
/** mcp-shapes: material slots one create_mesh may carry (faceMaterials index into them) */
export const MESH_MAX_MATERIALS = 16;
const COORD_MAX = 1000;

/** @param {number} n */
const r3 = (n) => Math.round(n * 1000) / 1000;

/** @param {any} a @param {any} b @param {any} c @returns {number[]} the (unnormalized) normal, length = 2 × area */
function cross(a, b, c) {
	const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
	const vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z;
	return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
}

/** @param {number[]} v */
function unit(v) {
	const l = Math.hypot(v[0], v[1], v[2]);
	return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0];
}

/**
 * 107b-faces: the direction words, said ONCE for the tool text and the error. They are the OBJECT'S OWN (local) axes,
 * never the world's or the viewer's, so they turn with the object: top = +y, front = +z (the side lookAt turns toward
 * a target), right = +x = on YOUR right as you stand facing its front (a figure facing you holds its own right hand
 * out on -x).
 */
export const DIRECTION_WORDS = "top / up (+y), bottom / down (-y), front (+z), back (-z), right (+x, your right as you face its front), left (-x): the object's own axes, turning with it";

/**
 * A direction as given: [x, y, z] or a word ('up', '+y', '-x', 'down', 'front' …).
 * @param {any} d @returns {number[] | null}
 */
export function directionOf(d) {
	if (Array.isArray(d) && d.length === 3 && d.every((n) => Number.isFinite(Number(n)))) {
		const u = unit(d.map(Number));
		return u[0] || u[1] || u[2] ? u : null;
	}
	const words = /** @type {Record<string, number[]>} */ ({
		up: [0, 1, 0], top: [0, 1, 0], '+y': [0, 1, 0], y: [0, 1, 0],
		down: [0, -1, 0], bottom: [0, -1, 0], '-y': [0, -1, 0],
		'+x': [1, 0, 0], x: [1, 0, 0], right: [1, 0, 0],
		'-x': [-1, 0, 0], left: [-1, 0, 0],
		'+z': [0, 0, 1], z: [0, 0, 1], front: [0, 0, 1],
		'-z': [0, 0, -1], back: [0, 0, -1]
	});
	return typeof d === 'string' ? (words[d.trim().toLowerCase()] ?? null) : null;
}

/** @param {any} box @returns {{min: number[], max: number[]} | null} */
function boxOf(box) {
	const ok = (/** @type {any} */ v) => Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(Number(n)));
	if (!box || !ok(box.min) || !ok(box.max)) return null;
	/** @type {number[]} */
	const min = box.min.map(Number);
	/** @type {number[]} */
	const max = box.max.map(Number);
	return { min: min.map((m, i) => Math.min(m, max[i])), max: max.map((m, i) => Math.max(m, min[i])) };
}

/** @param {number[]} p @param {{min: number[], max: number[]}} b */
const inBox = (p, b) => p.every((v, i) => v >= b.min[i] - 1e-6 && v <= b.max[i] + 1e-6);

/**
 * Check a `select` object. @param {any} select
 * @returns {{all: boolean, indices: number[] | null, normal: number[] | null, cos: number, box: {min: number[], max: number[]} | null, slot: number | string | null, slotIndex: number | null, part: string | null, partTris: Set<number> | null, partKeys: Set<string> | null} | {error: string}}
 */
export function parseSelect(select) {
	if (!select || typeof select !== 'object' || Array.isArray(select))
		return { error: 'select: an object like {"normal": "up"}, {"indices": [0, 3]}, {"box": {"min": [..], "max": [..]}} or {"all": true}' };
	// 110-arrange (row 13a): an unknown mode used to fall through to faces, so "edges" edited the wrong thing
	if (select.mode !== undefined && select.mode !== 'faces' && select.mode !== 'vertices')
		return { error: 'select.mode: "faces" or "vertices" (not ' + JSON.stringify(select.mode).slice(0, 40) + '); nothing was changed' };
	const all = select.all === true;
	let indices = null;
	if (select.indices !== undefined) {
		if (!Array.isArray(select.indices) || !select.indices.every((/** @type {any} */ i) => Number.isInteger(i) && i >= 0))
			return { error: 'select.indices: a list of whole numbers ≥ 0 (from a preview: ops: [])' };
		indices = select.indices.slice(0, 100000);
	}
	let normal = null;
	if (select.normal !== undefined) {
		normal = directionOf(select.normal);
		if (!normal) return { error: 'select.normal: [x, y, z] or a word: ' + DIRECTION_WORDS };
	}
	const angle = select.angle === undefined ? 30 : Number(select.angle);
	if (!Number.isFinite(angle) || angle < 0 || angle > 180) return { error: 'select.angle: degrees, 0-180 (default 30)' };
	let box = null;
	if (select.box !== undefined) {
		box = boxOf(select.box);
		if (!box) return { error: 'select.box: {"min": [x, y, z], "max": [x, y, z]} in the object\'s own (local) space' };
	}
	// 107b-faces: the faces a material slot draws (an index, or a slot id or name the caller resolves: bindSlot)
	let slot = null;
	if (select.slot !== undefined) {
		if (!(Number.isInteger(select.slot) && select.slot >= 0) && !(typeof select.slot === 'string' && select.slot.trim()))
			return { error: 'select.slot: a material slot: its index from 0, or its id or name from list_materials' };
		slot = typeof select.slot === 'string' ? select.slot.trim() : select.slot;
	}
	// 110-named-parts: the faces of a named part (bindPart resolves it on the object)
	let part = null;
	if (select.part !== undefined) {
		if (typeof select.part !== 'string' || !select.part.trim()) return { error: 'select.part: the name of one of this mesh\'s parts (edit_mesh with no select lists them)' };
		part = select.part.trim();
	}
	if (!all && !indices && !normal && !box && slot === null && part === null) return { error: 'select: give indices, normal, box, slot, part or all: true' };
	return { all, indices, normal, cos: Math.cos((angle * Math.PI) / 180), box, slot, slotIndex: typeof slot === 'number' ? slot : null, part, partTris: null, partKeys: null };
}

/**
 * 107b-faces: a parsed selection's `slot` against the object's own slot list (an id or a name means something on one
 * object only). Sets `slotIndex`; answers an error when the object has no such slot.
 * @param {any} sel parseSelect's result @param {number} slots how many material slots the object has
 * @param {(ref: string) => number} indexOf a slot id or name -> its index, -1 when none
 * @returns {string | null}
 */
export function bindSlot(sel, slots, indexOf) {
	if (!sel || sel.slot === null || sel.slot === undefined) return null;
	const at = typeof sel.slot === 'number' ? sel.slot : indexOf(sel.slot);
	if (!(at >= 0 && at < Math.max(1, slots)))
		return 'select.slot: it has no material slot ' + JSON.stringify(sel.slot).slice(0, 40) + ' (' + Math.max(1, slots) + ' slot' + (slots > 1 ? 's' : '') + '; list_materials names them)';
	sel.slotIndex = at;
	return null;
}

/**
 * 110-named-parts: a parsed selection's `part` against the mesh's own parts. Sets `partTris` (its triangles) and
 * `partKeys` (the welded keys of their corners: a vertex is in a part when it is a corner of one of its faces).
 * @param {any} sel parseSelect's result (or null) @param {{names: string[], bits: ArrayLike<number>} | null} parts
 * @param {any[]} tris readTriangles rows @param {string[]} [lost] the names of parts the mesh lost
 * @returns {string | null} an error, or null
 */
export function bindPart(sel, parts, tris, lost = []) {
	if (!sel || sel.part === null || sel.part === undefined) return null;
	const i = parts ? parts.names.indexOf(sel.part) : -1;
	if (i < 0) {
		if (lost.includes(sel.part)) return 'select.part: "' + sel.part.slice(0, 40) + '" was lost: an edit that does not carry parts changed the mesh (save it again with edit_mesh {name, select})';
		return 'select.part: this mesh has no part ' + JSON.stringify(sel.part).slice(0, 44) + (parts?.names.length ? ' (it has ' + parts.names.map((n) => JSON.stringify(n)).join(', ') + ')' : ' (it has none; edit_mesh {name, select} saves one)');
	}
	const bit = 1 << i;
	const bits = /** @type {ArrayLike<number>} */ (parts?.bits);
	/** @type {Set<number>} */
	const set = new Set();
	/** @type {Set<string>} */
	const keys = new Set();
	for (let t = 0; t < bits.length; t++)
		if (bits[t] & bit) {
			set.add(t);
			for (const c of tris[t] ?? []) keys.add(vertexKey(c));
		}
	sel.partTris = set;
	sel.partKeys = keys;
	return null;
}

/**
 * 107b-faces: the slot a triangle is drawn with. Only a slot LIST has slots: a single material draws every triangle,
 * whatever group index a primitive carries (a plain box's six groups say 0-5 under one material).
 * @param {any} tri a readTriangles row (its `mi`) @param {number} slots
 */
export function slotOfTri(tri, slots) {
	const mi = Number(tri?.mi ?? 0);
	return slots > 1 && Number.isInteger(mi) && mi >= 0 && mi < slots ? mi : 0;
}

/**
 * The faces of a partition with their normal and centroid (area-weighted).
 * 107b-faces: with `slots` (the object's material slot count) each face also has `slot`, the slot its first triangle
 * is drawn with (a face's triangles share one: slots are assigned per face).
 * @param {any[]} tris @param {number[][]} partition @param {number} [slots]
 * @returns {{index: number, tris: number[], normal: number[], centroid: number[], slot?: number}[]}
 */
export function facesOf(tris, partition, slots) {
	return partition.map((triIndices, index) => {
		const n = [0, 0, 0];
		const c = [0, 0, 0];
		let w = 0;
		for (const ti of triIndices) {
			const t = tris[ti];
			if (!t) continue;
			const nn = cross(t[0], t[1], t[2]);
			const area = Math.hypot(nn[0], nn[1], nn[2]) / 2 || 1e-9;
			for (let k = 0; k < 3; k++) n[k] += nn[k];
			for (const v of t) {
				c[0] += (v.x * area) / 3;
				c[1] += (v.y * area) / 3;
				c[2] += (v.z * area) / 3;
			}
			w += area;
		}
		/** @type {{index: number, tris: number[], normal: number[], centroid: number[], slot?: number}} */
		const face = { index, tris: triIndices, normal: unit(n), centroid: c.map((v) => v / (w || 1)) };
		if (slots !== undefined) face.slot = slotOfTri(tris[triIndices[0]], slots);
		return face;
	});
}

/**
 * The welded vertices of a triangle soup, in order of first use, each with its normal: the mean of
 * the DISTINCT face directions around it (so a box corner leans equally into its three sides,
 * whatever the triangulation — an area or triangle-count weighting would tilt it toward the side
 * that happens to have two triangles there).
 * @param {any[]} tris @returns {{index: number, key: string, position: number[], normal: number[]}[]}
 */
export function verticesOf(tris) {
	/** @type {Map<string, {index: number, key: string, position: number[], n: number[], seen: Set<string>}>} */
	const byKey = new Map();
	for (const t of tris) {
		const nn = unit(cross(t[0], t[1], t[2]));
		const dir = nn.map((x) => Math.round(x * 100)).join(',');
		for (const v of t) {
			const key = vertexKey(v);
			let row = byKey.get(key);
			if (!row) byKey.set(key, (row = { index: byKey.size, key, position: [v.x, v.y, v.z], n: [0, 0, 0], seen: new Set() }));
			if (row.seen.has(dir)) continue;
			row.seen.add(dir);
			for (let k = 0; k < 3; k++) row.n[k] += nn[k];
		}
	}
	return [...byKey.values()].map((r) => ({ index: r.index, key: r.key, position: r.position, normal: unit(r.n) }));
}

/**
 * Apply a parsed selection to rows that have `index`, `normal` and a point (`centroid` / `position`).
 * @template {{index: number, normal: number[]}} T
 * @param {T[]} rows @param {any} sel parseSelect's result @param {(row: T) => number[]} pointOf
 * @returns {{picked: T[], outOfRange: number[]}}
 */
export function applySelect(rows, sel, pointOf) {
	const outOfRange = sel.indices ? sel.indices.filter((/** @type {number} */ i) => i >= rows.length) : [];
	const wanted = sel.indices ? new Set(sel.indices) : null;
	const picked = rows.filter((row) => {
		if (wanted && !wanted.has(row.index)) return false;
		if (sel.normal) {
			const d = row.normal[0] * sel.normal[0] + row.normal[1] * sel.normal[1] + row.normal[2] * sel.normal[2];
			if (d < sel.cos - 1e-9) return false;
		}
		if (sel.box && !inBox(pointOf(row), sel.box)) return false;
		// 107b-faces: a slot filter keeps the faces drawn with that slot (rows read with facesOf's `slots`); a row with no
		// slot (a vertex) never matches it
		if (sel.slotIndex !== null && sel.slotIndex !== undefined && /** @type {any} */ (row).slot !== sel.slotIndex) return false;
		// 110-named-parts: a face is in a part when one of its triangles is; a vertex when it is a corner of one
		if (sel.part && !sel.partTris) return false; // an unbound part picks nothing, never everything
		if (sel.partTris) {
			const r = /** @type {any} */ (row);
			if (r.tris ? !r.tris.some((/** @type {number} */ t) => sel.partTris.has(t)) : !(r.key && sel.partKeys?.has(r.key))) return false;
		}
		return true;
	});
	return { picked, outOfRange };
}

/** the six directions a face can face, as previews and summaries name them */
const FACING = /** @type {const} */ (['+x', '-x', '+y', '-y', '+z', '-z']);

/** the axis direction a normal leans to most @param {number[]} n */
function facingOf(n) {
	const a = n.map(Math.abs);
	const i = a[0] >= a[1] && a[0] >= a[2] ? 0 : a[1] >= a[2] ? 1 : 2;
	return FACING[i * 2 + (n[i] < 0 ? 1 : 0)];
}

/** the box around some points, rounded, or null @param {number[][]} points */
function boxAround(points) {
	if (!points.length) return null;
	const min = [Infinity, Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];
	for (const p of points) for (let k = 0; k < 3; k++) {
		min[k] = Math.min(min[k], p[k]);
		max[k] = Math.max(max[k], p[k]);
	}
	return { min: min.map(r3), max: max.map(r3) };
}

/**
 * What edit_mesh with no ops answers: the faces and vertices (selected ones when a selection is given), each as ONE
 * narrow answer (110-data-eyes-2, the shape of src/lib/agent/narrowAnswer.js): count, summary, a page of rows (20 by
 * default, limit up to 100, from = the first row; next says where the next page starts), rounded. Face summary:
 * triangles, how many face each axis direction, the box of their centres, per slot on a slot list; vertex summary:
 * the box. Local coordinates, as the rows.
 * @param {any[]} faces facesOf rows @param {any[]} vertices verticesOf rows @param {boolean} [slotted] each face's slot too
 * @param {{from?: any, limit?: any}} [page]
 */
export function previewOf(faces, vertices, slotted = false, page = {}) {
	// 107b-faces: slotted = the object has a slot list: each face says its slot (a single material has nothing to tell)
	/** @type {Record<string, number>} */
	const facing = {};
	/** @type {Record<string, number>} */
	const slots = {};
	let triangles = 0;
	for (const f of faces) {
		const d = facingOf(f.normal);
		facing[d] = (facing[d] ?? 0) + 1;
		triangles += f.tris.length;
		if (slotted) slots[String(f.slot)] = (slots[String(f.slot)] ?? 0) + 1;
	}
	const faceSummary = { triangles, facing, box: boxAround(faces.map((f) => f.centroid)), ...(slotted ? { slots } : {}) };
	return {
		faceCount: faces.length,
		vertexCount: vertices.length,
		faces: narrowAnswer(faces, { from: page.from, limit: page.limit, summary: faceSummary, item: (f) => ({ index: f.index, normal: f.normal.map(r3), centroid: f.centroid.map(r3), triangles: f.tris.length, ...(slotted ? { slot: /** @type {any} */ (f).slot } : {}) }) }),
		vertices: narrowAnswer(vertices, { from: page.from, limit: page.limit, summary: { box: boxAround(vertices.map((v) => v.position)) }, item: (v) => ({ index: v.index, position: v.position.map(r3) }) })
	};
}

/** diorama2: how many entries a list field brought, in words @param {any} list */
const arrived = (list) => (Array.isArray(list) ? list.length + ' entr' + (list.length === 1 ? 'y' : 'ies') + ' arrived' : 'got ' + (list === null ? 'null' : typeof list) + ', not a list');

/** a value for an error message, cut short @param {any} v */
function shortJson(v) {
	let s;
	try {
		s = JSON.stringify(v);
	} catch {
		s = String(v);
	}
	s = s === undefined ? 'nothing' : s;
	return s.length > 60 ? s.slice(0, 57) + '…' : s;
}

/** sRGB (what a colour picker and a hex code mean) → the linear value a vertex colour attribute holds @param {number} c */
export const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

/**
 * diorama2: create_mesh / update_mesh `colors` → linear [r, g, b] numbers, the form the geometry's colour attribute
 * holds. Each entry is [r, g, b] (0..1) or a hex string ("#ff8800", "#f80"). `colorSpace` "srgb" (the default:
 * numbers mean what a colour picker means, as a material colour does) or "linear" (numbers go in as they are). Hex is
 * always sRGB. Nothing given = nothing to do. Errors name how many entries arrived and the first bad one.
 * @param {any} colors @param {any} [colorSpace] @returns {{colors: number[][] | undefined} | {error: string}}
 */
export function vertexColorsLinear(colors, colorSpace) {
	if (colorSpace !== undefined && colorSpace !== 'srgb' && colorSpace !== 'linear') return { error: 'colorSpace: "srgb" (the default) or "linear"' };
	if (colors === undefined) return { colors: undefined };
	if (!Array.isArray(colors)) return { error: 'colors: ' + arrived(colors) + ' — one [r, g, b] (0..1) or "#rrggbb" per vertex' };
	const linear = colorSpace === 'linear';
	/** @type {number[][]} */
	const out = [];
	for (let i = 0; i < colors.length; i++) {
		const c = colors[i];
		const bad = () => ({ error: 'colors[' + i + '] (the first bad one of ' + colors.length + ' entries): [r, g, b] numbers from 0 to 1 or "#rrggbb", got ' + shortJson(c) });
		if (typeof c === 'string') {
			const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim());
			if (!m) return bad();
			const h = m[1].length === 3 ? m[1].replace(/./g, (x) => x + x) : m[1];
			out.push([0, 2, 4].map((k) => srgbToLinear(parseInt(h.slice(k, k + 2), 16) / 255)));
			continue;
		}
		if (!Array.isArray(c) || c.length !== 3 || !c.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1)) return bad();
		out.push(linear ? c.slice() : c.map(srgbToLinear));
	}
	return { colors: out };
}

/**
 * create_mesh's data → triangles. Faces are polygons of 3-32 corners (fan-triangulated: give convex
 * polygons, or triangles); every index is checked. `uvs` is one [u, v] per vertex.
 * mcp-shapes: `colors` = one [r, g, b] (0..1) per vertex → per-corner colours; `faceMaterials` = one slot index per
 * face (into `materials`, `slots` long) → a slot per triangle, and the geometry groups as runs of equal slots.
 * @param {any} args @param {number} [slots] how many materials the call gives (0 = faceMaterials not allowed)
 * @returns {{positions: number[], uvs: number[] | null, colors: number[] | null, groups: {start: number, count: number, materialIndex: number}[] | null, partition: number[][], triangles: number} | {error: string}}
 */
export function meshFromData(args, slots = 0) {
	const vertices = args?.vertices;
	const faces = args?.faces;
	if (!Array.isArray(vertices) || vertices.length < 3) return { error: 'vertices: at least 3 points [x, y, z] (' + arrived(vertices) + ')' };
	if (vertices.length > MESH_MAX_VERTICES) return { error: 'vertices: at most ' + MESH_MAX_VERTICES + ' (' + arrived(vertices) + ')' };
	/** @type {number[][]} */
	const verts = [];
	for (let i = 0; i < vertices.length; i++) {
		const v = vertices[i];
		if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => typeof n === 'number' && Number.isFinite(n)))
			return { error: 'vertices[' + i + '] (the first bad one of ' + vertices.length + ' entries): [x, y, z] numbers, got ' + shortJson(v) };
		if (v.some((n) => Math.abs(n) > COORD_MAX)) return { error: 'vertices[' + i + '] (the first bad one of ' + vertices.length + ' entries): coordinates within ±' + COORD_MAX + ' m' };
		verts.push(v);
	}
	if (!Array.isArray(faces) || !faces.length) return { error: 'faces: at least one face, e.g. [[0, 1, 2]] (indices into vertices)' };
	if (faces.length > MESH_MAX_FACES) return { error: 'faces: at most ' + MESH_MAX_FACES + ' (got ' + faces.length + ')' };
	let uvs = null;
	if (args.uvs !== undefined) {
		if (!Array.isArray(args.uvs) || args.uvs.length !== verts.length)
			return { error: 'uvs: ' + arrived(args.uvs) + ', the mesh has ' + verts.length + ' vertices — one [u, v] per vertex, or leave it out' };
		for (let i = 0; i < args.uvs.length; i++) {
			const uv = args.uvs[i];
			if (!Array.isArray(uv) || uv.length !== 2 || !uv.every((n) => typeof n === 'number' && Number.isFinite(n)))
				return { error: 'uvs[' + i + '] (the first bad one of ' + args.uvs.length + ' entries): [u, v] numbers, got ' + shortJson(uv) };
		}
		uvs = /** @type {number[][]} */ (args.uvs);
	}
	let colors = null;
	if (args.colors !== undefined) {
		if (!Array.isArray(args.colors) || args.colors.length !== verts.length)
			return { error: 'colors: ' + arrived(args.colors) + ', the mesh has ' + verts.length + ' vertices — one [r, g, b] (0..1) or "#rrggbb" per vertex, or leave it out' };
		// diorama2: hex strings and sRGB numbers are made linear by vertexColorsLinear before this runs
		for (let i = 0; i < args.colors.length; i++) {
			const c = args.colors[i];
			if (!Array.isArray(c) || c.length !== 3 || !c.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1))
				return { error: 'colors[' + i + '] (the first bad one of ' + args.colors.length + ' entries): [r, g, b] numbers from 0 to 1 or "#rrggbb", got ' + shortJson(c) };
		}
		colors = /** @type {number[][]} */ (args.colors);
	}
	let slotOf = null;
	if (args.faceMaterials !== undefined) {
		if (!slots) return { error: 'faceMaterials: give materials too (faceMaterials are indices into it)' };
		if (!Array.isArray(args.faceMaterials) || !Array.isArray(faces) || args.faceMaterials.length !== faces.length)
			return { error: 'faceMaterials: one material index per face (' + (Array.isArray(faces) ? faces.length : 0) + ')' };
		for (let i = 0; i < args.faceMaterials.length; i++) {
			const m = args.faceMaterials[i];
			if (!Number.isInteger(m) || m < 0 || m >= slots) return { error: 'faceMaterials[' + i + ']: ' + JSON.stringify(m) + ' is not a material (0-' + (slots - 1) + ')' };
		}
		slotOf = /** @type {number[]} */ (args.faceMaterials);
	}
	/** @type {number[]} */
	const positions = [];
	/** @type {number[]} */
	const colorOut = [];
	/** @type {number[]} */
	const triSlot = [];
	/** @type {number[]} */
	const uvOut = [];
	/** @type {number[][]} */
	const partition = [];
	let tri = 0;
	for (let f = 0; f < faces.length; f++) {
		const face = faces[f];
		if (!Array.isArray(face) || face.length < 3 || face.length > MESH_MAX_CORNERS)
			return { error: 'faces[' + f + ']: 3-' + MESH_MAX_CORNERS + ' vertex indices' };
		for (const i of face)
			if (!Number.isInteger(i) || i < 0 || i >= verts.length)
				return { error: 'faces[' + f + ']: index ' + JSON.stringify(i) + ' is not a vertex (0-' + (verts.length - 1) + ')' };
		if (new Set(face).size !== face.length) return { error: 'faces[' + f + ']: a corner is repeated' };
		/** @type {number[]} */
		const own = [];
		for (let k = 1; k + 1 < face.length; k++) {
			for (const i of [face[0], face[k], face[k + 1]]) {
				positions.push(verts[i][0], verts[i][1], verts[i][2]);
				if (uvs) uvOut.push(uvs[i][0], uvs[i][1]);
				if (colors) colorOut.push(colors[i][0], colors[i][1], colors[i][2]);
			}
			if (slotOf) triSlot.push(slotOf[f]);
			own.push(tri++);
		}
		partition.push(own);
	}
	if (tri > MESH_MAX_FACES * 2) return { error: 'faces: ' + tri + ' triangles after splitting polygons; the cap is ' + MESH_MAX_FACES * 2 };
	return { positions, uvs: uvs ? uvOut : null, colors: colors ? colorOut : null, groups: slotOf ? slotGroups(triSlot) : null, partition, triangles: tri };
}

/** runs of equal slots → geometry groups (vertex ranges, 3 per triangle) @param {number[]} triSlot */
export function slotGroups(triSlot) {
	/** @type {{start: number, count: number, materialIndex: number}[]} */
	const out = [];
	for (let t = 0; t < triSlot.length; t++) {
		const last = out[out.length - 1];
		if (last && last.materialIndex === triSlot[t]) last.count += 3;
		else out.push({ start: t * 3, count: 3, materialIndex: triSlot[t] });
	}
	return out;
}
