// @ts-nocheck -- fixture test: a stubbed module
// The gizmo orientation's actions load at the first selection. A load that fails (no network) must not be kept:
// the next selection asks again.
import { it, expect, vi } from 'vitest';

const PATH = '../../src/lib/gizmo/orientationActions.js';
const { warmOrientation } = await import('../../src/lib/gizmo/orientationLazy.js');

it('a failed load is asked for again, a good one is kept', async () => {
	vi.doMock(PATH, () => {
		throw new TypeError('Failed to fetch');
	});
	await expect(warmOrientation()).rejects.toThrow();
	const start = vi.fn();
	vi.doMock(PATH, () => ({ startGizmoOrientation: start }));
	await expect(warmOrientation()).resolves.toBeTruthy();
	await warmOrientation();
	expect(start).toHaveBeenCalledTimes(1);
});
