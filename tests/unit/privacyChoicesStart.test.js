// @ts-nocheck
// Hide my IP and the caption consent with several tabs: each real change of the storage becomes an event, as in a browser.
import { it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';
const ls = new Map(); let rr = false, rw = false, queue = [];
globalThis.localStorage = {
	getItem: (k) => { if (rr) throw new Error('r'); return ls.get(String(k)) ?? null; },
	setItem: (k, v) => { if (rw) throw new Error('QuotaExceededError'); if (ls.get(k) !== String(v)) queue.push(k); ls.set(String(k), String(v)); },
	removeItem: (k) => { if (ls.has(k)) queue.push(k); ls.delete(String(k)); },
	key: (i) => [...ls.keys()][i] ?? null, get length() { return ls.size; }
};
// every real change of storage becomes an event, as a browser does
const deliver = () => { while (queue.length) { const key = queue.shift(); window.dispatchEvent(Object.assign(new Event('storage'), { key })); } };
const clear = () => { ls.clear(); queue = []; window.dispatchEvent(Object.assign(new Event('storage'), { key: null })); };
const open = async (p) => { vi.resetModules(); return import(p); };
const H = '../../src/lib/hideMyIp.js', C = '../../src/lib/liveCaptions.js';
beforeEach(() => { rr = rw = false; ls.clear(); queue = []; globalThis.window = new EventTarget(); });
it('CONTROL: Hide my IP is one choice for both tabs', async () => { const a = await open(H), b = await open(H); deliver(); a.hideMyIp.set(true); deliver(); expect(get(b.hideMyIp)).toBe(true); });
it('Hide my IP: the start value of a new tab is no choice', async () => {
	const a = await open(H); a.hideMyIp.set(true); deliver(); clear(); expect(get(a.hideMyIp)).toBe(true);
	await open(H); deliver(); expect(get(a.hideMyIp)).toBe(true);
});
it('Hide my IP: a start without a readable storage is no choice', async () => {
	const a = await open(H); a.hideMyIp.set(true); deliver(); rr = true; await open(H); rr = false; deliver();
	expect([get(a.hideMyIp), ls.get('hideMyIp')]).toEqual([true, 'true']);
});
it('Hide my IP: the stored choice counts, also after a write that did not fit', async () => {
	const a = await open(H), b = await open(H); a.hideMyIp.set(true); deliver(); rw = true; b.hideMyIp.set(false); rw = false;
	a.hideMyIp.set(false); deliver(); a.hideMyIp.set(true); deliver(); expect(get(b.hideMyIp)).toBe(true);
});
it('Hide my IP: a read that failed changes nothing', async () => { const a = await open(H), b = await open(H); a.hideMyIp.set(true); deliver(); a.hideMyIp.set(false); rr = true; deliver(); rr = false; expect(get(b.hideMyIp)).toBe(true); });
it('caption consent: a read that failed is no consent', async () => { const a = await open(C), b = await open(C); a.liveCaptionConsent.set(true); rr = true; deliver(); rr = false; expect(get(b.liveCaptionConsent)).toBe(false); });
it('caption consent: the stored answer counts, also after a write that did not fit', async () => {
	const a = await open(C), b = await open(C); rw = true; b.liveCaptionConsent.set(true); rw = false;
	a.liveCaptionConsent.set(true); deliver(); a.liveCaptionConsent.set(false); deliver(); expect(get(b.liveCaptionConsent)).toBe(false);
});
