// 141.2: "Save scene" on a scene past V8's string limit is CAUGHT: the zip's stringify throws a
// RangeError (~512 MB of JSON), and saveSceneAsLevel shows the same too-large toast as every
// session save, returns null, and writes or replaces nothing.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
	toasts: /** @type {string[]} */ ([]),
	/** @type {any[]} */ added: [],
	/** @type {any} */ zipError: null
}));

vi.mock('../../src/stores/appStore', async (importOriginal) => ({
	.../** @type {any} */ (await importOriginal()),
	showToast: (/** @type {string} */ t) => h.toasts.push(t),
	showInfoToast: (/** @type {string} */ _id, /** @type {string} */ t) => h.toasts.push(t)
}));
vi.mock('../../src/lib/sessions', () => ({
	buildSessionPayload: (/** @type {string} */ name) => ({ name, objects: [{ n: 1 }], workspace: {} }),
	emptySessionPayload: () => ({ objects: [] }),
	exportSessionZip: async () => {
		if (h.zipError) throw h.zipError;
		return new Uint8Array([1, 2, 3]);
	},
	readSessionZip: async () => null,
	applySession: async () => true
}));
vi.mock('../../src/lib/explorer', async (importOriginal) => ({
	.../** @type {any} */ (await importOriginal()),
	loadExplorer: async () => {},
	addItemFromBytes: async (/** @type {any} */ _b, /** @type {string} */ name) => (h.added.push(name), null)
}));
vi.mock('../../src/lib/lockControl', () => ({ nameOf: (/** @type {string} */ id) => id }));
vi.mock('../../src/lib/gameIdentity.js', () => ({ ensureGameId: () => 'g1' }));
vi.mock('../../src/lib/objectPermissions', () => ({
	withoutLocalObjects: (/** @type {() => any} */ fn) => ({ result: fn(), excluded: 0 }),
	noteLocalObjectsExcluded: () => {}
}));

beforeEach(() => {
	h.toasts.length = 0;
	h.added.length = 0;
	h.zipError = null;
});

describe('saveSceneAsLevel past the size limit (141.2)', () => {
	it('a RangeError from the zip is caught: the too-large toast, null, nothing written', async () => {
		const { saveSceneAsLevel, currentLevel } = await import('../../src/lib/levels.js');
		const { TOO_LARGE_TOAST } = await import('../../src/lib/sessionSize.js');
		const { get } = await import('svelte/store');
		const before = get(currentLevel);
		h.zipError = new RangeError('Invalid string length');
		await expect(saveSceneAsLevel('Castle')).resolves.toBeNull();
		expect(h.toasts).toEqual([TOO_LARGE_TOAST]);
		expect(h.added).toEqual([]);
		expect(get(currentLevel)).toBe(before);
	});
	it('any other fault still throws (a bug, not a size)', async () => {
		const { saveSceneAsLevel } = await import('../../src/lib/levels.js');
		h.zipError = new TypeError('cyclic');
		await expect(saveSceneAsLevel('Castle')).rejects.toThrow(TypeError);
		expect(h.added).toEqual([]);
	});
	it('the session save shows the very same toast', async () => {
		const { TOO_LARGE_TOAST } = await import('../../src/lib/sessionSize.js');
		expect(TOO_LARGE_TOAST).toBe('Scene is too large to save as a session (>50 MB)');
	});
});
