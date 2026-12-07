// moment-files-row (7 Dec 2026): A CLIP IS KEPT IN SAFARI PRIVATE BROWSING. A WebKit ephemeral session refuses a Blob or
// File in IndexedDB ("Error preparing Blob/File data to be stored in object store") and keeps an ArrayBuffer, so a moment
// or a recording read "Not kept in the Explorer (idb transaction failed)". The store below behaves like that session: it
// refuses any Blob. Counterfactual (base 98513b20c): the save writes a Blob, so rows 1-2 are red there.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { writable } from 'svelte/store';

/** the idb store: key -> value, refusing a Blob the way a WebKit ephemeral session does */
const store = new Map();
const isBlob = (/** @type {any} */ v) => typeof Blob !== 'undefined' && v instanceof Blob;
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (/** @type {string} */ k) => store.get(k),
	idbPut: async (/** @type {string} */ k, /** @type {any} */ v) => {
		if (isBlob(v) && !store.get('__allowBlob')) throw new Error('idb transaction failed');
		store.set(k, v);
	},
	idbDelete: async (/** @type {string} */ k) => void store.delete(k),
	idbKeys: async () => [...store.keys()]
}));
// the recorder's scene-side imports are not under test here
vi.mock('../../src/lib/cameraBookmarks', () => ({ bookmarks: writable([]) }));
vi.mock('../../src/lib/geometries.svelte.js', () => ({}));
vi.mock('../../src/stores/appStore.js', async (importOriginal) => ({
	...(/** @type {any} */ (await importOriginal())),
	showToast: () => {}
}));

const explorer = await import('../../src/lib/explorer.js');
const { saveToExplorer } = await import('../../src/lib/recording/recorder.js');

const clip = () => new Uint8Array(1000).map((_, i) => (i * 7 + 3) & 255);

beforeEach(() => store.clear());

describe('a moment / recording is kept where IndexedDB refuses a Blob', () => {
	it('1. saveToExplorer keeps the clip (no "Not kept in the Explorer")', async () => {
		const saved = await saveToExplorer(clip(), 'Moment 1.mp4', null, 'video/mp4', 'video');
		expect(saved.note).toMatch(/^Saved to Explorer/);
		expect(saved.itemId).toBeTruthy();
	});
	it('2. the stored value is the bytes as an ArrayBuffer with the type and name beside them', async () => {
		const saved = await saveToExplorer(clip(), 'Moment 2.gif', null, 'image/gif', 'image');
		const v = store.get('explorer:blob:' + saved.itemId);
		expect(isBlob(v)).toBe(false);
		expect(Object.prototype.toString.call(v?.bytes)).toBe('[object ArrayBuffer]');
		expect(v.bytes.byteLength).toBe(1000);
		expect(v.type).toBe('image/gif');
		expect(v.name).toBe('Moment 2.gif');
	});
	it('3. it reads back as a Blob of the same bytes and type', async () => {
		const saved = await saveToExplorer(clip(), 'Moment 3.mp4', null, 'video/mp4', 'video');
		const blob = await explorer.itemBlob(/** @type {string} */ (saved.itemId));
		expect(isBlob(blob)).toBe(true);
		expect(blob?.type).toBe('video/mp4');
		expect([...new Uint8Array(await /** @type {Blob} */ (blob).arrayBuffer())]).toEqual([...clip()]);
	});
	it('4. a Blob stored before this change still reads, as itself', async () => {
		const old = new Blob([clip()], { type: 'video/webm' });
		store.set('explorer:blob:old-1', old);
		expect(await explorer.itemBlob('old-1')).toBe(old);
		expect(await explorer.itemBlob('none')).toBe(null);
	});
	it('5. other library writes are unchanged: still a Blob (where the store takes one)', async () => {
		store.set('__allowBlob', true);
		const item = await explorer.addItemFromBytes(clip().buffer, 'notes.txt', null, { allowDuplicate: true, thumbnail: null });
		expect(isBlob(store.get('explorer:blob:' + item.id))).toBe(true);
	});
});
