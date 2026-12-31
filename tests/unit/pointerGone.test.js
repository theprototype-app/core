import { describe, it, expect } from 'vitest';
import { PerspectiveCamera } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { toastsUncaught } from '$lib/diagnostics.js';
import { ignoredMessage } from '$lib/errorReportCore.js';

const CHROME = "Failed to execute 'setPointerCapture' on 'Element': No active pointer with the given id is found.";
const FIREFOX = 'Element.setPointerCapture: Invalid pointer id';
const OTHER = "Failed to execute 'setPointerCapture' on 'Element': InvalidStateError";

describe('a press whose pointer is already gone', () => {
	it('is noise for the reports and the error card, in Chrome and Firefox words', () => {
		for (const message of [CHROME, `Uncaught NotFoundError: ${CHROME}`, FIREFOX]) {
			expect(ignoredMessage(message)).toBe(true);
			expect(toastsUncaught(message)).toBe(false);
		}
	});
	it('another setPointerCapture error still counts', () => {
		expect(ignoredMessage(OTHER)).toBe(false);
		expect(toastsUncaught(OTHER)).toBe(true);
	});

	// The throw must stay: OrbitControls captures BEFORE it remembers the pointer. A guard that swallows
	// NotFoundError leaves a gone pointer in the list, and every later one-finger drag counts as two.
	it('is not remembered by the real OrbitControls', () => {
		/** @type {Record<string, (event: any) => void>} */
		const listeners = {};
		let gone = true;
		const ownerDocument = { addEventListener() {}, removeEventListener() {} };
		const element = {
			style: {},
			ownerDocument,
			getRootNode: () => ownerDocument,
			addEventListener: (/** @type {string} */ type, /** @type {any} */ fn) => (listeners[type] = fn),
			removeEventListener() {},
			setPointerCapture() {
				if (gone) throw new DOMException(CHROME, 'NotFoundError');
			}
		};
		const controls = new OrbitControls(new PerspectiveCamera(), /** @type {any} */ (element));
		const down = (/** @type {number} */ pointerId) =>
			listeners.pointerdown({ pointerId, pointerType: 'touch', pageX: 10, pageY: 10 });
		expect(() => down(1)).toThrow(/No active pointer/);
		expect(/** @type {any} */ (controls)._pointers).toEqual([]);
		gone = false;
		down(2);
		expect(/** @type {any} */ (controls)._pointers).toHaveLength(1);
	});
});
