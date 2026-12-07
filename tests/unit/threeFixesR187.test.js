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

// fable-read-864: one row per field r187's toJSON added. A default is left out (set on purpose or
// not: the reader's default is the same value), anything else is written, passes the load schema
// with nothing dropped, and comes back from ObjectLoader as the value that was saved.
// Two things three itself changes on every load, on r186 as well, that are not what this file is
// about, so the save-again comparisons level them: the reflectivity <-> ior pair drifts in the
// last digits (0.5 comes back 0.49999999999999983), and an image source and a light's target
// outside the tree get fresh uuids (every uuid is numbered by first appearance here).
const steady = (/** @type {string} */ text) => {
	const ids = new Map();
	return text
		.replace(/"reflectivity":([0-9.e-]+)/g, (_, n) => `"reflectivity":${Number(n).toFixed(9)}`)
		.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (u) => ids.get(u) ?? (ids.set(u, 'u' + ids.size), ids.get(u)));
};

describe('threeFixes r187: every new field, default and set', () => {
	const tex = () => new THREE.DataTexture(new Uint8Array(16), 2, 2);
	/** save -> JSON text -> load schema -> ObjectLoader; @param {any} root */
	async function trip(root) {
		await import('../../src/lib/threeFixes.js');
		const { validateObjectJson } = await import('../../src/lib/sceneSchema.js');
		const text = JSON.stringify(root.toJSON());
		const checked = validateObjectJson(JSON.parse(text));
		const back = await new THREE.ObjectLoader().parseAsync(checked.json);
		return { text: steady(text), json: JSON.parse(text), dropped: checked.dropped, ok: checked.ok, back, again: steady(JSON.stringify(back.toJSON())) };
	}
	const group = (...kids) => new THREE.Group().add(...kids);
	const box = (m) => new THREE.Mesh(new THREE.BoxGeometry(), m);
	const sun = () => Object.assign(new THREE.DirectionalLight(), { castShadow: true });

	it('diffuseRoughness: 0 set on purpose is left out and reads back 0', async () => {
		const m = new THREE.MeshPhysicalMaterial();
		m.diffuseRoughness = 0;
		const t = await trip(group(box(m)));
		expect('diffuseRoughness' in t.json.materials[0]).toBe(false);
		expect(t.dropped).toEqual([]);
		expect(t.back.children[0].material.diffuseRoughness).toBe(0);
		expect(t.again).toBe(t.text);
	});

	it('diffuseRoughness: a set value is written and reads back', async () => {
		const t = await trip(group(box(new THREE.MeshPhysicalMaterial({ diffuseRoughness: 0.4 }))));
		expect(t.json.materials[0].diffuseRoughness).toBe(0.4);
		expect(t.dropped).toEqual([]);
		expect(t.back.children[0].material.diffuseRoughness).toBe(0.4);
		expect(t.again).toBe(t.text);
	});

	it('diffuseRoughness: 0 beside a diffuseRoughnessMap stays written, the map comes back', async () => {
		const t = await trip(group(box(new THREE.MeshPhysicalMaterial({ diffuseRoughness: 0, diffuseRoughnessMap: tex() }))));
		expect(t.json.materials[0].diffuseRoughness).toBe(0);
		expect(t.dropped).toEqual([]);
		const m = t.back.children[0].material;
		expect(m.diffuseRoughness).toBe(0);
		expect(m.diffuseRoughnessMap?.isTexture).toBe(true);
		expect(t.again).toBe(t.text);
	});

	it('film thickness: one Range array in r186\u2019s key position, any pair reads back', async () => {
		for (const pair of [[100, 400], [50, 900], [0, 0]]) {
			const m = new THREE.MeshPhysicalMaterial({ iridescence: 1 });
			[m.iridescenceThicknessMinimum, m.iridescenceThicknessMaximum] = pair;
			const t = await trip(group(box(m)));
			const keys = Object.keys(t.json.materials[0]);
			expect(t.json.materials[0].iridescenceThicknessRange).toEqual(pair);
			expect(keys[keys.indexOf('iridescenceThicknessRange') - 1]).toBe('iridescenceIOR');
			expect(keys.filter((k) => /iridescenceThickness(Min|Max)imum/.test(k))).toEqual([]);
			expect(t.dropped).toEqual([]);
			const b = t.back.children[0].material;
			expect([b.iridescenceThicknessMinimum, b.iridescenceThicknessMaximum]).toEqual(pair);
			expect(t.again).toBe(t.text);
		}
	});

	it('mipmapsAutoUpdate: true set on purpose is left out, false is written and reads back', async () => {
		const on = tex();
		on.mipmapsAutoUpdate = true;
		const off = tex();
		off.mipmapsAutoUpdate = false;
		const t = await trip(group(box(new THREE.MeshStandardMaterial({ map: on, roughnessMap: off }))));
		const saved = Object.fromEntries(t.json.textures.map((x) => [x.uuid, x]));
		expect('mipmapsAutoUpdate' in saved[on.uuid]).toBe(false);
		expect(saved[off.uuid].mipmapsAutoUpdate).toBe(false);
		expect(t.dropped).toEqual([]);
		const m = t.back.children[0].material;
		expect(m.map.mipmapsAutoUpdate).toBe(true);
		expect(m.roughnessMap.mipmapsAutoUpdate).toBe(false);
		expect(t.again).toBe(t.text);
	});

	it('shadow mapType: the byte default set on purpose is left out, a float map is written and reads back', async () => {
		const plain = sun();
		plain.shadow.mapType = THREE.UnsignedByteType;
		const float = sun();
		float.shadow.mapType = THREE.FloatType;
		const spot = Object.assign(new THREE.SpotLight(), { castShadow: true });
		spot.shadow.mapType = THREE.HalfFloatType;
		const point = Object.assign(new THREE.PointLight(), { castShadow: true });
		const t = await trip(group(plain, float, spot, point));
		const [a, b, c, d] = t.json.object.children.map((x) => x.shadow);
		expect('mapType' in a).toBe(false);
		expect(b.mapType).toBe(THREE.FloatType);
		expect(c.mapType).toBe(THREE.HalfFloatType);
		expect('mapType' in d).toBe(false);
		expect(t.dropped).toEqual([]);
		expect(t.back.children.map((x) => x.shadow.mapType)).toEqual([THREE.UnsignedByteType, THREE.FloatType, THREE.HalfFloatType, THREE.UnsignedByteType]);
		expect(t.again).toBe(t.text);
	});

	it('Sprite center: the middle is left out (r186 wrote none), a moved anchor is written and reads back', async () => {
		const mid = new THREE.Sprite(new THREE.SpriteMaterial());
		const moved = new THREE.Sprite(new THREE.SpriteMaterial());
		moved.center.set(0.1, 0.9);
		const t = await trip(group(mid, moved));
		expect('center' in t.json.object.children[0]).toBe(false);
		expect(t.json.object.children[1].center).toEqual([0.1, 0.9]);
		expect(t.dropped).toEqual([]);
		expect(t.back.children[0].center.toArray()).toEqual([0.5, 0.5]);
		expect(t.back.children[1].center.toArray()).toEqual([0.1, 0.9]);
		expect(t.again).toBe(t.text);
	});

	it('an r186 file loads on r187 and saves again as the same bytes', async () => {
		await import('../../src/lib/threeFixes.js');
		const { validateObjectJson } = await import('../../src/lib/sceneSchema.js');
		const back = await new THREE.ObjectLoader().parseAsync(JSON.parse(R186));
		const again = back.toJSON();
		// the probe file was written without threeFixes' older attenuationDistance rule: same here
		for (const x of again.materials) delete x.attenuationDistance;
		// the probe's fixed ids for the image source ('src') and the light target ('lt') are the two
		// three makes afresh on load
		expect(steady(JSON.stringify(again))).toBe(steady(R186).replaceAll('"src"', '"u0"').replaceAll('"lt"', '"u1"'));
		// and the load schema takes every field of it
		const kid = JSON.parse(R186);
		const checked = validateObjectJson({ ...kid, object: { type: 'Group', uuid: 's', children: kid.object.children } });
		expect(checked.dropped).toEqual([]);
	});
});
