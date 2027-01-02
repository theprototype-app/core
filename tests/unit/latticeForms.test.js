// @ts-nocheck
// 111 deform-ui: the FORMS list's write paths without a browser (the Deform section's buttons and the AI's
// shape_form call these). Rename keeps the list's order, the shape and "the form it is in"; refusals are sentences.
import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup } from '../../src/stores/sceneStore';
import { addLattice, presetLattice, saveLatticeForm, renameLatticeForm, deleteLatticeForm, resetLattice, latticeFormsOf, latticeRefusal } from '../../src/lib/lattice/latticeActions.js';

let mesh;
beforeEach(() => {
	const group = new THREE.Group();
	mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1, 2, 2, 2), new THREE.MeshStandardMaterial());
	group.add(mesh);
	objectsGroup.set(group);
	addLattice(mesh.uuid, { n: [2, 2, 2] });
	presetLattice(mesh.uuid, 'squash', 0.4, 'y');
	saveLatticeForm(mesh.uuid, 'flat');
	presetLattice(mesh.uuid, 'stretch', 0.5, 'y');
	saveLatticeForm(mesh.uuid, 'tall');
	presetLattice(mesh.uuid, 'twist', 1, 'y');
	saveLatticeForm(mesh.uuid, 'spun');
});

describe('rename a form', () => {
	it('premise: three forms in the order they were saved, the object in the last one', () => {
		expect(get(objectsGroup).children[0]).toBe(mesh);
		expect(latticeFormsOf(mesh.uuid)).toEqual(['rest', 'flat', 'tall', 'spun']);
		expect(mesh.userData.lattice.form).toBe('spun');
	});
	it('keeps its place in the list and its shape, byte for byte', () => {
		const shape = JSON.stringify(mesh.userData.lattice.forms.tall);
		// a form's name is stored lower-case (formName): 'Long neck' and 'long neck' are one form
		const out = renameLatticeForm(mesh.uuid, 'tall', 'Long neck', { quiet: true });
		expect(out).not.toBeNull();
		expect(latticeFormsOf(mesh.uuid)).toEqual(['rest', 'flat', 'long neck', 'spun']);
		expect(JSON.stringify(mesh.userData.lattice.forms['long neck'])).toBe(shape);
		expect(mesh.userData.lattice.forms.tall).toBeUndefined();
		expect(latticeRefusal(mesh.uuid)).toBe('');
	});
	it('the form the object is in follows the new name; another form\'s rename leaves it', () => {
		renameLatticeForm(mesh.uuid, 'spun', 'whirl', { quiet: true });
		expect(mesh.userData.lattice.form).toBe('whirl');
		renameLatticeForm(mesh.uuid, 'flat', 'pancake', { quiet: true });
		expect(mesh.userData.lattice.form).toBe('whirl');
	});
	it('the same name again changes nothing and is not a refusal', () => {
		const before = JSON.stringify(mesh.userData.lattice);
		expect(renameLatticeForm(mesh.uuid, 'flat', ' flat ', { quiet: true })).not.toBeNull();
		expect(JSON.stringify(mesh.userData.lattice)).toBe(before);
	});
	it('is refused in words: a taken name, "rest", an empty name, a form that is not there', () => {
		const before = JSON.stringify(mesh.userData.lattice);
		expect(renameLatticeForm(mesh.uuid, 'flat', 'tall', { quiet: true })).toBeNull();
		expect(latticeRefusal(mesh.uuid)).toBe('There is already a form called "tall".');
		expect(renameLatticeForm(mesh.uuid, 'flat', 'rest', { quiet: true })).toBeNull();
		expect(latticeRefusal(mesh.uuid)).toMatch(/^A form needs a short name/);
		expect(renameLatticeForm(mesh.uuid, 'flat', '   ', { quiet: true })).toBeNull();
		expect(latticeRefusal(mesh.uuid)).toMatch(/^A form needs a short name/);
		expect(renameLatticeForm(mesh.uuid, 'nope', 'x', { quiet: true })).toBeNull();
		expect(latticeRefusal(mesh.uuid)).toBe('There is no form "nope" to rename.');
		expect(renameLatticeForm(mesh.uuid, 'rest', 'x', { quiet: true })).toBeNull();
		expect(JSON.stringify(mesh.userData.lattice)).toBe(before);
	});
});

describe('reset and delete', () => {
	it('Reset puts every point back and keeps the forms', () => {
		expect(mesh.userData.lattice.p.some((v) => v !== 0)).toBe(true);
		resetLattice(mesh.uuid);
		expect(mesh.userData.lattice.p.every((v) => v === 0)).toBe(true);
		expect(latticeFormsOf(mesh.uuid)).toEqual(['rest', 'flat', 'tall', 'spun']);
	});
	it('deleting the form the object is in leaves the shape and forgets the name', () => {
		const p = JSON.stringify(mesh.userData.lattice.p);
		deleteLatticeForm(mesh.uuid, 'spun');
		expect(latticeFormsOf(mesh.uuid)).toEqual(['rest', 'flat', 'tall']);
		expect(mesh.userData.lattice.form).toBeUndefined();
		expect(JSON.stringify(mesh.userData.lattice.p)).toBe(p);
	});
});
