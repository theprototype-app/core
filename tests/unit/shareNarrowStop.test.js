// SHARING CHANGES APPLY TO SENDS ALREADY RUNNING. When what a host shares gets narrower, a send that
// the new sharing no longer allows ends at once: a running one (even one waiting on a full send
// buffer), a queued one, and the receiver drops what came so far and reads "Stopped by the host".
// Sends to a peer that still has access carry on. The real assetShare send/receive paths over a fake
// transport.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { writable, get } from 'svelte/store';
import { createHash } from 'node:crypto';

/** the host's files, by hash @type {Map<string, {id: string, hash: string, name: string, kind: string, bytes: Uint8Array}>} */
const held = new Map();
/** what landed in the receiver's "Library" @type {string[]} */
const landed = [];

vi.mock('../../src/stores/appStore.js', () => ({ peers: writable(null), showToast: () => {}, userdata: writable([]) }));
vi.mock('../../src/lib/explorer.js', () => ({
	explorerFolders: writable([]),
	explorerItems: writable([]),
	itemBlob: async (/** @type {string} */ id) => {
		const f = [...held.values()].find((x) => x.id === id);
		return f ? new Blob([/** @type {any} */ (f.bytes)]) : null;
	},
	itemByHash: (/** @type {string} */ hash) => {
		const f = held.get(hash);
		return f ? { id: f.id, hash: f.hash, name: f.name, kind: f.kind } : null;
	},
	itemById: () => null,
	addItemFromBytes: async (/** @type {ArrayBuffer} */ _buf, /** @type {string} */ name) => {
		landed.push(name);
		return { id: 'x' };
	},
	replaceItemBytes: async () => {},
	maxItemBytes: () => 25 * 1024 * 1024,
	hashBytes: async (/** @type {ArrayBuffer} */ buf) => createHash('sha256').update(new Uint8Array(buf)).digest('hex')
}));
vi.mock('../../src/lib/projectManifest.js', () => ({ projectManifest: writable({ items: [] }), isSyntheticId: () => false, itemRowLive: () => true }));
vi.mock('../../src/lib/idb.js', () => ({ idbGet: async () => null, idbPut: async () => {} }));
/** peers standing in another scene than ours (a pushed file is scene content) @type {Set<string>} */
const away = new Set();
const rooms = writable({});
vi.mock('../../src/lib/peerScenes.js', () => ({ peerScenes: rooms, sameRoomOrUnknown: (/** @type {string} */ id) => !away.has(id) }));
vi.mock('../../src/lib/levels.js', () => ({ currentLevel: writable(null) }));

const { peers } = await import('../../src/stores/appStore.js');
const share = await import('../../src/lib/assetShare.js');
const { transfers } = await import('../../src/lib/transferLedger.js');

/** @param {number} chunks @param {number} seed */
function file(chunks, seed) {
	const bytes = new Uint8Array(chunks * share.CHUNK_BYTES - 7).map((_, i) => (i * 31 + seed) & 255);
	const hash = createHash('sha256').update(bytes).digest('hex');
	return { id: 'id-' + seed, hash, name: 'f' + seed + '.bin', kind: 'model', bytes };
}
/** a guest's link as the host sees it: what went out, and a send buffer the test can fill
 * @param {string} id */
function guestConn(id) {
	/** @type {any[]} */
	const got = [];
	const conn = { open: true, peer: id, dataChannel: { bufferedAmount: 0 }, send: (/** @type {any} */ m) => got.push(m) };
	return { conn, got };
}
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
/** wait for a condition, up to `ms` @param {() => boolean} fn @param {number} ms */
async function until(fn, ms) {
	const t0 = Date.now();
	while (!fn() && Date.now() - t0 < ms) await tick(5);
	return fn();
}
const outRow = (/** @type {string} */ hash, /** @type {string} */ peer) =>
	get(transfers).filter((t) => t.hash === hash && t.dir === 'out' && t.peer === peer).at(-1);
const stoppedMsg = (/** @type {any[]} */ got, /** @type {string} */ hash) => got.filter((m) => m.type === 'assetmissing' && m.hash === hash && m.stopped === true);
const recheck = () => /** @type {any} */ (share).recheckSends?.();

beforeEach(() => {
	held.clear();
	landed.length = 0;
	away.clear();
});

describe('the host narrows its sharing while a send runs', () => {
	it('a running send waiting on a full buffer ends at once, and the guest is told', async () => {
		const f = file(6, 1);
		held.set(f.hash, f);
		const g = guestConn('g1');
		peers.set(/** @type {any} */ ({ peer: { id: 'host' }, connections: { g1: g.conn } }));
		let allowed = true;
		// the guest reads slowly: the buffer is full, so the sender waits before its next slice
		g.conn.dataChannel.bufferedAmount = 64 * 1024 * 1024;
		await share.answerAssetRequest('g1', { hash: f.hash }, { allow: () => allowed });
		expect(await until(() => g.got.some((m) => m.type === 'assetstart'), 2000)).toBe(true);
		await tick(60);
		expect(outRow(f.hash, 'g1')?.state).toBe('active');
		const chunksBefore = g.got.filter((m) => m.type === 'assetchunk').length;
		allowed = false; // the host set its share scope to None
		recheck();
		expect(stoppedMsg(g.got, f.hash)).toHaveLength(1);
		expect(await until(() => outRow(f.hash, 'g1')?.state === 'failed', 500)).toBe(true);
		// the buffer drains, and still not one more slice leaves
		g.conn.dataChannel.bufferedAmount = 0;
		await tick(80);
		expect(g.got.filter((m) => m.type === 'assetchunk').length).toBe(chunksBefore);
		expect(stoppedMsg(g.got, f.hash)).toHaveLength(1);
	});

	it('a queued send is dropped and its guest told; a guest who still has access gets the whole file', async () => {
		const files = [file(3, 2), file(3, 3), file(3, 4)];
		for (const f of files) held.set(f.hash, f);
		const lost = guestConn('lost');
		const kept = guestConn('kept');
		peers.set(/** @type {any} */ ({ peer: { id: 'host' }, connections: { lost: lost.conn, kept: kept.conn } }));
		let lostAllowed = true;
		// two running to `lost` (its per-peer limit, both held at a full buffer) and a third queued
		lost.conn.dataChannel.bufferedAmount = 64 * 1024 * 1024;
		for (const f of files) await share.answerAssetRequest('lost', { hash: f.hash }, { allow: () => lostAllowed });
		await tick(30);
		expect(lost.got.filter((m) => m.type === 'assetstart')).toHaveLength(2);
		// the guest that keeps access is mid-file too
		kept.conn.dataChannel.bufferedAmount = 64 * 1024 * 1024;
		await share.answerAssetRequest('kept', { hash: files[0].hash }, { allow: () => true });
		await tick(30);
		lostAllowed = false; // that one person lost access
		recheck();
		for (const f of files) expect(stoppedMsg(lost.got, f.hash)).toHaveLength(1);
		expect(kept.got.filter((m) => m.type === 'assetmissing')).toHaveLength(0);
		lost.conn.dataChannel.bufferedAmount = 0;
		kept.conn.dataChannel.bufferedAmount = 0;
		expect(await until(() => outRow(files[0].hash, 'kept')?.state === 'done', 2000)).toBe(true);
		expect(kept.got.filter((m) => m.type === 'assetchunk')).toHaveLength(3);
		// the queued third file never started to the guest who lost access
		expect(lost.got.filter((m) => m.type === 'assetstart' && m.hash === files[2].hash)).toHaveLength(0);
	});
});

describe('a change no store watch saw, and asking again', () => {
	it('a send behind a full buffer asks the sharing again by itself and ends within a second', async () => {
		const f = file(4, 7);
		held.set(f.hash, f);
		const g = guestConn('g2');
		peers.set(/** @type {any} */ ({ peer: { id: 'host' }, connections: { g2: g.conn } }));
		let allowed = true;
		g.conn.dataChannel.bufferedAmount = 64 * 1024 * 1024;
		await share.answerAssetRequest('g2', { hash: f.hash }, { allow: () => allowed });
		expect(await until(() => g.got.some((m) => m.type === 'assetstart'), 2000)).toBe(true);
		allowed = false; // no recheck: the send's own wait notices
		expect(await until(() => stoppedMsg(g.got, f.hash).length === 1, 1000)).toBe(true);
		expect(await until(() => outRow(f.hash, 'g2')?.state === 'failed', 500)).toBe(true);
	});

	it('asked again while a stopped send winds down, the file is sent once the stop settles', async () => {
		const f = file(3, 8);
		held.set(f.hash, f);
		const g = guestConn('g3');
		peers.set(/** @type {any} */ ({ peer: { id: 'host' }, connections: { g3: g.conn } }));
		let allowed = true;
		g.conn.dataChannel.bufferedAmount = 64 * 1024 * 1024;
		await share.answerAssetRequest('g3', { hash: f.hash }, { allow: () => allowed });
		expect(await until(() => g.got.some((m) => m.type === 'assetstart'), 2000)).toBe(true);
		allowed = false;
		recheck();
		allowed = true; // the host widened its sharing again at once, and the guest asks again
		const again = share.answerAssetRequest('g3', { hash: f.hash }, { allow: () => allowed });
		g.conn.dataChannel.bufferedAmount = 0;
		await again;
		expect(await until(() => outRow(f.hash, 'g3')?.state === 'done', 2000)).toBe(true);
		expect(g.got.filter((m) => m.type === 'assetstart')).toHaveLength(2);
	});
});

describe('pushed scene files', () => {
	it('go only to peers in our scene, and stop when a peer leaves it mid push', async () => {
		const f = file(5, 9);
		held.set(f.hash, f);
		const leaves = guestConn('leaves');
		const stays = guestConn('stays');
		const elsewhere = guestConn('elsewhere');
		peers.set(/** @type {any} */ ({ peer: { id: 'host' }, connections: { leaves: leaves.conn, stays: stays.conn, elsewhere: elsewhere.conn } }));
		away.add('elsewhere');
		leaves.conn.dataChannel.bufferedAmount = 64 * 1024 * 1024;
		const push = share.sendAsset(f.hash);
		expect(await until(() => leaves.got.some((m) => m.type === 'assetstart'), 2000)).toBe(true);
		away.add('leaves'); // that guest went to another scene
		rooms.set({ leaves: { scene: 'other' } });
		expect(stoppedMsg(leaves.got, f.hash)).toHaveLength(1);
		leaves.conn.dataChannel.bufferedAmount = 0;
		await push;
		expect(outRow(f.hash, 'leaves')?.state).toBe('failed');
		expect(leaves.got.filter((m) => m.type === 'assetchunk').length).toBeLessThan(5);
		expect(stays.got.filter((m) => m.type === 'assetchunk')).toHaveLength(5);
		expect(outRow(f.hash, 'stays')?.state).toBe('done');
		// a peer standing elsewhere from the start gets nothing at all
		expect(elsewhere.got).toHaveLength(0);
	});

	it('a peer that is not in our scene when a slice is due gets no more slices', async () => {
		const f = file(4, 10);
		held.set(f.hash, f);
		const g = guestConn('slow');
		peers.set(/** @type {any} */ ({ peer: { id: 'host' }, connections: { slow: g.conn } }));
		g.conn.dataChannel.bufferedAmount = 64 * 1024 * 1024;
		const push = share.sendAsset(f.hash);
		expect(await until(() => g.got.some((m) => m.type === 'assetstart'), 2000)).toBe(true);
		away.add('slow'); // no room store change seen: the per-slice / wait check catches it
		await push;
		expect(stoppedMsg(g.got, f.hash)).toHaveLength(1);
		expect(g.got.filter((m) => m.type === 'assetchunk')).toHaveLength(0);
	});
});

describe('the guest whose pull the host stopped', () => {
	const HOST = 'the-host';
	/** @type {any[]} */
	let toHost = [];
	beforeEach(() => {
		toHost = [];
		peers.set(/** @type {any} */ ({ peer: { id: 'me' }, connections: { [HOST]: { open: true, peer: HOST, send: (/** @type {any} */ m) => toHost.push(m) } } }));
	});
	/** @param {ReturnType<typeof file>} f */
	const announce = (f, from = HOST) =>
		share.applyAssetStart({ hash: f.hash, name: f.name, size: f.bytes.byteLength, chunks: Math.ceil(f.bytes.byteLength / share.CHUNK_BYTES) }, from);
	/** @param {ReturnType<typeof file>} f @param {number} seq */
	const chunk = (f, seq) => share.applyAssetChunk({ hash: f.hash, seq, buffer: f.bytes.slice(seq * share.CHUNK_BYTES, (seq + 1) * share.CHUNK_BYTES) });
	const inRow = (/** @type {string} */ hash) => get(transfers).filter((t) => t.hash === hash && t.dir === 'in').at(-1);

	it('drops the partial file and reads "Stopped by the host"', async () => {
		const f = file(3, 5);
		const pull = share.pullVolumeBytes(HOST, f.hash, { name: f.name, size: f.bytes.byteLength });
		expect(toHost.map((m) => m.type)).toEqual(['volget']);
		announce(f);
		await chunk(f, 0);
		share.applyAssetMissing(HOST, { hash: f.hash, stopped: true });
		expect(await pull).toBe(null);
		expect(inRow(f.hash)?.error).toBe('Stopped by the host');
		// slices already on the wire find nothing to finish
		await chunk(f, 1);
		await chunk(f, 2);
		expect(landed).toHaveLength(0);
		expect(/** @type {any} */ (share).takeStoppedByHost?.(f.hash)).toBe(true);
		// a stop is not "gone": asked again later (the host widened its sharing), it comes
		const again = share.pullVolumeBytes(HOST, f.hash, { name: f.name, size: f.bytes.byteLength });
		announce(f);
		for (let s = 0; s < 3; s++) await chunk(f, s);
		expect((await again)?.byteLength).toBe(f.bytes.byteLength);
	});

	it('a third peer cannot stop the transfer of another peer', async () => {
		const f = file(3, 6);
		const pull = share.pullVolumeBytes(HOST, f.hash, { name: f.name, size: f.bytes.byteLength });
		announce(f);
		await chunk(f, 0);
		share.applyAssetMissing('somebody-else', { hash: f.hash, stopped: true });
		await chunk(f, 1);
		await chunk(f, 2);
		expect((await pull)?.byteLength).toBe(f.bytes.byteLength);
	});
});
