import { MAX_FACE_TRIS } from './meshBudget';

// STORED MESH TOPOLOGY (the half-edge/n-gon workstream, phase 1).
//
// The geometry in this app is a triangle SOUP: which triangles form one logical face
// is RE-DERIVED from coplanarity every time the mesh changes (`pairQuads`,
// `groupFaces`). The hardening batch measured exactly why that is a dead end: rotate
// an extruded band 4 degrees and each wall quad's two triangles diverge by ~9 degrees,
// which no coplanarity threshold can separate from a genuine crease — so all eight
// wall quads silently leave the topology and every loop tool declines. Subdivide had
// the same shape: a 4-way triangle split gave a quad eight triangles with no grid
// pairing, `pairQuads` matched the kites, and the pinwheel made loops undefined.
//
// So topology becomes DATA the operators author, and derivation becomes the fallback.
// This module owns only the boring, testable half: storage, validation, and the wire
// packing. Derivation stays in faceEdit (it is the operators' business), which keeps
// this file free of scene and store imports and makes it a pure unit.
//
// Design decisions this implements (posted for review in the cloud plan doc):
// - A2 topology is an EXTRA CHANNEL, not a rewrite: a face is a GROUPING of triangle
//   indices, positions stay the geometric truth, and every operator keeps its
//   tris-in/tris-out shape. An operator that does not author faces simply lets the
//   applier re-derive, i.e. today's behaviour.
// - A4 the wire packs CSR-style as flat Int32 raw BYTES (`faceCounts` + `faceTris`),
//   never nested arrays: binarypack recurses per element and `broadcast`'s catch
//   swallows the overflow, so the message would silently never leave.
// - A7 a carry-over must DROP mismatched topology rather than keep it, because several
//   commit paths are positions-only and lean on carry-over.
//
// UVs are deliberately NOT stored here. They are already per face CORNER on the
// triangle soup (`tri.uv`), which is the face-varying model A1 requires — a UV seam is
// one position carrying two different UVs — so the existing channel is already
// correct and needs no migration.

/** where stored topology lives on a geometry. `userData` round-trips through
 * toJSON/ObjectLoader and through GLTF extras, so it survives the paths that matter
 * without a new field on any message. */
const TOPO_KEY = '__topo';

/**
 * Is this face partition VALID for a mesh of `triCount` triangles? Every triangle
 * must belong to exactly one face, and every index must be in range.
 *
 * This is the A7 invariant and the reason stored topology can never corrupt a mesh:
 * anything that fails here is dropped and the caller re-derives.
 * @param {number[][]|null|undefined} faces @param {number} triCount
 * @returns {boolean}
 */
export function facesValidFor(faces, triCount) {
	if (!Array.isArray(faces) || !faces.length) return false;
	const seen = new Uint8Array(triCount);
	let total = 0;
	for (const face of faces) {
		if (!Array.isArray(face) || !face.length) return false;
		for (const tri of face) {
			if (!Number.isInteger(tri) || tri < 0 || tri >= triCount) return false;
			if (seen[tri]) return false; // a triangle in two faces
			seen[tri] = 1;
			total++;
		}
	}
	return total === triCount;
}

/**
 * Write a face partition onto a geometry. Stored as PLAIN ARRAYS in `userData` so it
 * survives toJSON/ObjectLoader and GLTF extras untouched.
 * @param {any} geometry @param {number[][]} faces @returns {boolean} stored
 */
export function storeFaces(geometry, faces) {
	if (!geometry) return false;
	const triCount = triangleCountOf(geometry);
	if (!facesValidFor(faces, triCount)) return false;
	geometry.userData = geometry.userData ?? {};
	geometry.userData[TOPO_KEY] = {
		counts: faces.map((face) => face.length),
		tris: faces.flat()
	};
	return true;
}

/** Forget any stored topology — an operator that cannot describe its output should
 * clear rather than leave a stale partition for the applier to trust.
 * @param {any} geometry */
export function clearStoredFaces(geometry) {
	if (geometry?.userData) delete geometry.userData[TOPO_KEY];
}

/**
 * Read the stored partition, or null when there is none or it does not fit the mesh.
 * Validation is not optional: a positions-only commit can change the triangle count
 * under a partition that was correct a moment ago.
 * @param {any} geometry @returns {number[][]|null}
 */
export function readStoredFaces(geometry) {
	const stored = geometry?.userData?.[TOPO_KEY];
	if (!stored?.counts?.length || !stored?.tris?.length) return null;
	const faces = unpackFaces(stored.counts, stored.tris);
	return facesValidFor(faces, triangleCountOf(geometry)) ? faces : null;
}

/** triangles in a geometry, index-expanded like `readTriangles` counts them
 * @param {any} geometry */
export function triangleCountOf(geometry) {
	const position = geometry?.attributes?.position;
	if (!position) return 0;
	return (geometry.index ? geometry.index.count : position.count) / 3;
}

// ---- wire format -----------------------------------------------------------

/**
 * CSR pack for the wire: one Int32 count per face plus a flat Int32 run of triangle
 * indices. Integers, so this is exact and about half the size of a plain array — and
 * crucially NOT nested, which is what blows binarypack's per-element recursion.
 * @param {number[][]} faces
 * @returns {{faceCounts: ArrayBuffer, faceTris: ArrayBuffer}|null}
 */
export function packFaces(faces) {
	if (!Array.isArray(faces) || !faces.length) return null;
	const counts = new Int32Array(faces.length);
	let total = 0;
	faces.forEach((face, i) => {
		counts[i] = face.length;
		total += face.length;
	});
	const tris = new Int32Array(total);
	let at = 0;
	for (const face of faces) for (const tri of face) tris[at++] = tri;
	return { faceCounts: counts.buffer, faceTris: tris.buffer };
}

/**
 * Unpack whatever arrives: a plain array (a history replay), an ArrayBuffer (the wire)
 * or a typed-array VIEW — binarypack may hand back a view into a LARGER buffer, so the
 * exact bytes have to be sliced. Same normalisation `toFloats` does for positions.
 * @param {any} faceCounts @param {any} faceTris @returns {number[][]}
 */
export function unpackFaces(faceCounts, faceTris) {
	const counts = toInts(faceCounts);
	const tris = toInts(faceTris);
	/** @type {number[][]} */
	const faces = [];
	let at = 0;
	for (const count of counts) {
		if (count <= 0 || at + count > tris.length) return [];
		faces.push(Array.from(tris.subarray(at, at + count)));
		at += count;
	}
	return faces;
}

/** @param {any} data @returns {Int32Array} */
function toInts(data) {
	if (data instanceof ArrayBuffer) return new Int32Array(data);
	if (ArrayBuffer.isView(data))
		return new Int32Array(
			/** @type {any} */ (data).buffer.slice(
				/** @type {any} */ (data).byteOffset,
				/** @type {any} */ (data).byteOffset + /** @type {any} */ (data).byteLength
			)
		);
	// a list of numbers, never a bare number: `new Int32Array(n)` would allocate n ints
	if (!Array.isArray(data) || data.length > MAX_FACE_TRIS) return new Int32Array(0);
	return new Int32Array(data);
}

/** Corner budget, the integer sibling of MAX_SNAPSHOT — indices, not coordinates,
 * so it stays a separate number. It lives in meshBudget.js now, with the rest of
 * the ceilings and the measurement that set them; re-exported here because that is
 * where callers already look for it. */
export { MAX_FACE_TRIS };

/**
 * The optional wire fields for a snapshot, or `{}` when there is nothing worth
 * sending. Absent means "re-derive", which is exactly what an older peer does anyway —
 * so an old client is never WRONG, only less capable (the groups/uvs precedent).
 * @param {number[][]|null} faces @returns {any}
 */
export function facesWireFields(faces) {
	if (!faces?.length) return {};
	const total = faces.reduce((sum, face) => sum + face.length, 0);
	if (total > MAX_FACE_TRIS) return {};
	const packed = packFaces(faces);
	return packed ? packed : {};
}

/**
 * Apply incoming topology to a geometry, dropping it unless it fits.
 * @param {any} geometry @param {any} faceCounts @param {any} faceTris
 * @returns {boolean} whether stored topology is now present
 */
export function applyFacesWire(geometry, faceCounts, faceTris) {
	if (!geometry) return false;
	if (faceCounts == null || faceTris == null) {
		// nothing on the wire: a positions-only sender, or an older peer. Whatever the
		// geometry already carries is about to be replaced, so it cannot be trusted.
		clearStoredFaces(geometry);
		return false;
	}
	const faces = unpackFaces(faceCounts, faceTris);
	if (!storeFaces(geometry, faces)) {
		clearStoredFaces(geometry);
		return false;
	}
	return true;
}

/**
 * Carry topology across a geometry SWAP: keep it only when it still describes the new
 * mesh exactly. A rigid move (same triangle count and order) keeps its faces; anything
 * that adds or removes triangles drops them and the caller re-derives.
 *
 * This is the invariant that lets positions-only commit paths stay positions-only.
 * @param {any} geometry the fresh geometry @param {any} previous the one being replaced
 * @returns {boolean} whether topology survived
 */
export function carryFaces(geometry, previous) {
	const faces = readStoredFaces(previous);
	if (!faces) return false;
	return storeFaces(geometry, faces);
}

/**
 * Compose the partition an operator's OUTPUT deserves (P10).
 *
 * Three kinds of triangle come out of an operator and each needs different treatment:
 * `authored` faces are what the operator KNOWS it built (a wall quad, one cell of a
 * subdivision grid) and are taken verbatim; everything else that came from an old
 * triangle rejoins that triangle's old face; anything genuinely new and unclaimed
 * becomes its own single-triangle face.
 *
 * Authored faces win over the carry-over on purpose. Subdivide is the case that forces
 * it: its eight output triangles all descend from ONE old quad, so a pure carry-over
 * would call them one eight-triangle face, when the truth is four sub-quads.
 * @param {number[][]|null} oldFaces the partition the operator consumed
 * @param {number[]} origin newIndex -> the old index it came from, or -1
 * @param {number[][]} authored faces the operator built, in NEW indices
 * @returns {number[][]}
 */
export function composeFaces(oldFaces, origin, authored) {
	const claimed = new Set();
	/** @type {number[][]} */
	const out = [];
	for (const face of authored ?? []) {
		if (!face?.length || face.some((tri) => claimed.has(tri))) continue;
		face.forEach((tri) => claimed.add(tri));
		out.push([...face]);
	}
	/** @type {Map<number, number>} old tri -> which old face it was in */
	const faceOf = new Map();
	(oldFaces ?? []).forEach((face, fi) => face.forEach((tri) => faceOf.set(tri, fi)));
	/** @type {Map<number, number[]>} */
	const grouped = new Map();
	origin.forEach((from, to) => {
		if (claimed.has(to)) return;
		const fi = from >= 0 ? faceOf.get(from) : undefined;
		if (fi === undefined) {
			out.push([to]);
			return;
		}
		let list = grouped.get(fi);
		if (!list) grouped.set(fi, (list = []));
		list.push(to);
	});
	return [...out, ...grouped.values()];
}

/**
 * The trivial origin map for an operator that KEPT every input triangle at its index and
 * appended new ones (extrude, inset — `cloneTris` then `pushQuad`).
 * @param {number} oldCount @param {number} newCount @returns {number[]}
 */
export function appendOrigin(oldCount, newCount) {
	/** @type {number[]} */
	const origin = [];
	for (let i = 0; i < newCount; i++) origin.push(i < oldCount ? i : -1);
	return origin;
}

/**
 * The appended triangles read as consecutive PAIRS, which is exactly what `pushQuad`
 * emits: one quad = two triangles, in order. An odd tail is left as a singleton rather
 * than paired with something it does not belong to.
 * @param {number} oldCount @param {number} newCount @returns {number[][]}
 */
export function appendedQuads(oldCount, newCount) {
	/** @type {number[][]} */
	const quads = [];
	for (let i = oldCount; i < newCount; i += 2)
		quads.push(i + 1 < newCount ? [i, i + 1] : [i]);
	return quads;
}

/**
 * Re-key a partition after an operator emitted a NEW triangle list, given a map from
 * new triangle index to the OLD index it came from (-1 for genuinely new triangles).
 * New triangles are appended as their own single-triangle faces, which is the honest
 * default: an operator that knows better should author its faces explicitly.
 * @param {number[][]} oldFaces @param {number[]} origin newIndex -> oldIndex | -1
 * @returns {number[][]}
 */
export function remapFaces(oldFaces, origin) {
	/** @type {Map<number, number>} old tri -> which old face it was in */
	const faceOf = new Map();
	oldFaces.forEach((face, fi) => face.forEach((tri) => faceOf.set(tri, fi)));
	/** @type {Map<number, number[]>} old face -> new tris */
	const grouped = new Map();
	/** @type {number[][]} */
	const fresh = [];
	origin.forEach((from, to) => {
		const fi = from >= 0 ? faceOf.get(from) : undefined;
		if (fi === undefined) {
			fresh.push([to]);
			return;
		}
		let list = grouped.get(fi);
		if (!list) grouped.set(fi, (list = []));
		list.push(to);
	});
	return [...grouped.values(), ...fresh];
}

// ---- K9 edge marks: the `__edges` channel (fw-mesh-kernel stage 1c, DESIGN K9 + K-S) -------------------
//
// One entry per MARKED edge, keyed by an output corner: `at[i]` = corner c, meaning "the triangle side from
// corner c to the next corner of its triangle"; `val[i]` = crease (low 8 bits) | seam (bit 8) | sharp (bit 9).
// Stored as plain arrays (they ride toJSON / GLTF extras like `__topo`) with a K-S stamp: the triangle count
// and a 32-bit hash of the position bytes when it was written.
// - A COMMIT that knows its output (an operator, an undo side, a peer's `edges` field) stores what it says.
// - A CARRY across a positions-only swap (a drag, a sculpt pass, a live preview: same triangles, moved corners)
//   keeps the marks when the triangle count is unchanged, and restamps.
// - A path that REPLACES the geometry from outside (a load or a pasted / joined object's JSON: sceneSchema)
//   keeps the channel only when the full stamp matches; booleans drop it outright. Never re-fitted by count there.

const EDGES_KEY = '__edges';
const EDGE_BITS = 0x3ff;

/** FNV-1a over the position floats' bytes, word-wise (K-S). Same value for a Float32Array and for the plain
 * numbers toJSON wrote from it. @param {ArrayLike<number>} positions @returns {number} */
export function positionsHash(positions) {
	const floats = positions instanceof Float32Array ? positions : Float32Array.from(/** @type {any} */ (positions));
	const words = new Uint32Array(floats.buffer, floats.byteOffset, floats.length);
	let h = 0x811c9dc5;
	for (let i = 0; i < words.length; i++) {
		h = Math.imul(h ^ (words[i] & 0xffff), 0x01000193);
		h = Math.imul(h ^ (words[i] >>> 16), 0x01000193);
	}
	return h >>> 0;
}

/** the K-S stamp of a live geometry @param {any} geometry @returns {{ n: number, h: number }} */
export function edgesStamp(geometry) {
	const position = geometry?.attributes?.position;
	return { n: triangleCountOf(geometry), h: position ? positionsHash(position.array) : 0 };
}

/**
 * A channel as typed arrays or plain lists, from the store (`{at, val}`), history or the wire (ArrayBuffers or
 * views). null when malformed or over the corner budget. @param {any} edges
 * @returns {{ at: number[], val: number[] } | null}
 */
function edgeLists(edges) {
	if (!edges || typeof edges !== 'object') return null;
	const at = listOf(edges.at, Uint32Array);
	const val = listOf(edges.val, Uint16Array);
	if (!at || !val || at.length !== val.length || at.length > MAX_FACE_TRIS) return null;
	return { at, val };
}

/** @param {any} data @param {Uint32ArrayConstructor | Uint16ArrayConstructor} Kind @returns {number[] | null} */
function listOf(data, Kind) {
	if (Array.isArray(data)) return data.length > MAX_FACE_TRIS ? null : data;
	if (data instanceof ArrayBuffer) return data.byteLength % Kind.BYTES_PER_ELEMENT ? null : Array.from(new Kind(data));
	if (ArrayBuffer.isView(data) && !(data instanceof DataView)) {
		const view = /** @type {any} */ (data);
		if (view instanceof Kind) return Array.from(view);
		if (view.byteLength % Kind.BYTES_PER_ELEMENT) return null;
		return Array.from(new Kind(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength)));
	}
	return null;
}

/** does the channel fit a mesh of `triCount` triangles: corners in range, integer, one entry per corner, a mark in
 * each value @param {{ at: number[], val: number[] }} edges @param {number} triCount */
function edgesValidFor(edges, triCount) {
	const corners = triCount * 3;
	const seen = new Set();
	for (let i = 0; i < edges.at.length; i++) {
		const c = edges.at[i];
		const v = edges.val[i];
		if (!Number.isInteger(c) || c < 0 || c >= corners || seen.has(c)) return false;
		if (!Number.isInteger(v) || v <= 0 || v > EDGE_BITS) return false;
		seen.add(c);
	}
	return true;
}

/**
 * Write a channel onto a geometry, stamped with its CURRENT positions. An empty, malformed or ill-fitting channel
 * clears instead (absent = nothing marked). @param {any} geometry @param {any} edges @returns {boolean} stored
 */
export function storeEdges(geometry, edges) {
	if (!geometry) return false;
	const lists = edgeLists(edges);
	if (!lists || !lists.at.length || !edgesValidFor(lists, triangleCountOf(geometry))) {
		clearStoredEdges(geometry);
		return false;
	}
	geometry.userData = geometry.userData ?? {};
	// the stamp is read when the channel is SAVED (toJSON, GLTF extras, structured clone), so it always says the
	// positions it is saved with: in-place writers (a sculpt pass, a live drag) need not restamp
	const channel = { at: lists.at.slice(), val: lists.val.slice() };
	Object.defineProperty(channel, 'stamp', { enumerable: true, get: () => edgesStamp(geometry) });
	geometry.userData[EDGES_KEY] = channel;
	return true;
}

/** @param {any} geometry */
export function clearStoredEdges(geometry) {
	if (geometry?.userData) delete geometry.userData[EDGES_KEY];
}

/**
 * The stored marks, or null when none or they no longer fit the triangle count (a positions-only commit may have
 * changed it under them). Positions are not re-hashed here: a move keeps its marks.
 * @param {any} geometry @returns {{ at: number[], val: number[] } | null}
 */
export function readStoredEdges(geometry) {
	const stored = geometry?.userData?.[EDGES_KEY];
	const lists = edgeLists(stored);
	if (!lists?.at.length) return null;
	const triCount = triangleCountOf(geometry);
	if (!edgesValidFor(lists, triCount)) return null;
	return lists;
}

/** Carry marks across a positions-only swap: kept (and restamped) when the triangle count is unchanged, else
 * dropped. @param {any} geometry the fresh geometry @param {any} previous @returns {boolean} carried */
export function carryEdges(geometry, previous) {
	const edges = readStoredEdges(previous);
	if (edges && triangleCountOf(geometry) === triangleCountOf(previous)) return storeEdges(geometry, edges);
	clearStoredEdges(geometry);
	return false;
}

/**
 * Apply an incoming channel: `undefined` = the sender said nothing (an older peer, a positions-only sender, a bare
 * history side): carry by count; anything else (`null`, `{at, val}` lists or the wire's ArrayBuffers, empty = no
 * marks) is the truth. @param {any} geometry @param {any} previous @param {any} edges @returns {boolean} present
 */
export function applyEdges(geometry, previous, edges) {
	if (edges === undefined) return carryEdges(geometry, previous);
	if (edges === null) {
		clearStoredEdges(geometry);
		return false;
	}
	return storeEdges(geometry, edges);
}

/**
 * The optional meshgeo field (DESIGN K9): `edges: {at, val}` as raw Uint32 / Uint16 bytes when the geometry has
 * marks; EMPTY buffers when `cleared` (the commit took the last marks away, so peers drop theirs); else nothing
 * (absent = the peer carries by count: `__edges` stays out of object JSON to peers, like `__parts`, so a peer that
 * joined later has none and must not wipe everyone's). An older peer ignores the field.
 * @param {any} geometry @param {boolean} [cleared] @returns {{ edges?: { at: ArrayBuffer, val: ArrayBuffer } }}
 */
export function edgesWireFields(geometry, cleared = false) {
	const edges = readStoredEdges(geometry);
	if (!edges && !cleared) return {};
	return {
		edges: {
			at: Uint32Array.from(edges?.at ?? []).buffer,
			val: Uint16Array.from(edges?.val ?? []).buffer
		}
	};
}

/**
 * K-S for a geometry's JSON (a load, a paste, a joined object): drop a `__edges` whose stamp does not match the
 * positions it arrives with: never re-fitted. Mutates `json`. @param {any} json a BufferGeometry toJSON
 * @returns {boolean} whether a channel was dropped
 */
export function dropStaleEdgesJson(json) {
	const stored = json?.userData?.[EDGES_KEY];
	if (stored === undefined) return false;
	const position = json?.data?.attributes?.position;
	const array = position?.array;
	const index = json?.data?.index?.array;
	const ok =
		Array.isArray(array) &&
		position.itemSize === 3 &&
		!index &&
		stored?.stamp?.n === array.length / 9 &&
		stored.stamp.h === positionsHash(array) &&
		!!edgeLists(stored) &&
		edgesValidFor(/** @type {any} */ (edgeLists(stored)), array.length / 9);
	if (!ok) delete json.userData[EDGES_KEY];
	return !ok;
}
