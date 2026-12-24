// @ts-nocheck: plain fixtures
// What long hair may cost: a record over a whole building, a slider being dragged, a mesh that breaks, a head far away.
import { REDUCED_LAYER } from '../../src/lib/overloadGuard.js';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';
vi.mock('$lib/geometries.svelte', () => ({}));
import { scanHair, strandsDebug, strandsHere, strandsNote } from '../../src/lib/hair/hairRuntime.js';
import { growHair, HEADS } from '../../src/lib/hair/hairStrands.js';
import { deformSpecsOf } from '../../src/lib/vertexDeform.js';
import { hairOf } from '../../src/lib/hair/hairCore.js';
import { isContentRoot } from '../../src/lib/cleanView.js';
import { globalScene } from '../../src/stores/sceneStore';

const ball = (r = 0.5) => new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), new THREE.MeshStandardMaterial());
const hairs = (scene) => scene.children.filter((c) => c.name === 'hair-strands');
let scene, root;
beforeEach(() => {
	vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
	scene = new THREE.Scene();
	root = new THREE.Group();
	scene.add(root);
	globalScene.set(scene);
});
afterEach(() => {
	scanHair(null);
	globalScene.set(null);
	vi.useRealTimers();
	vi.restoreAllMocks();
});
const scan = (times = 1) => {
	for (let i = 0; i < times; i++) {
		scene.updateMatrixWorld(true);
		scanHair(root);
	}
};

describe('a screen full of hair', () => {
	it('grows one head a look, and never more than the cap', () => {
		root.userData.hair = { length: 1, density: 0 };
		for (let i = 0; i < 12; i++) root.add(ball());
		scan();
		expect(hairs(scene).length).toBe(1);
		scan(20);
		expect(Object.values(HEADS)).toContain(hairs(scene).length);
		expect(hairs(scene).length).toBeLessThan(12);
	});
	it('a shape that is replaced again and again grows hair now and then, and ends with the last one', () => {
		const m = ball();
		root.add(m);
		m.userData.hair = { length: 1, density: 0 };
		scan();
		const seen = new Set(hairs(scene));
		for (let i = 0; i < 60; i++) {
			m.geometry = new THREE.SphereGeometry(0.5 + i * 0.001, 10, 8);
			scan();
			for (const h of hairs(scene)) seen.add(h);
			expect(hairs(scene).length).toBe(1); // what is there stays till then
			vi.advanceTimersByTime(16);
		}
		expect(seen.size).toBeGreaterThan(1);
		expect(seen.size).toBeLessThan(6);
		const [before] = hairs(scene);
		m.geometry = new THREE.SphereGeometry(0.8, 10, 8);
		scan();
		vi.advanceTimersByTime(1000);
		scan();
		expect(hairs(scene)[0]).not.toBe(before);
	});
	it('a head without strands of its own is lit as hair, not as a scalp under it', () => {
		root.userData.hair = { length: 1, density: 0 };
		for (let i = 0; i < 8; i++) root.add(ball());
		scan(20);
		const bare = root.children.map((m) => deformSpecsOf(m).find((s) => s.uniforms.hrBare).uniforms.hrBare.value);
		expect(bare.filter((v) => v === 0).length).toBe(hairs(scene).length);
		expect(bare.filter((v) => v === 1).length).toBe(8 - hairs(scene).length);
	});
	it('a headset grows none', () => {
		expect(HEADS.quest).toBe(0);
	});
	it('a dragged shape waits for quiet, length and a softer or firmer hold never grow it anew', () => {
		const m = ball();
		root.add(m);
		m.userData.hair = { length: 1, density: 0 };
		scan();
		const [first] = hairs(scene);
		m.userData.hair = { length: 2, density: 0, hold: 0.7 };
		scan(3);
		vi.advanceTimersByTime(1000);
		scan(2);
		expect(hairs(scene)).toEqual([first]);
		for (let i = 1; i < 6; i++) {
			m.userData.hair = { length: 2, density: 0, cover: 0.6 + i * 0.05 };
			scan();
			vi.advanceTimersByTime(150);
		}
		expect(hairs(scene)).toEqual([first]);
		vi.advanceTimersByTime(400);
		scan();
		expect(hairs(scene).length).toBe(1);
		expect(hairs(scene)[0]).not.toBe(first);
	});
	it('hair firm enough to stand in points is grown once more, when the slider rests', () => {
		const m = ball();
		root.add(m);
		m.userData.hair = { length: 1, density: 0, hold: 0.7 };
		scan();
		const [first] = hairs(scene);
		for (const hold of [0.82, 0.9, 1]) {
			m.userData.hair = { length: 1, density: 0, hold };
			scan();
			if (hold === 0.82) expect(hairs(scene)).toEqual([first]);
			vi.advanceTimersByTime(150);
		}
		vi.advanceTimersByTime(400);
		scan();
		const [second] = hairs(scene);
		expect(second).not.toBe(first);
		m.userData.hair = { length: 1, density: 0, hold: 0.85 };
		scan();
		vi.advanceTimersByTime(1000);
		scan();
		expect(hairs(scene)).toEqual([second]);
	});
	it('one that cannot grow leaves the others alone and is not tried for ever', () => {
		const log = vi.spyOn(console, 'log').mockImplementation(() => {});
		const [bad, good] = [ball(), ball()];
		bad.userData.hair = good.userData.hair = { length: 1, density: 0 };
		bad.geometry.attributes.normal.getComponent = () => {
			throw new Error('no');
		};
		root.add(good, bad);
		scan(8);
		expect(hairs(scene).length).toBe(1);
		expect(log).toHaveBeenCalledTimes(1);
	});
	it('a head that starts at no size grows when it has one', () => {
		const m = ball();
		m.userData.hair = { length: 1, density: 0 };
		m.scale.setScalar(0);
		root.add(m);
		scan(2);
		expect(hairs(scene).length).toBe(0);
		m.scale.setScalar(1);
		scan();
		expect(hairs(scene).length).toBe(1);
	});
});

describe('one head, drawn', () => {
	const renderer = { getRenderTarget: () => ({ height: 500 }) };
	const camera = (x) => {
		const c = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
		c.position.set(x, 0, 4);
		c.updateMatrixWorld(true);
		return c;
	};
	const draw = (h, cam) => {
		vi.advanceTimersByTime(16);
		h.mesh.onBeforeRender(renderer, null, cam);
		const drawn = h.mesh.geometry.instanceCount;
		h.mesh.onAfterRender();
		return drawn;
	};
	it('far from the origin it is drawn, and only in the picture it is in', () => {
		const m = ball();
		m.position.x = 60;
		const h = growHair(m, m, hairOf({ length: 1, density: 0 }), 'quest', 1);
		expect(h.mesh.frustumCulled).toBe(false);
		expect(draw(h, camera(60))).toBeGreaterThan(0);
		expect(draw(h, camera(0))).toBe(0);
		m.visible = false;
		expect(draw(h, camera(60))).toBe(0);
		h.dispose();
	});
	it('put elsewhere, the hair comes along; a longer hair stays finite', () => {
		// two heads take the same quick step; then one is put 40 m on, in mid-swing
		const [m, twin] = [ball(), ball()];
		const [h, other] = [m, twin].map((x) => growHair(x, x, hairOf({ length: 1, density: 0 }), 'quest', 1));
		const both = (a, b) => {
			[m.position.x, twin.position.x] = [a, b];
			vi.advanceTimersByTime(16);
			h.mesh.onBeforeRender(renderer, null, camera(a));
			other.mesh.onBeforeRender(renderer, null, camera(b));
		};
		both(0, 0);
		both(1.2, 1.2);
		both(41.2, 1.2);
		expect(h.debug().tip[0] - other.debug().tip[0]).toBeCloseTo(40, 2);
		other.dispose();
		h.write(hairOf({ length: 3, density: 0 }));
		for (let i = 0; i < 60; i++) draw(h, camera(40));
		expect(h.debug().broken).toBe(0);
		h.dispose();
	});
	it('a head that turns in few, long frames does not fling its hair up', () => {
		const m = ball();
		const h = growHair(m, m, hairOf({ length: 1.7, density: 0, hold: 0.12 }), 'quest', 1);
		let top = 0;
		for (let i = 0; i < 40; i++) {
			m.rotation.y = i * 0.6;
			vi.advanceTimersByTime(300);
			h.mesh.onBeforeRender(renderer, null, camera(0));
			if (i > 3) top = Math.max(top, h.debug().high);
		}
		expect(top).toBeLessThan(0.62); // the head ends at 0.5
		h.dispose();
	});
	it('a head that broke takes its hair out of the picture, and gets it back whole', () => {
		const m = ball();
		const h = growHair(m, m, hairOf({ length: 1, density: 0 }), 'quest', 1);
		expect(draw(h, camera(0))).toBeGreaterThan(0);
		m.layers.mask = 0; // what breaking/breakRuntime.js does while the picture is drawn
		expect(draw(h, camera(0))).toBe(0);
		h.mesh.onAfterRender();
		expect(h.mesh.geometry.instanceCount).toBe(0); // no shadow of it either
		m.layers.mask = 1;
		expect(draw(h, camera(0))).toBeGreaterThan(0);
		h.dispose();
	});
	it('a head that a too full scene leaves out takes its hair along', () => {
		const m = ball();
		const h = growHair(m, m, hairOf({ length: 1, density: 0 }), 'quest', 1);
		expect(draw(h, camera(0))).toBeGreaterThan(0);
		m.layers.set(REDUCED_LAYER);
		expect(draw(h, camera(0))).toBe(0);
		h.mesh.onAfterRender();
		expect(h.mesh.geometry.instanceCount).toBe(0);
		m.layers.set(5); // any other layer is still a picture somewhere
		expect(draw(h, camera(0))).toBeGreaterThan(0);
		m.layers.mask = 1;
		expect(draw(h, camera(0))).toBeGreaterThan(0);
		h.dispose();
	});
	it('numbers that are none hide it, they do not stop the room', () => {
		const m = ball();
		const h = growHair(m, m, hairOf({ length: 1, density: 0 }), 'quest', 1);
		m.position.x = 1e39;
		expect(draw(h, camera(0))).toBe(0);
		m.position.x = 0;
		expect(draw(h, camera(0))).toBeGreaterThan(0);
		h.dispose();
		const n = ball();
		n.geometry.attributes.normal.array.fill(NaN);
		const g = growHair(n, n, hairOf({ length: 1, density: 0 }), 'quest', 1);
		if (g) for (let i = 0; i < 6; i++) draw(g, camera(0));
		expect(g?.debug().broken ?? 0).toBe(0);
		g?.dispose();
	});
	it('a scene picture keeps it', () => expect(isContentRoot({ name: 'hair-strands' }, new Set())).toBe(true));

	it('its shadow has its own hairs: the same whatever the picture before drew, in both renderers', () => {
		const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 24, 16), new THREE.MeshStandardMaterial());
		m.updateMatrixWorld(true);
		const h = growHair(m, m, hairOf({ length: 1, density: 0 }), 'quest', 1);
		const strands = h.mesh;
		const renderer = { getRenderTarget: () => ({ height: 600 }), getDrawingBufferSize: (v) => v.set(800, 600) };
		const from = (z) => {
			const c = new THREE.PerspectiveCamera(40, 4 / 3, 0.1, 200);
			c.position.set(0, 0, z);
			c.updateMatrixWorld(true);
			return c;
		};
		const now = () => [strands.geometry.instanceCount, strands.strandUniforms.hsView.value.x];
		const light = from(5);
		/** @param {boolean} calls does this renderer call onBeforeRender for a shadow too (WebGPU) */
		const shadow = (calls) => {
			strands.onBeforeShadow(renderer, strands, light, light);
			if (calls) strands.onBeforeRender(renderer, null, light);
			const own = now();
			if (calls) strands.onAfterRender(renderer, null, light);
			strands.onAfterShadow(renderer, strands, light, light);
			return own;
		};
		const pictures = [];
		const shadows = [];
		for (const z of [2, 100])
			for (const calls of [false, true]) {
				const c = from(z);
				strands.onBeforeRender(renderer, null, c);
				const was = now();
				shadows.push(shadow(calls)); // the Cinematic view draws it in between
				expect(now()).toEqual(was);
				strands.onAfterRender(renderer, null, c);
				shadows.push(shadow(calls));
				pictures.push(was[0]);
			}
		expect(pictures[0]).toBeGreaterThan(pictures[2]); // premise: from afar a picture has fewer
		for (const x of shadows) expect(x).toEqual(shadows[0]);
		expect(shadows[0][0]).toBeGreaterThan(0);
		// a shadow that failed on the way: the next picture is a whole one again
		const whole = () => {
			strands.onBeforeRender(renderer, null, from(2));
			const was = now();
			strands.onAfterRender(renderer, null, from(2));
			return was;
		};
		const before = whole();
		strands.onBeforeShadow(renderer, strands, from(2), light);
		expect(whole()).toEqual(before);
		m.visible = false;
		expect(shadow(false)[0]).toBe(0);
		h.dispose();
	});
});

describe('what this screen says about it', () => {
	const read = () => {
		let v;
		strandsHere.subscribe((x) => (v = x))();
		return v;
	};
	it('nothing while every head grows; over the limit, who does and who does not', () => {
		const most = HEADS.pc;
		const all = Array.from({ length: most }, () => ball());
		for (const o of all) {
			o.userData.hair = { length: 1, density: 0 };
			root.add(o);
		}
		scan();
		expect(strandsNote(root, all[0].uuid)).toBe('');
		const small = ball(0.2);
		small.userData.hair = { length: 1, density: 0 };
		root.add(small);
		scene.updateMatrixWorld(true);
		expect(strandsNote(root, small.uuid)).toBe(`Strands on ${most} heads at most on this device, this one shows the painted look`);
		expect(strandsNote(root, all[0].uuid)).toContain(`${most} of ${most + 1} heads`);
		expect(read()).toMatchObject({ asked: most + 1, most });
	});
	it('of heads as big the longer hair grows, also when the short one was there first', () => {
		const short = Array.from({ length: HEADS.pc }, () => ball());
		for (const o of short) {
			o.userData.hair = { length: 0.25, density: 0 };
			root.add(o);
		}
		for (let i = 0; i < 8; i++) {
			scan();
			vi.advanceTimersByTime(2000);
		}
		const long = ball();
		long.userData.hair = { length: 2, density: 0 };
		root.add(long);
		scan();
		expect(read().grows).toContain(long.uuid);
	});
});
