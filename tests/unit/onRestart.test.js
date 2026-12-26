// @ts-nocheck
// The Play menu's Restart reaches the scene: On Restart fires once per Restart and is sent to the others.
import { get } from 'svelte/store';
import { sessionNow } from '../../src/lib/sessionClock.js';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';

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
beforeEach(() => {
	sent = [];
	store.flowGraphs.set({
		scene: {
			nodes: [n('r', 'onrestart', { pulse: 0.3 }), n('c', 'counter')],
			edges: [{ id: 'e', source: 'r', target: 'c', sourceHandle: null, targetHandle: null }]
		}
	});
	flow.pumpFlowTick(performance.now());
	shell.registerShellSeams({ reset: () => ({ ok: true }), toast: () => {} });
});
const pulses = () => sent.filter((m) => m.type === 'nodetrigger' && m.id === 'r');

it('fires once per Restart, and is sent', () => {
	shell.restartGame();
	expect(pulses()).toHaveLength(1);
	shell.restartGame();
	expect(pulses()).toHaveLength(2);
});
it('a refused Restart fires nothing', () => {
	shell.registerShellSeams({ reset: () => ({ ok: false }) });
	shell.restartGame();
	expect(pulses()).toHaveLength(0);
});

// every way in: one fire each, on the peer that restarted and on the others
const fired = () => get(store.flowTriggers).c?.count ?? 0;
const tick = async () => {
	await new Promise((r) => setTimeout(r, 20));
	flow.pumpFlowTick(performance.now());
};
/** a HUD Button wired to a full reset, as the HUD editor's "Reset the game" makes it; `extra` = more wires */
const withResetButton = async (extra = []) => {
	store.flowTriggers.set({});
	store.flowGraphs.set({
		scene: {
			nodes: [n('b', 'hudbutton'), n('g', 'setgamestate', { state: 'menu', reset: true }), n('r', 'onrestart', { pulse: 0.3 }), n('c', 'counter')],
			edges: [
				{ id: 'e1', source: 'b', target: 'g', sourceHandle: null, targetHandle: 'trigger' },
				{ id: 'e2', source: 'r', target: 'c', sourceHandle: null, targetHandle: null },
				...extra
			]
		}
	});
	await tick();
};
it('the headset menu fires it once', () => {
	store.flowTriggers.set({});
	shell.pressShellHit('shell:item:restart');
	expect(pulses()).toHaveLength(1);
	expect(fired()).toBe(1);
});
it('a button with a full reset fires it once, on the presser and on everyone who gets the press', async () => {
	for (const received of [false, true]) {
		await withResetButton();
		sent = [];
		flow.applyNodeTrigger('b', triggerNow(), !received, null, null, undefined, received, received ? 'other' : null);
		for (let i = 0; i < 5; i++) await tick();
		expect(fired(), 'received ' + received).toBe(1);
		expect(pulses()).toHaveLength(0); // everyone makes the same one from the press itself
	}
});
it('On Restart into a full reset does not go round in circles', async () => {
	await withResetButton([{ id: 'e3', source: 'r', target: 'g', sourceHandle: null, targetHandle: 'trigger' }]);
	shell.restartGame();
	for (let i = 0; i < 10; i++) await tick();
	expect(fired()).toBe(1);
});
