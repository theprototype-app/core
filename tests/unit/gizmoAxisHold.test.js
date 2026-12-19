// @ts-nocheck - a fixture test (checkJs covers tests/unit)
// Lane gizmo-hold-axis: what a still hold on the gizmo opens, and 'Lock X' on the chips' lock model. The e2e suite
// gizmo-hold-axis drives the real gizmo; these pin the rules with no browser.
import { describe, it, expect } from 'vitest';
import { holdOpens, HOLD_MS, HOLD_SLOP, freeAxes, axisLockedOut, lockAxis, unlockAxis, axisUnit, snapTo, axisMenuLabels } from '../../src/lib/gizmo/axisHold.js';
import { AXIS_LOCKS, lockRulesOut } from '../../src/lib/gizmo/gizmoOrientation.js';

describe('hold vs drag', () => {
	it('keeps the decided timing: 500 ms, under 8 px', () => {
		expect(HOLD_MS).toBe(500);
		expect(HOLD_SLOP).toBe(8);
	});
	it('a hold that moved is a drag and opens nothing, wherever it is', () => {
		expect(holdOpens({ centre: true, moved: true, dragging: true, axis: 'XYZ' })).toBe(null);
		expect(holdOpens({ centre: false, moved: true, dragging: true, axis: 'X' })).toBe(null);
	});
	it('the centre keeps the gizmo menu, whatever handle lies there', () => {
		expect(holdOpens({ centre: true, moved: false, dragging: true, axis: 'XYZ' })).toBe('centre');
		expect(holdOpens({ centre: true, moved: false, dragging: false, axis: null })).toBe('centre');
		expect(holdOpens({ centre: true, moved: false, dragging: true, axis: 'X' })).toBe('centre');
	});
	it('one axis handle opens its axis menu', () => {
		for (const a of ['X', 'Y', 'Z']) expect(holdOpens({ centre: false, moved: false, dragging: true, axis: a })).toBe('axis');
	});
	it('planes, free handles and no press stay the handle\'s', () => {
		for (const a of ['XY', 'YZ', 'XZ', 'XYZ', 'XYZE', 'E', null, undefined]) expect(holdOpens({ centre: false, moved: false, dragging: true, axis: a })).toBe(null);
		expect(holdOpens({ centre: false, moved: false, dragging: false, axis: 'X' })).toBe(null);
		// a handle the lock rules out passes its own axis: its menu is where 'Lock X' frees it
		expect(holdOpens({ centre: false, moved: false, dragging: true, axis: 'X' })).toBe('axis');
	});
});

describe('axis menu items per gizmo mode', () => {
	it('move, rotate and resize name the axis; reset goes to the rest value', () => {
		expect(axisMenuLabels('translate', 'X')).toEqual(['Type X value…', 'Snap X to grid', 'Reset X to 0', 'Lock X', 'Gizmo menu']);
		expect(axisMenuLabels('rotate', 'Y')).toEqual(['Type Y value…', 'Snap Y to grid', 'Reset Y to 0', 'Lock Y', 'Gizmo menu']);
		expect(axisMenuLabels('scale', 'Z')).toEqual(['Type Z value…', 'Snap Z to grid', 'Reset Z to 1', 'Lock Z', 'Gizmo menu']);
	});
	it('units: metres, degrees, a factor', () => {
		expect(axisUnit('translate').unit).toBe('m');
		expect(axisUnit('rotate').unit).toBe('degrees');
		expect(axisUnit('scale')).toMatchObject({ unit: 'factor', rest: 1 });
	});
	it('snaps to the step without float dust', () => {
		expect(snapTo(1.26, 0.5)).toBe(1.5);
		expect(snapTo(-0.74, 0.5)).toBe(-0.5);
		expect(snapTo(0.31, 0.1)).toBe(0.3);
		expect(snapTo(52, 15)).toBe(45);
		expect(snapTo(1.234, 0)).toBe(1.234);
	});
});

describe('Lock X on the chips lock', () => {
	it('locking an axis leaves the others free, as a lock the chips can show', () => {
		expect(lockAxis(null, 'X')).toBe('YZ');
		expect(lockAxis(null, 'Y')).toBe('XZ');
		expect(lockAxis(null, 'Z')).toBe('XY');
		expect(lockAxis('YZ', 'Y')).toBe('Z');
		for (const a of ['X', 'Y', 'Z']) for (const l of [null, ...AXIS_LOCKS]) {
			const next = lockAxis(l, a);
			expect(next === null || AXIS_LOCKS.includes(next)).toBe(true);
			expect(axisLockedOut(next, a)).toBe(true);
		}
	});
	it('locking the only free axis keeps it put and frees the other two', () => {
		expect(lockAxis('X', 'X')).toBe('YZ');
	});
	it('unlock frees the axis and keeps the rest of the lock', () => {
		expect(unlockAxis('YZ', 'X')).toBe(null);
		expect(unlockAxis('Z', 'X')).toBe('XZ');
		expect(unlockAxis(null, 'X')).toBe(null);
		expect(freeAxes(null).size).toBe(3);
	});
	it('the locked axis arrow is ruled out for move and resize drags', () => {
		expect(lockRulesOut('translate', 'X', lockAxis(null, 'X'))).toBe(true);
		expect(lockRulesOut('translate', 'Y', lockAxis(null, 'X'))).toBe(false);
		expect(lockRulesOut('scale', 'X', lockAxis(null, 'X'))).toBe(true);
		expect(lockRulesOut('translate', 'XY', lockAxis(null, 'X'))).toBe(true);
		expect(lockRulesOut('translate', 'YZ', lockAxis(null, 'X'))).toBe(false);
	});
});
