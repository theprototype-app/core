// What the bones step does about edits made while the weights worker runs (rig/bonesCopies.js).
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { copiesOf, stampOf, withLookNow } from '../../src/lib/rig/bonesCopies.js';

const body = () => {
	const root = new THREE.Group();
	root.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ color: '#ff0000' })));
	root.updateMatrixWorld(true);
	return { root, mesh: /** @type {any} */ (root.children[0]) };
};

describe('bones step: an edit during the wait', () => {
	it('a colour set in place is taken along, never lost', () => {
		const { root, mesh } = body();
		const copies = copiesOf(root), before = stampOf(root);
		mesh.material.color.set('#00ff00');
		expect(stampOf(root)).toBe(before);
		expect(copies[0].material.color.getHexString()).toBe('ff0000');
		expect(withLookNow(copies)[0].material.color.getHexString()).toBe('00ff00');
	});
	it('a slot takes its own slot, the lining keeps its own', () => {
		const { root, mesh } = body();
		mesh.material = [new THREE.MeshStandardMaterial({ color: '#111111' }), new THREE.MeshStandardMaterial({ color: '#222222' })];
		const c = copiesOf(root)[0], lining = { from: 'Mouth', lining: true, material: new THREE.MeshStandardMaterial({ color: '#333333' }) };
		mesh.material[1].color.set('#0000ff');
		expect(withLookNow([{ ...c, slot: 1 }, lining]).map((x) => x.material.color.getHexString())).toEqual(['0000ff', '333333']);
	});
	it('a moved point, a uv edit, vertex paint and a moved part each say the shape changed', () => {
		/** @type {[string, (m: any) => void][]} */
		const edits = [
			['point', (m) => (m.geometry.attributes.position.needsUpdate = true)],
			['uv', (m) => (m.geometry.attributes.uv.needsUpdate = true)],
			['paint', (m) => m.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(72), 3))],
			['move', (m) => (m.position.set(1, 0, 0), m.updateMatrixWorld(true))]
		];
		for (const [name, edit] of edits) {
			const { root, mesh } = body();
			const before = stampOf(root);
			edit(mesh);
			expect(stampOf(root), name).not.toBe(before);
		}
	});
});
