// @ts-nocheck
// A page that reloads again before it is linked keeps its way back, with the time it had: the window never grows.
import { it, expect, beforeEach } from 'vitest';
const mem = new Map();
globalThis.sessionStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
const R = await import('../../src/lib/rejoin.js');
const L = await import('../../src/lib/rejoinLinks.js');
const P = await import('../../src/lib/rejoinProof.js');
const links = (id, now = () => Date.now()) => L.createRelinks({ myId: () => id, acceptSecretFrom: () => true, send() {}, now });
beforeEach(() => { R.forgetRejoinRecords(); mem.clear(); });

it('a guest that reloads again while dialling keeps the record and its first time', () => {
	const s = P.mintSecret(); const T = Date.now() - 50000;
	R.rememberRejoin('guest1', 'host1', T, s);
	expect(R.takeRejoin().host).toBe('host1');
	R.rememberRejoin('guest1', null); // pagehide: not linked yet
	expect(R.peekRejoin()).toEqual({ id: 'guest1', host: 'host1', at: T, s });
	expect(R.peekRejoin(T + R.REJOIN_WINDOW_MS + 1)).toBe(null);
});
it('once it is settled, or left, nothing is kept', () => {
	for (const end of [() => R.settleRejoin('failed'), () => R.settleRejoin('joined'), () => R.forgetRejoinRecords()]) {
		R.rememberRejoin('guest1', 'host1');
		R.takeRejoin(); end();
		R.rememberRejoin('guest1', null);
		expect(R.peekRejoin()).toBe(null);
	}
});
it('a host that reloads again before its guests are back keeps its id and both kinds of guest', () => {
	const T = Date.now() - 50000;
	const h = links('host1'); h.issue('guest1', {}); h.issue('guest2', {});
	R.rememberHostRejoin('host1', h.hostRecord(['guest1', 'guest2']), T);
	const rec = R.takeHostRejoin();
	const h2 = links('host1'); h2.restoreReturning(rec.guests, rec.at);
	h2.takeReturning('guest1'); h2.putBack('guest1', false); h2.issue('guest1', {}); // guest1 is back
	h2.takeReturning('guest2'); // guest2 is in the middle of its return
	R.rememberHostRejoin('host1', h2.hostRecord(['guest1']));
	const again = R.takeHostRejoin();
	expect(again.id).toBe('host1');
	expect(Object.keys(again.guests).sort()).toEqual(['guest1', 'guest2']);
	expect(again.guests.guest2.at).toBe(T);
});
it('a guest whose window ran out is not carried on', () => {
	const T = Date.now(); const h = links('host1');
	h.restoreReturning({ guest1: { s: P.mintSecret() } }, T - 119000);
	R.rememberHostRejoin('host1', h.hostRecord([]), T);
	expect(R.takeHostRejoin(T + 5000)).toBe(null);
});
