// @ts-nocheck
// The Play menu's Restart reaches the scene: On Restart fires once per Restart and is sent to the others.
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';

globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });
vi.mock('$app/navigation', () => ({ goto: () => {}, pushState() {}, replaceState() {}, afterNavigate() {}, beforeNavigate() {} }));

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
