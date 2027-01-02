// @ts-nocheck: geometry fixtures built from plain arrays
// Light probes: the bake record's `probes` field is additive (old records load unchanged) and checked at the one boundary.
import { describe, it, expect } from 'vitest';
import { normalizeBakeRecord, bakeBudget, BAKE_VERSION } from '../../src/lib/bake/bakeRecordCore.js';

const base = {
	full: { hash: 'abc123', side: 512, bytes: 1000 },
	objects: [{ uuid: 'u1', x: 0, y: 0, s: 0.5 }]
};
const probes = { hash: 'p0ef', bytes: 16 + 8 * 55, dims: [2, 2, 2], origin: [0, 0.25, 0], step: [1, 1, 1], rays: 256 };

describe('bake record: light probes', () => {
	it('an old record (no probes) normalizes with no probes key at all', () => {
		const r = normalizeBakeRecord(base);
		expect('probes' in r).toBe(false);
		expect(r.v).toBe(BAKE_VERSION);
	});

	it('a record with a grid keeps it, with its count and the switch off by default', () => {
		const r = normalizeBakeRecord({ ...base, probes });
		expect(r.probes).toMatchObject({ hash: 'p0ef', dims: [2, 2, 2], count: 8, off: false, rays: 256 });
		expect(normalizeBakeRecord({ ...base, probes: { ...probes, off: true } }).probes.off).toBe(true);
		// round trip (wire, save, undo all pass the same boundary)
		expect(normalizeBakeRecord(JSON.parse(JSON.stringify(r)))).toEqual(r);
	});

	it('an unusable grid becomes null, never a broken grid', () => {
		for (const bad of [{ ...probes, hash: '../x' }, { ...probes, dims: [2, 2] }, { ...probes, dims: [0, 2, 2] }, { ...probes, dims: [4096, 4096, 2] }, { ...probes, step: [1, -1, 1] }, { ...probes, origin: [0, 'a', 0] }, 7])
			expect(normalizeBakeRecord({ ...base, probes: bad }).probes).toBe(null);
		// the lightmap half is untouched by a bad grid
		expect(normalizeBakeRecord({ ...base, probes: 7 }).full.hash).toBe('abc123');
	});

	it('each tier has a probe budget, and quality scales the rays', () => {
		expect(bakeBudget('pc').probes).toMatchObject({ rays: 256, maxProbes: 4096 });
		expect(bakeBudget('quest').probes.maxProbes).toBeLessThan(bakeBudget('pc').probes.maxProbes);
		expect(bakeBudget('pc', 'high').probes.rays).toBe(512);
		expect(bakeBudget('phone', 'draft').probes.rays).toBe(64);
	});

	it('an unknown field on the grid is dropped', () => {
		const r = normalizeBakeRecord({ ...base, probes: { ...probes, extra: 'x', nested: { a: 1 } } });
		expect(r.probes).toBeTruthy();
		expect('extra' in r.probes).toBe(false);
		expect('nested' in r.probes).toBe(false);
	});
});
