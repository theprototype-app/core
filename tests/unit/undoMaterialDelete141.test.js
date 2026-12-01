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
			type: 'objectParameters',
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
});
