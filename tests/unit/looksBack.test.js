// A reader of the live looks (the texture bake of an export) waits while a save has them off the objects.
import { describe, expect, it } from 'vitest';
import { looksBack, registerParkHook, runLookParks } from '../../src/lib/parkHooks.js';

describe('looksBack', () => {
	it('waits until every save has put the looks back', async () => {
		const mesh = { light: true };
		registerParkHook(() => {
			mesh.light = false;
			return () => (mesh.light = true);
		});
		const first = runLookParks();
		const second = runLookParks();
		let seen = null;
		const read = looksBack().then(() => (seen = mesh.light));
		await new Promise((r) => setTimeout(r, 20));
		first();
		await new Promise((r) => setTimeout(r, 20));
		expect(seen).toBe(null);
		second();
		await read;
		expect(seen).toBe(true);
	});

	it('goes on at once when nothing is saved, and does not wait for ever', async () => {
		await looksBack();
		const back = runLookParks();
		const t = Date.now();
		await looksBack(60);
		expect(Date.now() - t).toBeGreaterThanOrEqual(50);
		back();
	});
});
