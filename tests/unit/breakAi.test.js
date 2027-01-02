// @ts-nocheck
// Ready-made breakables: whole meshes, settings their reader keeps.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { BREAKABLES, breakableGeometry, stampBreakable } from '../../src/lib/breaking/breakPresets.js';
import { BREAK_PRESETS, breakableOf } from '../../src/lib/breaking/breakCore.js';
import { soupOf, whyNot } from '../../src/lib/breaking/breakPieces.js';
import { cutUp } from '../../src/lib/breaking/cutUp.js';
import { massOf } from '../../src/lib/breaking/fractureCore.js';

describe('ready-made things that break', () => {
	for (const k of [...Object.keys(BREAKABLES), 'constructor'])
		it(k + ' comes apart into closed pieces that fill it', () => {
			const o = new THREE.Mesh(breakableGeometry(THREE, k), new THREE.MeshStandardMaterial());
			stampBreakable(o, k);
			const cfg = breakableOf(o.userData.breakable);
			for (const [key, v] of Object.entries(o.userData.breakable)) expect(cfg[key]).toEqual(v);
			expect(whyNot(o)).toBe('');
			const { corners, mats } = soupOf(o);
			const made = cutUp({ corners, mats, slots: 1, pattern: cfg.pattern, pieces: cfg.pieces, seed: cfg.seed, same: cfg.inside === 'same' });
			expect(made.pieces.length).toBeGreaterThan(8);
			expect(made.pieces.filter((p) => p.open)).toEqual([]);
			const whole = massOf(corners).volume;
			expect(whole).toBeGreaterThan(0);
			expect(Math.abs(made.pieces.reduce((n, p) => n + p.volume, 0) / whole - 1)).toBeLessThan(0.01);
		});
	it('every preset is a setting', () => {
		for (const p of Object.values(BREAK_PRESETS)) expect(breakableOf(p)).toMatchObject(p);
	});
});
