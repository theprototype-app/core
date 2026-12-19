// section-cut: the plane a cut makes, its record, the wire gate and the save/wire scrub of runtime planes.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
	SECTION_CUT_DEFAULT,
	cleanSectionCut,
	isSectionCutRecord,
	cutPlaneInto,
	keeps,
	slideReach,
	clampSlide
} from '../../src/lib/sectionCutCore.js';
import { objectParameterRefusal } from '../../src/lib/wireValidate.js';
import { objectParamFields } from '../../src/lib/wire/registry.js';
import { scrubObjectJSON, noteRuntimeClip } from '../../src/lib/userDataKeys.js';

/** @param {THREE.Object3D} o */
const plane = (o, flip = false, slide = 0) => {
	o.updateWorldMatrix(true, false); // parents first, as the runtime does
	return cutPlaneInto(o.matrixWorld.elements, flip, slide);
};

describe('section cut plane', () => {
	it('an unrotated marker at the origin keeps +Z', () => {
		const p = plane(new THREE.Object3D());
		expect(p.slice(0, 3)).toEqual([0, 0, 1]);
		expect(p[3]).toBeCloseTo(0);
		expect(keeps(p, [0, 0, 1])).toBe(true);
		expect(keeps(p, [0, 0, -1])).toBe(false);
	});

	it('flip keeps the other side', () => {
		const p = plane(new THREE.Object3D(), true);
		expect(keeps(p, [0, 0, 1])).toBe(false);
		expect(keeps(p, [0, 0, -1])).toBe(true);
	});

	it('follows the marker pose: moved and turned', () => {
		const o = new THREE.Object3D();
		o.position.set(2, 3, 4);
		o.rotation.set(-Math.PI / 2, 0, 0); // +Z turns to +Y: a horizontal cut at y = 3
		const p = plane(o);
		expect(p[0]).toBeCloseTo(0);
		expect(p[1]).toBeCloseTo(1);
		expect(p[2]).toBeCloseTo(0);
		expect(p[3]).toBeCloseTo(-3);
		expect(keeps(p, [100, 3.01, -50])).toBe(true);
		expect(keeps(p, [100, 2.99, -50])).toBe(false);
	});

	it('agrees with THREE.Plane on the same pose (scaled, parented)', () => {
		const parent = new THREE.Object3D();
		parent.position.set(1, 0, 0);
		parent.rotation.set(0.3, 0.7, -0.2);
		const o = new THREE.Object3D();
		o.position.set(0.5, -1, 2);
		o.rotation.set(0.1, -0.4, 1.2);
		o.scale.set(3, 0.5, 7);
		parent.add(o);
		const p = plane(o);
		const n = new THREE.Vector3(0, 0, 1).applyQuaternion(o.getWorldQuaternion(new THREE.Quaternion()));
		const ref = new THREE.Plane().setFromNormalAndCoplanarPoint(n, o.getWorldPosition(new THREE.Vector3()));
		expect(p[0]).toBeCloseTo(ref.normal.x, 6);
		expect(p[1]).toBeCloseTo(ref.normal.y, 6);
		expect(p[2]).toBeCloseTo(ref.normal.z, 6);
		expect(p[3]).toBeCloseTo(ref.constant, 6);
	});

	it('slide moves the plane along its normal', () => {
		const p = plane(new THREE.Object3D(), false, 2);
		expect(keeps(p, [0, 0, 1.9])).toBe(false);
		expect(keeps(p, [0, 0, 2.1])).toBe(true);
		const f = plane(new THREE.Object3D(), true, 2); // flipped: the slide follows the flipped normal
		expect(keeps(f, [0, 0, -1.9])).toBe(false);
		expect(keeps(f, [0, 0, -2.1])).toBe(true);
	});

	it('a zero-scale marker gives a finite plane, never NaN', () => {
		const o = new THREE.Object3D();
		o.scale.set(0, 0, 0);
		const p = plane(o, false, Number.NaN);
		expect(p.every(Number.isFinite)).toBe(true);
	});

	it('slider reach and clamp', () => {
		expect(slideReach(0)).toBe(10);
		expect(slideReach(Number.NaN)).toBe(10);
		expect(slideReach(0.2)).toBe(1);
		expect(slideReach(12.3)).toBe(25);
		expect(slideReach(1e9)).toBe(1000);
		expect(clampSlide(50, 10)).toBe(10);
		expect(clampSlide(-50, 10)).toBe(-10);
		expect(clampSlide(Number.NaN, 10)).toBe(0);
	});
});

describe('section cut record', () => {
	it('fills defaults and drops non-booleans', () => {
		expect(cleanSectionCut(undefined)).toEqual(SECTION_CUT_DEFAULT);
		expect(cleanSectionCut({ on: false, flip: 'yes', visitors: 0, extra: 1 })).toEqual({ on: false, flip: false, visitors: true });
	});

	it('the wire shape: three booleans or null, nothing else', () => {
		expect(isSectionCutRecord(null)).toBe(true);
		expect(isSectionCutRecord({ on: true, flip: false, visitors: true })).toBe(true);
		expect(isSectionCutRecord({ on: true })).toBe(true);
		expect(isSectionCutRecord({ on: 1 })).toBe(false);
		expect(isSectionCutRecord({ on: true, code: 'x' })).toBe(false);
		expect(isSectionCutRecord([])).toBe(false);
		expect(isSectionCutRecord('on')).toBe(false);
		expect(isSectionCutRecord(undefined)).toBe(false);
	});

	it('objectparams sectionCut is registered and gated', () => {
		const uuid = '0f4c2b7e-1d2a-4c3b-9e8f-112233445566';
		expect(objectParamFields('sectionCut')).toEqual(['sectionCut']);
		expect(objectParameterRefusal({ type: 'objectparams', parameter: 'sectionCut', uuid, sectionCut: { on: false, flip: true, visitors: false } })).toBe(null);
		expect(objectParameterRefusal({ type: 'objectparams', parameter: 'sectionCut', uuid, sectionCut: null })).toBe(null);
		expect(objectParameterRefusal({ type: 'objectparams', parameter: 'sectionCut', uuid, sectionCut: { on: 'x' } })).not.toBe(null);
		expect(objectParameterRefusal({ type: 'objectparams', parameter: 'sectionCut', uuid, sectionCut: { planes: [1, 2] } })).not.toBe(null);
		expect(objectParameterRefusal({ type: 'objectparams', parameter: 'sectionCut', uuid: 7, sectionCut: null })).not.toBe(null);
	});
});

describe('runtime planes never reach a save or the wire', () => {
	it('scrubs the planes of a runtime-clipped material, keeps an author material as it was', () => {
		const clipped = new THREE.MeshStandardMaterial();
		clipped.clippingPlanes = [new THREE.Plane(new THREE.Vector3(0, 0, 1), 0)];
		clipped.clipShadows = true;
		const authored = new THREE.MeshStandardMaterial();
		authored.clippingPlanes = [new THREE.Plane(new THREE.Vector3(1, 0, 0), 2)];
		const group = new THREE.Group();
		group.add(new THREE.Mesh(new THREE.BoxGeometry(), clipped), new THREE.Mesh(new THREE.BoxGeometry(), authored));
		noteRuntimeClip(clipped.uuid, false);
		try {
			const json = /** @type {any} */ (scrubObjectJSON(group.toJSON()));
			const a = json.materials.find((/** @type {any} */ m) => m.uuid === clipped.uuid);
			const b = json.materials.find((/** @type {any} */ m) => m.uuid === authored.uuid);
			expect(a.clippingPlanes).toBeUndefined();
			expect(a.clipShadows).toBe(false);
			expect(b.clippingPlanes).toHaveLength(1);
		} finally {
			noteRuntimeClip(clipped.uuid, undefined);
		}
		// after the cut is gone the material is the author's again: nothing scrubbed
		const json = /** @type {any} */ (scrubObjectJSON(group.toJSON()));
		expect(json.materials.find((/** @type {any} */ m) => m.uuid === clipped.uuid).clippingPlanes).toHaveLength(1);
	});
});
