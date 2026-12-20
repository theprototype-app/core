// A latest-wins stamp from far past our session clock is read as now at the receive boundary, so one message cannot
// hold a record against every later edit. wire/stamps.js; wired in wire/receive.js before the dispatch.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { boundStamps } from '$lib/wire/stamps.js';

const NOW = 1_800_000_000_000;

describe('latest-wins stamps at the receive boundary', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(NOW);
	});
	afterEach(() => vi.useRealTimers());

	test('a far-ahead or infinite top-level stamp is read as now', () => {
		for (const type of ['music', 'scenephysics', 'scenepost', 'transport', 'patch', 'game', 'huddelete', 'shadergraphdelete', 'scenepanels']) {
			const far = { type, changedAt: Number.MAX_VALUE };
			const inf = { type, changedAt: Infinity };
			boundStamps(far);
			boundStamps(inf);
			expect(far.changedAt, type).toBe(NOW);
			expect(inf.changedAt, type).toBe(NOW);
		}
		const anchor = { type: 'roomanchor', at: NOW + 3_600_000 };
		boundStamps(anchor);
		expect(anchor.at).toBe(NOW);
		const bake = { type: 'scenebake', changedAt: '9e15', record: null };
		boundStamps(bake);
		expect(bake.changedAt).toBe(NOW);
	});

	test('a stamp inside the window, an older one and a missing one are left alone', () => {
		const near = { type: 'music', changedAt: NOW + 5_000 };
		const old = { type: 'music', changedAt: NOW - 60_000 };
		const none = { type: 'music' };
		boundStamps(near);
		boundStamps(old);
		boundStamps(none);
		expect(near.changedAt).toBe(NOW + 5_000);
		expect(old.changedAt).toBe(NOW - 60_000);
		expect('changedAt' in none).toBe(false);
	});

	test('documents and full-state maps carry the stamp inside', () => {
		const hud = { type: 'hud', key: 'k', doc: { changedAt: Infinity } };
		const huds = { type: 'huds', huds: { a: { changedAt: Infinity }, b: { changedAt: NOW - 1 } } };
		const graphs = { type: 'shadergraphs', graphs: { a: { changedAt: NOW + 86_400_000 } } };
		boundStamps(hud);
		boundStamps(huds);
		boundStamps(graphs);
		expect(hud.doc.changedAt).toBe(NOW);
		expect(huds.huds.a.changedAt).toBe(NOW);
		expect(huds.huds.b.changedAt).toBe(NOW - 1);
		expect(graphs.graphs.a.changedAt).toBe(NOW);
	});

	test('other types are not touched', () => {
		const move = { type: 'move', at: Infinity };
		boundStamps(move);
		expect(move.at).toBe(Infinity);
	});

	test('the receive chain reads the stamps after the shape check and before the dispatch', () => {
		const src = readFileSync(new URL('../../src/lib/wire/receive.js', import.meta.url), 'utf8');
		const shape = src.indexOf('if (!validateWireMessage(data)) {');
		const stamps = src.indexOf('boundStamps(data);');
		const dispatch = src.indexOf('dispatch(data);', stamps);
		expect(shape).toBeGreaterThan(0);
		expect(stamps).toBeGreaterThan(shape);
		expect(dispatch).toBeGreaterThan(stamps);
	});
});
