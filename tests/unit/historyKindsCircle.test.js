// @ts-nocheck
// A module that registers its undo kind in its body may run while history.js is only half loaded: history's
// own subtree reaches back to it (a circle through lazy imports). After vi.resetModules the runner knows that
// circle from the first load and hands the half loaded history.js to the next importer, which must still
// register instead of dying on history's "before initialization".
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../src/lib/geometries.svelte.js', () => ({}));

const load = (name) => import(`../../src/lib/${name}.js`).then(() => '', (e) => String(e?.message));

describe('undo registries while history.js is half loaded', () => {
	it('a second load of the app graph registers its kinds', async () => {
		globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0, clear() {} };
		globalThis.window = new EventTarget();
		globalThis.$state = (v) => v;
		await Promise.all([load('history'), load('joints')]);
		vi.resetModules();
		delete globalThis.$state;
		const errors = [await load('history'), await load('joints')];
		await vi.dynamicImportSettled();
		expect(errors.join(' ')).not.toMatch(/before initialization/);
	}, 60000);
});
