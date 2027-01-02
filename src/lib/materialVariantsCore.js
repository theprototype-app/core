// 102b-embed row 16 — MATERIAL VARIANTS, the pure half (no THREE, no stores): what a variant list
// looks like, the one check every way in uses (a file, a peer, an AI write, a glTF import), and the
// mesh paths a look is keyed by.
//
// An object (or a group) holds named LOOKS in `userData.variants`:
//   { active: '<name>' | '', looks: [{ name, mats: { '<path>': <materials payload> } }] }
// A look keeps one `materials` payload (materialsHandler.materialsPayload's shape: materials,
// textures, images, mapDataUrls, mapSources, groups) per mesh under the holder. A mesh is keyed by
// its CHILD-INDEX PATH from the holder ('' = the holder itself, '0/2' = the third child of its
// first child), so a duplicated group keeps working (uuids change on a copy, child order does not).
// Switching a look puts each payload back through the existing `materials` path. ADDITIVE: no
// variants = no field; an older build keeps the field it does not know and ignores it.
import { materialSetVerdict } from './sceneSchema.js';

export const VARIANT_NAME_MAX = 60;
export const MAX_VARIANTS = 16;
export const MAX_VARIANT_MESHES = 64;
/** the whole list as JSON text: a look holds whole material payloads (images included) */
export const MAX_VARIANTS_BYTES = 4 * 1024 * 1024;
const PATH = /^(?:\d{1,4}(?:\/\d{1,4}){0,15})?$/;

/** a clean variant name: trimmed, one line, at most VARIANT_NAME_MAX characters ('' when unusable)
 * @param {any} name @returns {string} */
export function cleanVariantName(name) {
	if (typeof name !== 'string') return '';
	// eslint-disable-next-line no-control-regex
	return name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, VARIANT_NAME_MAX);
}

/** @param {any} path */
export function isVariantPath(path) {
	return typeof path === 'string' && PATH.test(path);
}

/**
 * THE check (file, wire, AI, import): a variant list the app may hold, or null to drop it. Names are
 * cleaned and must be unique (case-insensitive), at most MAX_VARIANTS looks of at most
 * MAX_VARIANT_MESHES meshes, every payload passes sceneSchema.materialSetVerdict (the `materials`
 * message's own check), the whole list stays under MAX_VARIANTS_BYTES, and `active` names a look or ''.
 * @param {any} value @returns {{active: string, looks: {name: string, mats: Record<string, any>}[]} | null}
 */
export function normalizeVariants(value) {
	if (!value || typeof value !== 'object' || Array.isArray(value) || !Array.isArray(value.looks)) return null;
	if (value.looks.length === 0 || value.looks.length > MAX_VARIANTS) return null;
	/** @type {{name: string, mats: Record<string, any>}[]} */
	const looks = [];
	const seen = new Set();
	for (const look of value.looks) {
		if (!look || typeof look !== 'object' || Array.isArray(look)) return null;
		const name = cleanVariantName(look.name);
		if (!name || seen.has(name.toLowerCase())) return null;
		seen.add(name.toLowerCase());
		const mats = look.mats;
		if (!mats || typeof mats !== 'object' || Array.isArray(mats)) return null;
		const paths = Object.keys(mats);
		if (paths.length === 0 || paths.length > MAX_VARIANT_MESHES) return null;
		for (const path of paths) if (!isVariantPath(path) || !materialSetVerdict(mats[path])) return null;
		looks.push({ name, mats });
	}
	let size = 0;
	try {
		size = JSON.stringify(looks).length;
	} catch {
		return null;
	}
	if (size > MAX_VARIANTS_BYTES) return null;
	const wanted = cleanVariantName(value.active);
	const active = looks.find((l) => l.name.toLowerCase() === wanted.toLowerCase())?.name ?? '';
	return { active, looks };
}

/** the wire / file verdict: a list normalizeVariants keeps, or null (= remove) @param {any} value */
export function variantsVerdict(value) {
	return value === null || normalizeVariants(value) !== null;
}

/** a look by name (case-insensitive) @param {any} variants @param {any} name */
export function findLook(variants, name) {
	const want = cleanVariantName(name).toLowerCase();
	if (!want || !Array.isArray(variants?.looks)) return null;
	return variants.looks.find((/** @type {any} */ l) => String(l?.name ?? '').toLowerCase() === want) ?? null;
}

/** the names, in order @param {any} variants @returns {string[]} */
export function variantNames(variants) {
	return Array.isArray(variants?.looks) ? variants.looks.map((/** @type {any} */ l) => String(l?.name ?? '')).filter(Boolean) : [];
}

/** a name not taken yet: 'Look', 'Look 2', ... @param {any} variants @param {string} [base] */
export function freeVariantName(variants, base = 'Look') {
	const taken = new Set(variantNames(variants).map((n) => n.toLowerCase()));
	const clean = cleanVariantName(base) || 'Look';
	if (!taken.has(clean.toLowerCase())) return clean;
	for (let i = 2; i < 1000; i++) {
		const next = `${clean.slice(0, VARIANT_NAME_MAX - 5)} ${i}`;
		if (!taken.has(next.toLowerCase())) return next;
	}
	return clean;
}

/**
 * The child-index path from `holder` down to `node` ('' = the holder), or null when `node` is not
 * under it. Works on anything with `parent` / `children` (THREE objects, test doubles).
 * @param {any} holder @param {any} node @returns {string | null}
 */
export function pathFrom(holder, node) {
	/** @type {number[]} */
	const steps = [];
	let at = node;
	while (at && at !== holder) {
		const parent = at.parent;
		if (!parent) return null;
		const index = parent.children.indexOf(at);
		if (index < 0) return null;
		steps.unshift(index);
		at = parent;
	}
	return at === holder ? steps.join('/') : null;
}

/** the node at a path under `holder`, or null @param {any} holder @param {string} path */
export function nodeAt(holder, path) {
	if (!isVariantPath(path)) return null;
	let at = holder;
	if (path === '') return at;
	for (const step of path.split('/')) {
		at = at?.children?.[Number(step)];
		if (!at) return null;
	}
	return at;
}

/** the meshes under a holder (itself included) with their paths, in traversal order
 * @param {any} holder @returns {{path: string, mesh: any}[]} */
export function meshesUnder(holder) {
	/** @type {{path: string, mesh: any}[]} */
	const out = [];
	/** @param {any} node @param {string} path */
	const walk = (node, path) => {
		if (!node || out.length >= MAX_VARIANT_MESHES) return;
		if (node.isMesh && node.material) out.push({ path, mesh: node });
		(node.children ?? []).forEach((/** @type {any} */ child, /** @type {number} */ i) => walk(child, path === '' ? String(i) : `${path}/${i}`));
	};
	walk(holder, '');
	return out;
}
