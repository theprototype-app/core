// @ts-nocheck: stubbed page globals
// 1.99.1 T99-5: a stale chunk reloads the page ONCE, only when the scene has nothing unsaved.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const toasts = [];
vi.mock('../../src/stores/appStore.js', () => ({
	showInfoToast: (id) => toasts.push(id),
	dismissToastById: () => {},
	pushNotification: () => {}
}));

let mod;
let store;
beforeEach(async () => {
	vi.resetModules();
	toasts.length = 0;
	store = new Map();
	vi.stubGlobal('sessionStorage', { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) });
	mod = await import('../../src/lib/chunkReload.js');
});
afterEach(() => vi.unstubAllGlobals());

describe('tryAutoReload', () => {
	it('clean scene: reloads once, no toast', () => {
		const reload = vi.fn();
		mod.setReloadGuard(() => false);
		expect(mod.tryAutoReload(reload)).toBe(true);
		expect(reload).toHaveBeenCalledTimes(1);
	});
	it('unsaved changes: no reload, the toast stays', () => {
		const reload = vi.fn();
		mod.setReloadGuard(() => true);
		expect(mod.tryAutoReload(reload)).toBe(false);
		expect(reload).not.toHaveBeenCalled();
		mod.noteStaleCode();
		expect(toasts).toEqual([mod.STALE_TOAST_ID]);
	});
	it('second time in the session: no reload, the toast shows', () => {
		const reload = vi.fn();
		mod.setReloadGuard(() => false);
		expect(mod.tryAutoReload(reload)).toBe(true);
		expect(mod.tryAutoReload(reload)).toBe(false);
		expect(reload).toHaveBeenCalledTimes(1);
		expect(store.get(mod.AUTO_RELOAD_KEY)).toBe('1');
	});
	it('no guard set: never reloads by itself', () => {
		const reload = vi.fn();
		expect(mod.tryAutoReload(reload)).toBe(false);
	});
});
