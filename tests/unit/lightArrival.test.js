// @ts-nocheck: plain fixtures; the code under test is typed
// light-add-freeze: a light that is added is kept out of the DRAWING (its layers.test answers no)
// until the programs for the scene with it are made beside the drawing; then it is let in for
// good. Late, failed, removed, a scene opening or a frame-by-frame video: let in at once.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { prepareSet, lightsChange, lightsSettled, ARRIVAL_MS, lightArrivalDebug } from '../../src/lib/render/lightArrival.js';
import { warmPrograms, primeTarget } from '../../src/lib/render/warm.js';

/** one light more, as lightSet.js holdLight asks for it */
const within = (o, scene) => {
	for (let p = o; p; p = p.parent) if (p === scene) return true;
	return false;
};
const lightArrives = (light, gate, over) =>
	prepareSet([{ open: (on) => (gate.open = on), here: (scene) => within(light, scene), taken: (lights) => lights.includes(light), end() {} }], over);

/** the hold as createLight puts it on (lightSet.js holdLight) */
function held(light) {
	const gate = { open: false };
	light.layers.test = function (l) {
		return gate.open && THREE.Layers.prototype.test.call(this, l);
	};
	return gate;
}
const camera = new THREE.PerspectiveCamera();
const seen = (light) => light.layers.test(camera.layers);

function world() {
	const scene = new THREE.Scene();
	const light = new THREE.PointLight();
	const group = new THREE.Group();
	group.add(light);
	scene.add(group, new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()));
	return { scene, light, gate: held(light) };
}
/** a clock the test moves; `later` callbacks run when it passes them */
function clock() {
	let t = 0;
	const waits = [];
	return {
		now: () => t,
		later: (f, ms) => void waits.push({ at: t + ms, f }),
		move(ms) {
			t += ms;
			for (const w of waits.splice(0)) (w.at <= t ? w.f : () => waits.push(w))();
		},
		waits
	};
}
const base = (w, c, more = {}) => ({ scene: () => w.scene, camera: () => camera, renderer: () => null, mode: () => 'off', noHold: () => false, now: c.now, later: c.later, ...more });

describe('the hold', () => {
	it('keeps the light out of what both renderers ask, and leaves the saved mask alone', () => {
		const { light, gate } = world();
		expect(seen(light)).toBe(false);
		expect(light.layers.mask).toBe(1);
		expect(light.toJSON().object.layers).toBe(1);
		expect(light.clone().layers.test(camera.layers)).toBe(true); // a copy is not held
		gate.open = true;
		expect(seen(light)).toBe(true);
		light.layers.disableAll();
		expect(seen(light)).toBe(false); // the light's own layers still count
		delete light.layers.test;
		light.layers.enable(0);
		expect(seen(light)).toBe(true);
	});
	it('a held light is saved, sent and copied exactly as one that is not held', () => {
		const { light } = world();
		expect(Object.hasOwn(light.layers, 'test')).toBe(true); // premise: it IS held
		// what a save, the message to other people and an undo entry are made of: the same with and without the hold
		const held = JSON.stringify(light.toJSON());
		expect(Object.hasOwn(light.clone().layers, 'test')).toBe(false);
		delete light.layers.test;
		expect(held).toBe(JSON.stringify(light.toJSON()));
		expect(held).not.toMatch(/gate|"test"/);
	});
	it('a light somebody else in the session just made is held too, a scene that arrives is not', () => {
		const src = readFileSync('src/lib/commandsHandler.svelte.js', 'utf8');
		const fn = src.slice(src.indexOf('async function applyCreateObject'));
		// only a `made` message (a fresh light), only where the object is new here, before it enters the scene
		expect(fn).toMatch(/if \(object\.made === true && \/\*\* @type \{any\} \*\/ \(mesh\)\.isLight\) holdLight\(mesh\);\s+if \(group\) group\.add\(mesh\)\s+else sceneObjects\.add\(mesh\);/);
		expect(fn.match(/holdLight\(/g)?.length).toBe(1);
	});
	it('createLight holds every light it adds, before it enters the scene', () => {
		const src = readFileSync('src/lib/geometries.svelte.js', 'utf8');
		expect(src.slice(src.indexOf('export function createLight'))).toMatch(/holdLight\(light\);\s+sceneObjects\.add\(light\);/);
	});
});

describe('Normal view', () => {
	it('the light counts only inside each compile, and is let in when the warm is over', async () => {
		const w = world();
		const c = clock();
		const during = [];
		let between = null;
		const W = {
			async warmPrograms(r, object, cam, scene, opts) {
				expect(object).toBe(w.scene);
				expect(opts.timeoutMs).toBe(ARRIVAL_MS);
				opts.around(() => during.push(seen(w.light)));
				between = seen(w.light); // a frame drawn here
				opts.around(() => during.push(seen(w.light)));
				return { programs: 7, ready: true };
			}
		};
		const res = await lightArrives(w.light, w.gate, base(w, c, { renderer: () => ({ isWebGLRenderer: true }), warm: async () => W }));
		expect(during).toEqual([true, true]);
		expect(between).toBe(false);
		expect(res).toMatchObject({ how: 'normal', ready: true, programs: 7 });
		expect(w.gate.open).toBe(true);
		expect(lightArrivalDebug().at(-1)).toBe(res);
	});
	it('a compile that throws closes the gate again, and the light still comes', async () => {
		const w = world();
		const W = {
			async warmPrograms(r, o, cam, s, opts) {
				try {
					opts.around(() => {
						throw new Error('no');
					});
				} catch {}
				expect(seen(w.light)).toBe(false);
				throw new Error('warm failed');
			}
		};
		const res = await lightArrives(w.light, w.gate, base(w, clock(), { renderer: () => ({ isWebGLRenderer: true }), warm: async () => W }));
		expect(res.ready).toBe(false);
		expect(w.gate.open).toBe(true);
	});
	it('warmPrograms runs every compile inside `around`', async () => {
		const scene = new THREE.Scene();
		const a = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
		scene.add(a, new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
		let inside = false;
		const saw = [];
		const r = {
			extensions: { get: () => null },
			getContext: () => ({ isContextLost: () => false }),
			getRenderTarget: () => null,
			setRenderTarget() {},
			properties: { get: () => ({}) },
			compile: () => saw.push(inside)
		};
		primeTarget(scene, null);
		await warmPrograms(r, scene, camera, scene, {
			around(f) {
				inside = true;
				try {
					f();
				} finally {
					inside = false;
				}
			}
		});
		expect(saw).toEqual([true, true]);
	});
	it('in a headset, or without a WebGL renderer, nothing is held', async () => {
		const w = world();
		const res = await lightArrives(w.light, w.gate, base(w, clock(), { renderer: () => ({ isWebGLRenderer: true, xr: { isPresenting: true } }), warm: async () => expect.unreachable() }));
		expect(res.how).toBe('none');
		expect(w.gate.open).toBe(true);
	});
});

describe('Cinematic view', () => {
	function view(w, o = {}) {
		const v = {
			dropped: 0,
			lit: null,
			finish: null,
			prepareLights(lit, around) {
				v.lit = lit;
				v.around = around;
				v.own = { background: Object.prototype.hasOwnProperty.call(lit, 'background') ? lit.background : 'inherited', children: lit.children === w.scene.children };
				if (o.nothing) return null;
				return { lights: o.missed || !seen(w.light) ? [] : [w.light], done: new Promise((r) => (v.finish = r)), drop: () => v.dropped++ };
			}
		};
		return v;
	}
	it('prepares a stand-in of the scene with the light in it, then lets the light in and lets the stand-in go later', async () => {
		const w = world();
		const c = clock();
		const v = view(w);
		const p = lightArrives(w.light, w.gate, base(w, c, { mode: () => 'on', cinematic: async () => v }));
		for (let i = 0; i < 4; i++) await Promise.resolve();
		expect(Object.getPrototypeOf(v.lit)).toBe(w.scene);
		expect(v.lit.isScene).toBe(true);
		expect(v.own).toEqual({ background: null, children: true });
		expect(w.scene.background).not.toBe(undefined);
		expect(seen(w.light)).toBe(false); // the pictures drawn meanwhile are without it
		c.move(300);
		v.finish();
		const res = await p;
		expect(res).toMatchObject({ how: 'cinematic', ready: true, ms: 300 });
		expect(w.gate.open).toBe(true);
		expect(v.dropped).toBe(0);
		c.move(3000);
		expect(v.dropped).toBe(1);
	});
	it('a later start of the preparation counts the light in too, and only for that start; after the end the light stays in', async () => {
		const w = world();
		const c = clock();
		const v = view(w);
		const p = lightArrives(w.light, w.gate, base(w, c, { mode: () => 'on', cinematic: async () => v }));
		for (let i = 0; i < 4; i++) await Promise.resolve();
		expect(seen(w.light)).toBe(false);
		expect(v.around(() => seen(w.light))).toBe(true); // the hair lines' programs are started after the scene's
		expect(seen(w.light)).toBe(false);
		v.finish({ failed: 1 });
		const res = await p;
		expect(res).toMatchObject({ how: 'cinematic', ready: true, failed: 1 }); // a preparation that broke is said
		expect(v.around(() => seen(w.light))).toBe(true);
		expect(w.gate.open).toBe(true); // a late start does not take the light out again
	});
	it('rule 1: preparing longer than the limit lets the light in anyway', async () => {
		const w = world();
		const c = clock();
		const v = view(w);
		const p = lightArrives(w.light, w.gate, base(w, c, { mode: () => 'on', cinematic: async () => v }));
		for (let i = 0; i < 4; i++) await Promise.resolve();
		c.move(ARRIVAL_MS);
		const res = await p;
		expect(res).toMatchObject({ how: 'cinematic', ready: false });
		expect(w.gate.open).toBe(true);
	});
	it('the list was taken without the light, or the view prepares nothing: let in at once', async () => {
		for (const o of [{ missed: true }, { nothing: true }]) {
			const w = world();
			const c = clock();
			const v = view(w, o);
			const res = await lightArrives(w.light, w.gate, base(w, c, { mode: () => 'on', cinematic: async () => v }));
			expect(res).toMatchObject({ how: 'none', ready: false });
			expect(w.gate.open).toBe(true);
			c.move(3000);
			expect(v.dropped).toBe(o.missed ? 1 : 0); // what was started for nothing is let go too
		}
	});
	it('while the view starts or leaves nothing is held', async () => {
		for (const mode of ['entering', 'leaving']) {
			const w = world();
			const res = await lightArrives(w.light, w.gate, base(w, clock(), { mode: () => mode, cinematic: async () => expect.unreachable() }));
			expect(res.how).toBe('none');
			expect(w.gate.open).toBe(true);
		}
	});
});

describe('one set after the other', () => {
	const change = (name, log, more = {}) => ({ open: (on) => log.push(name + (on ? '+' : '-')), here: () => true, taken: () => true, end: () => log.push(name + ' in'), ...more });
	it('changes that come together are one set; one that comes meanwhile waits for the next', async () => {
		const w = world();
		const log = [];
		let finish = null;
		let runs = 0;
		const W = {
			async warmPrograms(r, o, cam, s, opts) {
				runs++;
				log.push('run ' + runs);
				opts.around(() => log.push('made'));
				await new Promise((r2) => (finish = r2));
				return { programs: 1, ready: true };
			}
		};
		const over = base(w, clock(), { renderer: () => ({ isWebGLRenderer: true }), warm: async () => W });
		const all = [lightsChange(change('a', log), over), lightsChange(change('b', log), over)];
		await new Promise((r) => setTimeout(r, 5));
		all.push(lightsChange(change('c', log), over));
		await new Promise((r) => setTimeout(r, 5));
		expect(runs).toBe(1);
		expect(log).toEqual(['run 1', 'a+', 'b+', 'made', 'a-', 'b-']);
		log.length = 0;
		finish();
		await new Promise((r) => setTimeout(r, 5));
		expect(log).toEqual(['a+', 'b+', 'a in', 'b in', 'run 2', 'c+', 'made', 'c-']); // c is made with a and b in the pictures
		finish();
		await Promise.all(all);
		expect(log.slice(-2)).toEqual(['c+', 'c in']);
		// and the next one starts by itself again
		const last = lightsChange(change('d', log), over);
		await new Promise((r) => setTimeout(r, 5));
		finish();
		await last;
		expect(runs).toBe(3);
	});
	it('a still waits until the change is in the pictures, and no longer than it is told', async () => {
		const w = world();
		const log = [];
		let finish = null;
		const W = { warmPrograms: async () => (await new Promise((r2) => (finish = r2)), { programs: 1, ready: true }) };
		const over = base(w, clock(), { renderer: () => ({ isWebGLRenderer: true }), warm: async () => W });
		await lightsSettled(); // nothing is prepared: at once
		const a = lightsChange(change('a', log), over);
		let waited = false;
		const still = lightsSettled().then(() => (waited = true));
		await lightsSettled(60); // the longest wait ends by itself
		expect(waited).toBe(false);
		expect(log).not.toContain('a in');
		finish();
		await still;
		expect(log).toContain('a in');
		await a;
	});
	it('Cinematic: what is being prepared there ends first, and a set whose list misses one change is let in at once', async () => {
		const w = world();
		const log = [];
		const v = { preparedAll: async () => log.push('free'), prepareLights: (lit, around) => (log.push('start'), { lights: [], done: new Promise(() => {}), drop() {} }) };
		const over = base(w, clock(), { mode: () => 'on', cinematic: async () => v });
		const res = await prepareSet([change('a', []), change('b', [], { taken: () => false })], over);
		expect(log).toEqual(['free', 'start']);
		expect(res).toMatchObject({ how: 'none', ready: false });
	});
});

describe('rules 3 and 4', () => {
	it('a light that was undone or deleted while it waited leaves nothing behind', async () => {
		const w = world();
		w.light.removeFromParent();
		const res = await lightArrives(w.light, w.gate, base(w, clock(), { mode: () => 'on', cinematic: async () => expect.unreachable() }));
		expect(res.how).toBe('skip');
		expect(w.gate.open).toBe(true);
	});
	it('removed while the module loads: nothing is prepared', async () => {
		const w = world();
		const v = { prepareLights: () => expect.unreachable() };
		const res = await lightArrives(w.light, w.gate, base(w, clock(), { mode: () => 'on', cinematic: async () => (w.light.removeFromParent(), v) }));
		expect(res.how).toBe('none');
		expect(w.gate.open).toBe(true);
	});
	it('a scene that opens, or a video made frame by frame: no hold', async () => {
		const w = world();
		const res = await lightArrives(w.light, w.gate, base(w, clock(), { noHold: () => true, warm: async () => expect.unreachable() }));
		expect(res.how).toBe('skip');
		expect(w.gate.open).toBe(true);
	});
	it('the start of Play carries none of it: the module is only ever imported lazily', () => {
		for (const f of ['src/lib/render/lightSet.js', 'src/lib/debugHooks.js']) expect(readFileSync(f, 'utf8')).not.toMatch(/^import .*lightArrival/m);
	});
});
