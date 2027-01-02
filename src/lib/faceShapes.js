// api.setShapes: an official module writes face shapes (a blink, a snarl) into the model this person has SELECTED. The rules are
// checked when the call comes and again right before the write; the write itself is the swap every in-app rebuild uses
// (modelReplace.installRebuild): one undo step, one replace for the others, who check it as any model file. Loaded with the first call.
import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup } from '../stores/sceneStore';
import { parkAnimatedAtBase } from './flowRuntime';
import { animatedImportKind, animatedImportPayload, animationState, hasAnimatedImport, parseImportBytes } from './animatedImports';
import { carriesOverrides, installRebuild, modelFileClips } from './modelReplace';
import { rebuildLoses } from './moduleWorldItems.js';
import { isGlb } from './download/glbEdit.js';
import { cloneSkinned } from './skeletonShare.js';
import { stampOf } from './rig/bonesCopies.js';
import { addProvenance } from './provenance';
import { APP_VERSION } from './version';
import { faceBlocker } from './faceRules.js';
import { FACE_LIMITS, checkPart, readParts, shapeTableBytes, writeShapes } from './faceShapesCore.js';

/** @param {string} uuid @returns {any} */
const objectOf = (uuid) => /** @type {any} */ (get(objectsGroup))?.getObjectByProperty('uuid', uuid) ?? null;

/** @param {any} root @param {string} moduleId */
function modelBlocker(root, moduleId) {
	if (animatedImportKind(root.uuid) === 'vrm' || root.userData?.vrmLicence) return 'a VRM character keeps its own expressions';
	const owner = root.userData?.moduleModel?.module;
	if (owner && owner !== moduleId) return 'that model belongs to another module';
	let many = false;
	root.traverse((/** @type {any} */ o) => (many ||= !!(o.isInstancedMesh || o.userData?.isScatterProxy || o.userData?.terrainScatter || o.userData?.terrainScatterOf)));
	return many ? 'scattered copies cannot have a face' : '';
}

/** @param {any} root @param {string} name */
function meshNamed(root, name) {
	/** @type {any[]} */
	const found = [];
	root.traverse((/** @type {any} */ o) => o.isMesh && o.name === name && found.push(o));
	const who = '"' + name.slice(0, 40) + '"';
	if (found.length !== 1) throw new Error(found.length ? 'the model has more than one mesh named ' + who : 'the model has no mesh named ' + who);
	if (Array.isArray(found[0].material)) throw new Error(who + ' has several materials on one mesh');
	if (found[0].geometry.type !== 'BufferGeometry' && !root.userData?.faceEdited) throw new Error(who + ' is a basic shape, not a model');
	return found[0];
}

/** the names of a mesh's shapes, in order @param {any} mesh @returns {string[]} */
function namesOf(mesh) {
	/** @type {string[]} */
	const names = (mesh.geometry.morphAttributes?.position ?? []).map((/** @type {any} */ _, /** @type {number} */ i) => String(i));
	for (const [name, i] of Object.entries(mesh.morphTargetDictionary ?? {})) if (names[/** @type {number} */ (i)] !== undefined) names[/** @type {number} */ (i)] = name;
	return names;
}

/** the model as it looks now, as a .glb with its clips @param {any} live @returns {Promise<ArrayBuffer>} */
async function freshFile(live) {
	const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
	const scene = new THREE.Scene();
	const unpark = parkAnimatedAtBase();
	try {
		/** @type {any} */
		const copy = cloneSkinned(live);
		// a face that is held now is a row of the object, not the model's face at rest
		copy.traverse((/** @type {any} */ o) => o.morphTargetInfluences?.fill(0));
		if (copy.isMesh) {
			copy.position.set(0, 0, 0);
			copy.quaternion.identity();
			copy.scale.set(1, 1, 1);
			copy.userData = {};
			scene.add(copy);
		} else for (const child of [...copy.children]) scene.add(child);
	} finally {
		unpark();
	}
	scene.updateMatrixWorld(true);
	return new Promise((resolve, reject) => new GLTFExporter().parse(scene, (/** @type {any} */ b) => resolve(b), reject, { binary: true, animations: modelFileClips(live.uuid) }));
}

/** @param {any[]} meshes @returns {([number, number])[] | null} where the meshes are in the file that was read into `root` */
const placesOf = (meshes) => (meshes.every((m) => Array.isArray(m?.userData?.gltfPrimitive)) ? meshes.map((m) => m.userData.gltfPrimitive) : null);

/** module -> when its last call began; one call at a time, 2 s apart @type {Map<string, number>} */
const last = new Map();
let busy = false;

/**
 * @param {string} moduleId @param {string} uuid @param {any} rawParts @param {{label?: any} | undefined} opts @param {() => boolean} alive the module is still loaded
 * @returns {Promise<{shapes: string[]}>}
 */
export async function setShapes(moduleId, uuid, rawParts, opts, alive) {
	const gate = () => {
		const why = alive() ? faceBlocker(moduleId, uuid) : 'the module was unloaded';
		if (why) throw new Error(why);
	};
	gate();
	const label = opts?.label;
	const parts = readParts(rawParts);
	const root = objectOf(uuid);
	const why = modelBlocker(root, moduleId);
	if (why) throw new Error(why);
	if (busy || performance.now() - (last.get(moduleId) ?? -Infinity) < 2000) throw new Error('one change at a time, two seconds apart');
	busy = true;
	last.set(moduleId, performance.now());
	try {
		const meshes = parts.map((p) => meshNamed(root, p.mesh));
		const unpark = parkAnimatedAtBase();
		let stamp = '';
		try {
			root.updateMatrixWorld(true);
			stamp = stampOf(root);
			const size = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3()).length();
			parts.forEach((part, i) => checkPart(part, meshes[i].geometry.attributes.position.count, size / Math.max(1e-9, meshes[i].matrixWorld.getMaxScaleOnAxis())));
		} finally {
			unpark();
		}
		const names = meshes.map(namesOf);
		// the file as it is, when nobody changed its look since: nothing in it is written again. Else the model as it looks now
		let file = hasAnimatedImport(uuid) && animatedImportKind(uuid) === 'gltf' ? animatedImportPayload(uuid) : null;
		let changed = false;
		root.traverse((/** @type {any} */ o) => (changed ||= !!o.isMesh && carriesOverrides(o.material)));
		let places = file && isGlb(file) && !changed ? placesOf(meshes) : null;
		if (!places) {
			file = await freshFile(root);
			const read = await parseImportBytes(file, 'gltf');
			places = placesOf(parts.map((p) => meshNamed(read.root, p.mesh)));
			if (!places) throw new Error('this model cannot be written as a file');
		}
		const out = writeShapes(/** @type {ArrayBuffer} */ (file), parts.map((part, i) => ({ part, at: /** @type {[number, number][]} */ (places)[i], names: names[i] })));
		if (out.byteLength > FACE_LIMITS.fileBytes) throw new Error('the model would be ' + (out.byteLength / 1048576).toFixed(1) + ' MB, over the 12 MB one model may have');
		const bytes = /** @type {ArrayBuffer} */ (out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength));
		// what the others will read is what is placed
		const parsed = await parseImportBytes(bytes, 'gltf');
		if (shapeTableBytes(parsed.root) > FACE_LIMITS.tableBytes) throw new Error('these shapes are too much for a phone: fewer shapes, or a model with fewer points');
		/** @type {string[]} */
		const shapes = [];
		parts.forEach((part, i) => {
			const mesh = meshNamed(parsed.root, part.mesh);
			const now = namesOf(mesh);
			if (mesh.geometry.attributes.position.count !== meshes[i].geometry.attributes.position.count || part.shapes.some((s) => !now.includes(s.name))) throw new Error('the model did not read back with its shapes. Nothing changed');
			for (const n of now) if (!shapes.includes(n)) shapes.push(n);
		});

		gate();
		if (objectOf(uuid) !== root || modelBlocker(root, moduleId)) throw new Error('that object changed meanwhile. Try again');
		const unpark2 = parkAnimatedAtBase();
		try {
			root.updateMatrixWorld(true);
			if (stampOf(root) !== stamp) throw new Error('that object changed meanwhile. Try again');
			const lost = rebuildLoses(root.isMesh ? { children: [], traverse: (/** @type {any} */ f) => f(root) } : root, parsed.root);
			if (lost) throw new Error(lost);
			// rows and stamps are the live object's, never the file's
			parsed.root.userData = root.userData?.moduleModel ? { moduleModel: root.userData.moduleModel } : {};
			const history = { provenance: root.userData?.provenance };
			addProvenance(history, { tool: 'module ' + moduleId, model: 'face shapes', version: APP_VERSION });
			const entry = installRebuild(uuid, parsed.root, {
				label: typeof label === 'string' && label.trim() ? label.trim().slice(0, 60) : 'Face shapes',
				anim: { bytes, kind: 'gltf', animations: parsed.animations ?? [], state: animationState(uuid) },
				provenance: history.provenance
			});
			if (!entry) throw new Error('that object is not in the scene');
		} finally {
			unpark2();
		}
		return { shapes };
	} finally {
		busy = false;
	}
}
