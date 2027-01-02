// @ts-check
// Roadmap 110 (110-mesh-words): the EDGE BEVEL of a CHAIN: picked edges that share vertices (the four top edges of
// a box, the rim of a cylinder, a path over a surface).
//
// The edge bevel in bevel.js takes one edge at a time and removes its endpoints, so of two picked edges that share a
// vertex only the first is bevelled: 2 of a box top's 4, 8 of a 16-sided rim (measured, tests/unit/meshWords110.test.js).
// A chain needs its corners planned together. Here every chain vertex is planned ONCE, from the fan of faces around it:
//   - a vertex BETWEEN two picked edges splits its fan into two sides. A side with one face gets the mitered corner
//     inside that face (both offset lines at `width`); a side with more faces slides `width` along each unpicked edge
//     (measured across the picked edge) and the faces between two slides take both points. More than two points
//     around the vertex leave a small corner polygon, capped as one face;
//   - a chain END slides along the first and last unpicked edge; the faces between keep the vertex and a triangle
//     closes the end of the strip (with exactly one face between, that face takes the strip's whole end instead, the
//     single-edge bevel's rule; with none, the strip tapers to the vertex).
// Each picked edge then becomes a strip of `segments` quads between its two ends' cross-sections, with bevel.js's own
// profile (a bulge of profile * width at the middle, toward the old corner).
//
// Pure: a triangle soup (faceEdit's withSlot shape) and its face partition in, the same out, every face authored.
// Refused edges are counted, never guessed at: a picked edge with one face (a border), a vertex where three or more
// picked edges meet (a branch), a vertex whose faces do not close around it.
import * as THREE from 'three';

/** @typedef {number[]} Vec */

/** faceEdit's welded key (1e-4 grid) @param {Vec} p */
const keyOf = (p) => `${Math.round(p[0] * 1e4)},${Math.round(p[1] * 1e4)},${Math.round(p[2] * 1e4)}`;
/** faceEdit `edgeKey` @param {string} a @param {string} b */
const edgeKey = (a, b) => (a < b ? a + '|' + b : b + '|' + a);
/** @param {Vec} a @param {Vec} b */
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
/** @param {Vec} a @param {Vec} b */
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
/** @param {Vec} a @param {number} s */
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
/** @param {Vec} a @param {Vec} b */
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** @param {Vec} a @param {Vec} b */
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** @param {Vec} a */
const len = (a) => Math.hypot(a[0], a[1], a[2]);
/** @param {Vec} a */
const unit = (a) => {
	const l = len(a);
	return l > 1e-12 ? mul(a, 1 / l) : [0, 0, 0];
};
/** @param {Vec} a @param {Vec} b @param {number} t */
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** @param {number[]} a @param {number[]} b @param {number} t */
const uvLerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** @typedef {{ p: Vec, uv: number[] }} Corner a point with the uv the face it sits in gives it */
/** @typedef {{ index: number, tris: number[], ring: { key: string, p: Vec, uv: number[] }[], normal: Vec, mi: number }} Face */

/** Newell's normal of a ring of points @param {Vec[]} pts */
function ringNormal(pts) {
	const n = [0, 0, 0];
	for (let i = 0; i < pts.length; i++) {
		const a = pts[i];
		const b = pts[(i + 1) % pts.length];
		n[0] += (a[1] - b[1]) * (a[2] + b[2]);
		n[1] += (a[2] - b[2]) * (a[0] + b[0]);
		n[2] += (a[0] - b[0]) * (a[1] + b[1]);
	}
	return unit(n);
}

/**
 * The boundary of one face (triangles of the soup) as ONE ring in its winding order, or null (a hole, a pinch, a
 * face that is not one closed loop). @param {any[]} tris @param {number[]} face
 * @returns {{ key: string, p: Vec, uv: number[] }[] | null}
 */
function faceRing(tris, face) {
	/** @type {Map<string, { n: number, from: string, to: string, p: Vec, uv: number[] }>} */
	const use = new Map();
	for (const ti of face) {
		const t = tris[ti];
		if (!t) return null;
		for (let e = 0; e < 3; e++) {
			const a = t[e];
			const b = t[(e + 1) % 3];
			const pa = [a.x, a.y, a.z];
			const ka = keyOf(pa);
			const kb = keyOf([b.x, b.y, b.z]);
			if (ka === kb) continue;
			const k = edgeKey(ka, kb);
			const seen = use.get(k);
			if (seen) seen.n++;
			else use.set(k, { n: 1, from: ka, to: kb, p: pa, uv: t.uv ? t.uv[e] : [0, 0] });
		}
	}
	/** @type {Map<string, { to: string, p: Vec, uv: number[] }>} */
	const next = new Map();
	let count = 0;
	for (const edge of use.values()) {
		if (edge.n !== 1) continue;
		if (next.has(edge.from)) return null;
		next.set(edge.from, edge);
		count++;
	}
	if (count < 3) return null;
	const start = /** @type {string} */ (next.keys().next().value);
	/** @type {{ key: string, p: Vec, uv: number[] }[]} */
	const ring = [];
	let at = start;
	for (let guard = 0; guard <= count; guard++) {
		const edge = next.get(at);
		if (!edge) return null;
		ring.push({ key: at, p: edge.p, uv: edge.uv });
		at = edge.to;
		if (at === start) break;
	}
	return at === start && ring.length === count ? ring : null;
}

/**
 * Triangles of a ring (ear clipping in the ring's own plane; a corner lying on a straight side is never dropped, so
 * a point put ON a neighbour's edge stays a vertex of this face). @param {Corner[]} ring @returns {number[][]}
 */
function triangulate(ring) {
	const n = ring.length;
	if (n < 3) return [];
	if (n === 3) return [[0, 1, 2]];
	const normal = ringNormal(ring.map((c) => c.p));
	const idx = ring.map((_, i) => i);
	/** @type {number[][]} */
	const out = [];
	const area2 = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ c) => dot(cross(sub(ring[b].p, ring[a].p), sub(ring[c].p, ring[a].p)), normal);
	const inside = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ c, /** @type {number} */ q) =>
		area2(a, b, q) > 1e-12 && area2(b, c, q) > 1e-12 && area2(c, a, q) > 1e-12;
	let guard = n * n + 8;
	while (idx.length > 3 && guard-- > 0) {
		let best = -1;
		let bestArea = 1e-12;
		for (let i = 0; i < idx.length; i++) {
			const a = idx[(i - 1 + idx.length) % idx.length];
			const b = idx[i];
			const c = idx[(i + 1) % idx.length];
			const area = area2(a, b, c);
			if (area <= bestArea) continue;
			if (idx.some((q) => q !== a && q !== b && q !== c && inside(a, b, c, q))) continue;
			best = i;
			bestArea = area;
		}
		if (best < 0) break;
		out.push([idx[(best - 1 + idx.length) % idx.length], idx[best], idx[(best + 1) % idx.length]]);
		idx.splice(best, 1);
	}
	// what is left: a triangle, or a ring ear clipping could not open (a fan closes it)
	for (let i = 1; i + 1 < idx.length; i++) out.push([idx[0], idx[i], idx[i + 1]]);
	return out;
}

/**
 * EDGE BEVEL of chains. `edgeKeys` are welded key pairs ('ka|kb'). Edges that share no vertex with another picked
 * edge are left alone and handed back in `isolated` (the single-edge bevel does those).
 * @param {any[]} tris the soup @param {number[][]} faces its partition
 * @param {string[]} edgeKeys
 * @param {{ width?: number, segments?: number, profile?: number }} [options]
 * @returns {{ tris: any[], faces: number[][], done: number, refusedBorder: number, refusedBranch: number, isolated: string[], width: number, strip: number[] }}
 *   done = edges bevelled; width = the width used (clamped under the shortest edge involved); strip = the new
 *   triangles (the strips and corner caps)
 */
export function bevelEdgeChains(tris, faces, edgeKeys, options = {}) {
	const segments = Math.max(1, Math.min(Math.round(options.segments ?? 1) || 1, 8));
	const profile = Math.min(Math.max(options.profile ?? 0, -1), 1);
	const nothing = (/** @type {Partial<ReturnType<typeof bevelEdgeChains>>} */ more = {}) => ({ tris, faces, done: 0, refusedBorder: 0, refusedBranch: 0, isolated: [], width: 0, strip: [], ...more });
	/** @type {(Face | null)[]} */
	const F = faces.map((face, index) => {
		const ring = faceRing(tris, face);
		if (!ring) return null;
		return { index, tris: face, ring, normal: ringNormal(ring.map((c) => c.p)), mi: tris[face[0]]?.mi ?? 0 };
	});
	/** every directed ring edge: undirected key -> [{face, i}] (ring[i] -> ring[i + 1]) */
	/** @type {Map<string, { f: number, i: number }[]>} */
	const sidesOf = new Map();
	/** @type {Map<string, { f: number, i: number }[]>} vertex key -> its corners */
	const cornersOf = new Map();
	/** @type {Map<string, Vec>} */
	const posOf = new Map();
	F.forEach((face, f) => {
		if (!face) return;
		face.ring.forEach((c, i) => {
			const k = edgeKey(c.key, face.ring[(i + 1) % face.ring.length].key);
			let list = sidesOf.get(k);
			if (!list) sidesOf.set(k, (list = []));
			list.push({ f, i });
			let corners = cornersOf.get(c.key);
			if (!corners) cornersOf.set(c.key, (corners = []));
			corners.push({ f, i });
			if (!posOf.has(c.key)) posOf.set(c.key, c.p);
		});
	});
	// a vertex of a face with no ring cannot be planned: every triangle corner must be a ring corner of a ringed face
	/** @type {Set<string>} */
	const blocked = new Set();
	faces.forEach((face, f) => {
		if (F[f]) return;
		for (const ti of face) for (const v of tris[ti] ?? []) blocked.add(keyOf([v.x, v.y, v.z]));
	});

	/** the fan of faces around a vertex, in order (each entry's `next` edge is the following entry's `prev` edge), or
	 * null when the faces do not close around it @param {string} vk */
	const fanOf = (vk) => {
		const corners = cornersOf.get(vk);
		if (!corners || corners.length < 2 || blocked.has(vk)) return null;
		const rows = corners.map(({ f, i }) => {
			const ring = /** @type {Face} */ (F[f]).ring;
			return { f, i, prev: ring[(i - 1 + ring.length) % ring.length].key, next: ring[(i + 1) % ring.length].key };
		});
		/** @type {Map<string, typeof rows[number]>} */
		const byPrev = new Map();
		for (const r of rows) {
			if (byPrev.has(r.prev)) return null;
			byPrev.set(r.prev, r);
		}
		const fan = [rows[0]];
		for (let guard = 0; guard < rows.length; guard++) {
			const following = byPrev.get(fan[fan.length - 1].next);
			if (!following) return null;
			if (following === rows[0]) break;
			fan.push(following);
		}
		return fan.length === rows.length && byPrev.get(fan[fan.length - 1].next) === rows[0] ? fan : null;
	};

	// the picked edges that can be bevelled at all: two faces, both ends with a closed fan
	let refusedBorder = 0;
	let refusedBranch = 0;
	/** @type {Map<string, ReturnType<typeof fanOf>>} */
	const fans = new Map();
	const fan = (/** @type {string} */ vk) => {
		if (!fans.has(vk)) fans.set(vk, fanOf(vk));
		return fans.get(vk) ?? null;
	};
	/** @type {Set<string>} */
	let live = new Set();
	for (const key of new Set(edgeKeys)) {
		const [a, b] = key.split('|');
		const sides = sidesOf.get(key);
		if (!b || !sides || sides.length !== 2 || sides[0].f === sides[1].f || !fan(a) || !fan(b)) refusedBorder++;
		else live.add(key);
	}
	/** @param {Set<string>} set @returns {Map<string, string[]>} vertex -> the far ends of its picked edges */
	const picksAt = (set) => {
		/** @type {Map<string, string[]>} */
		const at = new Map();
		for (const key of set) {
			const [a, b] = key.split('|');
			at.set(a, [...(at.get(a) ?? []), b]);
			at.set(b, [...(at.get(b) ?? []), a]);
		}
		return at;
	};
	// a branch (three or more picked edges at a vertex) has no single pair of sides: its edges are left out
	for (let guard = 0; guard < 64; guard++) {
		const at = picksAt(live);
		const next = new Set([...live].filter((key) => key.split('|').every((v) => (at.get(v)?.length ?? 0) <= 2)));
		if (next.size === live.size) break;
		refusedBranch += live.size - next.size;
		live = next;
	}
	let at = picksAt(live);
	const isolated = [...live].filter((key) => key.split('|').every((v) => at.get(v)?.length === 1));
	for (const key of isolated) live.delete(key);
	if (!live.size) return nothing({ refusedBorder, refusedBranch, isolated });
	at = picksAt(live);

	// one width for the whole run: under the shortest picked edge and the shortest edge a point slides along
	let width = Math.max(Number(options.width ?? 0.1) || 0.1, 1e-4);
	const distance = (/** @type {string} */ a, /** @type {string} */ b) => len(sub(/** @type {Vec} */ (posOf.get(a)), /** @type {Vec} */ (posOf.get(b))));
	for (const [vk, far] of at) {
		for (const row of /** @type {NonNullable<ReturnType<typeof fanOf>>} */ (fan(vk))) width = Math.min(width, distance(vk, row.next) * 0.45);
		for (const other of far) width = Math.min(width, distance(vk, other) * 0.45);
	}
	if (!(width > 1e-6)) return nothing({ refusedBorder: refusedBorder + live.size, refusedBranch, isolated });

	/** the point `width` across from the picked edge v-`picked`, sliding from v along the unpicked edge v-`along` */
	const slide = (/** @type {string} */ vk, /** @type {string} */ along, /** @type {string[]} */ picked) => {
		const v = /** @type {Vec} */ (posOf.get(vk));
		const span = sub(/** @type {Vec} */ (posOf.get(along)), v);
		const l = len(span);
		const d = mul(span, 1 / l);
		let t = 0;
		let n = 0;
		for (const pk of picked) {
			const sin = len(cross(d, unit(sub(/** @type {Vec} */ (posOf.get(pk)), v))));
			if (sin < 1e-3) continue;
			t += width / sin;
			n++;
		}
		const run = Math.min(n ? t / n : width, l * 0.45);
		return { p: add(v, mul(d, run)), t: run / l };
	};

	/**
	 * The plan of one chain vertex.
	 * @typedef {{ replace: Map<number, Corner[]>, side: Map<string, Vec>, sideUv: Map<string, number[]>, patch: Corner[] | null, sections: Map<string, Vec[]> }} Plan
	 *   replace = face index -> what its corner becomes (ring order); side = `${far}>${face}` -> the strip's end point
	 *   on that face's side; sideUv = the same key -> the uv that face gives the point (K13: the strip's corner uv);
	 *   patch = the corner polygon, wound outward
	 */
	/** @type {Map<string, Plan>} */
	const plans = new Map();
	/** the cross-section between two side points at a vertex: segments + 1 points from P to Q, bulged toward the old
	 * corner (bevel.js's profile) @param {Vec} v @param {Vec} P @param {Vec} Q */
	const section = (v, P, Q) => {
		// bevel.js's profile (a bulge of profile * width at the middle), drawn as a curve that stays between the chord
		// and the old corner: a quadratic from P to Q whose control point sits on the line from the chord's middle to the
		// corner. bevel.js's sine bulge leaves that triangle near its ends (profile 1, 8 segments: 5 mm outside a 1 m box)
		const mid = lerp(P, Q, 0.5);
		const toCorner = sub(v, mid);
		const reach = len(toCorner);
		const c = reach > 1e-9 ? Math.min(Math.max((2 * profile * width) / reach, -1), 1) : 0;
		const control = add(mid, mul(toCorner, c));
		/** @type {Vec[]} */
		const out = [];
		for (let k = 0; k <= segments; k++) {
			const t = k / segments;
			out.push(add(add(mul(P, (1 - t) * (1 - t)), mul(control, 2 * t * (1 - t))), mul(Q, t * t)));
		}
		return out;
	};
	const uvIn = (/** @type {number} */ f, /** @type {number} */ i) => /** @type {Face} */ (F[f]).ring[i].uv;
	const cornerUvOf = (/** @type {number} */ f, /** @type {string} */ key) => /** @type {Face} */ (F[f]).ring.find((c) => c.key === key)?.uv ?? [0, 0];

	for (const [vk, far] of at) {
		const around = /** @type {NonNullable<ReturnType<typeof fanOf>>} */ (fan(vk));
		const v = /** @type {Vec} */ (posOf.get(vk));
		/** @type {Plan} */
		const plan = { replace: new Map(), side: new Map(), sideUv: new Map(), patch: null, sections: new Map() };
		plans.set(vk, plan);
		// turn the fan so it starts just after the first picked edge
		const first = around.findIndex((r) => r.prev === far[0]);
		const turned = [...around.slice(first), ...around.slice(0, first)];
		/** a slide point as a corner of face row `r` @param {typeof turned[number]} r @param {string} along @param {string[]} picked */
		const slid = (r, along, picked) => {
			const s = slide(vk, along, picked);
			return { p: s.p, uv: uvLerp(uvIn(r.f, r.i), cornerUvOf(r.f, along), s.t) };
		};
		if (far.length === 2) {
			const split = turned.findIndex((r) => r.next === far[1]);
			const arcs = [
				{ rows: turned.slice(0, split + 1), from: far[0], to: far[1] },
				{ rows: turned.slice(split + 1), from: far[1], to: far[0] }
			];
			/** @type {Corner[][]} the points of each side, in fan order */
			const points = [];
			for (const arc of arcs) {
				/** @type {Corner[]} */
				const mine = [];
				/** @type {Corner | null} the side's last point as a corner of its LAST face (the one on arc.to's edge) */
				let tail = null;
				if (arc.rows.length === 1) {
					// one face on this side: the mitered corner inside it (both offset lines at `width`)
					const r = arc.rows[0];
					const face = /** @type {Face} */ (F[r.f]);
					const prev = /** @type {Vec} */ (posOf.get(r.prev));
					const next = /** @type {Vec} */ (posOf.get(r.next));
					const n1 = unit(cross(face.normal, sub(v, prev)));
					const n2 = unit(cross(face.normal, sub(next, v)));
					const reach = Math.max(1 + dot(n1, n2), 0.2);
					const offset = mul(add(n1, n2), width / reach);
					// the same point in the face's own uv frame (its two edges at the corner as the basis)
					const e1 = sub(prev, v);
					const e2 = sub(next, v);
					const d11 = dot(e1, e1);
					const d12 = dot(e1, e2);
					const d22 = dot(e2, e2);
					const det = d11 * d22 - d12 * d12;
					const o1 = dot(offset, e1);
					const o2 = dot(offset, e2);
					const alpha = Math.abs(det) > 1e-12 ? (o1 * d22 - o2 * d12) / det : 0;
					const beta = Math.abs(det) > 1e-12 ? (o2 * d11 - o1 * d12) / det : 0;
					const uv0 = uvIn(r.f, r.i);
					const uvP = cornerUvOf(r.f, r.prev);
					const uvN = cornerUvOf(r.f, r.next);
					const uv = [uv0[0] + alpha * (uvP[0] - uv0[0]) + beta * (uvN[0] - uv0[0]), uv0[1] + alpha * (uvP[1] - uv0[1]) + beta * (uvN[1] - uv0[1])];
					const corner = { p: add(v, offset), uv };
					plan.replace.set(r.f, [corner]);
					mine.push(corner);
				} else {
					// several faces: a point on every unpicked edge between them
					const last = arc.rows.length - 1;
					for (let k = 0; k < last; k++) {
						const along = arc.rows[k].next;
						const picked = last === 1 ? [arc.from, arc.to] : k === 0 ? [arc.from] : k === last - 1 ? [arc.to] : [];
						const a = slid(arc.rows[k], along, picked);
						const b = slid(arc.rows[k + 1], along, picked);
						mine.push(a);
						plan.replace.set(arc.rows[k].f, [...(plan.replace.get(arc.rows[k].f) ?? []), a]);
						plan.replace.set(arc.rows[k + 1].f, [b]);
						tail = b;
					}
				}
				points.push(mine);
				plan.side.set(arc.from + '>' + arc.rows[0].f, mine[0].p);
				plan.side.set(arc.to + '>' + arc.rows[arc.rows.length - 1].f, mine[mine.length - 1].p);
				plan.sideUv.set(arc.from + '>' + arc.rows[0].f, mine[0].uv);
				plan.sideUv.set(arc.to + '>' + arc.rows[arc.rows.length - 1].f, (tail ?? mine[mine.length - 1]).uv);
			}
			const [A, B] = points;
			// the two picked edges' cross-sections here: far[0] runs B's last -> A's first, far[1] runs A's last -> B's first
			const secA = section(v, B[B.length - 1].p, A[0].p);
			const secB = section(v, A[A.length - 1].p, B[0].p);
			plan.sections.set(far[0], secA);
			plan.sections.set(far[1], secB);
			if (A.length + B.length > 2) {
				// K13 (BUG-A14): a section's inner points take the uv between its two ends' (it used to be the vertex's own
				// uv at every one of them: a zero-area uv run, seams around the patch)
				const inner = (/** @type {Vec[]} */ sec, /** @type {Corner} */ from, /** @type {Corner} */ to) =>
					sec.slice(1, -1).map((p, k) => ({ p, uv: uvLerp(from.uv, to.uv, (k + 1) / segments) }));
				/** @type {Corner[]} clockwise seen from outside (the fan's order), so reversed below */
				const loop = [...inner(secA, B[B.length - 1], A[0]), ...A, ...inner(secB, A[A.length - 1], B[0]), ...B];
				plan.patch = loop.reverse();
			}
		} else {
			// a chain END: slide along the first and the last unpicked edge
			const last = turned.length - 1;
			if (last === 1) {
				// two faces only: the edge runs on into them, the strip tapers to the vertex
				plan.side.set(far[0] + '>' + turned[0].f, v);
				plan.side.set(far[0] + '>' + turned[1].f, v);
				plan.sideUv.set(far[0] + '>' + turned[0].f, uvIn(turned[0].f, turned[0].i));
				plan.sideUv.set(far[0] + '>' + turned[1].f, uvIn(turned[1].f, turned[1].i));
				plan.sections.set(far[0], Array.from({ length: segments + 1 }, () => v));
				continue;
			}
			const s1 = slid(turned[0], turned[0].next, [far[0]]);
			const s2 = slid(turned[last], turned[last].prev, [far[0]]);
			plan.replace.set(turned[0].f, [s1]);
			plan.replace.set(turned[last].f, [s2]);
			plan.side.set(far[0] + '>' + turned[0].f, s1.p);
			plan.side.set(far[0] + '>' + turned[last].f, s2.p);
			plan.sideUv.set(far[0] + '>' + turned[0].f, s1.uv);
			plan.sideUv.set(far[0] + '>' + turned[last].f, s2.uv);
			// the strip's end runs from the last face's side to the first face's (the order of the edge's two sides)
			const sec = section(v, s2.p, s1.p);
			plan.sections.set(far[0], sec);
			/** the end's points from the first face's side to the last's, as corners of face row `r` */
			const chain = (/** @type {typeof turned[number]} */ r) => {
				const a = slid(r, turned[0].next, [far[0]]);
				const b = slid(r, turned[last].prev, [far[0]]);
				const inner = sec.slice(1, -1).reverse();
				return [a, ...inner.map((p, k) => ({ p, uv: uvLerp(a.uv, b.uv, (k + 1) / segments) })), b];
			};
			if (last === 2) {
				// one face between: it takes the whole end of the strip
				plan.replace.set(turned[1].f, chain(turned[1]));
			} else {
				// two or more between: they keep the vertex (the first and last of them gain the slide point on their
				// edge), and a small face closes the end of the strip
				const keep = (/** @type {typeof turned[number]} */ r) => ({ p: v, uv: uvIn(r.f, r.i) });
				plan.replace.set(turned[1].f, [slid(turned[1], turned[0].next, [far[0]]), keep(turned[1])]);
				plan.replace.set(turned[last - 1].f, [keep(turned[last - 1]), slid(turned[last - 1], turned[last].prev, [far[0]])]);
				const uv = uvIn(turned[1].f, turned[1].i);
				// K13 (BUG-A14): the section's points take the uv between its ends' (s2 -> s1), not the vertex's
				plan.patch = [{ p: v, uv }, ...sec.map((p, k) => ({ p, uv: uvLerp(s2.uv, s1.uv, k / segments) })).reverse()];
			}
		}
	}

	// ---- the output: untouched faces first (their triangles as they are), then every rebuilt face, strip and cap ----
	/** @type {Set<number>} */
	const rebuilt = new Set();
	for (const plan of plans.values()) for (const f of plan.replace.keys()) rebuilt.add(f);
	/** @type {any[]} */
	const out = [];
	/** @type {number[][]} */
	const outFaces = [];
	const pushTri = (/** @type {Corner} */ a, /** @type {Corner} */ b, /** @type {Corner} */ c, /** @type {number} */ mi, /** @type {boolean} */ textured) => {
		/** @type {any} */
		const tri = [new THREE.Vector3(a.p[0], a.p[1], a.p[2]), new THREE.Vector3(b.p[0], b.p[1], b.p[2]), new THREE.Vector3(c.p[0], c.p[1], c.p[2])];
		tri.mi = mi;
		if (textured) tri.uv = [a.uv.slice(0, 2), b.uv.slice(0, 2), c.uv.slice(0, 2)];
		out.push(tri);
		return out.length - 1;
	};
	const textured = tris.some((t) => !!t.uv);
	/** one face from a ring of corners @param {Corner[]} ring @param {number} mi */
	const pushFace = (ring, mi) => {
		// corners that landed on one point (a tapered end) are one corner
		const clean = ring.filter((c, i) => keyOf(c.p) !== keyOf(ring[(i + 1) % ring.length].p));
		/** @type {number[]} */
		const own = [];
		for (const [a, b, c] of triangulate(clean)) {
			const ka = keyOf(clean[a].p);
			const kb = keyOf(clean[b].p);
			const kc = keyOf(clean[c].p);
			if (ka === kb || kb === kc || kc === ka) continue;
			own.push(pushTri(clean[a], clean[b], clean[c], mi, textured));
		}
		if (own.length) outFaces.push(own);
		return own;
	};
	faces.forEach((face, f) => {
		if (rebuilt.has(f)) return;
		/** @type {number[]} */
		const own = [];
		for (const ti of face) {
			const t = tris[ti];
			/** @type {any} */
			const tri = [t[0].clone(), t[1].clone(), t[2].clone()];
			tri.mi = t.mi ?? 0;
			if (t.uv) tri.uv = t.uv.map((/** @type {number[]} */ p) => [p[0], p[1]]);
			else if (textured) tri.uv = [[0, 0], [0, 0], [0, 0]];
			out.push(tri);
			own.push(out.length - 1);
		}
		outFaces.push(own);
	});
	for (const f of rebuilt) {
		const face = /** @type {Face} */ (F[f]);
		/** @type {Corner[]} */
		const ring = [];
		for (const c of face.ring) {
			const swap = plans.get(c.key)?.replace.get(f);
			if (swap) ring.push(...swap);
			else ring.push({ p: c.p, uv: c.uv });
		}
		pushFace(ring, face.mi);
	}
	/** @type {number[]} */
	const strip = [];
	for (const key of live) {
		const [x, y] = key.split('|');
		const sides = /** @type {{ f: number, i: number }[]} */ (sidesOf.get(key));
		// the face that walks x -> y, and the one that walks y -> x
		const fx = /** @type {Face} */ (F[sides[0].f]).ring[sides[0].i].key === x ? sides[0] : sides[1];
		const fy = fx === sides[0] ? sides[1] : sides[0];
		const px = /** @type {Plan} */ (plans.get(x));
		const py = /** @type {Plan} */ (plans.get(y));
		const ordered = (/** @type {Plan} */ plan, /** @type {string} */ far) => {
			const sec = /** @type {Vec[]} */ (plan.sections.get(far));
			const from = /** @type {Vec} */ (plan.side.get(far + '>' + fx.f));
			// a section is stored from one side to the other: read it from the x -> y face's side
			return keyOf(sec[0]) === keyOf(from) || keyOf(sec[sec.length - 1]) !== keyOf(from) ? sec : sec.slice().reverse();
		};
		const X = ordered(px, y);
		const Y = ordered(py, x);
		const face = /** @type {Face} */ (F[fx.f]);
		const other = /** @type {Face} */ (F[fy.f]);
		// K13 (BUG-A14): each strip corner takes the uv its side face gives the point it sits on (the slid / mitered
		// point), not the uv of the original corner it moved away from (a new seam at every slid point)
		const uvX0 = px.sideUv.get(y + '>' + fx.f) ?? uvIn(fx.f, fx.i);
		const uvY0 = py.sideUv.get(x + '>' + fx.f) ?? cornerUvOf(fx.f, y);
		const uvXn = px.sideUv.get(y + '>' + fy.f) ?? cornerUvOf(fy.f, x);
		const uvYn = py.sideUv.get(x + '>' + fy.f) ?? cornerUvOf(fy.f, y);
		for (let k = 0; k < segments; k++) {
			const t0 = k / segments;
			const t1 = (k + 1) / segments;
			const quad = [
				{ p: X[k], uv: uvLerp(uvX0, uvXn, t0) },
				{ p: X[k + 1], uv: uvLerp(uvX0, uvXn, t1) },
				{ p: Y[k + 1], uv: uvLerp(uvY0, uvYn, t1) },
				{ p: Y[k], uv: uvLerp(uvY0, uvYn, t0) }
			];
			strip.push(...pushFace(quad, k * 2 < segments ? face.mi : other.mi));
		}
	}
	for (const [vk, plan] of plans) {
		if (!plan.patch) continue;
		const corners = cornersOf.get(vk) ?? [];
		strip.push(...pushFace(plan.patch, /** @type {Face} */ (F[corners[0].f]).mi));
	}
	return { tris: out, faces: outFaces, done: live.size, refusedBorder, refusedBranch, isolated, width, strip };
}
