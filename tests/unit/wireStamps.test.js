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
	test('the stamps inside a document, a map or a list are read the same way', () => {
		const FAR = 1.7e308;
		const manifest = { type: 'manifest', manifest: { changedAt: FAR, scenes: { a: { id: 'x', at: FAR } }, deleted: [{ key: 'k', at: Infinity }, { key: 'j', at: NOW - 5 }] } };
		boundStamps(manifest);
		expect(manifest.manifest.changedAt).toBe(NOW);
		expect(manifest.manifest.scenes.a.at).toBe(NOW);
		expect(manifest.manifest.deleted.map((r) => r.at)).toEqual([NOW, NOW - 5]);

		const game = { type: 'game', changedAt: NOW - 1, vars: { score: 1 }, varsAt: { score: FAR, lives: NOW - 2, bad: '9e15' } };
		boundStamps(game);
		expect(game.varsAt).toEqual({ score: NOW, lives: NOW - 2, bad: NOW });

		const chat = { type: 'tpchat', doc: { id: 'c', changedAt: FAR } };
		const gone = { type: 'tpchatdel', id: 'c', changedAt: Infinity };
		const chats = { type: 'tpchats', chats: [{ id: 'c', changedAt: FAR }, { id: 'd', changedAt: 5 }, null] };
		for (const m of [chat, gone, chats]) boundStamps(m);
		expect(chat.doc.changedAt).toBe(NOW);
		expect(gone.changedAt).toBe(NOW);
		expect(chats.chats.map((c) => c?.changedAt)).toEqual([NOW, 5, undefined]);

		const doc = () => ({ changedAt: FAR, stampedAt: FAR, resetAt: FAR, metaAt: FAR, orderAt: FAR, gone: { t9: FAR, t8: 4 }, tracks: [{ id: 't1', at: FAR, items: [{ id: 'i1', at: FAR, start: 3 }, { id: 'i2', at: 7 }] }] });
		const seq = { type: 'seq', id: 's', doc: doc() };
		const seqs = { type: 'seqs', seqs: { s: doc() } };
		boundStamps(seq);
		boundStamps(seqs);
		for (const d of [seq.doc, seqs.seqs.s]) {
			expect([d.changedAt, d.stampedAt, d.resetAt, d.metaAt, d.orderAt]).toEqual([NOW, NOW, NOW, NOW, NOW]);
			expect(d.gone).toEqual({ t9: NOW, t8: 4 });
			expect(d.tracks[0].at).toBe(NOW);
			expect(d.tracks[0].items.map((i) => i.at)).toEqual([NOW, 7]);
			expect(d.tracks[0].items[0].start).toBe(3);
		}

		const anim = { type: 'animdata', uuid: 'u', anim: { clips: [], changedAt: FAR } };
		const play = { type: 'animplay', uuid: 'u', playing: true, at: NOW + 500, changedAt: FAR };
		const all = { type: 'animations', sets: { u: { changedAt: FAR } }, playback: { u: { changedAt: FAR }, v: { changedAt: 3 } } };
		for (const m of [anim, play, all]) boundStamps(m);
		expect(anim.anim.changedAt).toBe(NOW);
		expect(play.changedAt).toBe(NOW);
		expect(play.at).toBe(NOW + 500);
		expect(all.sets.u.changedAt).toBe(NOW);
		expect(all.playback).toEqual({ u: { changedAt: NOW }, v: { changedAt: 3 } });

		const value = { type: 'hudvalue', id: 'e', value: 1, at: FAR };
		const values = { type: 'hudvalues', values: { e: { value: 1, at: FAR }, f: { value: 2, at: 9 } } };
		boundStamps(value);
		boundStamps(values);
		expect(value.at).toBe(NOW);
		expect(values.values).toEqual({ e: { value: 1, at: NOW }, f: { value: 2, at: 9 } });
	});

	test('a deep or cyclic-looking document is walked to a bound, never for ever', () => {
		/** @type {any} */ let deep = { at: 1.7e308 };
		for (let i = 0; i < 200; i++) deep = { at: 1.7e308, next: deep };
		const m = { type: 'manifest', manifest: { changedAt: NOW, deep } };
		expect(() => boundStamps(m)).not.toThrow();
		expect(m.manifest.deep.at).toBe(NOW);
	});

	test('each item of a batch is checked and bounded as a message of its own', () => {
		const apply = readFileSync(new URL('../../src/lib/wire/apply.js', import.meta.url), 'utf8');
		const batch = apply.slice(apply.indexOf('\tbatch(self, conn, data, dispatch) {'), apply.indexOf('\tgetstate(self, conn, data, dispatch) {'));
		const item = batch.indexOf('isBatchItem(item)');
		const shape = batch.indexOf('validateWireMessage(item)');
		const stamps = batch.indexOf('boundStamps(item)');
		const go = batch.indexOf('dispatch(item)');
		expect(item).toBeGreaterThan(0);
		expect(shape).toBeGreaterThan(item);
		expect(stamps).toBeGreaterThan(shape);
		expect(go).toBeGreaterThan(stamps);
		// and the chain itself reads no message whose type is not a string
		const receive = readFileSync(new URL('../../src/lib/wire/receive.js', import.meta.url), 'utf8');
		const chain = receive.slice(receive.indexOf('const dispatch = ('), receive.indexOf('rolesPending()'));
		expect(chain).toMatch(/typeof data\.type !== 'string'/);
	});
	test('a stamp that only reads like a number is bounded too, and the remaining records', () => {
		const env = { type: 'environment', changedAt: [9e15] };
		boundStamps(env);
		expect(env.changedAt).toBe(NOW);
		const small = { type: 'environment', changedAt: [5] };
		boundStamps(small);
		expect(small.changedAt).toEqual([5]);
		const refs = { type: 'tprefs', refs: { list: [], changedAt: 9e15 } };
		const chats = { type: 'tpchats', chats: [], refs: { list: [], changedAt: [9e15] } };
		const seed = { type: 'seed', seed: [7, 9e15] };
		const manifest = { type: 'manifest', manifest: { changedAt: NOW, removed: { items: { a: 9e15, b: 3 }, folders: { f: Infinity } } } };
		for (const m of [refs, chats, seed, manifest]) boundStamps(m);
		expect(refs.refs.changedAt).toBe(NOW);
		expect(chats.refs.changedAt).toBe(NOW);
		expect(seed.seed).toEqual([7, NOW]);
		expect(manifest.manifest.removed).toEqual({ items: { a: NOW, b: 3 }, folders: { f: NOW } });
	});
});
