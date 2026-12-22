// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Cards 141.17 + 141.18 — undo restores what it should.
// 141.17: switching a one-material object's type and undoing it gives back EVERY value of the old material (it used to
// rebuild the old material from its type name, so a number the new type lacks came back at its default, silently).
// 141.18: deleting a SELECTED object and undoing it gives it back selected (delete deselects first, so the restored
// object came back without its outline: ~9-10 % of the picture moved). Redo takes it out of the selection again.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

vi.mock('$lib/physics', () => ({ physicsShapeChanged: () => {} }));
vi.mock('../../src/lib/physics.js', () => ({ physicsShapeChanged: () => {} }));

const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const M = await import('../../src/lib/materialsHandler.js');

let sent = [];
let group;
beforeEach(() => {
	group = new THREE.Group();
	objectsGroup.set(group);
	sent = [];
	peers.set({ peer: { id: 'me' }, send: (m) => sent.push(m) });
	history.undoStack.set([]);
	history.redoStack?.set?.([]);
	history.registerPresenceSelection(null);
});

/** every value a material serializes, minus its instance id @param {any} m */
const values = (m) => {
	const json = m.toJSON();
	delete json.uuid;
	delete json.metadata;
	return json;
};

describe('141.17 a one-material type switch undoes whole', () => {
	it('undo gives back every value the other type lacks; redo gives back the switched material', () => {
		const old = new THREE.MeshPhysicalMaterial({
			color: '#c0ffee',
			roughness: 0.23,
			metalness: 0.61,
			clearcoat: 0.7,
			clearcoatRoughness: 0.33,
			sheen: 0.4,
			ior: 1.9,
			transmission: 0.25,
			iridescence: 0.5,
			envMapIntensity: 0.4,
			flatShading: true
		});
		old.name = 'Painted';
		old.userData.tpEdited = true;
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), old);
		group.add(mesh);
		const before = values(old);

		M.switchMaterialType(mesh.uuid, 'MeshLambertMaterial');
		expect(mesh.material.type).toBe('MeshLambertMaterial');
		expect(get(history.undoStack)).toHaveLength(1);
		const switched = values(mesh.material);
		// the forward message is unchanged (an older peer applies it)
		expect(sent.at(-1)).toMatchObject({ parameter: 'material', material: 'MeshLambertMaterial' });

		history.undo();
		expect(mesh.material.type).toBe('MeshPhysicalMaterial');
		expect(values(mesh.material)).toEqual(before);
		expect(mesh.material.clearcoat).toBe(0.7);
		expect(mesh.material.ior).toBeCloseTo(1.9);
		expect(mesh.material.name).toBe('Painted');
		// peers get the whole material, not a type to rebuild from
		expect(sent.at(-1)).toMatchObject({ parameter: 'materials', uuid: mesh.uuid });
		expect(sent.at(-1).payload.materials[0].clearcoat).toBe(0.7);

		history.redo();
		expect(mesh.material.type).toBe('MeshLambertMaterial');
		expect(values(mesh.material)).toEqual(switched);
	});

	it('the switch is ONE undo step and a same-type switch records nothing', () => {
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
		group.add(mesh);
		M.switchMaterialType(mesh.uuid, 'MeshStandardMaterial');
		expect(get(history.undoStack)).toHaveLength(0);
		M.switchMaterialType(mesh.uuid, 'MeshPhongMaterial');
		expect(get(history.undoStack)).toHaveLength(1);
	});

	it('an entry recorded before 141.17 (type only) still replays by type', () => {
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshPhongMaterial());
		group.add(mesh);
		history.recordEntry({
			kind: 'material',
			uuid: mesh.uuid,
			param: 'type',
			before: { value: 'MeshStandardMaterial' },
			after: { value: 'MeshPhongMaterial' }
		});
		history.undo();
		expect(mesh.material.type).toBe('MeshStandardMaterial');
	});
});

// 141.17 follow-up (claude:9 on #740): the whole-material entry with TEXTURED materials stays under the history snapshot
// cap (5 MB); over it, the entry holds the maps by reference (never a dropped step) and the undo message is unchanged.
/** a textured Physical material: a colour map and a normal map, each an RGBA DataTexture of side n @param {number} n */
const textured = (n) => {
	const tex = (seed) => {
		const data = new Uint8Array(n * n * 4);
		for (let i = 0; i < data.length; i++) data[i] = (i * seed + 7) & 255;
		const t = new THREE.DataTexture(data, n, n);
		t.needsUpdate = true;
		return t;
	};
	return new THREE.MeshPhysicalMaterial({
		color: '#c0ffee',
		clearcoat: 0.7,
		sheen: 0.4,
		map: tex(31),
		normalMap: tex(17)
	});
};
/** a material's look: its values, with what three's ObjectLoader round trip itself changes on ANY materials message
 * left out (an image's uuid is minted again, a derived float such as reflectivity drifts in the 16th digit)
 * @param {any} m */
const look = (m) =>
	JSON.parse(
		JSON.stringify(values(m), (k, v) =>
			typeof v === 'number'
				? Math.round(v * 1e9) / 1e9
				: k === 'image' && typeof v === 'string'
					? '(image)'
					: v && typeof v === 'object' && 'url' in v
						? { url: v.url }
						: v
		)
	);
/** the payload keys a `materials` message has carried since 105 (materialsPayload) */
const PAYLOAD_KEYS = ['groups', 'images', 'mapDataUrls', 'mapSources', 'materials', 'textures'];

describe('141.17 follow-up: a TEXTURED type switch entry and the snapshot cap', () => {
	it('two textured materials (before + after, 2 maps each) make an entry under the cap, kept as a payload', () => {
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), textured(128));
		group.add(mesh);
		const before = look(mesh.material);
		M.switchMaterialType(mesh.uuid, 'MeshStandardMaterial');
		const entry = get(history.undoStack).at(-1);
		const size = JSON.stringify(entry).length;
		console.log(
			`textured 128 px x2 maps: entry ${size} chars (whole ${entry.bytes}), cap ${history.SNAPSHOT_LIMIT}`
		);
		expect(size).toBeLessThan(history.SNAPSHOT_LIMIT);
		expect(entry.before.held).toBeUndefined();
		expect(entry.before.materials.images).toHaveLength(2);
		history.undo();
		expect(look(mesh.material)).toEqual(before);
		expect(mesh.material.map.image.data[5]).toBe((5 * 31 + 7) & 255);
		expect(Object.keys(sent.at(-1).payload).sort()).toEqual(PAYLOAD_KEYS);
	});

	it('a BIG texture: the step is kept, its image data held outside the entry copy, and undo / redo send the same payload', () => {
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), textured(512));
		group.add(mesh);
		const before = look(mesh.material);
		const wire = JSON.stringify(M.materialsPayload(mesh).images);
		const { map: oldMap, normalMap: oldNormal } = mesh.material;
		M.switchMaterialType(mesh.uuid, 'MeshLambertMaterial');
		const stack = get(history.undoStack);
		expect(stack).toHaveLength(1); // never a silently dropped step
		const entry = stack.at(-1);
		const size = JSON.stringify(entry).length;
		console.log(
			`textured 512 px x2 maps: whole ${entry.bytes} chars (over the cap), entry copy ${size} chars`
		);
		expect(entry.bytes).toBeGreaterThan(history.SNAPSHOT_LIMIT);
		expect(size).toBeLessThan(history.SNAPSHOT_LIMIT);
		expect(entry.before.held).toBeInstanceOf(Map);
		// a DataTexture's array can change in place, so it is held as the url the switch serialized, never as a live
		// source (an image or a bitmap is held as its TextureSource: the e2e, with real images)
		expect([...entry.before.held.values()].some((v) => v?.isTextureSource)).toBe(false);
		const images = JSON.parse(wire);
		expect(JSON.stringify(entry.before.held.get(oldMap.source.uuid))).toBe(
			JSON.stringify(images[0].url)
		);
		expect(oldNormal.source.uuid).toBe(images[1].uuid);

		history.undo();
		expect(mesh.material.type).toBe('MeshPhysicalMaterial');
		expect(look(mesh.material)).toEqual(before);
		expect(mesh.material.map.image.data.length).toBe(512 * 512 * 4);
		expect(mesh.material.map.image.data[5]).toBe((5 * 31 + 7) & 255);
		const msg = sent.at(-1);
		expect(msg).toMatchObject({
			type: 'objectparams',
			parameter: 'materials',
			uuid: mesh.uuid
		});
		expect(Object.keys(msg.payload).sort()).toEqual(PAYLOAD_KEYS);
		expect(JSON.stringify(msg.payload.images)).toBe(wire); // the same image data a copy would have carried

		history.redo();
		expect(mesh.material.type).toBe('MeshLambertMaterial');
		expect(mesh.material.map.image.data[5]).toBe((5 * 31 + 7) & 255);
		expect(Object.keys(sent.at(-1).payload).sort()).toEqual(PAYLOAD_KEYS);
	});
});

describe('141.18 delete -> undo gives a selected object back selected', () => {
	it('the entry remembers the selection and the restore reports it; redo reports it gone', () => {
		const calls = [];
		history.registerPresenceSelection((uuid, on) => calls.push([uuid, on]));
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
		group.add(mesh);
		history.recordObjectPresence('delete', mesh, { selected: true });
		group.remove(mesh);
		expect(get(history.undoStack).at(-1).selected).toBe(true);

		sent = [];
		history.undo();
		expect(group.getObjectByProperty('uuid', mesh.uuid)).toBeTruthy();
		expect(calls).toEqual([[mesh.uuid, true]]);
		// claude:9 on #740: the selection is LOCAL to the peer that undoes: the restore sends the object as any
		// restore does, and nothing in it says selected (the outline layer is not in the snapshot either)
		expect(sent.map((m) => m.type)).toEqual(['object']);
		expect(JSON.stringify(sent)).not.toMatch(/"selected"/);
		expect(sent[0].element.object.layers).toBe(1);
		history.redo();
		expect(group.getObjectByProperty('uuid', mesh.uuid)).toBeFalsy();
		expect(calls).toEqual([
			[mesh.uuid, true],
			[mesh.uuid, false]
		]);
	});

	it('and with the lock it had: held comes back held, selected without a lock stays without one', () => {
		for (const held of [true, false]) {
			const calls = [];
			history.registerPresenceSelection((uuid, on, lock) => {
				calls.push([on, lock]);
				return on ? undefined : held ? 'held' : 'selected';
			});
			const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
			group.add(mesh);
			history.recordObjectPresence('delete', mesh, { selected: true, held });
			group.remove(mesh);
			history.undo();
			history.redo(); // the removal notes it again
			history.undo();
			expect(calls.filter(([on]) => on)).toEqual([
				[true, held],
				[true, held]
			]);
		}
	});

	it('an unselected delete restores without touching the selection', () => {
		const calls = [];
		history.registerPresenceSelection((uuid, on) => calls.push([uuid, on]));
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
		group.add(mesh);
		history.recordObjectPresence('delete', mesh);
		group.remove(mesh);
		expect(get(history.undoStack).at(-1).selected).toBeUndefined();
		history.undo();
		expect(group.getObjectByProperty('uuid', mesh.uuid)).toBeTruthy();
		expect(calls).toEqual([]);
	});

	// 191-int (mobile-map 21-23 on the union): the removal takes the uuid out of the selection, so the step back must
	// know it WAS selected. A create made selected, undone, redone comes back selected; an unselected one does not.
	// Counterfactual: without the removal noting it, the redo below reports no [uuid, true].
	it('create -> undo -> redo gives a selected object back selected (the removal notes it)', () => {
		const set = new Set();
		const calls = [];
		history.registerPresenceSelection((uuid, on) => {
			calls.push([uuid, on]);
			if (on) return void set.add(uuid);
			return set.delete(uuid);
		});
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
		group.add(mesh);
		history.recordObjectPresence('create', mesh);
		set.add(mesh.uuid);
		history.undo();
		expect(group.getObjectByProperty('uuid', mesh.uuid)).toBeFalsy();
		expect(set.has(mesh.uuid)).toBe(false);
		history.redo();
		expect(group.getObjectByProperty('uuid', mesh.uuid)).toBeTruthy();
		expect(set.has(mesh.uuid)).toBe(true);
		// and one not selected when it went stays unselected on the way back
		set.clear();
		calls.length = 0;
		history.undo();
		history.redo();
		expect(set.has(mesh.uuid)).toBe(false);
		expect(calls).toEqual([[mesh.uuid, false]]);
	});
});

// 141.17 follow-up 2 (claude:9 on #740): HISTORY_BYTES counted geometry entries only, so the material entries #740 makes
// large (a textured type switch: up to SNAPSHOT_LIMIT each) and the serialized object of a 'create' / 'delete' entry
// sat in history uncounted. They are counted now, and evicted oldest first exactly as geometry entries are.
describe('141.17 follow-up: HISTORY_BYTES counts material and presence entries', async () => {
	const budget = await import('../../src/lib/meshBudget.js');
	const counted = () => budget.historyBytes(get(history.undoStack));
	const TYPES = [
		'MeshStandardMaterial',
		'MeshLambertMaterial',
		'MeshPhongMaterial',
		'MeshPhysicalMaterial'
	];

	it('50 textured type switches are counted, stay under the budget, and the 51st evicts the oldest', () => {
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), textured(256));
		group.add(mesh);
		for (let i = 0; i < 50; i++) M.switchMaterialType(mesh.uuid, TYPES[i % TYPES.length]);
		const stack = get(history.undoStack);
		expect(stack).toHaveLength(50);
		const each = stack.map((e) => budget.entryBytes(e));
		console.log(
			`50 textured 256 px switches: counted ${counted()} bytes (each ${Math.min(...each)}..${Math.max(...each)}), budget ${budget.HISTORY_BYTES}`
		);
		// every step counts its copy (it counted 0 before), a plain payload under the snapshot cap
		for (const [i, entry] of stack.entries()) {
			expect(entry.before.held).toBeUndefined();
			// at least the image data the two whole materials carry as strings
			const pictures = JSON.stringify([
				entry.before.materials.images,
				entry.after.materials.images
			]).length;
			expect(each[i]).toBeGreaterThan(pictures);
			expect(each[i]).toBeGreaterThan(1_000_000);
		}
		expect(counted()).toBeGreaterThan(50 * 1_000_000);
		expect(counted()).toBeLessThanOrEqual(budget.HISTORY_BYTES);
		const first = stack[0];
		const last = stack.at(-1);
		M.switchMaterialType(mesh.uuid, 'MeshToonMaterial');
		const next = get(history.undoStack);
		expect(next).toHaveLength(50);
		expect(next).not.toContain(first);
		expect(next.at(-2)).toBe(last);
		expect(next.at(-1).after.value).toBe('MeshToonMaterial');
	}, 20000); // 50 textured snapshots: 1.8-3 s on the Deck, 3.4-5.3 s on CI runners (red at the default 5 s on main, 1.91.0)

	it('over the budget the OLDEST material steps are evicted, never the newest', () => {
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), textured(256));
		group.add(mesh);
		for (let i = 0; i < 20; i++) M.switchMaterialType(mesh.uuid, TYPES[i % TYPES.length]);
		const switches = [...get(history.undoStack)];
		const perStep = budget.entryBytes(switches[0]);
		// a painted map's step holds two data URLs (meshPaint / uvEditor record them per stroke): one that, with the
		// switches, passes the budget by about five steps
		const room = budget.HISTORY_BYTES - budget.historyBytes(switches);
		const half = Math.ceil((room + 4.5 * perStep) / 2);
		const url = 'data:image/png;base64,' + 'A'.repeat(half);
		const painted = 'data:image/png;base64,' + 'C'.repeat(half);
		M.recordMaterialChange(mesh.uuid, 'map', null, url, painted);
		const stack = get(history.undoStack);
		expect(counted()).toBeLessThanOrEqual(budget.HISTORY_BYTES);
		expect(stack.at(-1).param).toBe('map'); // the newest is kept
		const gone = switches.filter((e) => !stack.includes(e));
		console.log(
			`a ${2 * half} char paint step: ${gone.length} of 20 switches evicted, ${stack.length} steps kept`
		);
		expect(gone.length).toBeGreaterThanOrEqual(4);
		expect(gone).toEqual(switches.slice(0, gone.length)); // oldest first, in order
		expect(stack.slice(0, -1)).toEqual(switches.slice(gone.length));

		// one step bigger than the whole budget is still kept, alone (an undo that cannot undo what you just did is worse)
		const huge = 'data:image/png;base64,' + 'B'.repeat(Math.ceil(budget.HISTORY_BYTES / 2) + 10);
		M.recordMaterialChange(mesh.uuid, 'map', null, url, huge);
		expect(get(history.undoStack)).toHaveLength(1);
		expect(get(history.undoStack)[0].after.value).toBe(huge);
	});

	it('a delete entry counts its serialized object, recounted when undo / redo refreshes it', () => {
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), textured(64));
		group.add(mesh);
		history.recordObjectPresence('delete', mesh);
		group.remove(mesh);
		const entry = get(history.undoStack).at(-1);
		expect(entry.snapshot.chars).toBe(JSON.stringify(entry.snapshot.element).length);
		expect(budget.entryBytes(entry)).toBe(entry.snapshot.chars);
		expect(entry.snapshot.chars).toBeGreaterThan(64 * 64 * 4);
		history.undo();
		const restored = group.getObjectByProperty('uuid', mesh.uuid);
		restored.material = new THREE.MeshBasicMaterial(); // lighter on its way out
		history.redo(); // the snapshot is refreshed from the live object
		expect(budget.entryBytes(entry)).toBe(entry.snapshot.chars);
		expect(entry.snapshot.chars).toBeLessThan(64 * 64 * 4);
		// the chars ride in the history entry only: the restore message carries the element, as before
		history.undo();
		expect(Object.keys(sent.at(-1)).sort()).toEqual(['element', 'groupuuid', 'type']);
	});
});
