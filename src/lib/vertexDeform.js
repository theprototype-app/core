import * as THREE from 'three';

// ONE MATERIAL CLONE PER MESH FOR EVERY VERTEX DEFORMER (fix-agenttest item 2). Body Wave
// (motion/motionNodes.js) and Jiggle (sim/jiggleRuntime.js) each cloned the mesh's material
// and wrapped its onBeforeCompile. Stacked on one object they wrapped EACH OTHER: jiggle
// cloned the wave's clone, the wave saw "a material swapped under us", re-wrapped jiggle's
// clone, and its declarations went in twice — "'bwToRoot' : redefinition", the object drawn
// with a broken program. Two Body Wave nodes on one object did the same on their own.
//
// Here a mesh has at most ONE clone, holding an ordered list of deformers. Each deformer is
// a declaration block, a `#include <begin_vertex>` replacement (which keeps the include at
// its top, so each one wraps the next and they COMPOSE on `transformed`) and the uniforms
// it drives. Its identifiers share a PREFIX (`bw`, `j`); a second deformer of one kind on
// the same mesh gets them suffixed (`bwToRoot_1`), so two waves compose instead of colliding.
// The uniform VALUE objects are the caller's own, so its per-frame writes reach the shader.
// A leaf: three only.

/**
 * @typedef {{key: string, vertex: string, extra?: {anchor: string, code: string}[]}} DeformVariant
 * @typedef {{kind: string, prefix: string, key: string, decl: string, vertex: string, uniforms: Record<string, any>, fragment?: string | ((source: string) => string), extra?: {anchor: string, code: string}[], variant?: (material: any) => DeformVariant}} DeformSpec
 * 111 deform: `extra` = further `#include <anchor>` replacements (each keeps the include inside its code), for a
 * deformer that must run after skinning or correct the normal; `variant` = the key / vertex / extra for ONE material
 * (a lit slot and an unlit slot of one mesh need different code). Both absent = exactly as before.
 * `fragment` = declarations put at the top of the fragment shader (a wet object's own amount: weather/wetRuntime.js), or a
 * function that rewrites it (hair/hairShader.js; one per mesh, never suffixed).
 * A mesh with a material ARRAY (several slots) is cloned slot by slot when a deformer asks with `slots: true`; the
 * deformers written before that (Body Wave, Jiggle) still get null for such a mesh, as they always did.
 * @typedef {{original: any, clone: any, deformers: Map<string, DeformSpec & {slot: number}>}} DeformRecord
 */

/** @type {WeakMap<any, DeformRecord>} mesh -> its record */
const records = new WeakMap();

/** @param {string} source @param {string} prefix @param {number} slot */
function suffixed(source, prefix, slot) {
	if (!slot) return source;
	return source.replace(new RegExp('\\b' + prefix + '([A-Z]\\w*)', 'g'), (_, rest) => prefix + rest + '_' + slot);
}

/** clone -> the material it was cloned from: a mesh copied while deformed (Object3D.clone shares the material) asks
 * with somebody else's clone on it, and must clone the ORIGINAL, or it would inherit that mesh's deformers
 * @type {WeakMap<any, any>} */
const origins = new WeakMap();

/** @param {DeformRecord} record */
function compose(record) {
	const list = [...record.deformers.values()];
	const originals = Array.isArray(record.original) ? record.original : [record.original];
	const clones = Array.isArray(record.clone) ? record.clone : [record.clone];
	clones.forEach((/** @type {any} */ clone, /** @type {number} */ index) => {
		const original = originals[index];
		const previous = original.onBeforeCompile;
		/** @type {(DeformSpec & {slot: number})[]} */
		const mine = list.map((d) => (d.variant ? { ...d, ...d.variant(original) } : d));
		clone.onBeforeCompile = (/** @type {any} */ shader, /** @type {any} */ renderer) => {
			if (typeof previous === 'function' && previous !== THREE.Material.prototype.onBeforeCompile) previous(shader, renderer);
			let decl = '';
			for (const d of mine) {
				for (const [name, uniform] of Object.entries(d.uniforms)) shader.uniforms[suffixed(name, d.prefix, d.slot)] = uniform;
				decl += suffixed(d.decl, d.prefix, d.slot);
				shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', suffixed(d.vertex, d.prefix, d.slot));
				if (d.fragment) shader.fragmentShader = typeof d.fragment === 'function' ? d.fragment(shader.fragmentShader) : suffixed(d.fragment, d.prefix, d.slot) + shader.fragmentShader;
				for (const x of d.extra ?? []) shader.vertexShader = shader.vertexShader.replace('#include <' + x.anchor + '>', suffixed(x.code, d.prefix, d.slot));
			}
			shader.vertexShader = decl + shader.vertexShader;
		};
		const baseKey = original.customProgramCacheKey?.() ?? '';
		const key = mine.map((d) => '|' + d.key + (d.slot ? '_' + d.slot : '')).join('');
		clone.customProgramCacheKey = () => baseKey + key;
		clone.needsUpdate = true;
	});
}

/** the record for a mesh, if its CURRENT material is still our clone (slot for slot, for an array) @param {any} mesh */
function liveRecord(mesh) {
	const record = records.get(mesh);
	if (!record || mesh.material !== record.clone) return null;
	if (Array.isArray(record.clone) && record.clone.some((/** @type {any} */ c) => !origins.has(c))) return null; // a slot was replaced in place
	return record;
}

/** @param {any} material */
function cloneOne(material) {
	const clone = material.clone();
	// the SAME uuid: a save taken mid-deform serializes a material identical to the original
	clone.uuid = material.uuid;
	origins.set(clone, material);
	return clone;
}

/** @param {any} original @param {any} clone */
function restoreOne(original, clone) {
	const { onBeforeCompile, customProgramCacheKey, uuid } = original;
	original.copy(clone);
	original.uuid = uuid;
	original.onBeforeCompile = onBeforeCompile;
	original.customProgramCacheKey = customProgramCacheKey;
	original.userData = { ...(clone.userData ?? {}) };
	original.needsUpdate = true;
	origins.delete(clone);
	clone.dispose();
}

/**
 * Add (or replace) deformer `id` on `mesh`. Returns the material now on the mesh (the
 * shared clone), or null for a mesh with no single material.
 * @param {any} mesh @param {string} id @param {DeformSpec} spec @param {{slots?: boolean}} [opts] `slots` = take a
 *   mesh with a material array too (each slot cloned)
 */
export function addDeformer(mesh, id, spec, opts = {}) {
	let record = liveRecord(mesh);
	if (!record) {
		const material = mesh?.material;
		if (!material) return null;
		if (Array.isArray(material) && (!opts.slots || !material.length || material.some((m) => !m))) return null;
		// what is on the mesh may be another mesh's clone (a copy made while deformed): go back to its original
		const base = (/** @type {any} */ m) => origins.get(m) ?? m;
		const original = Array.isArray(material) ? material.map(base) : base(material);
		const clone = Array.isArray(original) ? original.map(cloneOne) : cloneOne(original);
		/** @type {DeformRecord} */
		const fresh = { original, clone, deformers: new Map() };
		// the material was swapped under a record (an Inspector edit): its deformers carry
		// over onto the new one rather than silently dropping off
		const stale = records.get(mesh);
		if (stale) for (const [k, d] of stale.deformers) fresh.deformers.set(k, d);
		record = fresh;
		records.set(mesh, record);
		mesh.material = clone;
	}
	const existing = record.deformers.get(id);
	let slot = existing?.slot ?? 0;
	if (!existing) {
		const used = new Set([...record.deformers.values()].filter((d) => d.kind === spec.kind).map((d) => d.slot));
		while (used.has(slot)) slot++;
	}
	record.deformers.set(id, { ...spec, slot });
	compose(record);
	return record.clone;
}

/**
 * Remove deformer `id` from `mesh`. The last one out puts the original material back,
 * carrying over what was edited on the clone meanwhile (a colour change made while it moved).
 * A mesh whose material was replaced since keeps whatever is on it now.
 * @param {any} mesh @param {string} id
 */
export function removeDeformer(mesh, id) {
	const record = records.get(mesh);
	if (!record || !record.deformers.delete(id)) return;
	if (mesh.material !== record.clone) {
		if (!record.deformers.size) records.delete(mesh);
		return;
	}
	if (record.deformers.size) {
		compose(record);
		return;
	}
	records.delete(mesh);
	const { original, clone } = record;
	if (Array.isArray(clone)) clone.forEach((/** @type {any} */ c, /** @type {number} */ i) => restoreOne(original[i], c));
	else restoreOne(original, clone);
	mesh.material = original;
}

/** Is this material a deformer's clone, one mesh's own? Material sharing must not hand it to another mesh. @param {any} material */
export function isDeformClone(material) {
	return origins.has(material);
}

/** Is `id` deforming `mesh` through its current material? (re-wrap checks, tests) @param {any} mesh @param {string} id */
export function hasDeformer(mesh, id) {
	return !!liveRecord(mesh)?.deformers.has(id);
}

/** The deformer ids on a mesh, in order (tests) @param {any} mesh */
export function deformersOf(mesh) {
	const record = liveRecord(mesh);
	return record ? [...record.deformers.keys()] : [];
}

/**
 * The deformers on a mesh as data, in the order they were added: kind, slot and the uniform holders its runtime writes
 * every frame (the Cinematic view builds the same motion as a TSL position node from these: cinematic/fxCover.js).
 * Empty when the mesh's current material is not the deformer clone.
 * @param {any} mesh @returns {{ id: string, kind: string, slot: number, uniforms: Record<string, any> }[]}
 */
export function deformSpecsOf(mesh) {
	const record = liveRecord(mesh);
	return record ? [...record.deformers].map(([id, d]) => ({ id, kind: d.kind, slot: d.slot, uniforms: d.uniforms })) : [];
}
