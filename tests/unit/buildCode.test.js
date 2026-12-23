import { describe, it, expect } from 'vitest';
import { runBuildProgram, runBuildCode, setBuildWorkerFactory, readBuffers } from '../../src/lib/sandbox/buildCodeRun.js';
import { validateBuild, assembleBuild, normalPixels, codeError, BUILD_LIMITS } from '../../src/lib/sandbox/buildCodeCore.js';
import { setWorkerDeadline, ENTRY_DEADLINE_MS } from '../../src/lib/sandbox/engine.js';

// build_with_code: an agent's program runs in the app's own guest engine (here in node, in the app in a worker) and
// gives back plain data. The host believes none of it.

/** the glTF JSON of a GLB @param {Uint8Array} glb */
function gltfOf(glb) {
	const v = new DataView(glb.buffer, glb.byteOffset);
	expect(v.getUint32(0, true)).toBe(0x46546c67);
	expect(v.getUint32(8, true)).toBe(glb.length);
	return JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + v.getUint32(12, true))));
}
const run = (/** @type {string} */ code, /** @type {any} */ opts = {}) => runBuildProgram({ code, seed: opts.seed, name: 'T' }, opts);
/** signed volume of every mesh of an answer (outward winding = positive) @param {any} build */
const volume = (build) => {
	let v = 0;
	for (const m of build.meshes) for (let i = 0; i < m.idx.length; i += 3) {
		const [a, b, c] = [0, 1, 2].map((k) => m.pos.subarray(m.idx[i + k] * 3, m.idx[i + k] * 3 + 3));
		v += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
	}
	return v;
};
const f32 = (/** @type {number[]} */ ...a) => new Uint8Array(new Float32Array(a).buffer);
const u32 = (/** @type {number[]} */ ...a) => new Uint8Array(new Uint32Array(a).buffer);
const oneTriangle = () => ({ meta: { items: [{ pos: 0, idx: 1, uv: -1, col: -1, mat: 0, crease: 35, wrap: null, name: 'a' }], materials: [{ texture: -1 }], textures: [], keys: ['b0', 'b1'] }, buffers: [f32(0, 0, 0, 1, 0, 0, 0, 1, 0), u32(0, 1, 2)] });

describe('a program builds an object', () => {
	it('merges by material, indexes, and stores a shared texture once', async () => {
		const out = await run(`
			const t = texture(32, (u, v) => ({ color: mix('#803010', '#c08040', tileNoise(u, v, 4) * 0.5 + 0.5), rough: 0.5 + 0.3 * u, height: tileNoise(u, v, 8) }));
			const wood = material({ texture: t, tile: 0.5 }), dark = material({ texture: t, color: '#808080' });
			const leg = cylinder(0.03, 0.4).move(0.2, 0.2, 0.2).name('leg').material(dark);
			add(leg, leg.mirror('x'), leg.mirror('z'), leg.mirror('x').mirror('z'));
			add(box(0.5, 0.05, 0.5, { bevel: 0.01 }).move(0, 0.42, 0).material(wood));
			log('done', { a: 1 });`);
		expect(out.error).toBeUndefined();
		expect(out.log).toEqual(['done {"a":1}']);
		const g = gltfOf(out.glb);
		expect(g.meshes.length).toBe(2);
		expect(g.images.length).toBe(3); // colour, roughness, normal: once each though two materials use them
		for (const m of g.meshes) expect(m.primitives[0].indices).toBeTypeOf('number');
		expect(out.bounds.size[1]).toBeCloseTo(0.445, 3);
		expect(out.loose.loose).toEqual([]);
		expect(out.loose.pieces).toBe(5);
	});

	it('hair: the way it lies turns with the part, a bare piece beside a furry one is bare, eyes carry none', async () => {
		const out = await run(`const hide = material({ color: '#a0622c' });
			add(sphere(0.3, { segments: 8 }).fur((p, n) => [0, 0, -2, n[1] > 0 ? 1 : 0.25]).rotate(0, 90, 0).move(0, 1, 0).material(hide));
			add(box(0.1, 0.1, 0.1).move(0, 0.65, 0).material(hide)); add(sphere(0.05).move(0.3, 1.1, 0).material('#101010'));`);
		expect(out.error).toBeUndefined();
		expect(out.fur).toBe(true);
		const g = gltfOf(out.glb), [coat, eye] = g.meshes.map((/** @type {any} */ m) => m.primitives[0].attributes);
		expect(eye._FUR).toBeUndefined();
		const a = g.accessors[coat._FUR], v = g.bufferViews[a.bufferView], bin = 20 + new DataView(out.glb.buffer, out.glb.byteOffset).getUint32(12, true) + 8;
		const f = new Float32Array(out.glb.slice(bin + v.byteOffset, bin + v.byteOffset + v.byteLength).buffer);
		expect([a.type, a.count]).toEqual(['VEC4', g.accessors[coat.POSITION].count]);
		const kinds = new Set(Array.from({ length: a.count }, (_, i) => [...f.subarray(i * 4, i * 4 + 4)].map((x) => Math.round(x * 100) / 100 + 0).join()));
		expect([...kinds].sort()).toEqual(['-1,0,0,0.25', '-1,0,0,1', '0,0,0,0']);
	});

	it('hair stays on through a mirror, box uvs and a cut; a wrong value names itself', async () => {
		const furs = async (/** @type {string} */ chain) => { const o = await run(`add(${chain});`); return o.error ?? o.fur; };
		expect(await furs(`box(1, 1, 1).fur([1, 0, 0, 1]).mirror('x').uv('box')`)).toBe(true);
		expect(await furs(`cut(box(1, 1, 1).fur(0.5), box(0.3, 0.3, 2))`)).toBe(true);
		expect(await furs(`box(1, 1, 1).fur([1, 0, 0, 1]).refine(0.3)`)).toBe(true);
		expect(await furs(`grid((u, v) => [u, 1, v], 8, 8).fur(1).drape({ pins: 'corners' })`)).toBe(true);
		expect(await furs(`box(1, 1, 1, { div: 4 }).fur(1).wear({ rule: 'edges', color: '#ffffff', width: 0.05 })`)).toBe(true);
		expect(await furs(`box(1, 1, 1)`)).toBe(false);
		expect(await furs(`box(1, 1, 1).fur([1, 0, 0])`)).toContain('fur: a length 0 to 1');
		expect(await furs(`box(1, 1, 1).fur(() => NaN)`)).toContain('fur: a length 0 to 1');
	});

	it('says which piece touches nothing', async () => {
		const out = await run(`add(box(1, 1, 1)); add(sphere(0.1).move(0, 2, 0).name('knob')); add(sphere(0.1).move(0, 0.55, 0));`);
		expect(out.loose.loose).toEqual([{ name: 'knob', piece: 1, center: [0, 2, 0], size: [0.2, 0.2, 0.2] }]);
	});

	it('the same seed gives the same bytes, another seed other bytes', async () => {
		const code = `add(box(1, 1, 1, { div: 8 }).displace((p) => 0.1 * random() + 0.1 * noise(...p)));`;
		const [a, b, c] = [await run(code, { seed: 7 }), await run(code, { seed: 7 }), await run(code, { seed: 8 })];
		expect(Buffer.from(a.glb).equals(Buffer.from(b.glb))).toBe(true);
		expect(Buffer.from(a.glb).equals(Buffer.from(c.glb))).toBe(false);
	});

	// every closed shape: wound outward and about as large as it should be
	const CLOSED = {
		'box(1, 2, 3)': 6,
		'box(1, 1, 1, { bevel: 0.1, segments: 6 })': 0.975,
		'cylinder(0.5, 1, { segments: 96 })': Math.PI / 4,
		'cylinder(0.5, 1, { top: 0, segments: 96 })': Math.PI / 12,
		'sphere(1, { segments: 96 })': (4 / 3) * Math.PI,
		'torus(1, 0.25, { segments: 96, sides: 48 })': 2 * Math.PI ** 2 * 0.0625,
		'lathe([[0, 1], [0.5, 1], [0.5, 0], [0, 0]], { segments: 96 })': Math.PI / 4,
		'tube([[0, 0, 0], [0, 1, 0], [0, 2, 0]], 0.5, { segments: 96 })': Math.PI / 2,
		'sweep(rect(1, 1), [[0, 0, 0], [3, 0, 0]])': 3,
		'extrude([[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]], 0.5)': 1.5,
		'extrude(circle(1, 96), 1, { bevel: 0.02 })': Math.PI,
		'loft([rect(1, 1).map(([x, z]) => [x, 0, z]), rect(1, 1).map(([x, z]) => [x, 1, z])])': 1,
		"box(1, 2, 3).mirror('x')": 6,
		'box(1, 2, 3).scale(-1, 1, 1).rotate(20, 30, 40)': 6,
		'grid((u, v) => [u, 0, -v], 8, 8, { thickness: 0.1 })': 0.1
	};
	for (const [code, want] of Object.entries(CLOSED)) {
		it(code + ' is closed and faces outward', async () => {
			const { Guest, loadSandbox } = await import('../../src/lib/sandbox/engine.js');
			const { GUEST_BUILD } = await import('../../src/lib/sandbox/guestBuild.js');
			const guest = new Guest(await loadSandbox(), {}, ['globalThis.__seed = 1; globalThis.__limits = ' + JSON.stringify(BUILD_LIMITS), GUEST_BUILD]);
			guest.evalScript('add(' + code + ')', 'code.js');
			const meta = JSON.parse(guest.callRaw('__finish', []) ?? '');
			const build = /** @type {any} */ (validateBuild(meta, readBuffers(guest, '__buffers', meta.keys, 1e9)));
			const made = /** @type {any} */ (assembleBuild(build));
			expect(volume(made) / want).toBeGreaterThan(0.97);
			expect(volume(made) / want).toBeLessThan(1.03);
			// closed: every edge is used once each way
			const at = (/** @type {any} */ m, /** @type {number} */ i) => [0, 1, 2].map((k) => Math.round(m.pos[i * 3 + k] * 1e4)).join();
			const edges = new Map();
			for (const m of made.meshes) for (let i = 0; i < m.idx.length; i += 3) for (let k = 0; k < 3; k++) {
				const [a, b] = [at(m, m.idx[i + k]), at(m, m.idx[i + ((k + 1) % 3)])];
				edges.set(a < b ? a + '|' + b : b + '|' + a, (edges.get(a < b ? a + '|' + b : b + '|' + a) ?? 0) + (a < b ? 1 : -1));
			}
			expect([...edges.values()].filter((v) => v !== 0).length).toBe(0);
			guest.dispose();
		});
	}
});

describe('a program that goes wrong', () => {
	it('names its own line', async () => {
		expect(await run('const a = 1;\nconst b = a.x.y;')).toMatchObject({ line: 2, source: 'const b = a.x.y;', error: expect.stringMatching(/^line 2: TypeError: /) });
		expect(await run('add(box(1,1,1));\n\nlet x = ;')).toMatchObject({ line: 3 });
		expect((await run('\nadd(box("wide"));')).line).toBe(2);
	});

	it('an endless loop is stopped, and the next program runs', async () => {
		const out = await run('log("before");\nconst f = () => { while (true) {} };\nf();', { runMs: 300 });
		expect(out.error).toMatch(/^the program ran longer than 0\.3 s and was stopped .* starts at line 2$/);
		expect(out.line).toBe(2);
		expect((await run('add(box(1, 1, 1))')).triangles).toBe(12);
	});

	it('a texture that takes too long names the faster noise', async () => {
		expect((await run('texture(1024, (u, v) => ({ rough: fbm(u * 90, v * 90, 0.5, 8) }));', { runMs: 200 })).error).toMatch(/in texture 1 .*tileNoise/);
		expect((await run('for (;;) {}', { runMs: 100 })).error).not.toMatch(/tileNoise/);
	});
	it('one built-in that works past the deadline is stopped too, and the next program runs', async () => {
		const t0 = performance.now();
		const out = await run('[].indexOf.call({ length: 1e15 }, 1);', { runMs: 200 });
		expect(out.error).toMatch(/ran longer than 0\.2 s .*one call/);
		expect(performance.now() - t0).toBeLessThan(5000);
		expect((await run('add(box(1, 1, 1))')).triangles).toBe(12);
	});

	it('has no network, page, storage, clock or unseeded random', async () => {
		const names = ['fetch', 'XMLHttpRequest', 'WebSocket', 'importScripts', 'indexedDB', 'window', 'document', 'self', 'postMessage', 'process', 'require', 'localStorage', 'setTimeout', '__host', '__limits', '__seed'];
		const out = await run('log(' + JSON.stringify(names) + '.filter((n) => typeof globalThis[n] !== "undefined")); add(box(1, 1, 1));');
		expect(out.log).toEqual(['[]']);
		expect((await run('fetch("https://example.com")')).error).toMatch(/line 1: ReferenceError/);
		expect((await run('import("x").then(log); add(box(1,1,1))')).log ?? []).toEqual([]);
		expect((await run('Math.random()')).error).toMatch(/not available/);
		expect((await run('Date.now()')).error).toMatch(/not available/);
		expect((await run('__bridge.call("anything")')).error).toMatch(/no such host call/);
	});

	it('refuses a huge output, and memory runs out inside the engine', async () => {
		expect((await run('const b = sphere(1, { segments: 256 });\nfor (let i = 0; i < 50; i++) add(b.clone());')).error).toMatch(/line 2: over 150000 triangles/);
		expect((await run('add(grid((u, v) => [u, v, 0], 5000, 5000))')).error).toMatch(/grid nu: 1 to 1024/);
		expect((await run('texture(4096, () => ({ color: "#fff" }))')).error).toMatch(/texture size: 4 to 1024/);
		expect((await run('const a = []; for (;;) a.push(new Uint8Array(1e7));')).error).toMatch(/too much memory/);
		expect((await run('const a = []; for (;;) a.push({ x: [a.length] });')).error).toMatch(/too much memory/);
		expect((await run('add(box(1, 1, 1))')).triangles).toBe(12);
	}, 30000);

	it('the engine full while the result is read: the same words, not broken buffers', async () => {
		const code = 'globalThis.__finish = () => { globalThis.__buffers = { get b0() { const a = []; for (;;) a.push(new Uint8Array(1e6)); } }; return JSON.stringify({ keys: ["b0"], items: [], materials: [], textures: [] }); };';
		expect((await run(code)).error).toMatch(/^the program used too much memory/);
		expect((await run('add(box(1, 1, 1))')).triangles).toBe(12);
	});

	it('refuses NaN and nothing', async () => {
		expect((await run('add(box(1, 1, 1).warp(([x, y, z]) => [x / 0, y, z]).name("lid"))')).error).toMatch(/line 1: add "lid": point 0 has a x that is not a number/);
		expect((await run('add(box(1, NaN, 1))')).error).toMatch(/line 1: box height must be a number/);
		expect((await run('texture(8, () => ({ height: NaN })); const t = texture(8, () => ({ height: NaN })); add(box(1,1,1).material({ texture: t }))')).error).toMatch(/height is not a number/);
		expect((await run('box(1, 1, 1)')).error).toMatch(/call add\(part\)/);
	});

	it('a program that replaces the kit still cannot get past the host', async () => {
		const forge = (/** @type {string} */ meta, /** @type {string} */ buffers) => run('Object.defineProperty(globalThis, "__finish", { value: () => ' + JSON.stringify(meta) + ' }); globalThis.__buffers = ' + buffers + ';');
		expect((await forge('{"items":[{}],"materials":[],"textures":[],"keys":["b0"]}', '{ b0: 5 }')).error).toBeTruthy();
		expect((await forge('{"items":[{"pos":0,"idx":1,"uv":-1,"col":-1,"mat":0}],"materials":[{"texture":-1}],"textures":[],"keys":[1,2]}', '{ b0: new Float32Array(9).buffer, b1: new Uint32Array([0, 1, 99]).buffer }')).error).toMatch(/uses point 99 of 3/);
		expect((await forge('null', '{}')).error).toMatch(/no usable result/);
		expect((await run('Object.defineProperty(globalThis, "__finish", { value: () => "x".repeat(2e7) })')).error).toMatch(/too large/);
	});
});

describe('validateBuild', () => {
	it('takes a plain triangle and refuses every broken count', () => {
		const ok = oneTriangle();
		expect('error' in validateBuild(ok.meta, ok.buffers)).toBe(false);
		const broken = [
			(/** @type {any} */ m) => (m.items[0].pos = 7),
			(/** @type {any} */ m) => (m.items[0].pos = 1.5),
			(/** @type {any} */ m) => (m.items[0].idx = '1'),
			(/** @type {any} */ m) => (m.items[0].uv = 0),
			(/** @type {any} */ m) => (m.items[0].mat = 3),
			(/** @type {any} */ m) => (m.items[0] = null),
			(/** @type {any} */ m) => (m.materials[0].texture = 0),
			(/** @type {any} */ m) => (m.materials[0].rough = 'x'),
			(/** @type {any} */ m) => (m.materials[0].color = [1, 2]),
			(/** @type {any} */ m) => (m.textures = [{ w: 1e9, h: 4 }]),
			(/** @type {any} */ m) => (m.textures = [{ w: 8, h: 8, color: 0, orm: -1, height: -1 }]),
			(/** @type {any} */ m) => (m.materials = Array(99).fill({ texture: -1 }))
		];
		for (const edit of broken) {
			const t = oneTriangle();
			edit(t.meta);
			expect(validateBuild(t.meta, t.buffers), String(edit)).toHaveProperty('error');
		}
	});
});

it('hair from the program is checked: its size, its numbers, its length', () => {
	const furry = (/** @type {number[]} */ ...a) => { const { meta, buffers } = oneTriangle(); meta.items[0] = /** @type {any} */ ({ ...meta.items[0], fur: 2 }); return /** @type {any} */ (validateBuild(meta, [...buffers, f32(...a)])); };
	expect(furry(1, 0, 0, 1).error).toContain('its fur does not fit');
	expect(furry(1, 0, 0, NaN, 0, 0, 0, 1, 0, 0, 0, 1).error).toContain('its fur is not a number');
	expect(furry(Infinity, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1).error).toContain('its fur is not a number');
	expect([...furry(0, 5, 0, 9, 0, 0, 0, -1, 0, 0, 0, 0.5).items[0].fur]).toEqual([0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0.5]);
});
it('many pieces that name one buffer are refused, not copied', () => {
	const pos = new Uint8Array(new Float32Array(300_000 * 3).buffer), idx = new Uint8Array(new Uint32Array([0, 1, 2]).buffer);
	const items = Array.from({ length: 2000 }, () => ({ pos: 0, idx: 1, uv: -1, col: -1, mat: 0 }));
	const before = process.memoryUsage().arrayBuffers;
	expect(validateBuild({ items, materials: [{ texture: -1 }], textures: [] }, [pos, idx])).toHaveProperty('error');
	expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(50e6);
});

describe('the small things', () => {
	it('flat heights give a flat normal map; a slope to the right leans left', () => {
		expect([...normalPixels({ w: 4, h: 4, bump: 1, has: {}, color: null, orm: null, height: new Float32Array(16) }).slice(0, 3)]).toEqual([128, 128, 255]);
		const slope = normalPixels({ w: 4, h: 4, bump: 0.5, has: {}, color: null, orm: null, height: new Float32Array(16).map((_, i) => (i % 4) / 4) });
		expect(slope[3]).toBeLessThan(128);
		expect(slope[4]).toBe(128);
	});
	it('codeError without a stack is still a message', () => expect(codeError(new Error('x'), 'a')).toEqual({ error: 'x' }));
	it('a thrown error with a very long name gives a short answer', () => {
		const r = codeError({ name: 'N'.repeat(5e6), message: 'boom' }, 'a');
		expect(r.error.length).toBeLessThan(700);
		expect(r.error).toMatch(/^N{80}: boom$/);
		expect(codeError({ name: 'TypeError', message: 'x is not a function' }, 'a').error).toBe('TypeError: x is not a function');
	});
	it('a wrap too small to scale by is not taken that way, and a uv has a largest size (no texture coordinate may become infinite)', () => {
		const wrapOf = (/** @type {any} */ wrap) => {
			const t = oneTriangle();
			t.meta.items[0].wrap = wrap;
			return /** @type {any} */ (validateBuild(t.meta, t.buffers)).items[0].wrap;
		};
		expect(wrapOf([2, 0])).toEqual([2, 0]); // 0 = not wrapped that way
		// per way round: too small = not wrapped that way (the tile scale stays, as for 0), too large = the most
		expect(wrapOf([1e-310, 1])).toEqual([0, 1]);
		expect(wrapOf([1, 1e-9])).toEqual([1, 0]);
		expect(wrapOf([1, 1e12])).toEqual([1, 1e6]);
		expect(wrapOf([-3, NaN])).toEqual([0, 0]);
		expect(wrapOf([1, '2'])).toBe(null);
		expect(wrapOf([0.001, 1000])).toEqual([0.001, 1000]);
		const uvOf = (/** @type {number} */ big) => {
			const t = oneTriangle();
			t.meta.items[0].uv = 2;
			t.buffers.push(f32(0, 0, 1, 0, 0, big));
			return /** @type {any} */ (validateBuild(t.meta, t.buffers));
		};
		expect(uvOf(1e6).error).toBeUndefined();
		expect(uvOf(1e30).error).toMatch(/a uv is not a number, or over/);
		expect(uvOf(-1e30).error).toMatch(/a uv is not a number, or over/);
	});
	it('the page keeps its 250 ms: a longer deadline is refused there', () => {
		expect(ENTRY_DEADLINE_MS).toBe(250);
		/** @type {any} */ (globalThis).window = {};
		try {
			expect(() => setWorkerDeadline(1000)).toThrow(/entry deadline/);
		} finally {
			delete (/** @type {any} */ (globalThis).window);
		}
	});
	it('a worker that never answers is terminated, and the next one may run', async () => {
		let ended = 0;
		setBuildWorkerFactory(() => /** @type {any} */ ({ postMessage() {}, terminate: () => ended++ }));
		const first = runBuildCode({ code: '1' }, { killMs: 30 });
		expect((await runBuildCode({ code: '2' })).busy).toBe(true);
		expect((await first).error).toMatch(/was stopped/);
		expect(ended).toBe(1);
		expect((await runBuildCode({ code: '3' }, { killMs: 30 })).busy).toBeUndefined();
	});
});
