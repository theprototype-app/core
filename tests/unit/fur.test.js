// @ts-nocheck
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { bareParts } from '../../src/lib/fur/furParts.js';
import { furPaint, furOf, furPresetOf, furStart, furAway, furGovernor, FUR_PRESETS, FUR_DEFAULTS, FUR_LEVELS, FUR_OPENING_MS, FUR_CALM_MS, shadeAsked } from '../../src/lib/fur/furCore.js';
import { facing, groundMap, growCoat, nearestTuft, weldNormals, layOn, share } from '../../src/lib/fur/coatCore.js';
import { coatVertex, coatFragment, shellVertex, shellFragment } from '../../src/lib/fur/furShader.js';

describe('the record', () => {
	it('clamps what a peer or a file says', () => {
		expect(furOf(null)).toBe(null);
		expect(furOf([1])).toBe(null);
		expect(furOf({})).toEqual({ ...FUR_DEFAULTS });
		const f = furOf({ kind: 'x', length: 1e9, density: NaN, lie: -4, comb: '__proto__', color: 'url(x)', tip: '#ABCDEF', extra: 1 });
		expect(f).toMatchObject({ kind: 'fur', length: 0.5, density: FUR_DEFAULTS.density, lie: 0, comb: 'back', color: null, tip: '#abcdef' });
		expect('extra' in f).toBe(false);
	});
	it('knows its presets', () => {
		for (const p of FUR_PRESETS) expect(furPresetOf(p.fur)).toBe(p.value);
		expect(furPresetOf({ ...FUR_PRESETS[0].fur, lie: 0.123 })).toBe('');
		expect(furPresetOf(undefined)).toBe('none');
	});
});

const part = (r, x = 0) => new THREE.Mesh(new THREE.SphereGeometry(r, 6, 4)).translateX(x);

describe('parts without a coat', () => {
	it('an eye is bare, an ear is not, unless it has its own', () => {
		const [body, ear, eye, own] = [part(1), part(0.2), part(0.05), part(0.05)];
		own.userData.fur = {};
		const animal = new THREE.Group().add(body, ear, eye, own);
		expect([...bareParts(animal)]).toEqual([eye]);
	});
	it('counts any number of parts', () => {
		const g = new THREE.SphereGeometry(1, 3, 2);
		const many = { userData: {}, children: Array.from({ length: 150000 }, () => ({ isMesh: true, geometry: g, userData: {}, children: [], matrixWorld: new THREE.Matrix4(), updateWorldMatrix() {} })) };
		expect(bareParts(many).size).toBe(0);
	});
	it('where one part is painted, only painted parts have a coat', () => {
		const [body, claws] = [part(1), part(1)];
		body.geometry.setAttribute('_fur', new THREE.BufferAttribute(new Float32Array(body.geometry.attributes.position.count * 4), 4));
		expect([...bareParts(new THREE.Group().add(body, claws))]).toEqual([claws]);
		// a file can hold an attribute of any size: one that does not fit the points is none
		expect(furPaint(body.geometry)).toBe(body.geometry.attributes._fur);
		body.geometry.setAttribute('_fur', new THREE.BufferAttribute(new Float32Array(8), 4));
		expect(furPaint(body.geometry)).toBe(null);
		expect(bareParts(new THREE.Group().add(body, claws)).has(claws)).toBe(false);
	});
});

describe('levels', () => {
	it('a headset grows none, a phone nobody measured is a simple one', () => {
		expect(furStart('quest', 'Adreno (TM) 740')).toBe('off');
		expect(furStart('phone', 'ANGLE (Qualcomm, Adreno (TM) 840, OpenGL ES 3.2)')).toBe('low');
		expect(furStart('phone', 'Adreno (TM) 750')).toBe('simple');
		expect(furStart('phone', '')).toBe('simple');
		expect(FUR_LEVELS.off.coats).toBe(0);
	});
	it.each([
		'ANGLE (AMD, Vulkan 1.3.274 (AMD RADV VANGOGH (0x0000163F)), radv)',
		'ANGLE (AMD, AMD Custom GPU 0405 (vangogh, LLVM 17.0.6, DRM 3.54), OpenGL 4.6)',
		'ANGLE (Intel, Intel(R) HD Graphics 620 (0x00005916) Direct3D11 vs_5_0 ps_5_0, D3D11)',
		'ANGLE (Intel, Intel(R) UHD Graphics 630 (0x00003E9B) Direct3D11 vs_5_0 ps_5_0, D3D11)',
		'Intel(R) HD Graphics, or similar',
		'ANGLE (Intel, Mesa Intel(R) UHD Graphics (CML GT2), OpenGL 4.6)',
		'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 vs_5_0 ps_5_0, D3D11)',
		'ANGLE (Intel Inc., Intel(R) Iris(TM) Plus Graphics 655, OpenGL 4.1)',
		'Intel Iris Pro OpenGL Engine',
		'ANGLE (Intel, Intel(R) Graphics (0x00007D45) Direct3D11 vs_5_0 ps_5_0, D3D11)',
		'ANGLE (Intel, Intel(R) Arc(TM) Graphics (0x00007D55) Direct3D11 vs_5_0 ps_5_0, D3D11)',
		'ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001638) Direct3D11 vs_5_0 ps_5_0, D3D11)',
		'AMD Radeon Graphics (radeonsi, renoir, LLVM 15.0.7, DRM 3.49)',
		'ANGLE (AMD, AMD Radeon(TM) Vega 8 Graphics (0x000015D8) Direct3D11 vs_5_0 ps_5_0, D3D11)',
		'AMD Radeon Vega 11 Graphics (raven, LLVM 15.0.7)',
		'ANGLE (AMD, Vulkan 1.4.330 (AMD Radeon 890M Graphics (RADV GFX1150) (0x0000150E)), radv)' // the one that was timed
	])('a computer with a known built-in chip starts on light: %s', (gpu) => {
		expect(furStart('pc', gpu)).toBe('light');
	});
	it.each([
		'ANGLE (AMD, AMD Radeon RX 6600 (0x000073FF) Direct3D11 vs_5_0 ps_5_0, D3D11)',
		'ANGLE (AMD, AMD Radeon RX Vega 56 (0x0000687F) Direct3D11 vs_5_0 ps_5_0, D3D11)',
		'AMD Radeon RX Vega 64 Graphics',
		'ANGLE (AMD, AMD Radeon RX 7600M XT (0x00007480) Direct3D11 vs_5_0 ps_5_0, D3D11)',
		'AMD Radeon Pro 5500M OpenGL Engine',
		'AMD Radeon(TM) Pro Graphics',
		'AMD Radeon Pro Vega 20 OpenGL Engine',
		'ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics (0x000056A0) Direct3D11 vs_5_0 ps_5_0, D3D11)',
		'ANGLE (Intel, Intel(R) Arc(TM) B580 Graphics (0x0000E20B) Direct3D11 vs_5_0 ps_5_0, D3D11)',
		'ANGLE (NVIDIA, NVIDIA GeForce RTX 4090 (0x00002684) Direct3D11 vs_5_0 ps_5_0, D3D11)',
		'ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)',
		'Apple GPU',
		'a chip of tomorrow',
		''
	])('every other computer starts on mid: %s', (gpu) => {
		expect(furStart('pc', gpu)).toBe('mid');
	});
	it('one that starts on light is helped at the same slowness as one on mid', () => {
		const after = (/** @type {any} */ start) => {
			const g = furGovernor(start);
			for (let t = 0; t < 4000; t += 27) g.frame(27); // 37 pictures a second: a phone may do that, a computer is slow
			return g.level;
		};
		expect([after('mid'), after('light')]).toEqual(['light', 'low']);
		expect([after('low'), after('simple')]).toEqual(['low', 'simple']);
	});
	it('a small device: hairs lose their dark roots before they get few, and there are never a few short ones', () => {
		for (const l of [FUR_LEVELS.simple, FUR_LEVELS.low]) {
			let last = furAway(l.least * 1.6, l);
			expect(last).toEqual({ long: 1, many: 1, deep: l.deep });
			for (let px = l.least * 1.5; px > l.least; px -= l.least / 40) {
				const now = furAway(px, l);
				expect(now.deep).toBeLessThanOrEqual(last.deep);
				if (now.long) expect(now.many).toBeGreaterThanOrEqual(0.5);
				else expect([now.many, last.deep < 0.05]).toEqual([0, true]);
				last = now;
			}
			expect(furAway(l.least, l).long).toBe(0);
		}
		expect(furAway(1, FUR_LEVELS.mid)).toEqual({ long: 1, many: 1, deep: 1 });
		expect(furAway(Infinity, FUR_LEVELS.low).long).toBe(1);
	});
	/** a machine that fur is too much for: every level less helps, by a fifth @param {any} g @param {number} ms at mid */
	const heavy = (g, ms) => ms * 0.8 ** (4 - ['off', 'simple', 'low', 'light', 'mid', 'high'].indexOf(g.level));
	it('drops while frames stay slow, not for one hitch, and stops at off', () => {
		const g = furGovernor('low');
		for (let i = 0; i < 300; i++) g.frame(16);
		g.frame(200);
		for (let i = 0; i < 300; i++) g.frame(16);
		expect(g.level).toBe('low');
		for (let i = 0; i < 1000; i++) g.frame(heavy(g, 90));
		expect(g.level).toBe('off');
	});
	it('drops when every frame is very slow', () => {
		const g = furGovernor('mid');
		for (let i = 0; i < 30; i++) g.frame(heavy(g, 900));
		expect(g.level).not.toBe('mid');
	});
	it('and quickly when a frame takes seconds', () => {
		const g = furGovernor('mid');
		for (let i = 0; i < 24; i++) g.frame(heavy(g, 1250));
		expect(g.level).toBe('off');
	});
	/** @param {any} g @param {number} seconds @param {number} ms a frame */
	const run = (g, seconds, ms, ...rest) => { let steps = 0; for (let t = 0; t < seconds * 1000; t += ms) steps += +g.frame(ms, ...rest); return steps; };
	/** the same on a machine that fur is too much for */
	const burden = (g, seconds, ms, ...rest) => { let steps = 0; for (let t = 0; t < seconds * 1000; t += ms) steps += +g.frame(heavy(g, ms), ...rest); return steps; };
	it('an opening is not slowness, nor are the pictures right after it', () => {
		const g = furGovernor('mid');
		run(g, 12, 60, true);
		run(g, FUR_OPENING_MS / 1000 - 0.2, 60);
		run(g, 20, 16);
		expect(g.level).toBe('mid');
		burden(g, 6, 60);
		expect(g.level).not.toBe('mid');
	});
	it('what never ends is no opening: it still saves', () => {
		const g = furGovernor('mid');
		burden(g, 60, 60, true);
		expect(g.level).not.toBe('mid');
		const again = furGovernor('mid');
		for (let i = 0; i < 60; i++) burden(again, 0.5, 60, true), burden(again, 0.5, 60);
		expect(again.level).not.toBe('mid');
	});
	it('comes back up once after a calm while, one level, and then never again', () => {
		const g = furGovernor('mid');
		expect(run(g, 4, 60)).toBe(1);
		expect(run(g, FUR_CALM_MS / 1000 - 2, 16)).toBe(0);
		expect(g.level).toBe('light');
		expect(run(g, 6, 16)).toBe(1);
		expect(g.level).toBe('mid');
		expect(run(g, 4, 60)).toBe(1);
		expect(run(g, 200, 16)).toBe(0);
		expect(g.level).toBe('light');
	});
	it('with no fur left it tries the simplest once after a calm while, and is off for good when that is slow too', () => {
		const g = furGovernor('mid');
		burden(g, 20, 80);
		expect([g.level, g.waits]).toEqual(['off', true]);
		run(g, 100, 21);
		run(g, 100, 16, false, false);
		expect(g.level).toBe('off');
		expect(run(g, FUR_CALM_MS / 1000 + 6, 16)).toBe(1);
		expect([g.level, g.waits]).toEqual(['simple', false]);
		expect(run(g, 4, 60)).toBe(1);
		expect(run(g, 200, 16)).toBe(0);
		expect([g.level, g.waits]).toEqual(['off', false]);
		expect(furGovernor('off').waits).toBe(false);
	});
	it('stays down where it is only just fast enough, or where nothing is drawn, and never goes over its start', () => {
		const g = furGovernor('mid');
		run(g, 3, 60);
		run(g, 100, 21);
		run(g, 100, 16, false, false);
		expect(g.level).toBe('light');
		const fast = furGovernor('low');
		run(fast, 100, 8);
		expect(fast.level).toBe('low');
	});
	it('the shadow map is asked as far over a coat as its animal needs, a short coat further than its hairs', () => {
		const [cat, fox] = [0.3, 0.5]; // about: the biggest of its coats
		expect(shadeAsked(0.018, cat) / 0.018).toBeGreaterThan(2.5); // 0.7 of a cat's hair left a dark cheek
		expect(shadeAsked(0.092, fox) / 0.092).toBeLessThan(1.2); // a long coat little further than before: the throat keeps the head's shadow
		expect(shadeAsked(0.2, fox)).toBeCloseTo(0.14); // never less than that
		expect(shadeAsked(0.002, fox)).toBeCloseTo(0.006);
		expect(shadeAsked(0.05, 0)).toBeCloseTo(0.035);
	});
	describe('a slow picture that fur is not the cause of', () => {
		/** frame times by level: what the screen really does. Counts the changes. @param {any} g @param {number} seconds @param {(level: string) => number} ms */
		const on = (g, seconds, ms) => { let steps = 0; for (let t = 0; t < seconds * 1000; ) { const d = ms(g.level); t += d; steps += +g.frame(d); } return steps; };
		for (const start of /** @type {const} */ (['mid', 'low', 'simple']))
			it(`a screen of 30 pictures a second keeps ${start}, with one short look at less`, () => {
				const g = furGovernor(start);
				const steps = on(g, 300, () => 33.3);
				expect(g.level).toBe(start);
				expect(steps).toBeLessThanOrEqual(start === 'mid' ? 3 : 2); // down (from mid by two, light saves little), and back
			});
		it('jitter on such a screen changes nothing of that', () => {
			const g = furGovernor('mid');
			let i = 0;
			expect(on(g, 300, () => 33.3 + [0, 3, -3, 1, -1, 16.7, -16.7][i++ % 7])).toBeLessThanOrEqual(3);
			expect(g.level).toBe('mid');
		});
		it('30 a second for a minute and then 60, or one a second and then 60: at its start', () => {
			for (const [seconds, ms] of [[60, 33.3], [40, 1000]]) {
				const g = furGovernor('mid');
				on(g, seconds, () => ms);
				on(g, 60, () => 16.7);
				expect(g.level).toBe('mid');
			}
		});
		it('fur is the cause: it goes down and stays', () => {
			const g = furGovernor('mid');
			expect(on(g, 300, (l) => (l === 'mid' ? 40 : 20))).toBe(1);
			expect(g.level).toBe('light');
			// a screen shows only whole steps: light alone changes nothing, low does
			const h = furGovernor('mid');
			expect(on(h, 100, (l) => (l === 'mid' || l === 'light' ? 33.3 : 19))).toBe(2);
			expect(h.level).toBe('low');
		});
		it('slow at every step, and each helps: all the way down', () => {
			const g = furGovernor('mid');
			const cost = /** @type {Record<string, number>} */ ({ mid: 60, light: 52, low: 45, simple: 34, off: 28 });
			on(g, 60, (l) => cost[l]);
			expect(g.level).toBe('off');
		});
		it('a heavy scene whose fur costs 2 ms of 40 keeps its fur', () => {
			const g = furGovernor('mid');
			expect(on(g, 300, (l) => (l === 'mid' ? 40 : 38))).toBe(3);
			expect(g.level).toBe('mid');
		});
		it('after that only a clearly slower picture lowers it, and a new kind of slow is looked at again', () => {
			const g = furGovernor('mid');
			on(g, 60, () => 33.3);
			expect(on(g, 60, (l) => (l === 'mid' ? 40 : 20))).toBe(0);
			on(g, 10, (l) => (l === 'mid' ? 50 : 20));
			expect(g.level).toBe('light');
			// a covered window (one a second) is no excuse for ever
			const h = furGovernor('mid');
			on(h, 40, () => 1000);
			expect(h.level).toBe('mid');
			on(h, 20, (l) => (l === 'mid' ? 40 : 20));
			expect(h.level).toBe('light');
		});
		it('a power saving time that ended is forgotten after a calm while, and fur helps again at the usual limit', () => {
			const g = furGovernor('mid');
			on(g, 60, () => 33.3);
			on(g, FUR_CALM_MS / 1000 - 5, () => 16.7);
			expect(on(g, 20, (l) => (l === 'mid' ? 38 : 20))).toBe(0); // too early: it may be the same slowness
			on(g, FUR_CALM_MS / 1000 + 2, () => 16.7);
			on(g, 20, (l) => (l === 'mid' ? 38 : 20));
			expect(g.level).toBe('light');
		});
		it('compares only once the lighter coat is on the screen', () => {
			const g = furGovernor('mid');
			on(g, 4, () => 40);
			expect(g.level).toBe('light');
			for (let t = 0; t < 10000; t += 40) g.frame(40, false, true, false); // the old coat still
			expect(g.level).toBe('light');
			on(g, 60, () => 20);
			expect(g.level).toBe('light');
		});
		it('the step to none waits for its answer too, and gives the coat back', () => {
			const g = furGovernor('simple');
			on(g, 3, () => 33.3);
			expect([g.level, g.waits]).toEqual(['off', true]);
			on(g, 10, () => 33.3);
			expect(g.level).toBe('simple');
			// down from its one try of the simplest: it still has to hear how that went
			const h = furGovernor('simple');
			const heavy = (/** @type {string} */ l) => (l === 'off' ? 16 : 40);
			on(h, 60, heavy);
			expect([h.level, h.waits]).toEqual(['off', false]);
			const k = furGovernor('simple');
			on(k, 10, heavy); // none, and it helped
			while (k.level === 'off') on(k, 0.01, () => 16); // its one try
			while (k.level !== 'off') on(k, 0.01, () => 40);
			expect(k.waits).toBe(true);
		});
	});
	it('a deep tree is walked once, not once for every mesh', () => {
		let calls = 0;
		const holder = new THREE.Group();
		let at = holder;
		for (let i = 0; i < 50; i++) at.add((at = new THREE.Group()));
		for (let i = 0; i < 100; i++) at.add(part(1));
		holder.traverse((o) => { const own = o.updateWorldMatrix; o.updateWorldMatrix = function (...a) { calls++; return own.apply(this, a); }; });
		bareParts(holder);
		expect(calls).toBe(151);
	});
});

describe('the coat', () => {
	const g = new THREE.BoxGeometry(1, 1, 1);
	const s = { position: g.attributes.position.array, normal: g.attributes.normal.array, uv: g.attributes.uv.array, index: g.index.array };
	const o = { count: 3000, seed: 1, painted: null, way: [0, 0, -1], thin: false, tuft: 0.2 };
	it('covers the mesh, the same on every screen', () => {
		const a = growCoat(s, o);
		expect(a.count).toBe(3000);
		expect(a.root).toEqual(growCoat(s, o).root);
		for (const k of ['root', 'normal', 'lay', 'tuft', 'rand']) expect(a[k].every(Number.isFinite)).toBe(true);
	});
	it('grows none where the painted length is 0', () => {
		const painted = new Float32Array(g.attributes.position.count * 4);
		for (let i = 0; i < painted.length; i += 4) painted.set([0, 1, 0, s.position[(i / 4) * 3 + 1] > 0 ? 1 : 0], i);
		const a = growCoat(s, { ...o, painted, thin: true });
		expect(a.count).toBeGreaterThan(500);
		expect(a.count).toBeLessThan(2000);
	});
	it('grass grows on the top only, and knows how much ground that is', () => {
		const a = growCoat(s, { ...o, up: [0, 1, 0] });
		expect(a.count).toBe(3000);
		for (let i = 0; i < a.count; i++) expect(a.root[i * 4 + 1]).toBeCloseTo(0.5, 5);
		expect(a.area).toBeCloseTo(1, 5);
	});
	it('short coats have fewer long hairs', () => expect([share(0), share(0.2) < 0.4, share(1)]).toEqual([0, true, 1]));
	it('the grid finds the same tuft as asking every one', () => {
		const p = Float32Array.from({ length: 1500 }, (_, i) => Math.abs((Math.sin(i * 12.9898) * 43758.5453) % 1));
		const got = nearestTuft(p, 40, 500);
		for (let i = 0; i < 500; i++) {
			const d = (j) => Math.hypot(p[j * 3] - p[i * 3], p[j * 3 + 1] - p[i * 3 + 1], p[j * 3 + 2] - p[i * 3 + 2]);
			let best = 0;
			for (let j = 1; j < 40; j++) if (d(j) < d(best)) best = j;
			expect(d(got[i])).toBeCloseTo(d(best), 6);
		}
	});
	it('a dense heap and one far point do not ask every tuft', () => {
		const p = Float32Array.from({ length: 1000 * 3 }, (_, i) => (i < 3 ? 1000 : Math.abs((Math.sin(i * 12.9898) * 43758.5453) % 1) * 0.001));
		let reads = 0;
		const counted = new Proxy(p, { get: (t, k) => (reads++, t[k]) });
		nearestTuft(counted, 300, 1000);
		expect(reads).toBeLessThan(300000); // 1.8 million without the limit
	});
	it('a box keeps its sides, a round thing has no seam, and fur lies along the skin', () => {
		expect([...weldNormals(s.position, s.normal)]).toEqual([...s.normal]);
		const ball = new THREE.SphereGeometry(1, 8, 6).toNonIndexed();
		ball.computeVertexNormals(); // flat sides
		const n = weldNormals(ball.attributes.position.array, ball.attributes.normal.array);
		const [x, y, z] = [0, 1, 2].map((k) => ball.attributes.position.array[60 * 3 + k]);
		expect(n[180] * x + n[181] * y + n[182] * z).toBeGreaterThan(0.97);
		expect(layOn([0, 0, 1], [0, 0, -1]).every(Number.isFinite)).toBe(true);
	});
});

it('every place in three\'s shader the coat hooks into is still there', () => {
	const { vertexShader: v, fragmentShader: f } = THREE.ShaderLib.physical;
	for (const s of [coatVertex(v, true), shellVertex(v)]) expect(s).toMatch(/hsStrand\(\);\nvec3 objectNormal = hsN;[\s\S]*vec3 transformed = hsP;/);
	expect(coatVertex(THREE.ShaderLib.depth.vertexShader, false)).toContain('vec3 transformed = hsP;');
	expect(coatVertex(v, true), 'its shadow is looked up over the coat').toMatch(/worldPosition\.xyz \+= normalize\(hsN\)[\s\S]*fuFall \* \(1\.2/);
	for (const s of [coatFragment(f), shellFragment(f)]) {
		expect(s).toContain('fuTip.a');
		expect(s).toContain('hrOpen = mix(');
	}
	expect(shellFragment(f)).toContain('if (fuCover <= 0.5 && h > fuHigh.x + 0.5 * fuHigh.y) discard;'); // the lowest layer has no holes
	expect(shellFragment(f)).toContain('uniform vec4 fuHigh;');
	expect(shellFragment(f)).not.toContain('vHsR');
});

describe('grass on a big ground', () => {
	const base = { along: [1, 0, 0], up: [0, 1, 0], across: [0, 0, 1] };
	const hill = () => {
		const g = new THREE.PlaneGeometry(20, 10, 40, 20).rotateX(-Math.PI / 2);
		const p = g.attributes.position;
		for (let i = 0; i < p.count; i++) p.setY(i, p.getX(i) * 0.5 - p.getZ(i) * 0.25);
		return [p.array, facing({ position: p.array, index: g.index.array }, [0, 1, 0])];
	};
	it('the map holds height and slope of every place, up to its border', () => {
		const m = groundMap(...hill(), null, base, 0.25);
		expect([m.w, m.h]).toEqual([80, 40]);
		for (let i = 0; i < m.w * m.h; i++) {
			const x = m.lo[0] + ((i % m.w) + 0.5) * 0.25, z = m.lo[1] + (Math.floor(i / m.w) + 0.5) * 0.25;
			const [h, a, b, l] = m.data.subarray(i * 4, i * 4 + 4);
			expect(l).toBe(1);
			expect(h).toBeCloseTo(x * 0.5 - z * 0.25, 4);
			expect(a).toBeCloseTo(0.5, 4);
			expect(b).toBeCloseTo(-0.25, 4);
		}
	});
	it('big triangles laid over each other thousands of times are no ground, and are given up at once', () => {
		const quad = Float32Array.of(0, 0, 0, 0, 0, 100, 100, 0, 0, 100, 0, 100);
		const index = Array.from({ length: 60 }, () => [0, 1, 2, 2, 1, 3]).flat();
		expect(groundMap(quad, index, null, base, 0.1)).toBe(null);
	});
	it('a painted bare half stays bare, a floor under a roof is not seen', () => {
		const [p, index] = hill();
		const painted = new Float32Array((p.length / 3) * 4).map((_, i) => (i % 4 === 3 && p[Math.floor(i / 4) * 3] > 0 ? 1 : 0));
		const m = groundMap(p, index, painted, base, 0.25);
		expect(m.data[3]).toBe(0);
		expect(m.data[(m.w - 1) * 4 + 3]).toBe(1);
		const two = groundMap(Float32Array.of(0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 5, 0, 0, 5, 1, 1, 5, 0), [0, 1, 2, 3, 4, 5], null, base, 0.05);
		expect(two.data[0]).toBe(5);
	});
});

describe('sharp edges', () => {
	const grow = (/** @type {number} */ lean) => {
		const g = new THREE.BoxGeometry(2, 1, 2);
		return growCoat(
			{ position: /** @type {any} */ (g.attributes.position.array), normal: /** @type {any} */ (g.attributes.normal.array), uv: null, index: /** @type {any} */ (g.index).array },
			{ count: 3000, seed: 3, painted: null, way: [0, -1, 0], thin: false, tuft: 0.1, lean }
		);
	};
	it('hairs beside one lean out over it, the rest of a side stands straight', () => {
		const c = grow(0.2);
		let beside = 0;
		for (let i = 0; i < c.count; i++) {
			const [x, y, z] = c.root.subarray(i * 4, i * 4 + 3);
			if (y < 0.4999) continue;
			const edge = 1 - Math.max(Math.abs(x), Math.abs(z));
			if (edge > 0.21) expect(c.normal[i * 3 + 1]).toBeCloseTo(1, 4);
			if (edge < 0.03) {
				beside++;
				expect(c.normal[i * 3 + 1]).toBeLessThan(0.93);
				expect(c.normal[i * 3] * x + c.normal[i * 3 + 2] * z).toBeGreaterThan(0.3); // outwards
			}
		}
		expect(beside).toBeGreaterThan(20);
	});
	it('not asked for: every hair stands as its side says', () => {
		const c = grow(0);
		for (let i = 0; i < c.count; i++) expect(Math.max(...[0, 1, 2].map((k) => Math.abs(c.normal[i * 3 + k])))).toBeCloseTo(1, 4);
	});
});
