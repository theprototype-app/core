// @ts-nocheck
// r187-reds: a scene saved on three r187 is the same bytes as on r186 (threeFixes leaves out
// r187's new fields while they hold their defaults; a value someone set is kept).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { buildR187Probe } from './r187ProbeScene.js';

// written by three 0.186.1 (v1.93.0's node_modules) from the same probe scene
const R186 = readFileSync(new URL('./fixtures/r186-probe-scene.json', import.meta.url), 'utf8').trim();

describe('threeFixes r187 byte stability', () => {
	it('COUNTERFACTUAL: three r187 alone writes different bytes', () => {
		const s = JSON.stringify(buildR187Probe(THREE));
		expect(s).not.toBe(R186);
		expect(s).toContain('"diffuseRoughness":0');
		expect(s).toContain('"mipmapsAutoUpdate":true');
		expect(s).toContain('"mapType":');
	});

	it('with threeFixes: the exact bytes r186 wrote', async () => {
		await import('../../src/lib/threeFixes.js');
		expect(JSON.stringify(buildR187Probe(THREE))).toBe(R186);
	});

	it('the file reads back with the film range, and a set diffuseRoughness is kept', async () => {
		await import('../../src/lib/threeFixes.js');
		const back = await new THREE.ObjectLoader().parseAsync(JSON.parse(R186));
		const m = back.children[0].material;
		expect([m.iridescenceThicknessMinimum, m.iridescenceThicknessMaximum]).toEqual([120, 380]);
		expect(m.diffuseRoughness).toBe(0);
		expect(back.children[0].material.map.mipmapsAutoUpdate).toBe(true);
		expect(back.children[1].shadow.mapType).toBe(THREE.UnsignedByteType);
		const set = buildR187Probe(THREE, { diffuseRoughness: 0.4 });
		expect(set.materials[0].diffuseRoughness).toBe(0.4);
	});
});
