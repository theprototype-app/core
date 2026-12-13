// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Roadmap 108 V1 (lane 108-uv): UV islands and overlap in counts and bounds, a move / rotate / scale / flip of faces or
// islands through the UV editor's own commit (one meshgeo message, one undo step), refused before anything changes on a
// mesh too large to sync; the pure core and the picture's drawing calls on a fake context.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

vi.mock('$lib/agent/agentMode.js', () => ({ agentRequested: () => false }));
vi.mock('../../src/lib/agent/agentMode.js', () => ({ agentRequested: () => false }));
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/objectActions', () => ({ moveObjectToGroup: () => {}, selectionTintOriginals: () => null }));

const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers, toastStore } = await import('../../src/stores/appStore');
const { sessionHost } = await import('../../src/lib/connectionState');
const history = await import('../../src/lib/history.js');
const core = await import('../../src/lib/ai/uvToolsCore.js');
const { lookTool, LOOK_AI_TOOLS, LOOK_READ_TOOLS } = await import('../../src/lib/ai/lookTools.js');
const { summarizeToolCall } = await import('../../src/lib/agentLogSummary.js');
const { viewerToolRefusal } = await import('../../src/lib/ai/viewerGate.js');
const { READ_ONLY_TOOLS } = await import('../../src/lib/agent/agentCore.js');
const { FAMILY_ACTIONS } = await import('../../src/lib/agent/toolFamilies.js');

let sent = [];
let group;

beforeEach(() => {
	group = new THREE.Group();
	objectsGroup.set(group);
	sent = [];
	peers.set({ send: (m) => sent.push(m), connections: {}, peer: { id: 'me' } });
	history.undoStack.set([]);
	sessionHost.set(null);
	toastStore.set([]);
});

function add(geometry, name = 'Thing') {
	const m = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
	m.name = name;
	group.add(m);
	return m;
}
const box = () => add(new THREE.BoxGeometry(2, 2, 2), 'Box');

async function call(name, args) {
	history.beginHistoryBatch();
	try {
		return await lookTool(name, args);
	} finally {
		history.endHistoryBatch('tool');
	}
}
const stack = () => get(history.undoStack);
/** each triangle's three uv corners, in readTriangles order */
function uvsOf(o) {
	const g = o.geometry;
	const uv = g.attributes.uv;
	const idx = g.index;
	const n = idx ? idx.count : uv.count;
	const out = [];
	for (let i = 0; i < n; i += 3) out.push([0, 1, 2].map((k) => { const j = idx ? idx.getX(i + k) : i + k; return [uv.getX(j), uv.getY(j)]; }));
	return out;
}
/** a strip of separate unit squares in UV space (two triangles each), one per island */
const squares = (n, at = (i) => [i * 2, 0]) =>
	Array.from({ length: n }).flatMap((_, i) => {
		const [u, v] = at(i);
		return [{ uv: [[u, v], [u + 1, v], [u + 1, v + 1]] }, { uv: [[u, v], [u + 1, v + 1], [u, v + 1]] }];
	});

describe('the core', () => {
	it('islands are welded UV corners, numbered by their first triangle', () => {
		expect(core.islandsOf(squares(3))).toEqual([[0, 1], [2, 3], [4, 5]]);
		expect(core.islandsOf(squares(2, () => [0, 0]))).toHaveLength(1); // the same corners = one island
	});
	it('overlap: two islands on one square overlap fully; a box folds over itself', () => {
		const rows = [...squares(1), ...squares(1, () => [0.5, 0]).map((r) => ({ uv: r.uv.map(([u, v]) => [u + 1e-3, v + 1e-3]) }))];
		const s = core.islandSummary(rows);
		expect(s.islands).toBe(2);
		expect(s.overlap.pairs[0].islands).toEqual([0, 1]);
		expect(s.overlap.pairs[0].share).toBeGreaterThan(0.45);
		expect(s.overlap.pairs[0].share).toBeLessThan(0.55);
		const apart = core.islandSummary(squares(2));
		expect(apart.overlap.share).toBe(0);
		expect(apart.overlap.pairs).toEqual([]);
	});
	it('lists at most 20 islands, with more and nextFrom', () => {
		const s = core.islandSummary(squares(25, (i) => [(i % 5) * 0.2, Math.floor(i / 5) * 0.2]).map((r) => ({ uv: r.uv.map(([u, v]) => [u * 0.15 + 0, v * 0.15]) })));
		expect(s.islands).toBeGreaterThan(20);
		expect(s.list).toHaveLength(20);
		expect(s.more).toBe(s.islands - 20);
		expect(s.nextFrom).toBe(20);
		const rest = core.islandSummary(squares(25), { from: 20 });
		expect(rest.list.map((x) => x.island)).toEqual([20, 21, 22, 23, 24]);
		expect(rest.more).toBeUndefined();
		expect(JSON.stringify(rest)).not.toMatch(/\[\[/); // counts and bounds, never the coordinates
	});
	it('an island says when it leaves 0..1 and how many triangles are mirrored', () => {
		const s = core.islandSummary([{ uv: [[0, 0], [0, 1], [1.5, 0]] }]);
		expect(s.list[0]).toMatchObject({ island: 0, triangles: 1, bounds: [0, 0, 1.5, 1], outside0to1: true, mirrored: 1 });
	});
	it('the plan: numbers, flips, and nothing to do', () => {
		expect(core.planUvTransform({}).errors[0]).toMatch(/nothing to do/);
		expect(core.planUvTransform({ move: [1] }).errors[0]).toMatch(/move/);
		expect(core.planUvTransform({ scale: 0 }).errors[0]).toMatch(/scale/);
		expect(core.planUvTransform({ flip: 'x' }).errors[0]).toMatch(/flip/);
		expect(core.planUvTransform({ pivot: 'corner', degrees: 5 }).errors[0]).toMatch(/pivot/);
		const p = core.planUvTransform({ flip: 'both', scale: [2, 3] });
		expect([p.su, p.sv]).toEqual([-2, -3]);
		expect(core.planUvTransform({ degrees: 180 }).rad).toBeCloseTo(Math.PI);
	});
	it('transformCorners: scale, then rotate, then move, about the pivot', () => {
		const out = core.transformCorners([[1, 0.5]], core.planUvTransform({ degrees: 90, move: [0.1, 0] }), [0.5, 0.5]);
		expect(out[0][0]).toBeCloseTo(0.6);
		expect(out[0][1]).toBeCloseTo(1);
		const flipped = core.transformCorners([[0, 0], [1, 0]], core.planUvTransform({ flip: 'u' }), [0.5, 0.5]);
		expect(flipped.map((c) => c[0])).toEqual([1, 0]);
	});
	it('the picture: a test grid with cell labels and island numbers, or the image; v up', () => {
		const calls = [];
		const ctx = new Proxy({}, { get: (_, k) => (typeof k === 'string' && !['fillStyle', 'strokeStyle', 'lineWidth', 'font', 'textAlign', 'textBaseline'].includes(k) ? (...a) => calls.push([k, ...a]) : undefined), set: () => true });
		const rows = squares(2, (i) => [i * 0.5, 0]).map((r) => ({ uv: r.uv.map(([u, v]) => [u * 0.4, v * 0.4]) }));
		const s = core.islandSummary(rows);
		core.drawUvPicture(ctx, 512, { rows, islandOfRow: s.islandOfRow, view: core.viewOf({ uMin: 0, vMin: 0, uMax: 1, vMax: 1 }), grid: true });
		const texts = calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);
		expect(texts).toContain('A1');
		expect(texts).toContain('H8');
		expect(texts).toContain('0');
		expect(texts).toContain('1');
		expect(calls.some((c) => c[0] === 'drawImage')).toBe(false);
		// A1 is the bottom-left cell: its label sits low on the canvas (v up)
		const a1 = calls.find((c) => c[0] === 'fillText' && c[1] === 'A1');
		expect(a1[3]).toBeGreaterThan(256);
		calls.length = 0;
		core.drawUvPicture(ctx, 512, { rows, islandOfRow: s.islandOfRow, view: core.viewOf(null), grid: false, image: { width: 4 } });
		expect(calls.filter((c) => c[0] === 'drawImage')).toHaveLength(1);
	});
	it('the view reaches outside 0..1 with the UVs, at most 3 units, square', () => {
		expect(core.viewOf({ uMin: -0.5, vMin: 0.2, uMax: 2, vMax: 0.8 })).toEqual({ uMin: -0.5, vMin: 0, uMax: 2, vMax: 2.5 });
		expect(core.viewOf({ uMin: -40, vMin: 0, uMax: 1, vMax: 1 }).uMin).toBe(-3);
	});
});

describe('uv_islands', () => {
	it('a plain box: every side on one square, one island folded over itself', async () => {
		const o = box();
		const r = await call('uv_islands', { object: o.uuid });
		expect(r).toMatchObject({ uuid: o.uuid, slot: 0, islands: 1, triangles: 12, bounds: [0, 0, 1, 1] });
		expect(r.list[0].overlapsItself).toBeGreaterThan(0.9);
		expect(r.overlap.share).toBeGreaterThan(0.9);
		expect(r.islandOfRow).toBeUndefined();
		expect(stack().length).toBe(0);
		expect(sent.length).toBe(0);
	});
	it('after a box unwrap: six islands apart; slot and object errors', async () => {
		const o = box();
		await call('uv_unwrap', { objects: [o.uuid], method: 'box' });
		const r = await call('uv_islands', { object: o.uuid });
		expect(r.islands).toBe(6);
		expect(r.overlap.share).toBe(0);
		expect((await call('uv_islands', { object: 'nope' })).error).toMatch(/no object/);
		expect((await call('uv_islands', { object: o.uuid, slot: 3 })).error).toMatch(/no material slot/);
		expect((await call('uv_islands', {})).error).toMatch(/object/);
	});
});

describe('transform_uv', () => {
	it('turns the front faces only, one meshgeo message, one undo step', async () => {
		const o = box();
		const before = uvsOf(o);
		const r = await call('transform_uv', { object: o.uuid, faces: { normal: 'front' }, degrees: 90 });
		expect(r).toMatchObject({ ok: true, slot: 0, triangles: 2, pivot: [0.5, 0.5], before: [0, 0, 1, 1], after: [0, 0, 1, 1] });
		expect(sent.filter((m) => m.type === 'meshgeo')).toHaveLength(1);
		expect(stack().length).toBe(1);
		const after = uvsOf(o);
		const changed = after.map((t, i) => JSON.stringify(t.map((c) => c.map((n) => Math.round(n * 1e4)))) !== JSON.stringify(before[i].map((c) => c.map((n) => Math.round(n * 1e4)))));
		expect(changed.filter(Boolean)).toHaveLength(2);
		// a quarter turn counter-clockwise about the middle: (0, 0) -> (1, 0)
		const front = after.filter((_, i) => changed[i]).flat();
		expect(front.some(([u, v]) => Math.abs(u - 1) < 1e-6 && Math.abs(v) < 1e-6)).toBe(true);
		history.undo();
		expect(uvsOf(o).map((t) => t.map((c) => c.map((n) => Math.round(n * 1e4))))).toEqual(before.map((t) => t.map((c) => c.map((n) => Math.round(n * 1e4)))));
	});
	it('islands by number: a flip mirrors that island only; a bad number lists the range', async () => {
		const o = box();
		await call('uv_unwrap', { objects: [o.uuid], method: 'box' });
		const read = await call('uv_islands', { object: o.uuid });
		const r = await call('transform_uv', { object: o.uuid, islands: [2], flip: 'u' });
		expect(r).toMatchObject({ ok: true, islands: [2], triangles: read.list[2].triangles, before: read.list[2].bounds, after: read.list[2].bounds });
		const again = await call('uv_islands', { object: o.uuid });
		expect(again.list[2].mirrored ?? 0).toBe(read.list[2].triangles - (read.list[2].mirrored ?? 0));
		expect(again.list[1].mirrored ?? 0).toBe(read.list[1].mirrored ?? 0);
		const bad = await call('transform_uv', { object: o.uuid, islands: [9], move: [1, 0] });
		expect(bad.error).toMatch(/9 out of range.*0 to 5/);
		expect((await call('transform_uv', { object: o.uuid, islands: [0], faces: { all: true }, move: [1, 0] })).error).toMatch(/give one/);
	});
	it('move and scale the whole slot; the bounds before and after', async () => {
		const o = box();
		const r = await call('transform_uv', { object: o.uuid, move: [0.25, 0], scale: 0.5 });
		expect(r.after).toEqual([0.5, 0.25, 1, 0.75]);
		expect(r.triangles).toBe(12);
	});
	it('a mesh too large to sync is refused with the reason before anything changes', async () => {
		const o = add(new THREE.PlaneGeometry(1, 1, 300, 300), 'Big');
		const was = o.geometry.attributes.uv.array.slice(0, 64);
		const geometry = o.geometry;
		const r = await call('transform_uv', { object: o.uuid, degrees: 90 });
		expect(r.error).toMatch(/too large to move UVs on/);
		expect(o.geometry).toBe(geometry);
		expect(Array.from(o.geometry.attributes.uv.array.slice(0, 64))).toEqual(Array.from(was));
		expect(sent.length).toBe(0);
		expect(stack().length).toBe(0);
		const read = await call('uv_islands', { object: o.uuid });
		expect(read.cannotEdit).toMatch(/too large/);
	});
	it('refuses a call with nothing to do, before reading the object', async () => {
		expect((await call('transform_uv', { object: 'x' })).error).toMatch(/nothing to do/);
	});
});

describe('the registry', () => {
	it('uv_islands only reads (a viewer may), transform_uv edits; both are edit_shape actions with an A8 line', () => {
		const names = LOOK_AI_TOOLS.map((t) => t.function.name);
		expect(names).toContain('uv_islands');
		expect(names).toContain('transform_uv');
		expect(LOOK_READ_TOOLS).toContain('uv_islands');
		expect(READ_ONLY_TOOLS.has('uv_islands')).toBe(true);
		expect(READ_ONLY_TOOLS.has('transform_uv')).toBe(false);
		expect(viewerToolRefusal('uv_islands', true)).toBe(null);
		expect(viewerToolRefusal('transform_uv', true)?.viewOnly).toBe(true);
		expect(FAMILY_ACTIONS.edit_shape.uv_islands).toBe('uv_islands');
		expect(FAMILY_ACTIONS.edit_shape.uv_transform).toBe('transform_uv');
		expect(summarizeToolCall('uv_islands', {}, { islands: 2 })).toBe(null);
		expect(summarizeToolCall('transform_uv', {}, { ok: true, triangles: 2 })).toMatch(/texture mapping of 2 triangles/);
	});
});
