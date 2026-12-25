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
