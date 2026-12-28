import { describe, it, expect, vi, afterEach } from 'vitest';
import { guardReleaseCapture, guardSetCapture } from '../../src/lib/gizmo/pointerCaptureGuard.js';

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

/** an element whose browser-side setPointerCapture refuses with the named DOMException @param {string} [name] */
function refusingElement(name) {
	/** @type {number[]} */
	const calls = [];
	// a function, as the real one is: vitest asks `instanceof Element` when it prints a failure
	const FakeElement = function () {};
	FakeElement.prototype.setPointerCapture = (/** @type {number} */ id) => {
		calls.push(id);
		if (name) throw new DOMException('No active pointer with the given id is found.', name);
	};
	vi.stubGlobal('Element', FakeElement);
	const el = /** @type {any} */ ({ ownerDocument: { pointerLockElement: null }, setPointerCapture() {} });
	return { el, calls };
}

describe('guardSetCapture', () => {
	afterEach(() => vi.unstubAllGlobals());
	for (const name of ['InvalidStateError', 'NotFoundError']) {
		it(`${name} from a capture is swallowed`, () => {
			const { el, calls } = refusingElement(name);
			guardSetCapture(el);
			expect(() => el.setPointerCapture(7301)).not.toThrow();
			expect(calls).toEqual([7301]);
		});
	}
	it('any other error is still thrown', () => {
		const { el } = refusingElement('SecurityError');
		guardSetCapture(el);
		expect(() => el.setPointerCapture(1)).toThrow(/No active pointer/);
	});
	it('a locked pointer is not captured; the cleanup takes the wrapper off', () => {
		const { el, calls } = refusingElement();
		const off = guardSetCapture(el);
		el.ownerDocument.pointerLockElement = {};
		el.setPointerCapture(1);
		expect(calls).toEqual([]);
		off();
		expect(Object.hasOwn(el, 'setPointerCapture')).toBe(false);
	});
});
