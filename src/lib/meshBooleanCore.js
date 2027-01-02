import * as THREE from 'three';
import { SpatialHash } from './meshKernel/spatialHash.js';

// B10 (36-mesh-ops): the PURE half of the CSG booleans — imports three and nothing
// else, so the unit layer runs it in node (the app wrapper, meshBoolean.js, owns the
// stores, the history batch and the replication). See meshBoolean.js for the design.
//
// fw-mesh-review K14 (stage 5): GUARDS around three-bvh-csg, the kernel-native boolean being later work.
// Before the library: every operand is read through its accessors as Float64 (quantized / interleaved
// positions), baked into one frame centred on the target (far-from-origin precision), its winding flipped
// for a mirroring matrix, a closed operand that is inside out (signed volume < 0) turned right way out,
// and a closed operand made of OVERLAPPING pieces merged (union) first. The library runs with its CDT
// clipping on (measured: two 20k spheres close and run faster; chained cuts 2921 -> 26 open edges).
// After it: vertices weld by a tolerance RELATIVE to the bounding box, zero-area slivers go, the
// T-junctions are split, and the result is closed-checked. Every output triangle keeps its source (which
// operand, which source triangle) so the wrapper can carry the stored n-gon partition.

/** @typedef {'union'|'subtract'|'intersect'} BooleanOp */

/** the per-corner source id riding the library (A triangle t -> t, B triangle t -> -(t + 1)) */
const SRC = '__src';

/**
 * The inverse of the weld quantum for points spanning [lo, hi]: today's 1e-4 grid for anything a unit or
 * larger, finer for small parts (1e-4 of the bounding-box diagonal: 0.1 mm parts weld at 1e-8, not 1e-4),
 * but never below ~16 float32 steps of the largest coordinate.
 * @param {number[]} lo @param {number[]} hi @returns {number}
 */
function keyScale(lo, hi) {
	const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
	if (!(diag > 0) || diag >= 1) return 1e4;
	const maxAbs = Math.max(1e-30, ...lo.map(Math.abs), ...hi.map(Math.abs));
	return Math.max(1e4, Math.min(1e4 / diag, 1e6 / maxAbs));
}

/** bounds of a flat x,y,z array @param {ArrayLike<number>} p @param {number} [stride] */
function boundsOf(p, stride = 3) {
	const lo = [Infinity, Infinity, Infinity];
	const hi = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i + 2 < p.length; i += stride)
		for (let k = 0; k < 3; k++) {
			if (p[i + k] < lo[k]) lo[k] = p[i + k];
			if (p[i + k] > hi[k]) hi[k] = p[i + k];
		}
	return lo[0] <= hi[0] ? { lo, hi } : { lo: [0, 0, 0], hi: [0, 0, 0] };
}

/** the weld-key scale of a triangle list (Vector3 corners) @param {any[]} tris */
export function weldScaleOf(tris) {
	const flat = new Float64Array(tris.length * 9);
	let o = 0;
	for (const t of tris) for (let c = 0; c < 3; c++) (flat[o++] = t[c].x), (flat[o++] = t[c].y), (flat[o++] = t[c].z);
	const { lo, hi } = boundsOf(flat);
	return keyScale(lo, hi);
}

/** welded edges used other than exactly twice — 0 = closed. The weld is relative to the bounding box
 * (`keyScale`): the absolute 1e-4 grid called a closed 0.1 mm union open (BUG-C8). @param {any[]} tris */
export function openEdgeCount(tris) {
	const inv = weldScaleOf(tris);
	const keyOf = (/** @type {any} */ v) => `${Math.round(v.x * inv)},${Math.round(v.y * inv)},${Math.round(v.z * inv)}`;
	/** @type {Map<string, number>} */
	const use = new Map();
	for (const t of tris)
		for (let e = 0; e < 3; e++) {
			const a = keyOf(t[e]);
			const b = keyOf(t[(e + 1) % 3]);
			const k = a < b ? a + '|' + b : b + '|' + a;
			use.set(k, (use.get(k) || 0) + 1);
		}
	let odd = 0;
	for (const n of use.values()) if (n !== 2) odd++;
	return odd;
}

/** open welded edges of a non-indexed flat position array @param {ArrayLike<number>} p @param {number} inv */
function openEdgesFlat(p, inv) {
	const key = (/** @type {number} */ i) => `${Math.round(p[i] * inv)},${Math.round(p[i + 1] * inv)},${Math.round(p[i + 2] * inv)}`;
	/** @type {Map<string, number>} */
	const use = new Map();
	for (let t = 0; t + 8 < p.length; t += 9)
		for (let e = 0; e < 3; e++) {
			const a = key(t + e * 3);
			const b = key(t + ((e + 1) % 3) * 3);
			const k = a < b ? a + '|' + b : b + '|' + a;
			use.set(k, (use.get(k) || 0) + 1);
		}
	let odd = 0;
	for (const n of use.values()) if (n !== 2) odd++;
	return odd;
}

/** signed volume of a non-indexed flat position array @param {ArrayLike<number>} p */
function signedVolume(p) {
	let v = 0;
	for (let t = 0; t + 8 < p.length; t += 9) {
		const [ax, ay, az, bx, by, bz, cx, cy, cz] = [p[t], p[t + 1], p[t + 2], p[t + 3], p[t + 4], p[t + 5], p[t + 6], p[t + 7], p[t + 8]];
		v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
	}
	return v;
}

/** reverse every triangle's winding (corners 1 and 2 swap, every attribute) of a non-indexed geometry
 * @param {THREE.BufferGeometry} g */
function flipWinding(g) {
	for (const attr of Object.values(g.attributes)) {
		const a = /** @type {any} */ (attr).array;
		const s = /** @type {any} */ (attr).itemSize;
		for (let t = 0; t + 3 * s <= a.length; t += 3 * s)
			for (let k = 0; k < s; k++) {
				const x = a[t + s + k];
				a[t + s + k] = a[t + 2 * s + k];
				a[t + 2 * s + k] = x;
			}
		/** @type {any} */ (attr).needsUpdate = true;
	}
}

/**
 * A world-space, NON-INDEXED Float32 copy carrying exactly `attrs` (+ normals + the source id), read through
 * the accessors (a quantized Int16-normalized or interleaved attribute comes out as plain floats: BUG-C3),
 * winding flipped when the matrix mirrors (BUG-C1).
 * @param {THREE.BufferGeometry} geometry @param {THREE.Matrix4} matrix @param {string[]} attrs
 * @param {Record<string, any>} given replaces an attribute @param {1|-1} sign A (+) or B (-)
 */
function bake(geometry, matrix, attrs, given, sign) {
	const index = geometry.index;
	const raw = index ? index.count : geometry.getAttribute('position').count;
	const n = raw - (raw % 3);
	const g = new THREE.BufferGeometry();
	for (const name of attrs) {
		const src = given[name] ?? geometry.getAttribute(name);
		const size = src.itemSize;
		const out = new Float32Array(n * size);
		for (let c = 0; c < n; c++) {
			const j = index ? index.getX(c) : c;
			for (let k = 0; k < size; k++) out[c * size + k] = src.getComponent(j, k);
		}
		g.setAttribute(name, new THREE.BufferAttribute(out, size));
	}
	if (!g.getAttribute('normal')) g.computeVertexNormals();
	const id = new Float32Array(n);
	for (let c = 0; c < n; c++) id[c] = sign > 0 ? Math.floor(c / 3) : -(Math.floor(c / 3) + 1);
	g.setAttribute(SRC, new THREE.BufferAttribute(id, 1));
	g.applyMatrix4(matrix);
	if (matrix.determinant() < 0) flipWinding(g);
	return g;
}

/** run the library once (CDT clipping on; the legacy splitter if CDT throws)
 * @param {any} csg @param {THREE.BufferGeometry} ga @param {THREE.BufferGeometry} gb @param {any} kind @param {string[]} attributes
 * @returns {THREE.BufferGeometry} non-indexed */
function csgRun(csg, ga, gb, kind, attributes) {
	const once = (/** @type {boolean} */ cdt) => {
		const a = new csg.Brush(ga);
		const b = new csg.Brush(gb);
		a.updateMatrixWorld();
		b.updateMatrixWorld();
		const evaluator = new csg.Evaluator();
		evaluator.useGroups = false;
		if (cdt && 'useCDTClipping' in evaluator) evaluator.useCDTClipping = true;
		evaluator.attributes = attributes;
		const result = evaluator.evaluate(a, b, kind);
		return result.geometry.index ? result.geometry.toNonIndexed() : result.geometry;
	};
	try {
		return once(true);
	} catch (error) {
		console.log('boolean: CDT clipping failed, legacy splitter', error);
		return once(false);
	}
}

/**
 * Plan 99 K7: an ENGINE is the evaluate step alone, supplied from outside (the Mesh booleans module: Manifold in
 * WebAssembly). It sees plain numbers, never a three object: per operand the corners of a triangle soup, in one
 * frame, winding outward. `props` holds `size` more floats per corner (normal, uv, colour, the source id, whatever
 * the call carries): the engine interpolates ALL of them linearly onto the corners it makes and knows nothing of
 * their meaning. It answers the same shape (same `size`), or null / a throw when it cannot take these inputs
 * (an open mesh): the built-in library then runs, as it did before the engine existed.
 * @typedef {{position: Float32Array, props: Float32Array, size: number}} BooleanOperand
 * @typedef {(a: BooleanOperand, b: BooleanOperand, op: BooleanOp) => BooleanOperand | null | undefined} BooleanEngine
 */

/** @type {Map<string, {key: string, label: string, load: () => Promise<BooleanEngine>}>} in registration order */
const backends = new Map();

/**
 * Plan 99 K7: register a boolean backend (the Mesh booleans module does, through the SDK). `load` is called right
 * before a boolean and resolves to the engine; it may take its time the first time (a wasm to start) and should
 * cache. A later registration under the same key replaces the earlier one.
 * @param {string} key @param {string} label @param {() => Promise<BooleanEngine>} load @returns {() => void} undo
 */
export function registerBooleanBackend(key, label, load) {
	if (typeof load !== 'function') throw new Error('registerBooleanBackend: load must be a function');
	const entry = { key, label: String(label), load };
	backends.delete(key);
	backends.set(key, entry);
	// guarded by identity: a module's OLD teardown never removes the NEW registration a reload put under the key
	return () => {
		if (backends.get(key) === entry) backends.delete(key);
	};
}

/** the backend a boolean uses: the one registered last, or null (the built-in library alone)
 * @returns {{key: string, label: string, load: () => Promise<BooleanEngine>} | null} */
export function booleanBackend() {
	let last = null;
	for (const entry of backends.values()) last = entry;
	return last;
}

/** the corners of a baked operand as an engine sees them @param {THREE.BufferGeometry} g @param {string[]} names not position
 * @returns {BooleanOperand} */
function operandOf(g, names) {
	const position = /** @type {Float32Array} */ (g.getAttribute('position').array);
	const n = position.length / 3;
	const attrs = names.map((name) => g.getAttribute(name));
	const size = attrs.reduce((sum, a) => sum + a.itemSize, 0);
	const props = new Float32Array(n * size);
	let o = 0;
	for (let c = 0; c < n; c++)
		for (const a of attrs) for (let k = 0; k < a.itemSize; k++) props[o++] = /** @type {any} */ (a.array)[c * a.itemSize + k];
	return { position: position.slice(), props, size };
}

/**
 * Run an engine in place of the library. Its answer is CHECKED before it is believed (the engine is code from a
 * module): whole triangles, the agreed prop size, finite numbers, source ids that name a real input triangle.
 * @param {BooleanEngine} engine @param {THREE.BufferGeometry} ga @param {THREE.BufferGeometry} gb @param {BooleanOp} op
 * @param {string[]} attributes the library's list (position first, the source id last)
 * @returns {THREE.BufferGeometry | null} non-indexed, or null = use the library
 */
function engineRun(engine, ga, gb, op, attributes) {
	const names = attributes.filter((n) => n !== 'position');
	const a = operandOf(ga, names);
	const b = operandOf(gb, names);
	const out = engine(a, b, op);
	if (!out) return null;
	const { position, props } = out;
	if (!(position instanceof Float32Array) || !(props instanceof Float32Array)) throw new Error('engine answer: not Float32Array');
	const n = position.length / 3;
	if (position.length % 9 || props.length !== n * a.size) throw new Error('engine answer: wrong size');
	for (let i = 0; i < position.length; i++) if (!Number.isFinite(position[i])) throw new Error('engine answer: not finite');
	for (let i = 0; i < props.length; i++) if (!Number.isFinite(props[i])) throw new Error('engine answer: not finite');
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.BufferAttribute(position, 3));
	const trisA = a.position.length / 9;
	const trisB = b.position.length / 9;
	let at = 0;
	for (const name of names) {
		const size = ga.getAttribute(name).itemSize;
		const array = new Float32Array(n * size);
		for (let c = 0; c < n; c++) for (let k = 0; k < size; k++) array[c * size + k] = props[c * a.size + at + k];
		if (name === SRC) {
			// one id per TRIANGLE (its first corner's, rounded: interpolating a constant leaves float dust), and it
			// must name a triangle that went in
			for (let t = 0; t < n; t += 3) {
				const id = Math.round(array[t]);
				if (id >= 0 ? id >= trisA : -id - 1 >= trisB) throw new Error('engine answer: unknown source triangle');
				if (Math.abs(array[t + 1] - id) > 0.01 || Math.abs(array[t + 2] - id) > 0.01) throw new Error('engine answer: a triangle with two sources');
				array[t] = array[t + 1] = array[t + 2] = id;
			}
		}
		g.setAttribute(name, new THREE.BufferAttribute(array, size));
		at += size;
	}
	return g;
}

/**
 * Connected pieces (shared welded vertex) of a non-indexed flat position array.
 * @param {ArrayLike<number>} p @param {number} inv @returns {{comp: Int32Array, count: number}}
 */
function piecesOf(p, inv) {
	const tris = Math.floor(p.length / 9);
	const parent = new Int32Array(tris).map((_, i) => i);
	const find = (/** @type {number} */ a) => {
		while (parent[a] !== a) a = parent[a] = parent[parent[a]];
		return a;
	};
	/** @type {Map<string, number>} */
	const first = new Map();
	for (let t = 0; t < tris; t++)
		for (let c = 0; c < 3; c++) {
			const i = t * 9 + c * 3;
			const k = `${Math.round(p[i] * inv)},${Math.round(p[i + 1] * inv)},${Math.round(p[i + 2] * inv)}`;
			const f = first.get(k);
			if (f === undefined) first.set(k, t);
			else {
				const a = find(f);
				const b = find(t);
				if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
			}
		}
	const comp = new Int32Array(tris);
	/** @type {Map<number, number>} */
	const ids = new Map();
	for (let t = 0; t < tris; t++) {
		const r = find(t);
		if (!ids.has(r)) ids.set(r, ids.size);
		comp[t] = /** @type {number} */ (ids.get(r));
	}
	return { comp, count: ids.size };
}

/** the triangles of `g` whose piece is in `keep`, as a new non-indexed geometry
 * @param {THREE.BufferGeometry} g @param {Int32Array} comp @param {Set<number>} keep */
function subGeometry(g, comp, keep) {
	const out = new THREE.BufferGeometry();
	const tris = [...comp.keys()].filter((t) => keep.has(comp[t]));
	for (const [name, attr] of Object.entries(g.attributes)) {
		const s = attr.itemSize;
		const src = /** @type {any} */ (attr).array;
		const a = new Float32Array(tris.length * 3 * s);
		tris.forEach((t, i) => a.set(src.subarray(t * 3 * s, (t + 1) * 3 * s), i * 3 * s));
		out.setAttribute(name, new THREE.BufferAttribute(a, s));
	}
	return out;
}

/** concatenate non-indexed geometries with the same attributes @param {THREE.BufferGeometry[]} list */
function concat(list) {
	const out = new THREE.BufferGeometry();
	for (const name of Object.keys(list[0].attributes)) {
		const s = list[0].getAttribute(name).itemSize;
		const a = new Float32Array(list.reduce((n, g) => n + g.getAttribute(name).array.length, 0));
		let o = 0;
		for (const g of list) {
			a.set(/** @type {any} */ (g.getAttribute(name).array), o);
			o += g.getAttribute(name).array.length;
		}
		out.setAttribute(name, new THREE.BufferAttribute(a, s));
	}
	return out;
}

/** the most overlapping pieces one operand may merge before the cut (each merge is a library run) */
const MAX_SELF_MERGE = 16;
/** past this many pieces the overlap check (pairwise boxes) is skipped */
const MAX_PIECES = 512;

/**
 * Operand guards on a baked geometry: an inside-out CLOSED operand is flipped (BUG-C2); a closed operand made
 * of several pieces that OVERLAP (two merged objects, BUG-C7) is merged with itself first — the library
 * classifies by inside/outside, and a point inside two overlapping shells reads as outside. Says what it did
 * in `notes`, in words a person and the agent can act on.
 * @param {any} csg @param {THREE.BufferGeometry} g @param {string[]} attributes @param {string} who @param {string[]} notes
 */
function guardOperand(csg, g, attributes, who, notes) {
	const p = g.getAttribute('position').array;
	if (p.length < 9) return g;
	const { lo, hi } = boundsOf(p);
	const inv = keyScale(lo, hi);
	if (openEdgesFlat(p, inv)) return g; // open: no inside to judge (the wrapper reports open inputs)
	const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
	if (signedVolume(p) < -1e-12 * diag ** 3) {
		flipWinding(g);
		notes.push(`the ${who} was inside out (its faces pointed inward): it was turned right way out for the boolean`);
	}
	const { comp, count } = piecesOf(g.getAttribute('position').array, inv);
	if (count < 2 || count > MAX_PIECES) return g;
	/** per piece: bounds + volume */
	const pieces = Array.from({ length: count }, () => ({ lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity], vol: 0 }));
	const pa = g.getAttribute('position').array;
	for (let t = 0; t < comp.length; t++) {
		const pc = pieces[comp[t]];
		pc.vol += signedVolume(pa.subarray(t * 9, t * 9 + 9));
		for (let c = 0; c < 3; c++)
			for (let k = 0; k < 3; k++) {
				const v = pa[t * 9 + c * 3 + k];
				if (v < pc.lo[k]) pc.lo[k] = v;
				if (v > pc.hi[k]) pc.hi[k] = v;
			}
	}
	if (pieces.some((pc) => pc.vol <= 0)) return g; // a cavity shell (hollow part): pieces nest on purpose
	const gap = 1 / inv;
	const parent = pieces.map((_, i) => i);
	const find = (/** @type {number} */ a) => {
		while (parent[a] !== a) a = parent[a] = parent[parent[a]];
		return a;
	};
	let linked = 0;
	for (let i = 0; i < count; i++)
		for (let j = i + 1; j < count; j++) {
			const A = pieces[i];
			const B = pieces[j];
			if ([0, 1, 2].every((k) => A.lo[k] < B.hi[k] - gap && B.lo[k] < A.hi[k] - gap) && find(i) !== find(j)) {
				parent[find(j)] = find(i);
				linked++;
			}
		}
	if (!linked) return g;
	if (linked > MAX_SELF_MERGE) {
		notes.push(`the ${who} is ${count} pieces in one mesh and many of them overlap: the result may be wrong. Union the pieces first`);
		return g;
	}
	/** @type {Map<number, number[]>} */
	const clusters = new Map();
	for (let i = 0; i < count; i++) {
		const c = clusters.get(find(i));
		if (c) c.push(i);
		else clusters.set(find(i), [i]);
	}
	/** @type {THREE.BufferGeometry[]} */
	const parts = [];
	let merged = 0;
	for (const members of clusters.values()) {
		const whole = subGeometry(g, comp, new Set(members));
		if (members.length < 2) {
			parts.push(whole);
			continue;
		}
		let acc = subGeometry(g, comp, new Set([members[0]]));
		for (const m of members.slice(1)) acc = csgRun(csg, acc, subGeometry(g, comp, new Set([m])), csg.ADDITION, attributes);
		const sum = members.reduce((s, m) => s + pieces[m].vol, 0);
		const united = signedVolume(acc.getAttribute('position').array);
		if (united < sum * (1 - 1e-6) && united > 0) {
			parts.push(cleanGeometry(acc, true).geometry);
			merged += members.length;
		} else parts.push(whole); // the boxes overlapped, the solids did not
	}
	if (!merged) return g;
	notes.push(`the ${who} is made of ${merged} overlapping pieces in one mesh: they were merged (union) first`);
	return concat(parts);
}

/**
 * The PURE core: two geometries + their world matrices in, the boolean result
 * out, expressed in the TARGET's local frame (so it can replace the target's
 * geometry in place). Both inputs are baked into one frame (world, shifted to the
 * target's origin) and run as identity-transform brushes, which keeps the frame
 * question out of the library entirely. `csg` is the three-bvh-csg module
 * (injected: the wrapper lazy-loads it, the unit suite imports it directly).
 * The returned geometry's `userData.boolean` = `{source, notes, openEdges}`: per output
 * triangle its source (A triangle t -> t, B triangle t -> -(t + 1)), what the guards did
 * (words), and the closed-check.
 * `engine` (plan 99 K7, optional): the evaluate step from the Mesh booleans module. The guards before it and the
 * clean-up after it are the same either way; when it declines or throws, the library answers and
 * `userData.boolean.engine` says which one did ('module' | 'built-in').
 * @param {any} csg @param {THREE.BufferGeometry} geomA @param {THREE.Matrix4} matrixA
 * @param {THREE.BufferGeometry} geomB @param {THREE.Matrix4} matrixB @param {BooleanOp} op
 * @param {BooleanEngine | null} [engine]
 * @param {((done: number, total: number) => void) | null} [onStep] plan 99 K7: called after each of the BOOLEAN_STEPS
 * @returns {THREE.BufferGeometry} non-indexed, in A's local frame
 */
export function booleanGeometry(csg, geomA, matrixA, geomB, matrixB, op, engine = null, onStep = null) {
	// BUG-C10: a textured target keeps its uvs through the boolean even when the cutter has none (the cutter's
	// corners read 0,0: the cut walls are untextured, never the target's uvs carried by index onto other corners)
	const uv = !!geomA.getAttribute('uv');
	/** @type {Record<string, any>} */
	const givenB = {};
	const attrs = ['position', ...(geomA.getAttribute('normal') && geomB.getAttribute('normal') ? ['normal'] : []), ...(uv ? ['uv'] : [])];
	// DESIGN K-attr (BUG-C9): the TARGET's vertex colours ride the boolean; a cutter without the same colours takes,
	// per vertex, the colour of the nearest target vertex (a cut wall is the colour of what it cuts into)
	const colorA = geomA.getAttribute('color');
	const colorB = geomB.getAttribute('color');
	if (uv && !geomB.getAttribute('uv')) givenB.uv = new THREE.BufferAttribute(new Float32Array(geomB.getAttribute('position').count * 2), 2);
	if (colorA && (colorA.itemSize === 3 || colorA.itemSize === 4)) {
		attrs.push('color');
		if (!colorB || colorB.itemSize !== colorA.itemSize) givenB.color = nearestColours(geomA, matrixA, geomB, matrixB);
	}
	/** @type {string[]} */
	const notes = [];
	// one frame for the library: world, shifted to the target's origin (a part 1e4 from the origin keeps float32 detail)
	const o = new THREE.Vector3().setFromMatrixPosition(matrixA);
	const frame = new THREE.Matrix4().makeTranslation(-o.x, -o.y, -o.z);
	const toA = frame.clone().multiply(matrixA);
	const toB = frame.clone().multiply(matrixB);
	const attributes = [...(attrs.includes('normal') ? attrs : [...attrs, 'normal']), SRC];
	const a = guardOperand(csg, bake(geomA, toA, attrs, {}, 1), attributes, 'target', notes);
	onStep?.(1, BOOLEAN_STEPS.length);
	const b = guardOperand(csg, bake(geomB, toB, attrs, givenB, -1), attributes, 'cutter', notes);
	onStep?.(2, BOOLEAN_STEPS.length);
	const kind = op === 'union' ? csg.ADDITION : op === 'intersect' ? csg.INTERSECTION : csg.SUBTRACTION;
	/** @type {THREE.BufferGeometry | null} */
	let raw = null;
	if (engine) {
		try {
			raw = engineRun(engine, a, b, op, attributes);
		} catch (error) {
			console.log('boolean: the module engine did not answer, built-in library', error);
		}
	}
	const used = raw ? 'module' : 'built-in';
	raw ??= csgRun(csg, a, b, kind, attributes);
	a.dispose();
	b.dispose();
	onStep?.(3, BOOLEAN_STEPS.length);
	raw.applyMatrix4(toA.clone().invert());
	if (toA.determinant() < 0) flipWinding(raw);
	const { geometry, source, openEdges } = cleanGeometry(raw);
	raw.dispose();
	geometry.userData.boolean = { source, notes, openEdges, engine: used };
	return geometry;
}

/** plan 99 K7: what a boolean is doing, in order (the progress chip's words; `onStep(done)` names BOOLEAN_STEPS[done]) */
export const BOOLEAN_STEPS = ['checking the first shape', 'checking the second shape', 'cutting', 'cleaning up'];

/** the attributes a boolean reads from an operand (see `booleanGeometry`) */
const OPERAND_ATTRS = ['position', 'normal', 'uv', 'color'];

/**
 * Plan 99 K7 (worker path): an operand as plain typed arrays, read through the accessors exactly as `bake` reads
 * them (so a boolean on the packed copy gives the same floats as one on the geometry itself). Null when there is
 * nothing to cut.
 * @param {THREE.BufferGeometry} geometry
 * @returns {{attributes: Record<string, {array: Float32Array, itemSize: number}>, index: Uint32Array | null} | null}
 */
export function packOperand(geometry) {
	if (!geometry?.getAttribute?.('position')) return null;
	/** @type {Record<string, {array: Float32Array, itemSize: number}>} */
	const attributes = {};
	for (const name of OPERAND_ATTRS) {
		const src = geometry.getAttribute(name);
		if (!src) continue;
		const size = src.itemSize;
		const array = new Float32Array(src.count * size);
		for (let i = 0; i < src.count; i++) for (let k = 0; k < size; k++) array[i * size + k] = src.getComponent(i, k);
		attributes[name] = { array, itemSize: size };
	}
	let index = null;
	if (geometry.index) {
		index = new Uint32Array(geometry.index.count);
		for (let i = 0; i < index.length; i++) index[i] = geometry.index.getX(i);
	}
	return { attributes, index };
}

/** a packed operand (or a packed result) as a geometry again @param {{attributes: Record<string, {array: any, itemSize: number}>, index?: Uint32Array | null}} packed */
export function unpackOperand(packed) {
	const g = new THREE.BufferGeometry();
	for (const [name, a] of Object.entries(packed.attributes)) g.setAttribute(name, new THREE.BufferAttribute(a.array, a.itemSize));
	if (packed.index) g.setIndex(new THREE.BufferAttribute(packed.index, 1));
	return g;
}

/**
 * Plan 99 K7 (worker path): the whole built-in boolean on packed operands, its answer packed too. What the worker
 * runs (meshSession.worker.js `boolean`); the unit tests call it directly. `transfer` lists the answer's buffers.
 * @param {any} csg three-bvh-csg
 * @param {{a: any, matrixA: number[], b: any, matrixB: number[], op: BooleanOp}} job
 * @param {((done: number, total: number) => void) | null} [onStep]
 */
export function booleanPacked(csg, job, onStep = null) {
	const ga = unpackOperand(job.a);
	const gb = unpackOperand(job.b);
	const result = booleanGeometry(csg, ga, new THREE.Matrix4().fromArray(job.matrixA), gb, new THREE.Matrix4().fromArray(job.matrixB), job.op, null, onStep);
	onStep?.(4, BOOLEAN_STEPS.length);
	/** @type {Record<string, {array: any, itemSize: number}>} */
	const attributes = {};
	/** @type {ArrayBuffer[]} */
	const transfer = [];
	for (const [name, attr] of Object.entries(result.attributes)) {
		const a = /** @type {THREE.BufferAttribute} */ (attr);
		if (!a.array) continue;
		attributes[name] = { array: a.array, itemSize: a.itemSize };
		transfer.push(/** @type {ArrayBuffer} */ (a.array.buffer));
	}
	const info = result.userData.boolean ?? {};
	if (info.source?.buffer) transfer.push(info.source.buffer);
	if (result.index) transfer.push(/** @type {ArrayBuffer} */ (result.index.array.buffer));
	return { result: { attributes, index: result.index ? result.index.array : null, boolean: info }, transfer: [...new Set(transfer)] };
}

/**
 * The colour of the nearest vertex of A (world space) for every vertex of B, as a colour attribute the size of A's.
 * A grid search: rings of SpatialHash cells widen until a vertex is found (each found candidate is only accepted
 * within the radius searched, so the nearest wins).
 * @param {THREE.BufferGeometry} geomA @param {THREE.Matrix4} matrixA @param {THREE.BufferGeometry} geomB
 * @param {THREE.Matrix4} matrixB @returns {THREE.BufferAttribute}
 */
function nearestColours(geomA, matrixA, geomB, matrixB) {
	const colour = /** @type {THREE.BufferAttribute} */ (geomA.getAttribute('color'));
	const size = colour.itemSize;
	const posA = geomA.getAttribute('position');
	const posB = geomB.getAttribute('position');
	const pa = new Float64Array(posA.count * 3);
	const v = new THREE.Vector3();
	const box = new THREE.Box3();
	for (let i = 0; i < posA.count; i++) {
		v.fromBufferAttribute(posA, i).applyMatrix4(matrixA);
		pa.set([v.x, v.y, v.z], i * 3);
		box.expandByPoint(v);
	}
	const out = new Float32Array(posB.count * size).fill(1);
	if (!posA.count) return new THREE.BufferAttribute(out, size);
	const diag = Math.max(box.getSize(new THREE.Vector3()).length(), 1e-6);
	const cell = diag / Math.max(1, Math.cbrt(posA.count));
	const hash = new SpatialHash(pa, { cellSize: cell });
	for (let j = 0; j < posB.count; j++) {
		v.fromBufferAttribute(posB, j).applyMatrix4(matrixB);
		let best = -1;
		let bestD = Infinity;
		for (let r = cell; best < 0; r *= 2) {
			hash.query(v.x, v.y, v.z, r, (i) => {
				const d = (pa[i * 3] - v.x) ** 2 + (pa[i * 3 + 1] - v.y) ** 2 + (pa[i * 3 + 2] - v.z) ** 2;
				if (d < bestD || (d === bestD && i < best)) {
					bestD = d;
					best = i;
				}
			});
			if (r > 4 * diag + box.distanceToPoint(v) * 2) break;
		}
		if (best < 0) continue;
		for (let k = 0; k < size; k++) out[j * size + k] = colour.array[best * size + k];
	}
	return new THREE.BufferAttribute(out, size);
}

/** attribute names the clean-up carries, in corner order @param {THREE.BufferGeometry} g */
const namesOf = (g) => ['position', 'normal', 'uv', 'color', SRC].filter((n) => g.getAttribute(n));

/** triangles -> 3 corners -> flat [attr0..., attr1..., ...] @param {THREE.BufferGeometry} geometry @param {string[]} names */
function cornersOf(geometry, names) {
	const sizes = names.map((n) => geometry.getAttribute(n).itemSize);
	/** @type {number[][][]} */
	const tris = [];
	const pos = geometry.getAttribute('position');
	for (let i = 0; i + 2 < pos.count; i += 3) {
		/** @type {number[][]} */
		const tri = [];
		for (let c = 0; c < 3; c++) {
			/** @type {number[]} */
			const corner = [];
			names.forEach((n, k) => {
				const a = geometry.getAttribute(n);
				for (let j = 0; j < sizes[k]; j++) corner.push(a.getComponent(i + c, j));
			});
			tri.push(corner);
		}
		tris.push(tri);
	}
	return tris;
}

/** @param {number[][][]} tris @param {string[]} names @param {number[]} sizes */
function geometryOf(tris, names, sizes) {
	const out = new THREE.BufferGeometry();
	names.forEach((n, k) => {
		const array = new Float32Array(tris.length * 3 * sizes[k]);
		let o = 0;
		let offset = 0;
		for (let j = 0; j < k; j++) offset += sizes[j];
		for (const t of tris) for (const c of t) for (let j = 0; j < sizes[k]; j++) array[o++] = c[offset + j];
		out.setAttribute(n, new THREE.BufferAttribute(array, sizes[k]));
	});
	return out;
}

/** weld: every corner within 2 quanta of another joins its cluster and takes the cluster's first position, so
 * after it two distinct positions are always more than a key cell apart (the welded keys cannot disagree)
 * @param {number[][][]} tris @param {number} inv */
function snapCorners(tris, inv) {
	const p = new Float64Array(tris.length * 9);
	let o = 0;
	for (const t of tris) for (const c of t) (p[o++] = c[0]), (p[o++] = c[1]), (p[o++] = c[2]);
	if (!p.length) return;
	const rep = new SpatialHash(p, { cellSize: 2 / inv }).clusters(2 / inv);
	let i = 0;
	for (const t of tris)
		for (const c of t) {
			const r = rep[i++];
			c[0] = p[r * 3];
			c[1] = p[r * 3 + 1];
			c[2] = p[r * 3 + 2];
		}
}

/** drop zero-area triangles (collapsed by the weld, or a needle whose middle corner sits on its long edge; the
 * T-junction split then closes the neighbour across that edge) @param {number[][][]} tris */
function dropSlivers(tris) {
	return tris.filter(([A, B, C]) => {
		const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
		const vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
		const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
		const L2 = Math.max(ux * ux + uy * uy + uz * uz, vx * vx + vy * vy + vz * vz, (C[0] - B[0]) ** 2 + (C[1] - B[1]) ** 2 + (C[2] - B[2]) ** 2);
		return L2 > 0 && Math.sqrt(cx * cx + cy * cy + cz * cz) > 2e-7 * L2;
	});
}

/**
 * The weld / sliver / T-junction / closed-check pass every result goes through.
 * @param {THREE.BufferGeometry} geometry non-indexed @param {boolean} [keepSource] keep the source-id attribute
 * @returns {{geometry: THREE.BufferGeometry, source: Int32Array | null, openEdges: number}}
 */
function cleanGeometry(geometry, keepSource = false) {
	const names = namesOf(geometry);
	const sizes = names.map((n) => geometry.getAttribute(n).itemSize);
	let tris = cornersOf(geometry, names);
	const { lo, hi } = boundsOf(geometry.getAttribute('position').array);
	const inv = keyScale(lo, hi);
	snapCorners(tris, inv);
	for (let round = 0; round < 4; round++) {
		const kept = dropSlivers(tris);
		const dropped = kept.length !== tris.length;
		tris = splitTJunctions(kept, inv);
		if (!dropped && dropSlivers(tris).length === tris.length) break;
	}
	const s = names.indexOf(SRC);
	let offset = 0;
	for (let j = 0; j < s; j++) offset += sizes[j];
	const source = s < 0 ? null : Int32Array.from(tris, (t) => Math.round(t[0][offset]));
	const drop = s >= 0 && !keepSource;
	const out = geometryOf(tris, drop ? names.filter((n) => n !== SRC) : names, drop ? sizes.filter((_, k) => k !== s) : sizes);
	return { geometry: out, source, openEdges: openEdgesFlat(out.getAttribute('position').array, inv) };
}

/**
 * Split away the T-JUNCTIONS a CSG result is full of. The library cuts each
 * triangle where the other mesh crosses it, so a vertex the cut put on one side
 * of an edge is not on the triangle across it: the surface is closed to the eye
 * but its welded edges are not shared — every mesh tool (loops, fill, bevel, the
 * watertight checks) then sees a crack. For every edge used ONCE, any open-edge
 * endpoint lying strictly inside it is a T-junction vertex; the triangle owning
 * the edge is split there (all such vertices at once, in order along the edge).
 * Repeats until nothing changes (a split can expose the next one). Positions only
 * — uvs/normals of the split corners are LERPED along the edge, so the mapping
 * does not shear. The weld key and the on-the-edge tolerance are relative to the
 * bounding box (`keyScale`).
 * @param {THREE.BufferGeometry} geometry non-indexed, position (+ uv/normal)
 * @returns {THREE.BufferGeometry} a new non-indexed geometry
 */
export function repairTJunctions(geometry) {
	const names = namesOf(geometry);
	const sizes = names.map((n) => geometry.getAttribute(n).itemSize);
	const { lo, hi } = boundsOf(geometry.getAttribute('position').array);
	return geometryOf(splitTJunctions(cornersOf(geometry, names), keyScale(lo, hi)), names, sizes);
}

/** @param {number[][][]} tris @param {number} inv the weld-key scale @returns {number[][][]} */
function splitTJunctions(tris, inv) {
	const keyOf = (/** @type {number[]} */ c) => `${Math.round(c[0] * inv)},${Math.round(c[1] * inv)},${Math.round(c[2] * inv)}`;
	const floor2 = (0.1 / inv) ** 2;
	const tiny2 = (0.01 / inv) ** 2;
	for (let pass = 0; pass < 8; pass++) {
		/** @type {Map<string, number>} */
		const use = new Map();
		for (const t of tris)
			for (let e = 0; e < 3; e++) {
				const a = keyOf(t[e]);
				const b = keyOf(t[(e + 1) % 3]);
				const k = a < b ? a + '|' + b : b + '|' + a;
				use.set(k, (use.get(k) || 0) + 1);
			}
		/** @type {Map<string, number[]>} open-edge endpoints: the only T-junction candidates */
		const candidates = new Map();
		for (const t of tris)
			for (let e = 0; e < 3; e++) {
				const a = keyOf(t[e]);
				const b = keyOf(t[(e + 1) % 3]);
				if (use.get(a < b ? a + '|' + b : b + '|' + a) !== 1) continue;
				candidates.set(a, t[e]);
				candidates.set(b, t[(e + 1) % 3]);
			}
		if (!candidates.size) break;
		const points = [...candidates.values()];
		let changed = false;
		/** @type {number[][][]} */
		const next = [];
		for (const t of tris) {
			let split = null;
			for (let e = 0; e < 3 && !split; e++) {
				const A = t[e];
				const B = t[(e + 1) % 3];
				const a = keyOf(A);
				const b = keyOf(B);
				if (use.get(a < b ? a + '|' + b : b + '|' + a) !== 1) continue;
				const dx = B[0] - A[0];
				const dy = B[1] - A[1];
				const dz = B[2] - A[2];
				const len2 = dx * dx + dy * dy + dz * dz;
				if (len2 < tiny2) continue;
				/** @type {{s: number, p: number[]}[]} */
				const inside = [];
				for (const p of points) {
					const s = ((p[0] - A[0]) * dx + (p[1] - A[1]) * dy + (p[2] - A[2]) * dz) / len2;
					if (s <= 1e-6 || s >= 1 - 1e-6) continue;
					const k = keyOf(p);
					if (k === a || k === b) continue;
					const ex = A[0] + dx * s - p[0];
					const ey = A[1] + dy * s - p[1];
					const ez = A[2] + dz * s - p[2];
					if (ex * ex + ey * ey + ez * ez > Math.max(1e-10 * len2, floor2)) continue;
					inside.push({ s, p });
				}
				if (inside.length) split = { e, inside: inside.sort((x, y) => x.s - y.s) };
			}
			if (!split) {
				next.push(t);
				continue;
			}
			changed = true;
			const A = t[split.e];
			const B = t[(split.e + 1) % 3];
			const C = t[(split.e + 2) % 3];
			// the chain A, v1, ..., vn, B — every new corner takes the T vertex's exact
			// position (so it welds) and the edge's lerped non-position attributes
			const chain = [A];
			for (const { s, p } of split.inside) {
				const corner = A.map((v, j) => v + (B[j] - v) * s);
				corner[0] = p[0];
				corner[1] = p[1];
				corner[2] = p[2];
				chain.push(corner);
			}
			chain.push(B);
			for (let i = 0; i + 1 < chain.length; i++) next.push([chain[i], chain[i + 1], C]);
		}
		tris = next;
		if (!changed) break;
	}
	return tris;
}

/**
 * Q9 (cut faces wear the cutter's material): the material slot of every result triangle from its SOURCE.
 * @param {Int32Array} source per result triangle: target triangle t -> t, cutter triangle t -> -(t + 1)
 * @param {(t: number) => number} targetSlot the slot of target triangle t
 * @param {(t: number) => number} cutterSlot the RESULT slot for cutter triangle t
 * @returns {Int32Array}
 */
export function resultSlots(source, targetSlot, cutterSlot) {
	const out = new Int32Array(source.length);
	for (let i = 0; i < source.length; i++) {
		const s = source[i];
		out[i] = Math.max(0, (s >= 0 ? targetSlot(s) : cutterSlot(-s - 1)) | 0);
	}
	return out;
}

/**
 * The stable order that puts triangles in slot order (`order[to] = from`), or null when they already are.
 * Deterministic: equal slots keep their order, so two machines with the same result agree.
 * @param {Int32Array} slots @returns {number[] | null}
 */
export function slotOrder(slots) {
	let sorted = true;
	for (let i = 1; i < slots.length && sorted; i++) if (slots[i] < slots[i - 1]) sorted = false;
	if (sorted) return null;
	return Array.from(slots, (_, i) => i).sort((a, b) => slots[a] - slots[b] || a - b);
}

/** the look fields two materials must share to be one slot after a boolean */
const LOOK_NUMBERS = ['roughness', 'metalness', 'opacity', 'emissiveIntensity', 'side', 'alphaTest'];
const LOOK_FLAGS = ['transparent', 'wireframe', 'flatShading', 'vertexColors'];
const LOOK_MAPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap'];

/**
 * Q9: do two materials LOOK the same (so a cutter that wears the target's look adds no slot)? Type, colours, the
 * plain numbers and flags, and the same image per map (and its tiling). The same object is the same look.
 * @param {any} a @param {any} b @returns {boolean}
 */
export function sameLook(a, b) {
	if (a === b) return true;
	if (!a || !b || a.type !== b.type) return false;
	if (a.userData?.shaderGraph || b.userData?.shaderGraph) return false;
	const hex = (/** @type {any} */ c) => (c?.isColor ? c.getHex() : null);
	if (hex(a.color) !== hex(b.color) || hex(a.emissive) !== hex(b.emissive)) return false;
	for (const k of LOOK_NUMBERS) if ((a[k] ?? null) !== (b[k] ?? null)) return false;
	for (const k of LOOK_FLAGS) if (!!a[k] !== !!b[k]) return false;
	for (const k of LOOK_MAPS) {
		const x = a[k];
		const y = b[k];
		if (!x !== !y) return false;
		if (!x) continue;
		if ((x.source ?? x.image) !== (y.source ?? y.image)) return false;
		if (x.repeat && y.repeat && (!x.repeat.equals(y.repeat) || !x.offset.equals(y.offset) || x.rotation !== y.rotation)) return false;
	}
	return true;
}
