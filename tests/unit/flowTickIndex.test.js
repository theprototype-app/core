// @ts-nocheck — graphs built by hand
// The flow tick looks only at the nodes and wires that can matter to each pass (flowTickIndex.js). These run the
// REAL runtime, change the graph in every way it can change, and read what the very next tick did to the scene.
// A list that outlived its graph would leave an effect running, or never start one.
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
import { createFlowTickIndex } from '../../src/lib/flowTickIndex.js';

globalThis.$state = (v) => v;
globalThis.$state.raw = (v) => v;
globalThis.$derived = (v) => v;
globalThis.$derived.by = (f) => f();
globalThis.$effect = () => {};
globalThis.$effect.root = (f) => f();
vi.mock('$app/navigation', () => ({ goto: () => {}, pushState() {}, replaceState() {}, afterNavigate() {}, beforeNavigate() {} }));
vi.mock('idb', () => ({ openDB: async () => ({ get: async () => undefined, put: async () => {}, delete: async () => {}, getAll: async () => [], getAllKeys: async () => [] }) }));

const byId = (list, id) => list.find((n) => n.id === id);
const n = (id, type, data = {}, extra = {}) => ({ id, type, position: { x: 0, y: 0 }, data, ...extra });
const e = (source, target, targetHandle, sourceHandle) => ({ id: `e-${source}${sourceHandle ? '.' + sourceHandle : ''}-${target}${targetHandle ? '.' + targetHandle : ''}`, source, target, ...(targetHandle ? { targetHandle } : {}), ...(sourceHandle ? { sourceHandle } : {}) });

describe('the index alone', () => {
	const make = () => createFlowTickIndex(byId, 'scene');

	it('lists keep the graph order, and a new array starts them afresh', () => {
		const ix = make();
		const nodes = [n('b', 'spin'), n('a', 'sound'), n('c', 'spin'), n('s', 'objectselector')];
		const edges = [e('c', 's'), e('a', 's'), e('b', 's')];
		ix.at(nodes, edges);
		expect(ix.ofType('spin').map((x) => x.id)).toEqual(['b', 'c']);
		expect(ix.where('not', (t) => t !== 'objectselector').map((x) => x.id)).toEqual(['b', 'a', 'c']);
		expect(ix.wiresFrom('spin', (t) => t === 'spin').map((x) => x.source)).toEqual(['c', 'b']);
		expect(ix.effects((t) => t === 'spin', () => false).edges.map((x) => x.source)).toEqual(['c', 'b']);
		const built = ix.builds();
		ix.at(nodes, edges).verify();
		expect(ix.builds(), 'the same graph is not read again').toBe(built);
		ix.at([...nodes, n('d', 'spin')], edges);
		expect(ix.ofType('spin').map((x) => x.id)).toEqual(['b', 'c', 'd']);
		expect(ix.ofType('never')).toEqual([]);
	});

	it('a type or a wire end changed on the object itself is seen by the next check', () => {
		const ix = make();
		const nodes = [n('a', 'number'), n('s', 'objectselector'), n('m', 'math')];
		const edges = [e('a', 's')];
		const spins = () => ix.effects((t) => t === 'spin', () => false).edges.length;
		ix.at(nodes, edges);
		expect(spins()).toBe(0);
		nodes[0].type = 'spin';
		ix.verify();
		expect(spins()).toBe(1);
		edges[0].target = 'm';
		ix.verify();
		expect(spins()).toBe(0);
		expect(ix.wiredToSelector().size).toBe(0);
		edges[0].target = 's';
		edges[0].source = 'm';
		ix.verify();
		expect(spins()).toBe(0);
		expect([...ix.wiredToSelector()]).toEqual(['m']);
	});

	it('against the full walk: random graphs, random types that become effects', () => {
		let seed = 7;
		const rnd = (k) => (seed = (seed * 1103515245 + 12345) % 2147483648) % k;
		const TYPES = ['spin', 'mod-fx', 'script', 'sound', 'objectselector', 'number'];
		const ix = make();
		let checked = 0;
		for (let round = 0; round < 60; round++) {
			const nodes = Array.from({ length: 30 }, (_, i) => n('n' + i, TYPES[rnd(TYPES.length)], {}, { __graph: rnd(3) ? 'obj' + rnd(4) : 'scene' }));
			const edges = Array.from({ length: 50 }, () => e('n' + rnd(32), 'n' + rnd(32)));
			for (const live of [new Set(['spin', 'script']), new Set(['spin', 'script', 'mod-fx']), new Set(['script'])]) {
				const names = (t) => t === 'spin';
				const typeOf = (id) => byId(nodes, id)?.type;
				const wired = (x) => edges.some((w) => w.source === x.id && typeOf(w.target) === 'objectselector');
				const got = ix.at(nodes, edges).effects((t) => live.has(t), names);
				expect(got.edges).toEqual(edges.filter((w) => live.has(typeOf(w.source)) && typeOf(w.target) === 'objectselector'));
				expect(got.nodes).toEqual(nodes.filter((x) => live.has(x.type) && (names(x.type) || (x.__graph !== 'scene' && !wired(x)))));
				checked += got.edges.length + got.nodes.length;
			}
		}
		expect(checked).toBeGreaterThan(300);
	});

	it('the selectors past a node: the same as walking every wire, on random graphs with loops and loose ends', () => {
		let seed = 11;
		// the high bits: the low ones of this generator repeat every few draws
		const rnd = (k) => ((seed = (seed * 48271) % 2147483647) >> 8) % k;
		const ix = make();
		const walk = (nodes, edges, start) => {
			const found = new Set();
			const seen = new Set([start]);
			const stack = [start];
			while (stack.length) {
				const cur = stack.pop();
				for (const w of edges) {
					if (w.source !== cur || seen.has(w.target)) continue;
					seen.add(w.target);
					if (byId(nodes, w.target)?.type === 'objectselector') found.add(w.target);
					else stack.push(w.target);
				}
			}
			return [...found].sort();
		};
		let found = 0;
		for (let round = 0; round < 60; round++) {
			const nodes = Array.from({ length: 30 }, (_, i) => n('n' + i, ['onclick', 'math', 'objectselector', 'sound'][rnd(4)]));
			const edges = Array.from({ length: 45 }, () => e('n' + rnd(32), 'n' + rnd(32)));
			ix.at(nodes, edges);
			for (let i = 0; i < 32; i++) {
				const got = ix.selectorsPast('n' + i).map((x) => x.id);
				expect(new Set(got).size, 'each selector once').toBe(got.length);
				expect([...got].sort()).toEqual(walk(nodes, edges, 'n' + i));
				expect(ix.wiresOut('n' + i)).toEqual(edges.filter((w) => w.source === 'n' + i));
				found += got.length;
			}
		}
		expect(found).toBeGreaterThan(300);
	});

	it('the selectors past a node are walked once per graph, and again after a wire changed', () => {
		const ix = make();
		const nodes = [n('c', 'onclick'), n('p', 'particles'), n('s', 'objectselector'), n('s2', 'objectselector')];
		const edges = [e('c', 'p'), e('p', 's')];
		const past = () => ix.selectorsPast('c').map((x) => x.id);
		ix.at(nodes, edges);
		expect(past()).toEqual(['s']);
		expect(ix.selectorsPast('c')).toBe(ix.selectorsPast('c'));
		ix.at(nodes, [...edges, e('c', 's2')]);
		expect(past().sort()).toEqual(['s', 's2']);
		ix.at(nodes, edges);
		edges[1].target = 's2';
		ix.verify();
		expect(past()).toEqual(['s2']);
	});
});

describe('the running tick', () => {
	let flow, store, scene, handler, sdk, io, dbg;
	let raf, group, box, ball, now = 5_000_000;
	const tick = (ms = 16) => (vi.advanceTimersByTime(ms), flow.pumpFlowTick((now += ms)));
	/** colour the last tick left on the box */
	const colour = (o = box) => '#' + o.material.color.getHexString();
	const graph = (nodes, edges = []) => store.updateGraph('scene', () => ({ nodes, edges }));
	const pick = (o, id = 's') => n(id, 'objectselector', { selected: o.uuid });

	beforeAll(async () => {
		raf = globalThis.requestAnimationFrame;
		globalThis.requestAnimationFrame = () => 0;
		scene = await import('../../src/stores/sceneStore');
		store = await import('../../src/stores/flowStore');
		flow = await import('../../src/lib/flowRuntime');
		handler = await import('../../src/lib/nodesHandler');
		sdk = await import('../../src/lib/sdk/registries.js');
		io = await import('../../src/lib/moduleNodeIO.js');
		dbg = await import('../../src/lib/flowDebug');
		globalThis.window = { addEventListener() {}, removeEventListener() {} }; // the runtime starts only in a page
		flow.startFlowRuntime();
		await vi.dynamicImportSettled();
		delete globalThis.window;
		vi.useFakeTimers({ toFake: ['Date', 'performance'], now: 1_700_000_000_000 });
	}, 60000);
	afterAll(async () => {
		vi.useRealTimers();
		scene.isLocked.set(null);
		store.flowGraphs.set({ scene: { nodes: [], edges: [] } });
		globalThis.requestAnimationFrame = raf;
	});
	beforeEach(() => {
		group = new THREE.Group();
		const mesh = (name) => Object.assign(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ color: '#808080' })), { name });
		group.add((box = mesh('box')), (ball = mesh('ball')));
		scene.objectsGroup.set(group);
		scene.isLocked.set(true);
		store.mutedFlowObjects.set([]);
		store.flowGraphs.set({ scene: { nodes: [], edges: [] } });
		tick();
	});

	it('a click right after a graph change goes by the new wires, with no tick between', () => {
		const stamp = () => get(store.flowTriggers).clk?.lastT;
		const nodes = [n('clk', 'onclick'), n('p', 'particles'), pick(box)];
		graph(nodes, [e('clk', 'p'), e('p', 's')]);
		expect(flow.fireObjectClick(box.uuid), 'through the effect node').toBe(1);
		expect(typeof stamp()).toBe('number');
		expect(flow.fireObjectClick(ball.uuid)).toBe(0);
		expect(flow.objectHasOnClick(box.uuid)).toBe(true);
		graph(nodes, [e('clk', 'p')]);
		expect(flow.fireObjectClick(box.uuid), 'unwired').toBe(0);
		expect(flow.objectHasOnClick(box.uuid)).toBe(false);
		graph([n('clk', 'onclick'), n('p', 'particles'), pick(ball)], [e('clk', 'p'), e('p', 's')]);
		expect(flow.fireObjectClick(box.uuid)).toBe(0);
		expect(flow.fireObjectClick(ball.uuid), 'the selector names another object').toBe(1);
		graph([n('clk', 'onclick', { muted: true }), n('p', 'particles'), pick(ball)], [e('clk', 'p'), e('p', 's')]);
		expect(flow.fireObjectClick(ball.uuid), 'a muted trigger').toBe(0);
	});

	it('a click counts once per wire into a Counter', () => {
		graph([n('clk', 'onclick'), n('clkCount', 'counter'), pick(box)], [e('clk', 's'), e('clk', 'clkCount', 'trigger')]);
		const count = () => get(store.flowTriggers).clkCount?.count ?? 0;
		const before = count();
		flow.fireObjectClick(box.uuid);
		expect(count()).toBe(before + 1);
	});

	it('a node or a wire that comes, goes, or is muted changes the next tick', () => {
		graph([n('v', 'visibility', { on: false }), pick(box)]);
		tick();
		expect(box.visible, 'not wired yet').toBe(true);
		graph([n('v', 'visibility', { on: false }), pick(box)], [e('v', 's')]);
		tick();
		expect(box.visible).toBe(false);
		graph([n('v', 'visibility', { on: false, muted: true }), pick(box)], [e('v', 's')]);
		tick();
		expect(box.visible, 'a muted node lets go').toBe(true);
		graph([n('v', 'visibility', { on: false }), pick(box)], [e('v', 's')]);
		tick();
		store.mutedFlowObjects.set([box.uuid]);
		tick();
		expect(box.visible, 'a muted object lets go, with no graph change').toBe(true);
		store.mutedFlowObjects.set([]);
		tick();
		expect(box.visible).toBe(false);
	});

	it('data edited in place: whilePlaying, the picked object, a direct target', () => {
		const vis = n('v', 'visibility', { on: false });
		const sel = pick(box);
		graph([vis, sel], [e('v', 's')]);
		tick();
		expect(box.visible).toBe(false);
		sel.data.selected = ball.uuid;
		tick();
		expect([box.visible, ball.visible]).toEqual([true, false]);
		scene.isLocked.set(null);
		tick();
		expect(ball.visible, 'no whilePlaying: also in the editor').toBe(false);
		vis.data.whilePlaying = true;
		tick();
		expect(ball.visible).toBe(true);
		scene.isLocked.set(true);
		tick();
		expect(ball.visible).toBe(false);
		sel.data.selected = '-None-';
		tick();
		expect(ball.visible).toBe(true);
		vis.data.target = box.uuid;
		tick();
		expect(box.visible, 'a target named later').toBe(false);
		vis.data = { on: false };
		tick();
		expect(box.visible).toBe(true);
	});

	it('a Script that declares an output in place stops being an effect, and starts again without it', () => {
		const code = n('c', 'script', { code: 'object.position.y = base.pos[1] + 2;' });
		graph([code, pick(box)], [e('c', 's')]);
		tick();
		const asEffect = box.position.y;
		code.data.outputs = [{ name: 'out', type: 'number' }];
		tick();
		expect(box.position.y).toBe(0);
		delete code.data.outputs;
		tick();
		expect(box.position.y).toBe(asEffect);
	});

	it('a type changed on the node itself', () => {
		const x = n('v', 'number', { on: false });
		graph([x, pick(box)], [e('v', 's')]);
		tick();
		expect(box.visible).toBe(true);
		x.type = 'visibility';
		tick();
		expect(box.visible).toBe(false);
	});

	it('a module that registers its effect after the graph is there, and one that goes', () => {
		graph([n('m', 'late-fx'), pick(box)], [e('m', 's')]);
		tick();
		expect(box.position.x).toBe(0);
		sdk.moduleEffects['late-fx'] = (object) => (object.position.x = 5);
		tick();
		expect(box.position.x).toBe(5);
		delete sdk.moduleEffects['late-fx'];
		tick();
		expect(box.position.x).toBe(0);
	});

	it("a peer's edits: a node, its data, a wire, both gone", () => {
		graph([pick(box)]);
		tick();
		handler.createFlowNode(n('v', 'visibility', { on: false }));
		handler.createFlowEdge(e('v', 's'));
		tick();
		expect(box.visible).toBe(false);
		handler.updateFlowNodeData('v', { on: true });
		tick();
		expect(box.visible).toBe(true);
		handler.updateFlowNodeData('v', { on: false });
		tick();
		expect(box.visible).toBe(false);
		handler.deleteFlowEdges([e('v', 's').id]);
		tick();
		expect(box.visible).toBe(true);
		handler.createFlowEdge(e('v', 's'));
		tick();
		expect(box.visible).toBe(false);
		handler.deleteFlowNodes(['v']);
		tick();
		expect(box.visible).toBe(true);
	});

	it('undo and redo of a deleted effect', async () => {
		const history = await import('../../src/lib/history');
		const graphs = await import('../../src/lib/flowGraphs');
		const vis = n('v', 'visibility', { on: false });
		graph([vis, pick(box)], [e('v', 's')]);
		tick();
		expect(box.visible).toBe(false);
		graphs.recordFlowNodesEntry({ op: 'delete', graphId: 'scene', nodes: [handler.serializeNode(vis)], edges: [handler.serializeEdge(e('v', 's'))] });
		handler.deleteFlowNodes(['v']);
		tick();
		expect(box.visible).toBe(true);
		history.undo();
		tick();
		expect(box.visible).toBe(false);
		history.redo();
		tick();
		expect(box.visible).toBe(true);
	});

	it("an object's own graph: its owner by default, a wired selector instead, and a new owner", () => {
		const vis = () => n('v', 'visibility', { on: false });
		store.updateGraph(box.uuid, () => ({ nodes: [vis()], edges: [] }));
		tick();
		expect(box.visible).toBe(false);
		store.updateGraph(box.uuid, () => ({ nodes: [vis(), pick(ball)], edges: [e('v', 's')] }));
		tick();
		expect([box.visible, ball.visible]).toEqual([true, false]);
		store.updateGraph(box.uuid, () => ({ nodes: [vis(), pick(ball)], edges: [] }));
		tick();
		expect([box.visible, ball.visible]).toEqual([false, true]);
		store.removeGraphDocument(box.uuid);
		tick();
		expect(box.visible).toBe(true);
	});

	it('an embedded object flow: values in the same tick, out the next, and a wire added later', () => {
		store.updateGraph(ball.uuid, () => ({ nodes: [n('in', 'flowinput', { name: 'x', fallback: 1 }), n('out', 'flowoutput', { name: 'y' })], edges: [e('in', 'out', 'value')] }));
		const parts = [n('five', 'number', { value: 5 }), n('of', 'objectflow', { flowUuid: ball.uuid }), n('add', 'math', { op: 'add', b: 100 })];
		graph(parts, [e('of', 'add', 'a', 'y')]);
		for (let i = 0; i < 3; i++) tick();
		tick(200);
		expect(get(store.flowValues).add).toBe(101);
		graph(parts, [e('of', 'add', 'a', 'y'), e('five', 'of', 'x')]);
		tick();
		tick(200);
		expect(get(store.flowValues).add).toBe(105);
	});

	it('effects stack on an object in graph order, by wire and by node', () => {
		const red = n('r', 'visibility', { on: false });
		const blue = n('b', 'visibility', { on: true });
		graph([red, blue, pick(box)], [e('r', 's'), e('b', 's')]);
		tick();
		expect(box.visible, 'the last wire wins').toBe(true);
		graph([red, blue, pick(box)], [e('b', 's'), e('r', 's')]);
		tick();
		expect(box.visible).toBe(false);
		red.data.target = blue.data.target = box.uuid;
		graph([red, blue], []);
		tick();
		expect(box.visible, 'the last node wins').toBe(true);
		graph([blue, red], []);
		tick();
		expect(box.visible).toBe(false);
	});

	it('a scene driven in many objects at once: each is found, one taken out is let go', () => {
		const many = Array.from({ length: 12 }, () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()));
		const holder = new THREE.Group();
		holder.add(...many);
		group.add(holder);
		// the first one's effect takes the last one out of the scene in the middle of the pass
		sdk.moduleEffects['take-out'] = () => void holder.remove(many[11]);
		graph([n('take', 'take-out', {}), ...many.map((o, i) => n('v' + i, 'visibility', { on: false, target: o.uuid })), pick(many[0])], [e('take', 's')]);
		tick();
		delete sdk.moduleEffects['take-out'];
		expect(many.map((o) => o.visible)).toEqual([...Array(11).fill(false), true]);
	});

	it('a Delay forgets the pulse of a deleted node', () => {
		const nodes = () => [n('k', 'onclick'), n('d', 'delay', { seconds: 0.05 }), n('count', 'counter')];
		const wires = [e('k', 'd', 'trigger'), e('d', 'count', 'trigger')];
		graph(nodes(), wires);
		tick();
		const count = () => get(store.flowTriggers).count?.count ?? 0;
		const press = () => flow.applyNodeTrigger('k', (Date.now() % 86400000) / 1000, false);
		press();
		for (let i = 0; i < 8; i++) tick();
		expect(count()).toBe(1);
		graph([nodes()[0], nodes()[2]], []);
		tick();
		graph(nodes(), wires);
		press();
		for (let i = 0; i < 8; i++) tick();
		expect(count(), 'the delay made again fires again, once').toBe(2);
	});

	it('a hit is remembered for a node that is there, and goes with it', () => {
		const hit = () => flow.nodeValueOf('imp', 'strength');
		flow.noteContactHit('imp', [3, 'wood']);
		graph([n('imp', 'onimpact')], []);
		expect(hit(), 'told before the node was there').toBe(0);
		flow.noteContactHit('imp', [3, 'wood']);
		expect(hit()).toBe(3);
		graph([], []);
		graph([n('imp', 'onimpact')], []);
		expect(hit(), 'a node made again starts new').toBe(0);
	});

	it('the debugger holds a pause: the held clock, and a graph edited meanwhile', () => {
		graph([n('sp', 'spin', { speed: 1 }), pick(box)], [e('sp', 's')]);
		tick(500);
		dbg.setDebugOpen(true);
		dbg.requestDebug('pause');
		tick();
		const held = box.rotation.toArray().join();
		tick(700);
		expect(box.rotation.toArray().join(), 'premise: paused').toBe(held);
		graph([n('sp', 'spin', { speed: 1 }), pick(box), n('v', 'visibility', { on: false, target: ball.uuid })], [e('sp', 's')]);
		tick(100);
		expect(ball.visible, 'an effect added in the pause acts').toBe(false);
		expect(box.rotation.toArray().join()).toBe(held);
		dbg.requestDebug('resume');
		tick(100);
		dbg.setDebugOpen(false);
		tick(100);
		expect(box.rotation.toArray().join()).not.toBe(held);
	});

	describe('the live readout nobody reads', () => {
		const settle = () => (vi.advanceTimersByTime(20000), tick(200), tick(200)); // the last reader is long gone
		it('a read gets the same values as a reader who was there all along', () => {
			graph([n('t', 'time', { mode: 'sin' }), n('m', 'math', { op: 'mul', b: 3 }), n('sw', 'toggle', { on: true })], [e('t', 'm', 'a')]);
			settle();
			const read = get(store.flowValues); // asked now, worked out now, for the tick it was due
			expect(Object.keys(read).sort()).toEqual(['m', 'sw', 't']);
			expect(read.m).toBeCloseTo(read.t * 3);
			let seen;
			const off = store.flowValues.subscribe((v) => (seen = v));
			expect(seen, 'nothing new was due').toBe(read);
			tick(200);
			expect(seen).not.toBe(read);
			expect(seen.t).toBeCloseTo(Math.sin((Date.now() % 86400000) / 1000));
			off();
		});

		it('is skipped, and comes back while it is read', () => {
			graph([n('a', 'number', { value: 1 }), n('b', 'math', { a: 1, b: 2 })]);
			settle();
			expect(flow.flowValueStats().evals, 'nothing asks for these two').toBe(0);
			get(store.flowValues);
			tick(200);
			expect(flow.flowValueStats().evals, 'just read: kept coming').toBe(2);
			settle();
			expect(flow.flowValueStats().evals).toBe(0);
		});

		it("a module's own value node still runs", () => {
			let runs = 0;
			io.registerModuleValueNode('mod-val', () => ++runs, 'number');
			graph([n('x', 'mod-val')]);
			settle();
			const before = runs;
			tick(200);
			expect(runs).toBe(before + 1);
			delete io.moduleValueNodes['mod-val'];
		});
	});
});
