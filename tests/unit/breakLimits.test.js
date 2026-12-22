// @ts-nocheck
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { soupOf, piecesOf } from '../../src/lib/breaking/breakPieces.js';
import { hitOf, breakableOf } from '../../src/lib/breaking/breakCore.js';

const box = () => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), [new THREE.MeshStandardMaterial()]);

describe('what a file or a peer may ask of breaking', () => {
	it('groups that say anything are read inside the mesh, once each at most', () => {
		const m = box();
		m.geometry.groups = [{ start: -1e12, count: 2e12, materialIndex: 0 }];
		expect(soupOf(m).mats.length).toBe(12);
		m.geometry.groups = [{ start: NaN, count: Infinity, materialIndex: 0 }];
		expect(soupOf(m).mats.length).toBeLessThanOrEqual(12);
		m.geometry.groups = Array.from({ length: 4096 }, () => ({ start: 0, count: 36, materialIndex: 0 }));
		expect(() => soupOf(m)).toThrow(/too many/);
	});
	it('a corner that is nowhere, or far too far, is not cut', async () => {
		const m = box();
		m.geometry.attributes.position.setX(3, NaN);
		expect(() => soupOf(m)).toThrow(/nowhere/);
		const far = box();
		far.scale.setScalar(1e20);
		await expect(piecesOf('far', far, breakableOf({ pattern: 'stone' }), null, false)).rejects.toThrow(/nowhere/);
	});
	it('of one thing only the newest wish is cut', async () => {
		const cfg = breakableOf({ pattern: 'stone', pieces: 6 });
		const [a, b] = [box(), box()];
		const first = piecesOf('a', a, cfg, null, true);
		const old = piecesOf('b1', b, cfg, null, true);
		const fresh = piecesOf('b2', b, cfg, null, true);
		await expect(old).rejects.toThrow(/changed/);
		expect((await first).pieces.length).toBeGreaterThan(1);
		expect((await fresh).pieces.length).toBeGreaterThan(1);
	});
	it('a hit is kept without what does not belong to it, and never in the future', () => {
		const h = hitOf({ p: [0, 0, 0], d: [0, 0, 1], w: 3, t: 1e15, loose: [1, 1, 2], falls: [[2, 3]], extra: 'x'.repeat(100) }, new Set());
		expect(Object.keys(h).sort()).toEqual(['d', 'falls', 'loose', 'p', 't', 'w']);
		expect(h.t).toBeLessThanOrEqual(86400);
		expect([h.loose, h.falls]).toEqual([[1, 2], [[3]]]);
	});
});
