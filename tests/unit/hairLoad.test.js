// @ts-nocheck: plain fixtures
// What long hair may cost: a record over a whole building, a slider being dragged, a mesh that breaks, a head far away.
import { REDUCED_LAYER } from '../../src/lib/overloadGuard.js';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';
vi.mock('$lib/geometries.svelte', () => ({}));
/** objects that are soaked @type {Set<any>} */
const soaking = new Set();
vi.mock('../../src/lib/weather/wetGate.js', async (real) => ({ ...(await real()), soaked: (o, p) => (soaking.has(o) ? { ...p, gravity: 0.6 } : p) }));
import { fine, setViewOwner } from '../../src/lib/render/view.js';
import { editorMode } from '../../src/stores/sceneStore';
import { scanHair, strandsDebug, strandsHere, strandsNote, lightStops } from '../../src/lib/hair/hairRuntime.js';
import { growHair, HEADS } from '../../src/lib/hair/hairStrands.js';
import { deformSpecsOf } from '../../src/lib/vertexDeform.js';
import { hairOf, HAIR_STYLES } from '../../src/lib/hair/hairCore.js';
import { isContentRoot } from '../../src/lib/cleanView.js';
import { errorReportsDebug } from '../../src/lib/errorReports.js';
import { globalScene, globalRenderer, globalCamera } from '../../src/stores/sceneStore';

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
	setViewOwner(null);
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

describe('strands that stopped', () => {
	const cam = new THREE.PerspectiveCamera();
	const draw = (h) => h.onBeforeRender({ getRenderTarget: () => null, getDrawingBufferSize: (v) => v.set(500, 500) }, scene, cam);
	/** while the picture is drawn, not while hair grows */
	const breakIt = (m, h) => {
		vi.advanceTimersByTime(50); // it moves once a moment, not twice
		m.updateWorldMatrix = () => {
			throw new Error('forced');
		};
		draw(h);
		draw(h);
		delete m.updateWorldMatrix;
	};
	const wait = (ms) => {
		for (let t = 0; t < ms; t += 100) {
			vi.advanceTimersByTime(100);
			scan();
		}
	};
	it('grow anew once, after about 2 s, with one report; the second time they stay off', () => {
		vi.spyOn(console, 'log').mockImplementation(() => {});
		const m = ball();
		root.add(m);
		m.userData.hair = { length: 1, density: 0 };
		scan();
		const [first] = hairs(scene);
		const caught = errorReportsDebug.caught;
		breakIt(m, first);
		expect(errorReportsDebug.caught - caught).toBe(1);
		wait(1500);
		expect(hairs(scene)).toEqual([first]);
		wait(1500);
		const [second, ...more] = hairs(scene);
		expect(more).toEqual([]);
		expect(second).toBeTruthy();
		expect(second).not.toBe(first);
		draw(second);
		expect(second.strandsShown).toBe(true);
		// again
		breakIt(m, second);
		wait(6000);
		expect(hairs(scene)).toEqual([second]);
		draw(second);
		expect(second.geometry.instanceCount).toBe(0);
		expect(errorReportsDebug.caught - caught).toBe(1);
	});
	it('a head that got other hair meanwhile is left alone', () => {
		vi.spyOn(console, 'log').mockImplementation(() => {});
		const m = ball();
		root.add(m);
		m.userData.hair = { length: 1, density: 0 };
		scan();
		breakIt(m, hairs(scene)[0]);
		m.geometry = new THREE.SphereGeometry(0.8, 10, 8);
		wait(1500);
		const [other] = hairs(scene);
		wait(3000);
		expect(hairs(scene)).toEqual([other]);
	});
});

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
		vi.advanceTimersByTime(8700); // until then, while its programs are made, its scalp is painted in full
		const bare = root.children.map((m) => deformSpecsOf(m).find((s) => s.uniforms.hrBare).uniforms.hrBare.value);
		expect(bare.filter((v) => v === 0).length).toBe(hairs(scene).length);
		expect(bare.filter((v) => v === 1).length).toBe(8 - hairs(scene).length);
	});
	it('a head that waits for its strands wears painted hair until they are drawn, and again at once when it loses them (the Cinematic view too)', () => {
		const bare = (o) => deformSpecsOf(o).find((s) => s.uniforms.hrBare).uniforms.hrBare.value;
		const all = Array.from({ length: HEADS.pc + 1 }, () => ball());
		for (const o of all) {
			o.userData.hair = { length: 1, density: 0 };
			root.add(o);
		}
		setViewOwner({ draw: () => {}, canvas: null, renderer: null });
		scan(20);
		const shown = () => new Set(hairs(scene).filter((x) => x.visible).map((x) => x.userData.coatOf));
		expect(all.map(bare)).toEqual(all.map((o) => (shown().has(o.uuid) ? 0 : 1)));
		vi.advanceTimersByTime(20000);
		scan();
		expect(all.filter((o) => bare(o) === 1).length).toBe(1);
		const late = all.find((o) => bare(o) === 1), gone = all.find((o) => bare(o) === 0);
		root.remove(gone);
		scan(); // chosen now, not drawn yet
		expect(bare(late)).toBe(shown().has(late.uuid) ? 0 : 1);
		vi.advanceTimersByTime(20000);
		scan(3);
		expect(bare(late)).toBe(0);
		root.add(gone);
		gone.scale.setScalar(3);
		scan();
		const lost = all.filter((o) => o !== gone && bare(o) === 1);
		expect(lost.length).toBe(1);
		expect(shown().has(lost[0].uuid)).toBe(false);
	});
	it('the picture waits for changed lights once, only with hair in view, never in play nor again and again', async () => {
		const sun = new THREE.DirectionalLight();
		scene.add(sun);
		root.add(ball());
		scan();
		expect(fine.wait).toBe(null); // no hair: nothing looks at the lights
		root.children[0].userData.hair = { length: 1, density: 0 };
		scan();
		vi.advanceTimersByTime(8700);
		const camera = new THREE.PerspectiveCamera();
		let finish = () => {};
		const renderer = { compileAsync: () => new Promise((f) => (finish = f)), getRenderTarget: () => null, setRenderTarget: () => {} };
		const looks = () => fine.wait(renderer, scene, camera, null);
		const before = lightStops().stops;
		const [coat] = hairs(scene);
		expect(looks()).toBe(false);
		sun.castShadow = true;
		coat.strandsShown = false;
		expect(looks()).toBe(false); // behind the camera
		coat.strandsShown = true;
		scene.add(new THREE.PointLight());
		scan();
		expect(looks()).toBe(true);
		expect(looks()).toBe(true);
		vi.advanceTimersByTime(8100);
		expect(looks()).toBe(false); // at most so long
		finish();
		sun.castShadow = false;
		looks();
		sun.castShadow = true;
		expect(looks()).toBe(false); // known by now
		scene.add(new THREE.PointLight());
		scan();
		expect(looks()).toBe(false); // too soon after the last
		vi.advanceTimersByTime(10000);
		editorMode.set('interact');
		scene.add(new THREE.PointLight());
		scan();
		expect(looks()).toBe(false);
		editorMode.set('edit');
		expect(lightStops().stops).toBe(before + 1);
		scene.traverse((o) => o.isLight && (o.visible = false));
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
	it('another cut leaves the hair on the head as it is until the new one is drawn; a slider of the same cut moves it at once', () => {
		const m = ball();
		root.add(m);
		const of = (cut) => ({ ...HAIR_STYLES.find((s) => s.value === cut).hair });
		m.userData.hair = of('long');
		scan();
		const [old] = hairs(scene);
		const shape = () => JSON.stringify([old.strandUniforms.hsCut.value.toArray(), old.strandUniforms.hrA.value.toArray(), old.strandUniforms.hrB.value.toArray(), old.strandUniforms.hsForm.value.toArray()]);
		const was = shape();
		m.userData.hair = { ...of('long'), shine: 0.9 };
		scan();
		expect(shape()).not.toBe(was);
		const now = shape();
		m.userData.hair = of('short');
		scan(2);
		expect(shape()).toBe(now);
		expect(strandsDebug()[0].mixed).toBe(0);
		vi.advanceTimersByTime(2000);
		scan(2);
		expect(hairs(scene).length).toBeGreaterThan(0);
		expect(shape()).toBe(now);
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
	it('a loaded scene waits a second for its painted scalps, then it is shown with bare heads; one without hair never waits', async () => {
		const { warmObjects } = await import('../../src/lib/packRefs.js');
		const properties = new WeakMap();
		const finish = [];
		const renderer = {
			compile: () => {},
			compileAsync: () => new Promise((f) => finish.push(f)),
			properties: { get: (m) => properties.get(m) ?? (properties.set(m, { currentProgram: {} }), properties.get(m)) },
			info: { programs: [] },
			getRenderTarget: () => null,
			setRenderTarget: () => {}
		};
		globalRenderer.set(renderer);
		globalCamera.set(new THREE.PerspectiveCamera());
		const load = async () => {
			let at = -1;
			const from = performance.now();
			warmObjects(root).then(() => (at = performance.now() - from));
			for (let i = 0; i < 80 && at < 0; i++) {
				await new Promise((f) => setImmediate(f));
				vi.advanceTimersByTime(25);
			}
			return at;
		};
		const m = ball();
		root.add(m);
		expect(await load()).toBeLessThan(200);
		expect(finish.length).toBe(0);
		m.userData.hair = { length: 1, density: 0 };
		const painted = () => deformSpecsOf(m).some((s) => s.uniforms.hrBare);
		const waited = await load();
		expect(waited).toBeGreaterThan(900);
		expect(waited).toBeLessThan(1400);
		expect(painted()).toBe(false);
		scan();
		expect(painted()).toBe(false);
		finish.forEach((f) => f());
		await new Promise((f) => setImmediate(f));
		scan();
		expect(painted()).toBe(true);
		finish.forEach((f) => f());
		globalRenderer.set(null);
		globalCamera.set(null);
	});
	it('the lines are drawn as soon as their own program is ready; the soft edge and the shadow join later, each by itself', async () => {
		const m = ball();
		const parent = new THREE.Scene();
		parent.add(m);
		const asked = [];
		const renderer = { compileAsync: (o) => new Promise((f) => asked.push([o, f])), getRenderTarget: () => null, setRenderTarget: () => {} };
		const of = (cut) => hairOf(HAIR_STYLES.find((s) => s.value === cut).hair);
		const h = growHair(m, m, of('short'), 'pc', 1);
		parent.add(h.mesh);
		h.later(() => {});
		h.prepare(renderer, parent, new THREE.PerspectiveCamera(), null);
		vi.advanceTimersByTime(20);
		const settle = async () => {
			for (let i = 0; i < 12; i++) await Promise.resolve();
		};
		expect(asked.length).toBe(1);
		expect(h.mesh.visible).toBe(false);
		asked[0][1]();
		await settle();
		expect(h.mesh.visible).toBe(true);
		const edges = h.mesh.children;
		expect(edges.length).toBeGreaterThan(0);
		expect([edges.some((e) => e.visible), h.mesh.castShadow]).toEqual([false, false]);
		const twin = growHair(m, m, of('short'), 'pc', 1); // a second head of the kind while the edge is not there
		parent.add(twin.mesh);
		twin.later(() => {});
		expect([twin.mesh.visible, twin.mesh.children.some((e) => e.visible)]).toEqual([true, false]);
		asked.filter(([o]) => edges.includes(o)).forEach(([, f]) => f());
		await settle();
		expect([h, twin].map((x) => [x.mesh.children.every((e) => e.visible), x.mesh.castShadow])).toEqual([[true, false], [true, false]]);
		asked.forEach(([, f]) => f());
		await settle();
		expect([h.mesh.castShadow, twin.mesh.castShadow]).toEqual([true, true]);
		h.dispose();
		twin.dispose();
	});
	it('programs that are never ready: the hair is there at the limit, counted once from its start; a phone does not wait on a head without hair', () => {
		const m = ball();
		const parent = new THREE.Scene();
		parent.add(m);
		const camera = new THREE.PerspectiveCamera();
		let asked = 0;
		const renderer = { compileAsync: () => (asked++, new Promise(() => {})), getRenderTarget: () => null, setRenderTarget: () => {}, getDrawingBufferSize: (v) => v.set(800, 600) };
		// two cuts: the second waits for its turn too, and no longer for that
		const [a, b] = ['bob', 'short'].map((cut) => growHair(m, m, hairOf(HAIR_STYLES.find((s) => s.value === cut).hair), 'pc', 1));
		for (const h of [a, b]) {
			parent.add(h.mesh);
			h.later(() => {});
			h.prepare(renderer, parent, camera, null);
		}
		vi.advanceTimersByTime(7900);
		expect(asked).toBeGreaterThan(0);
		expect([a.stands(), b.stands()]).toEqual([false, false]);
		vi.advanceTimersByTime(200);
		expect([a.mesh.visible, b.mesh.visible]).toEqual([true, true]);
		const c = growHair(m, m, hairOf(HAIR_STYLES.find((s) => s.value === 'short').hair), 'phone', 1);
		c.later(() => {});
		expect(c.mesh.visible).toBe(true);
		for (const h of [a, b, c]) h.dispose();
	});
	describe('another cut on a head with hair, on a phone', () => {
		let m, parent, asked, renderer, all;
		const grow = (cut, tier = 'phone') => {
			const h = growHair(m, m, hairOf(HAIR_STYLES.find((s) => s.value === cut).hair), tier, 1);
			parent.add(h.mesh);
			all.push(h);
			return h;
		};
		const picture = () => (m.onBeforeRender(renderer, parent, new THREE.PerspectiveCamera()), vi.advanceTimersByTime(20));
		const settle = async () => {
			for (let i = 0; i < 12; i++) await Promise.resolve();
		};
		beforeEach(() => {
			[m, parent, asked, all] = [ball(), new THREE.Scene(), [], []];
			parent.add(m);
			renderer = { compileAsync: (o) => new Promise((f) => asked.push([o, f])), getRenderTarget: () => null, setRenderTarget: () => {} };
		});
		afterEach(() => all.forEach((h) => h.dispose()));
		it('its program is made beside the drawing while the old hair stands; one that is drawn already is not waited for', async () => {
			const old = grow('long');
			old.later(() => {});
			let swaps = 0;
			const next = grow('short');
			next.later(() => swaps++, old.mesh);
			expect([old.mesh.visible, next.mesh.visible]).toEqual([true, false]);
			picture();
			vi.advanceTimersByTime(600);
			expect([asked.length, asked[0]?.[0].material === next.mesh.material, next.mesh.visible, swaps]).toEqual([1, true, false, 0]);
			asked[0][1]();
			await settle();
			expect([next.mesh.visible, asked.length]).toEqual([true, 1]); // no soft edge and no shadow to make there
			vi.advanceTimersByTime(600);
			expect(swaps).toBe(1);
			const same = grow('short');
			same.later(() => {}, next.mesh);
			expect(same.mesh.visible).toBe(true);
		});
		it('waits three seconds at most', () => {
			const old = grow('long');
			old.later(() => {});
			const next = grow('short');
			next.later(() => {}, old.mesh);
			picture();
			vi.advanceTimersByTime(2900);
			expect(next.mesh.visible).toBe(false);
			vi.advanceTimersByTime(100);
			expect(next.mesh.visible).toBe(true);
		});
		it('a card that cannot say when a program is ready: drawn with the next picture', () => {
			const old = grow('long');
			old.later(() => {});
			renderer.extensions = { has: () => false };
			const next = grow('short');
			next.later(() => {}, old.mesh);
			picture();
			expect([next.mesh.visible, asked.length]).toEqual([true, 0]);
		});
		it.each(['phone', 'pc', 'quest'])('the scalp\'s program is waited for too, the strands\' own is there (%s); three seconds at most', async (tier) => {
			const old = grow('long', tier);
			grow('short', tier).later(() => {}); // the kind is drawn on another head
			vi.advanceTimersByTime(9000);
			let there;
			const [next, never] = [grow('short', tier), grow('short', tier)];
			next.later(() => {}, old.mesh, new Promise((f) => (there = f)));
			never.later(() => {}, old.mesh, new Promise(() => {}));
			vi.advanceTimersByTime(1000);
			expect([next.mesh.visible, never.mesh.visible]).toEqual([false, false]);
			there();
			await settle();
			expect([next.mesh.visible, never.mesh.visible]).toEqual([true, false]);
			vi.advanceTimersByTime(1990);
			expect(never.mesh.visible).toBe(false);
			vi.advanceTimersByTime(20);
			expect(never.mesh.visible).toBe(true);
			const bare = grow('short', tier);
			bare.later(() => {}, null, new Promise(() => {}));
			expect(bare.mesh.visible).toBe(true); // no hair to keep: as ever
		});
		it('gone while it waits (another cut, undo, the page left): never drawn, never swapped, and the next one has its turn', async () => {
			const old = grow('long');
			old.later(() => {});
			let swaps = 0;
			const first = grow('short');
			first.later(() => swaps++, old.mesh);
			picture();
			first.dispose();
			const last = grow('bob');
			last.later(() => {}, old.mesh);
			asked.forEach(([, f]) => f());
			await settle();
			vi.advanceTimersByTime(4000);
			expect([first.mesh.visible, swaps, old.mesh.visible, last.mesh.visible]).toEqual([false, 0, true, true]);
		});
		it('a headset does not wait, nor does a phone on a head without hair', () => {
			const old = grow('long', 'quest');
			old.later(() => {});
			const next = grow('short', 'quest');
			next.later(() => {}, old.mesh);
			const bare = grow('short');
			bare.later(() => {});
			expect([next.mesh.visible, bare.mesh.visible]).toEqual([true, true]);
		});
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
	it('until it hangs on the head it says it has no guides: a brush then paints the head, not a heap of zeros', () => {
		const m = ball();
		const h = growHair(m, m, hairOf({ length: 1, density: 0 }), 'quest', 1);
		expect(h.guides()).toBe(null);
		draw(h, camera(0));
		expect(h.guides()?.some((x) => x !== 0)).toBe(true);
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
		const now = () => [strands.geometry.instanceCount, strands.strandUniforms.hsView.value.x, strands.strandUniforms.hsSoft.value];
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
	it('the one that grows none is told so, and how wet its painted hair is (the Cinematic scalp reads both)', () => {
		const all = Array.from({ length: HEADS.pc + 1 }, (_, i) => ball(i ? 0.5 : 0.2));
		for (const o of all) {
			o.userData.hair = { length: 1, density: 0 };
			root.add(o);
		}
		for (let i = 0; i < 10; i++) {
			scan();
			vi.advanceTimersByTime(2000);
		}
		const look = (o) => deformSpecsOf(o).find((s) => s.uniforms.hrBare).uniforms;
		expect(all.map((o) => look(o).hrBare.value)).toEqual([1, ...Array(HEADS.pc).fill(0)]);
		expect(look(all[0]).hrSoak.value).toBe(0);
		soaking.add(all[0]);
		expect(look(all[0]).hrSoak.value).toBe(1);
		soaking.clear();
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
