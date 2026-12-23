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

/** a baked copy of every source, in root-local space (pure: the scene keeps its own) @param {any} root */
export function copiesOf(root) {
	root.updateMatrixWorld(true);
	const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
	const m = new THREE.Matrix4();
	return sourcesOf(root).map((src) => {
		const geo = src.geometry.clone();
		m.multiplyMatrices(inv, src.matrixWorld);
		geo.applyMatrix4(m);
		if (m.determinant() < 0) flipWinding(geo);
		for (const key of ['skinIndex', 'skinWeight']) if (geo.attributes[key]) geo.deleteAttribute(key);
		geo.morphAttributes = {};
		const material = Array.isArray(src.material) ? src.material.map((/** @type {any} */ mat) => mat.clone()) : src.material.clone();
		return { src, from: String(src.name || ''), geo, material, castShadow: src.castShadow, receiveShadow: src.receiveShadow };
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
