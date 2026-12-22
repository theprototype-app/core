// @ts-nocheck
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { SOFT_KINDS, softCommandOf, clothGeometry, stampSoft, CLOTH_PRESETS, ROPE_PRESETS } from '../../src/lib/softbody/softPresets.js';
import { clothOf } from '../../src/lib/softbody/clothCore.js';
import { ropeOf } from '../../src/lib/softbody/ropeCore.js';
import { readFileSync } from 'node:fs';

describe('ready-made cloths and ropes', () => {
	it('every name the AI may say makes one, and the tool lists the four the others start from', () => {
		const tool = readFileSync('src/lib/agent/catalog/tools-scene.js', 'utf8');
		for (const k of Object.keys(SOFT_KINDS)) {
			expect(softCommandOf(k.toLowerCase())).toBe(SOFT_KINDS[k]);
		}
		for (const k of ['Flag', 'Curtain', 'Rope', 'Chain']) expect(SOFT_KINDS[k] && tool.includes("'" + k + "'")).toBe(true);
		for (const bad of ['constructor', '', null, 5, 'cloth']) expect(softCommandOf(bad)).toBeNull();
	});
	it('each preset is what its reader keeps, and an unknown one is a plain one', () => {
		for (const k of [...Object.keys(CLOTH_PRESETS), 'constructor', undefined]) {
			const o = new THREE.Mesh(clothGeometry(THREE, k), new THREE.MeshStandardMaterial());
			stampSoft(o, 'Cloth', k, THREE);
			const read = clothOf(o.userData.cloth);
			for (const [key, v] of Object.entries(o.userData.cloth)) expect(read[key]).toEqual(v);
			expect(o.geometry.attributes.position.count).toBe(k === 'sail' ? 3 : 4);
		}
		for (const k of Object.keys(ROPE_PRESETS)) {
			const o = new THREE.Mesh(new THREE.SphereGeometry(), new THREE.MeshStandardMaterial());
			stampSoft(o, 'Rope', k, THREE);
			const read = ropeOf(o.userData.rope);
			for (const [key, v] of Object.entries(o.userData.rope)) expect(read[key]).toEqual(v);
		}
	});
	it('a sail faces the way its normals say', () => {
		const g = clothGeometry(THREE, 'sail');
		const [a, b, c] = [0, 1, 2].map((i) => new THREE.Vector3().fromBufferAttribute(g.attributes.position, g.index.getX(i)));
		expect(b.sub(a).cross(c.sub(a)).z).toBeGreaterThan(0);
	});
});
