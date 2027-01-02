// @ts-nocheck
// 111 deform: the lattice maths (latticeCore.js, a pure leaf).
import { describe, it, expect } from 'vitest';
import {
	normalizeLattice, makeLattice, resampleLattice, restPoint, evalUvw, deformPoints, latticeGlsl, presetOffsets,
	parseLatticeChannel, poseFromChannels, pointCount, formOffsets, formName,
	latticeRowChannels, latticeChannelLabel, LATTICE_ROW_POINTS
} from '../../src/lib/lattice/latticeCore.js';

const BOX = { min: [-1, 0, -0.5], size: [2, 3, 1] };
/** mesh-local == owner-local: box scale + shift, vectors pass through */
const toUvw = (box) => [1 / box.size[0], 0, 0, 0, 0, 1 / box.size[1], 0, 0, 0, 0, 1 / box.size[2], 0, -box.min[0] / box.size[0], -box.min[1] / box.size[1], -box.min[2] / box.size[2], 1];
const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const SAMPLES = [-0.7, 0.4, -0.2, 0.9, 2.9, 0.45, 0, 1.5, 0, -1, 0, -0.5, 0.33, 0.77, 0.11];

/** offsets that make the lattice an affine map x -> M x + t */
function affineOffsets(lat, M, t) {
	const p = [];
	const r = [0, 0, 0];
	for (let i = 0; i < pointCount(lat.n); i++) {
		restPoint(lat, i, r);
		for (let c = 0; c < 3; c++) p.push(M[c][0] * r[0] + M[c][1] * r[1] + M[c][2] * r[2] + t[c] - r[c]);
	}
	return p;
}

describe('lattice core', () => {
	// 111 deform-core: this row used to clamp a count of 9 to 5 and read an unknown mode as trilinear. Both now mean
	// "made with a newer version" (latticeProduct.test.js): the block is kept as it is, not bent into a shape its
	// author never made. What is still clamped is a count UNDER 2, which no version writes.
	it('normalizes: a count under 2 clamps to 2, a wrong-length point list becomes rest, junk is null', () => {
		expect(normalizeLattice(null)).toBe(null);
		expect(normalizeLattice({ n: [2, 2], box: BOX })).toBe(null);
		const lat = normalizeLattice({ n: [1, 5, 3], box: BOX, p: [1, 2, 3] });
		expect(lat.n).toEqual([2, 5, 3]);
		expect(lat.mode).toBe('tri');
		expect(lat.p.length).toBe(2 * 5 * 3 * 3);
		expect(lat.p.every((v) => v === 0)).toBe(true);
		expect('forms' in lat).toBe(false);
	});

	it('an untouched lattice moves nothing, in both modes', () => {
		for (const mode of ['tri', 'bez']) {
			const lat = makeLattice([3, 4, 5], BOX, mode);
			const pts = Float32Array.from(SAMPLES);
			deformPoints(lat, lat.p, pts, toUvw(BOX), I3);
			expect(Array.from(pts)).toEqual(Array.from(Float32Array.from(SAMPLES)));
		}
	});

	it('reproduces an affine map exactly for every count 2..5 (linear precision), trilinear and Bezier', () => {
		const M = [[1.2, 0.1, 0], [0.3, 0.7, -0.2], [0, 0.25, 1.5]];
		const t = [0.4, -0.1, 0.2];
		for (const mode of ['tri', 'bez'])
			for (const n of [[2, 2, 2], [3, 2, 4], [5, 5, 5], [4, 3, 2]]) {
				const lat = makeLattice(n, BOX, mode);
				const pose = affineOffsets(lat, M, t);
				const inside = Float32Array.from([-0.7, 0.4, -0.2, 0.9, 2.9, 0.45, 0, 1.5, 0, 0.33, 0.77, 0.11]);
				const src = Array.from(inside);
				deformPoints(lat, pose, inside, toUvw(BOX), I3);
				for (let i = 0; i < src.length; i += 3)
					for (let c = 0; c < 3; c++)
						expect(inside[i + c]).toBeCloseTo(M[c][0] * src[i] + M[c][1] * src[i + 1] + M[c][2] * src[i + 2] + t[c], 4);
			}
	});

	it('n = 2 Bezier is trilinear', () => {
		const p = Array.from({ length: 24 }, (_, i) => Math.sin(i * 1.7) * 0.3);
		const a = [0, 0, 0], b = [0, 0, 0];
		for (const [u, v, w] of [[0.2, 0.9, 0.5], [0, 1, 0.3], [0.61, 0.07, 0.99]]) {
			evalUvw([2, 2, 2], 'tri', p, u, v, w, a, null);
			evalUvw([2, 2, 2], 'bez', p, u, v, w, b, null);
			for (let c = 0; c < 3; c++) expect(a[c]).toBeCloseTo(b[c], 10);
		}
	});

	it('the Jacobian matches a finite difference, both modes; it is zero along a clamped axis', () => {
		const n = [4, 3, 5];
		const p = Array.from({ length: pointCount(n) * 3 }, (_, i) => Math.sin(i * 0.91) * 0.2);
		const d = [0, 0, 0], e = [0, 0, 0], jac = new Array(9).fill(0);
		const h = 1e-5;
		for (const mode of ['tri', 'bez'])
			for (const [u, v, w] of [[0.21, 0.4, 0.63], [0.55, 0.9, 0.12]]) {
				evalUvw(n, mode, p, u, v, w, d, jac);
				const steps = [[h, 0, 0], [0, h, 0], [0, 0, h]];
				for (let a = 0; a < 3; a++) {
					evalUvw(n, mode, p, u + steps[a][0], v + steps[a][1], w + steps[a][2], e, null);
					for (let c = 0; c < 3; c++) expect(jac[a * 3 + c]).toBeCloseTo((e[c] - d[c]) / h, 3);
				}
			}
		evalUvw(n, 'tri', p, 1.4, 0.5, 0.5, d, jac);
		expect(jac.slice(0, 3).map(Math.abs)).toEqual([0, 0, 0]);
		evalUvw(n, 'tri', p, 1, 0.5, 0.5, e, null);
		expect(d).toEqual(e); // outside = the nearest face's offset
	});

	it('normals follow the surface: a squash to half height tilts a 45 degree normal toward the axis', () => {
		const lat = makeLattice([2, 2, 2], BOX);
		const pose = affineOffsets(lat, [[1, 0, 0], [0, 0.5, 0], [0, 0, 1]], [0, 0, 0]);
		const pts = Float32Array.from([0, 1.5, 0]);
		const nrm = Float32Array.from([Math.SQRT1_2, Math.SQRT1_2, 0]);
		deformPoints(lat, pose, pts, toUvw(BOX), I3, nrm);
		// inverse transpose of diag(1, .5, 1) = diag(1, 2, 1): (1, 2, 0) normalized
		expect(nrm[0]).toBeCloseTo(1 / Math.sqrt(5), 5);
		expect(nrm[1]).toBeCloseTo(2 / Math.sqrt(5), 5);
		expect(pts[1]).toBeCloseTo(0.75, 5);
	});

	it('resampling up keeps a trilinear shape exactly', () => {
		const lat = makeLattice([2, 2, 2], BOX);
		lat.p = Array.from({ length: 24 }, (_, i) => Math.cos(i) * 0.25);
		const up = resampleLattice(lat, [3, 3, 3]);
		const a = [0, 0, 0], b = [0, 0, 0];
		for (const [u, v, w] of [[0.2, 0.9, 0.5], [0.75, 0.25, 0.3]]) {
			evalUvw(lat.n, 'tri', lat.p, u, v, w, a, null);
			evalUvw(up.n, 'tri', up.p, u, v, w, b, null);
			for (let c = 0; c < 3; c++) expect(a[c]).toBeCloseTo(b[c], 4);
		}
	});

	it('presets: squash keeps the low face and the volume; every preset is rest at amount 0', () => {
		const lat = makeLattice([2, 3, 2], BOX);
		const sq = presetOffsets(lat, 'squash', 0.4, 'y');
		const r = [0, 0, 0];
		for (let i = 0; i < pointCount(lat.n); i++) {
			restPoint(lat, i, r);
			if (r[1] === BOX.min[1]) expect(sq[i * 3 + 1]).toBe(0);
		}
		// top corner: y scaled by 0.6, x by 1/sqrt(0.6) about the centre
		const top = pointCount(lat.n) - 1;
		restPoint(lat, top, r);
		expect(r[1] + sq[top * 3 + 1]).toBeCloseTo(BOX.min[1] + BOX.size[1] * 0.6, 4);
		expect(r[0] + sq[top * 3]).toBeCloseTo(1 / Math.sqrt(0.6), 4);
		for (const preset of ['squash', 'stretch', 'bend', 'twist', 'taper', 'skew'])
			expect(presetOffsets(lat, preset, 0, 'y').every((v) => Math.abs(v) < 1e-9)).toBe(true);
	});

	it('forms: kept by name, wrong lengths dropped, rest is never stored; a keyed weight blends them', () => {
		const lat = makeLattice([2, 2, 2], BOX);
		const squash = presetOffsets(lat, 'squash', 0.5);
		const stored = normalizeLattice({ ...lat, forms: { Squash: squash, rest: squash, bad: [1, 2, 3] }, form: 'squash' });
		expect(Object.keys(stored.forms)).toEqual(['squash']);
		expect(stored.form).toBe('squash');
		expect(formName(' Rest ')).toBe('');
		expect(formOffsets(stored, 'rest').every((v) => v === 0)).toBe(true);
		expect(parseLatticeChannel('lat.7.y')).toEqual({ index: 7, axis: 1, form: '' });
		expect(parseLatticeChannel('lat.form.squash')).toEqual({ index: -1, axis: -1, form: 'squash' });
		expect(parseLatticeChannel('pos.x')).toBe(null);
		const out = new Float32Array(24);
		poseFromChannels(stored, { squash: 0.5 }, new Map([[4, 9]]), out);
		expect(out[7]).toBeCloseTo(squash[7] * 0.5, 5);
		expect(out[4]).toBe(9);
	});

	it('the GLSL carries the exact point count and no loop for trilinear', () => {
		const tri = latticeGlsl([2, 3, 4], 'tri');
		expect(tri).toContain('uniform vec3 latPts[24];');
		expect(tri).not.toContain('for (');
		const bez = latticeGlsl([5, 5, 5], 'bez');
		expect(bez).toContain('uniform vec3 latPts[125];');
		expect(bez).toContain('float wu[5]; float gu[5];');
		expect(bez).toContain('for (int i = 0; i < 5; i++)');
	});
});

// 111 deform-motion: the Animation window's rows for a form and for control points
describe('lattice timeline rows', () => {
	const lat = (/** @type {any} */ extra = {}) => ({ n: [2, 2, 2], mode: 'tri', box: BOX, p: new Array(24).fill(0), ...extra });
	it('a weight row per form, then the picked point, then the moved points', () => {
		const p = new Array(24).fill(0);
		p[5 * 3 + 1] = 0.4; // point 5 moved up
		const rows = latticeRowChannels(lat({ p, forms: { squash: new Array(24).fill(0), bend: new Array(24).fill(0) } }), 2);
		expect(rows).toEqual(['lat.form.squash', 'lat.form.bend', 'lat.2.x', 'lat.2.y', 'lat.2.z', 'lat.5.x', 'lat.5.y', 'lat.5.z']);
		expect(rows.every((c) => parseLatticeChannel(c))).toBe(true);
	});
	it('nothing moved, nothing picked, no forms = no rows; no lattice = none; points capped', () => {
		expect(latticeRowChannels(lat())).toEqual([]);
		expect(latticeRowChannels(null)).toEqual([]);
		const p = new Array(125 * 3).fill(0.1);
		expect(latticeRowChannels({ n: [5, 5, 5], mode: 'bez', box: BOX, p }, 100).length).toBe(LATTICE_ROW_POINTS * 3);
		expect(latticeRowChannels({ n: [5, 5, 5], mode: 'bez', box: BOX, p }, 100)[0]).toBe('lat.100.x');
	});
	it('names: Form: squash, Point 7 X; another channel is not a lattice row', () => {
		expect(latticeChannelLabel('lat.form.squash')).toBe('Form: squash');
		expect(latticeChannelLabel('lat.7.x')).toBe('Point 7 X');
		expect(latticeChannelLabel('pos.y')).toBeNull();
	});
});
