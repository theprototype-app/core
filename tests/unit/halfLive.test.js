// @ts-nocheck
// Helper bones in the app: they turn half as far as the bone beside them wherever the model goes, and no list of bones shows them.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import '../../src/lib/threeFixes.js';
import { buildRig, rigToGlb } from '../../src/lib/rig/bonesRig.js';
import { deleteBone, mirrorBones, moveBoneRest, renameBone } from '../../src/lib/rig/rigOps.js';
import { glbWithClips } from '../../src/lib/download/clipFiles.js';
import { withHalfTracks } from '../../src/lib/rig/halfTracks.js';
import { modelSignature } from '../../src/lib/tpanim/format.js';
import { exportView, freezeHeld } from '../../src/lib/exportView.js';
import { coatByRule } from '../../src/lib/fur/coatRule.js';

globalThis.FileReader ??= class { readAsArrayBuffer(b) { b.arrayBuffer().then((r) => { this.result = r; this.onloadend?.(); }); } };

const bones = [{ name: 'FUpperL', parent: -1, head: [-1, 0, 0], tail: [0, 0, 0] }, { name: 'FLowerL', parent: 0, head: [0, 0, 0], tail: [1, 0, 0] }, { name: 'FFootL', parent: 1, head: [1, 0, 0], tail: [1.4, 0, 0] }];
/** a strip along x: a quarter of the points on each bone and one on the elbow's helper (bone 3) */
const file = (halves = [1], plump = []) => {
	const geo = new THREE.BufferGeometry(), n = 4;
	geo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 1.2, 0, 0, 0, 0.3, 0], 3));
	geo.setIndex([0, 1, 3, 1, 2, 3]);
	const skin = { skinIndex: new Uint16Array(n * 4), skinWeight: new Float32Array(n * 4) };
	[0, 1, 2, halves.length ? 3 : 1].forEach((b, v) => { skin.skinIndex[v * 4] = b; skin.skinWeight[v * 4] = 1; });
	const rig = buildRig([{ from: 'Skin', geo, skin, material: new THREE.MeshStandardMaterial(), castShadow: true, receiveShadow: true }], bones, { halves, plump });
	return { rig, bytes: () => rigToGlb(rig) };
};
const load = async (bytes) => { const b = bytes instanceof ArrayBuffer ? bytes : bytes.slice().buffer; const g = await new GLTFLoader().parseAsync(b, ''); g.scene.updateMatrixWorld(true); g.scene.animations = g.animations; return g.scene; };
const boneNames = (root) => { const out = []; root.traverse((o) => o.isBone && out.push(o.name)); return out; };
const turn = (deg) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), (deg * Math.PI) / 180);
/** where the skin draws point v */
const at = (root, v) => { root.updateMatrixWorld(true); let m; root.traverse((o) => (m = o.isSkinnedMesh ? o : m)); m.skeleton.update(); return m.applyBoneTransform(v, new THREE.Vector3().fromBufferAttribute(m.geometry.attributes.position, v)).applyMatrix4(m.matrixWorld).toArray(); };
const near = (a, b) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 4));
const half45 = [-0.3 * Math.SQRT1_2, 0.3 * Math.SQRT1_2, 0];

describe('helper bones in the app', () => {
	it('a file read back turns its helper half as far, and a copy of the model does too', async () => {
		const root = await load(await file().bytes());
		near(at(root, 3), [0, 0.3, 0]);
		for (const model of [root, clone(root)]) {
			model.getObjectByName('FLowerL').quaternion.copy(turn(90));
			near(at(model, 3), half45);
			near(at(model, 1), [0, 0.5, 0]);
		}
	});
	it('a helper swells as its bone bends, live and in the keys of a model that leaves', async () => {
		const bytes = await file([1], [0.2]).bytes(), root = await load(bytes);
		near(at(root, 3), [0, 0.3, 0]);
		root.getObjectByName('FLowerL').quaternion.copy(turn(90));
		near(at(root, 3), half45.map((x) => x * 1.2));
		root.getObjectByName('FLowerL').quaternion.copy(turn(0));
		near(at(root, 3), [0, 0.3, 0]);
		const clip = new THREE.AnimationClip('Bend', 1, [new THREE.QuaternionKeyframeTrack('FLowerL.quaternion', [0, 1], [0, 0, 0, 1, ...turn(90).toArray()])]);
		const out = await load(glbWithClips(bytes, [clip], []).bytes), t = out.animations[0].tracks.find((x) => x.name === 'FLowerL_half.scale');
		near([...t.values], [1, 1, 1, 1.2, 1.2, 1.2]);
	});
	it('no list of bones shows a helper; the skeleton keeps it', async () => {
		const root = await load(await file().bytes());
		expect(boneNames(root)).toEqual(['FUpperL', 'FLowerL', 'FFootL']);
		let m; root.traverse((o) => (m = o.isSkinnedMesh ? o : m));
		expect(m.skeleton.bones.map((b) => b.name)).toEqual(['FUpperL', 'FLowerL', 'FFootL', 'FLowerL_half']);
		expect(modelSignature(root)).toBe(modelSignature(await load(await file([]).bytes())));
	});
	it('the answer counts a helper\'s points with the bone it follows', () => {
		const { rig } = file();
		expect(rig.lead).toEqual({ FUpperL: 1, FLowerL: 2, FFootL: 1 });
		expect(rig.report[0].bones).toEqual(['FUpperL', 'FLowerL', 'FFootL']);
	});
	it('a clip that knows nothing of helpers moves them; keys for them do no harm', async () => {
		const root = await load(await file().bytes()), track = new THREE.QuaternionKeyframeTrack('FLowerL.quaternion', [0, 1], [0, 0, 0, 1, ...turn(90).toArray()]);
		const plain = new THREE.AnimationClip('Bend', 1, [track]);
		for (const clip of [plain, withHalfTracks(plain, [{ name: 'FLowerL_half', of: 'FLowerL' }])]) {
			const mixer = new THREE.AnimationMixer(root), action = mixer.clipAction(clip); action.setLoop(THREE.LoopOnce); action.clampWhenFinished = true; action.play(); mixer.update(1);
			near(at(root, 3), half45);
			mixer.stopAllAction();
		}
	});
	it('a model that leaves with a clip has keys for its helpers', async () => {
		const clip = new THREE.AnimationClip('Bend', 1, [new THREE.QuaternionKeyframeTrack('FLowerL.quaternion', [0, 1], [0, 0, 0, 1, ...turn(90).toArray()])]);
		const out = await load(glbWithClips(await file().bytes(), [clip], []).bytes), t = out.animations[0].tracks.find((x) => x.name === 'FLowerL_half.quaternion');
		near([...t.values.slice(4)], turn(45).toArray());
		const none = await load(glbWithClips(await file([]).bytes(), [clip], []).bytes);
		expect(none.animations[0].tracks).toHaveLength(1);
	});
	it('smooth keys (in, value, out) give the middle one', () => {
		const t = new THREE.QuaternionKeyframeTrack('A.quaternion', [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]); t.values = new Float32Array([...new Array(4).fill(9), 0, 0, 0, 1, ...new Array(8).fill(9), ...turn(90).toArray(), ...new Array(4).fill(9)]);
		near([...withHalfTracks(new THREE.AnimationClip('c', 1, [t]), [{ name: 'A_half', of: 'A' }]).tracks[1].values], [0, 0, 0, 1, ...turn(45).toArray()]);
	});
	it('a renamed, moved or mirrored bone takes its helper along, and the skin stays where it was', async () => {
		const bytes = await file().bytes();
		const renamed = await load(renameBone(bytes, 'FLowerL', 'Elbow.L'));
		renamed.getObjectByName('ElbowL').quaternion.copy(turn(90));
		near(at(renamed, 3), half45);
		const moved = await load(moveBoneRest(bytes, 'FLowerL', [0.8, 0, 0]));
		for (let v = 0; v < 4; v++) near(at(moved, v), at(await load(bytes), v));
		moved.getObjectByName('FLowerL').quaternion.copy(turn(90)); // now about x = -0.2
		near(at(moved, 3), [-0.2 + (0.2 - 0.3) * Math.SQRT1_2, (0.2 + 0.3) * Math.SQRT1_2, 0]);
		expect(() => mirrorBones(bytes)).not.toThrow();
	});
	it('a deleted bone takes its helper with it and the weights go up', async () => {
		const root = await load(deleteBone(await file().bytes(), 'FLowerL'));
		let m; root.traverse((o) => (m = o.isSkinnedMesh ? o : m));
		expect(m.skeleton.bones.map((b) => b.name)).toEqual(['FUpperL', 'FFootL']);
		for (let v = 0; v < 4; v++) near(at(root, v), [[-0.5, 0, 0], [0.5, 0, 0], [1.2, 0, 0], [0, 0.3, 0]][v]);
	});
	it('a save that copies held poses never wraps a helper (it hangs on a bone)', async () => {
		const root = await load(await file().bytes()), helper = root.getObjectByName('FLowerL_half');
		const held = freezeHeld(root, [helper], new Map());
		expect(held.patch.has(helper)).toBe(false);
		expect(held.matrices.has(helper.uuid)).toBe(true);
		expect(exportView(root, { skip: [], patch: held.patch })).toBeTruthy();
	});
	it('a coat is the same with and without helpers', () => {
		const B = [['Hips', -1, [0, 1, -1]], ['Chest', 0, [0, 1, 1]], ['Neck', 1, [0, 1.2, 1.2]], ['Head', 2, [0, 1.5, 1.5]], ['FUpperL', 1, [0.3, 0.9, 1]], ['FLowerL', 4, [0.3, 0.5, 1]], ['FToeL', 5, [0.3, 0.05, 1.05]], ['HUpperL', 0, [0.3, 0.9, -1]], ['HLowerL', 7, [0.3, 0.5, -1]], ['HToeL', 8, [0.3, 0.05, -0.95]], ['Tail1', 0, [0, 1, -1.3]]].map(([name, parent, at]) => ({ name, parent, at }));
		const position = new Float32Array(B.flatMap((b) => [[0.05, 0.02], [-0.05, 0.03], [0.02, -0.05]].flatMap(([x, y]) => [b.at[0] + x, b.at[1] + y, b.at[2] + y]))), n = position.length / 3;
		const job = (bones, of) => coatByRule({ position, normal: new Float32Array(n * 3).fill(0.577), index: null, skinIndex: Float32Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : of(Math.floor(i / 12)))), skinWeight: Float32Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : 1)), bones });
		const plain = job(B, (b) => b), helped = job([...B, { name: 'FToeL_half', parent: 5, at: B[6].at, half: 6 }, { name: 'Head_half', parent: 2, at: B[3].at, half: 3 }], (b) => (b === 6 ? 11 : b === 3 ? 12 : b));
		expect(plain).toBeTruthy();
		expect([...helped]).toEqual([...plain]);
	});
});
