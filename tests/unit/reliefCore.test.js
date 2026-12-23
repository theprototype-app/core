// @ts-nocheck
// Fine relief as a normal map (reliefCore.js): real metres, tiles, points the right way.
import { describe, it, expect } from 'vitest';
import { RELIEFS, reliefPlan, reliefNormals, reliefHeight } from '../../src/lib/reliefCore.js';

const nz = (px, i) => px[i * 4 + 2] / 127.5 - 1;

describe('relief', () => {
	it('fits whole features into one repeat and says when it had to go coarser', () => {
		const p = reliefPlan({ kind: 'hammered', scale: 0.05 }, [1, 0.5]);
		expect([p.nx, p.ny, p.size, p.coarser]).toEqual([20, 10, 512, false]);
		expect(reliefPlan({ kind: 'weave', scale: 0.001 }, [2, 2]).coarser).toBe(true);
		expect(reliefPlan({ kind: 'fur' }, [1, 1]).error).toMatch(/kind/);
		expect(reliefPlan({ kind: 'weave', depth: -1 }, [1, 1]).error).toMatch(/depth/);
		expect(reliefPlan({ kind: 'weave' }, [0, 1]).error).toMatch(/unwrap/);
	});
	it('every kind repeats without a seam and is not flat', () => {
		for (const kind of Object.keys(RELIEFS)) {
			for (const t of [0.13, 0.52, 0.87]) {
				expect(reliefHeight(kind, 1e-9, t, 16, 16, 1)).toBeCloseTo(reliefHeight(kind, 1 - 1e-9, t, 16, 16, 1), 3);
				expect(reliefHeight(kind, t, 1e-9, 16, 16, 1)).toBeCloseTo(reliefHeight(kind, t, 1 - 1e-9, 16, 16, 1), 3);
			}
			const px = reliefNormals(reliefPlan({ kind, size: 256 }, [0.2, 0.2]));
			let low = 1;
			for (let i = 0; i < 256 * 256; i++) low = Math.min(low, nz(px, i));
			expect(low, kind).toBeLessThan(0.99);
			expect(low, kind).toBeGreaterThan(0.1);
		}
	});
	it('a slope that rises along +u leans to -x, along +v to -y; a glTF map stores green the other way', () => {
		const plan = reliefPlan({ kind: 'hammered', scale: 0.1, size: 256 }, [1, 1]);
		const px = reliefNormals(plan), gl = reliefNormals(plan, { flipY: false, invertGreen: true });
		let ok = 0, bad = 0;
		for (let y = 8; y < 248; y += 7)
			for (let x = 8; x < 248; x += 7) {
				const u = (x + 0.5) / 256, v = 1 - (y + 0.5) / 256, e = 1 / 256;
				const H = (a, b) => reliefHeight('hammered', a, b, plan.nx, plan.ny, 1);
				const du = H(u + e, v) - H(u - e, v), dv = H(u, v + e) - H(u, v - e);
				const i = (y * 256 + x) * 4;
				if (Math.abs(du) > 0.02) px[i] < 127.5 === du > 0 ? ok++ : bad++;
				if (Math.abs(dv) > 0.02) px[i + 1] < 127.5 === dv > 0 ? ok++ : bad++;
				// the same place in the unflipped image is the mirrored row
				const j = ((255 - y) * 256 + x) * 4;
				expect(gl[j]).toBe(px[i]);
				expect(Math.abs(gl[j + 1] - (255 - px[i + 1]))).toBeLessThanOrEqual(1);
			}
		expect(ok).toBeGreaterThan(500);
		expect(bad).toBe(0);
	});
});
