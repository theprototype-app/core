// @ts-nocheck
// the ground runs out into the sky: how much is left where, and the `fade` field at every boundary
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalScene } from '../../src/stores/sceneStore';
import { applyEnvironment, environmentRestore, groundLeft, skyGroundOf } from '../../src/lib/environment';
import { applyCustomPreset, editRigComponent, environment } from '../../src/lib/environmentEdit.js';
import { sanitizePayload } from '../../src/lib/tpenvCore.js';

vi.mock('$lib/geometries.svelte.js', () => ({ createGroup: () => '' }));
vi.mock('../../src/lib/geometries.svelte.js', () => ({ createGroup: () => '' }));

const look = (ground) => ({ label: 'Custom', background: '#e3ebef', fog: { color: '#e3ebef', near: 26, far: 80 }, ground });
let scene;
const disc = () => scene.getObjectByName('env-ground');
const rim = () => scene.getObjectByName('env-ground-rim');
beforeEach(() => {
	environmentRestore(null);
	globalScene.set((scene = new THREE.Scene()));
});

describe('how much of the ground is left', () => {
	it('all where it starts, none before the edge, never more further out', () => {
		expect(groundLeft(0.25, 0.25)).toBe(1);
		expect(groundLeft(0.93, 0.25)).toBe(0);
		expect(groundLeft(1, 0.25)).toBe(0);
		let last = 1;
		for (let q = 0.25; q <= 1; q += 0.01) {
			const now = groundLeft(q, 0.25);
			expect(now).toBeLessThanOrEqual(last);
			last = now;
		}
	});
});

describe('ground.fade', () => {
	it('is 1 when absent or not a number, and stays from 0 to 1', () => {
		expect(skyGroundOf({ ground: { color: '#123456' } }).fade).toBe(1);
		expect(skyGroundOf({ ground: { color: '#123456', fade: 'x' } }).fade).toBe(1);
		expect(skyGroundOf({ ground: { color: '#123456', fade: 7 } }).fade).toBe(1);
		expect(skyGroundOf({ ground: { color: '#123456', fade: -7 } }).fade).toBe(0);
	});
	it('goes through the payload check', () => {
		expect(sanitizePayload(look({ color: '#123456', fade: 0.4 })).ground).toEqual({ color: '#123456', fade: 0.4 });
	});
	it('the disc inside stays solid and ends where the ring starts; the ring is see-through and marked for Cinematic', () => {
		applyCustomPreset(look({ color: '#6d7f45' }));
		applyEnvironment();
		expect(disc().material.transparent).toBe(false);
		expect(disc().scale.x).toBeCloseTo(50);
		expect(rim().visible).toBe(true);
		expect(rim().scale.x).toBeCloseTo(200);
		expect(rim().material.transparent).toBe(true);
		expect(rim().material.userData.groundRim).toBe(true); // or Cinematic shades a ground nobody sees: a faint arc in the sky
		expect(rim().material.color.getHexString()).toBe('6d7f45');
		const { position, color } = rim().geometry.attributes;
		const at = (i) => Math.hypot(position.getX(i), position.getY(i));
		expect(at(0)).toBeCloseTo(0.25);
		expect(color.getW(0)).toBe(1);
		expect(at(position.count - 1)).toBeCloseTo(1);
		expect(color.getW(position.count - 1)).toBe(0);
	});
	it('0 = the whole disc as it was, and it comes back', () => {
		applyCustomPreset(look({ color: '#6d7f45', roughness: 0.9 }));
		editRigComponent('ground', { fade: 0 });
		applyEnvironment();
		expect(get(environment).customPreset.ground).toEqual({ color: '#6d7f45', roughness: 0.9, fade: 0 });
		expect(disc().scale.x).toBeCloseTo(200);
		expect(rim()?.visible ?? false).toBe(false);
		editRigComponent('ground', { fade: 0.5 });
		applyEnvironment();
		expect(rim().visible).toBe(true);
		expect(disc().scale.x).toBeCloseTo(125);
	});
	it('no ground, no ring', () => {
		applyCustomPreset(look({ color: '#6d7f45' }));
		applyCustomPreset(look(undefined));
		applyEnvironment();
		expect(disc().visible).toBe(false);
		expect(rim().visible).toBe(false);
	});
});
