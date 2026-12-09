// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// edit-mesh-hints: edit_mesh's near-miss shapes. The tool-map sequences (7 Dec) refused it 64 times on three shapes:
// select as a word or a list of numbers, ops that are not a list of {op}, the object given by name. A shape with one
// reading is taken (the answer's `read` says how); the rest is refused with the caller's own input in the right
// shape. The handler runs on a real objectsGroup (meshWords110's harness); the undo-extrude recipe is replayed on it.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

vi.mock('$lib/objectActions', () => ({ moveObjectToGroup: () => {}, duplicateObject: () => null }));
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));

const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const { stampGeometryParams } = await import('../../src/lib/geometryEdit.js');
const { geometryTool, GEOMETRY_AI_TOOLS } = await import('../../src/lib/ai/geometryTools.js');
const words = await import('../../src/lib/ai/meshWordsCore.js');
const { readTriangles, facePartitionOf, loadKernelOps } = await import('../../src/lib/faceEdit.js');

let sent = [];
let group;

beforeEach(async () => {
	group = new THREE.Group();
	objectsGroup.set(group);
	sent = [];
	peers.set({ send: (m) => sent.push(m) });
	history.undoStack.set([]);
	await loadKernelOps();
});

function prim(geometry, name = 'Thing') {
	const m = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
	m.name = name;
	stampGeometryParams(m);
	group.add(m);
	return m;
}

/** run a tool inside one history batch, as agentCore does per call */
async function call(name, args) {
	history.beginHistoryBatch();
	try {
		return await geometryTool(name, args, () => null);
	} finally {
		history.endHistoryBatch();
	}
}
const edit = (object, args) => call('edit_mesh', { object: object.uuid, ...args });


const keyOf = (v) => `${Math.round(v.x * 1e4)},${Math.round(v.y * 1e4)},${Math.round(v.z * 1e4)}`;
const ek = (a, b) => (a < b ? a + '|' + b : b + '|' + a);
/** closed and wound one way: 0 welded edges used other than twice, 0 directed edges walked twice */
function gate(object) {
	const use = new Map();
	const dir = new Set();
	let sameWay = 0;
	let volume = 0;
	for (const t of readTriangles(object.geometry)) {
		volume += t[0].dot(new THREE.Vector3().crossVectors(t[1], t[2])) / 6;
		for (let e = 0; e < 3; e++) {
			const a = keyOf(t[e]);
			const b = keyOf(t[(e + 1) % 3]);
			use.set(ek(a, b), (use.get(ek(a, b)) || 0) + 1);
			if (dir.has(a + '>' + b)) sameWay++;
			dir.add(a + '>' + b);
		}
	}
	let odd = 0;
	for (const n of use.values()) if (n !== 2) odd++;
	return { odd, sameWay, volume };
}
const { validateArgs } = await import('../../src/lib/connector/argsSchema.js');
const { RECIPES, recipeAnswer } = await import('../../src/lib/ai/recipes.js');

const OPS = ['extrude', 'inset', 'move', 'bevel', 'delete', 'loop_cut', 'transform', 'repair', 'merge'];
const box = (o) => {
	o.geometry.computeBoundingBox();
	const b = o.geometry.boundingBox;
	return { lo: Math.round(b.min.y * 1000) / 1000, hi: Math.round(b.max.y * 1000) / 1000, wide: Math.round((b.max.x - b.min.x) * 1000) / 1000 };
};
const faceCount = (o) => facePartitionOf(o.geometry).partition.length;
const block = (name = 'block') => prim(new THREE.BoxGeometry(2, 2, 2), name);
const schema = GEOMETRY_AI_TOOLS.find((t) => t.function.name === 'edit_mesh').function.parameters;

describe('easeSelect: one reading is taken, the rest is refused with the right shape', () => {
	it('a direction word, "all", a list of numbers, a list of words', () => {
		expect(words.easeSelect('top', 'select')).toEqual({ select: { normal: 'top' }, read: 'select: "top" read as {"normal":"top"}' });
		expect(words.easeSelect('The Top Face', 'select').select).toEqual({ normal: 'top' });
		expect(words.easeSelect('all', 'select').select).toEqual({ all: true });
		expect(words.easeSelect([0, 3], 'ops[1].select')).toEqual({ select: { indices: [0, 3] }, read: 'ops[1].select: [0,3] read as {"indices":[0,3]}' });
		expect(words.easeSelect(['top', 'front'], 'select').select).toEqual([{ normal: 'top' }, { normal: 'front' }]);
		expect(words.easeSelect('{"normal": "up"}', 'select').select).toEqual({ normal: 'up' });
	});
	it('a real select passes untouched, with nothing read', () => {
		const sel = { normal: 'up', grow: 1 };
		expect(words.easeSelect(sel, 'select')).toEqual({ select: sel, read: null });
		const list = [{ normal: 'up' }, { indices: [2] }];
		expect(words.easeSelect(list, 'select').select).toBe(list);
	});
	it('other text: refused, with the shapes and the word as a part', () => {
		const e = words.easeSelect('lid', 'select').error;
		expect(e).toMatch(/^select: "lid" is text; a select is an object: \{"normal": "top"\}/);
		expect(e).toContain('{"part":"lid"}');
	});
	it('a key that is not a select field: the same select in its real shape', () => {
		expect(words.easeSelect({ faces: 'top' }, 'select').error).toMatch(/^select\.faces is not a select field: write select: \{"normal":"top"\}/);
		expect(words.easeSelect({ face: 2 }, 'ops[0].select').error).toContain('write ops[0].select: {"indices":[2]}');
		expect(words.easeSelect({ vertices: [1, 4] }, 'select').error).toContain('{"mode":"vertices","indices":[1,4]}');
		// a real field beside it: the parser's own business
		expect(words.easeSelect({ normal: 'up', side: 'top' }, 'select').read).toBeNull();
	});
	it('numbers mixed with selects: refused, not guessed', () => {
		expect(words.easeSelect([0, { normal: 'up' }], 'select').error).toMatch(/not a mix/);
	});
});

describe('easeOps', () => {
	it('one op object = a list of one; the name under type; an op keyed by its name; fields under params', () => {
		expect(words.easeOps({ op: 'extrude', distance: 1 }, OPS)).toEqual({ ops: [{ op: 'extrude', distance: 1 }], read: ['ops: one op read as a list of one (ops is a list: [{"op": …}])'] });
		const t = words.easeOps([{ type: 'extrude', distance: 1 }], OPS);
		expect(t.ops).toEqual([{ op: 'extrude', distance: 1 }]);
		expect(t.read[0]).toMatch(/^ops\[0\]\.type read as op/);
		expect(words.easeOps([{ extrude: { distance: 1 } }], OPS).ops).toEqual([{ op: 'extrude', distance: 1 }]);
		expect(words.easeOps([{ op: 'bevel', params: { width: 0.1 } }], OPS).ops).toEqual([{ width: 0.1, op: 'bevel' }]);
		expect(words.easeOps('[{"op": "delete"}]', OPS).ops).toEqual([{ op: 'delete' }]);
	});
	it('a real list passes as it is, nothing read', () => {
		const ops = [{ op: 'extrude', distance: 1 }, { op: 'inset', distance: 0.2 }];
		expect(words.easeOps(ops, OPS)).toEqual({ ops, read: [] });
		expect(words.easeOps(undefined, OPS)).toEqual({ ops: [], read: [] });
	});
	it('a bare word, a bare number, no op at all: refused with the op object', () => {
		expect(words.easeOps(['extrude'], OPS).error).toBe('ops[0]: "extrude" is text; an op is an object: {"op":"extrude","distance":0.5}');
		expect(words.easeOps('inset', OPS).error).toContain('write ops: [{"op":"inset","distance":0.1}]');
		expect(words.easeOps([{ extrude: 1 }], OPS).error).toContain('{"op":"extrude","distance":1}');
		expect(words.easeOps([{ name: 'Extrude Faces', distance: 2 }], OPS).error).toMatch(/no "op" in .*each op names itself: \{"op":"extrude","distance":0.5\}/);
		expect(words.easeOps(5, OPS).error).toMatch(/^ops: a list of op objects/);
	});
	it('a "select" op: the select goes on the caller\'s own next op', () => {
		const e = words.easeOps([{ op: 'select', faces: 'top' }, { op: 'extrude', distance: 2 }], OPS).error;
		expect(e).toMatch(/^ops\[0\]: "select" is not an op; a select goes ON the op it picks for/);
		expect(e).toContain('{"op":"extrude","distance":2,"select":{"normal":"top"}}');
		expect(words.easeOps([{ type: 'select', select: { indices: [4] } }], OPS).error).toContain('{"op":"extrude","distance":0.5,"select":{"indices":[4]}}');
	});
	it('an op name the tool does not have', () => {
		expect(words.opNameHint('Extrude Faces', OPS)).toBe('write {"op":"extrude","distance":0.5}');
		expect(words.opNameHint('scale', OPS)).toMatch(/"op": "transform", "scale"/);
		expect(words.opNameHint('undo', OPS)).toMatch(/undo_last.*recipe: "undo-extrude"/);
		expect(words.opNameHint('frobnicate', OPS)).toBe('');
	});
});

describe('edit_mesh: the near-miss shapes, on a real mesh', () => {
	it('select: "top" extrudes the top face, and the answer says how it was read', async () => {
		const b = block();
		const r = await edit(b, { select: 'top', ops: [{ op: 'extrude', distance: 1 }] });
		expect(r.error).toBeUndefined();
		expect(box(b)).toEqual({ lo: -1, hi: 2, wide: 2 });
		expect(r.read).toEqual(['select: "top" read as {"normal":"top"}']);
		// the same edit in its real shape: the same mesh, no `read`
		const c = block('twin');
		const real = await edit(c, { select: { normal: 'top' }, ops: [{ op: 'extrude', distance: 1 }] });
		expect(real.read).toBeUndefined();
		expect(faceCount(c)).toBe(faceCount(b));
	});
	it('select as a list of numbers = indices (top level and on an op)', async () => {
		const b = block();
		const top = Number(/"(?:index|i)":(\d+)/.exec(JSON.stringify((await edit(b, { select: { normal: 'top' } })).selected))[1]);
		const r = await edit(b, { ops: [{ op: 'extrude', select: [top], distance: 1 }] });
		expect(r.error).toBeUndefined();
		expect(box(b).hi).toBe(2);
		expect(r.read).toEqual(['ops[0].select: [' + top + '] read as {"indices":[' + top + ']}']);
	});
	it('ops as ONE object, and {type}: the edit runs; before, a lone object previewed "nothing changed"', async () => {
		const b = block();
		const r = await edit(b, { select: { normal: 'top' }, ops: { type: 'extrude', distance: 1 } });
		expect(r.error).toBeUndefined();
		expect(box(b).hi).toBe(2);
		expect(r.read).toHaveLength(2);
	});
	it('a refusal changes nothing: text select, a select op, an op at the top level', async () => {
		const b = block();
		const lid = await edit(b, { select: 'lid', ops: [{ op: 'extrude', distance: 1 }] });
		expect(lid.error).toMatch(/^select: "lid" is text/);
		const sel = await edit(b, { ops: [{ op: 'select', direction: 'up' }, { op: 'extrude', distance: 1 }] });
		expect(sel.error).toContain('{"op":"extrude","distance":1,"select":{"normal":"up"}}');
		const lone = await edit(b, { select: { normal: 'top' }, op: 'extrude', distance: 1 });
		expect(lone.error).toBe('ops: the edits go in a list named ops, write ops: [{"op":"extrude","distance":1}]');
		const named = await edit(b, { select: { normal: 'top' }, ops: [{ op: 'Extrude Faces', distance: 1 }] });
		expect(named.error).toMatch(/^ops\[0\]: "Extrude Faces" is not a faces op; write \{"op":"extrude","distance":0.5\}\. faces ops: extrude, /);
		expect(box(b)).toEqual({ lo: -1, hi: 1, wide: 2 });
		expect(faceCount(b)).toBe(6);
	});
	it('the object by NAME: the refusal names its uuid; two of that name: both; none: the plain refusal', async () => {
		const b = block('Block');
		const r = await call('edit_mesh', { object: 'block', select: 'top', ops: [{ op: 'extrude', distance: 1 }] });
		expect(r.error).toBe('object: "block" is the object\'s name; pass its uuid, object: "' + b.uuid + '"');
		expect(box(b).hi).toBe(1);
		const c = block('block');
		const two = (await call('edit_mesh', { object: 'block' })).error;
		expect(two).toMatch(/^object: 2 objects are named "block"/);
		expect(two).toContain(b.uuid);
		expect(two).toContain(c.uuid);
		expect((await call('edit_mesh', { object: 'nobody' })).error).toMatch(/^object: no object has that uuid or name \(list_scene lists them/);
	});
	it('a group: the refusal lists its child meshes', async () => {
		const g = new THREE.Group();
		g.name = 'table';
		group.add(g);
		const leg = block('leg');
		g.add(leg);
		expect((await call('edit_mesh', { object: g.uuid })).error).toContain('pick one of its child meshes: ' + leg.uuid + ' "leg"');
		expect((await call('edit_mesh', { object: 'table' })).error).toMatch(/is the name of .* which is not a mesh/);
	});
	it('the connector\'s schema check lets the read shapes reach the tool', () => {
		const ok = (args) => validateArgs(schema, args).ok;
		expect(ok({ object: 'u', select: 'top', ops: [{ op: 'extrude', distance: 1 }] })).toBe(true);
		expect(ok({ object: 'u', select: [0, 3], ops: { op: 'extrude', distance: 1 } })).toBe(true);
		expect(ok({ object: 'u', ops: ['extrude'] })).toBe(true);
		// what it always refused stays refused
		expect(ok({ object: 'u', select: 5 })).toBe(false);
		expect(ok({ object: 'u', ops: [{ op: 'extrude', distance: 'far' }] })).toBe(false);
	});
});

describe('recipe undo-extrude: replayed on a real mesh', () => {
	it('is handed out by describe_node_types {recipe}, without the behaviour / nodes rule', () => {
		expect(RECIPES.map((r) => r.name)).toContain('undo-extrude');
		const a = recipeAnswer('undo-extrude');
		expect(a.steps.join(' ')).toMatch(/\{op: "move", distance: -1\}, \{op: "repair"\}/);
		expect(a.rule).toBeUndefined();
		expect(recipeAnswer('pickup').rule).toBeTruthy();
	});
	it('a bottom pulled 1 m down is flat again (6 faces, closed), then the top goes up', async () => {
		const b = block();
		await edit(b, { select: { normal: 'bottom' }, ops: [{ op: 'extrude', distance: 1 }] });
		expect(box(b)).toEqual({ lo: -2, hi: 1, wide: 2 });
		expect(faceCount(b)).toBe(10);
		// step 2: the facts say which side stands out
		const facts = await edit(b, { summary: true });
		expect(JSON.stringify(facts)).toMatch(/3/);
		// step 3: the repair
		const fix = await edit(b, { select: { normal: 'bottom' }, ops: [{ op: 'move', distance: -1 }, { op: 'repair' }] });
		expect(fix.error).toBeUndefined();
		expect(fix.changed.say).toMatch(/shorter by 1 m/);
		expect(box(b)).toEqual({ lo: -1, hi: 1, wide: 2 });
		expect(faceCount(b)).toBe(6);
		expect(gate(b).odd).toBe(0);
		// step 4: the extrude that was meant
		await edit(b, { select: { normal: 'top' }, ops: [{ op: 'extrude', distance: 1 }] });
		expect(box(b)).toEqual({ lo: -1, hi: 2, wide: 2 });
		expect(gate(b)).toMatchObject({ odd: 0, sameWay: 0 });
	});
});
