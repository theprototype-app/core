// boot-diet-196: the field clipboard's text forms are a lazy file. A person's own ask (a menu, Copy, Paste)
// that joins the silent warm-up must not stay silent when the warm-up fails: it loads again, aloud.
// @ts-nocheck: fake modules
import { describe, it, expect, vi, afterEach } from 'vitest';

afterEach(() => vi.doUnmock('../../src/lib/fieldClipboard.js'));

describe('fieldMenu: loading the clipboard text forms', () => {
	it('an ask that joined a failed silent warm-up loads again', async () => {
		vi.resetModules();
		let fetches = 0;
		vi.doMock('../../src/lib/fieldClipboard.js', () => {
			fetches++;
			if (fetches === 1) throw new Error('Failed to fetch dynamically imported module');
			return { keyOf: () => 'k' };
		});
		const { loadFieldClipboard } = await import('../../src/lib/fieldMenu.js');
		const warm = loadFieldClipboard(true); // pointer down: the silent warm-up
		const asked = loadFieldClipboard(); // the menu, right after
		await expect(warm).rejects.toBeTruthy();
		const forms = await asked;
		expect(typeof forms.keyOf).toBe('function');
		expect(fetches).toBe(2);
		expect(await loadFieldClipboard()).toBe(forms); // loaded once, kept
		expect(fetches).toBe(2);
	});

	it('a second silent warm-up joins the first and does not fetch again', async () => {
		vi.resetModules();
		let fetches = 0;
		vi.doMock('../../src/lib/fieldClipboard.js', () => {
			fetches++;
			return { keyOf: () => 'k' };
		});
		const { loadFieldClipboard } = await import('../../src/lib/fieldMenu.js');
		const [a, b, c] = await Promise.all([loadFieldClipboard(true), loadFieldClipboard(true), loadFieldClipboard()]);
		expect(a).toBe(b);
		expect(b).toBe(c);
		expect(fetches).toBe(1);
	});
});
