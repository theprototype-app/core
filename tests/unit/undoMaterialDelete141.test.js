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

describe('141.18 delete -> undo gives a selected object back selected', () => {
	it('the entry remembers the selection and the restore reports it; redo reports it gone', () => {
		const calls = [];
		history.registerPresenceSelection((uuid, on) => calls.push([uuid, on]));
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
		group.add(mesh);
		history.recordObjectPresence('delete', mesh, { selected: true });
		group.remove(mesh);
		expect(get(history.undoStack).at(-1).selected).toBe(true);

		history.undo();
		expect(group.getObjectByProperty('uuid', mesh.uuid)).toBeTruthy();
		expect(calls).toEqual([[mesh.uuid, true]]);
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
