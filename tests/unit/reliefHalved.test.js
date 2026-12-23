import { describe, it, expect, vi } from 'vitest';
vi.mock('../../src/lib/materialsHandler', () => ({}));
vi.mock('../../src/lib/materialMaps', () => ({ DEPTH_START: 0.03 }));
vi.mock('../../src/lib/history', () => ({}));
vi.mock('../../src/lib/wireBatch', () => ({}));
vi.mock('../../src/lib/objectPermissions', () => ({}));
vi.mock('../../src/lib/ai/lockNote.js', () => ({}));
vi.mock('../../src/lib/relief/reliefRuntime.js', () => ({}));
vi.mock('../../src/stores/sceneStore', () => ({ objectsGroup: { subscribe: () => () => {} } }));
import { halved } from '../../src/lib/relief/reliefActions.js';

describe('halved', () => {
	it('each pixel is the mean of its four, channel by channel', () => {
		const px = new Uint8ClampedArray(4 * 4 * 4);
		for (let i = 0; i < 16; i++) px.set([i, 100, i % 2 ? 200 : 0, 255], i * 4);
		const out = halved(px, 4);
		expect(out.length).toBe(16);
		expect([...out.slice(0, 4)]).toEqual([2, 100, 100, 255]); // 0 1 4 5 -> 2.5, rounded to even
		expect([...out.slice(12)]).toEqual([12, 100, 100, 255]); // 10 11 14 15 -> 12.5
	});
});
