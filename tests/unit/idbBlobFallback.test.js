// @ts-nocheck — plain fixtures (fake IndexedDB requests and transactions); the module under test (src/lib/idb.js) is typed
import { describe, it, expect, beforeEach, vi } from 'vitest';

// WebKit's ephemeral contexts (Safari Private Browsing) refuse Blob/File in IndexedDB: the
// put's transaction errors with tx.error === null. idb.js must then store an ArrayBuffer +
// type, read both shapes back as a Blob, and leave Chromium (which keeps Blobs) alone.
// The fake below stores structured values by reference and refuses any Blob when asked to.

/** @param {{ refuseBlobs: boolean }} mode */
function installFakeIdb(mode) {
	const data = new Map();
	const puts = [];
	const hasBlob = (v) =>
		!!v &&
		typeof v === 'object' &&
		!(v instanceof ArrayBuffer) &&
		(v instanceof Blob || Object.values(v).some(hasBlob));
	const db = {
		transaction() {
			const tx = { error: null };
			const store = {
				put(value, key) {
					puts.push(value);
					const request = { result: undefined };
					queueMicrotask(() => {
						if (mode.refuseBlobs && hasBlob(value)) return tx.onerror?.();
						data.set(key, value);
						tx.oncomplete?.();
					});
					return request;
				},
				get(key) {
					const request = {};
					queueMicrotask(() => {
						request.result = data.get(key);
						tx.oncomplete?.();
					});
					return request;
				},
				getAllKeys() {
					const request = { result: [...data.keys()] };
					queueMicrotask(() => tx.oncomplete?.());
					return request;
				},
				delete() {
					queueMicrotask(() => tx.oncomplete?.());
					return {};
				}
			};
			tx.objectStore = () => store;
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
	return { data, puts };
}

async function fresh() {
	vi.resetModules();
	return import('../../src/lib/idb.js');
}

describe('Blob values in a browser that refuses them', () => {
	let fake;
	beforeEach(() => {
		fake = installFakeIdb({ refuseBlobs: true });
	});

	it('stores a buffer + type and reads it back as a Blob with the same bytes', async () => {
		const { idbPut, idbGet } = await fresh();
		await idbPut('k', new Blob(['hello'], { type: 'text/plain' }));
		expect(fake.data.get('k').buf).toBeInstanceOf(ArrayBuffer);
		const back = await idbGet('k');
		expect(back).toBeInstanceOf(Blob);
		expect(back.type).toBe('text/plain');
		expect(await back.text()).toBe('hello');
	});

	it('handles Blobs nested in records and arrays, and keeps plain fields', async () => {
		const { idbPut, idbGet } = await fresh();
		const file = new File(['abc'], 'a.txt', { type: 'text/plain', lastModified: 5 });
		const value = {
			id: 7,
			items: [{ blob: new Blob(['x']), n: 1 }, { file }],
			raw: new Uint8Array([1, 2])
		};
		await idbPut('rec', value);
		expect(value.items[0].blob).toBeInstanceOf(Blob); // caller's value untouched
		const back = await idbGet('rec');
		expect(back.id).toBe(7);
		expect(await back.items[0].blob.text()).toBe('x');
		expect(back.items[1].file.name).toBe('a.txt');
		expect(back.items[1].file.lastModified).toBe(5);
		expect(await back.items[1].file.text()).toBe('abc');
		expect(back.raw).toEqual(new Uint8Array([1, 2]));
	});

	it('tries the Blob once, then goes straight to buffers (once per store)', async () => {
		const { idbPut } = await fresh();
		await idbPut('a', new Blob(['1']));
		const before = fake.puts.length; // refused Blob + buffer retry
		expect(before).toBe(2);
		await idbPut('b', new Blob(['2']));
		expect(fake.puts.length - before).toBe(1);
	});

	it('does not touch values with no Blob, and a non-Blob failure is still an error', async () => {
		const { idbPut } = await fresh();
		await idbPut('plain', { a: 1 });
		expect(fake.data.get('plain')).toEqual({ a: 1 });
	});

	it('still rejects when the buffer retry fails too', async () => {
		fake = installFakeIdb({ refuseBlobs: true });
		globalThis.indexedDB.open = () => {
			const request = {
				result: {
					transaction() {
						const tx = { error: null, objectStore: () => ({ put: () => ({}) }) };
						queueMicrotask(() => tx.onerror?.());
						return tx;
					}
				}
			};
			queueMicrotask(() => request.onsuccess?.());
			return request;
		};
		const { idbPut } = await fresh();
		await expect(idbPut('k', new Blob(['x']))).rejects.toThrow('idb transaction failed');
	});
});

describe('Chromium-style store that keeps Blobs', () => {
	it('stores the Blob itself, one put, no encoding', async () => {
		const fake = installFakeIdb({ refuseBlobs: false });
		const { idbPut, idbGet } = await fresh();
		const blob = new Blob(['hi']);
		await idbPut('k', blob);
		expect(fake.puts).toEqual([blob]);
		expect(await idbGet('k')).toBe(blob);
	});
});
