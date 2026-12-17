// @ts-nocheck: geometry fixtures built from plain arrays
// Light probes: the probe bake's maths, in node.
import { describe, it, expect } from 'vitest';
import { buildBvh } from '../../src/lib/bake/bakeTraceCore.js';
import { sphereDirs, bakeProbes, sampleProbes, planProbeGrid, shIrradiance, toHalf, fromHalf, packProbeBlob, unpackProbeBlob, PROBE_VALID, PROBE_BLOCKED } from '../../src/lib/bake/probeBakeCore.js';

/** two triangles of a quad, wound so the normal points away from `away` */
function quad(a, b, c, d, away) {
	const e1 = b.map((v, i) => v - a[i]), e2 = c.map((v, i) => v - a[i]);
	const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
	const toAway = a.map((v, i) => away[i] - v);
	const flip = n[0] * toAway[0] + n[1] * toAway[1] + n[2] * toAway[2] > 0;
	return flip ? [...a, ...c, ...b, ...a, ...d, ...c] : [...a, ...b, ...c, ...a, ...c, ...d];
}
/** a closed box with outward faces */
function box(min, max) {
	const [x0, y0, z0] = min, [x1, y1, z1] = max;
	const c = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
	return [
		...quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], c),
		...quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], c),
		...quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], c),
		...quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], c),
		...quad([x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1], c),
		...quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], c)
	];
}
const L = 200;
const floor = quad([-L, 0, -L], [-L, 0, L], [L, 0, L], [L, 0, -L], [0, -1, 0]);
const sun = { type: 'dir', dx: 0, dy: 1, dz: 0, r: 1, g: 1, b: 1 };

function bake(tris, triAlbedo, grid, lights = [sun], rays = 2048) {
	const t = new Float32Array(tris);
	const bvh = buildBvh(t);
	const n = t.length / 9;
	const albedo = new Float32Array(n * 3);
	for (let i = 0; i < n; i++) albedo.set(triAlbedo(i), i * 3);
	const sh = new Float32Array(grid.count * 27);
	const valid = new Uint8Array(grid.count);
	bakeProbes({ bvh, albedo, lights, dirs: sphereDirs(rays), bias: 1e-3, far: 1e3 }, grid, sh, valid);
	return { sh, valid };
}
const one = (p) => ({ origin: p, step: [1, 1, 1], dims: [1, 1, 1], count: 1 });

describe('probe bake', () => {
	it('a probe over a sunlit red floor gets red light from below and none from above', () => {
		const { sh, valid } = bake(floor, () => [1, 0, 0], one([0, 1, 0]));
		expect(valid[0]).toBe(PROBE_VALID);
		const down = shIrradiance(sh, 0, 0, -1, 0, [0, 0, 0]);
		const up = shIrradiance(sh, 0, 0, 1, 0, [0, 0, 0]);
		// an infinite Lambert floor of albedo 1 under E = 1 has radiance 1/PI; a face looking at it gets E = 1
		expect(down[0]).toBeGreaterThan(0.9);
		expect(down[0]).toBeLessThan(1.1);
		expect(down[1]).toBe(0);
		expect(Math.abs(up[0])).toBeLessThan(0.1);
	});

	it('the same probe under no light is black, and in shadow it is dark', () => {
		const dark = bake(floor, () => [1, 1, 1], one([0, 1, 0]), []);
		expect(Math.max(...dark.sh)).toBe(0);
		// a roof over the probe (big enough that most floor seen is shaded)
		const roof = quad([-20, 3, -20], [20, 3, -20], [20, 3, 20], [-20, 3, 20], [0, 4, 0]);
		const lit = bake(floor, () => [1, 1, 1], one([0, 1, 0]));
		const shaded = bake([...floor, ...roof], () => [1, 1, 1], one([0, 1, 0]));
		const a = shIrradiance(lit.sh, 0, 0, -1, 0, [0, 0, 0])[0];
		const b = shIrradiance(shaded.sh, 0, 0, -1, 0, [0, 0, 0])[0];
		expect(b).toBeLessThan(a * 0.2);
	});

	it('a probe buried in a closed box is invalid and sampling skips it', () => {
		const tris = [...floor, ...box([1.5, 0, -0.5], [2.5, 2, 0.5])];
		const grid = { origin: [0, 1, 0], step: [2, 1, 1], dims: [2, 1, 1], count: 2 };
		const { sh, valid } = bake(tris, () => [1, 1, 1], grid, [sun], 512);
		expect(Array.from(valid, (f) => f & PROBE_VALID)).toEqual([1, 0]);
		expect(valid[0] & PROBE_BLOCKED[0]).toBeTruthy(); // the box wall sits between them
		const out = new Float32Array(27);
		const w = sampleProbes(grid, sh, valid, 1, 1, 0, out); // halfway: only the open probe counts
		expect(w).toBeCloseTo(0.5, 3);
		for (let k = 0; k < 27; k++) expect(out[k]).toBeCloseTo(sh[k], 5);
	});

	it('sampling interpolates linearly between two valid probes', () => {
		const grid = { origin: [0, 0, 0], step: [1, 1, 1], dims: [2, 1, 1], count: 2 };
		const sh = new Float32Array(54);
		sh[0] = 1;
		sh[27] = 3;
		const out = new Float32Array(27);
		sampleProbes(grid, sh, new Uint8Array([1, 1]), 0.25, 0, 0, out);
		expect(out[0]).toBeCloseTo(1.5, 5);
	});

	it('the grid shrinks to the probe cap', () => {
		const g = planProbeGrid({ min: [-6, 0, -4], max: [6, 4, 4] }, 1, 300);
		expect(g.count).toBeLessThanOrEqual(300);
		expect(g.dims[0] * g.dims[1] * g.dims[2]).toBe(g.count);
		expect(g.origin[1]).toBeCloseTo(0.25);
	});

	it('a thin wall blocks the edge between two probes and the dark side stays dark', () => {
		// a 4 cm wall at x = 1 and a roof over x > 1: left lit, right in shade
		const wall = box([0.98, 0, -50], [1.02, 10, 50]);
		const roof = quad([1, 3, -50], [60, 3, -50], [60, 3, 50], [1, 3, 50], [5, 4, 0]);
		const grid = { origin: [0.5, 1, 0], step: [1, 1, 1], dims: [2, 1, 1], count: 2 };
		const { sh, valid } = bake([...floor, ...wall, ...roof], () => [1, 1, 1], grid, [sun], 1024);
		expect(valid[0] & PROBE_VALID).toBeTruthy();
		expect(valid[1] & PROBE_VALID).toBeTruthy();
		expect(valid[0] & PROBE_BLOCKED[0]).toBeTruthy();
		const down = (out) => shIrradiance(out, 0, 0, -1, 0, [0, 0, 0])[0];
		const left = down(sh), right = down(sh.subarray(27));
		expect(right).toBeLessThan(left * 0.3);
		const out = new Float32Array(27);
		sampleProbes(grid, sh, valid, 1.4, 1, 0, out); // just behind the wall, on the dark side
		expect(down(out)).toBeCloseTo(right, 4);
		sampleProbes(grid, sh, valid, 0.6, 1, 0, out);
		expect(down(out)).toBeCloseTo(left, 4);
		// counterfactual: without the blocked bit the dark side takes 10 % of the lit probe
		const open = Uint8Array.from(valid, (f) => f & PROBE_VALID);
		sampleProbes(grid, sh, open, 1.4, 1, 0, out);
		expect(down(out)).toBeGreaterThan(right + (left - right) * 0.05);
	});

	it('float16 keeps light values to 0.1 % and the blob round-trips', () => {
		for (const v of [0, 1, -1, 0.5, 0.001, 3.14159, 1234.5, -0.0721, 1e-6]) {
			const back = fromHalf(toHalf(v));
			expect(Math.abs(back - v)).toBeLessThanOrEqual(Math.max(Math.abs(v) * 1e-3, 6e-8));
		}
		expect(fromHalf(toHalf(1e6))).toBe(65504);
		expect(fromHalf(toHalf(NaN))).toBe(0);
		const sh = Float32Array.from({ length: 3 * 27 }, (_, i) => Math.sin(i) * 0.3);
		const flags = new Uint8Array([PROBE_VALID, 0, PROBE_VALID | PROBE_BLOCKED[2]]);
		const buf = packProbeBlob(sh, flags);
		expect(buf.byteLength).toBe(16 + 3 * 55);
		const got = unpackProbeBlob(buf, 3);
		expect(Array.from(got.flags)).toEqual(Array.from(flags));
		for (let i = 0; i < sh.length; i++) expect(got.sh[i]).toBeCloseTo(sh[i], 3);
		expect(unpackProbeBlob(buf, 4)).toBe(null); // the record says another grid
		expect(unpackProbeBlob(new ArrayBuffer(40))).toBe(null); // not a probe blob
	});

	it('a blob with non-finite halves decodes to finite numbers', () => {
		const buf = packProbeBlob(new Float32Array(27), new Uint8Array([PROBE_VALID]));
		const dv = new DataView(buf);
		dv.setUint16(16, 0x7c00, true); // Infinity
		dv.setUint16(18, 0xfc00, true); // -Infinity
		dv.setUint16(20, 0x7e00, true); // NaN
		const got = unpackProbeBlob(buf, 1);
		for (const v of got.sh) expect(Number.isFinite(v)).toBe(true);
		expect(Array.from(got.sh.slice(0, 3))).toEqual([0, 0, 0]);
	});
});
