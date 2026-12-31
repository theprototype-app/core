// @ts-nocheck
import { describe, it, expect, beforeEach } from 'vitest';
import { shapeOf, screenShape, setScreenVR, resetScreenShape, SHAPE_STEP_MS, viewFov } from '../../src/lib/screenShape.js';

const size = (w, h) => Object.assign(globalThis, { innerWidth: w, innerHeight: h });

describe('screen shape (2.11)', () => {
	beforeEach(() => resetScreenShape());

	it('gives the shape and a rounded aspect, never pixels', () => {
		expect(shapeOf(390, 844)).toEqual({ shape: 'upright', aspect: 0.45 });
		expect(shapeOf(844, 390)).toEqual({ shape: 'wide', aspect: 2.15 });
		expect(shapeOf(1920, 1080)).toEqual({ shape: 'wide', aspect: 1.8 });
		expect(shapeOf(1000, 1000).shape).toBe('wide');
		expect(shapeOf(390, 844, true)).toEqual({ shape: 'vr', aspect: 0 });
		expect(Object.keys(shapeOf(390, 844))).toEqual(['shape', 'aspect']);
	});

	it('two players with different screens read their own', () => {
		size(390, 844);
		expect(screenShape(1000).shape).toBe('upright');
		resetScreenShape();
		size(1920, 1080);
		expect(screenShape(1000).shape).toBe('wide');
	});

	it('changes at most every 250 ms, and a headset reads vr', () => {
		size(390, 844);
		const first = screenShape(1000);
		size(844, 390);
		expect(screenShape(1000 + SHAPE_STEP_MS - 1)).toBe(first);
		expect(screenShape(1000 + SHAPE_STEP_MS).shape).toBe('wide');
		setScreenVR(true);
		expect(screenShape(5000).shape).toBe('vr');
	});

	it('the upright angle applies only in Play on an upright screen; old cameras unchanged', () => {
		const spec = { fov: 50, uprightFov: 75 };
		expect(viewFov(spec, 'upright', true)).toBe(75);
		expect(viewFov(spec, 'upright', false)).toBe(50);
		expect(viewFov(spec, 'wide', true)).toBe(50);
		expect(viewFov(spec, 'vr', true)).toBe(50);
		expect(viewFov({ fov: 50 }, 'upright', true)).toBe(50);
		expect(viewFov({ fov: 50, uprightFov: 0 }, 'upright', true)).toBe(50);
	});
});
