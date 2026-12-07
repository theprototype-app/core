// Roadmap 110 (110-data-eyes), scout top-15 row 4 — MESH FACTS AS DATA: what a mesh is made of, in place of the
// face-by-face list. `edit_mesh {object, summary: true}` (or ask: "summary") answers in the narrow shape with NO
// items: counts, kinds of faces, size, area, faces grouped by direction with their area, closed edge loops and face
// rings as named sets with their length and where they lie, open borders, sharp edges, loose vertices (a vertex on
// another face's edge: the face beside it was not cut), pieces, parts (material slots) by name, symmetry, shading and
// whether it is still a primitive. Scout request 7: two wrong loop cuts were found by reading every face and vertex
// back; here "closedLoops: 0, loose: 12" against "3 closed loops around x" says it in one answer.
//
// Pure: it takes the triangles and the face partition faceEdit already has (facePartitionOf), in the object's own
// frame. An EDGE here is an edge of the model (a border of a face), never a triangulation diagonal.

import { narrowAnswer } from '../agent/narrowAnswer.js';
import { sayTool } from '../agent/toolFamilies.js'; // result-hints-profile

/** past this many triangles only the counts, the size and the directions are worked out */
export const FACTS_MAX_TRIANGLES = 60000;
/** two faces meeting at more than this are a sharp edge (degrees) */
export const SHARP_DEG = 30;
/** loops, rings and borders named one by one; the rest are counted */
export const FACTS_LISTED = 12;
/** fw-mesh-tools (DESIGN 8.3): face indices listed per fault */
export const FAULTS_LISTED = 20;
/** border edges searched for loose vertices */
const LOOSE_MAX_EDGES = 1500;

const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000 + 0;
const AXES = ['x', 'y', 'z'];
/** the app's direction words (meshSelectCore DIRECTION_WORDS): the object's own axes */
const DIRECTIONS = [
	['right', 'left'],
	['top', 'bottom'],
	['front', 'back']
];
const key = (/** @type {{x: number, y: number, z: number}} */ v) => `${Math.round(v.x * 1e4)},${Math.round(v.y * 1e4)},${Math.round(v.z * 1e4)}`;
const edgeKey = (/** @type {number} */ a, /** @type {number} */ b) => (a < b ? a + '_' + b : b + '_' + a);

/**
 * @param {any[]} tris triangles, each three corners {x, y, z} (own frame)
 * @param {number[][]} partition the faces, as triangle indices
 * @param {{slotOf?: (tri: any) => number, slotNames?: string[], shading?: string, primitive?: string | null, name?: string, uuid?: string, world?: {min: number[], max: number[]} | null, keep?: NamedSets}} [info]
 *   keep (fw-mesh-tools T11): filled with the members of each named loop and ring, for select {loop: "loop 2"}
 */
export function meshFacts(tris, partition, info = {}) {
	// welded vertices
	/** @type {Map<string, number>} */
	const ids = new Map();
	/** @type {number[][]} */
	const pos = [];
	const idOf = (/** @type {any} */ v) => {
		const k = key(v);
		let id = ids.get(k);
		if (id === undefined) {
			id = pos.length;
			ids.set(k, id);
			pos.push([v.x, v.y, v.z]);
		}
		return id;
	};
	const corner = tris.map((t) => [idOf(t[0]), idOf(t[1]), idOf(t[2])]);
	const min = [Infinity, Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];
	for (const p of pos) for (let k = 0; k < 3; k++) {
		if (p[k] < min[k]) min[k] = p[k];
		if (p[k] > max[k]) max[k] = p[k];
	}
	const size = pos.length ? [0, 1, 2].map((k) => r3(max[k] - min[k])) : [0, 0, 0];
	const dist = (/** @type {number} */ a, /** @type {number} */ b) => Math.hypot(pos[a][0] - pos[b][0], pos[a][1] - pos[b][1], pos[a][2] - pos[b][2]);

	// faces: area, normal, centre, and the edges around each (used once inside the face)
	/** @type {{area: number, normal: number[], centre: number[], edges: string[], slot: number}[]} */
	const faces = [];
	/** @type {Map<string, {a: number, b: number, faces: number[], length: number}>} */
	const edges = new Map();
	/** fw-mesh-tools (DESIGN 8.3): per face, the way it runs each of its own edges (+1 = low id to high) @type {Map<string, number>[]} */
	const runs = [];
	for (let f = 0; f < partition.length; f++) {
		const n = [0, 0, 0];
		const c = [0, 0, 0];
		let area = 0;
		/** @type {Map<string, number>} */
		const used = new Map();
		/** @type {Map<string, number>} */
		const run = new Map();
		for (const ti of partition[f]) {
			const t = tris[ti];
			const ids3 = corner[ti];
			if (!t || !ids3) continue;
			const ux = t[1].x - t[0].x, uy = t[1].y - t[0].y, uz = t[1].z - t[0].z;
			const vx = t[2].x - t[0].x, vy = t[2].y - t[0].y, vz = t[2].z - t[0].z;
			const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
			const a = Math.hypot(cx, cy, cz) / 2;
			n[0] += cx;
			n[1] += cy;
			n[2] += cz;
			area += a;
			for (const v of t) {
				c[0] += (v.x * a) / 3;
				c[1] += (v.y * a) / 3;
				c[2] += (v.z * a) / 3;
			}
			for (let k = 0; k < 3; k++) {
				const a0 = ids3[k];
				const b0 = ids3[(k + 1) % 3];
				if (a0 !== b0) {
					used.set(edgeKey(a0, b0), (used.get(edgeKey(a0, b0)) ?? 0) + 1);
					run.set(edgeKey(a0, b0), a0 < b0 ? 1 : -1);
				}
			}
		}
		const len = Math.hypot(n[0], n[1], n[2]) || 1;
		const own = [...used].filter(([, count]) => count === 1).map(([k]) => k);
		for (const k of own) {
			let e = edges.get(k);
			if (!e) {
				const [a0, b0] = k.split('_').map(Number);
				e = { a: a0, b: b0, faces: [], length: dist(a0, b0) };
				edges.set(k, e);
			}
			e.faces.push(f);
		}
		runs.push(new Map(own.map((k) => [k, /** @type {number} */ (run.get(k))])));
		faces.push({ area, normal: n.map((v) => v / len), centre: c.map((v) => v / (area || 1)), edges: own, slot: info.slotOf ? info.slotOf(tris[partition[f][0]]) : 0 });
	}
	const area = faces.reduce((s, f) => s + f.area, 0);
	const kinds = { triangles: 0, quads: 0, ngons: 0 };
	for (const f of faces) kinds[f.edges.length === 3 ? 'triangles' : f.edges.length === 4 ? 'quads' : 'ngons']++;

	// faces grouped by the way they face
	/** @type {Map<string, {direction: string, faces: number, area: number, lo: number, hi: number, axis: number}>} */
	const byDirection = new Map();
	for (const f of faces) {
		let axis = 0;
		for (let k = 1; k < 3; k++) if (Math.abs(f.normal[k]) > Math.abs(f.normal[axis])) axis = k;
		const straight = Math.abs(f.normal[axis]) >= 0.985;
		const direction = straight ? DIRECTIONS[axis][f.normal[axis] > 0 ? 0 : 1] : 'slanted';
		const g = byDirection.get(direction) ?? { direction, faces: 0, area: 0, lo: Infinity, hi: -Infinity, axis: straight ? axis : -1 };
		g.faces++;
		g.area += f.area;
		if (straight) {
			g.lo = Math.min(g.lo, f.centre[axis]);
			g.hi = Math.max(g.hi, f.centre[axis]);
		}
		byDirection.set(direction, g);
	}
	const order = ['top', 'bottom', 'front', 'back', 'right', 'left', 'slanted'];
	const directions = [...byDirection.values()]
		.sort((a, b) => order.indexOf(a.direction) - order.indexOf(b.direction))
		.map((g) => ({ direction: g.direction, faces: g.faces, area: r3(g.area), ...(g.axis >= 0 ? { at: AXES[g.axis] + ' ' + (r3(g.lo) === r3(g.hi) ? r3(g.lo) : r3(g.lo) + ' to ' + r3(g.hi)) } : {}) }));

	/** @type {any} */
	const summary = {
		...(info.uuid ? { object: info.uuid } : {}),
		...(info.name ? { name: info.name } : {}),
		counts: { faces: faces.length, triangles: tris.length, vertices: pos.length, edges: edges.size },
		kinds,
		size,
		bounds: pos.length ? { min: min.map(r3), max: max.map(r3) } : null,
		...(info.world ? { worldBounds: info.world } : {}),
		area: r3(area),
		directions
	};
	if (info.slotNames && info.slotNames.length > 1) {
		summary.parts = info.slotNames.map((name, slot) => {
			const mine = faces.filter((f) => f.slot === slot);
			return { slot, name, faces: mine.length, area: r3(mine.reduce((s, f) => s + f.area, 0)) };
		});
	}
	if (info.shading) summary.shading = info.shading;
	summary.made = info.primitive ? 'primitive ' + info.primitive + ' (' + sayTool('set_geometry') + ' still reshapes it)' : 'hand-edited mesh';

	const big = tris.length > FACTS_MAX_TRIANGLES;
	if (big) summary.note = 'over ' + FACTS_MAX_TRIANGLES + ' triangles: loops, borders, sharp edges and symmetry are not worked out';
	else Object.assign(summary, topology(pos, faces, edges, min, max, info.keep));

	const faults = badFaces(faces, edges, runs, size);
	if (faults) summary.faults = faults;

	summary.say = sayFacts(summary);
	return narrowAnswer(faces, { summary, items: false });
}

/** @typedef {{loops?: number[][][][], rings?: number[][]}} NamedSets loops: each loop's edges as [a, b] positions; rings: each ring's faces */

/**
 * Loops, rings, borders, sharp edges, loose vertices, pieces, symmetry.
 * @param {number[][]} pos @param {{area: number, normal: number[], centre: number[], edges: string[], slot: number}[]} faces
 * @param {Map<string, {a: number, b: number, faces: number[], length: number}>} edges @param {number[]} min @param {number[]} max
 * @param {NamedSets} [keep] fw-mesh-tools T11: filled with the named loops' and rings' members
 */
function topology(pos, faces, edges, min, max, keep) {
	/** @type {string[][]} the edges at each vertex */
	const at = pos.map(() => []);
	for (const [k, e] of edges) {
		at[e.a].push(k);
		at[e.b].push(k);
	}
	const E = (/** @type {string} */ k) => /** @type {{a: number, b: number, faces: number[], length: number}} */ (edges.get(k));
	const other = (/** @type {string} */ k, /** @type {number} */ v) => (E(k).a === v ? E(k).b : E(k).a);
	/** where a set of vertices lies: a plane square to an axis when it is flat on one @param {Iterable<number>} verts */
	const lie = (verts) => {
		const lo = [Infinity, Infinity, Infinity];
		const hi = [-Infinity, -Infinity, -Infinity];
		for (const v of verts) for (let k = 0; k < 3; k++) {
			lo[k] = Math.min(lo[k], pos[v][k]);
			hi[k] = Math.max(hi[k], pos[v][k]);
		}
		const flat = [0, 1, 2].filter((k) => hi[k] - lo[k] < 1e-4);
		return { ...(flat.length === 1 ? { around: AXES[flat[0]], at: r3(lo[flat[0]]) } : {}), centre: [0, 1, 2].map((k) => r3((lo[k] + hi[k]) / 2)), size: [0, 1, 2].map((k) => r3(hi[k] - lo[k])) };
	};

	// open borders: edges with one face, chained
	const borderKeys = [...edges].filter(([, e]) => e.faces.length === 1).map(([k]) => k);
	const borders = chains(borderKeys, E, (k, v) => at[v].filter((x) => x !== k && E(x).faces.length === 1)).map((c) => ({ edges: c.keys.length, length: r3(c.keys.reduce((s, k) => s + E(k).length, 0)), closed: c.closed, ...lie(c.keys.flatMap((k) => [E(k).a, E(k).b])) }));
	const nonManifold = [...edges.values()].filter((e) => e.faces.length > 2).length;

	// loose vertices: a border vertex lying inside another border edge (the face on the far side was not cut there)
	let loose = 0;
	/** @type {number[][]} */
	const looseAt = [];
	if (borderKeys.length && borderKeys.length <= LOOSE_MAX_EDGES) {
		const borderVerts = new Set(borderKeys.flatMap((k) => [E(k).a, E(k).b]));
		for (const v of borderVerts) {
			const p = pos[v];
			const on = borderKeys.some((k) => {
				const e = E(k);
				if (e.a === v || e.b === v || e.length < 1e-9) return false;
				const a = pos[e.a];
				const d = [pos[e.b][0] - a[0], pos[e.b][1] - a[1], pos[e.b][2] - a[2]];
				const t = ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / (e.length * e.length);
				if (t <= 1e-6 || t >= 1 - 1e-6) return false;
				return Math.hypot(a[0] + d[0] * t - p[0], a[1] + d[1] * t - p[1], a[2] + d[2] * t - p[2]) < 1e-4;
			});
			if (on) {
				loose++;
				if (looseAt.length < 4) looseAt.push(p.map(r3));
			}
		}
	}

	// sharp edges: two faces meeting at more than SHARP_DEG
	const cosSharp = Math.cos((SHARP_DEG * Math.PI) / 180);
	let sharp = 0;
	let sharpLength = 0;
	for (const e of edges.values()) {
		if (e.faces.length !== 2) continue;
		const n1 = faces[e.faces[0]].normal;
		const n2 = faces[e.faces[1]].normal;
		if (n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2] < cosSharp) {
			sharp++;
			sharpLength += e.length;
		}
	}

	// edge loops: through a vertex of four edges, go on with the edge that shares no face with this one
	const across = (/** @type {string} */ k, /** @type {number} */ v) => {
		if (at[v].length !== 4) return [];
		const mine = new Set(E(k).faces);
		return at[v].filter((x) => x !== k && !E(x).faces.some((f) => mine.has(f)));
	};
	const loopChains = chains([...edges.keys()], E, across);
	const closedLoops = loopChains.filter((c) => c.closed && c.keys.length >= 3);
	if (keep) keep.loops = closedLoops.map((c) => c.keys.map((k) => [pos[E(k).a], pos[E(k).b]]));
	const loops = closedLoops.map((c, i) => ({ name: 'loop ' + (i + 1), edges: c.keys.length, length: r3(c.keys.reduce((s, k) => s + E(k).length, 0)), ...lie(c.keys.flatMap((k) => [E(k).a, E(k).b])) }));

	// face rings: through a quad, leave by the edge opposite the one you came in by
	/** the edge of quad f that shares no vertex with k @param {number} f @param {string} k */
	const opposite = (f, k) => faces[f].edges.find((x) => x !== k && E(x).a !== E(k).a && E(x).a !== E(k).b && E(x).b !== E(k).a && E(x).b !== E(k).b);
	/** @type {Set<string>} */
	const walked = new Set();
	/** @type {{faces: number, closed: boolean, verts: Set<number>, lean: number[], list: number[]}[]} */
	const strips = [];
	for (let f = 0; f < faces.length; f++) {
		if (faces[f].edges.length !== 4) continue;
		for (const start of faces[f].edges) {
			if (walked.has(f + ':' + start)) continue;
			/** @type {number[]} */
			const ring = [];
			let face = f;
			let enter = start;
			let closed = false;
			for (let guard = 0; guard <= faces.length; guard++) {
				const exit = opposite(face, enter);
				if (!exit) break;
				walked.add(face + ':' + enter);
				walked.add(face + ':' + exit);
				ring.push(face);
				const next = E(exit).faces.find((x) => x !== face);
				if (next === undefined || E(exit).faces.length !== 2 || faces[next].edges.length !== 4) break;
				if (next === f && exit === start) {
					closed = true;
					break;
				}
				face = next;
				enter = exit;
			}
			// how much its faces lean along each axis: a ring goes round the axis none of them faces
			const lean = [0, 1, 2].map((k) => ring.reduce((sum, x) => sum + Math.abs(faces[x].normal[k]), 0));
			if (closed && ring.length >= 3) strips.push({ list: ring, faces: ring.length, closed, verts: new Set(ring.flatMap((x) => faces[x].edges.flatMap((k) => [E(k).a, E(k).b]))), lean });
		}
	}
	if (keep) keep.rings = strips.map((s) => s.list);
	const rings = strips.map((s, i) => {
		const where = lie(s.verts);
		let thin = 0;
		for (let k = 1; k < 3; k++) if (s.lean[k] < s.lean[thin]) thin = k;
		return { name: 'ring ' + (i + 1), faces: s.faces, around: AXES[thin], from: r3(where.centre[thin] - where.size[thin] / 2), to: r3(where.centre[thin] + where.size[thin] / 2) };
	});

	// pieces: vertices joined by edges
	const parent = pos.map((_, i) => i);
	const find = (/** @type {number} */ i) => {
		while (parent[i] !== i) i = parent[i] = parent[parent[i]];
		return i;
	};
	for (const e of edges.values()) parent[find(e.a)] = find(e.b);
	const used = new Set();
	for (const e of edges.values()) used.add(find(e.a));

	// mirror symmetry through the middle of its box, per own axis
	// (every vertex AND every face centre has its mirror: a box without its top is not symmetric top to bottom)
	const symmetric = [0, 1, 2].filter((k) => {
		const mid = min[k] + max[k];
		const mirrored = (/** @type {number[][]} */ points) => {
			const keys = new Set(points.map((p) => key({ x: p[0], y: p[1], z: p[2] })));
			return points.every((p) => {
				const q = [...p];
				q[k] = mid - p[k];
				return keys.has(key({ x: q[0], y: q[1], z: q[2] }));
			});
		};
		return pos.length > 0 && mirrored(pos) && mirrored(faces.map((f) => f.centre));
	}).map((k) => AXES[k]);

	return {
		closed: borderKeys.length === 0 && nonManifold === 0,
		pieces: used.size,
		closedLoops: loops.length,
		openChains: loopChains.length - closedLoops.length,
		loops: loops.slice(0, FACTS_LISTED),
		closedRings: rings.length,
		rings: rings.slice(0, FACTS_LISTED),
		borders: { count: borders.length, edges: borderKeys.length, ...(borders.length ? { list: borders.slice(0, FACTS_LISTED) } : {}) },
		...(nonManifold ? { nonManifoldEdges: nonManifold } : {}),
		loose: { vertices: loose, ...(looseAt.length ? { at: looseAt } : {}), ...(borderKeys.length > LOOSE_MAX_EDGES ? { note: 'not searched: over ' + LOOSE_MAX_EDGES + ' border edges' } : {}) },
		sharp: { edges: sharp, length: r3(sharpLength), overDeg: SHARP_DEG },
		symmetric
	};
}

/**
 * Chain edges into runs: from each edge walk both ways with `next(edge, vertex)` (the edges that continue past that
 * vertex; exactly one = go on).
 * @param {string[]} keys @param {(k: string) => {a: number, b: number}} E @param {(k: string, v: number) => string[]} next
 * @returns {{keys: string[], closed: boolean}[]}
 */
function chains(keys, E, next) {
	const mine = new Set(keys);
	/** @type {Set<string>} */
	const seen = new Set();
	/** @type {{keys: string[], closed: boolean}[]} */
	const out = [];
	for (const start of keys) {
		if (seen.has(start)) continue;
		seen.add(start);
		const run = [start];
		let closed = false;
		for (const end of [E(start).b, E(start).a]) {
			let k = start;
			let v = end;
			for (;;) {
				const go = next(k, v).filter((x) => mine.has(x));
				if (go.length !== 1) break;
				if (go[0] === start) {
					closed = true;
					break;
				}
				if (seen.has(go[0])) break;
				k = go[0];
				seen.add(k);
				run.push(k);
				v = E(k).a === v ? E(k).b : E(k).a;
			}
			if (closed) break;
		}
		out.push({ keys: run, closed });
	}
	return out;
}

/** the sets that lie on planes square to one axis, as "3 around x (at -0.25, 0, 0.25)" @param {{around?: string, at?: number}[]} list */
function byAxis(list) {
	/** @type {Record<string, number[]>} */
	const groups = {};
	let free = 0;
	for (const l of list) {
		if (l.around === undefined || l.at === undefined) free++;
		else (groups[l.around] ??= []).push(l.at);
	}
	const parts = Object.entries(groups).map(([axis, ats]) => ats.length + ' around ' + axis + ' (at ' + [...new Set(ats)].sort((a, b) => a - b).slice(0, 8).join(', ') + ')');
	if (free) parts.push(free + ' not flat on an axis');
	return parts.join(', ');
}

/**
 * fw-mesh-tools (DESIGN 8.3 step 1): the faces that are wrong, by index, so the next call can select them:
 * flipped (wound against their neighbours: in each piece the smaller side of the winding, as recalc_normals would
 * turn them), zero-area (degenerate), non-manifold (on an edge that has more than two faces). Each fault lists its
 * count and the first FAULTS_LISTED indices; null when the mesh has none.
 * @param {{area: number}[]} faces @param {Map<string, {faces: number[]}>} edges @param {Map<string, number>[]} runs
 * @param {number[]} size @returns {any}
 */
function badFaces(faces, edges, runs, size) {
	const scale = Math.max(size[0], size[1], size[2], 1e-3);
	const zeroArea = [];
	for (let f = 0; f < faces.length; f++) if (faces[f].area <= 1e-9 * scale * scale) zeroArea.push(f);
	/** @type {Set<number>} */
	const nm = new Set();
	for (const e of edges.values()) if (e.faces.length > 2) for (const f of e.faces) nm.add(f);
	// winding: walk each piece across its two-face edges; a neighbour that runs the shared edge the SAME way is
	// wound against this face
	const side = new Int8Array(faces.length);
	const flipped = [];
	for (let start = 0; start < faces.length; start++) {
		if (side[start]) continue;
		side[start] = 1;
		const piece = [start];
		for (let i = 0; i < piece.length; i++) {
			const f = piece[i];
			for (const [k, dir] of runs[f]) {
				const e = edges.get(k);
				if (!e || e.faces.length !== 2) continue;
				const g = e.faces[0] === f ? e.faces[1] : e.faces[0];
				if (side[g] || g === f) continue;
				side[g] = runs[g].get(k) === dir ? -side[f] : side[f];
				piece.push(g);
			}
		}
		const minus = piece.filter((f) => side[f] < 0);
		const fewer = minus.length * 2 <= piece.length ? minus : piece.filter((f) => side[f] > 0);
		flipped.push(...fewer);
	}
	flipped.sort((a, b) => a - b);
	const list = (/** @type {number[]} */ a) => ({ count: a.length, faces: a.slice(0, FAULTS_LISTED) });
	const out = {
		...(flipped.length ? { flipped: list(flipped) } : {}),
		...(zeroArea.length ? { zeroArea: list(zeroArea) } : {}),
		...(nm.size ? { nonManifold: list([...nm].sort((a, b) => a - b)) } : {})
	};
	return Object.keys(out).length ? out : null;
}

/** @param {any} s the summary */
function sayFacts(s) {
	const c = s.counts;
	const kinds = [s.kinds.quads ? s.kinds.quads + ' quads' : '', s.kinds.triangles ? s.kinds.triangles + ' triangles' : '', s.kinds.ngons ? s.kinds.ngons + ' n-gons' : ''].filter(Boolean).join(', ');
	const parts = [(s.name ? s.name + ': ' : '') + c.faces + ' faces (' + kinds + '), ' + c.vertices + ' vertices, ' + c.edges + ' edges', s.size.join(' x ') + ' m'];
	if (s.closed !== undefined) {
		parts.push((s.closed ? 'closed' : 'OPEN: ' + s.borders.count + ' border' + (s.borders.count === 1 ? '' : 's') + ', ' + s.borders.edges + ' edges') + ', ' + s.pieces + ' piece' + (s.pieces === 1 ? '' : 's'));
		parts.push(s.closedLoops ? s.closedLoops + ' closed edge loop' + (s.closedLoops === 1 ? '' : 's') + ': ' + byAxis(s.loops) + (s.closedLoops > s.loops.length ? ' …' : '') : 'no closed edge loop');
		if (s.loose.vertices) parts.push(s.loose.vertices + ' loose vertices on a neighbouring face\'s edge (that face was not cut)');
		parts.push(s.sharp.edges + ' sharp edges');
		if (s.symmetric.length) parts.push('symmetric across ' + s.symmetric.join(', '));
	}
	if (s.faults) {
		const f = s.faults;
		const say = (/** @type {any} */ x, /** @type {string} */ what) => (x ? x.count + ' ' + what + ' (faces ' + x.faces.join(', ') + (x.count > x.faces.length ? ' …' : '') + ')' : '');
		parts.push('BAD FACES: ' + [say(f.flipped, 'flipped'), say(f.zeroArea, 'zero-area'), say(f.nonManifold, 'non-manifold')].filter(Boolean).join(', '));
	}
	if (s.shading) parts.push(s.shading + ' shaded');
	parts.push(s.made.startsWith('primitive') ? 'still a ' + s.made.split(' ')[1] + ' primitive' : 'hand-edited');
	return parts.join('; ');
}
