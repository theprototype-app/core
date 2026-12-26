// @ts-nocheck
// Starting over (Restart, a full reset) puts "reset each Play" nodes back: Latch, Once and Light Switch, on every peer.
import { get } from 'svelte/store';
import { sessionNow } from '../../src/lib/sessionClock.js';
import { beforeAll, expect, it, vi } from 'vitest';

globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });
vi.mock('$app/navigation', () => ({ goto: () => {}, pushState() {}, replaceState() {}, afterNavigate() {}, beforeNavigate() {} }));

// the trigger clock: synced seconds of the day (flowRuntime's syncedNow)
const triggerNow = () => (sessionNow() % 86400000) / 1000;
let flow, shell, store, sent;
const n = (id, type, data = {}) => ({ id, type, data, position: { x: 0, y: 0 } });
beforeAll(async () => {
	globalThis.requestAnimationFrame = () => 0;
	flow = await import('../../src/lib/flowRuntime.js');
	shell = await import('../../src/lib/gameShell.js');
	store = await import('../../src/stores/flowStore');
	const { peers } = await import('../../src/stores/appStore');
	const { objectsGroup } = await import('../../src/stores/sceneStore');
	const { Group } = await import('three');
	objectsGroup.set(new Group());
	peers.set({ peer: { id: 'me' }, connections: {}, send: (m) => sent.push(m) });
	globalThis.window = { addEventListener() {}, removeEventListener() {} };
	flow.startFlowRuntime();
	await vi.dynamicImportSettled();
	delete globalThis.window;
}, 90000);
let lamp, latched, group, state;
const tick = async () => {
	await new Promise((r) => setTimeout(r, 20));
	flow.pumpFlowTick(performance.now());
};
const build = async (latch, light) => {
	const { objectsGroup } = await import('../../src/stores/sceneStore');
	const { Group, PointLight } = await import('three');
	state = await import('../../src/lib/gameState.js');
	const presence = await import('../../src/lib/gamePresence.js');
	shell.registerShellSeams({ reset: () => presence.requestResetGame(), toast: () => {} });
	state.clearGameState();
	sent = [];
	group = new Group();
	lamp = new PointLight(0xffffff, 5);
	latched = new PointLight(0xffffff, 5); // lit by the latch
	group.add(lamp, latched);
	objectsGroup.set(group);
	store.flowTriggers.set({});
	store.flowGraphs.set({
		scene: {
			nodes: [n('k', 'onclick'), n('l', 'latch', latch), n('s', 'lightswitch', { on: false, fade: 0, ...light }), n('o', 'objectselector', { selected: lamp.uuid }), n('s2', 'lightswitch', { fade: 0 }), n('o2', 'objectselector', { selected: latched.uuid })],
			edges: [
				{ id: 'e1', source: 'k', target: 'l', sourceHandle: null, targetHandle: 'toggle' },
				{ id: 'e2', source: 'k', target: 's', sourceHandle: null, targetHandle: 'toggle' },
				{ id: 'e4', source: 'l', target: 's2', sourceHandle: null, targetHandle: 'on' },
				{ id: 'e5', source: 's2', target: 'o2', sourceHandle: null, targetHandle: null },
				{ id: 'e3', source: 's', target: 'o', sourceHandle: null, targetHandle: null }
			]
		}
	});
	await tick();
	await tick();
};
const press = async () => {
	flow.applyNodeTrigger('k', triggerNow(), false);
	await tick();
	await tick();
};
/** both lamps agree: the switch's own toggle and the latch */
const lit = () => {
	expect(latched.intensity > 1).toBe(lamp.intensity > 1);
	return lamp.intensity > 1;
};

it('Restart puts a Light Switch back, and the next press switches it on again', async () => {
	await build({ perPlay: true }, { perPlay: true });
	expect(lit()).toBe(false);
	await press();
	expect(lit()).toBe(true);
	shell.restartGame();
	await tick();
	await tick();
	expect(lit()).toBe(false);
	await press();
	expect(lit()).toBe(true); // parity from before the Restart does not count
});
it('"reset each Play" off keeps it', async () => {
	await build({}, {});
	await press();
	shell.restartGame();
	await tick();
	await tick();
	expect(lit()).toBe(true);
});
it('a peer that only receives the game state puts it back too', async () => {
	await build({ perPlay: true }, { perPlay: true });
	await press();
	expect(lit()).toBe(true);
	const { applyRemoteGameState } = await import('../../src/lib/gameSync.js');
	const now = sessionNow();
	applyRemoteGameState({ state: 'menu', round: 0, startedAt: 0, vars: {}, restartAt: now, changedAt: now + 5 });
	await tick();
	await tick();
	expect(lit()).toBe(false);
});
it('a round everyone left is not a Restart', async () => {
	await build({ perPlay: true }, { perPlay: true });
	await press();
	state.resetGame();
	await tick();
	await tick();
	expect(lit()).toBe(true);
});
it('both "each round" and "each Play": without rounds, Play decides', () => {
	const both = { data: { perPlay: true, perRound: true } };
	expect(flow.retiredByPlay(both, 100, 200, true)).toBe(true);
	expect(flow.retiredByPlay(both, 100, 200, false)).toBe(false);
	expect(flow.retiredByPlay({ data: { perRound: true } }, 100, 200, true)).toBe(false);
});
