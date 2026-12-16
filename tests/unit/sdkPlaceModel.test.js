// api.placeModel: a module-made .glb goes through importGeneratedGlb (the dropped-.glb path:
// replicated, one undo entry, the budget ask). The bytes and the placement reach it intact.
import { describe, expect, test, vi } from 'vitest';

/** @type {{buffer: ArrayBuffer, opts: any}[]} */
const calls = [];
vi.mock('../../src/lib/fileHandler.svelte.js', () => ({
	importGeneratedGlb: (/** @type {ArrayBuffer} */ buffer, /** @type {any} */ opts) => {
		calls.push({ buffer, opts });
		return Promise.resolve('uuid-1');
	}
}));

const { sdkModels } = await import('../../src/lib/sdk/models.js');

function makeApi() {
	/** @type {Function[]} */
	const disposers = [];
	const api = sdkModels(/** @type {any} */ ({ moduleId: 'sculpt', onDispose: (/** @type {Function} */ fn) => disposers.push(fn) }));
	return { api, unload: () => disposers.forEach((fn) => fn()) };
}

describe('api.placeModel', () => {
	test('a Uint8Array view is passed as exactly its own bytes, with name and position', async () => {
		calls.length = 0;
		const backing = new Uint8Array([9, 9, 1, 2, 3, 9]);
		const { api } = makeApi();
		const uuid = await api.placeModel(backing.subarray(2, 5), { name: 'Part', at: [1, 2, 3] });
		expect(uuid).toBe('uuid-1');
		expect(calls).toHaveLength(1);
		expect([...new Uint8Array(calls[0].buffer)]).toEqual([1, 2, 3]);
		expect(calls[0].opts).toEqual({ name: 'Part', position: [1, 2, 3] });
	});

	test('a bad position is dropped and the name defaults to the module id', async () => {
		calls.length = 0;
		const { api } = makeApi();
		await api.placeModel(new ArrayBuffer(4), { at: [1, NaN, 3] });
		expect(calls[0].opts).toEqual({ name: 'sculpt', position: undefined });
	});

	test('anything but bytes, or a call after unload, is refused', async () => {
		calls.length = 0;
		const { api, unload } = makeApi();
		await expect(api.placeModel(/** @type {any} */ ('x.glb'))).rejects.toThrow(/bytes/);
		unload();
		await expect(api.placeModel(new ArrayBuffer(4))).rejects.toThrow(/unloaded/);
		expect(calls).toHaveLength(0);
	});
});
