// @ts-nocheck
// Wet hair goes over to other locks (hairStrands.js lockThem). What it goes over to is gathered as the head grows or between pictures, never in the picture that gets wet.
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { growHair, gathers } from '../../src/lib/hair/hairStrands.js';
import { hairOf, HAIR_STYLES } from '../../src/lib/hair/hairCore.js';

const water = vi.hoisted(() => ({ much: 0 }));
vi.mock('../../src/lib/weather/wetGate.js', async (real) => {
	const m = await real();
	return { ...m, soaked: (o, dry) => (water.much ? { ...m.soaked(o, dry), gravity: 0.6 * water.much } : m.soaked(o, dry)) };
});
const NAMES = ['aRoot', 'aLock', 'aGuide', 'aBlend', 'aRand'];
const own = (h) => Object.fromEntries(NAMES.map((k) => [k, h.mesh.geometry.attributes[k].array.slice()]));
/** heads of a style and a picture of all of them */
function headsOf(name, many = 1, tier = 'pc', extra = {}) {
	water.much = 0;
	const before = gathers.count;
	const heads = Array.from({ length: many }, () => {
		const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 64, 48), new THREE.MeshStandardMaterial());
		m.updateMatrixWorld(true);
		return growHair(m, m, hairOf({ ...HAIR_STYLES.find((s) => s.value === name).hair, color: '#402010', ...extra }), tier, many);
	});
	const cam = new THREE.PerspectiveCamera();
	cam.position.set(0, 0, 3);
	cam.updateMatrixWorld(true);
	const info = { render: { frame: 0 } };
	let at = performance.now() + 1000;
	const draw = () => {
		at += 20;
		info.render.frame++;
		const clock = vi.spyOn(performance, 'now').mockImplementation(() => at);
		for (const h of heads) h.mesh.onBeforeRender({ info, getRenderTarget: () => null, getDrawingBufferSize: (v) => v.set(1920, 1080) }, null, cam);
		clock.mockRestore();
	};
	const pictures = (k, much = water.much) => {
		water.much = much;
		for (let i = 0; i < k; i++) draw();
	};
	return { heads, draw, pictures, grown: gathers.count - before, end: () => heads.forEach((h) => h.dispose()) };
}
/** how many places its hairs gather to */
const middles = (h) => {
	const lock = h.mesh.geometry.attributes.aLock.array;
	return Array.from({ length: h.debug().strands }, (_, i) => i).filter((i) => !lock[i * 4] && !lock[i * 4 + 1] && !lock[i * 4 + 2]).length;
};

describe('the locks of hair that gets wet', () => {
	it.each(['bob', 'long'])('%s: gathered once, as it grows, and not again while it gets wet and dries', (name) => {
		const t = headsOf(name);
		expect(t.grown).toBe(1);
		const [h] = t.heads, dry = own(h), halves = middles(h), count = gathers.count;
		t.pictures(5);
		for (let i = 1; i <= 40; i++) t.pictures(1, i / 40);
		t.pictures(20);
		expect(gathers.count).toBe(count);
		const wet = own(h);
		expect(wet.aLock).not.toEqual(dry.aLock);
		expect(middles(h)).toBeLessThan(halves); // the whole locks again
		for (const k of ['aGuide', 'aBlend', 'aRand']) expect(wet[k]).toEqual(dry[k]);
		t.pictures(400, 0);
		expect(h.debug().wet).toBe(0);
		expect(gathers.count).toBe(count);
		expect(own(h)).toEqual(dry);
		t.end();
	}, 60000);
	it.each(['pc', 'phone'])('curls on a %s: the straight locks they are drawn into come a slice at a time while it is dry', (tier) => {
		const t = headsOf('curly', 1, tier);
		expect(t.grown).toBe(1);
		const dry = own(t.heads[0]);
		t.pictures(400);
		const count = gathers.count;
		for (let i = 1; i <= 40; i++) t.pictures(1, i / 40);
		t.pictures(20);
		expect(gathers.count).toBe(count);
		expect(own(t.heads[0]).aLock).not.toEqual(dry.aLock);
		t.end();
	}, 60000);
	it.each(['long', 'curly'])('%s on a phone: soaked it hangs in half as many locks as straight hair does dry, and dries back', (name) => {
		// (a phone grows twice the hairs for its fine head; in twice the locks wet curls were thin and crossed each other)
		const straight = headsOf(name, 1, 'phone', { curl: 0 }), each = (h) => middles(h) / h.debug().strands, many = each(straight.heads[0]); // (for each hair: curls are fewer)
		straight.end();
		const t = headsOf(name, 1, 'phone'), [h] = t.heads, dry = own(h);
		t.pictures(1200);
		const count = gathers.count;
		for (let i = 1; i <= 40; i++) t.pictures(1, i / 40);
		t.pictures(20);
		expect(gathers.count).toBe(count);
		expect(each(h) / many).toBeGreaterThan(0.45);
		expect(each(h) / many).toBeLessThan(0.55);
		t.pictures(600, 0);
		expect(h.debug().wet).toBe(0);
		expect(own(h)).toEqual(dry);
		t.end();
	}, 60000);
	it('no two heads change their locks in one picture, and all of them do', () => {
		const t = headsOf('bob', 3);
		t.pictures(5);
		const versions = () => t.heads.map((h) => h.mesh.geometry.attributes.aLock.version);
		let last = versions();
		const first = last;
		for (let i = 1; i <= 90; i++) {
			t.pictures(1, Math.min(1, i / 40));
			const now = versions();
			expect(now.filter((v, k) => v !== last[k]).length).toBeLessThanOrEqual(1);
			last = now;
		}
		expect(last.every((v, k) => v > first[k])).toBe(true);
		expect(own(t.heads[1])).toEqual(own(t.heads[0]));
		expect(own(t.heads[2])).toEqual(own(t.heads[0]));
		t.end();
	}, 60000);
});
