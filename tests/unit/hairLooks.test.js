// @ts-nocheck: plain fixtures
// The ready hair colours: every look of the library can be worn, by a tap or by its name, and leaves nothing of the colours before it.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
vi.mock('$lib/geometries.svelte', () => ({}));
const steps = [];
vi.mock('../../src/lib/history', () => ({ recordEntry: (e) => steps.push(e) }));
import { colourAt, readMap } from '../../src/lib/hair/hairMap.js';
import { MAP_MOST } from '../../src/lib/hair/hairCore.js';
const file = JSON.parse(readFileSync('static/library/hair-looks/looks.json', 'utf8'));

let head, looks, answers, objectsGroup, setObjectHair, colourHair;
beforeEach(async () => {
	vi.resetModules();
	answers = [];
	vi.stubGlobal('fetch', vi.fn(async () => answers.shift() ?? { ok: true, json: async () => file }));
	// a list nobody asked for yet, with the stores it writes to
	looks = await import('../../src/lib/hair/hairLooks.js');
	({ objectsGroup } = await import('../../src/stores/sceneStore'));
	({ setObjectHair } = await import('../../src/lib/hair/hairActions.js'));
	({ colourHair } = await import('../../src/lib/hair/hairMapActions.js'));
	head = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshStandardMaterial());
	const group = new THREE.Group();
	group.add(head);
	objectsGroup.set(group);
	setObjectHair(head.uuid, { style: 'long' });
	steps.length = 0;
});
afterEach(() => (vi.unstubAllGlobals(), objectsGroup.set(null)));
const map = () => head.userData.hair?.map;

describe('the library', () => {
	it('has looks that can all be worn, under names of their own', () => {
		const list = looks.looksIn(file);
		expect(list.length).toBe(file.looks.length);
		expect(list.length).toBeGreaterThanOrEqual(4);
		expect(new Set(list.map((l) => l.id)).size).toBe(list.length);
		for (const l of list) {
			expect(looks.wearLook(head.uuid, l), l.id).toBe(true);
			expect(map().length, l.id).toBeLessThan(MAP_MOST / 2);
			// the picture shows the whole head coloured, so it has to be, whatever colour the hair had
			for (const way of [[0, 1, 0], [0.8, 0.2, 0], [-0.8, 0.2, 0], [0, 0, -1], [0, 0.5, 1]]) expect(colourAt(readMap(map()), way, 0.5)[3], l.id).toBeGreaterThan(240);
		}
	});
	it('leaves out what is no look, and keeps the row of the others on the sheet', () => {
		const list = looks.looksIn({ looks: [{ id: 'a', label: 'A', colours: 'elbows #112233' }, null, { id: 'b', label: 'B', colours: 'none' }, { id: 'c', label: 'C', colours: 'tips #112233' }] });
		expect(list.map((l) => [l.id, l.row])).toEqual([['c', 3]]);
		expect(looks.looksIn('x')).toEqual([]);
	});
});

describe('a look', () => {
	it('takes the place of the colours before it, in one undo step', async () => {
		expect(await looks.wearNamed(head.uuid, 'galaxy')).toBe('');
		const clean = map();
		colourHair(head.uuid, [{ region: 'left', colour: '#00ff00' }]);
		steps.length = 0;
		expect(await looks.wearNamed(head.uuid, ' Galaxy ')).toBe('');
		expect(map()).toBe(clean);
		expect(steps.length).toBe(1);
	});
	it('has highlights as wide as it says, medium if it does not', () => {
		const colours = 'all #4a3222; highlights #bd8a60 26%';
		looks.wearLook(head.uuid, { id: 'a', label: 'A', colours, width: 'wide', row: 0 });
		expect(readMap(map()).wide).toBe(2);
		expect(steps.length).toBe(1);
		looks.wearLook(head.uuid, { id: 'b', label: 'B', colours, row: 0 });
		expect(readMap(map()).wide).toBe(1);
	});
	it('by a name there is not tells the names; without hair it says so', async () => {
		expect(await looks.wearNamed(head.uuid, 'beige')).toMatch(/no look "beige": one of .*mermaid/);
		expect(await looks.wearNamed(head.uuid, 'black cherry')).toBe('');
		setObjectHair(head.uuid, null);
		expect(await looks.wearNamed(head.uuid, 'galaxy')).toMatch(/no hair/);
	});
	it('asks for the list again after it could not be had', async () => {
		answers.push({ ok: false, status: 503 });
		expect(await looks.wearNamed(head.uuid, 'galaxy')).toMatch(/cannot be loaded/);
		expect(await looks.wearNamed(head.uuid, 'galaxy')).toBe('');
	});
});
