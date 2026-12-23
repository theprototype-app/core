// @ts-nocheck — plain fixtures
// Two linked objects that both draw through a clone of their own (wet, swaying) keep an edit made to both: the
// reconcile used to lend one mesh's clone to the other, which then cloned again from the ORIGINAL, back at the old colour.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { objectsGroup } from '../../src/stores/sceneStore.js';
import { reconcileSharedMaterials, setMaterialId } from '../../src/lib/materialSharing.js';
import { addDeformer, removeDeformer } from '../../src/lib/vertexDeform.js';

const wet = () => ({ kind: 'wet', prefix: 'wo', key: 'wetown1', decl: '', vertex: '#include <begin_vertex>', fragment: 'uniform vec2 woOwn;\n', uniforms: { woOwn: { value: new THREE.Vector2(1, 1) } } });

describe('material sharing and deformer clones', () => {
	it('an edit to linked wet objects survives the reconcile and the end of the wetness', () => {
		const group = new THREE.Group();
		const shared = new THREE.MeshStandardMaterial({ color: '#ff0000' });
		const [a, b, dry] = [0, 1, 2].map(() => new THREE.Mesh(new THREE.BoxGeometry(), shared));
		for (const m of [a, b, dry]) {
			setMaterialId(m, 'one');
			group.add(m);
		}
		objectsGroup.set(group);
		addDeformer(a, 'wet', wet());
		addDeformer(b, 'wet', wet());
		for (const m of new Set([a.material, b.material, dry.material])) m.color.set('#00ff00');
		reconcileSharedMaterials();
		expect(b.material).not.toBe(a.material);
		expect(dry.material).toBe(shared); // the dry one does not start to look wet
		addDeformer(b, 'wet', wet()); // the next scan
		expect(b.material.color.getHexString()).toBe('00ff00');
		removeDeformer(a, 'wet');
		removeDeformer(b, 'wet');
		expect([a, b, dry].map((m) => m.material.color.getHexString())).toEqual(['00ff00', '00ff00', '00ff00']);
	});
});
