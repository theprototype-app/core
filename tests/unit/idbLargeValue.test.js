// @ts-nocheck — a fake store that refuses a large value the way Chrome does
import { describe, it, expect, beforeEach, vi } from 'vitest';

// Chrome refuses one value past about 127 MB: `put` THROWS "The serialized keys and/or value are too large". A Blob is
// kept beside the value and does not count. The fake counts every character outside a Blob.
const LIMIT = 3 * 1024 * 1024;
const sizeOf = (v) => {
	if (v instanceof Blob) return 0;
	if (typeof v === 'string') return v.length;
	if (v && typeof v === 'object') return Object.values(v).reduce((n, x) => n + sizeOf(x), 0);
	return 8;
};

let data;
let puts;
beforeEach(() => {
	data = new Map();
	puts = 0;
	const db = {
		transaction() {
			const tx = { error: null };
			tx.objectStore = () => ({
				put(value, key) {
					puts++;
					if (sizeOf(value) > LIMIT) throw Object.assign(new Error('The serialized keys and/or value are too large (size=9, max=3).'), { name: 'UnknownError' });
					data.set(key, value);
					queueMicrotask(() => tx.oncomplete?.());
					return {};
				},
				get(key) {
					const request = { result: data.get(key) };
					queueMicrotask(() => tx.oncomplete?.());
					return request;
				}
			});
			return tx;
		},
		close() {}
	};
	globalThis.indexedDB = {
		open() {
			const request = { result: db };
			queueMicrotask(() => request.onsuccess?.());
			return request;
		}
	};
});
const fresh = () => (vi.resetModules(), import('../../src/lib/idb.js'));
const scene = () => ({ id: 'a', name: 'Camp', count: 2, objects: [{ x: 'a'.repeat(2.5e6), n: [1.5, -2, 0.1] }], post: null, note: 'b'.repeat(2e6), gone: undefined });

describe('a value larger than the browser takes as one', () => {
	it('is stored in parts and read back the same', async () => {
		const { idbPut, idbGet } = await fresh();
		const value = scene();
		await idbPut('session:a', value);
		expect(value.objects[0].n).toEqual([1.5, -2, 0.1]); // the caller's value is untouched
		expect(data.get('session:a').name).toBe('Camp'); // small fields stay readable
		expect(await idbGet('session:a')).toEqual(scene());
	});

	it('keeps files in it as files', async () => {
		const { idbPut, idbGet } = await fresh();
		await idbPut('s', { ...scene(), library: { items: [{ blob: new Blob(['hello']) }] } });
		const back = await idbGet('s');
		expect(await back.library.items[0].blob.text()).toBe('hello');
		expect(back.objects[0].x.length).toBe(2.5e6);
	});

	it('a value that fits is written once, as it is', async () => {
		const { idbPut } = await fresh();
		const small = { a: 1 };
		await idbPut('k', small);
		expect(puts).toBe(1);
		expect(data.get('k')).toBe(small);
	});

	it('what JSON would change is refused, never stored damaged', async () => {
		const { idbPut } = await fresh();
		await expect(idbPut('k', { objects: ['a'.repeat(4e6), NaN] })).rejects.toThrow('too large');
		await expect(idbPut('k', { objects: ['a'.repeat(4e6), new Map()] })).rejects.toThrow('too large');
		expect(data.has('k')).toBe(false);
	});

	it('a full disk is still a full disk', async () => {
		const { isValueTooLarge } = await fresh();
		expect(isValueTooLarge(new DOMException('The value is too large for the quota', 'QuotaExceededError'))).toBe(false);
	});
});

describe('the words', () => {
	it('name the size when the browser refused the value, and never blame the file', async () => {
		const { cannotOpenText, stoppedOpeningText } = await import('../../src/lib/sessionSize.js');
		const error = new Error('The serialized keys and/or value are too large (size=206455361, max=133169152).');
		expect(cannotOpenText('camp.tpscene', error)).toContain('too big for this browser');
		expect(stoppedOpeningText('camp.tpscene', error)).toContain('too big for this browser');
		expect(stoppedOpeningText('camp.tpscene', new Error('x'))).not.toContain('too big');
	});
});
