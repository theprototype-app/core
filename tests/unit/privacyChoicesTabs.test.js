// @ts-nocheck
// Hide my IP and the caption consent are one choice for every open tab. Two tabs = two module instances over one storage.
import { it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';

const ls = new Map();
globalThis.localStorage = {
	getItem: (k) => ls.get(String(k)) ?? null,
	setItem: (k, v) => void ls.set(String(k), String(v)),
	removeItem: (k) => void ls.delete(String(k)),
	key: (i) => [...ls.keys()][i] ?? null,
	get length() {
		return ls.size;
	}
};
globalThis.window = new EventTarget();
const tellTabs = (key) => window.dispatchEvent(Object.assign(new Event('storage'), { key }));
const twoTabs = async (path) => {
	vi.resetModules();
	const a = await import(path);
	vi.resetModules();
	return [a, await import(path)];
};
beforeEach(() => {
	ls.clear();
	window = globalThis.window = new EventTarget();
});

it('Hide my IP: on in one tab is on in the other, for its live connection settings too', async () => {
	const [a, b] = await twoTabs('../../src/lib/hideMyIp.js');
	const peer = { options: { config: { iceServers: [] } } };
	b.hideMyIp.subscribe((on) => b.applyHideMyIp(peer, on));
	a.hideMyIp.set(true);
	tellTabs('hideMyIp');
	expect([get(b.hideMyIp), peer.options.config.iceTransportPolicy]).toEqual([true, 'relay']);
	a.hideMyIp.set(false);
	tellTabs('hideMyIp');
	expect(get(b.hideMyIp)).toBe(false);
});
it('Hide my IP: a storage that was cleared does not switch it off', async () => {
	const [a, b] = await twoTabs('../../src/lib/hideMyIp.js');
	a.hideMyIp.set(true);
	tellTabs('hideMyIp');
	ls.clear();
	tellTabs(null);
	expect(get(b.hideMyIp)).toBe(true);
});
it('caption consent: taken back in one tab is taken back in the other', async () => {
	const [a, b] = await twoTabs('../../src/lib/liveCaptions.js');
	a.liveCaptionConsent.set(true);
	tellTabs('captions:liveConsent');
	expect(get(b.liveCaptionConsent)).toBe(true);
	a.liveCaptionConsent.set(false);
	tellTabs('captions:liveConsent');
	expect(get(b.liveCaptionConsent)).toBe(false);
});
