// 96 B1 (PROTOTYPE) — `create_bones`: put a skeleton into an object an agent built (one mesh, or a
// group of part meshes such as body / head / legs / tail) and skin it with automatic weights.
//
// THE ROUTE: the rigged result is written as a GLB (SkinnedMesh parts + bones + a 1-frame "Bind
// pose" clip) and swapped in with 59 T1's replaceModelFromFile — the object keeps its uuid, name,
// pose and userData rows, the swap is ONE undo entry, and it replicates / saves / late-joins /
// exports as an animated import (the objectfile raw-bytes path), because the bytes ARE the model.
// The clip is only there so the import takes that path (a model with no clip goes through the plain
// object sync, which has never carried a skeleton). Nothing new on the wire.
//
// After it: bones are NAMED NODES of the model, so 57 M12 animate_parts keys them as parts (B3) and a
// Script node reaches them with api.bone(name) (P1).

import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup } from '../../stores/sceneStore';
import { chainBones, normalizeBones, autoWeights, bonesInBox, restLocals } from './rigCore.js';

/** @param {string} uuid */
function objectOf(uuid) {
	/** @type {any} */
	const group = get(objectsGroup);
	return group?.getObjectByProperty('uuid', uuid) ?? group?.children.find((/** @type {any} */ c) => c.name === uuid) ?? null;
}

/**
 * The bone list from the call: `bones` plus every `chains` entry expanded.
 * @param {any} args @returns {{bones: any[]} | {error: string}}
 */
export function boneListOf(args) {
	const list = Array.isArray(args?.bones) ? [...args.bones] : [];
	for (const c of Array.isArray(args?.chains) ? args.chains : []) {
		const r = chainBones(c);
		if ('error' in r) return r;
		list.push(...r.bones);
	}
	return { bones: list };
}

/**
 * Build the rigged copy (pure three: nothing in the scene changes). Exported for the probe.
 * @param {any} root the live object (a Mesh or a Group of meshes)
 * @param {any[]} boneList BoneIn[] in root-local space
 * @param {{blend?: number, parts?: Record<string, string[]>}} [opts] parts = mesh name -> the bones it may follow
 */
export function buildRig(root, boneList, opts = {}) {
	const norm = normalizeBones(boneList);
	if ('error' in norm) return norm;
	const { bones } = norm;
	root.updateMatrixWorld(true);
	const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
	/** @type {any[]} */
	const sources = [];
	root.traverse((/** @type {any} */ o) => {
		if (o.isMesh && !o.isSkinnedMesh && o.visible !== false && o.geometry?.attributes?.position && !o.userData?.helper) sources.push(o);
	});
	if (!sources.length) return { error: '"' + (root.name || 'object') + '" has no mesh to skin' };
	if (root.isSkinnedMesh || sources.some((s) => s.parent?.isBone)) return { error: 'already has bones' };
	const index = new Map(bones.map((b, i) => [b.name, i]));
	// bones
	const locals = restLocals(bones);
	const nodes = bones.map((b, i) => {
		const bone = new THREE.Bone();
		bone.name = b.name;
		bone.position.fromArray(locals[i]);
		return bone;
	});
	/** @type {any[]} */
	const tops = [];
	bones.forEach((b, i) => (b.parent >= 0 ? nodes[b.parent].add(nodes[i]) : tops.push(nodes[i])));
	const holder = new THREE.Group();
	tops.forEach((t) => holder.add(t));
	holder.updateMatrixWorld(true);
	const skeleton = new THREE.Skeleton(nodes);
	/** @type {any[]} */
	const parts = [];
	/** @type {any[]} */
	const report = [];
	const lead = bones.map(() => 0);
	const usedNames = new Set();
	for (const src of sources) {
		const geo = src.geometry.clone();
		geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, src.matrixWorld));
		for (const key of Object.keys(geo.attributes)) if (key === 'skinIndex' || key === 'skinWeight') geo.deleteAttribute(key);
		const pos = geo.attributes.position.array;
		geo.computeBoundingBox();
		const box = { min: geo.boundingBox.min.toArray(), max: geo.boundingBox.max.toArray() };
		// a part may not share a bone's name ("head" the mesh vs "head" the bone): glTF would rename one
		// of them on load and a track or api.bone('head') could land on the mesh
		let name = String(src.name || 'part');
		if (index.has(name)) name += 'Mesh';
		while (usedNames.has(name) || index.has(name)) name += '_';
		usedNames.add(name);
		const pinned = opts.parts?.[src.name];
		/** @type {number[] | null} */
		let allowed = null;
		if (Array.isArray(pinned)) allowed = pinned.map((n) => index.get(n)).filter((i) => i !== undefined);
		else if (sources.length > 1) allowed = bonesInBox(box, bones);
		const w = autoWeights(pos, bones, { blend: opts.blend, allowed: allowed && allowed.length ? () => allowed : undefined });
		w.perBone.forEach((n, i) => (lead[i] += n));
		geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(w.skinIndex, 4));
		geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(w.skinWeight, 4));
		const material = Array.isArray(src.material) ? src.material.map((/** @type {any} */ m) => m.clone()) : src.material.clone();
		const mesh = new THREE.SkinnedMesh(geo, material);
		mesh.name = name;
		mesh.castShadow = src.castShadow;
		mesh.receiveShadow = src.receiveShadow;
		mesh.bind(skeleton, new THREE.Matrix4());
		parts.push(mesh);
		report.push({ part: name, vertices: pos.length / 3, bones: (allowed ?? bones.map((_, i) => i)).map((i) => bones[i].name) });
	}
	// a 1-frame clip: what makes the import an ANIMATED one (see the header)
	const clip = new THREE.AnimationClip('Bind pose', 1 / 30, [
		new THREE.QuaternionKeyframeTrack(nodes[bones.findIndex((b) => b.parent < 0)].name + '.quaternion', [0, 1 / 30], [0, 0, 0, 1, 0, 0, 0, 1])
	]);
	parts[0].userData.rig = { format: 1, bones: bones.map((b) => ({ name: b.name, parent: b.parent >= 0 ? bones[b.parent].name : null, head: b.head, tail: b.tail })), blend: opts.blend ?? 0.2 };
	return { tops, parts, skeleton, clip, bones, report, lead: Object.fromEntries(bones.map((b, i) => [b.name, lead[i]])) };
}

/** the rig as GLB bytes @param {any} rig @returns {Promise<ArrayBuffer>} */
export async function rigToGlb(rig) {
	const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
	const exporter = new GLTFExporter();
	const scene = new THREE.Scene();
	for (const t of rig.tops) scene.add(t);
	for (const p of rig.parts) scene.add(p);
	scene.updateMatrixWorld(true);
	const out = await exporter.parseAsync(scene, { binary: true, animations: [rig.clip], onlyVisible: false });
	return /** @type {ArrayBuffer} */ (out);
}

/**
 * The tool. `object` = uuid or exact name; `bones` and/or `chains`; `blend` (0.02-2, default 0.2 of
 * the nearest bone's length); `parts` {meshName: [bone names]} pins a part to some bones.
 * @param {any} args
 */
export async function createBonesTool(args) {
	const root = objectOf(String(args?.object ?? args?.uuid ?? ''));
	if (!root) return { error: 'no object "' + String(args?.object ?? '') + '" — pass its uuid (list_scene) or exact name' };
	const list = boneListOf(args);
	if ('error' in list) return list;
	if (args.space === 'world') {
		// heads / tails given in the SCENE's space (where an agent built the parts): into the object's own
		root.updateMatrixWorld(true);
		const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
		const local = (/** @type {any} */ v) => (Array.isArray(v) && v.length === 3 ? new THREE.Vector3().fromArray(v).applyMatrix4(inv).toArray() : v);
		list.bones = list.bones.map((b) => ({ ...b, head: local(b.head), ...(b.tail ? { tail: local(b.tail) } : {}) }));
	}
	const t0 = performance.now();
	const rig = buildRig(root, list.bones, { blend: args.blend, parts: args.parts });
	if ('error' in rig) return rig;
	const bytes = await rigToGlb(rig);
	const t1 = performance.now();
	const { replaceModelFromFile } = await import('../modelReplace.js');
	const file = new File([bytes], (root.name || 'model') + '-rigged.glb', { type: 'model/gltf-binary' });
	const done = await replaceModelFromFile(root.uuid, file, { fixes: 'skip', source: 'update' });
	if (!done) return { error: 'the rigged model could not be swapped in (locked by someone else, or the simulation is running)' };
	return {
		ok: true,
		uuid: root.uuid,
		bones: rig.bones.map((b) => b.name),
		parts: rig.report,
		verticesPerBone: rig.lead,
		bytes: bytes.byteLength,
		ms: Math.round(t1 - t0)
	};
}
