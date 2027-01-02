// Slider touch rule (owner pick 19 Dec): sideways drag moves, vertical swipe changes nothing,
// a tap sets the value on release. Pure classifier + the window-level gate over a fake window.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { classifyTouch, valueAtX, installTouchSlider } from '../../src/lib/touchSlider.js';

describe('classifyTouch', () => {
	it('is a possible tap until it moves past the slop', () => {
		expect(classifyTouch(0, 0)).toBe('pending');
		expect(classifyTouch(5, -5)).toBe('pending');
		expect(classifyTouch(-6, 0)).toBe('pending');
	});
	it('horizontal first is sideways, vertical first is vertical', () => {
		expect(classifyTouch(8, 2)).toBe('sideways');
		expect(classifyTouch(-9, 3)).toBe('sideways');
		expect(classifyTouch(2, 8)).toBe('vertical');
		expect(classifyTouch(1, -20)).toBe('vertical');
	});
});

describe('valueAtX', () => {
	it('maps the track to the range and clamps the ends', () => {
		expect(valueAtX(100, 100, 200, 0, 100)).toBe(0);
		expect(valueAtX(300, 100, 200, 0, 100)).toBe(100);
		expect(valueAtX(200, 100, 200, 0, 100)).toBeCloseTo(50, 5);
		expect(valueAtX(0, 100, 200, 0, 100)).toBe(0);
	});
});

/** a fake window + range input: enough of the DOM for the gate */
function rig() {
	/** @type {Record<string, Function[]>} */
	const handlers = {};
	const win = {
		addEventListener: (/** @type {string} */ t, /** @type {Function} */ f) => (handlers[t] ||= []).push(f),
		removeEventListener: (/** @type {string} */ t, /** @type {Function} */ f) => (handlers[t] = (handlers[t] || []).filter((h) => h !== f))
	};
	/** @type {string[]} */
	const seen = [];
	const el = {
		tagName: 'INPUT',
		type: 'range',
		disabled: false,
		min: '0',
		max: '100',
		_v: '50',
		get value() {
			return this._v;
		},
		set value(v) {
			this._v = String(Math.round(Number(v)));
		},
		getBoundingClientRect: () => ({ left: 0, width: 216 }),
		setPointerCapture() {},
		/** @param {any} ev */
		dispatchEvent(ev) {
			fire(ev.type, ev);
			return true;
		}
	};
	/** @param {string} type @param {any} ev */
	function fire(type, ev) {
		const e = Object.assign({ type, target: el, stopped: false, stopImmediatePropagation() { this.stopped = true; }, cancelable: true, prevented: false, preventDefault() { this.prevented = true; } }, ev);
		for (const h of handlers[type] || []) h(e);
		if (!e.stopped && (type === 'input' || type === 'change')) seen.push(type + ':' + el.value);
		return e;
	}
	const touch = (/** @type {string} */ type, x = 0, y = 0) => fire(type, { pointerType: 'touch', isPrimary: true, pointerId: 1, clientX: x, clientY: y });
	return { win, el, fire, touch, seen };
}

describe('installTouchSlider gate', () => {
	/** @type {ReturnType<typeof rig>} */ let r;
	/** @type {() => void} */ let off;
	beforeEach(() => {
		r = rig();
		off = installTouchSlider(/** @type {any} */ (r.win));
	});
	afterEach(() => off());

	it('a tap changes nothing on touchdown and sets the value on release', () => {
		r.touch('pointerdown', 108, 10);
		r.el._v = '30'; // the browser's own touchdown value change
		r.fire('input', {});
		expect(r.el.value).toBe('50');
		expect(r.seen).toEqual([]);
		r.touch('pointerup', 108, 10);
		expect(r.el.value).toBe('50'); // x 108 of 216 = the middle
		r.touch('pointerdown', 190, 10);
		expect(r.seen).toEqual([]);
		r.touch('pointerup', 190, 10);
		expect(r.seen).toEqual(['input:91', 'change:91']);
	});

	it('a vertical swipe changes nothing, even if the browser moved the value', () => {
		r.touch('pointerdown', 60, 10);
		r.el._v = '20';
		r.fire('input', {});
		r.touch('pointermove', 62, 40);
		r.touch('pointermove', 63, 90);
		r.touch('pointercancel');
		expect(r.el.value).toBe('50');
		expect(r.seen).toEqual([]);
	});

	it('a sideways drag moves it and ends with one change', () => {
		r.touch('pointerdown', 108, 10);
		r.touch('pointermove', 120, 12);
		r.touch('pointermove', 160, 12);
		r.touch('pointerup', 160, 12);
		expect(r.seen[0]).toMatch(/^input:/);
		expect(r.seen.at(-1)).toBe('change:' + r.el.value);
		expect(Number(r.el.value)).toBeGreaterThan(60);
	});

	it('the browser tap after a touch is undone; mouse and keyboard pass through', () => {
		r.touch('pointerdown', 190, 10);
		r.touch('pointerup', 190, 10);
		r.seen.length = 0;
		r.el._v = '5';
		r.fire('input', {}); // the emulated mouse tap
		expect(r.el.value).toBe('91');
		expect(r.seen).toEqual([]);
		const mouse = r.fire('pointerdown', { pointerType: 'mouse', isPrimary: true, pointerId: 2, clientX: 10, clientY: 10 });
		expect(mouse.stopped).toBe(false);
	});
});
