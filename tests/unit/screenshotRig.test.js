// Roadmap 96 R4 (lane mac-96-rig-eyes): screenshot {bones, weights} — the overlay goes into the scene for one render
// and comes out again with every material given back; the bone lookup and the weight counts.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { addRigOverlay, findBone, weightStats } from '../../src/lib/agent/screenshotRig.js';

/** a two-bone skinned strip: vertex 0/1 follow Hips, 2/3 follow LeftFoot fully, 4 half and half */
function skinned() {
	const root = new THREE.Group();
	root.name = 'Hero';
	const hips = new THREE.Bone();
	hips.name = 'mixamorig:Hips';
	const foot = new THREE.Bone();
	foot.name = 'mixamorig:LeftFoot';
	foot.position.y = -1;
	hips.add(foot);
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, -1, 0, 1, -1, 0, 0.5, -0.5, 0], 3));
	g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0], 4));
	g.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0.5, 0.5, 0, 0], 4));
	const own = new THREE.MeshStandardMaterial();
	const mesh = new THREE.SkinnedMesh(g, own);
	mesh.name = 'Body';
	mesh.add(hips);
	mesh.bind(new THREE.Skeleton([hips, foot]));
	root.add(mesh);
	return { root, mesh, own };
}

describe('96 R4 screenshot rig overlay', () => {
	it('weightStats counts the vertices that follow a bone and the largest weight', () => {
		const { mesh } = skinned();
		expect(weightStats(mesh.geometry, 1)).toEqual({ weighted: 3, of: 5, max: 1 });
		expect(weightStats(mesh.geometry, 0)).toEqual({ weighted: 3, of: 5, max: 1 });
	});

	it('findBone: exact, any case, a suffix; an unknown name lists the bones', () => {
		const { root } = skinned();
		expect(/** @type {any} */ (findBone([root], 'mixamorig:LeftFoot')).bone.name).toBe('mixamorig:LeftFoot');
		expect(/** @type {any} */ (findBone([root], 'MIXAMORIG:hips')).bone.name).toBe('mixamorig:Hips');
		expect(/** @type {any} */ (findBone([root], 'LeftFoot')).bone.name).toBe('mixamorig:LeftFoot');
		const miss = /** @type {any} */ (findBone([root], 'Tail'));
		expect(miss.error).toMatch(/no bone "Tail"/);
		expect(miss.error).toMatch(/mixamorig:Hips, mixamorig:LeftFoot/);
		expect(/** @type {any} */ (findBone([new THREE.Group()], 'Hips')).error).toMatch(/no rigged model/);
	});

	it('bones + weights: in the scene for the shot, then out again with the own material back', () => {
		const { root, mesh, own } = skinned();
		const scene = new THREE.Scene();
		scene.add(root);
		const before = scene.children.length;
		const r = /** @type {any} */ (addRigOverlay(scene, [root], { bones: true, weights: 'LeftFoot' }));
		expect(r.error).toBeUndefined();
		expect(scene.children.length).toBe(before + 1);
		const layer = scene.getObjectByName('agent-rig-overlay');
		expect(layer).toBeTruthy();
		// one stick (Hips -> LeftFoot), two joints
		expect(/** @type {any} */ (layer).children.map((/** @type {any} */ c) => c.count)).toEqual([1, 2]);
		expect(mesh.material).not.toBe(own);
		expect(r.report.bones).toMatchObject({ models: 1, bones: 2 });
		expect(r.report.weights.bone).toBe('mixamorig:LeftFoot');
		expect(r.report.weights.meshes[0]).toMatchObject({ mesh: 'Body', weighted: 3, of: 5 });
		r.restore();
		expect(scene.children.length).toBe(before);
		expect(mesh.material).toBe(own);
	});

	it('weights: painted without shader text, on a copy of the shape; the shape itself and its buffers stay', () => {
		const { root, mesh, own } = skinned();
		const shape = mesh.geometry;
		const uv = new THREE.Float32BufferAttribute(new Float32Array(10), 2);
		shape.setAttribute('uv', uv);
		let freed = 0;
		shape.addEventListener('dispose', () => freed++);
		const scene = new THREE.Scene();
		scene.add(root);
		const r = /** @type {any} */ (addRigOverlay(scene, [root], { weights: 'LeftFoot' }));
		const heat = /** @type {any} */ (mesh.material);
		const painted = mesh.geometry;
		expect(Object.hasOwn(heat, 'onBeforeCompile')).toBe(false); // the Cinematic view's renderer never runs it
		expect(painted).not.toBe(shape);
		for (const k of ['position', 'skinIndex', 'skinWeight']) {
			expect(painted.attributes[k]).not.toBe(shape.attributes[k]); // disposing it would free the mesh's own buffer
			expect([...painted.attributes[k].array]).toEqual([...shape.attributes[k].array]);
		}
		/** @param {number} v */
		const colour = (v) => [...heat.map.image.data.slice(Math.floor(painted.attributes.uv.getX(v) * 256) * 4).slice(0, 3)];
		expect(colour(0)).toEqual([0, 0, 128]); // blue: not at all
		expect(colour(2)).toEqual([128, 0, 0]); // red: all the way
		expect(colour(4)[1]).toBe(255); // green: half
		let gone = 0;
		painted.addEventListener('dispose', () => gone++);
		heat.map.addEventListener('dispose', () => gone++);
		r.restore();
		expect([mesh.material, mesh.geometry, shape.attributes.uv, gone, freed]).toEqual([own, shape, uv, 2, 0]);
	});

	it('an unknown bone refuses and changes nothing', () => {
		const { root, mesh, own } = skinned();
		const scene = new THREE.Scene();
		scene.add(root);
		const r = /** @type {any} */ (addRigOverlay(scene, [root], { weights: 'Wing' }));
		expect(r.error).toMatch(/no bone "Wing"/);
		expect(scene.getObjectByName('agent-rig-overlay')).toBeUndefined();
		expect(mesh.material).toBe(own);
	});

	it('bones with nothing rigged in the shot says so and draws nothing', () => {
		const scene = new THREE.Scene();
		const box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
		scene.add(box);
		const r = /** @type {any} */ (addRigOverlay(scene, [box], { bones: true }));
		expect(r.report.bones.say).toMatch(/no rigged model/);
		r.restore();
		expect(scene.getObjectByName('agent-rig-overlay')).toBeUndefined();
	});
});
