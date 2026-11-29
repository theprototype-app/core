// Roadmap 107 part 2 N1 (107b-nodes): the node editors' hand actions by tool, the pure half.
import { describe, it, expect } from 'vitest';
import {
	parseWireRef,
	edgesMatching,
	wireText,
	planMove,
	cardSize,
	layoutModel,
	movesFrom,
	positionsOf,
	parseWatch,
	debugAnswer,
	applyGraphEdits
} from '../../src/lib/ai/flowEditCore.js';
import { layeredLayout } from '../../src/lib/graphLayout.js';

const EDGES = [
	{ id: 'e1', source: 'click', target: 'latch', targetHandle: 'set' },
	{ id: 'e2', source: 'click', target: 'latch', targetHandle: 'reset' },
	{ id: 'e3', source: 'latch', target: 'vis', sourceHandle: 'value', targetHandle: 'on' },
	{ id: 'e4', source: 'timer', target: 'vis' }
];

describe('wire refs', () => {
	it('reads the graph text form, an id and an object', () => {
		expect(parseWireRef('click -> latch.set')).toEqual({ from: 'click', to: 'latch', fromHandle: null, toHandle: 'set' });
		expect(parseWireRef('latch.value->vis.on')).toEqual({ from: 'latch', to: 'vis', fromHandle: 'value', toHandle: 'on' });
		expect(parseWireRef('e3')).toEqual({ id: 'e3' });
		expect(parseWireRef({ from: 'click', to: 'latch.reset' })).toEqual({ from: 'click', to: 'latch', fromHandle: null, toHandle: 'reset' });
		expect('error' in parseWireRef('')).toBe(true);
		expect('error' in parseWireRef(' -> b')).toBe(true);
		expect('error' in parseWireRef({ from: 'a' })).toBe(true);
	});
	it('a missing handle takes every wire between the two; a named one only its own', () => {
		expect(edgesMatching(EDGES, parseWireRef('click -> latch')).map((e) => e.id)).toEqual(['e1', 'e2']);
		expect(edgesMatching(EDGES, parseWireRef('click -> latch.reset')).map((e) => e.id)).toEqual(['e2']);
		expect(edgesMatching(EDGES, parseWireRef('latch.value -> vis.on')).map((e) => e.id)).toEqual(['e3']);
		expect(edgesMatching(EDGES, parseWireRef('latch.out -> vis.on'))).toEqual([]);
		// the default sockets: "out" / "in" name an edge that carries no handle
		expect(edgesMatching(EDGES, parseWireRef('timer.out -> vis.in')).map((e) => e.id)).toEqual(['e4']);
		expect(edgesMatching(EDGES, parseWireRef('e2')).map((e) => e.id)).toEqual(['e2']);
		expect(edgesMatching(EDGES, parseWireRef('vis -> click'))).toEqual([]);
	});
	it('prints a wire the way list_scene does', () => {
		expect(wireText(EDGES[0])).toBe('click -> latch.set');
		expect(wireText(EDGES[2])).toBe('latch.value -> vis.on');
		expect(wireText(EDGES[3])).toBe('timer -> vis');
	});
});

describe('moves', () => {
	const boxes = { a: { x: 10, y: 20, w: 170, h: 80 }, b: { x: 400, y: 0, w: 150, h: 60 } };
	const boxOf = (/** @type {string} */ id) => /** @type {any} */ (boxes)[id] ?? null;
	it('absolute, relative and near another card', () => {
		expect(planMove({ id: 'a', x: 100.4, y: 50 }, boxOf)).toEqual({ id: 'a', x: 100, y: 50 });
		expect(planMove({ id: 'a', x: 300 }, boxOf)).toEqual({ id: 'a', x: 300, y: 20 });
		expect(planMove({ id: 'a', dx: -10, dy: 5 }, boxOf)).toEqual({ id: 'a', x: 0, y: 25 });
		expect(planMove({ id: 'a', near: 'b' }, boxOf)).toEqual({ id: 'a', x: 610, y: 0 });
	});
	it('refuses what it cannot place', () => {
		expect('error' in planMove({ id: 'zz', x: 1 }, boxOf)).toBe(true);
		expect('error' in planMove({ id: 'a' }, boxOf)).toBe(true);
		expect('error' in planMove({ id: 'a', near: 'zz' }, boxOf)).toBe(true);
	});
	it('a card already in place is not a move', () => {
		const at = (/** @type {string} */ id) => (id === 'a' ? { x: 10, y: 20 } : id === 'b' ? { x: 400, y: 0 } : null);
		expect(movesFrom([{ id: 'a', x: 10.2, y: 19.8 }, { id: 'b', x: 500, y: 0 }], at)).toEqual([{ id: 'b', before: { x: 400, y: 0 }, after: { x: 500, y: 0 } }]);
	});
	it('positions are rounded pairs', () => {
		expect(positionsOf([{ id: 'a', position: { x: 1.6, y: -2.2 } }, { id: 'b' }])).toEqual({ a: [2, -2] });
	});
});

describe('the headless tidy model', () => {
	it('sizes: measured, a note\'s own, collapsed, an estimate from sockets', () => {
		expect(cardSize({ measured: { width: 200, height: 90 } })).toEqual({ w: 200, h: 90 });
		expect(cardSize({ type: 'note', data: { w: 220, h: 140 } })).toEqual({ w: 220, h: 140 });
		expect(cardSize({ data: { collapsed: true } })).toEqual({ w: 170, h: 34 });
		expect(cardSize({}, { inputs: 3, outputs: 1 })).toEqual({ w: 170, h: 110 });
	});
	it('a chain laid out left to right with nothing overlapping', () => {
		const nodes = ['c', 'b', 'a'].map((id, i) => ({ id, type: 'x', position: { x: 0, y: i * 10 } }));
		const edges = [
			{ id: 'w1', source: 'a', target: 'b' },
			{ id: 'w2', source: 'b', target: 'c' }
		];
		const m = layoutModel(nodes, edges, (n) => cardSize(n));
		expect(m.wires).toHaveLength(2);
		expect(m.wires[0]).toMatchObject({ sx: 170, tx: 0, sp: 'right', tp: 'left' });
		const r = layeredLayout(m.boxes, m.wires);
		const x = Object.fromEntries(r.boxes.map((b) => [b.id, b.x]));
		expect(x.a).toBeLessThan(x.b);
		expect(x.b).toBeLessThan(x.c);
		expect(r.lint.ok).toBe(true);
	});
	it('a frame note is a frame box', () => {
		const m = layoutModel([{ id: 'f', type: 'note', position: { x: 0, y: 0 }, data: { frame: ['a'], w: 300, h: 200 } }], [], (n) => cardSize(n));
		expect(m.boxes[0].kind).toBe('frame');
	});
});

describe('the debugger', () => {
	it('watches by word', () => {
		expect(parseWatch('score')).toEqual({ kind: 'var', key: 'score' });
		expect(parseWatch('var:lives')).toEqual({ kind: 'var', key: 'lives' });
		expect(parseWatch('player:health')).toEqual({ kind: 'player', key: 'health' });
		expect(parseWatch('node:n1.value')).toEqual({ kind: 'node', key: 'n1', handle: 'value' });
		expect(parseWatch('')).toBeNull();
		expect(parseWatch('player:')).toBeNull();
	});
	it('the answer says where it paused and what the wires carry', () => {
		const a = debugAnswer(
			{ mode: 'paused', at: { nodeId: 't1', label: 'Timer', why: 'breakpoint', bp: 't1' }, queued: 2, next: 'Latch' },
			{ focus: { id: 't1', label: 'Timer' }, inputs: [{ label: 'Click', handle: 'start', kind: 'event', text: 'fired' }], outputs: [], watches: [{ key: 'var:score', label: 'score', text: '3', missing: false }] },
			['t1'],
			() => 'Timer'
		);
		expect(a.mode).toBe('paused');
		expect(a.pausedAt).toEqual({ node: 't1', label: 'Timer', why: 'breakpoint' });
		expect(a.breakpoints).toEqual([{ id: 't1', label: 'Timer' }]);
		expect(a.focus.inputs[0]).toEqual({ node: 'Click', handle: 'start', kind: 'event', value: 'fired' });
		expect(a.watches).toEqual([{ key: 'var:score', label: 'score', value: '3' }]);
		expect(debugAnswer({ mode: 'off' }, null, [], () => '').note).toMatch(/Play/);
	});
});

describe('a whole graph document (the shader editor)', () => {
	const doc = {
		domain: 'surface',
		nodes: [
			{ id: 'n', type: 'noise', position: { x: 0, y: 0 } },
			{ id: 'c', type: 'color', position: { x: 0, y: 0 } },
			{ id: 'out', type: 'surface', position: { x: 0, y: 0 } }
		],
		edges: [
			{ id: 'e-n-out.roughness', source: 'n', target: 'out', targetHandle: 'roughness' },
			{ id: 'e-c-out.albedo', source: 'c', target: 'out', targetHandle: 'albedo' }
		]
	};
	const size = () => ({ w: 160, h: 80 });
	it('disconnect drops just that wire and keeps the rest of the document', () => {
		const r = applyGraphEdits(doc, { disconnect: ['n -> out.roughness'] }, layeredLayout, size);
		expect(r.errors).toEqual([]);
		expect(r.disconnected).toEqual(['n -> out.roughness']);
		expect(r.graph.edges.map((e) => e.id)).toEqual(['e-c-out.albedo']);
		expect(r.graph.domain).toBe('surface');
		expect(r.moved).toEqual([]);
		expect(doc.edges).toHaveLength(2); // the input is never mutated
	});
	it('a wire that is not there is an error, never a guess', () => {
		const r = applyGraphEdits(doc, { disconnect: ['c -> out.roughness'] }, layeredLayout, size);
		expect(r.errors[0]).toMatch(/no wire/);
	});
	it('move and tidy say where the cards went', () => {
		const m = applyGraphEdits(doc, { move: [{ id: 'c', x: 40, y: 300 }] }, layeredLayout, size);
		expect(m.positions).toEqual({ c: [40, 300] });
		const t = applyGraphEdits(doc, { tidy: true }, layeredLayout, size);
		expect(t.tidy?.ok).toBe(true);
		const x = Object.fromEntries(t.graph.nodes.map((n) => [n.id, n.position.x]));
		expect(x.n).toBeLessThan(x.out);
		expect(x.c).toBeLessThan(x.out);
	});
});
