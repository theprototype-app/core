// @ts-nocheck: plain fixtures
// How much of a scene the search for the body under long hair looks at: bounded, whatever the scene holds. Counted, not timed, so a slow machine is never red; the time limits only stop a run away.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as THREE from 'three';
import { conesOf, hairBody } from '../../src/lib/hair/hairBody.js';

const down = new THREE.Vector3(0, -1, 0);
/** how often a bone's place was read, and how often a matrix was turned round */
let read = 0;
const bone = (x = 0, y = 0, z = 0) => {
	const b = new THREE.Bone();
	const m = b.matrixWorld.makeTranslation(x, y, z);
	Object.defineProperty(b, 'matrixWorld', { get: () => (read++, m), set: () => {} });
	return b;
};
/** a small tube whose whole skin follows bone `of(i)` */
const tube = (of = () => 0) => {
	const g = new THREE.CylinderGeometry(0.1, 0.1, 0.4, 16, 10);
	const n = g.attributes.position.count;
	const [index, weight] = [new Uint16Array(n * 4), new Float32Array(n * 4)];
	for (let i = 0; i < n; i++) [index[i * 4], weight[i * 4]] = [of(i), 1];
	g.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4));
	g.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4));
	return g;
};
const skeleton = (bones) => new THREE.Skeleton(bones, bones.map(() => new THREE.Matrix4()));
const skin = (g, s) => {
	const m = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial());
	m.skeleton = s;
	return m;
};
const look = (body, root, ...more) => (body.look(root, [0, 1.6, 0], 0.25, down, 0.6, ...more), body.place(true, []), (body.step(0.5, 1).cones ?? []).length);
afterEach(() => (vi.restoreAllMocks(), (read = 0)));

describe('the search for the body is bounded', () => {
	it('many skins on one big skeleton: its bones are asked once, and not all of them', () => {
		const s = skeleton(Array.from({ length: 20000 }, (_, i) => bone(0, 1.2, 3 + i * 1e-4)));
		const g = tube();
		const root = new THREE.Group();
		for (let i = 0; i < 100; i++) root.children.push(skin(g, s));
		look(hairBody(null, new Set()), root);
		expect(read).toBeLessThan(10000);
	}, 20000);
	it('many skeletons: the nearest few are looked at closely', () => {
		const g = tube();
		const root = new THREE.Group();
		for (let i = 0; i < 3000; i++) root.children.push(skin(g, skeleton(Array.from({ length: 60 }, () => bone(0, 1.2, 9 + i)))));
		look(hairBody(null, new Set()), root);
		expect(read).toBeLessThan(3000 * 4 + 64 * 60 + 5000);
	}, 20000);
	it('which bones are the head\'s own is asked once for each skeleton', () => {
		let asked = 0;
		const own = new (class extends Set { has(x) { asked++; return super.has(x); } })();
		const s = skeleton(Array.from({ length: 5000 }, () => bone(0, 1.4, 0)));
		const g = tube();
		const root = new THREE.Group();
		for (let i = 0; i < 4; i++) root.children.push(skin(g, s));
		const body = hairBody(null, own);
		look(body, root);
		const first = asked;
		for (let n = 0; n < 10; n++) look(body, root);
		expect(first).toBeLessThan(5000 + 5000);
		expect(asked - first).toBeLessThan(5000);
	}, 20000);
	it('a bone with very many others on it, also when the skeleton names it many times', () => {
		const star = new THREE.Bone();
		for (let i = 0; i < 3000; i++) star.children.push(new THREE.Bone());
		const many = Array.from({ length: 12 }, () => star);
		const turned = vi.spyOn(THREE.Matrix4.prototype, 'invert');
		const bones = [...many, ...star.children];
		const find = vi.spyOn(bones, 'indexOf');
		const s = { bones, boneInverses: bones.map((_, i) => new THREE.Matrix4().makeTranslation(0, -0.01 * (i % 7), 0)) };
		expect(conesOf({ geometry: tube((i) => i % 12), skeleton: s, bindMatrix: new THREE.Matrix4() }, new Set()).length).toBeGreaterThan(0);
		expect(turned.mock.calls.length).toBeLessThan(12 * 65);
		expect(find.mock.calls.length).toBe(0);
	}, 20000);
	it('turned copies of one heavy shape are measured once each, not at every look', () => {
		const shape = new THREE.SphereGeometry(0.16, 24, 16);
		const reads = vi.spyOn(shape.attributes.position, 'getComponent');
		const root = new THREE.Group();
		for (let i = 0; i < 4; i++) {
			const m = new THREE.Mesh(shape, new THREE.MeshStandardMaterial());
			m.position.set(0, 1.33, 0);
			m.rotation.y = i * 1.5;
			m.rotation.z = i * 0.7;
			root.add(m);
		}
		root.updateMatrixWorld(true);
		const body = hairBody(null, new Set());
		// their skin is where the roots are: each is refused, and asked again at the next look
		const roots = new Float32Array(300).map((_, i) => [0, 1.33, 0][i % 3]);
		const go = () => (body.look(root, [0, 1.6, 0], 0.25, down, 0.6, 'chosen', root.children.map((o) => o.uuid)), body.place(true, roots));
		go();
		const once = reads.mock.calls.length;
		expect(once).toBeGreaterThan(0);
		for (let n = 0; n < 5; n++) go();
		expect(reads.mock.calls.length).toBe(once);
	}, 20000);
	it('and the figure under the head is still found among a crowd: its own skeleton, one chosen far down the list, one put under it', () => {
		const g = tube();
		const crowd = Array.from({ length: 200 }, (_, i) => skin(g, skeleton([bone(0.9 + i * 0.001, 1.2, 0)])));
		const under = skin(g, skeleton([bone(0, 1.4, 0)]));
		const root = new THREE.Group();
		root.children.push(...crowd, under);
		expect(look(hairBody(null, new Set()), root)).toBeGreaterThan(0);
		// one chosen, further off than all the others
		const far = skin(g, skeleton([bone(0.5, 0.9, 0)]));
		const near = Array.from({ length: 200 }, (_, i) => skin(g, skeleton([bone(0.3, 1.5 + i * 1e-4, 0)])));
		const other = new THREE.Group();
		other.children.push(...near, far);
		expect(look(hairBody(null, new Set()), other, 'body', [])).toBe(0);
		expect(look(hairBody(null, new Set()), other, 'chosen', [far.uuid])).toBeGreaterThan(0);
	}, 20000);
});
