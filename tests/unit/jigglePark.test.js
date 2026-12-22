// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// A save parks a swinging bone chain at rest. It lets go at once, but another serializer may hold the park while
// the spring ticks on: letting go must not put the old swing back, the runtime would take it for the bone's rest.
import { it, expect } from 'vitest';
import * as THREE from 'three';
import { objectsGroup } from '../../src/stores/sceneStore.js';
import { flowGraphs } from '../../src/stores/flowStore';
import { registerPosePark, runParkHooks } from '../../src/lib/parkHooks.js';

// the clip mixers register their park before the springs do (the app's import order)
let mixerPark = () => null;
registerPosePark(() => mixerPark());
const { tickJiggle, parkJiggle, resetJiggle, jiggleDebug } = await import('../../src/lib/sim/jiggleRuntime.js');

it('a park the spring ticked under leaves the bones their rest pose', () => {
	const group = new THREE.Group();
	const root = new THREE.Group();
	const bones = [0, 1, 2].map((i) => {
		const b = new THREE.Bone();
		b.name = 'b' + i;
		b.position.y = i ? 1 : 0;
		return b;
	});
	bones[0].add(bones[1]);
	bones[1].add(bones[2]);
	const geometry = new THREE.BoxGeometry();
	const n = geometry.attributes.position.count;
	geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4), 4));
	geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Float32Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : 1)), 4));
	const skin = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial());
	skin.add(bones[0]);
	skin.bind(new THREE.Skeleton(bones));
	root.add(skin);
	group.add(root);
	objectsGroup.set(group);
	flowGraphs.set({ [root.uuid]: { nodes: [{ id: 'j', type: 'jiggle', position: { x: 0, y: 0 }, data: {} }], edges: [] } });
	let now = 1;
	const step = (dx) => {
		root.position.x += dx;
		group.updateMatrixWorld(true);
		tickJiggle(group, (now += 16));
	};
	const off = () => Math.max(...bones.map((b) => b.quaternion.angleTo(new THREE.Quaternion())));
	try {
		for (let i = 0; i < 20; i++) step(0.2);
		expect(jiggleDebug()[0]?.bones, 'premise: bones spring').toBeGreaterThan(0);
		expect(off(), 'premise: they swing').toBeGreaterThan(0.02);
		const unpark = parkJiggle();
		expect(off()).toBe(0);
		for (let i = 0; i < 3; i++) step(0.2);
		unpark();
		step(0);
		resetJiggle(); // lets go: every bone back on what the runtime holds as its rest
		expect(off()).toBeLessThan(1e-6);

		// the mixer's park has the last word on a bone both hold
		const rest = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.5);
		mixerPark = () => (bones[1].quaternion.copy(rest), () => {});
		for (let i = 0; i < 20; i++) step(0.2);
		const release = runParkHooks();
		expect(bones[1].quaternion.angleTo(rest)).toBeLessThan(1e-6);
		release();
		mixerPark = () => null;
	} finally {
		resetJiggle();
		flowGraphs.set({});
	}
});
