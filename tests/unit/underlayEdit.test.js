// @ts-nocheck — plain records
// 81 X4: the reference image's edit fields (lock, flip, crop, grayscale — all absent at their
// default) and the maths the window, the gizmo and the layer share (crop window, lay flat / stand
// up, numeric rotation, two-point calibration).
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { normalizeUnderlay, underlayHeight, cropOf } from '../../src/lib/underlays.js';
import {
	textureWindow,
	cropPatch,
	headingOfPlane,
	layFlatQuaternion,
	standUpQuaternion,
	rotationDegrees,
	quaternionFromDegrees,
	planeHit,
	calibratePatch,
	editSnapshot,
	matchesSnapshot
} from '../../src/lib/underlayEdit.js';

const near = (a, b, eps = 1e-5) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 5 - Math.log10(eps / 1e-5)));
const flatQ = (h) => new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, h, 0, 'YXZ')).toArray();
const standQ = (h) => new THREE.Quaternion().setFromEuler(new THREE.Euler(0, h, 0, 'YXZ')).toArray();

describe('the X4 fields', () => {
	it('are absent at their defaults, so an untouched row is byte-identical', () => {
		const u = normalizeUnderlay({ id: 'a', locked: false, flipX: 0, flipY: 'yes', gray: null, crop: [0, 0, 0, 0] });
		for (const k of ['locked', 'flipX', 'flipY', 'gray', 'crop']) expect(k in u).toBe(false);
	});
	it('keep only a strict true and a finite crop', () => {
		const u = normalizeUnderlay({ id: 'a', locked: true, flipX: true, flipY: true, gray: true, crop: [0.1, 0.2, 0.3, 0.4] });
		expect(u).toMatchObject({ locked: true, flipX: true, flipY: true, gray: true, crop: [0.1, 0.2, 0.3, 0.4] });
		expect('crop' in normalizeUnderlay({ id: 'a', crop: [0.1, 'x', 0, 0] })).toBe(false);
		expect('crop' in normalizeUnderlay({ id: 'a', crop: [0.1, 0.1] })).toBe(false);
	});
	it('a crop always leaves a window of at least 5 % per axis', () => {
		const c = normalizeUnderlay({ id: 'a', crop: [0.9, -1, 0.9, 7] }).crop;
		expect(c.every((v) => v >= 0)).toBe(true);
		expect(1 - c[0] - c[2]).toBeCloseTo(0.05, 6);
		expect(1 - c[1] - c[3]).toBeCloseTo(0.05, 6);
		expect(c[0]).toBeCloseTo(c[2], 6); // the overflow came back from both sides alike
	});
	it('the height keeps the cropped window in proportion', () => {
		expect(underlayHeight({ width: 10, px: [100, 100] })).toBe(10);
		// half the width cropped away, width is the VISIBLE width: the window is 50 x 100 px
		expect(underlayHeight({ width: 5, px: [100, 100], crop: [0.25, 0, 0.25, 0] })).toBeCloseTo(10, 9);
		expect(cropOf({})).toEqual([0, 0, 0, 0]);
	});
});

describe('textureWindow', () => {
	it('is the identity for a plain row', () => {
		expect(textureWindow({})).toEqual({ offset: [0, 0], repeat: [1, 1] });
	});
	it('crops (v = 0 is the bottom) and flips inside the same window', () => {
		const crop = [0.1, 0.2, 0.3, 0.4];
		const w = textureWindow({ crop });
		near(w.offset, [0.1, 0.4]);
		near(w.repeat, [0.6, 0.4]);
		const f = textureWindow({ crop, flipX: true, flipY: true });
		near(f.offset, [0.7, 0.8]);
		near(f.repeat, [-0.6, -0.4]);
		// both map uv 0..1 onto the same texture range, only reversed
		for (const t of [w, f]) {
			const us = [t.offset[0], t.offset[0] + t.repeat[0]].sort();
			const vs = [t.offset[1], t.offset[1] + t.repeat[1]].sort();
			near(us, [0.1, 0.7]);
			near(vs, [0.4, 0.8]);
		}
	});
});

describe('cropPatch', () => {
	const ground = { position: [0, 0, 0], quaternion: flatQ(0), width: 10, px: [100, 100] };
	it('leaves the picture where it lies: cropping the left half moves the centre right', () => {
		const p = cropPatch(ground, [0.5, 0, 0, 0]);
		expect(p.width).toBeCloseTo(5, 9);
		near(p.position, [2.5, 0, 0]);
	});
	it('cropping the top moves a flat picture towards you (its top points away, down -Z)', () => {
		const p = cropPatch(ground, [0, 0.5, 0, 0]);
		near(p.position, [0, 0, 2.5]);
	});
	it('is mirrored on a flipped row and undoes itself', () => {
		const p = cropPatch({ ...ground, flipX: true }, [0.5, 0, 0, 0]);
		near(p.position, [-2.5, 0, 0]);
		const cropped = { ...ground, ...cropPatch(ground, [0.2, 0.1, 0.3, 0.05]) };
		const back = cropPatch(cropped, [0, 0, 0, 0]);
		expect(back.width).toBeCloseTo(10, 6);
		near(back.position, [0, 0, 0]);
	});
});

describe('lay flat / stand up', () => {
	it('both poses of one heading answer that heading', () => {
		for (const h of [0, 0.7, -2.1, 3]) {
			expect(headingOfPlane(flatQ(h))).toBeCloseTo(h, 6);
			expect(headingOfPlane(standQ(h))).toBeCloseTo(h, 6);
		}
	});
	it('turn a plane between the two poses keeping its heading', () => {
		// component-wise up to sign (angleTo's acos turns 1e-6 rounding into 1e-3 rad)
		const same = (a, b) => {
			const s = Math.sign(a.reduce((acc, v, i) => acc + v * b[i], 0)) || 1;
			near(a, b.map((v) => v * s));
		};
		same(layFlatQuaternion(standQ(1.2)), flatQ(1.2));
		same(standUpQuaternion(flatQ(-0.4)), standQ(-0.4));
		// a tilted plane lands square too
		const tilted = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.5, 0.9, 0.2, 'YXZ')).toArray();
		const n = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion().fromArray(layFlatQuaternion(tilted)));
		expect(n.y).toBeCloseTo(1, 5);
	});
});

describe('numeric rotation', () => {
	it('degrees round-trip through the quaternion', () => {
		const q = quaternionFromDegrees([10, -35, 80]);
		near(rotationDegrees(q), [10, -35, 80], 1e-3);
		expect(rotationDegrees([0, 0, 0, 1])).toEqual([0, 0, 0]);
	});
});

describe('two-point calibration', () => {
	const u = { position: [0, 0, 0], quaternion: flatQ(0), width: 10, px: [100, 100] };
	it('finds where a ray meets the plane, front or back', () => {
		near(planeHit(u, { origin: { x: 1, y: 5, z: 2 }, direction: { x: 0, y: -1, z: 0 } }), [1, 0, 2]);
		near(planeHit(u, { origin: { x: 1, y: -5, z: 2 }, direction: { x: 0, y: 1, z: 0 } }), [1, 0, 2]);
		expect(planeHit(u, { origin: { x: 0, y: 5, z: 0 }, direction: { x: 1, y: 0, z: 0 } })).toBe(null);
		expect(planeHit(u, { origin: { x: 0, y: 5, z: 0 }, direction: { x: 0, y: 1, z: 0 } })).toBe(null);
	});
	it('scales about the first point so the second lands at the true distance', () => {
		const a = [-2, 0, 1];
		const b = [2, 0, 1]; // 4 m apart in the picture as it lies
		const p = calibratePatch(u, a, b, 8);
		expect(p.width).toBeCloseTo(20, 9);
		near(p.position, [2, 0, -1]); // the centre moved away from A by the same factor
		// A stays where it was in the image: its offset from the centre doubled with the image
		const before = a.map((v, i) => v - u.position[i]);
		const after = a.map((v, i) => v - p.position[i]);
		near(after, before.map((v) => v * 2));
	});
	it('refuses coincident points and a length that is not positive', () => {
		expect(calibratePatch(u, [1, 0, 1], [1, 0, 1], 3)).toBe(null);
		expect(calibratePatch(u, [0, 0, 0], [1, 0, 0], 0)).toBe(null);
		expect(calibratePatch(u, [0, 0, 0], [1, 0, 0], 'x')).toBe(null);
	});
});

describe('81 X4 follow-up: the Reset snapshot', () => {
	const base = normalizeUnderlay({ id: 'r', px: [200, 100], position: [1, 0.01, 2], quaternion: [0, 0, 0, 1], width: 4 });
	it('holds every look-and-place field, defaults written out so a patch clears them', () => {
		const snap = editSnapshot(base);
		expect(snap).toEqual({ mode: 'ground', position: [1, 0.01, 2], quaternion: [0, 0, 0, 1], width: 4, opacity: base.opacity, flipX: false, flipY: false, gray: false, crop: [0, 0, 0, 0] });
		// applied as a patch over an edited row, the edit fields go back to ABSENT (the additive save)
		const edited = normalizeUnderlay({ ...base, flipX: true, gray: true, crop: [0.1, 0, 0, 0], width: 9, position: [5, 5, 5] });
		const back = normalizeUnderlay({ ...edited, ...snap });
		expect(back.flipX).toBe(undefined);
		expect(back.gray).toBe(undefined);
		expect(back.crop).toBe(undefined);
		expect(back.width).toBe(4);
		expect(back.position).toEqual([1, 0.01, 2]);
	});
	it('is a copy: a later change to the row does not move the snapshot', () => {
		const u = { ...base, position: [...base.position] };
		const snap = editSnapshot(u);
		u.position[0] = 99;
		expect(snap.position[0]).toBe(1);
	});
	it('matchesSnapshot tells an edited row from an untouched one', () => {
		const snap = editSnapshot(base);
		expect(matchesSnapshot(base, snap)).toBe(true);
		expect(matchesSnapshot({ ...base, flipY: true }, snap)).toBe(false);
		expect(matchesSnapshot({ ...base, width: 4.5 }, snap)).toBe(false);
		// lock / show / share are not Reset's
		expect(matchesSnapshot({ ...base, locked: true, visible: false, shared: true }, snap)).toBe(true);
		expect(matchesSnapshot(null, snap)).toBe(false);
		expect(matchesSnapshot(base, null)).toBe(false);
	});
});
