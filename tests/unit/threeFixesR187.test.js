// @ts-nocheck
// 2.0 FORM-22: saves carry the fields three r187 writes (1.94 to 1.99 stripped them to keep r186 bytes, for r186
// peers and builds; protocol 2 refuses those). What stays true: a file written by an r186 build still loads.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { buildR187Probe } from './r187ProbeScene.js';

// written by three 0.186.1 (v1.93.0's node_modules) from the same probe scene
const R186 = readFileSync(new URL('./fixtures/r186-probe-scene.json', import.meta.url), 'utf8').trim();

describe('threeFixes: r187 fields are written, r186 files still load', () => {
	it('a save holds what three writes: no strip', async () => {
		await import('../../src/lib/threeFixes.js');
		const s = JSON.stringify(buildR187Probe(THREE));
		expect(s).not.toBe(R186);
		expect(s).toContain('"diffuseRoughness":0');
		expect(s).toContain('"mipmapsAutoUpdate":true');
		expect(s).toContain('"mapType":');
		expect(s).toContain('"iridescenceThicknessMinimum":');
		expect(s).toContain('"iridescenceThicknessMaximum":');
		expect(s).not.toContain('"iridescenceThicknessRange"');
		expect(new THREE.Sprite().toJSON().object.center).toEqual([0.5, 0.5]);
	});

	it('the load schema takes every field of a 2.0 save, and it reads back', async () => {
		await import('../../src/lib/threeFixes.js');
		const { validateObjectJson } = await import('../../src/lib/sceneSchema.js');
		const kid = JSON.parse(JSON.stringify(buildR187Probe(THREE)));
		const checked = validateObjectJson({ ...kid, object: { type: 'Group', uuid: 's', children: kid.object.children } });
		expect(checked.dropped).toEqual([]);
		const back = await new THREE.ObjectLoader().parseAsync(kid);
		const m = back.children[0].material;
		expect([m.iridescenceThicknessMinimum, m.iridescenceThicknessMaximum]).toEqual([120, 380]);
		expect(m.diffuseRoughness).toBe(0);
	});

	it('a file an r186 build wrote loads: the film range becomes the pair, the schema drops nothing', async () => {
		await import('../../src/lib/threeFixes.js');
		const { validateObjectJson } = await import('../../src/lib/sceneSchema.js');
		const kid = JSON.parse(R186);
		expect(validateObjectJson({ ...kid, object: { type: 'Group', uuid: 's', children: kid.object.children } }).dropped).toEqual([]);
		const back = await new THREE.ObjectLoader().parseAsync(JSON.parse(R186));
		const m = back.children[0].material;
		expect([m.iridescenceThicknessMinimum, m.iridescenceThicknessMaximum]).toEqual([120, 380]);
		// and saved again it is a 2.0 save
		expect(JSON.stringify(back.toJSON())).toContain('"iridescenceThicknessMinimum":120');
	});
});
