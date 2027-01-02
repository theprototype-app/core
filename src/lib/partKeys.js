// 199 subpart-anim — A PART'S ADDRESS. A model that is saved as its FILE (an animated import) is parsed
// again on every open and on every peer, so the uuids of its inner nodes are that parse's own: an
// authored animation keyed by such a uuid was lost at the next open, and never reached a peer at all.
// The ROOT's uuid is the one every save and every peer agree on, so a set on an inner node also carries
// where the node is: `part: {root, path, at}` (the names and the child indexes from the root down).
// The store stays keyed by the live uuid; a key that names no object is found again by this address.
//
// A pure leaf (no imports, the latticeMark shape): animatedImports says which roots are re-parsed and
// when one lands, animationPreview writes and resolves the address.

const MAX_DEPTH = 32;
const MAX_NAME = 200;

/** @typedef {{root: string, path: string[], at: number[]}} PartAddress */

/** @type {(uuid: string) => boolean} */
let reparsed = () => false;
/** animatedImports: is this the root of a model whose save is its file? @param {(uuid: string) => boolean} fn */
export function setReparsedRootTest(fn) {
	reparsed = fn;
}

/** @type {(object: any) => boolean} */
let modelPart = () => false;
/** animatedImports: is this one part of a model that is saved and sent as its file? @param {(object: any) => boolean} fn */
export function setModelPartTest(fn) {
	modelPart = fn;
}
/** An edit of such a part would be in no save and reach nobody: the edits refuse it. @param {any} object @returns {boolean} */
export const isModelPart = (object) => !!object && modelPart(object);
/** what the person and an AI app are told */
export const PART_WORDS = 'This is one part of a rigged model. A part cannot be painted, renamed, hidden, deleted or moved out on its own yet: the change would not be saved or reach anyone else.';
/** the same for taking the whole model apart */
export const UNGROUP_WORDS = 'This is a rigged model, so it cannot be ungrouped yet: its parts would be lost for everyone else. The model is unchanged.';

/** @type {Set<() => void>} */
const landed = new Set();
/** @param {() => void} fn */
export function onPartRootLanded(fn) {
	landed.add(fn);
}
/** animatedImports: a re-parsed model was just built (its nodes have this parse's uuids) */
export function partRootLanded() {
	for (const fn of landed) fn();
}

/** a stored address, checked (a save or a peer wrote it), else null @param {any} raw @returns {PartAddress | null} */
export function normalizePartAddress(raw) {
	if (!raw || typeof raw !== 'object' || typeof raw.root !== 'string' || !raw.root || raw.root.length > 80) return null;
	if (!Array.isArray(raw.path) || !raw.path.length || raw.path.length > MAX_DEPTH) return null;
	if (!raw.path.every((/** @type {any} */ n) => typeof n === 'string' && n.length <= MAX_NAME)) return null;
	const at = Array.isArray(raw.at) && raw.at.length === raw.path.length && raw.at.every((/** @type {any} */ i) => Number.isInteger(i) && i >= 0) ? raw.at.slice() : [];
	return { root: raw.root, path: raw.path.slice(), at };
}

/** the address of `object` when it is an inner node of a re-parsed model, else null
 * @param {any} object @param {(uuid: string) => boolean} [isRoot] @returns {PartAddress | null} */
export function partAddressOf(object, isRoot = reparsed) {
	/** @type {string[]} */
	const path = [];
	/** @type {number[]} */
	const at = [];
	for (let o = object; o?.parent && path.length < MAX_DEPTH; o = o.parent) {
		path.unshift(String(o.name ?? '').slice(0, MAX_NAME));
		at.unshift(o.parent.children.indexOf(o));
		if (isRoot(o.parent.uuid)) return { root: o.parent.uuid, path, at };
	}
	return null;
}

/** the node an address names under `root`: by its indexes when the names along them still match, else by
 * its names (the first child of each name), else null @param {any} root @param {PartAddress} address */
export function nodeAtAddress(root, address) {
	if (!root || !address?.path?.length) return null;
	/** @type {any} */
	let o = root;
	if (address.at.length === address.path.length) {
		for (let i = 0; o && i < address.path.length; i++) {
			const c = o.children?.[address.at[i]];
			o = c && String(c.name ?? '') === address.path[i] ? c : null;
		}
		if (o) return o;
	}
	o = root;
	for (let i = 0; o && i < address.path.length; i++) o = (o.children ?? []).find((/** @type {any} */ c) => String(c.name ?? '') === address.path[i]) ?? null;
	return o ?? null;
}
