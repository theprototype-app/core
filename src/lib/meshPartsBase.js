// 110-named-parts, the BOOT half of meshParts.js (int 1.92 boot diet): storage, carry and the wire / history
// packing that the peer meshgeo applier (meshGeoApply, peerHandler) needs at boot. Pure. The editing and the fold
// live in meshParts.js, which re-exports everything here, so callers that edit parts import meshParts.js only.

// 110-named-parts: a NAMED PART = a set of a mesh's faces saved on the mesh under a name ("nose", "left arm").
// Not a material: a name only, so a face can be in several parts, a part costs no draw, and an object with a
// shader graph has them too. Pure (no scene, no store, no THREE): the storage, the carry across a geometry
// swap, the wire / history packing and the FOLD that takes the tags through every mesh operator.
//
// - STORAGE: `geometry.userData.__parts = {names, bits}`, one bitmask per triangle (bit i = names[i]), beside the
//   stored faces (`__topo`): userData round-trips through toJSON / ObjectLoader and glTF extras.
// - CARRY: a swap keeps the parts when the triangle count is unchanged (a move, a sculpt stroke); anything else
//   that did not bring its own parts leaves `{names, lost: true}`, so the mesh summary SAYS they were lost
//   instead of pointing at the wrong triangles.
// - FOLD: every operator carries a triangle's MATERIAL SLOT onto the faces it makes from it (withSlot, the
//   kernel's fMat). For one edit_mesh op the part bits ride in that same tag (`slot + FOLD_STRIDE * (combo + 1)`)
//   and the commit takes them out again (`unfoldState`) before anything is applied, sent or recorded.

/** where parts live on a geometry */
export const PARTS_KEY = '__parts';
/** at most this many parts on one mesh (a bit each in an Int32) */
export const MAX_PARTS = 24;
/** a part's name, at most this long */
export const PART_NAME_MAX = 40;
/** the fold's stride: material slots stay below it */
export const FOLD_STRIDE = 1024;

/** triangles in a geometry, index-expanded @param {any} geometry */
export function triCountOf(geometry) {
	const position = geometry?.attributes?.position;
	if (!position) return 0;
	return (geometry.index ? geometry.index.count : position.count) / 3;
}

/** a usable part name, or null @param {any} name @returns {string | null} */
export function cleanPartName(name) {
	if (typeof name !== 'string') return null;
	const n = name.trim();
	return n && n.length <= PART_NAME_MAX ? n : null;
}

/** @param {any} names */
function namesValid(names) {
	if (!Array.isArray(names) || names.length > MAX_PARTS) return false;
	const seen = new Set();
	for (const n of names) {
		if (cleanPartName(n) !== n || seen.has(n)) return false;
		seen.add(n);
	}
	return true;
}

/** @param {any} bits @param {number} count @param {number} nNames */
function bitsValid(bits, count, nNames) {
	if (!bits || typeof bits.length !== 'number' || bits.length !== count) return false;
	const limit = nNames >= 31 ? -1 : (1 << nNames) - 1;
	for (let t = 0; t < count; t++) {
		const b = bits[t];
		if (!Number.isInteger(b) || b < 0 || (b & ~limit) !== 0) return false;
	}
	return true;
}

/**
 * The parts of a geometry, or null when it has none (or they were lost, or do not fit its triangles).
 * @param {any} geometry @returns {{ names: string[], bits: ArrayLike<number> } | null}
 */
export function readParts(geometry) {
	const p = geometry?.userData?.[PARTS_KEY];
	if (!p || p.lost || !namesValid(p.names) || !p.names.length) return null;
	return bitsValid(p.bits, triCountOf(geometry), p.names.length)
		? { names: p.names, bits: p.bits }
		: null;
}

/** the names of parts this geometry LOST (an edit that did not carry them), [] when none @param {any} geometry
 * @returns {string[]} */
export function lostPartsOf(geometry) {
	const p = geometry?.userData?.[PARTS_KEY];
	if (!p || !Array.isArray(p.names) || !p.names.length) return [];
	if (p.lost) return p.names.slice();
	return readParts(geometry) ? [] : p.names.slice();
}

/**
 * Store parts on a geometry (plain arrays). Empty names = none: the key stays as an explicit "no parts"
 * when the geometry had some, so a peer and an undo clear theirs too. Invalid parts store nothing.
 * @param {any} geometry @param {{ names: string[], bits: ArrayLike<number> } | null} parts @returns {boolean}
 */
export function storeParts(geometry, parts) {
	if (!geometry) return false;
	geometry.userData = geometry.userData ?? {};
	if (!parts || !parts.names?.length) {
		if (geometry.userData[PARTS_KEY]) geometry.userData[PARTS_KEY] = { names: [], bits: [] };
		return true;
	}
	if (!namesValid(parts.names) || !bitsValid(parts.bits, triCountOf(geometry), parts.names.length))
		return false;
	geometry.userData[PARTS_KEY] = { names: parts.names.slice(), bits: Array.from(parts.bits) };
	return true;
}

/** mark a geometry's parts lost (kept by name, so the summary can say which) @param {any} geometry
 * @param {string[]} names */
export function markPartsLost(geometry, names) {
	if (!geometry || !names.length) return;
	geometry.userData = geometry.userData ?? {};
	geometry.userData[PARTS_KEY] = { names: names.slice(), lost: true };
}

/**
 * Carry parts across a geometry SWAP that brought none of its own: kept when the triangle count is the same
 * (positions-only paths keep the order), else marked lost. @param {any} geometry @param {any} previous
 * @returns {'carried' | 'lost' | 'none'}
 */
export function carryParts(geometry, previous) {
	const had = previous?.userData?.[PARTS_KEY];
	if (!had) return 'none';
	if (!had.lost && Array.isArray(had.names) && !had.names.length) {
		geometry.userData = geometry.userData ?? {};
		geometry.userData[PARTS_KEY] = { names: [], bits: [] };
		return 'none';
	}
	const parts = readParts(previous);
	if (parts && storeParts(geometry, parts)) return 'carried';
	markPartsLost(geometry, parts ? parts.names : lostPartsOf(previous));
	return 'lost';
}

// ---- history and wire --------------------------------------------------------------------------

/**
 * The parts as a history-state field: `{names, bits: Int32Array}`, `{names: [], bits}` = none, `{names, lost}`;
 * null when the geometry never had parts (the state then carries no field at all). @param {any} geometry
 */
export function partsStateOf(geometry) {
	const p = geometry?.userData?.[PARTS_KEY];
	if (!p) return null;
	if (p.lost) return { names: p.names.slice(), lost: true };
	const parts = readParts(geometry);
	if (parts) return { names: parts.names.slice(), bits: Int32Array.from(parts.bits) };
	const lost = lostPartsOf(geometry);
	return lost.length ? { names: lost, lost: true } : { names: [], bits: new Int32Array(0) };
}

/** apply a history-state / wire `parts` value to a fresh geometry (true = it decided the parts)
 * @param {any} geometry @param {any} state */
export function applyPartsState(geometry, state) {
	if (!state || !Array.isArray(state.names)) return false;
	if (state.lost) {
		if (namesValid(state.names)) markPartsLost(geometry, state.names);
		return true;
	}
	if (!state.names.length) {
		// an explicit "no parts" (a forget, an undo to before the first part): kept as such, so it is sent on
		geometry.userData = geometry.userData ?? {};
		geometry.userData[PARTS_KEY] = { names: [], bits: [] };
		return true;
	}
	return storeParts(geometry, { names: state.names, bits: toInts(state.bits) });
}

/** the optional meshgeo sibling fields (read off the committed object, as faceCounts are), or {} @param {any} geometry */
export function partWireFields(geometry) {
	const p = geometry?.userData?.[PARTS_KEY];
	if (!p || p.lost) return {};
	const parts = readParts(geometry);
	if (parts)
		return { partNames: parts.names.slice(), partBits: Int32Array.from(parts.bits).buffer };
	return Array.isArray(p.names) && !p.names.length ? { partNames: [] } : {};
}

/** the received fields as a parts state, or null (absent / malformed = carry) @param {any} names @param {any} bits */
export function partsFromWire(names, bits) {
	if (!Array.isArray(names) || !namesValid(names)) return null;
	if (!names.length) return { names: [], bits: new Int32Array(0) };
	if (bits == null) return null;
	return { names, bits: toInts(bits) };
}

/** @param {any} data @returns {Int32Array} */
function toInts(data) {
	if (data instanceof Int32Array) return data;
	if (data instanceof ArrayBuffer)
		return new Int32Array(data.slice(0, data.byteLength - (data.byteLength % 4)));
	if (ArrayBuffer.isView(data)) {
		const v = /** @type {any} */ (data);
		if (v.BYTES_PER_ELEMENT === 1)
			return new Int32Array(
				v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength - (v.byteLength % 4))
			);
		return Int32Array.from(v);
	}
	return Int32Array.from(Array.isArray(data) ? data : []);
}
