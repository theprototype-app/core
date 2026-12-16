// @ts-nocheck — plain fixtures; the code under test is typed
// joiner-avatar-precompile: warmPrograms links an object's programs between frames, against the
// render target the scene's MAIN pass draws into (a program's key holds tone mapping and output
// colour space, which three reads off the current target), then runs each program's first use
// (the sync wait for its link) in a task of its own. Driven with a fake renderer that records what
// target each compile saw.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { warmPrograms, nextSceneTarget, warmAvatar, warmLockStand, primeTarget, AVATAR_WARM_MS } from '../../src/lib/render/warm.js';
import { readFileSync } from 'node:fs';

const cam = new THREE.PerspectiveCamera();
// the lock stand-in's sprite map is a canvas texture (never uploaded here)
globalThis.document ??= /** @type {any} */ ({ createElement: () => ({ width: 1, height: 1 }) });

/** @param {{ parallel?: boolean, readyAfter?: number }} [o] */
function fakeRenderer(o = {}) {
	let current = null;
	const props = new Map();
	const log = [];
	const r = {
		log,
		extensions: { get: (n) => (n === 'KHR_parallel_shader_compile' && o.parallel ? {} : null) },
		getContext: () => ({ isContextLost: () => false }),
		getRenderTarget: () => current,
		setRenderTarget: (t) => (current = t),
		properties: { get: (m) => props.get(m) ?? props.set(m, {}).get(m) },
		compile(object) {
			object.traverse((x) => {
				if (!x.material) return;
				const p = props.get(x.material) ?? {};
				if (!p.currentProgram) {
					let polls = 0;
					const prog = {
						uses: 0,
						isReady: () => (o.readyAfter === undefined ? true : ++polls > o.readyAfter),
						getUniforms() { this.uses++; log.push(['use', current]); }
					};
					p.currentProgram = prog;
					props.set(x.material, p);
				}
			});
			log.push(['compile', object.name, current]);
		}
	};
	return r;
}

function stand() {
	const g = new THREE.Group();
	const a = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
	a.name = 'body';
	const b = new THREE.Sprite(new THREE.SpriteMaterial());
	b.name = 'badge';
	g.add(a, b);
	g.visible = false; // hidden until ready, like an avatar
	return g;
}

/** three's render() calls scene.onBeforeRender(renderer, scene, camera, target) */
const frame = (scene, target, override = null) => {
	scene.overrideMaterial = override;
	scene.onBeforeRender?.(null, scene, cam, target);
	scene.overrideMaterial = null;
};

describe('warmPrograms (joiner-avatar-precompile)', () => {
	it('compiles each part against the main pass target, between frames, and first-uses each program once', async () => {
		const scene = new THREE.Scene();
		const r = fakeRenderer();
		const main = { name: 'composer-input' };
		const done = warmPrograms(r, stand(), cam, scene);
		await Promise.resolve();
		frame(scene, { name: 'depth' }, new THREE.MeshDepthMaterial()); // an override pass is not the main one
		expect(r.log).toEqual([]); // nothing runs inside a frame
		frame(scene, main);
		expect(r.log).toEqual([]);
		const out = await done;
		expect(out).toMatchObject({ programs: 2, ready: true, how: 'spread' });
		expect(r.log.filter((e) => e[0] === 'compile').map((e) => e[2])).toEqual([main, main]);
		expect(r.log.filter((e) => e[0] === 'use').length).toBe(2);
		expect(r.getRenderTarget()).toBe(null); // the previous target is back
		expect(Object.prototype.hasOwnProperty.call(scene, 'onBeforeRender')).toBe(false); // hook removed
	});

	it('with parallel compile, waits for the link and skips a program still linking at the deadline', async () => {
		const scene = new THREE.Scene();
		const r = fakeRenderer({ parallel: true, readyAfter: 1e9 });
		const done = warmPrograms(r, stand(), cam, scene, { timeoutMs: 120 });
		frame(scene, null);
		const out = await done;
		expect(out.how).toBe('parallel');
		expect(out.ready).toBe(false);
		expect(r.log.filter((e) => e[0] === 'use').length).toBe(0); // never a blocking first use
	});

	it('with parallel compile, first-uses once linked', async () => {
		const scene = new THREE.Scene();
		const r = fakeRenderer({ parallel: true, readyAfter: 2 });
		const done = warmPrograms(r, stand(), cam, scene);
		frame(scene, null);
		expect(await done).toMatchObject({ programs: 2, ready: true, how: 'parallel' });
		expect(r.log.filter((e) => e[0] === 'use').length).toBe(2);
	});

	it('uses the current target when no frame comes, and keeps a scene hook installed meanwhile', async () => {
		const scene = new THREE.Scene();
		const mine = () => 'mine';
		scene.onBeforeRender = mine;
		const t = await nextSceneTarget(scene, 20);
		expect(t).toBe(undefined);
		expect(scene.onBeforeRender).toBe(mine);
		const r = fakeRenderer();
		const out = await warmPrograms(r, stand(), cam, scene, { timeoutMs: 30 });
		expect(out.programs).toBe(2);
	});

	it('compiles each variant state too, and no frame sees it', async () => {
		const scene = new THREE.Scene();
		const r = fakeRenderer();
		const seen = [];
		const c = r.compile;
		r.compile = function (o) { o.traverse((x) => x.material && seen.push(x.material.transparent)); return c.call(this, o); };
		const g = stand();
		const mats = [];
		g.traverse((x) => x.material && mats.push(x.material));
		mats.forEach((m) => (m.transparent = false)); // a SpriteMaterial starts transparent
		const variant = { apply: () => mats.forEach((m) => (m.transparent = true)), undo: () => mats.forEach((m) => (m.transparent = false)) };
		const done = warmPrograms(r, g, cam, scene, { variants: [variant] });
		frame(scene, null);
		let leaked = false;
		const watch = setInterval(() => { if (mats.some((m) => m.transparent)) leaked = true; }, 0);
		await done;
		clearInterval(watch);
		expect(seen.filter((t) => t).length).toBeGreaterThan(0);
		expect(seen.filter((t) => !t).length).toBeGreaterThan(0);
		expect(leaked).toBe(false);
		expect(mats.every((m) => !m.transparent)).toBe(true);
	});

	it('does nothing without a renderer that compiles', async () => {
		expect(await warmPrograms(null, stand(), cam, new THREE.Scene())).toEqual({ programs: 0, ready: false, how: 'none' });
		expect(await warmPrograms({}, stand(), cam, new THREE.Scene())).toEqual({ programs: 0, ready: false, how: 'none' });
	});
	it('warmAvatar compiles the faded state too and undoes the fade it set; leaves a fade it found alone', async () => {
		const r = fakeRenderer();
		const scene = new THREE.Scene();
		const calls = [];
		const fade = (roots, a) => calls.push(a);
		setTimeout(() => frame(scene, null), 0);
		const res = await warmAvatar(r, stand(), cam, scene, fade);
		expect(calls).toEqual([0.5, 1, 0.5, 1]); // once per part: applied and undone in its task
		expect(res.programs).toBe(2);
		const pre = stand();
		pre.children[0].material.userData.__fadeBase = { opacity: 1 }; // already faded by the app
		calls.length = 0;
		setTimeout(() => frame(scene, null), 0);
		await warmAvatar(r, pre, cam, scene, fade);
		expect(calls).toEqual([]);
	});
	it('warmLockStand compiles a box helper and a sprite with the flags of the holder avatar LockHighlights and GrabIndicators draw (holderAvatar.js)', async () => {
		const r = fakeRenderer();
		const scene = new THREE.Scene();
		setTimeout(() => frame(scene, null), 0);
		const res = await warmLockStand(r, cam, scene);
		expect(res.programs).toBe(2);
		const flags = '{ map: tex, depthTest: false, depthWrite: false, sizeAttenuation: false, transparent: true }';
		for (const f of ['src/lib/holderAvatar.js', 'src/lib/render/warm.js']) {
			const src = readFileSync(f, 'utf8');
			expect(src, f).toContain('new THREE.SpriteMaterial(' + flags + ')');
			expect(src, f).toContain('tex.colorSpace = THREE.SRGBColorSpace');
		}
	});
	// joiner-avatar-delay: on the 4090 a late joiner's avatar stayed hidden 7-15 s behind its warm while a
	// 500-object scene landed: the warm stepped on timers behind the drainer's yields, and its cap was not wall time
	describe('joiner-avatar-delay: the warm is bounded by wall time', () => {
		/** a renderer whose every compile holds the thread `ms` (a busy page, a slow driver) */
		const slowRenderer = (ms) => {
			const r = fakeRenderer();
			const c = r.compile;
			r.compile = function (o) {
				const end = performance.now() + ms;
				while (performance.now() < end);
				return c.call(this, o);
			};
			return r;
		};
		const many = (n) => {
			const g = new THREE.Group();
			for (let i = 0; i < n; i++) g.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
			return g;
		};

		it('stops compiling at the budget and says where it was cut; the rest links at first draw', async () => {
			const scene = new THREE.Scene();
			const r = slowRenderer(30);
			const t = performance.now();
			const p = warmPrograms(r, many(20), cam, scene, { timeoutMs: 150 });
			frame(scene, null);
			const out = await p;
			const took = performance.now() - t;
			expect(out.cut).toBe('compile');
			expect(out.ready).toBe(false);
			expect(out.programs).toBeLessThan(20);
			expect(took).toBeLessThan(150 + 30 + 50); // the budget, one compile past it, slack
		});

		it('yields between slices, not between every part: a cheap object is one or two tasks', async () => {
			const scene = new THREE.Scene();
			const r = fakeRenderer();
			const p = warmPrograms(r, many(12), cam, scene, { timeoutMs: 1000 });
			frame(scene, null);
			const out = await p;
			expect(out.programs).toBe(12);
			expect(out.ready).toBe(true);
			expect(out.trace.tasks).toBeLessThanOrEqual(4); // compile slice + first-use slice (+ a spare)
		});

		it('a second warm on the same scene uses the target an earlier frame showed, without waiting for one', async () => {
			const scene = new THREE.Scene();
			const main = { name: 'composer-input', addEventListener(_e, f) { this.dispose = f; } };
			primeTarget(scene);
			frame(scene, main);
			await Promise.resolve();
			const r = fakeRenderer();
			const out = await warmPrograms(r, stand(), cam, scene, { timeoutMs: 1000 });
			expect(out.trace.target).toBeLessThan(5);
			expect(r.log.filter((e) => e[0] === 'compile').map((e) => e[2])).toEqual([main, main]);
			frame(scene, main); // the refresh the warm started
			main.dispose(); // a rebuilt composer: forgotten, the next warm waits for a frame again
			const r2 = fakeRenderer();
			const p = warmPrograms(r2, stand(), cam, scene, { timeoutMs: 200 });
			const other = { name: 'new-composer' };
			setTimeout(() => frame(scene, other), 20);
			await p;
			expect(r2.log.filter((e) => e[0] === 'compile').map((e) => e[2])).toEqual([other, other]);
		});

		it('warmAvatar counts the time since the avatar started waiting against its budget', async () => {
			const scene = new THREE.Scene();
			const r = fakeRenderer();
			const res = await warmAvatar(r, stand(), cam, scene, () => {}, performance.now() - AVATAR_WARM_MS - 1);
			expect(res.cut).toBe('compile');
			expect(r.log.filter((e) => e[0] === 'compile').length).toBe(0);
			expect(AVATAR_WARM_MS).toBeLessThanOrEqual(500); // the brief: within base + 0.5 s
		});
	});
});
