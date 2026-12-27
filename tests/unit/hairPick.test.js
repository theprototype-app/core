// The brush that colours hair in the viewport: what of the hair is under it, and what it keeps of a person's settings.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { brushOf, fieldOf, hairUnder, strokeOf } from '../../src/lib/hair/hairPick.js';
import { START, TOOLS } from '../../src/lib/hair/hairToolsLayout.js';
import { POINTS } from '../../src/lib/hair/strandsCore.js';

const view = { width: 1000, height: 800 };
const camera = new THREE.PerspectiveCamera(40, view.width / view.height, 0.1, 50);
camera.position.set(0, 0, 4);
camera.updateMatrixWorld(true);
/** guides that hang straight down from these roots, a metre long */
const hang = (/** @type {number[][]} */ roots) => Float32Array.from(roots.flatMap(([x, y, z]) => Array.from({ length: POINTS }, (_, k) => [x, y - k / (POINTS - 1), z]).flat()));
const head = (/** @type {any} */ o) => ({ ways: new THREE.Matrix4(), tall: 1, cover: 0.5, guides: null, points: POINTS, hit: null, ...o });
/** where a point of the world is on the screen */
const on = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => {
	const p = new THREE.Vector3(x, y, z).project(camera);
	return /** @type {[number, number]} */ ([(p.x / 2 + 0.5) * view.width, (0.5 - p.y / 2) * view.height]);
};

describe('hair under the brush', () => {
	const guides = hang([[0.3, 0.4, 0.5], [-0.3, 0.4, 0.5], [0.3, 0.4, -0.5]]);

	it('takes the guide under it, and how far down it is touched', () => {
		const spot = hairUnder([head({ guides })], camera, view, ...on(0.3, 0.4 - 8 / 11, 0.5), 20, 0.5);
		expect(spot?.places).toHaveLength(1);
		expect(spot?.places[0][0].map((v) => +v.toFixed(3))).toEqual([0.3, 0.4, 0.5]);
		expect(spot?.places[0][1]).toBeCloseTo(8 / 11, 3);
	});

	it('leaves the hair behind the head alone', () => {
		const [x, y] = on(0.3, 0, -0.5);
		const back = head({ guides: hang([[0.3, 0.4, -0.5]]) });
		expect(hairUnder([back], camera, view, x, y, 20, 0.5)?.places).toHaveLength(1);
		expect(hairUnder([{ ...back, hit: new THREE.Vector3(0.25, 0, 0.4) }], camera, view, x, y, 20, 0.5)).toBeNull();
		// a wide brush over both sides: the near one
		const both = hairUnder([head({ guides })], camera, view, ...on(0.3, 0, 0.5), 90, 0.5);
		expect(both?.places.every(([way]) => way[2] > 0)).toBe(true);
	});

	it('beside the hair there is nothing', () => {
		expect(hairUnder([head({ guides })], camera, view, 20, 20, 46, 0.5)).toBeNull();
	});

	it('a small brush between two guides takes the nearest', () => {
		const [x, y] = on(0.3, 0, 0.5);
		expect(hairUnder([head({ guides })], camera, view, x + 15, y, 8, 0.5)?.places).toHaveLength(1);
	});

	it('is as wide as it looks, near and far', () => {
		const far = camera.clone();
		far.position.z = 8;
		far.updateMatrixWorld(true);
		const near = hairUnder([head({ guides })], camera, view, ...on(0.3, 0, 0.5), 60, 0.5);
		const p = new THREE.Vector3(0.3, 0, 0.5).project(far);
		const away = hairUnder([head({ guides })], far, view, (p.x / 2 + 0.5) * view.width, (0.5 - p.y / 2) * view.height, 60, 0.5);
		expect(away && near && away.long / near.long).toBeCloseTo(7.5 / 3.5, 2);
	});

	it('without strands the surface is painted, down to where hair grows', () => {
		const top = hairUnder([head({ hit: new THREE.Vector3(0, 0.4, 0.3) })], camera, view, 500, 300, 46, 0.5);
		expect(top?.places).toHaveLength(1);
		expect(top?.places[0][1]).toBeCloseTo(0.2, 5);
		expect(hairUnder([head({ hit: new THREE.Vector3(0, -0.3, 0.3) })], camera, view, 500, 500, 46, 0.5)).toBeNull();
	});
});

describe('the brush settings', () => {
	it('start as the layout says', () => {
		const b = brushOf(null);
		expect(b).toMatchObject({ tool: START.tool, where: 'here', many: 1, strength: 70, mirror: true });
		expect(b.sizes).toEqual(Object.fromEntries(TOOLS.map((t) => [t.value, t.size])));
	});
	it('survive anything that was kept', () => {
		for (const raw of [{ tool: 'glue', many: 9, strength: 'x', colours: ['red', 5], sizes: { colour: 1e9 } }, [], 'x', 7]) {
			const b = brushOf(raw);
			expect(TOOLS.some((t) => t.value === b.tool)).toBe(true);
			expect(b.many).toBeLessThanOrEqual(3);
			expect(b.colours.every((c) => /^#[0-9a-f]{6}$/.test(c))).toBe(true);
			expect(b.sizes.colour).toBeLessThanOrEqual(90);
		}
	});
	it('two colours take the whole hair, one takes what was chosen', () => {
		expect(strokeOf({ ...brushOf(null), many: 2 })).toMatchObject({ where: 'whole', colours: START.colours.slice(0, 2) });
		expect(strokeOf(brushOf(null))).toMatchObject({ where: 'here', colour: START.colours[0], strength: 0.7, erase: false });
		expect(strokeOf({ ...brushOf(null), many: 2, tool: 'off', where: 'tips' })).toMatchObject({ where: 'tips', erase: true });
	});
	it('glitter has a colour, a map and a Take off of its own', () => {
		const b = { ...brushOf(null), many: 2, tool: 'glitter', where: 'tips' };
		expect(strokeOf(b)).toMatchObject({ where: 'tips', colour: START.glitter, erase: false });
		expect(strokeOf({ ...b, wipe: true }).erase).toBe(true);
		expect(strokeOf({ ...b, tool: 'colour', wipe: true }).erase).toBe(false);
		expect([fieldOf(b), fieldOf(brushOf(null))]).toEqual(['glitter', 'map']);
	});
});
