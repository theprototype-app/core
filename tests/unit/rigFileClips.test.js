// The file of a rigged model: a download holds every clip that was ticked, as it plays; a packed file is not bent by an edit.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { objectsGroup } from '../../src/stores/sceneStore.js';
import { addClipAction, parseImportBytes, registerAnimatedImport, setRuntimeClips } from '../../src/lib/animatedImports.js';
import { writeGlb, readGlb, animationNames, appendAccessor } from '../../src/lib/download/glbEdit.js';
import { glbWithClips } from '../../src/lib/download/clipFiles.js';
import { modelFile, downloadPlan } from '../../src/lib/download/characterDownload.js';
import { moveBoneRest, addBone, deleteBone } from '../../src/lib/rig/rigOps.js';
/** @type {any} */ (globalThis).self = globalThis;

const HASH = 'a'.repeat(64);
const clip = (/** @type {string} */ name, len = 1) => new THREE.AnimationClip(name, len, [new THREE.VectorKeyframeTrack('Hips.position', [0, len], [0, 0, 0, len, 0, 0])]);
async function fox() {
	const base = writeGlb({ json: { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'Hips' }] }, bin: new Uint8Array(0) });
	const bytes = /** @type {ArrayBuffer} */ (glbWithClips(base, [clip('Walk'), clip('Idle')], []).bytes.buffer.slice(0));
	const { root, animations } = await parseImportBytes(bytes, 'gltf');
	/** @type {any} */ (objectsGroup).set(new THREE.Group().add(root));
	registerAnimatedImport(root, animations, bytes, 'gltf');
	return root;
}

describe('download as one GLB', () => {
	it('own clips, a retargeted one and a clip file are all in it', async () => {
		const root = await fox();
		setRuntimeClips(root.uuid, [clip('Applied')]);
		addClipAction(root.uuid, clip('Run'), HASH);
		const plan = await downloadPlan(root.uuid);
		expect(plan.clips.filter((c) => c.applied).map((c) => c.name)).toEqual(['Applied', 'Run']);
		const file = await modelFile(root.uuid, plan.clips.map((c) => c.name));
		expect(animationNames(readGlb(file.bytes).json).sort()).toEqual(['Applied', 'Idle', 'Run', 'Walk']);
		expect(file.notes).toEqual([]);
	});
	it('a trimmed clip file named as an own clip takes its place', async () => {
		const root = await fox();
		addClipAction(root.uuid, clip('Walk', 0.5), HASH);
		const { json } = readGlb((await modelFile(root.uuid, ['Walk'])).bytes);
		expect(animationNames(json)).toEqual(['Walk']);
		expect(json.accessors[json.animations[0].samplers[0].input].max[0]).toBeCloseTo(0.5, 4);
	});
	it('a clip that is not there is said', async () => {
		const root = await fox();
		expect((await modelFile(root.uuid, ['Walk', 'Gone'])).notes).toEqual(['1 clip(s) could not be read and were left out.']);
	});
});

describe('bones of a packed file', () => {
	/** two joints and their bind matrices @param {string} [packed] */
	const rig = (packed) => {
		/** @type {any} */
		const doc = { json: { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'Hips', children: [1] }, { name: 'Hand', translation: [1, 0, 0] }], skins: [{ joints: [0, 1] }] }, bin: new Uint8Array(0) };
		const binds = [new THREE.Matrix4(), new THREE.Matrix4().makeTranslation(-1, 0, 0)].flatMap((m) => m.toArray());
		doc.json.skins[0].inverseBindMatrices = appendAccessor(doc, new Float32Array(binds), 'MAT4');
		if (packed) doc.json.bufferViews[0].extensions = { [packed]: { buffer: 0, byteOffset: 0, byteLength: 8, byteStride: 64, count: 2, mode: 'ATTRIBUTES' } };
		return writeGlb(doc);
	};
	it.each(['EXT_meshopt_compression', 'KHR_meshopt_compression'])('%s: an edit is refused with the reason', (packed) => {
		for (const op of [() => moveBoneRest(rig(packed), 'Hand', [2, 0, 0]), () => addBone(rig(packed), 'Hand', 'Tip'), () => deleteBone(rig(packed), 'Hand')]) expect(op).toThrow(/packed/);
	});
	it('one that is not packed is edited as before', () => {
		expect(readGlb(moveBoneRest(rig(), 'Hand', [2, 0, 0])).json.nodes[1].translation).toEqual([2, 0, 0]);
	});
});
