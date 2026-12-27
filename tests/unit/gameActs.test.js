// @ts-nocheck
// NODE-01 (Game family): what an action node does on a fresh trigger stamp lives in its definition
// (`fire`), not in flowRuntime. The gate (seen, consumed, stale) stays in updateGameNodes. These rows pin
// the moved bodies, the set of types the game loop takes, and keep the runtime free of their type compares.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import game from '../../src/lib/nodes/families/game.js';
import { nodeFireOf, nodeTickOf, coreNodeTypes, coreRegistryErrors } from '../../src/lib/nodes/index.js';
import { registryErrors } from '../../src/lib/nodes/registry.js';
import { GAME_FEEL_ACTIONS } from '../../src/lib/gameFeelActions.js';

const def = (/** @type {string} */ type) => /** @type {any} */ (game.nodes.find((n) => n.type === type));
const run = (type, node, x, rt) => def(type).fire.run(node, { data: {}, stamp: 0, time: 0, ctx: {}, ...x }, rt);

/** the core types the game loop took before the move (its old filter, minus playseq and the kit's) */
const SEEN = ['lightning', 'setstorm', 'setgamestate', 'setcamera', 'setvariable', 'setlook', 'setlookpreset', 'setrain', 'setform', 'travel', 'storevalue', 'sendtopage', 'setvariant', ...GAME_FEEL_ACTIONS, 'camerashake', 'screenflash', 'hitpause', 'vibrate'];

describe('Game family: an action fires through its definition', () => {
	it('the seen-gate types are exactly the old loop filter, and the registry is whole', () => {
		const seen = coreNodeTypes().filter((t) => nodeFireOf(t)?.gate === 'seen');
		expect([...seen].sort()).toEqual([...SEEN].sort());
		expect(coreRegistryErrors()).toEqual([]);
	});

	it('the game loop no longer compares the moved types', () => {
		const src = readFileSync(new URL('../../src/lib/flowRuntime.js', import.meta.url), 'utf8');
		const from = src.indexOf('function updateGameNodes(');
		const loop = src.slice(from, src.indexOf('1a. 30b', from));
		expect(loop).toMatch(/nodeFireOf\(type\)/);
		for (const t of SEEN) expect(loop.includes(`'${t}'`), t).toBe(false);
		expect(src).not.toMatch(/GAME_FEEL_FX|GAME_FEEL_ACTIONS/);
	});

	it('the registry refuses a fire without run or with an unknown gate', () => {
		const fam = (/** @type {any} */ extra) => [{ group: 'T', nodes: [{ type: 'tx', label: 'Tx', defaults: {}, sockets: { out: 'effect' }, card: 'AnimationNode', ...extra }] }];
		expect(registryErrors(fam({ fire: { gate: 'seen' } })).join()).toMatch(/fire needs/);
		expect(registryErrors(fam({ fire: { gate: 'later', run() {} } })).join()).toMatch(/fire needs/);
		expect(registryErrors(fam({ fire: { gate: 'historic', run() {} } }))).toEqual([]);
	});

	it('setvariable: a name is needed, text keeps words only when value is wired, the request id carries the stamp', () => {
		const rt = { edges: [], edgesInto: (edges, id) => edges.filter((e) => e.target === id), num: Number, writeGameVar: vi.fn() };
		run('setvariable', { id: 'n1' }, { data: { name: '' }, stamp: 5 }, rt);
		expect(rt.writeGameVar).not.toHaveBeenCalled();
		run('setvariable', { id: 'n1' }, { data: { name: 'score', op: 'add', value: '3', scope: 'player' }, stamp: 5 }, rt);
		expect(rt.writeGameVar).toHaveBeenLastCalledWith('score', 'add', 3, 'player', 'var:n1:5', 5);
		run('setvariable', { id: 'n1' }, { data: { name: 'msg', op: 'text', value: 'wired', text: 'typed' }, stamp: 6 }, rt);
		expect(rt.writeGameVar.mock.lastCall[2]).toBe('typed');
		rt.edges = [{ target: 'n1', targetHandle: 'value' }];
		run('setvariable', { id: 'n1' }, { data: { name: 'msg', op: 'text', value: 'wired', text: 'typed' }, stamp: 7 }, rt);
		expect(rt.writeGameVar.mock.lastCall[2]).toBe('wired');
	});

	it('setgamestate: a sandboxed write stays in the overlay; reset calls the full reset', () => {
		const rt = { sharedOverlay: { game: { state: 'menu', startedAt: 9, round: 2 } }, sandboxedWrite: () => true, resetGame: vi.fn(), fireRestart: vi.fn(), stampWall: (t) => t * 1000, setGameState: vi.fn() };
		run('setgamestate', {}, { data: { state: 'over', outcome: 'won' }, stamp: 1 }, rt);
		expect(rt.sharedOverlay.game).toEqual({ state: 'over', startedAt: 9, round: 2, outcome: 'won' });
		expect(rt.setGameState).not.toHaveBeenCalled();
		rt.sharedOverlay = null;
		rt.sandboxedWrite = () => false;
		run('setgamestate', {}, { data: { reset: true }, stamp: 2 }, rt);
		expect(rt.resetGame.mock.calls).toEqual([[1999]]); // just before the event
		expect(rt.fireRestart.mock.calls).toEqual([[2]]); // On Restart hears it, with the event's own stamp
		run('setgamestate', {}, { data: {}, stamp: 3 }, rt);
		expect(rt.setGameState).toHaveBeenCalledWith('playing', { outcome: '' });
	});

	it('shake / flash / pause act only where the pulse was made unless who is everyone; vibrate is aimed', () => {
		const rt = { localStamps: new Set([10]), runGameFeelFx: vi.fn(), aimedHere: (id, stamp) => stamp === 10, runVibrate: vi.fn() };
		run('camerashake', { type: 'camerashake' }, { stamp: 11 }, rt);
		expect(rt.runGameFeelFx).not.toHaveBeenCalled();
		run('camerashake', { type: 'camerashake' }, { stamp: 10, data: { strength: 1 } }, rt);
		run('hitpause', { type: 'hitpause' }, { stamp: 11, data: { who: 'everyone' } }, rt);
		expect(rt.runGameFeelFx.mock.calls.map((c) => c[0])).toEqual(['camerashake', 'hitpause']);
		run('vibrate', { id: 'v' }, { stamp: 11 }, rt);
		expect(rt.runVibrate).not.toHaveBeenCalled();
		run('vibrate', { id: 'v' }, { stamp: 10 }, rt);
		expect(rt.runVibrate).toHaveBeenCalledTimes(1);
	});

	it('setform falls back to the graph owner, never to the scene graph', () => {
		const target = { userData: { lattice: {} } };
		const rt = {
			sceneObjects: { getObjectByProperty: vi.fn((k, v) => (v === 'owner' ? target : null)) },
			normalizeLattice: (l) => l,
			formOffsets: () => [1],
			blendLatticeTo: vi.fn(() => true),
			formedInPlay: vi.fn()
		};
		run('setform', { __graph: 'scene' }, { data: {} }, rt);
		expect(rt.sceneObjects.getObjectByProperty).not.toHaveBeenCalled();
		run('setform', { __graph: 'owner' }, { data: { seconds: 99, ease: 'in' } }, rt);
		expect(rt.blendLatticeTo).toHaveBeenCalledWith(target, [1], 60, 'in');
		expect(rt.formedInPlay).toHaveBeenCalledWith('owner');
	});

	it('Camera Rig and Camera Follow 2D apply through their tick, not an applyAnimation branch', () => {
		const rt = { applyCameraRig: vi.fn(), applyFollow2d: vi.fn() };
		const o = { uuid: 'cam' };
		nodeTickOf('camerarig')({ id: 'r' }, { object: o, base: null, data: { mode: 'both' }, time: 0, ctx: {} }, rt);
		nodeTickOf('follow2d')({ id: 'f' }, { object: o, base: null, data: { ppu: 1 }, time: 0, ctx: {} }, rt);
		expect(rt.applyCameraRig).toHaveBeenCalledWith(o, { id: 'r' }, { mode: 'both' });
		expect(rt.applyFollow2d).toHaveBeenCalledWith(o, { id: 'f' }, { ppu: 1 });
		const src = readFileSync(new URL('../../src/lib/flowRuntime.js', import.meta.url), 'utf8');
		const from = src.indexOf('function applyAnimation(');
		const body = src.slice(from, src.indexOf('\n}\n', from));
		expect(body).not.toMatch(/'camerarig'|'follow2d'/);
	});
});
