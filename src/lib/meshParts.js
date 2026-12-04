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

export * from './meshPartsBase.js';
import { PART_NAME_MAX, MAX_PARTS, FOLD_STRIDE, triCountOf, cleanPartName, readParts } from './meshPartsBase.js';
// the storage / carry / wire half lives in meshPartsBase.js (the play boot reaches only that half)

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
