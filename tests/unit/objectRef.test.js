import { describe, it, expect } from 'vitest';
import { findRef, noObject, nearNames, nodeOfRef, resolveArgRefs } from '../../src/lib/ai/objectRef.js';

/** a scene group of plain nodes: [uuid, name, children?] */
function scene(/** @type {any[]} */ rows) {
	/** @type {any} */
	const group = { uuid: 'group', name: '', children: [], parent: null };
	const add = (/** @type {any} */ parent, /** @type {any[]} */ list) => {
		for (const [uuid, name, kids, userData] of list) {
			const n = { uuid, name, children: [], parent, userData: userData ?? {} };
			parent.children.push(n);
			if (kids) add(n, kids);
		}
	};
	add(group, rows);
	group.traverse = (/** @type {(n: any) => void} */ fn) => {
		const go = (/** @type {any} */ n) => {
			fn(n);
			n.children.forEach(go);
		};
		go(group);
	};
	return group;
}

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const U3 = '33333333-3333-4333-8333-333333333333';
const U4 = '44444444-4444-4444-8444-444444444444';
const g = scene([
	[U1, 'Table', [[U3, 'Leg']]],
	[U2, 'Chair', [[U4, 'Leg']]],
	['custom-id', 'Lamp'],
	['h', 'Gizmo', null, { isHelper: true }]
]);

describe('objectRef: one reading of an object field (AGEN-05)', () => {
	it('a uuid anywhere in the tree, or the exact name one object has', () => {
		expect(nodeOfRef(g, U3).name).toBe('Leg');
		expect(nodeOfRef(g, 'Table').uuid).toBe(U1);
		expect(nodeOfRef(g, ' Table ').uuid).toBe(U1);
		expect(nodeOfRef(g, 'custom-id').name).toBe('Lamp');
	});
	it('a helper and the group itself are never the answer', () => {
		expect(nodeOfRef(g, 'Gizmo')).toBe(null);
		expect(nodeOfRef(g, 'group')).toBe(null);
	});
	it('two with the name: the sentence asks for the uuid and gives them', () => {
		const r = /** @type {any} */ (findRef(g, 'Leg'));
		expect(r.ambiguous).toBe(2);
		expect(r.error).toBe('2 objects are named "Leg": pass the uuid of the one you mean (' + U3 + ', ' + U4 + ')');
	});
	it('a top-level object wins over a part with its name', () => {
		const s = scene([[U1, 'Arm', [[U3, 'Hand']]], [U2, 'Hand']]);
		expect(nodeOfRef(s, 'Hand').uuid).toBe(U2);
	});
	it('nothing answers: the one sentence, with the near names', () => {
		expect(/** @type {any} */ (findRef(g, 'table')).error).toBe('no object "table" has that uuid or name (list_scene lists them; near names: "Table")');
		expect(noObject(g, 'Chiar')).toBe('no object "Chiar" has that uuid or name (list_scene lists them; near names: "Chair")');
		expect(noObject(g, 'zzzzzz')).toBe('no object "zzzzzz" has that uuid or name (list_scene lists them)');
		expect(noObject(g, 'zzzzzz', { bare: true })).toBe('no object has that uuid or name (list_scene lists them)');
		expect(noObject(null, '')).toBe('no object has that uuid or name (list_scene lists them)');
		expect(noObject(g, U1.replace(/1/g, '9'))).toMatch(/^no object "9{8}-[0-9-]+" has that uuid or name \(list_scene lists them\)$/);
		expect(noObject(g, 'x', { list: 'scene {list}' })).toBe('no object "x" has that uuid or name (scene {list} lists them)');
		expect(/** @type {any} */ (findRef(g, '')).error).toBe('name the object: its uuid (list_scene) or exact name');
	});
	it('near names: another case, one holding the other, a near spelling; at most three', () => {
		expect(nearNames(g, 'lamp')).toEqual(['Lamp']);
		expect(nearNames(g, 'Table top')).toEqual(['Table']);
		expect(nearNames(g, 'Gizmo')).toEqual([]);
		const many = scene(['a', 'b', 'c', 'd', 'e'].map((x) => [x, 'Box ' + x]));
		expect(nearNames(many, 'Box')).toHaveLength(3);
	});
});

describe('resolveArgRefs: a name in an object field becomes its uuid', () => {
	it('uuid, uuids, object, objects, parentUuid and nested rows', () => {
		const args = { uuids: ['Table', U2, 'Lamp'], updates: [{ uuid: 'Chair', name: 'Table' }], object: 'Table', parentUuid: 'Chair', objects: ['Lamp'], face: { object: 'Lamp' } };
		const r = resolveArgRefs('update_objects', args, g);
		expect(r.args).toEqual({ uuids: [U1, U2, 'custom-id'], updates: [{ uuid: U2, name: 'Table' }], object: U1, parentUuid: U2, objects: ['custom-id'], face: { object: 'custom-id' } });
		expect(r.resolved.map((x) => x.field)).toEqual(['uuids[0]', 'uuids[2]', 'updates[0].uuid', 'object', 'parentUuid', 'objects[0]', 'face.object']);
		expect(args.uuids[0]).toBe('Table'); // the call as sent is not written
	});
	it('nothing to rewrite: the same object back, and a well-formed call never reads the scene', () => {
		const args = { uuids: [U1, U2], object: U3 };
		let read = 0;
		const spy = { traverse: () => read++ };
		expect(resolveArgRefs('delete_objects', args, spy).args).toBe(args);
		expect(read).toBe(0);
		const same = { uuid: 'custom-id', name: 'Chair', text: 'Table' };
		expect(resolveArgRefs('update_objects', same, g).args).toBe(same);
	});
	it('left as sent: a name two objects have, a name nothing has, the words, other fields', () => {
		const args = { uuid: 'Leg', object: 'scene', uuids: ['nobody'], name: 'Table', from: 'Table', target: 'Chair' };
		expect(resolveArgRefs('update_objects', args, g).args).toBe(args);
	});
	it('a tool reads its own object fields too; create_objects maps its names itself', () => {
		expect(resolveArgRefs('boolean_objects', { object: 'Table', cutter: 'Chair' }, g).args).toEqual({ object: U1, cutter: U2 });
		expect(resolveArgRefs('create_joints', { joints: [{ a: 'Table', b: 'Chair' }] }, g).args).toEqual({ joints: [{ a: U1, b: U2 }] });
		expect(resolveArgRefs('update_objects', { cutter: 'Chair' }, g).args).toEqual({ cutter: 'Chair' });
		const build = { objects: [{ name: 'Table' }], rig: [{ object: 'Table' }], parentUuid: 'Chair' };
		expect(resolveArgRefs('create_objects', build, g).args).toBe(build);
		expect(resolveArgRefs('set_npc', { path: 'none' }, scene([[U1, 'none']])).args).toEqual({ path: 'none' });
	});
	it('no scene, no arguments: as sent', () => {
		expect(resolveArgRefs('x', null, g).args).toBe(null);
		expect(resolveArgRefs('x', { uuid: 'Table' }, null).args).toEqual({ uuid: 'Table' });
	});
});
