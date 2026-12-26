// @ts-nocheck: graphs built by hand
// A behaviour's `this.emit(name)` reaches the nodes that act on a rising VALUE (Play Animation), not only the ones that
// read the trigger's stamp (Play Sound). The REAL runtime ticks; the pulse is sent the way the emitter sends it.
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import * as THREE from 'three';

globalThis.$state = (v) => v;
globalThis.$state.raw = (v) => v;
globalThis.$derived = (v) => v;
globalThis.$derived.by = (f) => f();
globalThis.$effect = () => {};
globalThis.$effect.root = (f) => f();
vi.mock('$app/navigation', () => ({ goto: () => {}, pushState() {}, replaceState() {}, afterNavigate() {}, beforeNavigate() {} }));
vi.mock('idb', () => ({ openDB: async () => ({ get: async () => undefined, put: async () => {}, delete: async () => {}, getAll: async () => [], getAllKeys: async () => [] }) }));
const played = vi.hoisted(() => []);
vi.mock('../../src/lib/animationPreview', async (original) => ({ ...(await original()), play: (uuid) => played.push(uuid) }));
/** the behaviour's replicated state, by node id */
const state = vi.hoisted(() => ({ b: { score: 7 } }));

const n = (id, type, data = {}) => ({ id, type, position: { x: 0, y: 0 }, data });
const e = (source, target, targetHandle, sourceHandle) => ({ id: `${source}.${sourceHandle}-${target}.${targetHandle}`, source, target, targetHandle, sourceHandle });

describe('a behaviour event into Play Animation', () => {
	let flow, store, scene, clock, box, raf, now = 5_000_000;
	const tick = (ms = 16) => (vi.advanceTimersByTime(ms), flow.pumpFlowTick((now += ms)));
	const emit = (name) => flow.applyNodeTrigger('b#' + name, (clock.sessionNow() % 86400000) / 1000, false);

	beforeAll(async () => {
		raf = globalThis.requestAnimationFrame;
		globalThis.requestAnimationFrame = () => 0;
		scene = await import('../../src/stores/sceneStore');
		store = await import('../../src/stores/flowStore');
		flow = await import('../../src/lib/flowRuntime');
		clock = await import('../../src/lib/sessionClock');
		globalThis.window = { addEventListener() {}, removeEventListener() {} }; // the runtime starts only in a page
		flow.startFlowRuntime();
		await vi.dynamicImportSettled();
		delete globalThis.window;
		vi.useFakeTimers({ toFake: ['Date', 'performance'], now: 1_700_000_000_000 });
	}, 60000);
	afterAll(() => {
		vi.useRealTimers();
		scene.isLocked.set(null);
		store.flowGraphs.set({ scene: { nodes: [], edges: [] } });
		globalThis.requestAnimationFrame = raf;
	});
	beforeEach(() => {
		const group = new THREE.Group();
		group.add((box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())));
		scene.objectsGroup.set(group);
		scene.isLocked.set(true);
		store.flowGraphs.set({
			scene: {
				nodes: [n('b', 'behaviour', { enabled: false, code: '' }), n('p', 'playanim', { action: 'play' }), n('s', 'objectselector', { selected: box.uuid })],
				edges: [e('b', 'p', 'trigger', 'open'), { id: 'p-s', source: 'p', target: 's' }]
			}
		});
		tick();
		played.length = 0;
	});

	it('plays once per emit, and only for its own output', () => {
		tick();
		expect(played, 'nothing emitted yet').toEqual([]);
		emit('close');
		tick();
		expect(played, 'another event of the same behaviour').toEqual([]);
		emit('open');
		for (let i = 0; i < 30; i++) tick();
		expect(played).toEqual([box.uuid]);
		tick(1000);
		emit('open');
		tick();
		expect(played).toEqual([box.uuid, box.uuid]);
	});
});

describe('the behaviour node’s outputs', () => {
	it('state values stay as they are; a wired event reads 1 for its pulse, then 0; a state field of that name wins', async () => {
		const { default: logic } = await import('../../src/lib/nodes/families/logic.js');
		const def = logic.nodes.find((x) => x.type === 'behaviour');
		const rt = { behavioursRef: { behaviourState: (id) => state[id] }, pulseAt: (at, t, p) => (t - at >= 0 && t - at < p ? 1 : 0) };
		const allEdges = [e('b', 'x', 'a', 'score'), e('b', 'x', 'b', 'open'), e('b', 'x', 'c', 'never'), e('other', 'x', 'd', 'open')];
		const ctx = { triggers: { 'b#open': { lastT: 10 }, 'b#score': { lastT: 10 }, 'b#unwired': { lastT: 10 } } };
		const at = (time) => def.eval({ id: 'b' }, { ctx, time, allEdges }, rt).__handles;
		expect(at(10.1)).toEqual({ score: 7, open: 1 });
		expect(at(11)).toEqual({ score: 7, open: 0 });
		expect(state.b, 'the replicated state is not written to').toEqual({ score: 7 });
	});
});
