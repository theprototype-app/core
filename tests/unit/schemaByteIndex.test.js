// @ts-nocheck : what the load schema must keep
import { describe, it, expect } from 'vitest';
import { validateObjectJson } from '../../src/lib/sceneSchema.js';
const uuid = (n) => '00000000-0000-4000-8000-00000000000' + n;
const base = () => ({
	metadata: { version: 4.6, type: 'Object', generator: 'Object3D.toJSON' },
	geometries: [{ uuid: uuid(1), type: 'BufferGeometry', data: { attributes: { position: { itemSize: 3, type: 'Float32Array', array: [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0], normalized: false } }, index: { type: 'Uint16Array', array: [0, 1, 2, 1, 3, 2] } } }],
	materials: [{ uuid: uuid(2), type: 'MeshStandardMaterial', color: 1 }],
	object: { uuid: uuid(3), type: 'Mesh', layers: 1, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], up: [0, 1, 0], geometry: uuid(1), material: uuid(2) }
});
describe('schema keeps', () => {
	it('an 8-bit triangle index', () => {
		const j = base();
		j.geometries[0].data.index.type = 'Uint8Array';
		validateObjectJson(j);
		expect(j.geometries[0].data.index?.array.length).toBe(6);
	});
});
