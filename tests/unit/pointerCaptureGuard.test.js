import { describe, it, expect } from 'vitest';
import { guardReleaseCapture } from '../../src/lib/gizmo/pointerCaptureGuard.js';

// #823 (claude:9): GizmoControls mounts again after each Play and each selection gap; the guard must stay ONE wrapper deep.
/** a canvas stand-in: the two pointer-capture methods only @returns {any} */
function fakeCanvas() {
	const held = new Set([1]);
	/** @type {number[]} */
	const calls = [];
	return {
		held,
		calls,
		hasPointerCapture: (/** @type {number} */ id) => held.has(id),
		releasePointerCapture(/** @type {number} */ id) {
			calls.push(id);
			if (!held.has(id)) throw new DOMException('No active pointer with the given id is found.', 'NotFoundError');
			held.delete(id);
		}
	};
}

describe('guardReleaseCapture', () => {
	it('a synthetic id that holds no capture is not released (no NotFoundError); a held one is', () => {
		const el = fakeCanvas();
		guardReleaseCapture(el);
		expect(() => el.releasePointerCapture(7301)).not.toThrow();
		el.releasePointerCapture(1);
		expect(el.calls).toEqual([1]);
		expect(el.held.has(1)).toBe(false);
	});
	it('50 mounts leave ONE wrapper: the same function, and one original call per release', () => {
		const el = fakeCanvas();
		guardReleaseCapture(el);
		const first = el.releasePointerCapture;
		for (let i = 0; i < 49; i++) guardReleaseCapture(el);
		expect(el.releasePointerCapture).toBe(first);
		el.releasePointerCapture(1);
		expect(el.calls).toEqual([1]);
	});
	it('the unguarded element throws on the synthetic id (the counterfactual)', () => {
		const el = fakeCanvas();
		expect(() => el.releasePointerCapture(7301)).toThrow(/No active pointer/);
	});
});
