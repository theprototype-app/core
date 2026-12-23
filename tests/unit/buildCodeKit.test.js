// The build kit's later helpers, each run as a program in the real guest engine: cut, holes, beam, fillet on a path,
// resample, a colour per copy, lettering, the noise fast paths, and what the errors say about cost.
import { describe, it, expect } from 'vitest';
import { runBuildProgram } from '../../src/lib/sandbox/buildCodeRun.js';

const run = async (/** @type {string} */ code, /** @type {any} */ opts = {}) => /** @type {any} */ (await runBuildProgram({ code, seed: 1, name: 'T' }, opts));
/** a part's volume by the divergence sum, and how far its surface is from closed (0 = watertight) */
const SOLID = `const solid = (p) => { let v = 0, n = [0, 0, 0]; for (const it of p.items) for (let i = 0; i < it.idx.length; i += 3) { const [a, b, c] = [0, 1, 2].map((k) => Array.from(it.pos.slice(it.idx[i + k] * 3, it.idx[i + k] * 3 + 3))); v += vec.dot(a, vec.cross(b, c)) / 6; const x = vec.cross(vec.sub(b, a), vec.sub(c, a)); n = vec.add(n, x); } return [v.toFixed(4), vec.len(n).toFixed(4)]; };`;

describe('cut(part, tool)', () => {
	it('a box through a box leaves the right volume, closed', async () => {
		const out = await run(SOLID + `const p = cut(box(1, 1, 1), box(0.5, 0.5, 2)); log(...solid(p)); add(p);`);
		expect(out.error).toBeUndefined();
		expect(out.log[0]).toBe('0.7500 0.0000');
	});
	it('round tools, a notch at an edge, and a tool that misses', async () => {
		const out = await run(SOLID + `
			log(...solid(cut(box(1, 1, 1), cylinder(0.25, 2, {segments: 48}))));
			log(...solid(cut(box(1, 1, 1, {bevel: 0.05}), box(0.4, 0.4, 0.4).move(0.5, 0.5, 0))));
			const far = cut(box(1, 1, 1), box(0.2, 0.2, 0.2).move(3, 0, 0)); log(far.items[0].idx.length / 3);
			log(...solid(cut(sphere(0.5), sphere(0.3).move(0.4, 0, 0))));
			add(far);`);
		expect(out.error).toBeUndefined();
		const [v, open] = out.log[0].split(' ').map(Number);
		expect(v).toBeCloseTo(1 - 0.5 * 48 * Math.sin((2 * Math.PI) / 48) * 0.0625, 3);
		expect(open).toBe(0);
		expect(Number(out.log[1].split(' ')[1])).toBeLessThan(0.001);
		expect(out.log[2]).toBe('12');
		expect(Number(out.log[3].split(' ')[1])).toBeLessThan(0.001);
	}, 20000); // four cuts: 3.4 s on the CI runner, which is not always this fast
	it('keeps the part\'s material and the tool\'s own, and says when a part is too fine', async () => {
		const out = await run(`add(cut(box(1, 1, 1).material("#ff0000"), box(0.5, 0.5, 2).material("#00ff00")));`);
		expect(out.meshes).toBe(2);
		expect((await run(`add(cut(sphere(1, {segments: 128}), box(1, 1, 1)));`)).error).toMatch(/cut: \d+ and 12 triangles/);
	});
});

it('extrude holes: right through, closed, with and without a bevel; a hole outside is refused', async () => {
	const out = await run(SOLID + `
		const holes = [circle(0.1, 24).map(([x, y]) => [x - 0.25, y]), rect(0.2, 0.2).map(([x, y]) => [x + 0.25, y])];
		log(...solid(extrude(rect(1, 0.6), 0.1, {holes})));
		log(...solid(extrude(rect(1, 0.6, 0.05), 0.1, {holes, bevel: 0.01})));
		add(extrude(rect(1, 0.6), 0.1, {holes}));`);
	expect(out.error).toBeUndefined();
	const hole = 12 * Math.sin((2 * Math.PI) / 24) * 0.01;
	const [v, open] = out.log[0].split(' ').map(Number);
	expect(v).toBeCloseTo((0.6 - hole - 0.04) * 0.1, 4);
	expect(open).toBeLessThan(0.001);
	expect(Number(out.log[1].split(' ')[1])).toBeLessThan(0.001);
	expect((await run(`add(extrude(rect(1, 1), 0.1, {holes: [rect(0.2, 0.2).map(([x, y]) => [x + 3, y])]}));`)).error).toMatch(/hole 0 is not inside/);
});

it('beam runs from a to b; fillet rounds a 3D path and keeps its ends; resample is even', async () => {
	const out = await run(`
		const b = beam([0, 0, 0], [0, 2, 0], 0.1, 0.2).bounds(); log(b.size.map((v) => v.toFixed(2)));
		const c = beam([0, 1, 0], [3, 1, 0], 0.1, 0.2, {bevel: 0.01}).bounds(); log(c.size.map((v) => v.toFixed(2)), c.center.map((v) => v.toFixed(2)));
		const f = fillet([[0, 0, 0], [1, 0, 0], [1, 1, 0]], 0.2, {closed: false, segments: 6}); log(f.length, f[0], f.at(-1), f.every((p) => vec.len(vec.sub(p, [1, 0, 0])) > 0.05));
		const r = resample([[0, 0], [1, 0], [1, 3]], 5); log(r);
		const s = resample(circle(1, 7), 20, true), d = s.map((p, i) => Math.hypot(p[0] - s[(i + 1) % 20][0], p[1] - s[(i + 1) % 20][1])); log(Math.max(...d) / Math.min(...d) < 1.12);
		add(beam([0, 0, 0], [1, 1, 1]));`);
	expect(out.error).toBeUndefined();
	expect(out.log).toEqual(['["0.10","2.00","0.20"]', '["3.00","0.20","0.10"] ["1.50","1.00","0.00"]', '9 [0,0,0] [1,1,0] true', '[[0,0],[1,0],[1,1],[1,2],[1,3]]', 'true']);
});

it('scatter: a colour per copy', async () => {
	const out = await run(`const p = scatter(box(0.1, 0.1, 0.1), 3, (i) => ({at: [i, 0, 0], color: ['#ff0000', '#00ff00', '#0000ff'][i]})); log(p.items.map((it) => Array.from(it.col.slice(0, 3)))); add(p);`);
	expect(out.log).toEqual(['[[1,0,0],[0,1,0],[0,0,1]]']);
});

it('lettering: strokes to build from, and a mask for a texture that reads left to right', async () => {
	const out = await run(`
		const l = letters("L1", 0.6); log(l.length, l[0].map((p) => p.map((v) => +v.toFixed(3))));
		const m = textMask("L", {width: 0.5, weight: 0.2}); let left = 0, right = 0, low = 0, high = 0;
		for (let y = 0; y < 60; y++) for (let x = 0; x < 60; x++) { const u = (x + 0.5) / 60, v = (y + 0.5) / 60, k = m(u, v); if (u < 0.5) left += k; else right += k; if (v < 0.5) low += k; else high += k; }
		log(left > right * 1.5, low > high * 1.2, m(0.02, 0.02));
		add(...letters("OK-7", 0.2).map((p) => tube(p.map(([x, y]) => [x, y, 0]), 0.01)));`);
	expect(out.error).toBeUndefined();
	expect(out.log).toEqual(['3 [[0,0.6],[0,0],[0.4,0]]', 'true true 0']);
	expect((await run(`letters("\u00e9")`)).error).toMatch(/letters: no/);
});

it('the noise a texture reads row by row is the noise a program reads anywhere', async () => {
	const out = await run(`
		let far = 0, n = 0;
		const probe = (u, v, a) => { for (const [fu, o, fv] of [[8, 3, 8], [3, 4, 24], [70, 2, 5], [1, 1, 1]]) { const here = tileNoise(u, v, fu, o, fv), beside = tileNoise(u + 1e-9, v, fu, o, fv); far = Math.max(far, Math.abs(here - beside)); n++; } };
		const t = texture([64, 40], (u, v) => { probe(u, v); if (u > 0.5 && u < 0.52 && v > 0.5 && v < 0.53) texture(8, (a, b) => { probe(a, b); return {height: a}; }); return {height: v}; });
		log(n, far < 1e-5, tileNoise(0.25, 0.3, 6) === tileNoise(1.25, 0.3, 6));
		add(box(1, 1, 1).material(material({texture: t})));`);
	expect(out.error).toBeUndefined();
	expect(out.log[0]).toMatch(/^\d{5} true true$/);
});

it('over the triangle limit: what cost what; out of time: what was running', async () => {
	const over = await run(`add(sphere(1, {segments: 200}).name("ball")); for (let i = 0; i < 9; i++) add(sphere(1, {segments: 200}).move(i, 0, 0).name("bead"));`);
	expect(over.error).toMatch(/over 150000 triangles\. So far: bead \d+ \(\d+ pieces\), ball \d+/);
	expect(over.line).toBe(1);
	const slow = await run(`texture(64, () => ({height: 0}));\ntexture(1024, (u, v) => { let s = 0; for (let i = 0; i < 1e4; i++) s += i; return {height: s}; });`, { runMs: 400 });
	expect(slow.error).toMatch(/longer than 0\.4 s and was stopped \(in texture 2 \(1024 px\)/);
});

it('noise at a place that is no number leaves the next call right', async () => {
	const after = await run('noise(0.2, 0.3, NaN); log(noise(0.2, 0.3, 0.5)); add(box(1, 1, 1));');
	const plain = await run('log(noise(0.2, 0.3, 0.5)); add(box(1, 1, 1));');
	expect(after.log).toEqual(plain.log);
});
