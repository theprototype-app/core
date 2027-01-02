// Shape keys (a blink, a snarl) through what a model goes through: a clip file, Replace model, the bones step, undo, the AI path.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
vi.mock('$lib/geometries.svelte.js', () => ({ createGroup: () => '' }));
globalThis.self = /** @type {any} */ (globalThis); // GLTFLoader reads self.URL

const { encodeTpanim, decodeTpanim, tpFromThreeClip, tpToThreeClip } = await import('../../src/lib/tpanim/format.js');
const { clipToGlbAnimation } = await import('../../src/lib/modelClips.js');
const { shapeLayerClip } = await import('../../src/lib/tpanim/clipLayers.js');
const { carryShapes, copiesOf, shapesAsPoints, shapesFromPoints } = await import('../../src/lib/rig/bonesCopies.js');
const anim = await import('../../src/lib/animatedImports');
const { lockedObjects, objectsGroup } = await import('../../src/stores/sceneStore');
const { undo, redo } = await import('../../src/lib/history.js');
const { areasOf, planWrites } = await import('../../src/lib/ai/propPaths/core.js');
await import('../../src/lib/ai/propPaths/areas/index.js');

/** a box with two shapes; blink moves every point by x 0.1, snarl by y 0.2 @param {Record<string, number>} [names] */
function face(names = { blink: 0, snarl: 1 }) {
	const root = new THREE.Group();
	const geo = new THREE.BoxGeometry(1, 1, 1), n = geo.attributes.position.count;
	const by = { blink: [0.1, 0, 0], snarl: [0, 0.2, 0] };
	/** @type {any[]} */ const list = [];
	for (const [name, i] of Object.entries(names)) list[i] = new THREE.Float32BufferAttribute(Array.from({ length: n }, () => /** @type {any} */ (by)[name] ?? [0, 0, 0.3]).flat(), 3);
	geo.morphAttributes.position = list;
	geo.morphTargetsRelative = true;
	const mesh = /** @type {any} */ (new THREE.Mesh(geo, new THREE.MeshStandardMaterial()));
	mesh.name = 'Fox';
	mesh.morphTargetDictionary = { ...names };
	mesh.morphTargetInfluences = list.map(() => 0);
	root.add(mesh);
	root.updateMatrixWorld(true);
	return { root, mesh };
}
const clip = () => new THREE.AnimationClip('Face', 1, [new THREE.NumberKeyframeTrack('Fox.morphTargetInfluences', [0, 0.5, 1], [0, 0, 1, 0, 0, 0.5])]);

describe('shape keys in clips', () => {
	it('a clip file carries the weights and binds them by name', () => {
		const { root, mesh } = face();
		const back = decodeTpanim(encodeTpanim(tpFromThreeClip(root, clip())));
		expect(back.shapes?.map((/** @type {any} */ s) => s.shape)).toEqual(['blink', 'snarl']);
		mesh.morphTargetDictionary = { snarl: 0, blink: 1 }; // another file order
		const mixer = new THREE.AnimationMixer(root);
		mixer.clipAction(tpToThreeClip(back, root)).play();
		mixer.setTime(0.5);
		expect(mesh.morphTargetInfluences).toEqual([0, 1]);
	});
	it('as an additive layer it adds to a held shape', () => {
		const { root, mesh } = face();
		mesh.morphTargetInfluences[1] = 0.4;
		const bound = shapeLayerClip(tpToThreeClip(decodeTpanim(encodeTpanim(tpFromThreeClip(root, clip()))), root), root, { additive: true });
		const mixer = new THREE.AnimationMixer(root);
		mixer.clipAction(bound).play();
		mixer.setTime(0.5);
		expect(mesh.morphTargetInfluences[0]).toBeCloseTo(1);
		expect(mesh.morphTargetInfluences[1]).toBeCloseTo(0.4);
	});
	it('a model without the shape binds nothing', () => {
		const { root } = face();
		const tp = decodeTpanim(encodeTpanim(tpFromThreeClip(root, clip())));
		const plain = new THREE.Group(), m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
		m.name = 'Fox';
		plain.add(m);
		expect(tpToThreeClip(tp, plain).tracks).toHaveLength(0);
	});
	it('shape rows of a file: keys in order from 0, at most an hour, and a limit on all of them together', () => {
		const { root } = face();
		const tp = tpFromThreeClip(root, clip());
		const read = (/** @type {any[]} */ shapes) => decodeTpanim(encodeTpanim({ ...tp, shapes })).shapes ?? [];
		const row = (/** @type {number[]} */ times) => ({ ...tp.shapes?.[0], times, values: times.map(() => 1) });
		expect(read([row([0, 0.5, 0.5, 3600])])).toHaveLength(1);
		for (const bad of [[-1, 0], [0, 2, 1], [0, 1e9]]) expect(read([row(bad)])).toHaveLength(0);
		const long = row(Array.from({ length: 20000 }, (_, i) => i / 60));
		expect(read(Array.from({ length: 60 }, () => long))).toHaveLength(50);
	});
	it('a kept clip is written by shape NAME into the new file, whatever its order and count', () => {
		const from = face().root, to = face({ smile: 0, snarl: 1, blink: 2 }).root;
		const { animation, skipped } = clipToGlbAnimation(clip(), new Map([['Fox', 3]]), { from, to });
		expect(skipped).toBe(0);
		expect(animation.channels[0]).toMatchObject({ node: 3, path: 'weights' });
		expect(Array.from(animation.channels[0].values)).toEqual([0, 0, 0, 0, 0, 1, 0, 0.5, 0]);
		expect(clipToGlbAnimation(clip(), new Map([['Fox', 3]]), { from, to: face({ smile: 0 }).root }).skipped).toBe(1);
	});
});

describe('shape keys in the bones step', () => {
	it('a turned, mirrored and scaled part keeps the direction its shape moves in', () => {
		for (const relative of [true, false]) {
			const { root, mesh } = face();
			const P = mesh.geometry.attributes.position;
			if (!relative) {
				mesh.geometry.morphTargetsRelative = false;
				for (const a of mesh.geometry.morphAttributes.position) for (let i = 0; i < a.count; i++) a.setXYZ(i, a.getX(i) + P.getX(i), a.getY(i) + P.getY(i), a.getZ(i) + P.getZ(i));
			}
			mesh.position.set(5, 6, 7);
			mesh.rotation.z = Math.PI / 2;
			mesh.scale.set(-2, 3, 1);
			root.updateMatrixWorld(true);
			const [c] = copiesOf(root), [blink, snarl] = c.geo.morphAttributes.position;
			expect(c.shapes).toEqual({ names: { blink: 0, snarl: 1 }, weights: [0, 0] });
			expect(c.geo.morphTargetsRelative).toBe(true);
			// x by -2 then a quarter turn = down; y by 3 then a quarter turn = to the left
			for (const [a, want] of /** @type {any} */ ([[blink, [0, -0.2, 0]], [snarl, [-0.6, 0, 0]]])) ['x', 'y', 'z'].forEach((_, k) => expect(a.array[k]).toBeCloseTo(want[k], 5));
		}
	});
	it('a part without shapes has none', () => {
		const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
		expect(carryShapes(m, m.geometry.clone(), new THREE.Matrix4())).toBeNull();
	});
	it('shapes go out as point data and come back as shapes', () => {
		const [c] = copiesOf(face().root), points = shapesAsPoints(c);
		expect(Object.keys(points.geo.attributes).filter((k) => k.startsWith('shape_'))).toEqual(['shape_position_0', 'shape_position_1']);
		const back = shapesFromPoints({ ...points, geo: points.geo.clone() });
		expect(back.geo.morphAttributes.position).toHaveLength(2);
		expect(Object.keys(back.geo.attributes).some((k) => k.startsWith('shape_'))).toBe(false);
		expect(Array.from(back.geo.morphAttributes.position[1].array)).toEqual(Array.from(c.geo.morphAttributes.position[1].array));
	});
});

describe('a held face', () => {
	/** @type {any} */ let root, /** @type {any} */ mesh;
	beforeEach(() => {
		({ root, mesh } = face());
		const group = new THREE.Group();
		group.add(root);
		objectsGroup.set(/** @type {any} */ (group));
	});
	const area = () => /** @type {any} */ (areasOf('object').find((a) => a.id === 'face'));
	it('is held on any model with shapes, inside 0 to 1, and an unknown name is refused', () => {
		expect(anim.vrmExpressionNames(root.uuid)).toEqual(['blink', 'snarl']);
		expect(anim.setVrmExpression(root.uuid, 'blink', 7)).toBe(true);
		expect(mesh.morphTargetInfluences).toEqual([1, 0]);
		for (const bad of ['nope', '__proto__', 'constructor']) expect(anim.setVrmExpression(root.uuid, bad, 1)).toBe(false);
		expect(anim.heldFace(root.uuid)).toEqual({ blink: 1 });
	});
	it('a model with shapes that holds no face plays its clips, and a face can be held and let go meanwhile', () => {
		anim.registerAnimatedImport(root, [clip()], new ArrayBuffer(8));
		expect(() => (anim.tickAnimatedMixers(), anim.tickAnimatedMixers())).not.toThrow();
		anim.setVrmExpression(root.uuid, 'snarl', 0.7, false);
		mesh.morphTargetInfluences[1] = 0;
		anim.tickAnimatedMixers();
		expect(mesh.morphTargetInfluences[1]).toBeCloseTo(0.7);
		delete root.userData.vrmExpressions;
		mesh.morphTargetInfluences[1] = 0;
		anim.tickAnimatedMixers();
		expect(mesh.morphTargetInfluences[1]).toBe(0);
	});
	it('AI: update_objects set {"face.blink": 1} holds it, one undo step for the whole face', () => {
		expect(area().applies(root)).toBe(true);
		const { plan, errors } = planWrites(areasOf('object'), root, [['face.blink', 1], ['face.snarl', 0.5]]);
		expect(errors).toEqual([]);
		expect(plan).toHaveLength(1);
		expect(plan[0].area.write?.(root, plan[0].patch, {})).toEqual({ errors: [] });
		expect(mesh.morphTargetInfluences).toEqual([1, 0.5]);
		undo();
		expect(mesh.morphTargetInfluences).toEqual([0, 0]);
		redo();
		expect(mesh.morphTargetInfluences).toEqual([1, 0.5]);
	});
	it('a shape table that points outside the weights, from a file or a peer, writes nothing', () => {
		for (const at of [4294967293, 2, -1, 0.5, '0', null]) {
			mesh.morphTargetDictionary = { bad: at };
			expect(anim.setVrmExpression(root.uuid, 'bad', 1, false)).toBe(false);
			expect(mesh.morphTargetInfluences).toHaveLength(2);
		}
	});
	it('a held row from a file, a save or a peer is cut to names and weights that can be', () => {
		const wild = JSON.parse('{"blink": 1e30, "snarl": -4, "__proto__": 1, "x": "1", "y": null}');
		expect(anim.faceRow(wild)).toEqual({ blink: 1, snarl: 0 });
		expect(anim.faceRow({ ['n'.repeat(65)]: 1 })).toEqual({});
		expect(Object.keys(anim.faceRow(Object.fromEntries(Array.from({ length: 5000 }, (_, i) => ['s' + i, 1]))))).toHaveLength(256);
		for (const no of [null, 'x', 3, [1, 2]]) expect(anim.faceRow(no)).toEqual({});
		root.userData.vrmExpressions = wild;
		expect(anim.heldFace(root.uuid)).toEqual({ blink: 1, snarl: 0 });
	});
	it('a shape name too long to be held is not offered', () => {
		mesh.morphTargetDictionary = { ['n'.repeat(65)]: 0, snarl: 1 };
		expect(anim.vrmExpressionNames(root.uuid)).toEqual(['snarl']);
		expect(anim.setVrmExpression(root.uuid, 'n'.repeat(65), 1)).toBe(false);
	});
	it('undo of a face stands down while another person holds the object', () => {
		const before = anim.heldFace(root.uuid);
		anim.setVrmExpression(root.uuid, 'blink', 1);
		anim.recordFace(root.uuid, before);
		lockedObjects.set(/** @type {any} */ ([['them', root.uuid]]));
		undo();
		expect(mesh.morphTargetInfluences[0]).toBe(1);
		lockedObjects.set([]);
	});
	it('AI: a name the model does not have, or a value that is no number, is told and changes nothing', () => {
		for (const pair of [['face.wink', 1], ['face.blink', 'x']]) expect(planWrites(areasOf('object'), root, /** @type {any} */ ([pair])).errors).toHaveLength(1);
		expect(mesh.morphTargetInfluences).toEqual([0, 0]);
		expect(area().applies(new THREE.Group())).toBe(false);
	});
});
