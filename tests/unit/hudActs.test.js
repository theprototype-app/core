// @ts-nocheck
// NODE-01 (HUD family): a HUD action's fire (`fire`, the `historic` gate) and what a HUD node says on its
// element at the publish (`hudState`) live in the definitions; the gates, acted maps and the throttle stay in
// flowRuntime. These rows pin the moved bodies and keep the runtime free of their type compares.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import hud from '../../src/lib/nodes/families/hud.js';
import { nodeFireOf, nodeHudStateOf, coreNodeTypes } from '../../src/lib/nodes/index.js';
import { registryErrors } from '../../src/lib/nodes/registry.js';

const def = (/** @type {string} */ type) => /** @type {any} */ (hud.nodes.find((n) => n.type === type));
const fire = (type, node, x, rt) => def(type).fire.run(node, { data: {}, stamp: 0, time: 0, ctx: {}, ...x }, rt);
const say = (type, x, rt = { num: Number }) => def(type).hudState({}, { data: {}, element: 'e', prev: undefined, time: 0, ctx: {}, ...x }, rt);

describe('HUD family: fire and publish live in the definitions', () => {
	it('the historic acts and the publishing types are the old runtime branches', () => {
		expect(coreNodeTypes().filter((t) => nodeFireOf(t)?.gate === 'historic')).toEqual(['hudscreen', 'hudvisible', 'hudrows', 'hudset']);
		expect(coreNodeTypes().filter((t) => nodeHudStateOf(t))).toEqual(['hudtext', 'hudbar', 'hudtimer', 'hudlist', 'hudset']);
		const fam = (/** @type {any} */ extra) => [{ group: 'T', nodes: [{ type: 'tx', label: 'Tx', defaults: {}, sockets: { out: 'effect' }, card: 'HudNode', ...extra }] }];
		expect(registryErrors(fam({ hudState: {} })).join()).toMatch(/hudState is not a function/);
	});

	it('the HUD runtime no longer compares the moved types', () => {
		const src = readFileSync(new URL('../../src/lib/flowRuntime.js', import.meta.url), 'utf8');
		const from = src.indexOf('function updateHudRuntime(');
		const body = src.slice(from, src.indexOf('\n}\n', from));
		for (const t of ['hudtext', 'hudbar', 'hudtimer', 'hudlist']) expect(body.includes(`'${t}'`), t).toBe(false);
		expect(body).toMatch(/nodeHudStateOf\(node\.type\)/);
		expect(body).toMatch(/fireHistoric\('hudscreen'/);
	});

	it('hudscreen: hide needs no screen, toggle compares the resolved id', () => {
		const rt = { hudDocKeyFor: (g) => 'doc:' + g, hudDocOf: (k) => k, resolveScreen: (d, w) => ({ id: w === 'Menu' ? 's1' : w }), visibleScreen: () => ({ id: 's1' }), showHudScreen: vi.fn() };
		fire('hudscreen', { __graph: 'scene' }, { data: { action: 'hide' } }, rt);
		fire('hudscreen', { __graph: 'scene' }, { data: { action: 'show', screen: ' ' } }, rt);
		fire('hudscreen', { __graph: 'scene' }, { data: { action: 'toggle', screen: 'Menu' } }, rt);
		fire('hudscreen', { __graph: 'scene' }, { data: { action: 'toggle', screen: 'Other' } }, rt);
		expect(rt.showHudScreen.mock.calls).toEqual([
			['doc:scene', null],
			['doc:scene', null],
			['doc:scene', 'Other']
		]);
	});

	it('hudvisible reads its own data; hudset writes, shares by the element and pokes it', () => {
		const rt = { hudElementShown: new Map(), findHudElement: () => ({ shared: true }), setHudValue: vi.fn(), pulseHudElement: vi.fn(), pushHudRows: vi.fn() };
		fire('hudvisible', { data: { element: ' hp ' } }, { data: { action: 'toggle' } }, rt);
		expect(rt.hudElementShown.get('hp')).toBe(false);
		fire('hudset', {}, { data: { element: '' }, stamp: 3 }, rt);
		expect(rt.setHudValue).not.toHaveBeenCalled();
		fire('hudset', {}, { data: { element: 'diff', value: 2 }, stamp: 3 }, rt);
		expect(rt.setHudValue).toHaveBeenCalledWith('diff', 2, { shared: true });
		fire('hudrows', {}, { data: { element: 'log', op: 'weird', text: 'GAME OVER' }, stamp: 4 }, rt);
		expect(rt.pushHudRows).toHaveBeenCalledWith('log', 'set', 'GAME OVER');
		expect(rt.pulseHudElement.mock.calls).toEqual([['diff', 3], ['log', 4]]);
	});

	it('what the elements say: text keeps a string, options merge onto the earlier entry, the list caps its rows', () => {
		expect(say('hudtext', { data: { value: 'hi' } })).toEqual({ text: 'hi' });
		expect(say('hudbar', { data: { value: '4', min: 0, max: 10 } })).toEqual({ value: 4, min: 0, max: 10, text: '' });
		const lists = new Map();
		expect(say('hudset', { data: {} }, { hudOptionLists: lists })).toBeUndefined();
		expect(say('hudset', { data: { options: 'a,b' }, prev: { text: 't' } }, { hudOptionLists: lists })).toEqual({ text: 't', options: 'a,b' });
		expect(lists.get('e')).toBe('a,b');
		const rows = new Map([['e', ['1', '2', '3', '4', '5', '6']]]);
		expect(say('hudlist', { data: { title: 'T' } }, { num: Number, hudListRows: rows }).rows).toHaveLength(5);
		expect(say('hudlist', { data: { rows: 2 } }, { num: Number, hudListRows: rows })).toEqual({ text: '', rows: ['1', '2'] });
	});
});
