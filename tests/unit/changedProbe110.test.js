// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Roadmap 110 (110-data-eyes): the dispatcher's `changed` block. A real THREE scene in the scene store; each test is
// one tool call as the dispatcher sees it: beginChanged, the edit (done by hand here), endChanged.
import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { objectsGroup } from '../../src/stores/sceneStore';
import { beginChanged, endChanged, snapObject, resetChangedProbe, NO_CHANGED } from '../../src/lib/ai/changedProbe.js';
import { READ_ONLY_TOOLS } from '../../src/lib/agent/agentCore.js';

let group;
const noBase = () => null;

/** a box of the given size standing on the ground at x */
function box(name, x = 0, size = [1, 1, 1], color = 0xffffff) {
	const mesh = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), new THREE.MeshStandardMaterial({ color }));
	mesh.name = name;
	mesh.position.set(x, size[1] / 2, 0);
	group.add(mesh);
	return mesh;
}

/** one call: `edit` is what the tool does, `result` its answer (or a function of what the edit returned) */
function call(name, args, edit, result, opts) {
	const probe = beginChanged(name, args, opts, noBase);
	const made = edit?.();
	const answer = typeof result === 'function' ? result(made) : result;
	// these rows pin the FULL block: `verbose: true` asks for it (the short default has its own rows at the end)
	const full = short ? args : { ...args, verbose: true };
	return probe ? endChanged(probe, full, answer, noBase) : answer;
}
/** set by the short-default rows only */
let short = false;

beforeEach(() => {
	group = new THREE.Group();
	objectsGroup.set(group);
	resetChangedProbe();
});

describe("Edit Mesh's helper wireframe", () => {
	it('is not reported as an object the call added or removed', () => {
		const a = box('Vase');
		const overlay = () => {
			const o = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial());
			o.name = 'edit-overlay';
			return o;
		};
		const first = overlay();
		a.add(first);
		const r = call('edit_mesh', { uuid: a.uuid }, () => {
			a.remove(first);
			a.add(overlay());
			a.scale.y = 2;
		}, { updated: [{ uuid: a.uuid, ok: true }] });
		expect(JSON.stringify(r.changed)).not.toContain('edit-overlay');
		expect(JSON.stringify(r.changed)).toContain('Vase');
	});
});

describe('which tools get a changed block', () => {
	it('a read tool gets none, and every tool a viewer may run is one of them', () => {
		box('Box');
		expect(call('list_scene', {}, null, { objects: [] })).toEqual({ objects: [] });
		for (const name of READ_ONLY_TOOLS) expect(NO_CHANGED.has(name), name).toBe(true);
	});

	it('a failed call that changed nothing keeps its plain error; a question is not an edit', () => {
		const a = box('Box');
		expect(call('update_objects', { updates: [{ uuid: a.uuid }] }, null, { error: 'no such field' })).toEqual({ error: 'no such field' });
		expect('changed' in call('delete_objects', { uuids: [a.uuid] }, null, { needsConfirm: true, confirmId: 'q1' })).toBe(false);
	});

	it('a failed call that DID change something says so', () => {
		const a = box('Box');
		const r = call('edit_mesh', { object: a.uuid }, () => a.position.setX(1), { error: 'op 2 failed' });
		expect(r.changed.objects[0].what).toEqual(['moved']);
	});
});

describe('update_objects: what moved, from where, to where', () => {
	it('a move answers position and bounds before and after', () => {
		const a = box('Box');
		const r = call('update_objects', { updates: [{ uuid: a.uuid, position: [2, 0.5, 0] }] }, () => a.position.set(2, 0.5, 0), { updated: [{ uuid: a.uuid, ok: true }] });
		expect(r.updated).toEqual([{ uuid: a.uuid, ok: true }]);
		expect(r.changed.say).toBe('Box: moved by [2, 0, 0] m');
		expect(r.changed.objects).toEqual([
			{
				uuid: a.uuid,
				name: 'Box',
				what: ['moved'],
				position: { before: [0, 0.5, 0], after: [2, 0.5, 0] },
				bounds: { before: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] }, after: { min: [1.5, 0, -0.5], max: [2.5, 1, 0.5] } }
			}
		]);
		expect(r.changed.bounds).toEqual(r.changed.objects[0].bounds);
		expect([r.changed.added, r.changed.removed, r.changed.more]).toEqual([0, 0, 0]);
	});

	it('scout request 3: a shape tilted 117 degrees is said in the answer, with the box it now fills', () => {
		const a = box('Outline', 0, [2, 0.02, 1]);
		const r = call('update_objects', { updates: [{ uuid: a.uuid }] }, () => a.rotateX((117 * Math.PI) / 180), { updated: [{ uuid: a.uuid, ok: true }] });
		expect(r.changed.objects[0].what).toEqual(['turned']);
		expect(r.changed.objects[0].turnedDeg).toBe(117);
		// flat it was 2 cm high; tilted it stands most of a metre: the numbers say what the shot from above did not
		expect(r.changed.objects[0].size.before[1]).toBe(0.02);
		expect(r.changed.objects[0].size.after[1]).toBeGreaterThan(0.85);
	});

	it('scale is resized, colour recoloured, a rename renamed; an object named by NAME is found', () => {
		const a = box('Crate');
		const r = call(
			'update_objects',
			{ updates: [{ name: 'Crate', scale: [2, 2, 2], color: '#ff0000' }] },
			() => {
				a.scale.set(2, 2, 2);
				a.material.color.set('#ff0000');
				a.name = 'Big crate';
			},
			{ updated: [{ uuid: a.uuid, ok: true }] }
		);
		expect(r.changed.objects[0].what).toEqual(['resized', 'recoloured', 'renamed']);
		expect(r.changed.objects[0].size).toEqual({ before: [1, 1, 1], after: [2, 2, 2] });
		expect(r.changed.objects[0].color).toEqual({ before: '#ffffff', after: '#ff0000' });
		expect(r.changed.say).toContain('larger x2');
	});

	it('an update a snapshot cannot see (a material value) is still "edited", with the box it has', () => {
		const a = box('Box');
		const r = call('set_material', { uuid: a.uuid, roughness: 0.2 }, () => (a.material.roughness = 0.2), { updated: [{ uuid: a.uuid, ok: true }] });
		expect(r.changed.objects[0].what).toEqual(['edited']);
		expect(r.changed.objects[0].bounds.after).toEqual({ min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] });
	});

	it('an object the call named but did not change is left out', () => {
		const a = box('A');
		const b = box('B', 3);
		const r = call('align_objects', { uuids: [a.uuid, b.uuid] }, () => b.position.setX(5), { moved: 1 });
		expect(r.changed.objects.map((o) => o.name)).toEqual(['B']);
	});
});

describe('created and deleted', () => {
	it('create_objects answers the new object size and place', () => {
		const r = call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Lamp' }] }, () => box('Lamp', 4, [0.2, 2, 0.2]), (m) => ({ created: [{ uuid: m.uuid, name: 'Lamp' }] }));
		expect(r.changed.added).toBe(1);
		expect(r.changed.objects[0]).toMatchObject({ name: 'Lamp', what: ['added'], bounds: { after: { min: [3.9, 0, -0.1], max: [4.1, 2, 0.1] } } });
		expect(r.changed.say).toBe('Lamp: added, 0.2 x 2 x 0.2 m');
	});

	it('a new group is ONE row with its parts inside its box', () => {
		const r = call(
			'import_asset',
			{},
			() => {
				const g = new THREE.Group();
				g.name = 'Chair';
				group.add(g);
				for (const x of [0, 1]) {
					const part = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
					part.position.set(x, 0.5, 0);
					g.add(part);
				}
				return g;
			},
			(g) => ({ created: [{ uuid: g.uuid }] })
		);
		expect(r.changed.objects).toHaveLength(1);
		expect(r.changed.objects[0].bounds.after).toEqual({ min: [-0.5, 0, -0.5], max: [1.5, 1, 0.5] });
		expect(r.changed.counts.after).toEqual({ triangles: 24, vertices: 48 });
	});

	it('delete_objects answers what went, with where it was; an unnamed removal is seen too', () => {
		const a = box('A');
		const b = box('B', 3);
		const r = call('delete_objects', { uuids: [a.uuid] }, () => group.remove(a, b), { deleted: 2 });
		expect(r.changed.removed).toBe(2);
		expect(r.changed.objects.map((o) => [o.name, o.what[0]])).toEqual([['A', 'removed'], ['B', 'removed']]);
		expect(r.changed.objects[1].bounds).toEqual({ before: { min: [2.5, 0, -0.5], max: [3.5, 1, 0.5] } });
	});

	it('scout request 3: a boolean that lost its fill shows it in the counts and the box, not only openEdges', () => {
		const a = box('Slab', 0, [2, 0.2, 2]);
		const cutter = box('Cutter', 0, [1, 1, 1]);
		const r = call(
			'boolean_objects',
			{ target: a.uuid, cutters: [cutter.uuid], op: 'subtract' },
			() => {
				group.remove(cutter);
				// the broken result: only a thin rim of the slab is left
				a.geometry = new THREE.BoxGeometry(2, 0.2, 0.1);
			},
			{ updated: [{ uuid: a.uuid, ok: true, op: 'subtract', triangles: 12, openEdges: 369 }], deleted: 1 }
		);
		const slab = r.changed.objects.find((o) => o.name === 'Slab');
		expect(slab.what).toEqual(['reshaped']);
		expect(slab.size).toEqual({ before: [2, 0.2, 2], after: [2, 0.2, 0.1] });
		expect(r.changed.say).toContain('Slab: shallower by 1.9 m');
		expect(r.changed.removed).toBe(1);
	});

	it('a cleared scene answers a count, ten rows and more', () => {
		for (let i = 0; i < 30; i++) box('B' + i, i * 2);
		const r = call('clear_scene', {}, () => group.clear(), { cleared: 30 });
		expect([r.changed.removed, r.changed.objects.length, r.changed.more]).toEqual([30, 10, 20]);
		expect(r.changed.say).toBe('30 objects removed');
	});
});

describe('mesh edits', () => {
	it('scout request 1: a face bevel that made the box 10 cm taller is said, though the tool only counted', () => {
		const a = box('Box');
		const r = call(
			'edit_mesh',
			{ object: a.uuid, ops: [{ op: 'bevel' }] },
			() => {
				a.geometry = new THREE.BoxGeometry(1, 1.1, 1, 1, 2, 1);
				a.geometry.translate(0, 0.05, 0);
			},
			{ updated: [{ uuid: a.uuid, ok: true, triangles: 20, trianglesBefore: 12, faces: 10 }] }
		);
		expect(r.changed.say).toBe('Box: taller by 0.1 m, 8 triangles added');
		expect(r.changed.objects[0].size).toEqual({ before: [1, 1, 1], after: [1, 1.1, 1] });
		expect(r.changed.counts).toEqual({ before: { triangles: 12, vertices: 24 }, after: { triangles: 20, vertices: 32 } });
	});

	it('a vertex moved inside the box (same counts, same bounds) is still reshaped', () => {
		const a = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1, 2, 2, 2));
		a.name = 'Dense';
		group.add(a);
		const position = a.geometry.attributes.position;
		// a vertex in the middle of a side, pushed along the side: the box stays the same
		let inner = -1;
		for (let i = 0; i < position.count; i++) if (position.getX(i) === 0.5 && position.getY(i) === 0 && position.getZ(i) === 0) inner = i;
		const r = call('update_mesh', { object: a.uuid }, () => position.setY(inner, 0.2), { updated: [{ uuid: a.uuid, ok: true }] });
		expect(r.changed.objects[0].what).toEqual(['reshaped']);
		expect(r.changed.bounds.before).toEqual(r.changed.bounds.after);
		expect(r.changed.say).toBe('Dense: reshaped, same size');
	});

	it("the tool's own block (faces) wins over the measured counts, and its words join", () => {
		const a = box('Box');
		const own = { say: 'x', objects: [{ uuid: a.uuid, name: 'Box', what: ['reshaped'] }], counts: { before: { faces: 6, vertices: 8, triangles: 12 }, after: { faces: 14, vertices: 16, triangles: 28 } }, bounds: { before: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] }, after: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] } }, added: 0, removed: 0, more: 0 };
		const r = call('edit_mesh', { object: a.uuid }, () => (a.geometry = new THREE.BoxGeometry(1, 1, 1, 2, 2, 1)), { updated: [{ uuid: a.uuid, ok: true }], changed: own });
		expect(r.changed.counts).toEqual(own.counts);
		expect(r.changed.objects).toHaveLength(1);
		expect(r.changed.objects[0].what).toEqual(['reshaped']);
	});
});

describe('words a snapshot cannot show', () => {
	it('key_object is keyed, create_flow_nodes wired (on the graph owner)', () => {
		const a = box('Lid');
		expect(call('key_object', { object: a.uuid, at: 1 }, null, { object: a.uuid, keyed: ['rot'] }).changed.objects[0].what).toEqual(['keyed']);
		const r = call('create_flow_nodes', { graph: a.uuid, text: '' }, null, { graph: a.uuid, created: [] });
		expect(r.changed.say).toBe('Lid: wired');
		// a scene-graph edit names no object: the block is there and says so
		expect(call('create_flow_nodes', { nodes: [] }, null, { graph: 'scene', created: [] }).changed).toEqual({ say: "no object's pose, shape, colour or name changed", objects: [], added: 0, removed: 0, more: 0 });
	});
});

describe('an animated object is read at its authored pose', () => {
	it('a frame of the animation is not a move', () => {
		const a = box('Spinner');
		const base = { pos: [0, 0.5, 0], rot: [0, 0, 0], scale: [1, 1, 1] };
		const probe = beginChanged('update_objects', { updates: [{ uuid: a.uuid, color: '#00ff00' }] }, undefined, () => base);
		a.position.set(0.7, 0.5, 0); // the flow moved it on between the two reads
		a.rotation.y = 1;
		a.material.color.set('#00ff00');
		const r = endChanged(probe, { verbose: true }, { updated: [{ uuid: a.uuid, ok: true }] }, () => base);
		expect(r.changed.objects[0].what).toEqual(['recoloured']);
		expect(r.changed.bounds.after).toEqual({ min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] });
	});
});

describe('history', () => {
	it('the undo itself answers what it put back', () => {
		const a = box('Box');
		call('update_objects', { updates: [{ uuid: a.uuid }] }, () => a.position.setX(2), { updated: [{ uuid: a.uuid, ok: true }] }, { owner: 'c1' });
		const r = call('history', { action: 'undo' }, () => a.position.setX(0), { undone: [{ tool: 'update_objects', text: 'moved Box' }], count: 1 }, { owner: 'c1' });
		expect(r.changed.say).toBe('Box: moved by [-2, 0, 0] m');
	});

	it('a preview answers what WOULD change, from now back, and changes nothing', () => {
		const a = box('Box');
		call('update_objects', { updates: [{ uuid: a.uuid }] }, () => a.position.setX(2), { updated: [{ uuid: a.uuid, ok: true }] }, { owner: 'c1' });
		const made = call('create_objects', { objects: [{}] }, () => box('Lamp', 5), (m) => ({ created: [{ uuid: m.uuid }] }), { owner: 'c1' });
		expect(made.changed.added).toBe(1);
		const preview = { preview: true, wouldUndo: [{ tool: 'create_objects', text: 'created 1 object (Lamp)' }, { tool: 'update_objects', text: 'moved Box' }], count: 2 };
		const r = call('history', { action: 'undo', preview: true, count: 2 }, null, preview, { owner: 'c1' });
		expect(r.changed.preview).toBe(true);
		expect(r.changed.say).toBe('if undone: Lamp: removed; Box: moved by [-2, 0, 0] m');
		expect([r.changed.added, r.changed.removed]).toEqual([0, 1]);
		expect(a.position.x).toBe(2);
		// another caller's preview sees none of it
		expect('changed' in call('history', { action: 'undo', preview: true }, null, preview, { owner: 'c2' })).toBe(false);
	});

	it('after a real undo the kept call is gone: the next preview does not offer it again', () => {
		const a = box('Box');
		call('update_objects', { updates: [{ uuid: a.uuid }] }, () => a.position.setX(2), { updated: [{ uuid: a.uuid, ok: true }] });
		call('history', { action: 'undo' }, () => a.position.setX(0), { undone: [{ tool: 'update_objects', text: 'moved Box' }], count: 1 });
		const r = call('history', { action: 'undo', preview: true }, null, { preview: true, wouldUndo: [{ tool: 'update_objects', text: 'x' }], count: 1 });
		expect('changed' in r).toBe(false);
	});
});

describe('snapObject', () => {
	it('a child is read in world space, with its parent as uuid', () => {
		const g = new THREE.Group();
		g.position.set(10, 0, 0);
		group.add(g);
		const a = box('Kid');
		g.add(a);
		const s = snapObject(a, { root: group });
		expect(s.parent).toBe(g.uuid);
		expect(s.position).toEqual([10, 0.5, 0]);
		expect(s.bounds).toEqual({ min: [9.5, 0, -0.5], max: [10.5, 1, 0.5] });
		expect(snapObject(g, { root: group }).parent).toBe(null);
	});

	it('a light has a colour and no box', () => {
		const light = new THREE.PointLight(0xff8800, 2);
		group.add(light);
		const s = snapObject(light, { root: group });
		expect([s.color, s.bounds, 'counts' in s]).toEqual(['#ff8800', null, false]);
	});
});

describe('fw-mcp-enhance M1: the short block by default', () => {
	const shortCall = (/** @type {any[]} */ ...a) => {
		short = true;
		try {
			return /** @type {any} */ (call)(...a);
		} finally {
			short = false;
		}
	};
	it('a move answers the sentence and no boxes, sizes or counts', () => {
		const a = box('Crate');
		const r = shortCall('update_objects', { updates: [{ uuid: a.uuid, position: [2, 0.5, 0] }] }, () => a.position.set(2, 0.5, 0), { updated: [{ uuid: a.uuid, ok: true }] });
		expect(typeof r.changed.say).toBe('string');
		expect(r.changed.say).toContain('Crate');
		expect(r.changed.bounds).toBeUndefined();
		expect(r.changed.counts).toBeUndefined();
		expect(r.changed.objects).toBeUndefined(); // the tool's own row names it already
	});
	it('verbose: true brings the full block back', () => {
		const a = box('Crate');
		const r = shortCall('update_objects', { verbose: true, updates: [{ uuid: a.uuid, position: [2, 0.5, 0] }] }, () => a.position.set(2, 0.5, 0), { updated: [{ uuid: a.uuid, ok: true }] });
		expect(r.changed.bounds.after).toBeTruthy();
		expect(r.changed.objects[0].uuid).toBe(a.uuid);
	});
	it('an object the answer does not name keeps a short row', () => {
		const a = box('Crate');
		const r = shortCall('update_objects', { updates: [{ uuid: a.uuid, position: [2, 0.5, 0] }] }, () => a.position.set(2, 0.5, 0), { ok: true });
		expect(r.changed.objects).toEqual([{ uuid: a.uuid, name: 'Crate', what: r.changed.objects[0].what }]);
	});
	it('a group and its child in one call are counted once', () => {
		const a = box('Leaf');
		const g = new THREE.Group();
		g.name = 'Pivot';
		const r = call(
			'update_objects',
			{ updates: [{ uuid: a.uuid, color: '#ff0000' }] },
			() => {
				group.add(g);
				g.add(a);
				a.material.color.set('#ff0000');
				return g;
			},
			(made) => ({ updated: [{ uuid: a.uuid, ok: true }], group: made.uuid })
		);
		expect(r.changed.counts.after.triangles).toBe(12);
	});
	it('M4: create_bones says the object was rigged, not that a second one was added', () => {
		const a = box('BoneArm');
		const r = call(
			'create_bones',
			{ object: a.uuid, chains: [] },
			() => {
				const skin = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
				skin.name = 'BoneArm';
				a.add(skin);
			},
			{ ok: true, uuid: a.uuid, bones: ['arm1'] }
		);
		expect(r.changed.added).toBe(0);
		expect(r.changed.objects.map((o) => o.uuid)).toEqual([a.uuid]);
		expect(r.changed.objects[0].what).toContain('rigged');
		expect(r.changed.say).toMatch(/rigged/);
	});
});
