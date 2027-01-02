// @ts-nocheck: plain fixtures
// A brush in hand on touch (src/lib/brushTouch.js): the camera's own touch map while a brush is armed, and whose finger paints.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TOUCH, MOUSE, PerspectiveCamera } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { writable } from 'svelte/store';

const orbit = writable(null);
const handed = vi.fn();
vi.mock('../../src/lib/cameraPreview', () => ({ activeOrbit: { subscribe: (f) => orbit.subscribe(f) }, handOrbitPointers: (p) => handed(p) }));
const { holdBrushTouch, brushTouchHeld, brushFingers, brushPinchZoom } = await import('../../src/lib/brushTouch.js');

const own = () => ({ touches: { ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN }, mouseButtons: { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN } });
const touch = (pointerId, more = {}) => ({ pointerType: 'touch', pointerId, ...more });

describe('the camera while a brush is in hand', () => {
	it('one finger does nothing, two turn and zoom, and it is all put back', () => {
		const controls = own();
		const was = controls.touches;
		const mouse = controls.mouseButtons;
		orbit.set(controls);
		const a = holdBrushTouch();
		const b = holdBrushTouch();
		expect(brushTouchHeld()).toBe(true);
		expect(controls.touches).toEqual({ ONE: null, TWO: TOUCH.DOLLY_ROTATE });
		expect(controls.mouseButtons).toEqual({ LEFT: null, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE });
		a();
		a(); // twice is once
		expect(controls.touches.ONE).toBe(null);
		b();
		expect(controls.touches).toBe(was);
		expect(controls.mouseButtons).toBe(mouse);
		expect(brushTouchHeld()).toBe(false);
	});
	it('follows the controls when a camera preview swaps them', () => {
		const [one, two] = [own(), own()];
		orbit.set(one);
		const off = holdBrushTouch();
		orbit.set(two);
		expect(one.touches.ONE).toBe(TOUCH.ROTATE);
		expect(two.touches.ONE).toBe(null);
		orbit.set(null);
		expect(two.touches.ONE).toBe(TOUCH.ROTATE);
		off();
	});
});

describe('three\'s own controls with a brush in hand', () => {
	const start = () => {
		const listen = { addEventListener() {}, removeEventListener() {} };
		const el = { ...listen, style: {}, clientWidth: 400, clientHeight: 400, setPointerCapture() {}, releasePointerCapture() {}, getRootNode: () => listen, ownerDocument: listen };
		const camera = new PerspectiveCamera();
		camera.position.set(0, 0, 10);
		const controls = new OrbitControls(camera, el);
		orbit.set(controls);
		return { controls, camera, x: () => Math.abs(camera.position.x), far: () => camera.position.length() };
	};
	const finger = (id, x, y) => ({ pointerType: 'touch', pointerId: id, pageX: x, pageY: y, clientX: x, clientY: y });
	const spread = ({ controls }) => {
		controls._onPointerDown(finger(1, 150, 200));
		controls._onPointerDown(finger(2, 250, 200));
		controls._onPointerMove(finger(1, 150, 200));
		controls._onPointerMove(finger(2, 390, 200));
	};
	it('two fingers turn and do not zoom, unless the switch is on', () => {
		brushPinchZoom.set(false);
		const a = start();
		const off = holdBrushTouch();
		spread(a);
		expect(a.x()).toBeGreaterThan(0.5);
		expect(a.far()).toBeCloseTo(10, 5);
		off();
		brushPinchZoom.set(true);
		const b = start();
		const off2 = holdBrushTouch();
		spread(b);
		expect(b.x()).toBeGreaterThan(0.1);
		expect(b.far()).toBeLessThan(9.5);
		off2();
		brushPinchZoom.set(false);
		const c = start(); // the brush put away: a pinch zooms as ever
		spread(c);
		expect(c.far()).toBeLessThan(9.5);
	});
	it('a left drag does nothing, a right drag turns', () => {
		const mouse = (button, x) => ({ pointerType: 'mouse', pointerId: 1, button, clientX: x, clientY: 200, pageX: x, pageY: 200, preventDefault() {} });
		const a = start();
		const off = holdBrushTouch();
		for (const button of [0, 2]) {
			a.controls._onPointerDown(mouse(button, 100));
			a.controls._onPointerMove(mouse(-1, 180));
			a.controls._onPointerUp(mouse(button, 180));
			if (button === 0) expect(a.x()).toBe(0);
			else expect(a.x()).toBeGreaterThan(0.5);
			expect(a.controls.target.length()).toBe(0); // turned, not moved
		}
		off();
	});
});

describe('whose finger paints', () => {
	let cancel, f;
	beforeEach(() => {
		handed.mockClear();
		cancel = vi.fn();
		f = brushFingers(cancel);
	});
	it('a second finger drops the stroke and both go to the camera, each where it is now', () => {
		expect(f.press(touch(1, { x: 0 }))).toBe(true);
		f.own(touch(1));
		f.track(touch(1, { x: 9 }));
		expect(f.press(touch(2))).toBe(false);
		expect(cancel).toHaveBeenCalledTimes(1);
		expect(handed.mock.calls[0][0]).toEqual([touch(1, { x: 9 }), touch(2)]);
		expect(f.viewing()).toBe(true);
		// the finger left over does not paint, and a new second one is the camera's again
		f.lift(touch(2));
		expect(f.press(touch(3))).toBe(false);
		f.lift(touch(1));
		f.lift(touch(3));
		expect(f.viewing()).toBe(false);
		expect(f.press(touch(4))).toBe(true);
	});
	it('a palm under a pen neither paints nor moves the camera', () => {
		const pen = { pointerType: 'pen', pointerId: 7 };
		expect(f.press(pen)).toBe(true);
		f.own(pen);
		expect(f.press(touch(1))).toBe(false);
		expect(f.foreign(touch(1))).toBe(true);
		expect(f.foreign(pen)).toBe(false);
		expect(cancel).not.toHaveBeenCalled();
		expect(handed).not.toHaveBeenCalled();
	});
	it('after a two-finger turn a pen paints on, a resting palm or not', () => {
		f.press(touch(1));
		f.press(touch(2));
		f.lift(touch(1));
		f.lift(touch(2));
		const pen = { pointerType: 'pen', pointerId: 7 };
		f.press(pen);
		f.own(pen);
		f.press(touch(3));
		expect(f.viewing()).toBe(false);
	});
	it('a lift nobody heard of does not leave the brush dead', () => {
		f.press(touch(1, { isPrimary: true }));
		expect(f.press(touch(2, { isPrimary: true }))).toBe(true);
		expect(handed).not.toHaveBeenCalled();
	});
	it('a mouse is never held back', () => {
		f.press(touch(1));
		expect(f.press({ pointerType: 'mouse', pointerId: 5 })).toBe(true);
		f.own({ pointerType: 'mouse', pointerId: 5 });
		expect(f.foreign({ pointerType: 'mouse', pointerId: 6 })).toBe(false);
	});
});
