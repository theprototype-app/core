// @ts-nocheck
// The REAL flow runtime over graphs built by hand: what happens at midnight UTC (the trigger clock starts at 0 again),
// a door saved open with Auto close, Timers in a ring, and a hidden object that is moved.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });
vi.mock('$app/navigation', () => ({ goto: () => {}, pushState() {}, replaceState() {}, afterNavigate() {}, beforeNavigate() {} }));
vi.mock('idb', () => ({ openDB: async () => ({ get: async () => undefined, put: async () => {}, delete: async () => {}, getAll: async () => [], getAllKeys: async () => [] }) }));

/** ids are new in every test: the runtime remembers a node id on purpose */
let round = 0;
const own = (id) => id + round;
const n = (id, type, data = {}) => ({ id: own(id), type, position: { x: 0, y: 0 }, data });
const e = (source, target, targetHandle) => ({ id: `e-${source}-${target}-${targetHandle ?? ''}`, source: own(source), target: own(target), ...(targetHandle ? { targetHandle } : {}) });
const NOON = Date.UTC(2026, 0, 5, 12);
const LATE = Date.UTC(2026, 0, 5, 23, 59, 50);
const NEXT = Date.UTC(2026, 0, 6, 0, 0, 30);

let flow, store, scene, game, raf, group, box, now = 5_000_000;
const tick = (ms = 16) => (vi.advanceTimersByTime(ms), flow.pumpFlowTick((now += ms)));
const run = (seconds) => {
	for (let i = 0; i < seconds * 20; i++) tick(50);
};
const at = (ms) => (vi.setSystemTime(ms), tick());
const stamp = () => (Date.now() % 86400000) / 1000;
const press = (id) => (flow.applyNodeTrigger(own(id), stamp(), false), tick(), tick());
const graph = (nodes, edges = []) => store.updateGraph('scene', () => ({ nodes, edges }));

beforeAll(async () => {
	raf = globalThis.requestAnimationFrame;
	globalThis.requestAnimationFrame = () => 0;
	scene = await import('../../src/stores/sceneStore');
	store = await import('../../src/stores/flowStore');
	flow = await import('../../src/lib/flowRuntime');
	game = await import('../../src/lib/gameState');
	await import('../../src/lib/nodesHandler');
	globalThis.window = { addEventListener() {}, removeEventListener() {} }; // the runtime starts only in a page
	flow.startFlowRuntime();
	await vi.dynamicImportSettled();
	delete globalThis.window;
	vi.useFakeTimers({ toFake: ['Date', 'performance'], now: NOON });
}, 60000);
afterAll(() => {
	vi.useRealTimers();
	scene.isLocked.set(null);
	store.flowGraphs.set({ scene: { nodes: [], edges: [] } });
	globalThis.requestAnimationFrame = raf;
});
beforeEach(() => {
	round++;
	vi.setSystemTime(NOON);
	group = new THREE.Group();
	group.add((box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())));
	scene.objectsGroup.set(group);
	scene.isLocked.set(true);
	store.flowTriggers.set({});
	store.flowGraphs.set({ scene: { nodes: [], edges: [] } });
	tick();
});

describe('a door saved open with Auto close', () => {
	const door = (data) => graph([n('d', 'toggleanim', { duration: 0.6, autoClose: 3, state: 'open', ...data }), n('s', 'objectselector', { selected: box.uuid })], [e('d', 's')]);

	it('stands open, closes after its time, and always has a real pose', () => {
		door();
		tick();
		expect(box.rotation.y).toBeCloseTo(Math.PI / 2, 3);
		run(2);
		expect(box.rotation.y).toBeCloseTo(Math.PI / 2, 3);
		for (let i = 0; i < 60; i++) {
			tick(50);
			expect([...box.position.toArray(), box.rotation.y, ...box.scale.toArray()].every(Number.isFinite)).toBe(true);
		}
		expect(box.rotation.y).toBeCloseTo(0, 3);
	});

	it('without Auto close it stays open', () => {
		door({ autoClose: 0 });
		run(5);
		expect(box.rotation.y).toBeCloseTo(Math.PI / 2, 3);
	});
});

describe('midnight UTC', () => {
	const setter = (value) => n('v', 'setvariable', { name: 'a', op: 'set', value });
	const value = () => get(game.gameState).vars.a;

	it('an action node acts before and after it', () => {
		at(LATE);
		graph([n('c', 'onclick'), setter(1)], [e('c', 'v', 'trigger')]);
		tick();
		press('c');
		expect(value()).toBe(1);
		graph([n('c', 'onclick'), setter(7)], [e('c', 'v', 'trigger')]);
		at(NEXT);
		press('c');
		expect(value()).toBe(7);
	});

	it('a node first seen in the morning still acts late in the evening, and the next day', () => {
		at(Date.UTC(2026, 0, 5, 9));
		graph([n('c', 'onclick'), setter(1)], [e('c', 'v', 'trigger')]);
		tick();
		let v = 1;
		for (const when of [Date.UTC(2026, 0, 5, 22), Date.UTC(2026, 0, 6, 8, 59), Date.UTC(2026, 0, 6, 22, 5)]) {
			graph([n('c', 'onclick'), setter(++v)], [e('c', 'v', 'trigger')]);
			at(when);
			press('c');
			expect(value()).toBe(v);
		}
	});

	it('a pulse older than the node is still refused, also one from before midnight', () => {
		game.gameState.update((s) => ({ ...s, vars: { ...s.vars, a: 0 } }));
		for (const [now, old] of [[NOON, 43100], [NEXT, 86395]]) {
			round++;
			at(now);
			graph([]);
			tick();
			store.flowTriggers.set({ [own('c')]: { count: 0, lastT: old } });
			graph([n('c', 'onclick'), setter(9)], [e('c', 'v', 'trigger')]);
			tick();
			tick();
			expect(value()).toBe(0);
		}
	});

	it('restored history is not acted on, a press after it is', () => {
		at(LATE);
		graph([n('c', 'onclick'), setter(3)], [e('c', 'v', 'trigger')]);
		tick();
		flow.markTriggerHistory();
		expect(flow.triggerHistoryEpoch()).toBeCloseTo(stamp(), 1);
		at(NEXT);
		press('c');
		expect(value()).toBe(3);
	});

	it('the newest pulse on a Latch wins: across midnight, and hours apart on one day', () => {
		graph([n('s', 'onclick'), n('r', 'onclick'), n('l', 'latch', {})], [e('s', 'l', 'set'), e('r', 'l', 'reset')]);
		const latch = (now, set, reset) => {
			at(now);
			store.flowTriggers.set({ [own('s')]: { count: 0, lastT: set }, [own('r')]: { count: 0, lastT: reset } });
			tick();
			return flow.nodeValueOf(own('l'));
		};
		expect(latch(NEXT, 86390, 5)).toBe(false);
		expect(latch(NEXT, 5, 86390)).toBe(true);
		const evening = Date.UTC(2026, 0, 5, 22, 0, 10);
		expect(latch(evening, 32400, 79200)).toBe(false); // set 09:00, reset 22:00
		expect(latch(evening, 79200, 32400)).toBe(true);
		expect(latch(evening, 79200, 79200)).toBe(true); // a tie reads as set
	});

	it('a door opened just before it stays open, and closes on a press after it', () => {
		at(LATE);
		graph([n('c', 'onclick'), n('d', 'toggleanim', { duration: 0.6, autoClose: 0 }), n('s', 'objectselector', { selected: box.uuid })], [e('c', 'd', 'trigger'), e('d', 's')]);
		tick();
		tick(); // the door is seen first, then pressed
		press('c');
		run(2);
		expect(box.rotation.y).toBeCloseTo(Math.PI / 2, 3);
		at(NEXT);
		expect(box.rotation.y).toBeCloseTo(Math.PI / 2, 3);
		press('c');
		run(2);
		expect(box.rotation.y).toBeCloseTo(0, 3);
	});
});

describe('Timers', () => {
	it('two in a ring answer, and do not pause the flow', () => {
		graph([n('t1', 'timer', { delay: 1, a: 4 }), n('t2', 'timer', { delay: 1, a: 5 })], [e('t1', 't2', 'a'), e('t2', 't1', 'a')]);
		expect(flow.nodeValueOf(own('t1'))).toBe(5);
		expect(flow.nodeValueOf(own('t2'))).toBe(4);
		graph([n('t1', 'timer'), n('t2', 'timer'), n('h', 'hudtext', { element: 'x' })], [e('t1', 't2', 'a'), e('t2', 't1', 'a'), e('t1', 'h', 'value')]);
		tick();
		for (let i = 0; i < 5; i++) tick();
		expect(get(store.flowPaused)).toEqual({ paused: false, reason: '' });
	});

	it('a loop through one Timer reads as before: what feeds it is read once more, a delay ago', () => {
		graph([n('one', 'number', { value: 1 }), n('m', 'math', { op: 'add', a: 0, b: 0 }), n('t', 'timer', { delay: 1, a: 0 })], [e('one', 'm', 'a'), e('t', 'm', 'b'), e('m', 't', 'a')]);
		expect(flow.nodeValueOf(own('m'))).toBe(2);
	});
});

describe('an object a Visibility node hides while playing', () => {
	it('is moved by somebody: it takes the move and shows again after Play', () => {
		store.flowGraphs.set({ scene: { nodes: [], edges: [] }, [box.uuid]: { nodes: [n('v', 'visibility', { on: false, whilePlaying: true })], edges: [] } });
		tick();
		expect(box.visible).toBe(false);
		box.position.set(1, 2, 3);
		flow.notifyExternalMove(box.uuid);
		tick();
		scene.isLocked.set(null);
		tick();
		tick();
		expect({ visible: box.visible, at: box.position.toArray() }).toEqual({ visible: true, at: [1, 2, 3] });
	});
});
