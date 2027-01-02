// Roadmap 110 (110-mesh-words) — the PURE half of edit_mesh's EDGES mode, its selection by WORDS and the pick it
// answers back (imports only its sibling core; the unit layer runs it).
//
// meshSelectCore picks faces and vertices by index, normal, box, slot or all. This adds the things a person says:
// EDGES as a third kind of element (a welded key pair, faceEdit's edgeKey: the diagonal inside a face is not one), and
// the words that turn one pick into another: loop, ring, border, grow, shrink, invert, linked, island, a WORLD box,
// like. One order, always: the filters AND together into a pick, then linked, loop / ring, border, grow, shrink,
// invert. The pick is answered back as data (count, bounds, area or length, the loops it holds), never as a dump.
import { vertexKey, directionOf, facesOf, verticesOf, applySelect, parseSelect, DIRECTION_WORDS } from './meshSelectCore.js';
import { noObject } from './objectRef.js';
import { narrowAnswer, NARROW_ITEMS, NARROW_ITEMS_MAX } from '../agent/narrowAnswer.js';

/** the element kinds edit_mesh selects */
export const SELECT_MODES = ['faces', 'vertices', 'edges'];
/** how many rows of a pick one answer lists (the narrow answer's default and cap) */
export const PICK_ITEMS = NARROW_ITEMS;
export const PICK_ITEMS_MAX = NARROW_ITEMS_MAX;

/** faceEdit's canonical welded edge key @param {string} a @param {string} b */
export const edgeKey = (a, b) => (a < b ? a + '|' + b : b + '|' + a);

/** @param {number} n */
const r3 = (n) => Math.round(n * 1000) / 1000 || 0;
/** @param {number[]} a @param {number[]} b */
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
/** @param {number[]} a @param {number[]} b */
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** @param {number[]} a @param {number[]} b */
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** @param {number[]} a */
const len = (a) => Math.hypot(a[0], a[1], a[2]);
/** @param {number[]} a */
const unit = (a) => {
	const l = len(a);
	return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};

/**
 * @typedef {{index: number, key: string, v: number[], faces: number[], a: number[], b: number[]}} EdgeRow
 * @typedef {{
 *   faces: {index: number, tris: number[], normal: number[], centroid: number[], slot?: number}[],
 *   vertices: {index: number, key: string, position: number[], normal: number[]}[],
 *   edges: EdgeRow[],
 *   edgeAt: Map<string, number>,
 *   faceEdges: number[][],
 *   faceArea: number[],
 *   ringed: boolean[],
 *   vertexEdges: number[][],
 *   vertexFaces: number[][]
 * }} Topo
 */

/**
 * The mesh as the words need it: faces (the partition's), welded vertices, and the REAL edges (a face's boundary; the
 * diagonal inside a quad is a triangulation artifact, as in Edit Mesh), each numbered in order of first use, with who
 * touches whom. `faceEdges[f]` is in ring order when the face is one closed loop (`ringed[f]`): a quad's edges 0 and 2
 * are then opposite.
 * @param {any[]} tris @param {number[][]} partition @param {number} [slots] @returns {Topo}
 */
export function meshTopo(tris, partition, slots) {
	const faces = facesOf(tris, partition, slots);
	const vertices = verticesOf(tris);
	/** @type {Map<string, number>} */
	const vertexAt = new Map(vertices.map((v) => [v.key, v.index]));
	/** @type {EdgeRow[]} */
	const edges = [];
	/** @type {Map<string, number>} */
	const edgeAt = new Map();
	/** @type {number[][]} */
	const faceEdges = [];
	/** @type {number[]} */
	const faceArea = [];
	/** @type {boolean[]} */
	const ringed = [];
	/** @type {number[][]} */
	const vertexEdges = vertices.map(() => []);
	/** @type {number[][]} */
	const vertexFaces = vertices.map(() => []);
	partition.forEach((face, fi) => {
		/** @type {Map<string, {n: number, from: string, to: string}>} */
		const use = new Map();
		/** @type {Set<number>} */
		const corners = new Set();
		let area = 0;
		for (const ti of face) {
			const t = tris[ti];
			if (!t) continue;
			const keys = [vertexKey(t[0]), vertexKey(t[1]), vertexKey(t[2])];
			area += len(cross([t[1].x - t[0].x, t[1].y - t[0].y, t[1].z - t[0].z], [t[2].x - t[0].x, t[2].y - t[0].y, t[2].z - t[0].z])) / 2;
			for (let e = 0; e < 3; e++) {
				corners.add(/** @type {number} */ (vertexAt.get(keys[e])));
				const from = keys[e];
				const to = keys[(e + 1) % 3];
				if (from === to) continue;
				const k = edgeKey(from, to);
				const seen = use.get(k);
				if (seen) seen.n++;
				else use.set(k, { n: 1, from, to });
			}
		}
		const border = [...use.values()].filter((u) => u.n === 1);
		// in ring order when the border is one closed loop
		/** @type {Map<string, {n: number, from: string, to: string}>} */
		const next = new Map();
		let simple = border.length >= 3;
		for (const u of border) {
			if (next.has(u.from)) simple = false;
			next.set(u.from, u);
		}
		let ordered = border;
		if (simple) {
			const walk = [];
			let at = border[0].from;
			for (let guard = 0; guard < border.length; guard++) {
				const u = next.get(at);
				if (!u) break;
				walk.push(u);
				at = u.to;
				if (at === border[0].from) break;
			}
			if (walk.length === border.length && at === border[0].from) ordered = walk;
			else simple = false;
		}
		/** @type {number[]} */
		const mine = [];
		for (const u of ordered) {
			const k = edgeKey(u.from, u.to);
			let ei = edgeAt.get(k);
			if (ei === undefined) {
				ei = edges.length;
				const [ka, kb] = k.split('|');
				const va = /** @type {number} */ (vertexAt.get(ka));
				const vb = /** @type {number} */ (vertexAt.get(kb));
				edges.push({ index: ei, key: k, v: [va, vb], faces: [], a: vertices[va].position, b: vertices[vb].position });
				edgeAt.set(k, ei);
				vertexEdges[va].push(ei);
				vertexEdges[vb].push(ei);
			}
			edges[ei].faces.push(fi);
			mine.push(ei);
		}
		faceEdges.push(mine);
		faceArea.push(area);
		ringed.push(simple);
		for (const vi of corners) vertexFaces[vi].push(fi);
	});
	return { faces, vertices, edges, edgeAt, faceEdges, faceArea, ringed, vertexEdges, vertexFaces };
}

/** an edge's middle @param {EdgeRow} e */
export const edgeMid = (e) => [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2, (e.a[2] + e.b[2]) / 2];
/** an edge's length @param {EdgeRow} e */
export const edgeLength = (e) => len(sub(e.b, e.a));

/** is face `f` a quad for the loop walks (four edges in one ring) @param {Topo} topo @param {number} f */
const isQuad = (topo, f) => topo.ringed[f] && topo.faceEdges[f].length === 4;

/**
 * The FACE LOOP through quad `f`, crossing its edges `pair` and `pair + 2` (Edit Mesh's walk: across each quad to the
 * opposite edge, on while exactly one other quad shares it). @param {Topo} topo @param {number} f @param {number} pair 0 or 1
 * @returns {{face: number, cross: number[]}[]} each quad with the two edges the loop crosses it by
 */
export function faceLoop(topo, f, pair) {
	if (!isQuad(topo, f)) return [];
	const start = topo.faceEdges[f];
	const a = pair % 2;
	const ring = [{ face: f, cross: [start[a], start[a + 2]] }];
	const seen = new Set([f]);
	for (const first of [start[a], start[a + 2]]) {
		let face = f;
		let edge = first;
		/** @type {{face: number, cross: number[]}[]} */
		const leg = [];
		for (let guard = 0; guard < topo.faces.length; guard++) {
			const others = topo.edges[edge].faces.filter((x) => x !== face);
			const next = others.length === 1 ? others[0] : -1;
			if (next < 0 || seen.has(next) || !isQuad(topo, next)) break;
			const at = topo.faceEdges[next].indexOf(edge);
			if (at < 0) break;
			seen.add(next);
			const out = topo.faceEdges[next][(at + 2) % 4];
			leg.push({ face: next, cross: [edge, out] });
			edge = out;
			face = next;
		}
		// the first leg runs backwards from the start: keep the whole walk in one direction
		if (first === start[a]) ring.unshift(...leg.reverse().map((r) => ({ face: r.face, cross: [r.cross[1], r.cross[0]] })));
		else ring.push(...leg);
	}
	return ring;
}

/** which of a quad's two edge pairs runs along local axis `axis` (0 x, 1 y, 2 z): the loop crossing those edges goes
 * AROUND that axis. -1 when neither does (a face square to the axis). @param {Topo} topo @param {number} f @param {number} axis */
export function pairAlong(topo, f, axis) {
	if (!isQuad(topo, f)) return -1;
	const along = (/** @type {number} */ ei) => Math.abs(unit(sub(topo.edges[ei].b, topo.edges[ei].a))[axis]);
	const e = topo.faceEdges[f];
	const score = [(along(e[0]) + along(e[2])) / 2, (along(e[1]) + along(e[3])) / 2];
	const best = score[1] > score[0] ? 1 : 0;
	return score[best] > 0.7 && score[best] > score[1 - best] + 0.1 ? best : -1;
}

/**
 * The EDGE LOOP through an edge: the chain running end to end. At each end it goes on to the edge that shares no
 * face with the current one, which exists only at a regular vertex, so it stops at poles (Edit Mesh's rule).
 * @param {Topo} topo @param {number} e @returns {number[]}
 */
export function edgeLoop(topo, e) {
	const keys = new Set([e]);
	for (const startVertex of topo.edges[e].v) {
		let current = e;
		let vertex = startVertex;
		for (let guard = 0; guard < topo.edges.length; guard++) {
			const mine = new Set(topo.edges[current].faces);
			const onward = topo.vertexEdges[vertex].filter((k) => k !== current && topo.edges[k].faces.every((f) => !mine.has(f)));
			if (onward.length !== 1) break;
			const next = onward[0];
			if (keys.has(next)) break;
			keys.add(next);
			vertex = topo.edges[next].v[0] === vertex ? topo.edges[next].v[1] : topo.edges[next].v[0];
			current = next;
		}
	}
	return [...keys];
}

/** The EDGE RING through an edge: the parallel rungs the face loop across it crosses. @param {Topo} topo @param {number} e */
export function edgeRing(topo, e) {
	const keys = new Set([e]);
	for (const f of topo.edges[e].faces) {
		const at = topo.faceEdges[f].indexOf(e);
		if (at < 0 || !isQuad(topo, f)) continue;
		for (const step of faceLoop(topo, f, at % 2)) for (const ei of step.cross) keys.add(ei);
	}
	return [...keys];
}

/**
 * The closed loops and open chains a set of edges forms (each edge once; a vertex with more than two picked edges
 * ends the chains that meet there). @param {Topo} topo @param {Iterable<number>} edgeIndices
 * @returns {{edges: number[], closed: boolean, length: number, center: number[]}[]} longest first
 */
export function edgeChains(topo, edgeIndices) {
	const set = new Set(edgeIndices);
	/** @type {Map<number, number[]>} */
	const at = new Map();
	for (const e of set) for (const v of topo.edges[e].v) at.set(v, [...(at.get(v) ?? []), e]);
	const seen = new Set();
	/** @type {{edges: number[], closed: boolean, length: number, center: number[]}[]} */
	const out = [];
	const walkFrom = (/** @type {number} */ e) => {
		const chain = [e];
		seen.add(e);
		for (const side of [0, 1]) {
			let vertex = topo.edges[e].v[side];
			for (let guard = 0; guard < set.size; guard++) {
				const here = at.get(vertex) ?? [];
				if (here.length !== 2) break;
				const next = here.find((k) => !seen.has(k));
				if (next === undefined) break;
				seen.add(next);
				if (side === 0) chain.unshift(next);
				else chain.push(next);
				vertex = topo.edges[next].v[0] === vertex ? topo.edges[next].v[1] : topo.edges[next].v[0];
			}
		}
		// closed = every vertex of the chain has exactly two of its edges
		/** @type {Map<number, number>} */
		const count = new Map();
		for (const k of chain) for (const v of topo.edges[k].v) count.set(v, (count.get(v) ?? 0) + 1);
		const closed = chain.length > 2 && [...count.values()].every((n) => n === 2);
		const c = [0, 0, 0];
		let length = 0;
		for (const k of chain) {
			const m = edgeMid(topo.edges[k]);
			const l = edgeLength(topo.edges[k]);
			for (let i = 0; i < 3; i++) c[i] += m[i] * l;
			length += l;
		}
		out.push({ edges: chain, closed, length, center: c.map((x) => x / (length || 1)) });
	};
	// open chains first, from their ends, so a chain is never started in its middle
	for (const e of set) if (!seen.has(e) && topo.edges[e].v.some((v) => (at.get(v) ?? []).length !== 2)) walkFrom(e);
	for (const e of set) if (!seen.has(e)) walkFrom(e);
	return out.sort((p, q) => q.edges.length - p.edges.length || p.edges[0] - q.edges[0]);
}

// ---- the select: what was asked ---------------------------------------------------------------------------------

const WORDS_HELP =
	'select words: loop (true, or the number of the face / edge it runs through, or in faces mode the axis it goes around: "x", "y", "z", or the name summary gives: "loop 2"), ring (edges: the parallel rungs; "ring 1" = summary\'s ring), border (true = the rim of the pick; or a direction word: the rim of the faces facing that way), grow: n, shrink: n, invert, linked, outer (faces that see out: not a sill or floor inside an opening), largest (the biggest connected piece of the pick), island: n (a UV island as uv_islands numbers them), marked: crease | sharp | seam, world: {box: {min, max}} (a box in WORLD metres), like: n (elements like number n), newLoop: n (a loop the last loop_cut of this call made). A list of selects [{...}, {...}] picks their union';

/** @param {any} v */
const isIndex = (v) => Number.isInteger(v) && v >= 0;

/**
 * Check a `select` with its words. The filters are meshSelectCore's (parseSelect); a word that names its own start
 * (loop / ring: n, border, island, like, a world box) needs none.
 * @param {any} select @param {'faces'|'vertices'|'edges'} [as] the mode the select is read in when it names none
 *   (an edge op's select is an edge select)
 * @returns {{mode: 'faces'|'vertices'|'edges'|null, base: any, words: {loop: true|number|null, loopAxis: number|null, ring: true|number|null, border: boolean, borderNormal: number[]|null, grow: number, shrink: number, invert: boolean, linked: boolean, island: number[]|null, marked: string|null, worldBox: {min: number[], max: number[]}|null, like: {index: number, by: string|null}|null, newLoop: number|'all'|null, angle: number}, wordy: boolean} | {error: string}}
 */
export function parseSelectWords(select, as) {
	// fw-mesh-tools T3 (owner, 5 Dec): a LIST of selects picks what any of them picks (two faces for a bridge)
	if (Array.isArray(select)) {
		if (select.length < 1 || select.length > SELECT_UNION_MAX) return { error: 'select: a list of 1-' + SELECT_UNION_MAX + ' selects (their union), got ' + select.length };
		const readAs = select[0]?.mode ?? as;
		/** @type {any[]} */
		const any = [];
		for (let i = 0; i < select.length; i++) {
			if (Array.isArray(select[i])) return { error: 'select[' + i + ']: one select, not a list' };
			const one = parseSelectWords(select[i], readAs);
			if ('error' in one) return { error: '[' + i + '].' + one.error.replace(/^select\.?/, 'select.').replace(/^select\.:/, 'select:') };
			if ((one.mode ?? readAs ?? 'faces') !== (readAs ?? 'faces')) return { error: 'select[' + i + '].mode: every select of a list reads the same mode (' + (readAs ?? 'faces') + ')' };
			any.push(one);
		}
		return /** @type {any} */ ({ mode: select[0]?.mode ?? null, base: null, words: { ...any[0].words }, wordy: true, any });
	}
	if (!select || typeof select !== 'object') return /** @type {{error: string}} */ (parseSelect(select));
	if (select.mode !== undefined && !SELECT_MODES.includes(select.mode)) return { error: 'select.mode: "faces" (the default), "vertices" or "edges", got ' + JSON.stringify(select.mode).slice(0, 40) };
	const mode = select.mode ?? null;
	const readAs = mode ?? as ?? 'faces';
	/** @type {any} */
	const words = { loop: null, loopAxis: null, ring: null, border: false, borderNormal: null, grow: 0, shrink: 0, invert: false, linked: false, outer: false, largest: false, named: null, island: null, marked: null, worldBox: null, like: null, newLoop: null };
	if (select.newLoop !== undefined) {
		if (select.newLoop !== 'all' && !isIndex(select.newLoop)) return { error: 'select.newLoop: which of the loops the last loop_cut of this call made, counted from 0 (around: from the low end of the axis), or "all"' };
		words.newLoop = select.newLoop;
	}
	for (const k of ['loop', 'ring']) {
		const v = select[k];
		if (v === undefined || v === false) continue;
		const named = typeof v === 'string' ? /^\s*(loop|ring)\s*#?(\d+)\s*$/i.exec(v) : null;
		if (v === true || isIndex(v)) words[k] = v;
		// fw-mesh-tools T11 (owner, 5 Dec): a loop or ring by the name summary gives it ("loop 2", "ring 1")
		else if (named && Number(named[2]) >= 1) words.named = { kind: named[1].toLowerCase(), n: Number(named[2]) };
		else if (typeof v === 'string' && directionOf(v)) {
			const d = /** @type {number[]} */ (directionOf(v));
			if (readAs === 'edges') {
				// "the top ring of edges": the rim of the faces facing that way
				words.border = true;
				words.borderNormal = d;
			} else if (k === 'loop') {
				words.loop = true;
				words.loopAxis = d.map(Math.abs).indexOf(Math.max(...d.map(Math.abs)));
			} else return { error: 'select.ring: an edge word (mode "edges"); faces have loops' };
		} else return { error: 'select.' + k + ': true (through the pick), the number of the ' + (k === 'ring' ? 'edge' : 'face / edge') + ' it runs through, or a direction word' };
	}
	if (select.border !== undefined && select.border !== false) {
		if (select.border === true) words.border = true;
		else {
			const d = directionOf(select.border);
			if (!d) return { error: 'select.border: true (the rim of the pick; of the whole mesh = its open border) or a direction: ' + DIRECTION_WORDS };
			words.border = true;
			words.borderNormal = d;
		}
	}
	for (const k of ['grow', 'shrink']) {
		const v = select[k];
		if (v === undefined || v === false) continue;
		const n = v === true ? 1 : v;
		if (!Number.isInteger(n) || n < 1 || n > 50) return { error: 'select.' + k + ': how many steps, 1-50' };
		words[k] = n;
	}
	for (const k of ['invert', 'linked', 'outer', 'largest']) {
		if (select[k] === undefined) continue;
		if (typeof select[k] !== 'boolean') return { error: 'select.' + k + ': true or false' };
		words[k] = select[k];
	}
	// fw-mesh-features stage 3: the edges carrying a mark (Edit Mesh's Select creased / sharp / seam)
	if (select.marked !== undefined) {
		if (!['crease', 'sharp', 'seam'].includes(select.marked)) return { error: "select.marked: 'crease', 'sharp' or 'seam' (the edges carrying that mark)" };
		words.marked = select.marked;
	}
	if (select.island !== undefined) {
		const list = Array.isArray(select.island) ? select.island : [select.island];
		if (!list.length || !list.every(isIndex)) return { error: 'select.island: a UV island number from uv_islands (or a list of them)' };
		words.island = list;
	}
	let localBox = select.box;
	if (select.world !== undefined && select.world !== false) {
		const box = select.world === true ? select.box : select.world?.box;
		const parsed = parseSelect({ box });
		if ('error' in parsed || !parsed.box) return { error: 'select.world: {"box": {"min": [x, y, z], "max": [x, y, z]}} in WORLD metres (y up)' };
		words.worldBox = parsed.box;
		if (select.world === true) localBox = undefined;
	}
	if (select.like !== undefined) {
		const index = typeof select.like === 'object' && select.like ? select.like.index : select.like;
		const by = typeof select.like === 'object' && select.like ? select.like.by : undefined;
		if (!isIndex(index)) return { error: 'select.like: the number of the element to match (from a preview), or {"index": n, "by": "area" | "normal" | "sides" | "slot" | "length" | "direction"}' };
		if (by !== undefined && !['area', 'normal', 'sides', 'slot', 'length', 'direction', 'edges'].includes(by)) return { error: 'select.like.by: area, normal, sides or slot (faces); length or direction (edges); edges (vertices: how many meet there)' };
		words.like = { index, by: by ?? null };
	}
	const filtered = select.all === true || select.indices !== undefined || select.normal !== undefined || localBox !== undefined || select.slot !== undefined || select.part !== undefined;
	const started = words.newLoop !== null || !!words.named || isIndex(words.loop) || isIndex(words.ring) || words.borderNormal || words.island || words.marked || words.worldBox || words.like || (words.border && !words.borderNormal);
	if (!filtered && !started) return { error: 'select: give indices, normal, box, slot, part or all: true; or a word: ' + WORDS_HELP };
	/** @type {any} */
	let base = null;
	if (filtered) {
		base = parseSelect({ all: select.all, indices: select.indices, normal: select.normal, angle: select.angle, box: localBox, slot: select.slot, part: select.part });
		if ('error' in base) return base;
	} else if (select.angle !== undefined && (!Number.isFinite(Number(select.angle)) || Number(select.angle) < 0 || Number(select.angle) > 180)) return { error: 'select.angle: degrees, 0-180 (default 30)' };
	const wordy = !!(words.newLoop !== null || words.named || words.loop !== null || words.ring !== null || words.border || words.grow || words.shrink || words.invert || words.linked || words.outer || words.largest || words.island || words.marked || words.worldBox || words.like);
	return { mode, base, words: { ...words, angle: select.angle === undefined ? 30 : Number(select.angle) }, wordy };
}

/** named loops and rings are worked out up to this many triangles (meshFacts' FACTS_MAX_TRIANGLES) */
export const NAMED_MAX_TRIANGLES = 60000;

/**
 * fw-mesh-tools T11: summary's named loops and rings as this topology numbers them (edges by their welded ends, faces
 * by the partition's index), or null over the limit.
 * @param {Topo} topo @param {import('./meshFactsCore.js').NamedSets} keep the sets meshFacts filled
 */
export function namedSetsOn(topo, keep) {
	if (!keep.loops || !keep.rings) return null;
	const at = (/** @type {number[]} */ p) => vertexKey({ x: p[0], y: p[1], z: p[2] });
	const loops = keep.loops.map((edges) => {
		/** @type {Set<number>} */
		const set = new Set();
		for (const [a, b] of edges) {
			const e = topo.edgeAt.get(edgeKey(at(a), at(b)));
			if (e !== undefined) set.add(e);
		}
		return set;
	});
	return { loops, rings: keep.rings.map((faces) => new Set(faces)) };
}

/** how many selects a list may union */
export const SELECT_UNION_MAX = 8;

/** the full text of the words, for the tool's help */
export const SELECT_WORDS_HELP = WORDS_HELP;

// ---- the select: what it picks ----------------------------------------------------------------------------------

/** @param {number[]} p @param {{min: number[], max: number[]}} b */
const inBox = (p, b) => p.every((v, i) => v >= b.min[i] - 1e-6 && v <= b.max[i] + 1e-6);

/** every face of `topo` reached from `seed` through shared vertices @param {Topo} topo @param {Set<number>} seed */
function linkedFaces(topo, seed) {
	const out = new Set(seed);
	const queue = [...seed];
	/** @type {number[][]} face -> its vertices */
	const corners = topo.faces.map(() => []);
	topo.vertexFaces.forEach((list, vi) => list.forEach((f) => corners[f].push(vi)));
	while (queue.length) {
		const f = /** @type {number} */ (queue.pop());
		for (const vi of corners[f]) for (const g of topo.vertexFaces[vi]) if (!out.has(g)) (out.add(g), queue.push(g));
	}
	return out;
}

/** the vertices of a set of edges @param {Topo} topo @param {Iterable<number>} edges */
const verticesOfEdges = (topo, edges) => {
	const out = new Set();
	for (const e of edges) for (const v of topo.edges[e].v) out.add(v);
	return /** @type {Set<number>} */ (out);
};

/**
 * What a parsed select picks on a mesh.
 * @param {Topo} topo @param {'faces'|'vertices'|'edges'} mode @param {ReturnType<typeof parseSelectWords>} parsed
 * @param {{toWorld?: (p: number[]) => number[], islandOfFace?: (f: number) => number, islands?: number, newLoops?: number[][], tris?: any[], named?: {loops: Set<number>[], rings: Set<number>[]} | null, markedEdges?: Set<number>}} [ctx]
 *   named = the members of summary's named loops (edge numbers) and rings (face numbers); tris = the mesh's triangles (select.outer casts its rays at them); toWorld = a local point in world metres (a world box needs it); islandOfFace = a face's UV island number;
 *   newLoops = the edge numbers of each loop the call's last loop_cut made
 * @returns {{picked: number[], outOfRange: number[], note?: string} | {error: string}} element numbers, ascending
 */
export function pickByWords(topo, mode, parsed, ctx = {}) {
	if ('error' in parsed) return parsed;
	// fw-mesh-tools T3: a list = the union of what each select picks
	const any = /** @type {any} */ (parsed).any;
	if (any) {
		/** @type {Set<number>} */
		const all = new Set();
		/** @type {Set<number>} */
		const out = new Set();
		/** @type {string[]} */
		const notes = [];
		for (let i = 0; i < any.length; i++) {
			const r = pickByWords(topo, mode, any[i], ctx);
			if ('error' in r) return { error: '[' + i + '] ' + r.error };
			r.picked.forEach((n) => all.add(n));
			r.outOfRange.forEach((n) => out.add(n));
			if (r.note) notes.push(r.note);
		}
		return { picked: [...all].sort((a, b) => a - b), outOfRange: [...out], ...(notes.length ? { note: notes.join('; ') } : {}) };
	}
	const { base, words } = parsed;
	const w = /** @type {any} */ (words);
	const rows = mode === 'faces' ? topo.faces : mode === 'vertices' ? topo.vertices : topo.edges;
	const total = rows.length;
	/** @type {number[]} */
	let outOfRange = [];
	/** @type {string | undefined} */
	let note;
	/** @type {Set<number> | null} null = nothing has picked yet */
	let pick = null;
	const narrow = (/** @type {(i: number) => boolean} */ keep) => {
		const from = pick ?? new Set(rows.map((r) => r.index));
		pick = new Set([...from].filter(keep));
	};
	// the faces a face filter keeps (normal, slot, island): in edges mode an edge is in when one of its faces is
	const cosOf = (/** @type {number} */ angle) => Math.cos((angle * Math.PI) / 180);
	const facesFacing = (/** @type {number[]} */ d, /** @type {number} */ angle) => new Set(topo.faces.filter((f) => dot(f.normal, d) >= cosOf(angle) - 1e-9).map((f) => f.index));

	if (base) {
		if (mode === 'faces') {
			const r = applySelect(topo.faces, base, (f) => f.centroid);
			outOfRange = r.outOfRange;
			pick = new Set(r.picked.map((f) => f.index));
		} else if (mode === 'vertices') {
			const r = applySelect(topo.vertices, base, (v) => v.position);
			outOfRange = r.outOfRange;
			pick = new Set(r.picked.map((v) => v.index));
		} else {
			outOfRange = base.indices ? base.indices.filter((/** @type {number} */ i) => i >= total) : [];
			const wanted = base.indices ? new Set(base.indices) : null;
			const facing = base.normal || base.partTris || (base.slotIndex !== null && base.slotIndex !== undefined)
				? new Set(applySelect(topo.faces, { ...base, indices: null, box: null }, (f) => f.centroid).picked.map((f) => f.index))
				: null;
			pick = new Set(
				topo.edges
					.filter((e) => {
						if (wanted && !wanted.has(e.index)) return false;
						if (facing && !e.faces.some((f) => facing.has(f))) return false;
						if (base.box && !(inBox(e.a, base.box) && inBox(e.b, base.box))) return false;
						return true;
					})
					.map((e) => e.index)
			);
		}
	}
	if (w.newLoop !== null && w.newLoop !== undefined) {
		if (mode === 'faces') return { error: 'select.newLoop: the new loops are edges; use mode "edges" (or "vertices")' };
		const loops = ctx.newLoops ?? [];
		if (!loops.length) return { error: 'select.newLoop: no loop_cut with around / through ran before this op in this call' };
		if (w.newLoop !== 'all' && w.newLoop >= loops.length) return { error: 'select.newLoop: the last loop_cut made ' + loops.length + (loops.length === 1 ? ' loop (0)' : ' loops (0 to ' + (loops.length - 1) + ')') };
		const mine = new Set(w.newLoop === 'all' ? loops.flat() : loops[w.newLoop]);
		if (mode === 'edges') narrow((i) => mine.has(i));
		else {
			const ends = verticesOfEdges(topo, mine);
			narrow((i) => ends.has(i));
		}
	}
	if (w.named) {
		const sets = ctx.named;
		if (!sets) return { error: 'select.' + w.named.kind + ': named loops and rings are worked out up to ' + NAMED_MAX_TRIANGLES + ' triangles (as summary does)' };
		const list = w.named.kind === 'loop' ? sets.loops : sets.rings;
		const one = list[w.named.n - 1];
		if (!one) return { error: 'select.' + w.named.kind + ': "' + w.named.kind + ' ' + w.named.n + '" does not exist: summary names ' + (list.length ? w.named.kind + ' 1 to ' + w.named.kind + ' ' + list.length : 'none') + ' on the mesh as it is now' };
		if (w.named.kind === 'loop') {
			if (mode === 'faces') return { error: 'select.loop: "loop ' + w.named.n + '" is edges; use mode "edges" (or "vertices")' };
			if (mode === 'edges') narrow((i) => one.has(i));
			else {
				const ends = verticesOfEdges(topo, one);
				narrow((i) => ends.has(i));
			}
		} else if (mode === 'faces') narrow((i) => one.has(i));
		else if (mode === 'edges') narrow((i) => topo.edges[i].faces.some((f) => one.has(f)));
		else {
			/** @type {Set<number>} */
			const ends = new Set();
			topo.vertexFaces.forEach((list, vi) => list.some((f) => one.has(f)) && ends.add(vi));
			narrow((i) => ends.has(i));
		}
	}
	if (w.worldBox) {
		if (!ctx.toWorld) return { error: 'select.world: this object has no place in the world to measure from' };
		const toWorld = ctx.toWorld;
		const inside = (/** @type {number[]} */ p) => inBox(toWorld(p), w.worldBox);
		if (mode === 'faces') narrow((i) => inside(topo.faces[i].centroid));
		else if (mode === 'vertices') narrow((i) => inside(topo.vertices[i].position));
		else narrow((i) => inside(topo.edges[i].a) && inside(topo.edges[i].b));
	}
	if (w.island) {
		if (!ctx.islandOfFace) return { error: 'select.island: this mesh has no texture coordinates (no UV islands)' };
		const bad = w.island.filter((/** @type {number} */ n) => n >= (ctx.islands ?? 0));
		if (bad.length) return { error: 'select.island: ' + bad.slice(0, 5).join(', ') + ' out of range; island numbers from uv_islands, 0 to ' + ((ctx.islands ?? 0) - 1) };
		const want = new Set(w.island);
		const islandOf = ctx.islandOfFace;
		const inIsland = (/** @type {number} */ f) => want.has(islandOf(f));
		if (mode === 'faces') narrow(inIsland);
		else if (mode === 'vertices') narrow((i) => topo.vertexFaces[i].some(inIsland));
		else narrow((i) => topo.edges[i].faces.some(inIsland));
	}
	if (w.marked) {
		const mine = ctx.markedEdges ?? new Set();
		if (mode === 'edges') narrow((i) => mine.has(i));
		else if (mode === 'vertices') {
			const ends = verticesOfEdges(topo, mine);
			narrow((i) => ends.has(i));
		} else narrow((f) => topo.faceEdges[f].some((/** @type {number} */ e) => mine.has(e)));
	}
	if (w.like) {
		const i = w.like.index;
		if (i >= total) return { error: 'select.like: ' + mode + ' ' + i + ' does not exist (preview with ops: [])' };
		const near = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ tol) => Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b), 1e-9);
		const by = w.like.by;
		if (mode === 'faces') {
			const sides = (/** @type {number} */ f) => topo.faceEdges[f].length;
			const ref = topo.faces[i];
			if (by && !['area', 'normal', 'sides', 'slot'].includes(by)) return { error: 'select.like.by: faces match by area, normal, sides or slot' };
			narrow((f) => {
				if (by === 'normal') return dot(topo.faces[f].normal, ref.normal) >= cosOf(5);
				if (by === 'slot') return (topo.faces[f].slot ?? 0) === (ref.slot ?? 0);
				if (by === 'sides') return sides(f) === sides(i);
				if (by === 'area') return near(topo.faceArea[f], topo.faceArea[i], 0.05);
				return sides(f) === sides(i) && near(topo.faceArea[f], topo.faceArea[i], 0.05);
			});
		} else if (mode === 'edges') {
			if (by && !['length', 'direction'].includes(by)) return { error: 'select.like.by: edges match by length or direction' };
			const ref = topo.edges[i];
			const dir = unit(sub(ref.b, ref.a));
			narrow((e) => {
				const row = topo.edges[e];
				if (by === 'direction') return Math.abs(dot(unit(sub(row.b, row.a)), dir)) >= cosOf(5);
				return near(edgeLength(row), edgeLength(ref), 0.02) && (row.faces.length === 1) === (ref.faces.length === 1);
			});
		} else {
			if (by && by !== 'edges') return { error: 'select.like.by: vertices match by edges (how many meet there)' };
			narrow((v) => topo.vertexEdges[v].length === topo.vertexEdges[i].length);
		}
	}
	/** @type {Set<number>} */
	let now = pick ?? new Set();

	// linked: everything joined to the pick
	if (w.linked) {
		if (!now.size) return { error: 'select.linked: pick something first (indices, normal, box …), linked grows it to its whole piece' };
		const seedFaces = mode === 'faces' ? now : new Set([...now].flatMap((i) => (mode === 'edges' ? topo.edges[i].faces : topo.vertexFaces[i])));
		const whole = linkedFaces(topo, seedFaces);
		if (mode === 'faces') now = whole;
		else if (mode === 'edges') now = new Set(topo.edges.filter((e) => e.faces.some((f) => whole.has(f))).map((e) => e.index));
		else now = new Set(topo.vertices.filter((v) => topo.vertexFaces[v.index].some((f) => whole.has(f))).map((v) => v.index));
	}

	// loop / ring
	if (w.loop !== null || w.ring !== null) {
		if (mode === 'vertices') return { error: 'select.loop / ring: faces and edges have loops; use mode "edges" (an op on edges moves their vertices)' };
		const anchor = w.loop !== null ? w.loop : w.ring;
		if (isIndex(anchor) && anchor >= total) return { error: 'select.' + (w.loop !== null ? 'loop' : 'ring') + ': ' + mode + ' ' + anchor + ' does not exist (preview with ops: [])' };
		const seeds = isIndex(anchor) ? [anchor] : [...now].sort((a, b) => a - b);
		if (!seeds.length) return { error: 'select.' + (w.loop !== null ? 'loop' : 'ring') + ': nothing to run it through; pick a ' + (mode === 'faces' ? 'face' : 'edge') + ' (indices, normal, box) or give its number' };
		const grown = new Set();
		if (mode === 'faces') {
			if (w.ring !== null) return { error: 'select.ring: an edge word (mode "edges"); faces have loops' };
			let quads = 0;
			let ambiguous = 0;
			const done = new Set();
			for (const f of seeds) {
				if (!isQuad(topo, f)) continue;
				quads++;
				if (done.has(f)) continue;
				let pair;
				if (w.loopAxis !== null) {
					pair = pairAlong(topo, f, w.loopAxis);
					if (pair < 0) continue;
				} else {
					// the loop the pick lies along; a quad on its own lies on two
					const loops = [faceLoop(topo, f, 0), faceLoop(topo, f, 1)];
					const overlap = loops.map((l) => l.filter((s) => now.has(s.face) || s.face === f).length);
					pair = overlap[1] > overlap[0] ? 1 : 0;
					if (overlap[0] === overlap[1]) ambiguous++;
				}
				for (const s of faceLoop(topo, f, pair)) (grown.add(s.face), done.add(s.face));
			}
			if (!quads) return { error: 'select.loop: a face loop runs through QUADS; the pick holds none' };
			if (!grown.size) return { error: 'select.loop: no picked quad has a loop around ' + 'xyz'[w.loopAxis] + ' (its edges do not run along that axis)' };
			if (ambiguous) note = 'a quad lies on two loops: this is the one across its first edge; loop: "x" | "y" | "z" names the axis the loop goes around';
		} else {
			for (const e of seeds) for (const k of w.loop !== null ? edgeLoop(topo, e) : edgeRing(topo, e)) grown.add(k);
		}
		now = /** @type {Set<number>} */ (grown);
	}

	// border: the rim
	if (w.border) {
		if (mode === 'faces') {
			const from = w.borderNormal ? facesFacing(w.borderNormal, w.angle) : now;
			const set = w.borderNormal && pick ? new Set([...from].filter((f) => now.has(f))) : from;
			if (!set.size) return { error: 'select.border: nothing to take the rim of' };
			now = new Set([...set].filter((f) => topo.faceEdges[f].some((e) => topo.edges[e].faces.filter((g) => set.has(g)).length === 1)));
		} else {
			// the faces the pick covers: named by the direction, or the faces whose every edge (vertex) is picked
			/** @type {Set<number>} */
			let covered;
			if (w.borderNormal) covered = facesFacing(w.borderNormal, w.angle);
			else if (!pick && !w.linked && w.loop === null && w.ring === null) covered = new Set(topo.faces.map((f) => f.index));
			else if (mode === 'edges') covered = new Set(topo.faces.filter((f) => topo.faceEdges[f.index].length && topo.faceEdges[f.index].every((e) => now.has(e))).map((f) => f.index));
			else {
				/** @type {number[][]} */
				const corners = topo.faces.map(() => []);
				topo.vertexFaces.forEach((list, vi) => list.forEach((f) => corners[f].push(vi)));
				covered = new Set(topo.faces.filter((f) => corners[f.index].length && corners[f.index].every((v) => now.has(v))).map((f) => f.index));
			}
			// a pick that covers no whole face (a few edges, a thin box) has no rim of its own: then the mesh's own open
			// border, among the pick ("the border edges inside this box")
			if (!covered.size) covered = new Set(topo.faces.map((f) => f.index));
			const rim = new Set(topo.edges.filter((e) => e.faces.filter((f) => covered.has(f)).length === 1).map((e) => e.index));
			// with a direction the rim is the answer, narrowed by whatever else was picked; else the rim among the pick
			const within = w.borderNormal ? (pick ? now : null) : pick || w.linked || w.loop !== null || w.ring !== null ? now : null;
			if (mode === 'edges') now = new Set([...rim].filter((e) => !within || within.has(e)));
			else {
				const rimVerts = verticesOfEdges(topo, rim);
				now = new Set([...rimVerts].filter((v) => !within || within.has(v)));
			}
		}
	}

	// grow / shrink by steps
	const neighbours = (/** @type {Set<number>} */ set) => {
		const out = new Set(set);
		if (mode === 'faces') {
			const touched = new Set();
			topo.vertexFaces.forEach((list, vi) => list.some((f) => set.has(f)) && touched.add(vi));
			topo.vertexFaces.forEach((list, vi) => touched.has(vi) && list.forEach((f) => out.add(f)));
		} else if (mode === 'edges') {
			for (const v of verticesOfEdges(topo, set)) for (const e of topo.vertexEdges[v]) out.add(e);
		} else {
			for (const v of set) for (const e of topo.vertexEdges[v]) for (const u of topo.edges[e].v) out.add(u);
		}
		return /** @type {Set<number>} */ (out);
	};
	// fw-mesh-tools T2 (owner, 5 Dec: a normal pick reached the sills and floors inside openings three times): outer
	// keeps the faces that see out, largest the biggest connected piece; both before grow / shrink / invert
	if (w.outer) {
		if (mode !== 'faces') return { error: 'select.outer: a faces word (the faces that see out); for their edges pick the faces, then select {mode: "edges", border: true} on the next op' };
		const r = outerFaces(topo, now, ctx.tris);
		if ('error' in r) return r;
		if (r.dropped) note = (note ? note + '; ' : '') + 'outer left out ' + r.dropped + ' face(s) that face into the object';
		now = r.kept;
	}
	if (w.largest) {
		const r = largestPiece(topo, mode, now);
		if (r.pieces > 1) note = (note ? note + '; ' : '') + 'largest kept 1 of ' + r.pieces + ' pieces';
		now = r.kept;
	}
	for (let i = 0; i < w.grow; i++) now = neighbours(now);
	for (let i = 0; i < w.shrink; i++) {
		// shrink = grow the rest: an element stays while nothing unpicked touches it
		const rest = new Set(rows.map((r) => r.index).filter((k) => !now.has(k)));
		const eaten = neighbours(rest);
		now = new Set([...now].filter((k) => !eaten.has(k)));
	}
	if (w.invert) now = new Set(rows.map((r) => r.index).filter((k) => !now.has(k)));
	return { picked: [...now].sort((a, b) => a - b), outOfRange, ...(note ? { note } : {}) };
}

/** a ray against a triangle (Moller-Trumbore): the distance along `d`, or -1 @param {number[]} o @param {number[]} d @param {any[]} t */
function rayHit(o, d, t) {
	const e1 = [t[1].x - t[0].x, t[1].y - t[0].y, t[1].z - t[0].z];
	const e2 = [t[2].x - t[0].x, t[2].y - t[0].y, t[2].z - t[0].z];
	const p = cross(d, e2);
	const det = dot(e1, p);
	if (Math.abs(det) < 1e-12) return -1;
	const inv = 1 / det;
	const s = [o[0] - t[0].x, o[1] - t[0].y, o[2] - t[0].z];
	const u = dot(s, p) * inv;
	if (u < -1e-9 || u > 1 + 1e-9) return -1;
	const q = cross(s, e1);
	const v = dot(d, q) * inv;
	if (v < -1e-9 || u + v > 1 + 1e-9) return -1;
	return dot(e2, q) * inv;
}

/** the most triangle tests `outer` runs (picked faces x triangles) */
export const OUTER_TESTS_MAX = 20_000_000;

/**
 * fw-mesh-tools T2: the picked faces that SEE OUT: a ray from the face's centre along its normal leaves the object
 * without meeting another of its triangles (a window sill faces up but looks at the lintel; a tunnel floor at its roof).
 * @param {Topo} topo @param {Set<number>} pick @param {any[] | undefined} tris the mesh's triangles (local)
 * @returns {{kept: Set<number>, dropped: number} | {error: string}}
 */
export function outerFaces(topo, pick, tris) {
	if (!tris) return { error: 'select.outer: the mesh triangles are not at hand here' };
	if (pick.size * tris.length > OUTER_TESTS_MAX) return { error: 'select.outer: too many faces x triangles to test (' + pick.size + ' x ' + tris.length + '); narrow the pick first (a box), or use largest' };
	let size = 0;
	for (const t of tris) for (const c of t) size = Math.max(size, Math.abs(c.x), Math.abs(c.y), Math.abs(c.z));
	const lift = Math.max(size, 1e-3) * 1e-5;
	/** @type {Set<number>} */
	const kept = new Set();
	for (const f of pick) {
		const face = topo.faces[f];
		const own = new Set(face.tris);
		const o = face.centroid.map((c, i) => c + face.normal[i] * lift);
		let blocked = false;
		for (let ti = 0; ti < tris.length && !blocked; ti++) {
			if (own.has(ti) || !tris[ti]) continue;
			if (rayHit(o, face.normal, tris[ti]) > lift) blocked = true;
		}
		if (!blocked) kept.add(f);
	}
	return { kept, dropped: pick.size - kept.size };
}

/**
 * fw-mesh-tools T2: the biggest connected piece of a pick (faces joined by an edge, by area; edges by a vertex, by
 * length; vertices by an edge, by count); ties keep the piece with the lowest element number.
 * @param {Topo} topo @param {'faces'|'vertices'|'edges'} mode @param {Set<number>} pick
 * @returns {{kept: Set<number>, pieces: number}}
 */
export function largestPiece(topo, mode, pick) {
	/** @param {number} i @returns {number[]} */
	const next = (i) =>
		mode === 'faces'
			? topo.faceEdges[i].flatMap((e) => topo.edges[e].faces)
			: mode === 'edges'
				? topo.edges[i].v.flatMap((v) => topo.vertexEdges[v])
				: topo.vertexEdges[i].flatMap((e) => topo.edges[e].v);
	/** @param {number} i */
	const sizeOf = (i) => (mode === 'faces' ? topo.faceArea[i] : mode === 'edges' ? len(topo.edges[i].a.map((c, k) => topo.edges[i].b[k] - c)) : 1);
	const seen = new Set();
	/** @type {Set<number>} */
	let best = new Set();
	let bestSize = -1;
	let pieces = 0;
	for (const start of [...pick].sort((a, b) => a - b)) {
		if (seen.has(start)) continue;
		pieces++;
		const piece = new Set([start]);
		seen.add(start);
		const queue = [start];
		let total = 0;
		while (queue.length) {
			const i = /** @type {number} */ (queue.pop());
			total += sizeOf(i);
			for (const j of next(i)) if (pick.has(j) && !seen.has(j)) (seen.add(j), piece.add(j), queue.push(j));
		}
		if (total > bestSize + 1e-9) (best = piece, bestSize = total);
	}
	return { kept: best, pieces };
}

// ---- the pick, answered back --------------------------------------------------------------------------------------

/**
 * A pick as data: how many, where (bounds, local; world too when `toWorld` is given), how much (faces: area; edges:
 * length), the closed loops and open chains its edges form (a face pick: of its rim), and the first rows.
 * @param {Topo} topo @param {'faces'|'vertices'|'edges'} mode @param {number[]} picked element numbers
 * @param {{from?: number, limit?: number, toWorld?: (p: number[]) => number[], slotted?: boolean}} [options]
 */
export function describePick(topo, mode, picked, options = {}) {
	const { from, limit } = options;
	const set = new Set(picked);
	/** @type {Set<number>} */
	const verts = new Set();
	if (mode === 'vertices') picked.forEach((v) => verts.add(v));
	else if (mode === 'edges') picked.forEach((e) => topo.edges[e].v.forEach((v) => verts.add(v)));
	else topo.vertexFaces.forEach((list, vi) => list.some((f) => set.has(f)) && verts.add(vi));
	const bounds = (/** @type {(p: number[]) => number[]} */ map) => {
		const min = [Infinity, Infinity, Infinity];
		const max = [-Infinity, -Infinity, -Infinity];
		for (const v of verts) {
			const p = map(topo.vertices[v].position);
			for (let i = 0; i < 3; i++) {
				if (p[i] < min[i]) min[i] = p[i];
				if (p[i] > max[i]) max[i] = p[i];
			}
		}
		return verts.size ? { min: min.map(r3), max: max.map(r3) } : null;
	};
	/** @type {number[]} the edges whose loops are reported: the picked edges, or a face pick's rim */
	let loopEdges = [];
	if (mode === 'edges') loopEdges = picked;
	else if (mode === 'faces') loopEdges = topo.edges.filter((e) => e.faces.filter((f) => set.has(f)).length === 1 && e.faces.some((f) => set.has(f))).map((e) => e.index);
	const chains = edgeChains(topo, loopEdges);
	const loops = chains.slice(0, 8).map((c) => ({ edges: c.edges.length, closed: c.closed, length: r3(c.length), center: c.center.map(r3), edge: Math.min(...c.edges) }));
	const item = (/** @type {number} */ i) => {
		if (mode === 'faces') {
			const f = topo.faces[i];
			return { index: i, normal: f.normal.map(r3), centroid: f.centroid.map(r3), sides: topo.faceEdges[i].length, area: r3(topo.faceArea[i]), ...(options.slotted ? { slot: f.slot } : {}) };
		}
		if (mode === 'edges') {
			const e = topo.edges[i];
			return { index: i, a: e.a.map(r3), b: e.b.map(r3), length: r3(edgeLength(e)), faces: e.faces.length };
		}
		return { index: i, position: topo.vertices[i].position.map(r3) };
	};
	const total = mode === 'faces' ? topo.faces.length : mode === 'edges' ? topo.edges.length : topo.vertices.length;
	const local = bounds((p) => p);
	const closed = loops.filter((l) => l.closed).length;
	const measure = mode === 'faces' ? { area: r3(picked.reduce((s, f) => s + topo.faceArea[f], 0)) } : mode === 'edges' ? { length: r3(picked.reduce((s, e) => s + edgeLength(topo.edges[e]), 0)) } : {};
	const summary =
		picked.length + ' of ' + total + ' ' + mode +
		(mode === 'faces' ? ', ' + /** @type {any} */ (measure).area + ' m2' : mode === 'edges' ? ', ' + /** @type {any} */ (measure).length + ' m' : '') +
		(chains.length ? '; ' + (mode === 'faces' ? 'its rim: ' : '') + (closed ? closed + ' closed loop' + (closed === 1 ? '' : 's') : '') + (closed && chains.length > closed ? ', ' : '') + (chains.length > closed ? chains.length - closed + ' open chain' + (chains.length - closed === 1 ? '' : 's') : '') : '');
	return {
		mode,
		...narrowAnswer(picked, { from, limit, summary, item }),
		...(local ? { bounds: local } : {}),
		...(local && options.toWorld ? { worldBounds: bounds(options.toWorld) } : {}),
		...measure,
		...(loops.length ? { loops } : {}),
		...(chains.length > loops.length ? { moreLoops: chains.length - loops.length } : {})
	};
}

// ---- the transform op -------------------------------------------------------------------------------------------

/**
 * Check a transform op: scale (a number, or [x, y, z] along the object's own axes), rotate {axis, angle in degrees},
 * offset [x, y, z], along: "normals" with distance (each vertex along its own normal), pivot "center" (the middle of
 * the picked vertices, the default), "origin" (the object's own) or [x, y, z] (local).
 * @param {any} op
 * falloff (110-live-edits): a radius, or {radius, curve, connected}: the soft move (parseFalloff).
 * @returns {{scale: number[] | null, axis: number[] | null, angle: number, offset: number[] | null, normals: number, pivot: 'center' | 'origin' | number[], falloff: {radius: number, curve: string, connected: boolean} | null} | {error: string}}
 */
export function parseTransform(op) {
	const v3 = (/** @type {any} */ a) => (Array.isArray(a) && a.length === 3 && a.every((n) => typeof n === 'number' && Number.isFinite(n)) ? a.slice() : null);
	let scale = null;
	if (op.scale !== undefined) {
		scale = typeof op.scale === 'number' && Number.isFinite(op.scale) ? [op.scale, op.scale, op.scale] : v3(op.scale);
		if (!scale || scale.some((n) => Math.abs(n) > 1000)) return { error: 'transform: scale is a number or [x, y, z] (along the object\'s own axes; 0 flattens that axis onto the pivot)' };
	}
	let axis = null;
	let angle = 0;
	if (op.rotate !== undefined) {
		const r = op.rotate;
		axis = r && typeof r === 'object' && !Array.isArray(r) ? directionOf(r.axis) : null;
		angle = Number(r?.angle);
		// fw-mesh-tools T6 (owner, 5 Dec): {y: 45} = 45 degrees about y, the obvious first guess
		const named = r && typeof r === 'object' && !Array.isArray(r) && r.axis === undefined ? ['x', 'y', 'z'].filter((k) => r[k] !== undefined) : [];
		if (named.length === 1 && r.angle === undefined) {
			axis = directionOf(named[0]);
			angle = Number(r[named[0]]);
		}
		if (!axis || !Number.isFinite(angle)) return { error: 'transform: rotate is {"axis": "x" | "y" | "z" | [x, y, z], "angle": degrees} (or {"y": degrees}) about the pivot' };
	}
	let offset = null;
	if (op.offset !== undefined) {
		offset = v3(op.offset);
		if (!offset) return { error: 'transform: offset is [x, y, z] (object-local metres)' };
	}
	let normals = 0;
	if (op.along !== undefined) {
		if (op.along !== 'normals') return { error: 'transform: along is "normals" (each vertex along its own normal, by distance)' };
		normals = Number(op.distance);
		if (!Number.isFinite(normals) || !normals) return { error: 'transform: along "normals" needs distance (metres, + = outward)' };
	}
	/** @type {'center' | 'origin' | number[]} */
	let pivot = 'center';
	if (op.pivot !== undefined) {
		const p = op.pivot === 'center' || op.pivot === 'centre' ? 'center' : op.pivot === 'origin' ? 'origin' : v3(op.pivot);
		if (!p) return { error: 'transform: pivot is "center" (of the picked vertices, the default), "origin" (the object\'s own) or [x, y, z] (local)' };
		pivot = /** @type {any} */ (p);
	}
	if (!scale && !axis && !offset && !normals) return { error: 'transform: give scale, rotate {axis, angle}, offset [x, y, z] or along: "normals" with distance' };
	// 110-live-edits: a soft move takes the vertices around the pick along, less with distance
	const falloff = parseFalloff(op.falloff);
	if (falloff && 'error' in falloff) return { error: falloff.error };
	return { scale, axis, angle, offset, normals, pivot, falloff };
}

/**
 * Where a transform puts each picked vertex: scale, then rotate (both about the pivot), then the offset, then along
 * the normals. @param {{position: number[], normal: number[]}[]} verts the picked vertices
 * @param {Exclude<ReturnType<typeof parseTransform>, {error: string}>} t @returns {{moved: number[][], pivot: number[]}}
 */
export function transformPoints(verts, t) {
	let pivot = [0, 0, 0];
	if (t.pivot === 'center') {
		for (const v of verts) for (let i = 0; i < 3; i++) pivot[i] += v.position[i] / (verts.length || 1);
	} else if (Array.isArray(t.pivot)) pivot = t.pivot;
	const rad = (t.angle * Math.PI) / 180;
	const c = Math.cos(rad);
	const s = Math.sin(rad);
	const moved = verts.map((v) => {
		let p = sub(v.position, pivot);
		if (t.scale) p = [p[0] * t.scale[0], p[1] * t.scale[1], p[2] * t.scale[2]];
		if (t.axis) {
			// Rodrigues: p cos + (k x p) sin + k (k . p)(1 - cos)
			const k = t.axis;
			const kxp = cross(k, p);
			const kp = dot(k, p) * (1 - c);
			p = [p[0] * c + kxp[0] * s + k[0] * kp, p[1] * c + kxp[1] * s + k[1] * kp, p[2] * c + kxp[2] * s + k[2] * kp];
		}
		p = [p[0] + pivot[0], p[1] + pivot[1], p[2] + pivot[2]];
		if (t.offset) p = [p[0] + t.offset[0], p[1] + t.offset[1], p[2] + t.offset[2]];
		if (t.normals) p = [p[0] + v.normal[0] * t.normals, p[1] + v.normal[1] * t.normals, p[2] + v.normal[2] * t.normals];
		return p;
	});
	return { moved, pivot };
}

// ---- 110-live-edits: the soft move (a falloff around the pick) --------------------------------------------------

/** the falloff curves, as Edit Mesh's proportional editing names them (weight at distance d of radius r) */
export const FALLOFF_CURVES = ['smooth', 'linear', 'sharp', 'root', 'sphere', 'constant'];

/**
 * Check a transform's `falloff`: a radius in object-local metres (a bare number), or {radius, curve, connected}.
 * `connected` measures along the mesh's edges (a lip next to the nose stays put); otherwise straight-line distance.
 * @param {any} f @returns {{radius: number, curve: string, connected: boolean} | {error: string} | null}
 */
export function parseFalloff(f) {
	if (f === undefined || f === null) return null;
	const o = typeof f === 'number' ? { radius: f } : f && typeof f === 'object' && !Array.isArray(f) ? f : null;
	const radius = Number(o?.radius);
	if (!o || !Number.isFinite(radius) || radius <= 0 || radius > 1000)
		return { error: 'transform: falloff is a radius in metres (object-local), or {radius, curve: ' + FALLOFF_CURVES.join(' | ') + ', connected: true = along the edges}' };
	const curve = o.curve === undefined ? 'smooth' : String(o.curve);
	if (!FALLOFF_CURVES.includes(curve)) return { error: 'transform: falloff.curve is ' + FALLOFF_CURVES.join(', ') + ', got ' + JSON.stringify(o.curve).slice(0, 30) };
	return { radius, curve, connected: o.connected === true };
}

/** the weight of a vertex at t = distance / radius (1 at the pick, 0 at the radius and beyond) @param {string} curve @param {number} t */
export function falloffWeight(curve, t) {
	if (!(t < 1)) return 0;
	const u = Math.max(0, t);
	switch (curve) {
		case 'linear':
			return 1 - u;
		case 'sharp':
			return (1 - u) * (1 - u);
		case 'root':
			return Math.sqrt(1 - u);
		case 'sphere':
			return Math.sqrt(1 - u * u);
		case 'constant':
			return 1;
		default:
			return 1 - u * u * (3 - 2 * u);
	}
}

/**
 * The vertices around a pick that a soft move takes along, each with its weight (0 < w <= 1; the pick itself is not
 * in the map). Straight-line distance uses a grid of the picked vertices (cell = radius), so a big mesh with a big
 * pick stays fast; `connected` walks the edges (Dijkstra, stopped at the radius).
 * @param {Topo} topo @param {Set<number>} mine the picked welded vertices
 * @param {{radius: number, curve: string, connected: boolean}} f @returns {Map<number, number>}
 */
export function softWeights(topo, mine, f) {
	/** @type {Map<number, number>} */
	const out = new Map();
	const r = f.radius;
	const P = topo.vertices;
	if (f.connected) {
		/** @type {Map<number, number>} */
		const dist = new Map();
		/** a small binary heap of [distance, vertex] */
		/** @type {number[][]} */
		const heap = [];
		const push = (/** @type {number} */ d, /** @type {number} */ v) => {
			heap.push([d, v]);
			for (let i = heap.length - 1; i > 0; ) {
				const p = (i - 1) >> 1;
				if (heap[p][0] <= heap[i][0]) break;
				[heap[p], heap[i]] = [heap[i], heap[p]];
				i = p;
			}
		};
		const pop = () => {
			const top = heap[0];
			const last = /** @type {number[]} */ (heap.pop());
			if (heap.length) {
				heap[0] = last;
				for (let i = 0; ; ) {
					const a = 2 * i + 1;
					const b = a + 1;
					let m = i;
					if (a < heap.length && heap[a][0] < heap[m][0]) m = a;
					if (b < heap.length && heap[b][0] < heap[m][0]) m = b;
					if (m === i) break;
					[heap[m], heap[i]] = [heap[i], heap[m]];
					i = m;
				}
			}
			return top;
		};
		for (const v of mine) (dist.set(v, 0), push(0, v));
		while (heap.length) {
			const [d, v] = pop();
			if (d > (dist.get(v) ?? Infinity)) continue;
			for (const e of topo.vertexEdges[v] ?? []) {
				const [a, b] = topo.edges[e].v;
				const w = a === v ? b : a;
				const nd = d + len(sub(P[w].position, P[v].position));
				if (nd < r && nd < (dist.get(w) ?? Infinity)) (dist.set(w, nd), push(nd, w));
			}
		}
		for (const [v, d] of dist) if (!mine.has(v)) {
			const w = falloffWeight(f.curve, d / r);
			if (w > 0) out.set(v, w);
		}
		return out;
	}
	/** @type {Map<string, number[][]>} */
	const grid = new Map();
	const cell = (/** @type {number} */ n) => Math.floor(n / r);
	for (const v of mine) {
		const p = P[v].position;
		const k = cell(p[0]) + ',' + cell(p[1]) + ',' + cell(p[2]);
		const list = grid.get(k);
		if (list) list.push(p);
		else grid.set(k, [p]);
	}
	for (let v = 0; v < P.length; v++) {
		if (mine.has(v)) continue;
		const p = P[v].position;
		const cx = cell(p[0]);
		const cy = cell(p[1]);
		const cz = cell(p[2]);
		let best = Infinity;
		for (let dx = -1; dx <= 1; dx++)
			for (let dy = -1; dy <= 1; dy++)
				for (let dz = -1; dz <= 1; dz++) {
					const list = grid.get(cx + dx + ',' + (cy + dy) + ',' + (cz + dz));
					if (list) for (const q of list) best = Math.min(best, len(sub(p, q)));
				}
		if (best < r) {
			const w = falloffWeight(f.curve, best / r);
			if (w > 0) out.set(v, w);
		}
	}
	return out;
}

// ---- edit-mesh-hints: the near-miss shapes ----------------------------------------------------------------------
// The tool-map sequences (7 Dec) refused edit_mesh 64 times, on three shapes: select given as a word or a list of
// numbers, ops that are not a list of {op}, and the object given by its name. A shape with ONE reading is taken and
// the answer says how it was read (`read`), so the next call can use the real form; anything else is refused with the
// right shape built from the caller's own input. Pure: geometryTools runs these before its own checks.

/** @param {any} v */
const j = (v) => {
	const s = JSON.stringify(v) ?? String(v);
	return s.length > 120 ? s.slice(0, 117) + '…' : s;
};
/** @param {any} v */
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** a select given as text: "top", "the top face", "all" @param {string} text @returns {any | null} */
function selectOfWord(text) {
	const w = text.trim().toLowerCase().replace(/^the\s+/, '').replace(/\s+(face|faces|side|sides)$/, '');
	if (w === 'all' || w === 'everything' || w === '*') return { all: true };
	return directionOf(w) ? { normal: w } : null;
}

/** the keys a caller reaches for in place of indices / normal, and the field each one means */
const SELECT_KEY_ALIASES = /** @type {Record<string, string>} */ ({ faces: 'indices', face: 'indices', index: 'indices', ids: 'indices', id: 'indices', vertices: 'indices', edges: 'indices', direction: 'normal', side: 'normal', facing: 'normal', dir: 'normal' });

/**
 * A select object whose keys are not select fields ({faces: "top"}, {face: 2}): the same select in its real shape,
 * for the refusal's example. Null when nothing can be read from it.
 * @param {any} select @returns {any | null}
 */
export function selectKeyHint(select) {
	if (!isObj(select)) return null;
	for (const [k, field] of Object.entries(SELECT_KEY_ALIASES)) {
		const v = select[k];
		if (v === undefined) continue;
		const mode = k === 'vertices' || k === 'edges' ? { mode: k } : {};
		if (typeof v === 'string') {
			const read = selectOfWord(v);
			if (read) return { ...mode, ...read };
		} else if (isIndex(v)) return { ...mode, indices: [v] };
		else if (Array.isArray(v) && v.length && v.every(isIndex)) return { ...mode, indices: v };
		else if (field === 'normal' && directionOf(v)) return { normal: v };
	}
	return null;
}

/**
 * A select in a near-miss shape, read where there is ONE reading: a direction word ("top" = {normal: "top"}), "all",
 * a list of whole numbers (= {indices}), a list of such words (their union). Everything else is left as it is (the
 * parser refuses it) or refused here with the caller's own value in the right shape.
 * @param {any} select @param {string} where 'select' or 'ops[i].select'
 * @returns {{select: any, read: string | null} | {error: string}}
 */
export function easeSelect(select, where) {
	const shapes = '{"normal": "top"} (a direction: ' + DIRECTION_WORDS.split(':')[0] + '), {"indices": [0, 3]} (numbers from a preview), {"all": true}, {"part": "<name>"}';
	if (typeof select === 'string' && /^\s*[[{]/.test(select)) {
		// the select as JSON text: read as the value it spells
		try {
			return easeSelect(JSON.parse(select), where);
		} catch {
			return { error: where + ': JSON that does not parse (' + j(select) + '); a select is an object: ' + shapes };
		}
	}
	if (typeof select === 'string') {
		const read = selectOfWord(select);
		if (read) return { select: read, read: where + ': ' + j(select) + ' read as ' + j(read) };
		return { error: where + ': ' + j(select) + ' is text; a select is an object: ' + shapes + '. A named part of this mesh is ' + j({ part: select.trim().slice(0, 60) }) };
	}
	if (Array.isArray(select) && select.length) {
		if (select.every(isIndex)) return { select: { indices: select }, read: where + ': ' + j(select) + ' read as ' + j({ indices: select }) };
		if (select.every((s) => typeof s === 'string')) {
			const each = select.map(selectOfWord);
			const bad = each.findIndex((s) => !s);
			if (bad < 0) return { select: each, read: where + ': ' + j(select) + ' read as ' + j(each) };
			return { error: where + '[' + bad + ']: ' + j(select[bad]) + ' is text; a list holds selects (their union), each an object: ' + shapes };
		}
		if (select.some((s) => typeof s === 'number' || typeof s === 'string'))
			return { error: where + ': a list is either whole numbers (= {"indices": [..]}) or selects (objects, their union), not a mix; got ' + j(select) };
	}
	if (isObj(select)) {
		const hint = selectKeyHint(select);
		const known = ['indices', 'normal', 'all', 'box', 'slot', 'part', 'picked'].some((k) => select[k] !== undefined);
		if (hint && !known) {
			const key = Object.keys(SELECT_KEY_ALIASES).find((k) => select[k] !== undefined);
			return { error: where + '.' + key + ' is not a select field: write ' + where + ': ' + j(hint) + ' (fields: indices, normal, box, slot, part, all; mode says faces, vertices or edges)' };
		}
	}
	return { select, read: null };
}

/** one worked example per op a caller is likely to mis-shape */
const OP_EXAMPLES = /** @type {Record<string, any>} */ ({
	extrude: { distance: 0.5 },
	inset: { distance: 0.1 },
	move: { distance: 0.5 },
	bevel: { width: 0.05, segments: 2 },
	loop_cut: { around: 'y', cuts: 1 },
	transform: { scale: 0.5 },
	subdivide_smooth: { levels: 1 },
	bisect: { point: [0, 0, 0], normal: [0, 1, 0], clear: 'below', fill: true }
});
/** @param {string} name */
const exampleOf = (name) => ({ op: name, ...(OP_EXAMPLES[name] ?? {}) });

/** words a caller writes for an op that has another name, and what to say */
const OP_OTHER_NAMES = /** @type {Record<string, string>} */ ({
	scale: '{"op": "transform", "scale": 0.5}',
	resize: '{"op": "transform", "scale": 0.5}',
	rotate: '{"op": "transform", "rotate": {"axis": "y", "degrees": 45}}',
	translate: '{"op": "move", "distance": 0.5} (faces, along their normal) or {"op": "transform", "offset": [0, 0.5, 0]}',
	remove: '{"op": "delete"}',
	loopcut: '{"op": "loop_cut", "around": "y", "cuts": 1}',
	cut: '{"op": "loop_cut", "around": "y", "cuts": 1} or bisect {point, normal}',
	undo: 'undo is its own tool, history {action: "undo"}; to repair an edit that is not yours: describe_node_types {recipe: "undo-extrude"}',
	revert: 'undo is its own tool, history {action: "undo"}; to repair an edit that is not yours: describe_node_types {recipe: "undo-extrude"}'
});

/** @param {string} s */
const opWord = (s) => s.trim().toLowerCase().replace(/[\s-]+/g, '_');

/**
 * The op a wrong name most likely means ("Extrude Faces" = extrude), or null. @param {string} name @param {string[]} known
 */
function nearOp(name, known) {
	const w = opWord(name);
	if (known.includes(w)) return w;
	const bare = w.replace(/_(faces?|edges?|vertices|vertex|verts?|region|selection|selected)$/, '');
	return known.includes(bare) ? bare : null;
}

/**
 * An op name the tool does not have: what to write instead, or '' when nothing is close.
 * @param {any} name @param {string[]} known every op name @returns {string}
 */
export function opNameHint(name, known) {
	if (typeof name !== 'string') return '';
	const w = opWord(name);
	const near = nearOp(name, known);
	if (near && near !== name) return 'write ' + j(exampleOf(near));
	const other = OP_OTHER_NAMES[w.replace(/_/g, '')] ?? OP_OTHER_NAMES[w];
	return other ? (other.startsWith('undo') ? other : 'write ' + other) : '';
}

/**
 * edit_mesh's ops in a near-miss shape. Taken, with a line saying how: ONE op object (a list of one), the op's name
 * under type / action / operation ({type: "extrude"}), an op keyed by its name ({extrude: {distance: 1}}), its
 * numbers under params / args / options. Refused with the caller's own op in the right shape: a bare word, a
 * "select" op (the select goes ON the op it picks for), ops JSON as text that does not parse, anything else.
 * @param {any} raw args.ops @param {string[]} known every op name
 * @returns {{ops: any[], read: string[]} | {error: string}}
 */
export function easeOps(raw, known) {
	/** @type {string[]} */
	const read = [];
	if (raw === undefined || raw === null) return { ops: [], read };
	let list = raw;
	if (typeof list === 'string') {
		const text = list.trim();
		try {
			list = JSON.parse(text);
		} catch {
			const near = nearOp(text, known);
			return { error: 'ops: a list of op objects, got text ' + j(text) + '; write ops: [' + j(exampleOf(near ?? 'extrude')) + ']' };
		}
	}
	if (isObj(list)) {
		read.push('ops: one op read as a list of one (ops is a list: [{"op": …}])');
		list = [list];
	}
	if (!Array.isArray(list)) return { error: 'ops: a list of op objects: [{"op": "extrude", "distance": 0.5}], got ' + j(raw) };
	/** @type {any[]} */
	const ops = [];
	for (let i = 0; i < list.length; i++) {
		let op = list[i];
		const at = 'ops[' + i + ']';
		if (typeof op === 'string') {
			const near = nearOp(op, known);
			const hint = near ? '' : opNameHint(op, known);
			return { error: at + ': ' + j(op) + ' is text; an op is an object: ' + (hint ? hint.replace(/^write /, '') : j(exampleOf(near ?? 'extrude'))) };
		}
		if (!isObj(op)) return { error: at + ': an op is an object like {"op": "extrude", "distance": 0.5}, got ' + j(op) };
		if (typeof op.op !== 'string') {
			const alias = ['type', 'action', 'operation'].find((k) => typeof op[k] === 'string' && (known.includes(op[k]) || opWord(op[k]) === 'select'));
			const keyed = Object.keys(op).filter((k) => known.includes(k));
			if (alias) {
				const { [alias]: name, ...rest } = op;
				read.push(at + '.' + alias + ' read as op (' + j({ op: name }) + ')');
				op = { op: name, ...rest };
			} else if (keyed.length === 1 && (isObj(op[keyed[0]]) || op[keyed[0]] === true)) {
				const { [keyed[0]]: inner, ...rest } = op;
				const next = { op: keyed[0], ...rest, ...(isObj(inner) ? inner : {}) };
				read.push(at + ': ' + j(op) + ' read as ' + j(next));
				op = next;
			} else if (keyed.length === 1 && typeof op[keyed[0]] === 'number') {
				const { [keyed[0]]: n, ...rest } = op;
				const field = Object.keys(OP_EXAMPLES[keyed[0]] ?? {})[0];
				return { error: at + ': the op\'s name goes under "op" and each number under its own name: ' + j({ op: keyed[0], ...(field ? { [field]: n } : {}), ...rest }) + (field ? '' : ' (' + keyed[0] + ' takes no bare number)') };
			} else {
				const near = Object.keys(op).map((k) => (typeof op[k] === 'string' ? nearOp(op[k], known) : null)).find(Boolean);
				return { error: at + ': no "op" in ' + j(op) + '; each op names itself: ' + j(exampleOf(near ?? 'extrude')) };
			}
		}
		const nested = ['params', 'args', 'options', 'parameters'].find((k) => isObj(op[k]));
		if (nested) {
			const { [nested]: inner, ...rest } = op;
			const next = { ...inner, ...rest };
			read.push(at + '.' + nested + ': its fields read on the op itself (' + j(next) + ')');
			op = next;
		}
		if (opWord(op.op) === 'select' || opWord(op.op) === 'select_faces') {
			const { op: _op, select: given, ...rest } = op;
			// the select they meant, in its real shape, for the example
			const g = given ?? rest;
			const eased = easeSelect(g, 'select');
			const fields = isObj(g) && ['indices', 'normal', 'all', 'box', 'slot', 'part', 'picked'].some((k) => g[k] !== undefined);
			const sel = selectKeyHint(g) ?? (!('error' in eased) && (!isObj(g) || fields) ? eased.select : { normal: 'top' });
			const after = list[i + 1];
			const next = isObj(after) && typeof after.op === 'string' && known.includes(after.op) ? after : exampleOf('extrude');
			return { error: at + ': "select" is not an op; a select goes ON the op it picks for (or once at the top level, for them all): ' + j({ ...next, select: sel }) };
		}
		ops.push(op);
	}
	return { ops, read };
}

/**
 * `object` is not a uuid of the scene: when it is an object's NAME, the refusal names the uuid (create_flow_nodes'
 * rule for graph, #925: named, not taken, because a name is not unique and the scene shows it to everyone as text).
 * @param {any} raw @param {{uuid: string, name: string, mesh: boolean}[]} named objects whose name is `raw` (case-insensitive)
 * @returns {string}
 */
export function objectNameRefusal(raw, named) {
	const shown = String(raw ?? '').slice(0, 60);
	if (!shown) return 'object: the uuid of the mesh to edit (list_scene lists them)';
	const meshes = named.filter((o) => o.mesh);
	if (named.length === 1 && meshes.length === 1) return 'object: "' + shown + '" is the object\'s name; pass its uuid, object: "' + named[0].uuid + '"';
	if (named.length === 1) return 'object: "' + shown + '" is the name of ' + named[0].uuid + ', which is not a mesh (a group or a light has no faces); pass the uuid of one of its child meshes';
	if (named.length > 1) return 'object: ' + named.length + ' objects are named "' + shown + '" (' + named.slice(0, 4).map((o) => o.uuid + (o.mesh ? '' : ' (not a mesh)')).join(', ') + '); pass one uuid';
	return 'object: ' + noObject(null, '');
}
