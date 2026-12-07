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
	it('5. a library write where the store DOES take a Blob is bytes too (one shape everywhere)', async () => {
		store.set('__allowBlob', true);
		const item = await explorer.addItemFromBytes(clip().buffer, 'notes.txt', null, { allowDuplicate: true, thumbnail: null });
		const v = store.get('explorer:blob:' + item.id);
		expect(isBlob(v)).toBe(false);
		expect(v.bytes.byteLength).toBe(1000);
	});
});

// library-bytes-safari (7 Dec 2026): EVERY OTHER LIBRARY WRITE. A dropped or imported file, a peer pull, an edit saved
// back, a replaced file, an image version, a saved project's files and a mounted volume's buffered files all stored a
// Blob, so Safari Private Browsing refused them. Counterfactual (base e66d6ff3c): rows 5-10 are red there (the
// write throws "idb transaction failed" or stores a Blob); 11 and 13 have no function to call there (13 measured by hand at base: a 25 KB bytes value read as 43 bytes).
const versions = await import('../../src/lib/image/imageVersions.js');
/** bytes no earlier row wrote (the library dedupes by hash) @param {number} seed */
const fresh = (seed) => new Uint8Array(1000).map((_, i) => (i * 13 + seed) & 255);
const bytesOf = async (/** @type {Blob | null} */ b) => [...new Uint8Array(await /** @type {Blob} */ (b).arrayBuffer())];

describe('every library write is kept where IndexedDB refuses a Blob', () => {
	beforeEach(() => explorer.resetBlobProbeForTest?.()); // absent at base: the counterfactual reds are the writes'
	it('6. a dropped / imported file (importFiles, a File) is kept and reads back whole', async () => {
		const file = new File([fresh(11)], 'dropped.txt', { type: 'text/plain' });
		const [item] = await explorer.importFiles([file], null);
		expect(item?.id).toBeTruthy();
		const v = store.get('explorer:blob:' + item.id);
		expect(isBlob(v)).toBe(false);
		expect(v.name).toBe('dropped.txt');
		expect(await bytesOf(await explorer.itemBlob(item.id))).toEqual([...fresh(11)]);
	});
	it('7. a model import (a .glb, kind object) is kept with its type', async () => {
		const file = new File([fresh(12)], 'chair.glb', { type: 'model/gltf-binary' });
		const [item] = await explorer.importFiles([file], null);
		expect(item?.kind).toBe('object');
		const blob = await explorer.itemBlob(item.id);
		expect(blob?.type).toBe('model/gltf-binary');
		expect(blob?.size).toBe(1000);
	});
	it('8. a peer pull (addItemFromBytes with the shared id and sharedBy) is kept', async () => {
		const id = crypto.randomUUID();
		const item = await explorer.addItemFromBytes(fresh(13).buffer, 'from-peer.txt', null, {
			id,
			share: 'peer',
			sharedBy: { id: 'p1', name: 'Ana' },
			thumbnail: null
		});
		expect(item?.id).toBe(id);
		expect(isBlob(store.get('explorer:blob:' + id))).toBe(false);
		expect(await bytesOf(await explorer.itemBlob(id))).toEqual([...fresh(13)]);
	});
	it('9. text saved back (updateItemBytes) and new bytes in place (replaceItemBytes) are kept', async () => {
		const item = await explorer.addItemFromBytes(clip().buffer, 'edit.txt', null, { allowDuplicate: true, thumbnail: null });
		await explorer.updateItemBytes(item.id, 'hello');
		expect(await (await explorer.itemBlob(item.id))?.text()).toBe('hello');
		await explorer.replaceItemBytes(item.id, new TextEncoder().encode('again').buffer, { type: 'text/plain' });
		const v = store.get('explorer:blob:' + item.id);
		expect(isBlob(v)).toBe(false);
		expect(await (await explorer.itemBlob(item.id))?.text()).toBe('again');
	});
	it('10. an image version is kept, and an older Blob version still reads', async () => {
		const png = new Blob([clip()], { type: 'image/png' });
		const list = await versions.recordImageVersion('img-1', png, { hash: 'h1' });
		expect(list.length).toBe(1);
		const back = await versions.imageVersionBlob('img-1', 'h1');
		expect(back?.type).toBe('image/png');
		expect(await bytesOf(back)).toEqual([...clip()]);
		const old = new Blob([clip()], { type: 'image/png' });
		store.set('imgver:blob:img-1:h0', old);
		expect(await versions.imageVersionBlob('img-1', 'h0')).toBe(old);
	});
	it('11. blobsKept probes once: false where the store refuses a Blob, true where it keeps one, the probe key gone', async () => {
		expect(await explorer.blobsKept()).toBe(false);
		explorer.resetBlobProbeForTest();
		store.set('__allowBlob', true);
		expect(await explorer.blobsKept()).toBe(true);
		expect(store.has('tp:blobprobe')).toBe(false);
	});
	it('12. a project / volume row: packRowBlobs makes bytes only where Blobs are refused; unpackRowBlobs reads either', async () => {
		const rows = [{ name: 'a.png', hash: 'h', blob: new Blob([clip()], { type: 'image/png' }) }];
		const packed = /** @type {any[]} */ (await explorer.packRowBlobs(rows));
		expect(packed).not.toBe(rows);
		expect(isBlob(rows[0].blob)).toBe(true); // the live row is not written
		expect(isBlob(packed[0].blob)).toBe(false);
		expect(packed[0].blob.bytes.byteLength).toBe(1000);
		explorer.unpackRowBlobs(packed);
		expect(packed[0].blob.type).toBe('image/png');
		expect(await bytesOf(packed[0].blob)).toEqual([...clip()]);
		explorer.resetBlobProbeForTest(true);
		expect(await explorer.packRowBlobs(rows)).toBe(rows); // Chromium: the Blob rows as they were, no read
	});
	it('13. the storage-usage measure (storedValueBytes) counts the bytes shape by byteLength (an orphan, a project row), not as JSON', () => {
		expect(explorer.storedValueBytes(explorer.storedBytes(new ArrayBuffer(25_000), 'video/mp4', 'a.mp4'))).toBeGreaterThanOrEqual(25_000);
		expect(explorer.storedValueBytes(explorer.storedBytes(new ArrayBuffer(25_000), 'video/mp4', 'a.mp4'))).toBeLessThan(25_100);
		const payload = { name: 'p', library: { items: [{ name: 'x', blob: explorer.storedBytes(new ArrayBuffer(4000), '', 'x') }] } };
		expect(explorer.storedValueBytes(payload)).toBeGreaterThanOrEqual(4000);
		expect(explorer.storedValueBytes(new Blob([clip()]))).toBe(1000);
		expect(explorer.storedValueBytes({ a: 1 })).toBe(7);
		expect(explorer.storedValueBytes(new Uint8Array(300))).toBe(300);
	});
	it('14. (195-reds-fix) a typed array is kept as exactly its bytes and reads back as a file (addItemFromBytes(Uint8Array))', async () => {
		const whole = new Uint8Array([9, 8, 1, 2, 3, 7]);
		const view = whole.subarray(2, 5);
		const stored = explorer.storedBytes(view, 'audio/wav', 'tone.wav');
		expect(Object.prototype.toString.call(stored.bytes)).toBe('[object ArrayBuffer]');
		expect(await bytesOf(explorer.blobFromStored(stored))).toEqual([1, 2, 3]);
		// a view stored by a build before the fix still reads
		expect(await bytesOf(explorer.blobFromStored({ bytes: view, type: 'audio/wav', name: 'tone.wav' }))).toEqual([1, 2, 3]);
	});
});
