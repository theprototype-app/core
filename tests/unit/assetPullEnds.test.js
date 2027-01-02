// @ts-nocheck
// A download always ends: a damaged file or a full storage fails it and it can be asked again, and a big shared folder
// asked for at once over a busy link arrives whole.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { writable, get } from 'svelte/store';
import { createHash } from 'node:crypto';
const held = new Map();
const landed = [];
let landFails = false;
vi.mock('../../src/stores/appStore.js', () => ({ peers: writable(null), showToast: () => {}, userdata: writable([]) }));
vi.mock('../../src/lib/explorer.js', () => ({
	explorerFolders: writable([]), explorerItems: writable([]),
	itemBlob: async (id) => { const f = [...held.values()].find((x) => x.id === id); return f ? new Blob([f.bytes]) : null; },
	itemByHash: (h) => { const f = held.get(h); return f ? { id: f.id, hash: h, name: f.name, kind: f.kind } : null; },
	itemById: () => null,
	addItemFromBytes: async (buf, name) => { if (landFails) throw new Error('QuotaExceededError'); landed.push(name); return { id: 'x' }; },
	replaceItemBytes: async () => {}, patchRecord: () => {},
	maxItemBytes: (k) => (k === 'video' ? 200 : 25) * 1024 * 1024,
	hashBytes: async (b) => createHash('sha256').update(new Uint8Array(b)).digest('hex')
}));
vi.mock('../../src/lib/projectManifest.js', () => ({ projectManifest: writable({ items: [] }), isSyntheticId: () => false, itemRowLive: () => true }));
vi.mock('../../src/lib/idb.js', () => ({ idbGet: async () => null, idbPut: async () => {} }));
const { peers } = await import('../../src/stores/appStore.js');
const s = await import('../../src/lib/assetShare.js');
const { transfers } = await import('../../src/lib/transferLedger.js');
let out;
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const conn = (id, log) => ({ open: true, peer: id, dataChannel: { bufferedAmount: 0 }, send: (m) => log.push(m) });
let seed = 0;
function file(size, kind = 'model') {
	const n = ++seed; const bytes = new Uint8Array(size); bytes.fill(n); 
	return { id: 'i' + n, name: 'f' + n, kind, bytes, hash: createHash('sha256').update(bytes).digest('hex') };
}
const C = s.CHUNK_BYTES;
const start = (f, from = 'H') => s.applyAssetStart({ hash: f.hash, name: f.name, size: f.bytes.length, chunks: Math.ceil(f.bytes.length / C), ...(f.kind === 'video' ? { kind: 'video' } : {}) }, from);
const chunk = (f, q, bytes = f.bytes) => s.applyAssetChunk({ hash: f.hash, seq: q, buffer: bytes.slice(q * C, (q + 1) * C) });
const row = (f) => get(transfers).filter((t) => t.hash === f.hash && t.dir === 'in').at(-1);
let clock = 0;
const later = (ms) => { clock += ms; s.sweepStalledTransfers(); };
const realNow = Date.now;
beforeEach(() => {
	held.clear(); landed.length = 0; landFails = false; out = []; clock = 0;
	vi.spyOn(Date, 'now').mockImplementation(() => realNow.call(Date) + clock);
	peers.set({ peer: { id: 'me' }, connections: { H: conn('H', out) } });
});
afterEach(() => vi.restoreAllMocks());
const settled = (p) => Promise.race([p.then((v) => ['settled', v && v.byteLength]), tick(50).then(() => 'STILL PENDING')]);

describe('file pulls', () => {
	it('control: volume pull resolves', async () => {
		const f = file(2 * C); const p = s.pullVolumeBytes('H', f.hash, { size: 2 * C });
		start(f); await chunk(f, 0); await chunk(f, 1);
		expect(await settled(p)).toEqual(['settled', 2 * C]);
	});
	it('a volume pull with a hash mismatch settles, even after sweeps', async () => {
		const f = file(2 * C); const p = s.pullVolumeBytes('H', f.hash, { size: 2 * C });
		start(f); await chunk(f, 0); await chunk(f, 1, new Uint8Array(2 * C));
		for (let i = 0; i < 40; i++) later(5000);
		expect(await settled(p)).toEqual(['settled', null]);
	});
	it('a library pull with a hash mismatch can be asked again later', async () => {
		const f = file(2 * C); expect(s.requestAsset(f.hash)).toBe(true);
		start(f); await chunk(f, 0); await chunk(f, 1, new Uint8Array(2 * C));
		for (let i = 0; i < 40; i++) later(5000);
		s.retryUnavailable();
		expect(s.pullBacklog()).toBe(0);
		expect(s.requestAsset(f.hash)).toBe(true);
	});
	it('more bytes than announced: can be asked again', async () => {
		const f = file(2 * C); s.requestAsset(f.hash);
		s.applyAssetStart({ hash: f.hash, name: 'x', size: C, chunks: 2 }, 'H');
		await chunk(f, 0); await chunk(f, 1);
		later(60000);
		expect(s.requestAsset(f.hash)).toBe(true);
	});
	it('a peer asks for 40 shared files at once: none is answered "missing"', async () => {
		const files = Array.from({ length: 40 }, () => file(300 * 1024));
		for (const f of files) held.set(f.hash, f);
		const c = conn('G', out); c.dataChannel.bufferedAmount = 8 * 1024 * 1024; // link busy
		peers.set({ peer: { id: 'me' }, connections: { G: c } });
		for (const f of files) { void s.answerAssetRequest('G', { hash: f.hash }); await tick(); }
		await tick(20);
		c.dataChannel.bufferedAmount = 0;
		await tick(1500);
		const miss = out.filter((m) => m.type === 'assetmissing');
		expect({ missing: miss.length, started: out.filter((m) => m.type === 'assetstart').length }).toEqual({ missing: 0, started: 40 });
	});
	it('a failed Library write does not leave the pull active for ever', async () => {
		const f = file(2 * C); landFails = true; s.requestAsset(f.hash);
		start(f); await chunk(f, 0); await chunk(f, 1).catch(() => {});
		landFails = false;
		for (let i = 0; i < 40; i++) later(5000);
		expect({ state: row(f).state, again: s.requestAsset(f.hash) }).toEqual({ state: 'failed', again: true });
	});
});
