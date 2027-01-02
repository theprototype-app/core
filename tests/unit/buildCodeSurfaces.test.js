// The build kit's surface helpers, each run as a program in the real guest engine: refine, wear, relief, drape, shade.
// The guest only marks; the host does the work on checked data (sandbox/buildSurfaces.js).
import { describe, it, expect, vi } from 'vitest';
import { runBuildProgram } from '../../src/lib/sandbox/buildCodeRun.js';
import { shapeSurfaces } from '../../src/lib/sandbox/buildSurfaces.js';
import { validateBuild } from '../../src/lib/sandbox/buildCodeCore.js';

vi.setConfig({ testTimeout: 60_000 }); // whole programs in the guest engine, beside other work
const run = async (/** @type {string} */ code, /** @type {any} */ opts = {}) => /** @type {any} */ (await runBuildProgram({ code, seed: 1, name: 'T' }, opts));
/** the GLB's JSON and a reader of its accessors */
function open(/** @type {any} */ out) {
	expect(out.error).toBeUndefined();
	const b = out.glb, v = new DataView(b.buffer, b.byteOffset), n = v.getUint32(12, true);
	const g = JSON.parse(new TextDecoder().decode(b.subarray(20, 20 + n))), at = 28 + n;
	const read = (/** @type {number} */ i) => {
		const a = g.accessors[i], w = g.bufferViews[a.bufferView], T = /** @type {any} */ ({ 5126: Float32Array, 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array })[a.componentType];
		return new T(b.slice(at + w.byteOffset, at + w.byteOffset + w.byteLength).buffer);
	};
	return { g, mesh: (m = 0) => { const p = g.meshes[m].primitives[0]; return { pos: read(p.attributes.POSITION), col: p.attributes.COLOR_0 === undefined ? null : read(p.attributes.COLOR_0), idx: read(p.indices) }; } };
}
/** the mean red of the vertices a test picks */
const red = (/** @type {any} */ m, /** @type {(p: number[]) => boolean} */ where) => {
	let s = 0, n = 0;
	for (let i = 0; i < m.pos.length / 3; i++) if (where([m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]])) (s += m.col[i * 4]), n++;
	expect(n).toBeGreaterThan(0);
	return s / n;
};
const SOLID = `const solid = (p) => { let v = 0, n = [0, 0, 0]; for (const it of p.items) for (let i = 0; i < it.idx.length; i += 3) { const [a, b, c] = [0, 1, 2].map((k) => Array.from(it.pos.slice(it.idx[i + k] * 3, it.idx[i + k] * 3 + 3))); v += vec.dot(a, vec.cross(b, c)) / 6; n = vec.add(n, vec.cross(vec.sub(b, a), vec.sub(c, a))); } return [v.toFixed(4), vec.len(n).toFixed(4)]; };`;

describe('refine', () => {
	it('splits every long side (a flat quad keeps its diagonal), keeps the shape and leaves no crack', async () => {
		const out = await run(SOLID + `const p = box(1, 1, 1).refine(0.2); log(...solid(p)); let long = 0; const seen = new Map();
			const key = (it, v) => [0, 1, 2].map((k) => Math.round(it.pos[v * 3 + k] * 1e4)).join();
			for (const it of p.items) for (let i = 0; i < it.idx.length; i += 3) for (let k = 0; k < 3; k++) { const a = it.idx[i + k], b = it.idx[i + (k + 1) % 3]; long = Math.max(long, Math.hypot(...[0, 1, 2].map((c) => it.pos[a * 3 + c] - it.pos[b * 3 + c]))); const e = [key(it, a), key(it, b)].sort().join('|'); seen.set(e, (seen.get(e) || 0) + 1); }
			log(long <= 0.2001 * Math.SQRT2, [...seen.values()].every((n) => n === 2)); add(p);`);
		expect(out.error).toBeUndefined();
		expect(out.log).toEqual(['1.0000 0.0000', 'true true']);
	});
	it('a bevelled box does not explode into slivers', async () => {
		const out = await run(`const n = (p) => p.items.reduce((s, i) => s + i.idx.length / 3, 0), sides = (p, e) => { let l = 0; for (const it of p.items) for (let i = 0; i < it.idx.length; i++) { const a = it.idx[i], b = it.idx[i % 3 === 2 ? i - 2 : i + 1]; l = Math.max(l, Math.hypot(...[0, 1, 2].map((c) => it.pos[a * 3 + c] - it.pos[b * 3 + c]))); } return l <= e * Math.SQRT2 * 1.001 ? 'fine' : l; }; const p = box(1.2, 0.06, 0.7, {bevel: 0.008}).refine(0.04); log(n(p), sides(p, 0.04)); const q = box(0.07, 0.72, 0.07, {bevel: 0.006}).refine(0.035); log(n(q), sides(q, 0.035)); add(p, q);`);
		expect(out.error).toBeUndefined();
		expect(Number(out.log[0].split(' ')[0])).toBeLessThan(18000);
		expect(Number(out.log[1].split(' ')[0])).toBeLessThan(7000);
		expect(out.log.map((/** @type {string} */ l) => l.split(' ')[1])).toEqual(['fine', 'fine']);
	});
	it('names its limit', async () => expect((await run(`add(box(10, 10, 10).refine(0.001))`)).error).toMatch(/refine: over 150000 triangles/));
});

describe('wear', () => {
	it('edges: the rim takes the paint, the middle of a face keeps the material\'s colour', async () => {
		const { g, mesh } = open(await run(`add(box(1, 1, 1).refine(0.05).material({color: "#000000", rough: 0.5}).wear({rule: "edges", color: "#ffffff", width: 0.1, uneven: 0}));`));
		const m = mesh();
		expect(red(m, (p) => p.filter((v) => Math.abs(v) > 0.499).length >= 2)).toBeGreaterThan(200);
		expect(red(m, (p) => p.filter((v) => Math.abs(v) < 0.3).length === 2)).toBe(0);
		expect(g.materials[0].pbrMetallicRoughness.baseColorFactor.slice(0, 3)).toEqual([1, 1, 1]);
	});
	it('contact: only near another part; uneven leaves gaps', async () => {
		const code = (/** @type {number} */ u) => `add(box(4, 0.2, 4).move(0, -0.1, 0).refine(0.1).material("#000000").wear({rule: "contact", color: "#ffffff", width: 0.3, uneven: ${u}, patch: 0.2})); add(box(1, 1, 1).move(0, 0.5, 0).material("#0000ff"));`;
		const at = (/** @type {number[]} */ p) => p[1] > -0.01 && Math.abs(p[0]) < 0.45 && Math.abs(p[2]) < 0.45;
		const even = open(await run(code(0))).mesh(0), gaps = open(await run(code(1))).mesh(0);
		expect(red(even, at)).toBe(255);
		expect(red(even, (p) => Math.abs(p[0]) > 1)).toBe(0);
		expect(red(gaps, at)).toBeLessThan(230);
	});
	it('says when it found no edge or the part is too coarse, and names a wrong key on its line', async () => {
		expect((await run(`add(sphere(1, {segments: 48}).name("ball").wear({rule: "cavity", color: "#fff"}));`)).surfaces.join()).toMatch(/wear "cavity".*ball.*found no/);
		expect((await run(`add(box(1, 1, 1).name("crate").wear({rule: "edges", color: "#fff", width: 0.02}));`)).surfaces.join()).toMatch(/crate.*too coarse.*refine/);
		expect((await run(`\nadd(box(1, 1, 1).wear({rule: "edges", colour: "#fff"}));`)).error).toMatch(/line 2.*wear: no "colour"/);
		expect((await run(`add(box(1, 1, 1).wear({rule: "rust"}));`)).error).toMatch(/edges, cavity, contact/);
	});
});

describe('relief', () => {
	it('makes a normal map without a texture, and one beside a colour texture', async () => {
		const plain = open(await run(`add(box(1, 1, 1).material({color: "#888", tile: 0.5, relief: {kind: "leather"}}));`)).g;
		expect(plain.images.length).toBe(1);
		expect(plain.materials[0].normalTexture.index).toBe(0);
		const both = open(await run(`const t = texture(64, (u, v) => ({color: [u, v, 0], height: tileNoise(u, v, 4)})); add(box(1, 1, 1).material({texture: t, relief: {kind: "weave", scale: 0.05}}), box(1, 1, 1).move(2, 0, 0).material({texture: t}));`)).g;
		expect(both.images.length).toBe(3); // colour once, two normal maps
		expect(both.materials[0].pbrMetallicRoughness.baseColorTexture.index).toBe(both.materials[1].pbrMetallicRoughness.baseColorTexture.index);
		expect(both.materials[0].normalTexture.index).not.toBe(both.materials[1].normalTexture.index);
	});
	it('refuses an unknown kind and counts against the pixels', async () => {
		expect((await run(`add(box(1, 1, 1).material({relief: {kind: "fur"}}));`)).error).toMatch(/relief kind: one of weave/);
		expect((await run(`for (let i = 0; i < 6; i++) add(box(1, 1, 1).move(i * 2, 0, 0).material({name: "m" + i, relief: {kind: "grit", scale: 0.008 + i / 1000}}));`)).error).toMatch(/pixels in all/);
	});
});

describe('drape', () => {
	it('falls on what was added before it, hangs from its pins and does not pass through', async () => {
		const out = await run(`add(box(1, 1, 1).move(0, 0.5, 0).material("#ff0000")); add(grid((u, v) => [(u - 0.5) * 2, 1.2, (v - 0.5) * 2], 24, 24).material({color: "#00ff00", doubleSide: true}).name("cloth").drape({weight: 0.8}));`);
		const m = open(out).mesh(1);
		let lo = 9, inside = 0, top = 0;
		for (let i = 0; i < m.pos.length; i += 3) { const [x, y, z] = m.pos.subarray(i, i + 3); lo = Math.min(lo, y); if (Math.abs(x) < 0.48 && Math.abs(z) < 0.48) { if (y < 0.98) inside++; else top++; } }
		expect(lo).toBeLessThan(0.7);
		expect(lo).toBeGreaterThan(-0.01);
		expect(inside).toBe(0);
		expect(top).toBeGreaterThan(20);
		expect(out.surfaces.join()).toMatch(/drape "cloth": .*touch/);
	}, 60_000);
	it('too few points and too many cloths are said in words', async () => {
		expect((await run(`add(grid((u, v) => [u, 1, v], 3, 3).drape());`)).error).toMatch(/too few to fold/);
		expect((await run(`for (let i = 0; i < 9; i++) add(grid((u, v) => [u + i * 2, 1, v], 10, 10).drape());`)).error).toMatch(/at most 8/);
	});
});

describe('shade', () => {
	it('darkens where two parts meet and leaves the open top alone', async () => {
		const code = `add(merge(box(4, 0.2, 4).move(0, -0.1, 0), box(1, 1, 1).move(0, 0.5, 0)).refine(0.1).material("#ffffff"));`;
		expect(open(await run(code)).mesh().col).toBe(null);
		const m = open(await run(code + 'shade({reach: 0.4, ground: false});')).mesh();
		const near = red(m, (p) => Math.abs(p[1]) < 0.001 && Math.max(Math.abs(p[0]), Math.abs(p[2])) > 0.5 && Math.max(Math.abs(p[0]), Math.abs(p[2])) < 0.62);
		expect(near).toBeLessThan(200);
		expect(red(m, (p) => p[1] > 0.99)).toBe(255);
		expect(red(m, (p) => Math.abs(p[1]) < 0.001 && Math.abs(p[0]) > 1.5)).toBeGreaterThan(250);
	});
	it('a two-sided sheet lying on something takes its open side, whichever way it was wound', async () => {
		for (const [x, z] of [['u', 'v'], ['v', 'u']]) {
			const m = open(await run(`add(box(1, 0.5, 1).move(0, 0.25, 0).material("#0000ff")); add(grid((u, v) => [${x} * 0.8 - 0.4, 0.505, ${z} * 0.8 - 0.4], 16, 16).material({color: "#ffffff", doubleSide: true})); shade({reach: 0.3});`)).mesh(1);
			expect(red(m, (p) => Math.abs(p[0]) < 0.3 && Math.abs(p[2]) < 0.3), x).toBeGreaterThan(245);
		}
	});
	it('a coarse part is named, and a run out of time leaves the shading out, not the object', async () => {
		expect((await run(`add(box(4, 0.2, 4)); shade({reach: 0.2});`)).surfaces.join()).toMatch(/shade: .*too coarse/);
		const late = await run(`add(sphere(1, {segments: 96})); shade();`, { surfaceMs: 0 });
		expect(late.error).toBeUndefined();
		expect(late.surfaces.join()).toMatch(/shade: left out/);
	});
});

it('the host checks every mark again', () => {
	const f = (/** @type {number[]} */ ...a) => new Uint8Array(new Float32Array(a).buffer), u = (/** @type {number[]} */ ...a) => new Uint8Array(new Uint32Array(a).buffer);
	const base = (/** @type {any} */ extra, /** @type {any} */ item = {}, /** @type {any} */ mat = {}) => validateBuild({ items: [{ pos: 0, idx: 1, uv: -1, col: -1, mat: 0, crease: 35, wrap: null, name: 'a', ...item }], materials: [{ texture: -1, ...mat }], textures: [], ...extra }, [f(0, 0, 0, 1, 0, 0, 0, 1, 0), u(0, 1, 2)]);
	expect(/** @type {any} */ (base({})).error).toBeUndefined();
	const bad = [
		base({ wears: 5 }), base({ wears: Array(17).fill({ rule: 'edges' }) }), base({ wears: [{ rule: 'top' }] }), base({ wears: [{ rule: 'edges', color: ['x'] }] }), base({ wears: [{ rule: 'edges', width: '1' }] }), base({ wears: [{ rule: 'edges', width: -1 }] }),
		base({}, { wear: [0] }), base({ wears: [{ rule: 'edges', color: [1, 1, 1] }] }, { wear: [0, 0, 0, 0, 0] }), base({}, { drape: 1 }), base({}, { drape: { weight: 'x' } }), base({}, { drape: { pins: 'all' } }), base({}, { drape: { pins: [[0, NaN, 0]] } }), base({}, { drape: { pins: Array(65).fill([0, 0, 0]) } }), base({}, { drape: { thickness: 5 } }),
		base({ shade: 1 }), base({ shade: { reach: 'x' } }), base({ shade: { strength: 9 } }), base({}, {}, { relief: 3 }), base({}, {}, { relief: { kind: 5 } }), base({}, {}, { relief: { kind: 'grit', scale: '1' } })
	];
	for (const [i, b] of bad.entries()) expect(/** @type {any} */ (b).error, 'case ' + i).toBeTypeOf('string');
});

describe('the work stays bounded', () => {
	/** many long separate wedges with one kind of wear; how many map entries the host makes for them */
	const entries = (/** @type {number} */ width, /** @type {number} */ end) => {
		const pos = [], idx = [];
		for (let i = 0; i < 200; i++) { const o = pos.length / 3, y = i * 0.01; pos.push(0, y, 0, 1.4, y, 0, 0, y - 0.004, 0.004, 0, y - 0.004, -0.004); idx.push(o + 1, o, o + 2, o, o + 1, o + 3); }
		const build = /** @type {any} */ ({ items: [{ pos: new Float32Array(pos), idx: new Uint32Array(idx), uv: null, col: null, mat: 0, crease: 35, wrap: null, name: 'w', wear: [0], drape: null }], materials: [{ color: [1, 1, 1], tile: 1, texture: -1, relief: null, normals: -1, doubleSide: false }], textures: [], shade: null, wears: [{ rule: 'edges', color: [1, 0, 0], width, angle: 20, uneven: 0, patch: 0, strength: 1 }] });
		const set = vi.spyOn(Map.prototype, 'set');
		try { return { notes: /** @type {any} */ (shapeSurfaces(build, end)).notes.join(), sets: set.mock.calls.length }; } finally { set.mockRestore(); }
	};
	it('a very thin wear makes no huge grid', () => {
		expect(entries(0.05, performance.now() + 60_000).notes).not.toMatch(/found no/);
		expect(entries(0.0001, performance.now() + 60_000).sets).toBeLessThan(60_000);
	});
	it('out of time, a wear is left out before its edges are looked for', () => {
		const late = entries(0.05, performance.now() - 1);
		expect(late.notes).toMatch(/left out, it took too long/);
		expect(late.sets).toBeLessThan(20);
	});
});
