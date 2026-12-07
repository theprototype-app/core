// @ts-nocheck: stubbed page globals
// stale-tab-500: chunkReload.js takes over from the card static/boot-prefs.js shows before the app is up.
import { describe, it, expect, vi, afterEach } from 'vitest';

const toasts = [];
vi.mock('../../src/stores/appStore.js', () => ({
	showInfoToast: (id) => toasts.push(id),
	dismissToastById: () => {},
	pushNotification: () => {}
}));

async function install(card) {
	vi.resetModules();
	toasts.length = 0;
	vi.stubGlobal('window', { addEventListener() {} });
	vi.stubGlobal('document', { getElementById: (id) => (id === 'stale-boot' ? card : null) });
	(await import('../../src/lib/chunkReload.js')).installChunkReload();
}

afterEach(() => {
	vi.unstubAllGlobals();
	delete globalThis.__tpAppUp;
	delete globalThis.__tpImportRetry;
});

describe('installChunkReload and the boot card', () => {
	it('removes a card already shown and raises the notice instead', async () => {
		const card = { remove: vi.fn() };
		await install(card);
		expect(globalThis.__tpAppUp).toBe(true);
		expect(card.remove).toHaveBeenCalledOnce();
		expect(toasts).toEqual(['stale-code']);
	});
	it('says nothing on a normal boot', async () => {
		await install(null);
		expect(toasts).toEqual([]);
	});
});
