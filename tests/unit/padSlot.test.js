// Several players on one computer: each window reads and vibrates only the pad it picked.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { normalizePadSlot, setPadSlot, windowPads, padNames, missingPad } from '../../src/lib/gamepadPrefs.js';
import { connectedGamepads } from '../../src/lib/hapticPatterns.js';

const pad = (/** @type {number} */ index, /** @type {string} */ id) => ({ index, id, connected: true });
const XBOX = pad(0, 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)');
const SONY = pad(1, 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)');
/** @type {any[]} */
let pads = [];

describe('the controller of this window', () => {
	beforeEach(() => {
		pads = [XBOX, SONY, null, null];
		vi.stubGlobal('navigator', { getGamepads: () => pads });
		setPadSlot(0);
	});
	afterEach(() => vi.unstubAllGlobals());

	it('takes the first connected pad by default', () => {
		expect(windowPads()[0]).toBe(XBOX);
		pads = [null, SONY, null, null];
		expect(windowPads()[0]).toBe(SONY);
	});

	it('reads only its own pad once picked', () => {
		setPadSlot(2);
		expect(windowPads()).toEqual([SONY]);
		setPadSlot('1');
		expect(windowPads()).toEqual([XBOX]);
	});

	it('never takes the other player\'s pad when its own drops out', () => {
		setPadSlot(1);
		pads = [null, SONY, null, null];
		expect(windowPads()).toEqual([]);
		setPadSlot(2);
		expect(windowPads()).toEqual([SONY]);
	});

	it('vibrates only its own pad', () => {
		expect(connectedGamepads()).toHaveLength(2);
		setPadSlot(2);
		expect(connectedGamepads()).toEqual([SONY]);
	});

	it('names every pad with its number, whatever is picked', () => {
		setPadSlot(2);
		expect(padNames()).toEqual([{ slot: 1, name: 'Xbox Wireless Controller', pressed: false, mine: false }, { slot: 2, name: 'DualSense Wireless Controller', pressed: false, mine: true }]);
	});

	it('lights up the pad whose button is down, whoever it belongs to', () => {
		setPadSlot(2);
		pads = [{ ...XBOX, buttons: [{ pressed: false, value: 0 }, { pressed: true, value: 1 }] }, SONY, null, null];
		expect(padNames().map((p) => p.pressed)).toEqual([true, false]);
	});

	it('takes its own pad again after both were replugged in another order', () => {
		setPadSlot(1);
		expect(windowPads()).toEqual([XBOX]);
		pads = [null, null, null, null];
		expect(windowPads()).toEqual([]);
		expect(missingPad()).toBe('Controller 1 (Xbox Wireless Controller)');
		pads = [pad(0, SONY.id), null, null, null];
		expect(windowPads()).toEqual([]); // the other player's pad sits in slot 1 now
		const back = pad(1, XBOX.id);
		pads = [pad(0, SONY.id), back, null, null];
		expect(windowPads()).toEqual([back]);
		expect(missingPad()).toBe('');
	});

	it('goes by the slot alone when two pads have the same name', () => {
		const one = pad(0, XBOX.id), two = pad(1, XBOX.id);
		pads = [one, two, null, null];
		setPadSlot(1);
		expect(windowPads()).toEqual([one]);
		pads = [null, two, null, null];
		expect(windowPads()).toEqual([]); // it could be the other player's
		pads = [one, two, null, null];
		expect(windowPads()).toEqual([one]);
	});

	it('gives four windows a pad each', () => {
		pads = [XBOX, SONY, pad(2, XBOX.id), pad(3, 'Pro Controller')];
		for (let n = 1; n <= 4; n++) {
			setPadSlot(n);
			expect(windowPads()).toEqual([pads[n - 1]]);
		}
	});

	it('keeps the choice over a reload, and a later choice beats the address', async () => {
		/** @type {Record<string, string>} */ const kept = {};
		vi.stubGlobal('sessionStorage', { getItem: (/** @type {string} */ k) => kept[k] ?? null, setItem: (/** @type {string} */ k, /** @type {string} */ v) => (kept[k] = v) });
		vi.stubGlobal('location', { search: '?pad=2' });
		const load = async () => (vi.resetModules(), await import('../../src/lib/gamepadPrefs.js'));
		let m = await load();
		expect(m.windowPads()).toEqual([SONY]);
		m.setPadSlot(1);
		m = await load();
		expect(m.windowPads()).toEqual([XBOX]);
		// reloaded while its pad sits elsewhere: still its own
		pads = [pad(0, SONY.id), pad(1, XBOX.id), null, null];
		m = await load();
		expect(m.windowPads()).toEqual([pads[1]]);
		vi.stubGlobal('location', { search: '?pad=3' });
		m = await load();
		expect(m.windowPads()).toEqual([]);
	});

	it('reads junk as the first pad', () => {
		for (const v of [null, '', 'x', -1, 5, 1.5, NaN]) expect(normalizePadSlot(v), String(v)).toBe(0);
	});
});
