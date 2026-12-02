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

// ---- editing the parts -------------------------------------------------------------------------

/**
 * Save `tris` as the part `name` (`how`: 'replace' (default; a new part when the name is new), 'add', 'remove').
 * @param {{ names: string[], bits: ArrayLike<number> } | null} parts @param {number} count triangles in the mesh
 * @param {string} name @param {number[]} tris @param {'replace' | 'add' | 'remove'} [how]
 * @returns {{ names: string[], bits: Int32Array } | { error: string }}
 */
export function withPart(parts, count, name, tris, how = 'replace') {
	const clean = cleanPartName(name);
	if (!clean) return { error: 'name: a part name of 1-' + PART_NAME_MAX + ' characters' };
	const names = parts ? parts.names.slice() : [];
	const bits = parts ? Int32Array.from(parts.bits) : new Int32Array(count);
	let i = names.indexOf(clean);
	if (i < 0) {
		if (how === 'remove') return { error: 'no part "' + clean + '" on this mesh' };
		if (names.length >= MAX_PARTS)
			return { error: 'a mesh has at most ' + MAX_PARTS + ' parts (forget one first)' };
		names.push(clean);
		i = names.length - 1;
	}
	const bit = 1 << i;
	if (how === 'replace') for (let t = 0; t < count; t++) bits[t] &= ~bit;
	for (const t of tris)
		if (t >= 0 && t < count) bits[t] = how === 'remove' ? bits[t] & ~bit : bits[t] | bit;
	return { names, bits };
}

/** forget a part (its bit goes, the higher bits move down) @param {{ names: string[], bits: ArrayLike<number> }} parts
 * @param {string} name @returns {{ names: string[], bits: Int32Array } | { error: string }} */
export function withoutPart(parts, name) {
	const i = parts ? parts.names.indexOf(name) : -1;
	if (i < 0)
		return {
			error:
				'no part "' +
				name +
				'" on this mesh' +
				(parts?.names.length
					? ' (it has ' + parts.names.map((n) => '"' + n + '"').join(', ') + ')'
					: '')
		};
	const names = parts.names.filter((_, j) => j !== i);
	const low = (1 << i) - 1;
	const bits = Int32Array.from(parts.bits, (b) => (b & low) | ((b >>> (i + 1)) << i));
	return { names, bits };
}

/** rename a part @param {{ names: string[], bits: ArrayLike<number> }} parts @param {string} from @param {string} to */
export function renamedPart(parts, from, to) {
	const clean = cleanPartName(to);
	if (!clean) return { error: 'rename: a part name of 1-' + PART_NAME_MAX + ' characters' };
	const i = parts ? parts.names.indexOf(from) : -1;
	if (i < 0) return { error: 'no part "' + from + '" on this mesh' };
	if (clean !== from && parts.names.includes(clean))
		return { error: 'this mesh already has a part "' + clean + '"' };
	const names = parts.names.slice();
	names[i] = clean;
	return { names, bits: Int32Array.from(parts.bits) };
}

/** the triangles of part `name` ([] when the mesh has no such part) @param {{ names: string[], bits: ArrayLike<number> } | null} parts
 * @param {string} name @returns {number[]} */
export function partTris(parts, name) {
	const i = parts ? parts.names.indexOf(name) : -1;
	if (i < 0) return [];
	const bit = 1 << i;
	/** @type {number[]} */
	const out = [];
	const bits = /** @type {ArrayLike<number>} */ (parts?.bits);
	for (let t = 0; t < bits.length; t++) if (bits[t] & bit) out.push(t);
	return out;
}

// ---- the fold ----------------------------------------------------------------------------------

/** 110-named-parts-2: the fold's combo table, ONE per page: a combo index means the same bits in every fold (the
 * session's op mesh outlives an operator, and edit_mesh and Edit Mesh fold the same mesh) @type {Map<number, number>} */
const comboIndex = new Map();
/** @type {number[]} combo index -> bits */
const comboBits = [];

/** the combo index of `bits` (registered on first sight) @param {number} bits */
function comboOf(bits) {
	let c = comboIndex.get(bits);
	if (c === undefined) {
		c = comboBits.length;
		comboBits.push(bits);
		comboIndex.set(bits, c);
	}
	return c;
}

/**
 * Fold part bits into material groups: one group per run of equal (slot, bits); `materialIndex` =
 * slot + FOLD_STRIDE * (combo + 1) for EVERY triangle (bits 0 has a combo too), so a triangle that comes out of an
 * operator below FOLD_STRIDE is one with no ancestor (110-named-parts-2).
 * @param {any[] | null | undefined} groups the geometry's own @param {number} count triangles
 * @param {ArrayLike<number>} bits @returns {{ groups: any[], combos: number[] }}
 */
export function foldGroups(groups, count, bits) {
	const slots = new Int32Array(count);
	for (const g of groups ?? []) {
		const s = Math.max((g.start | 0) / 3, 0);
		const e = Math.min(s + (g.count | 0) / 3, count);
		for (let t = s; t < e; t++) slots[t] = (g.materialIndex || 0) % FOLD_STRIDE;
	}
	/** @type {any[]} */
	const out = [];
	for (let t = 0; t < count; t++) {
		const m = slots[t] + FOLD_STRIDE * (comboOf(bits[t] | 0) + 1);
		const last = out[out.length - 1];
		if (last && last.materialIndex === m) last.count += 3;
		else out.push({ start: t * 3, count: 3, materialIndex: m });
	}
	return { groups: out, combos: comboBits };
}

/**
 * 110-named-parts-2: the groups an operator should see for `geometry`: its own with the part bits folded in when it
 * has parts (already folded ones as they are), else its own. @param {any} geometry @returns {any[]}
 */
export function foldedGroupsOf(geometry) {
	const parts = readParts(geometry);
	if (!parts || isFolded(geometry.groups)) return geometry.groups;
	return foldGroups(geometry.groups, triCountOf(geometry), parts.bits).groups;
}

/**
 * 110-named-parts-2: an operator's output state with its parts taken out of the slot tag: plain groups plus
 * `parts {names, bits}` (a triangle with no ancestor is in no part). A state with plain groups (no triangle came from
 * a folded one) comes back as it went, so the swap's carry says the parts lost. @param {any} state
 * @param {string[]} names the parts of the mesh the operator ran on
 */
export function unfoldWith(state, names) {
	if (!state || typeof state !== 'object' || Array.isArray(state) || ArrayBuffer.isView(state)) return state;
	if (!isFolded(state.groups)) return state;
	const count = Math.floor((state.positions?.length ?? 0) / 9);
	const { groups, bits } = unfoldGroups(state.groups, count, comboBits);
	return { ...state, groups, parts: { names: names.slice(), bits } };
}

/** is this group list folded @param {any[] | null | undefined} groups */
export function isFolded(groups) {
	return !!groups?.some((g) => (g.materialIndex || 0) >= FOLD_STRIDE);
}

/**
 * Take the part bits back out of folded groups: the plain slot groups (null when every slot is 0) and the
 * bits per triangle. @param {any[] | null | undefined} groups @param {number} count @param {number[]} combos
 * @returns {{ groups: any[] | null, bits: Int32Array }}
 */
export function unfoldGroups(groups, count, combos) {
	const bits = new Int32Array(count);
	const slots = new Int32Array(count);
	for (const g of groups ?? []) {
		const s = Math.max((g.start | 0) / 3, 0);
		const e = Math.min(s + (g.count | 0) / 3, count);
		const m = g.materialIndex || 0;
		const combo = Math.floor(m / FOLD_STRIDE) - 1;
		for (let t = s; t < e; t++) {
			slots[t] = m % FOLD_STRIDE;
			bits[t] = combo >= 0 ? (combos[combo] ?? 0) : 0;
		}
	}
	/** @type {any[]} */
	const out = [];
	for (let t = 0; t < count; t++) {
		const last = out[out.length - 1];
		if (last && last.materialIndex === slots[t]) last.count += 3;
		else out.push({ start: t * 3, count: 3, materialIndex: slots[t] });
	}
	return { groups: out.some((g) => g.materialIndex > 0) ? out : null, bits };
}

/** the folds in flight, by object uuid (one edit_mesh op at a time) @type {Map<string, { geometry: any, groups: any[], combos: number[], names: string[] }>} */
const folds = new Map();

/**
 * Fold `object`'s parts into its geometry's groups for one operator (nothing when it has no parts). The
 * caller ends it with `endPartFold` whatever happens. @param {any} object @returns {boolean} folded
 */
export function beginPartFold(object) {
	const geometry = object?.geometry;
	const parts = readParts(geometry);
	if (!parts || !object.uuid) return false;
	const count = triCountOf(geometry);
	const original = (geometry.groups ?? []).map((/** @type {any} */ g) => ({ ...g }));
	const { groups, combos } = foldGroups(original, count, parts.bits);
	geometry.clearGroups();
	for (const g of groups) geometry.addGroup(g.start, g.count, g.materialIndex);
	folds.set(object.uuid, { geometry, groups: original, combos, names: parts.names.slice() });
	return true;
}

/** put the live geometry's own groups back (when the op never swapped it) @param {string} uuid */
function restoreLive(uuid) {
	const f = folds.get(uuid);
	if (!f) return;
	if (isFolded(f.geometry.groups)) {
		f.geometry.clearGroups();
		for (const g of f.groups) f.geometry.addGroup(g.start, g.count, g.materialIndex);
	}
}

/** end a fold (a failed op leaves the geometry as it was) @param {string} uuid */
export function endPartFold(uuid) {
	restoreLive(uuid);
	folds.delete(uuid);
}

/**
 * The commit's half of the fold: put the live geometry's groups back, then turn a folded state (an op's
 * `before` or `after`: `{positions, groups, ...}`) into plain groups plus `parts`. A bare positions array, or a
 * state with plain groups, comes back as it went. @param {string} uuid @param {any} state
 */
export function unfoldState(uuid, state) {
	const f = folds.get(uuid);
	if (!f) return state;
	restoreLive(uuid);
	if (!state || typeof state !== 'object' || Array.isArray(state) || ArrayBuffer.isView(state))
		return state;
	if (!isFolded(state.groups)) return state;
	const count = Math.floor((state.positions?.length ?? 0) / 9);
	const { groups, bits } = unfoldGroups(state.groups, count, comboBits);
	return { ...state, groups, parts: { names: f.names.slice(), bits } };
}

/** is a fold in flight on `uuid` (the commit asks) @param {string} uuid */
export function foldActive(uuid) {
	return folds.has(uuid);
}
