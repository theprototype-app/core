// @ts-nocheck: test fixtures read as plain data
// The fixed run of the Play and keeping rules for CI: the same cases every time. The wide searches are run by hand
// (playSearch.test.js). A red row names the rule and the case; the known breaks have their own rows (playKnown.test.js).
import { test, expect, vi, beforeAll } from 'vitest';
vi.mock('../../../src/modules/button/ButtonTriggerNodeLazy.svelte', () => ({ default: {} }));
import { openPlay } from './play.js';
import { run, randomCase } from './playCheck.js';
import { turn, half, moduleOff, order } from './turns.js';
import { keep, WAYS } from './keep.js';

let W, B;
beforeAll(async () => {
	W = await openPlay('A');
	B = await openPlay('B');
}, 120000);
const SEEDS = [1, 2, 3, 4, 5, 6];
const spoilt = { seed: 3, sim: false, end: 'reset', parts: [{ type: 'spin', r: 7 }], acts: [{ op: 'spoil', r: 1 }, { op: 'wait', r: 2 }] };
for (const rule of ['back', 'during', 'again', 'pace', 'guest', 'join']) {
	for (const seed of SEEDS) test(rule + ' ' + seed, async () => expect(await run(rule, W, randomCase(W, seed, { length: 3 }), B)).toBe(null), 20000);
	test(rule + ' sees a break', async () => expect((await run(rule, W, spoilt, B))?.how).toMatch(/file|screen|Play|pace/), 20000);
}
for (const type of ['onclick', 'counter', 'latch', 'setvariable', 'kit-score-add']) test('order ' + type, async () => expect(await order(W, { seed: 5, sim: false, parts: [{ type, r: 7 }], acts: [{ op: 'clickBall', r: 1 }, { op: 'key', r: 2 }] }, B)).toBe(null), 20000);
test('order sees a break', async () => expect(await order(W, spoilt, B)).toBeTruthy(), 20000);

const ROWS = ['create_shape.lathe', 'edit_shape.duplicate', 'hud.update', 'set_look.sky', 'timeline.create'];
for (const r of ROWS) test('AI turn, then undo: ' + r, async () => expect(await turn(W, { seed: 5, rows: [r] })).toBe(null), 20000);
test('AI turn of several calls, then undo', async () => expect(await turn(W, { seed: 6, rows: ROWS })).toBe(null), 20000);
// this row places its nodes by hand, not by a call: no undo of the AI's takes them back
test('AI turn sees a break', async () => expect(await turn(W, { seed: 5, rows: ['update_flow_nodes'] })).toBeTruthy(), 20000);
for (const [r, k] of [['edit_shape.mesh', 0], ['build_with_code', 3], ['set_look.shader', 2]]) test('a failed call leaves nothing: ' + r, async () => expect(await half(W, r, k)).toBe(null), 20000);

for (const id of ['towers', 'race', 'targettoss']) test('module off and on: ' + id, async () => {
	const mod = (await import('../../../src/modules/' + id + '/module.js')).default;
	expect((await moduleOff(W, mod, { reload: true })).bad).toBe(null);
}, 20000);
test('module off and on sees a break', async () => {
	let times = 0;
	const mod = { id: 'once', name: 'Once', version: '1.0.0', sdk: 2, provides: { nodes: [{ type: 'onlyonce', label: 'Once', def: { outputs: { out: { id: 'out', type: 'number' } }, params: {}, controls: [], evaluate: () => 1 } }] }, register() { if (times++) throw new Error('not twice'); } };
	expect((await moduleOff(W, mod)).bad).toBeTruthy();
}, 20000);

const usual = {};
for (const way of Object.keys(WAYS)) {
	test('kept by ' + way + ': the plain stage comes back', async () => {
		const r = await keep(W, 'nothing', way);
		expect(r.error).toBeUndefined();
		usual[way] = new Set(r.names);
		expect(r.names.length).toBeLessThan(90);
	}, 20000);
	for (const thing of ['act:note', 'act:joint', 'act:hair', 'act:tags']) test('kept by ' + way + ': ' + thing, async () => expect(await keep(W, thing, way, usual[way])).toMatchObject({ where: [] }), 20000);
}
