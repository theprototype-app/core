import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { cornerPivotOffset, cornerPivotView, uvCenterExporterPlugin } from '../../src/lib/uvCenterExport.js';

/** a texture turned about its middle, the way set_uv did before the pivot moved to the corner */
function middleTurned() {
	const t = new THREE.Texture();
	t.repeat.set(2, 2);
	t.offset.set(0.1, -0.2);
	t.rotation = 0.6;
	t.center.set(0.5, 0.5);
	return t;
}

describe('uvCenterExport: glTF has no texture centre', () => {
	it('the corner-pivot offset gives the same UV matrix as the centre', () => {
		const t = middleTurned();
		t.updateMatrix();
		const [x, y] = cornerPivotOffset(t);
		const corner = new THREE.Matrix3().setUvTransform(x, y, t.repeat.x, t.repeat.y, t.rotation, 0, 0);
		for (let i = 0; i < 9; i++) expect(corner.elements[i]).toBeCloseTo(t.matrix.elements[i], 10);
		// counterfactual: dropping the centre (what the exporter did) is a different matrix
		const dropped = new THREE.Matrix3().setUvTransform(t.offset.x, t.offset.y, 2, 2, 0.6, 0, 0);
		const diff = Math.max(...dropped.elements.map((v, i) => Math.abs(v - t.matrix.elements[i])));
		expect(diff).toBeGreaterThan(0.1);
	});

	it('a texture already turned about its corner is passed through untouched', () => {
		const t = new THREE.Texture();
		t.rotation = 0.6;
		expect(cornerPivotView(t)).toBe(t);
	});

	it('the plugin makes the writer write the folded offset', () => {
		/** a writer shaped like GLTFExporter's: it reads offset / rotation / repeat only */
		const writer = {
			applyTextureTransform(/** @type {any} */ mapDef, /** @type {any} */ texture) {
				mapDef.ext = { offset: texture.offset.toArray(), rotation: texture.rotation, scale: texture.repeat.toArray() };
			}
		};
		uvCenterExporterPlugin(writer);
		uvCenterExporterPlugin(writer); // a second exporter on the same writer wraps once
		const t = middleTurned();
		/** @type {any} */ const def = {};
		writer.applyTextureTransform(def, t);
		expect(def.ext.offset[0]).toBeCloseTo(cornerPivotOffset(t)[0], 12);
		expect(def.ext.offset[1]).toBeCloseTo(cornerPivotOffset(t)[1], 12);
		expect(def.ext.rotation).toBe(0.6);
		expect(def.ext.scale).toEqual([2, 2]);
		// the scene's own texture keeps its centre and offset
		expect(t.center.x).toBe(0.5);
		expect(t.offset.x).toBe(0.1);
	});
});
