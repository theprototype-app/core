// What the bones step READS from an object: its meshes, a baked copy of each, and what somebody changed on them while the
// weights worker ran (bonesBuild.js; no scene, no stores, so the unit tests call it).
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { isProxyCarrier } from '../proxyCarrier.js';

/** the meshes a rig is skinned from, in traversal order @param {any} root */
export function sourcesOf(root) {
	/** @type {any[]} */
	const out = [];
	root.traverse((/** @type {any} */ o) => {
		if (o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh && o.visible !== false && o.geometry?.attributes?.position && !o.userData?.helper && !isProxyCarrier(o)) out.push(o);
	});
	return out;
}

/** a mirrored part (negative scale) would come out inside out: turn its triangles back @param {any} geo */
function flipWinding(geo) {
	if (!geo.index) {
		const n = geo.attributes.position.count;
		const index = new (n > 65535 ? Uint32Array : Uint16Array)(n);
		for (let i = 0; i < n; i++) index[i] = i;
		geo.setIndex(new THREE.BufferAttribute(index, 1));
	}
	const a = geo.index.array;
	for (let i = 0; i + 2 < a.length; i += 3) {
		const t = a[i + 1];
		a[i + 1] = a[i + 2];
		a[i + 2] = t;
	}
	geo.index.needsUpdate = true;
}

const SHAPE_DATA = /** @type {const} */ (['position', 'normal']);

/**
 * The shape keys (morph targets) of `src` follow its copy into the rig's space, as differences from the base. A clone's own
 * applyMatrix4 moves the base only: a difference takes the matrix without its translation. Colour targets are left out.
 * @param {any} src the live mesh @param {any} geo its clone, already moved by `m` @param {any} m
 * @returns {{names: Record<string, number>, weights: number[]} | null} null = no shapes
 */
export function carryShapes(src, geo, m) {
	const from = src.geometry;
	geo.morphAttributes = {};
	if (!from.morphAttributes?.position?.length || !src.morphTargetInfluences?.length) return null;
	const linear = new THREE.Matrix3().setFromMatrix4(m);
	const normal = new THREE.Matrix3().getNormalMatrix(m);
	const v = new THREE.Vector3(),
		base = new THREE.Vector3();
	for (const key of SHAPE_DATA) {
		const list = from.morphAttributes[key];
		if (!list?.length || !from.attributes[key]) continue;
		geo.morphAttributes[key] = list.map((/** @type {any} */ a) => {
			const array = new Float32Array(a.count * 3);
			for (let i = 0; i < a.count; i++) {
				v.fromBufferAttribute(a, i);
				if (!from.morphTargetsRelative) v.sub(base.fromBufferAttribute(from.attributes[key], i));
				v.applyMatrix3(key === 'normal' ? normal : linear).toArray(array, i * 3);
			}
			const b = new THREE.BufferAttribute(array, 3);
			b.name = a.name;
			return b;
		});
	}
	geo.morphTargetsRelative = true;
	return { names: { ...(src.morphTargetDictionary ?? Object.fromEntries(from.morphAttributes.position.map((/** @type {any} */ a, /** @type {number} */ i) => [a.name || String(i), i]))) }, weights: [...src.morphTargetInfluences] };
}

/** the shapes as plain point data, so whatever adds or drops points (material slots, the mouth cut) treats them alike @param {any} c a copy */
export function shapesAsPoints(c) {
	if (!c.shapes) return c;
	const geo = c.geo.clone();
	for (const key of SHAPE_DATA) (c.geo.morphAttributes[key] ?? []).forEach((/** @type {any} */ a, /** @type {number} */ i) => geo.setAttribute('shape_' + key + '_' + i, a));
	geo.morphAttributes = {};
	return { ...c, geo };
}

/** the way back @param {any} c a copy whose `geo` holds shape_<what>_<n> attributes */
export function shapesFromPoints(c) {
	if (!c.shapes) return c;
	for (const key of SHAPE_DATA) {
		const list = [];
		for (let i = 0, a; (a = c.geo.attributes['shape_' + key + '_' + i]); i++) {
			list.push(a);
			c.geo.deleteAttribute('shape_' + key + '_' + i);
		}
		if (list.length) c.geo.morphAttributes[key] = list;
	}
	c.geo.morphTargetsRelative = true;
	return c;
}

/** packed numbers (a compressed model keeps its points as small whole numbers) as plain ones: a moved point does not fit
 * back into the packed range and would land anywhere. @param {any} geo @param {string} key */
function widen(geo, key) {
	const a = geo.attributes[key];
	if (!a || (a.array instanceof Float32Array && !a.isInterleavedBufferAttribute)) return;
	const out = new Float32Array(a.count * a.itemSize);
	for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = a.getComponent(i, k);
	geo.setAttribute(key, new THREE.BufferAttribute(out, a.itemSize));
}

/** a baked copy of every source, in root-local space (pure: the scene keeps its own) @param {any} root */
export function copiesOf(root) {
	root.updateMatrixWorld(true);
	const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
	const m = new THREE.Matrix4();
	return sourcesOf(root).map((src) => {
		const geo = src.geometry.clone();
		m.multiplyMatrices(inv, src.matrixWorld);
		for (const key of ['position', 'normal', 'tangent']) widen(geo, key);
		geo.applyMatrix4(m);
		if (m.determinant() < 0) flipWinding(geo);
		for (const key of ['skinIndex', 'skinWeight']) if (geo.attributes[key]) geo.deleteAttribute(key);
		const shapes = carryShapes(src, geo, m);
		const material = Array.isArray(src.material) ? src.material.map((/** @type {any} */ mat) => mat.clone()) : src.material.clone();
		return { src, from: String(src.name || ''), geo, material, castShadow: src.castShadow, receiveShadow: src.receiveShadow, ...(shapes ? { shapes } : {}) };
	});
}

/**
 * The copies with the look their meshes have NOW: a colour somebody set while the worker ran is kept. (Not a reason to
 * refuse: an effect may change a colour every frame.)
 * @param {any[]} copies
 */
export function withLookNow(copies) {
	return copies.map((c) => {
		const now = c.slot === undefined ? c.src?.material : c.src?.material?.[c.slot];
		if (!now) return c;
		return { ...c, material: Array.isArray(now) ? now.map((/** @type {any} */ m) => m.clone()) : now.clone() };
	});
}

/** the SHAPE a rig is made from, as one string: another one after a wait = the object was edited meanwhile @param {any} root */
export function stampOf(root) {
	const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(),
		m = new THREE.Matrix4();
	return sourcesOf(root)
		.map((o) => {
			const g = o.geometry;
			const points = Object.entries(g.attributes).map(([k, a]) => k + ':' + /** @type {any} */ (a).count + ':' + (/** @type {any} */ (a).version ?? /** @type {any} */ (a).data?.version));
			return [o.uuid, o.name, g.uuid, ...points, g.index?.count, g.index?.version, JSON.stringify(g.groups), [o.material].flat().length, ...m.multiplyMatrices(inv, o.matrixWorld).elements.map((/** @type {number} */ v) => v.toFixed(5))].join();
		})
		.join('|');
}
