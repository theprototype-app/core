// @ts-nocheck
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { soupOf, piecesOf, forgo } from '../../src/lib/breaking/breakPieces.js';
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
	it('a thing that is gone does not keep the worker busy, and a copy that waits for the same pieces still gets them', async () => {
		const cfg = breakableOf({ pattern: 'stone', pieces: 6 });
		const [a, b, c, gone] = [box(), box(), box(), box()];
		const first = piecesOf('c1', a, cfg, null, true);
		const lost = piecesOf('c2', gone, cfg, null, true);
		const shared = piecesOf('c3', b, cfg, null, true);
		expect(piecesOf('c3', c, cfg, null, true)).toBe(shared);
		forgo(gone.uuid);
		await expect(lost).rejects.toThrow(/changed/);
		// the first of the two wants others now
		const other = piecesOf('c4', b, cfg, null, true);
		expect((await shared).pieces.length).toBeGreaterThan(1);
		expect((await first).pieces.length).toBeGreaterThan(1);
		expect((await other).pieces.length).toBeGreaterThan(1);
	});
	it('a wish that was refused is asked for anew, also in the same moment', async () => {
		const cfg = breakableOf({ pattern: 'stone', pieces: 6 });
		const [a, b] = [box(), box()];
		const first = piecesOf('d1', a, cfg, null, true);
		const old = piecesOf('d2', b, cfg, null, true);
		forgo(b.uuid);
		const again = piecesOf('d2', b, cfg, null, true);
		await expect(old).rejects.toThrow(/changed/);
		expect((await again).pieces.length).toBeGreaterThan(1);
		await first;
	});
	it('copies get pieces of the size they all have, also when the first that asked is another size by now', async () => {
		const cfg = breakableOf({ pattern: 'stone', pieces: 6 });
		const [a, b, c] = [box(), box(), box()];
		const width = (/** @type {any} */ mesh) => {
			const x = Array.from(mesh.position).filter((_, i) => i % 3 === 0);
			return Math.max(...x) - Math.min(...x);
		};
		const first = piecesOf('e1', a, cfg, null, true);
		const shared = piecesOf('e2', b, cfg, null, true);
		piecesOf('e2', c, cfg, null, true);
		b.scale.setScalar(3);
		expect(width(await shared)).toBeCloseTo(width(await first), 2);
		// nobody is what was asked for any more: refused, not cut wrong
		const next = piecesOf('e3', a, cfg, null, true);
		const lone = piecesOf('e4', c, cfg, null, true);
		c.scale.setScalar(2);
		await expect(lone).rejects.toThrow(/changed/);
		await next;
	});
	it('a hit is kept without what does not belong to it, and never in the future', () => {
		const h = hitOf({ p: [0, 0, 0], d: [0, 0, 1], w: 3, t: 1e15, loose: [1, 1, 2], falls: [[2, 3]], extra: 'x'.repeat(100) }, new Set());
		expect(Object.keys(h).sort()).toEqual(['d', 'falls', 'loose', 'p', 't', 'w']);
		expect(h.t).toBeLessThanOrEqual(86400);
		expect([h.loose, h.falls]).toEqual([[1, 2], [[3]]]);
	});
});
