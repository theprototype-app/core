// @ts-nocheck
import { describe, expect, it } from 'vitest';
import { FARTHEST, NEAREST, editStart, isPlaceAround, middleMost } from '../../src/lib/vr/editStart.js';

const box = (x, y, z, w, h = w, d = w) => ({ min: [x - w / 2, y - h / 2, z - d / 2], max: [x + w / 2, y + h / 2, z + d / 2] });
const eye = 1.6;
const forward = (yaw) => [-Math.sin(yaw), -Math.cos(yaw)];
const outside = (spot, boxes) => boxes.every((b) => {
	const [x, y, z] = spot.position;
	return [[y + eye], [y + 0.9], [y + 0.2]].every(([h]) => !(x > b.min[0] && x < b.max[0] && h > b.min[1] && h < b.max[1] && z > b.min[2] && z < b.max[2]));
});
/** facing: the way from the person to the object is the way they look */
const faces = (spot, b) => {
	const to = [(b.min[0] + b.max[0]) / 2 - spot.position[0], (b.min[2] + b.max[2]) / 2 - spot.position[2]];
	const f = forward(spot.yaw);
	return (to[0] * f[0] + to[1] * f[1]) / Math.hypot(...to) > 0.999;
};

describe('where Edit starts in a headset', () => {
	it('nothing to look at: as today', () => expect(editStart({ objects: [], eye })).toBeNull());
	it('a box at the origin, where a new object lands: in front, facing it, feet on the floor', () => {
		const b = box(0, 0.5, 0, 1);
		const s = editStart({ objects: [b], eye });
		expect(s.position[0]).toBeCloseTo(0);
		expect(s.position[1]).toBe(0);
		const down = (Math.atan2(eye, s.position[2] - 0.5) * 180) / Math.PI;
		expect(down).toBeLessThan(40.1); // its foot is in view without looking down
		expect(s.position[2]).toBeGreaterThan(0.5 + NEAREST - 1e-9);
		expect(s.position[2]).toBeLessThan(3);
		expect(faces(s, b)).toBe(true);
	});
	it.each([['tiny', box(0, 0.02, 0, 0.04)], ['off centre', box(7, 1, -3, 1, 2, 0.4)], ['long', box(0, 0.5, 0, 3.8, 1, 0.5)], ['tall', box(2, 1.9, 2, 1, 3.8, 1)], ['in the air', box(0, 6, 0, 1)], ['huge', box(0, 30, 0, 60)]])('%s: outside, facing it', (_, b) => {
		const s = editStart({ objects: [b], eye });
		expect(outside(s, [b])).toBe(true);
		expect(faces(s, b)).toBe(true);
		const gap = Math.hypot(s.position[0] - (b.min[0] + b.max[0]) / 2, s.position[2] - (b.min[2] + b.max[2]) / 2) - (b.max[2] - b.min[2]) / 2;
		expect(gap).toBeGreaterThan(NEAREST - 1e-6);
		expect(gap).toBeLessThan(FARTHEST + 1e-6);
	});
	it('several: the one nearest the middle of all', () => {
		const row = [box(-6, 0.5, 0, 1), box(0.4, 0.5, 0, 1), box(6, 0.5, 0, 1)];
		expect(middleMost(row)).toBe(1);
		expect(editStart({ objects: row, eye }).index).toBe(1);
	});
	it('the front is taken: another side, and never inside anything', () => {
		const b = box(0, 0.5, 0, 1);
		const taken = [b, box(0, 1, 1.9, 1.5, 2, 1.5), box(0, 0.5, -6, 1)];
		const s = editStart({ objects: taken, eye });
		expect(outside(s, taken)).toBe(true);
		expect(s.index).toBe(0);
		expect(s.yaw).not.toBe(0);
		expect(faces(s, taken[s.index])).toBe(true);
	});
	it('a room round it: not behind the wall', () => {
		const b = box(0, 0.5, 0, 1.8);
		const room = (from, to) => Math.abs(to[0]) > 2.4 || Math.abs(to[2]) > 2.4;
		const s = editStart({ objects: [b], eye, wallBetween: room });
		expect(Math.max(Math.abs(s.position[0]), Math.abs(s.position[2]))).toBeLessThan(2.4);
		expect(outside(s, [b])).toBe(true);
	});
	it('stands on the floor that is there', () => {
		const s = editStart({ objects: [box(0, 5.5, 0, 1)], eye, floorAt: (x, z, from) => (from > 5 ? 5 : null) });
		expect(s.position[1]).toBe(5);
	});
	it('the selected one wins over the middle one', () => {
		const row = [box(-6, 0.5, 0, 1), box(0.4, 0.5, 0, 1), box(6, 0.5, 0, 1)];
		const s = editStart({ objects: row, eye, focus: 2 });
		expect(s.index).toBe(2);
		expect(faces(s, row[2])).toBe(true);
	});
	it('out of time: the best spot so far, or none', () => {
		const b = box(0, 0.5, 0, 1);
		expect(editStart({ objects: [b], eye, outOfTime: () => true })).toBeNull();
		// the front is free but the object is hidden there: kept in hand while the other sides are tried
		const fence = { min: [-3, 0, 1], max: [3, 3, 1.1] };
		let tries = 0;
		const s = editStart({ objects: [b, fence], eye, focus: 0, outOfTime: () => tries++ > 0 });
		expect(s.yaw).toBe(0);
		expect(outside(s, [b, fence])).toBe(true);
	});
	it('a place and not a thing: wider than 10 m both ways, with the person on it', () => {
		const hills = { min: [-50, -2, -50], max: [50, 6, 50] };
		expect(isPlaceAround(hills, 0, 0)).toBe(true);
		expect(isPlaceAround(hills, 60, 0)).toBe(false);
		expect(isPlaceAround({ min: [-3, 0, -3], max: [3, 6, 3] }, 0, 0)).toBe(false);
		expect(isPlaceAround({ min: [-2, 0, -20], max: [2, 6, 20] }, 0, 0)).toBe(false);
	});
	it('no free spot at all: as today', () => expect(editStart({ objects: [box(0, 0.5, 0, 1)], eye, wallBetween: () => true })).toBeNull());
});
