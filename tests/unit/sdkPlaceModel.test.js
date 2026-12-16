// api.placeModel: a module-made .glb goes through importGeneratedGlb (the dropped-.glb path:
// replicated, one undo entry, the budget ask). The bytes and the placement reach it intact.
import { describe, expect, test, vi } from 'vitest';

/** @type {{buffer: ArrayBuffer, opts: any}[]} */
const calls = [];
vi.mock('../../src/lib/fileHandler.svelte.js', () => ({
	importGeneratedGlb: (/** @type {ArrayBuffer} */ buffer, /** @type {any} */ opts) => {
		calls.push({ buffer, opts });
		return Promise.resolve('uuid-1');
	},
	parseGeneratedGlb: (/** @type {ArrayBuffer} */ buffer) => Promise.resolve({ type: 'Group', parsedFrom: buffer.byteLength })
}));
/** @type {any[]} */
const replaced = [];
vi.mock('../../src/lib/modelReplace.js', () => ({
	replaceModuleModel: (/** @type {any[]} */ ...args) => {
		replaced.push(args);
		return {};
	}
}));
/** the scene's objects by uuid (only what the slice reads: getObjectByProperty) @type {Map<string, any>} */
const scene = new Map();
vi.mock('../../src/stores/sceneStore', async (importOriginal) => {
	const { writable } = await import('svelte/store');
	return { .../** @type {any} */ (await importOriginal()), objectsGroup: writable({ getObjectByProperty: (/** @type {string} */ _k, /** @type {string} */ v) => scene.get(v) ?? null }) };
});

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
		expect(calls[0].opts).toEqual({ name: 'Part', position: [1, 2, 3], stamp: { moduleModel: { module: 'sculpt' } } });
	});

	test('a bad position is dropped and the name defaults to the module id', async () => {
		calls.length = 0;
		const { api } = makeApi();
		await api.placeModel(new ArrayBuffer(4), { at: [1, NaN, 3] });
		expect(calls[0].opts).toEqual({ name: 'sculpt', position: undefined, stamp: { moduleModel: { module: 'sculpt' } } });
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

describe('api.placeModel data + api.replaceModel + api.modelData (module-owned models)', () => {
	test('placeModel stamps the module and a copy of its data rows; non-JSON or > 16 KB data is refused', async () => {
		calls.length = 0;
		const { api } = makeApi();
		const data = { recipe: 'box' };
		await api.placeModel(new ArrayBuffer(4), { data });
		data.recipe = 'changed after';
		expect(calls[0].opts.stamp).toEqual({ moduleModel: { module: 'sculpt', data: { recipe: 'box' } } });
		await expect(api.placeModel(new ArrayBuffer(4), { data: { big: 'x'.repeat(17000) } })).rejects.toThrow(/16 KB/);
		const loop = /** @type {any} */ ({});
		loop.self = loop;
		await expect(api.placeModel(new ArrayBuffer(4), { data: loop })).rejects.toThrow(/plain JSON/);
		expect(calls).toHaveLength(1);
	});

	test('replaceModel rebuilds only an object THIS module placed, passing data, label and history', async () => {
		replaced.length = 0;
		scene.clear();
		scene.set('mine', { userData: { moduleModel: { module: 'sculpt', data: { recipe: 'box' } } } });
		scene.set('other', { userData: { moduleModel: { module: 'someone-else' } } });
		scene.set('plain', { userData: {} });
		const { api } = makeApi();
		await expect(api.replaceModel('mine', new Uint8Array([1, 2, 3]), { data: { recipe: 'cyl' }, history: false })).resolves.toBe('mine');
		expect(replaced).toHaveLength(1);
		const [moduleId, uuid, root, opts] = replaced[0];
		expect([moduleId, uuid, root.parsedFrom]).toEqual(['sculpt', 'mine', 3]);
		expect(opts).toEqual({ data: { recipe: 'cyl' }, label: undefined, history: false });
		await expect(api.replaceModel('other', new ArrayBuffer(4))).rejects.toThrow(/not placed by this module/);
		await expect(api.replaceModel('plain', new ArrayBuffer(4))).rejects.toThrow(/not placed by this module/);
		await expect(api.replaceModel('gone', new ArrayBuffer(4))).rejects.toThrow(/not placed by this module/);
		expect(replaced).toHaveLength(1);
	});

	test('modelData reads only its own rows, as a copy', () => {
		scene.clear();
		scene.set('mine', { userData: { moduleModel: { module: 'sculpt', data: { recipe: 'box' } } } });
		scene.set('other', { userData: { moduleModel: { module: 'x', data: { secret: 1 } } } });
		const { api } = makeApi();
		const got = api.modelData('mine');
		expect(got).toEqual({ recipe: 'box' });
		got.recipe = 'mutated';
		expect(scene.get('mine').userData.moduleModel.data.recipe).toBe('box');
		expect(api.modelData('other')).toBeNull();
		expect(api.modelData('gone')).toBeNull();
	});
});
