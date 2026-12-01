// 96 R1 — BONES FOR A MESH YOU BUILT, the scene half (LAZY: loads on the first call, never on a
// player's boot graph). `createBones` puts a skeleton into an object made in the app (one mesh, or a
// group of part meshes such as body / head / legs / tail) and skins it with the shipped automatic
// weights (bonesCore.partWeights -> weightsCore.heatWeights).
//
// THE ROUTE: the rigged result is written as a .glb (SkinnedMesh parts + bones), parsed back (what
// peers will parse IS what we place) and swapped in with modelReplace.installRebuild, the swap
// Simplify uses: the object keeps its uuid, name, pose and its own userData rows, the swap is ONE
// `modelreplace` undo entry, and from then on the object IS a rigged import: it replicates as its
// file (`objectfile`), saves, late-joins and exports like any other, the Skeleton window edits it,
// `rig {set}` constrains its bones and a Script node reaches them with api.bone(name). No new
// message, no new history kind. A skinned model needs no clip to travel as a file (fileHandler's
// `hasSkin` rule), so none is written.

// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup } from '../../stores/sceneStore';
import { simulating } from '../physics';
import { editingObject } from '../meshEdit';
import { faceEditObject } from '../faceEditState';
import { installRebuild, modelLockedByOther } from '../modelReplace';
import { hasAnimatedImport, parseImportBytes } from '../animatedImports';
import { parkAnimatedAtBase } from '../flowRuntime';
import { isProxyCarrier } from '../proxyCarrier.js';
import { addProvenance } from '../provenance';
import { APP_VERSION } from '../version';
import { boneListOf, normalizeBones, restLocals, bonesInBox, partWeights, builtBonesRow, clampBlend } from './bonesCore.js';

/** @typedef {import('./bonesCore.js').Bone} Bone */

/** @param {string} ref uuid, or the exact name of an object */
function objectOf(ref) {
	/** @type {any} */
	const group = get(objectsGroup);
	if (!group || !ref) return null;
	return group.getObjectByProperty('uuid', ref) ?? group.children.find((/** @type {any} */ c) => c.name === ref) ?? group.getObjectByName(ref) ?? null;
}

/** the meshes a rig is skinned from, in traversal order @param {any} root */
function sourcesOf(root) {
	/** @type {any[]} */
	const out = [];
	root.traverse((/** @type {any} */ o) => {
		if (o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh && o.visible !== false && o.geometry?.attributes?.position && !o.userData?.helper && !isProxyCarrier(o)) out.push(o);
	});
	return out;
}

/**
 * Why `root` cannot be given bones right now ('' = it can).
 * @param {any} root
 */
export function bonesBlocker(root) {
	if (!root) return 'That object is no longer in the scene.';
	const name = '"' + (root.name || 'This object') + '"';
	let bones = false,
		instanced = false,
		scatter = false;
	root.traverse((/** @type {any} */ o) => {
		if (o.isBone || o.isSkinnedMesh) bones = true;
		if (o.isInstancedMesh) instanced = true;
		if (o.userData?.isScatterProxy || o.userData?.terrainScatter || o.userData?.terrainScatterOf) scatter = true;
	});
	if (bones) return name + ' already has a skeleton. Change it in the Skeleton window, or undo and call again with the new bones.';
	if (hasAnimatedImport(root.uuid)) return name + ' is an animated model: its clips move its parts by name. Bones are for objects built in the app.';
	if (scatter || instanced) return name + ' is scattered copies, which cannot be skinned. Give bones to the object they copy.';
	if (!sourcesOf(root).length) return name + ' has no mesh to skin.';
	if (modelLockedByOther(root.uuid)) return name + ' is being edited by someone else. Ask for control first.';
	if (get(simulating)) return 'Stop the simulation to add bones.';
	/** @type {any} */
	const editing = get(editingObject) ?? get(faceEditObject);
	if (editing && (editing.uuid === root.uuid || root.getObjectByProperty('uuid', editing.uuid))) return 'Finish the mesh edit first (Done or Esc), then add bones.';
	return '';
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

/**
 * Build the rigged copy (pure three: nothing in the scene changes).
 * @param {any} root the live object (a Mesh or a Group of meshes)
 * @param {Bone[]} bones normalized, in root-local space
 * @param {{blend?: number, parts?: Record<string, string[]>}} [opts] parts = mesh name -> the bones it may follow
 */
export function buildRig(root, bones, opts = {}) {
	root.updateMatrixWorld(true);
	const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
	const sources = sourcesOf(root);
	const index = new Map(bones.map((b, i) => [b.name, i]));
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
	/** @type {{part: string, vertices: number, bones: string[]}[]} */
	const report = [];
	const lead = bones.map(() => 0);
	const usedNames = new Set();
	const m = new THREE.Matrix4();
	for (const src of sources) {
		const geo = src.geometry.clone();
		m.multiplyMatrices(inv, src.matrixWorld);
		geo.applyMatrix4(m);
		if (m.determinant() < 0) flipWinding(geo);
		for (const key of ['skinIndex', 'skinWeight']) if (geo.attributes[key]) geo.deleteAttribute(key);
		geo.morphAttributes = {};
		const pos = geo.attributes.position;
		const positions = pos.isInterleavedBufferAttribute || !(pos.array instanceof Float32Array) || pos.array.length !== pos.count * 3 ? Float32Array.from({ length: pos.count * 3 }, (_, i) => pos.getComponent(Math.floor(i / 3), i % 3)) : pos.array;
		geo.computeBoundingBox();
		const box = { min: geo.boundingBox.min.toArray(), max: geo.boundingBox.max.toArray() };
		// a part may not share a bone's name ("head" the mesh and "head" the bone): the loader would
		// rename one of them and a track, a constraint or api.bone('head') could land on the mesh
		let name = String(src.name || 'part');
		if (index.has(name)) name += 'Mesh';
		while (usedNames.has(name) || index.has(name)) name += '_';
		usedNames.add(name);
		const pinned = opts.parts?.[src.name];
		/** @type {number[] | null} */
		let allowed = null;
		if (Array.isArray(pinned)) allowed = /** @type {number[]} */ (pinned.map((n) => index.get(String(n))).filter((i) => i !== undefined));
		else if (sources.length > 1) allowed = bonesInBox(box, bones);
		if (allowed && !allowed.length) allowed = null;
		const w = partWeights({ positions, index: geo.index ? geo.index.array : null }, bones, { blend: opts.blend, allowed });
		w.perBone.forEach((n, i) => (lead[i] += n));
		geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(w.skinIndex, 4));
		geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(w.skinWeight, 4));
		const material = Array.isArray(src.material) ? src.material.map((/** @type {any} */ mat) => mat.clone()) : src.material.clone();
		const mesh = new THREE.SkinnedMesh(geo, material);
		mesh.name = name;
		mesh.castShadow = src.castShadow;
		mesh.receiveShadow = src.receiveShadow;
		mesh.bind(skeleton, new THREE.Matrix4());
		parts.push(mesh);
		report.push({ part: name, vertices: pos.count, bones: (allowed ?? bones.map((_, i) => i)).map((i) => bones[i].name) });
	}
	return { tops, parts, skeleton, report, lead: Object.fromEntries(bones.map((b, i) => [b.name, lead[i]])) };
}

/** the rig as .glb bytes @param {{tops: any[], parts: any[]}} rig @returns {Promise<ArrayBuffer>} */
export async function rigToGlb(rig) {
	const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
	const scene = new THREE.Scene();
	for (const t of rig.tops) scene.add(t);
	for (const p of rig.parts) scene.add(p);
	scene.updateMatrixWorld(true);
	return /** @type {ArrayBuffer} */ (await new Promise((resolve, reject) => new GLTFExporter().parse(scene, (/** @type {any} */ b) => resolve(b), reject, { binary: true, onlyVisible: false })));
}

/**
 * Give the object at `args.object` (uuid or exact name) bones: `bones` and / or `chains`, `space`
 * ('local' default | 'world'), `blend` (joint softness, 0-2 x the bone length, default 0.2), `parts`
 * {meshName: [bone names]} pins a part to some bones. One undo step, replicated as one replace.
 * `opts` = the call's own identity (tools.js ToolOpts: by / owner / person); nothing here asks the
 * person a question, so it is carried for the callers that do.
 * @param {any} args @param {{by?: string, owner?: string, person?: boolean}} [opts]
 */
export async function createBones(args, opts = {}) {
	void opts;
	const ref = String(args?.object ?? args?.uuid ?? '');
	const root = objectOf(ref);
	if (!root) return { error: 'no object "' + ref.slice(0, 80) + '": pass its uuid (list_scene) or exact name' };
	const uuid = root.uuid;
	const why = bonesBlocker(root);
	if (why) return { error: why };
	const list = boneListOf(args);
	if ('error' in list) return list;
	if (args.space === 'world') {
		// heads / tails given in the SCENE's space (where the parts were built): into the object's own
		const unpark = parkAnimatedAtBase();
		try {
			root.updateMatrixWorld(true);
			const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
			const local = (/** @type {any} */ v) => (Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) ? new THREE.Vector3().fromArray(v).applyMatrix4(inv).toArray() : v);
			list.bones = list.bones.map((b) => ({ ...b, head: local(b?.head), ...(b?.tail ? { tail: local(b.tail) } : {}) }));
		} finally {
			unpark();
		}
	} else if (args.space !== undefined && args.space !== 'local') return { error: 'space: "local" (the object\'s own, default) or "world"' };
	const norm = normalizeBones(list.bones);
	if ('error' in norm) return norm;
	const { bones } = norm;
	const blend = clampBlend(args.blend);
	const parts = args.parts && typeof args.parts === 'object' && !Array.isArray(args.parts) ? args.parts : undefined;
	for (const [part, names] of Object.entries(parts ?? {})) {
		const missing = Array.isArray(names) ? names.filter((n) => !bones.some((b) => b.name === n)) : null;
		if (!missing) return { error: 'parts.' + part + ': a list of bone names' };
		if (missing.length) return { error: 'parts.' + part + ': no bone ' + missing.map((n) => '"' + String(n).slice(0, 40) + '"').join(', ') };
	}
	const started = performance.now();
	// the parts are read where they were AUTHORED, never where an effect holds them this frame
	const unpark = parkAnimatedAtBase();
	/** @type {ReturnType<typeof buildRig>} */
	let rig;
	try {
		rig = buildRig(root, bones, { blend, parts });
	} finally {
		unpark();
	}
	/** @type {ArrayBuffer} */
	let bytes;
	/** @type {any} */
	let parsed;
	try {
		bytes = await rigToGlb(rig);
		parsed = await parseImportBytes(bytes, 'gltf');
	} catch (error) {
		console.error('create_bones: could not write the rigged model', error);
		return { error: 'Could not build the rigged model: ' + String(/** @type {any} */ (error)?.message ?? error) };
	}
	/** @type {string[]} */
	const found = [];
	parsed.root.traverse((/** @type {any} */ o) => o.isBone && found.push(o.name));
	if (found.length !== bones.length || bones.some((b) => !found.includes(b.name))) return { error: 'The rigged model did not read back with its ' + bones.length + ' bones (' + found.length + ' found). Nothing changed.' };
	if (objectOf(uuid) !== root) return { error: 'That object changed while its bones were being built. Try again.' };
	const again = bonesBlocker(root);
	if (again) return { error: again };
	parsed.root.userData = { ...(parsed.root.userData ?? {}), builtBones: builtBonesRow(bones, blend) };
	const history = { provenance: root.userData?.provenance };
	addProvenance(history, { tool: 'bones', model: 'automatic weights', version: APP_VERSION });
	const unpark2 = parkAnimatedAtBase();
	/** @type {any} */
	let entry;
	try {
		entry = installRebuild(uuid, parsed.root, { label: 'Add bones', anim: { bytes, kind: 'gltf', animations: parsed.animations ?? [], state: null }, provenance: history.provenance });
	} finally {
		unpark2();
	}
	if (!entry) return { error: 'That object is no longer in the scene.' };
	return {
		ok: true,
		uuid,
		bones: bones.map((b) => b.name),
		parts: rig.report,
		verticesPerBone: rig.lead,
		bytes: bytes.byteLength,
		ms: Math.round(performance.now() - started),
		undo: 'one step'
	};
}
