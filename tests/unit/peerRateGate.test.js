// 71-int: the receive gate's stats seam takes a type string a PEER chose, so it must never become a key on a plain
// object (`__proto__` would write onto Object.prototype in the receiver's page) or grow with every new string.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../src/stores/appStore', () => ({ showToast: vi.fn() }));
vi.mock('../../src/lib/peerModeration', () => ({ canModerate: () => false, peerLabel: (/** @type {string} */ id) => id, removePeer: vi.fn() }));

const { admitRate, rateGateStats } = await import('../../src/lib/peerRateGate.js');

describe('peer rate gate stats', () => {
	it('a hostile type string cannot reach Object.prototype, and junk types are not kept', () => {
		const conn = { peer: 'evil', send: vi.fn() };
		for (const t of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) expect(admitRate(conn, t)).toBe(true);
		for (let i = 0; i < 2000; i++) admitRate(conn, 'junk-' + i);
		const probe = /** @type {any} */ ({});
		expect(probe.last).toBeUndefined();
		expect(probe.ok).toBeUndefined();
		expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'last')).toBe(false);
		const by = rateGateStats().byType;
		expect(Object.keys(by).length).toBe(0);
		// the types the seam does report still count
		admitRate(conn, 'name');
		admitRate(conn, 'group', { type: 'group', pos: [0, 0, 0] });
		expect(Object.keys(rateGateStats().byType).sort()).toEqual(['group', 'name']);
		expect(rateGateStats().byType.group.ok).toBe(1);
	});
});

// play-viewer-plays-fix (claude:9 FIX 1): with limits OFF a play guest is still charged, at the NORMAL numbers
// (each admitted look walks the scene); editors stay free with limits off.
describe('chargePlayGuest floor', () => {
	it('limits off: a play guest is refused after the normal burst; an editor is not limited', async () => {
		const { chargePlayGuest, peerRateLimits } = await import('../../src/lib/peerRateGate.js');
		const { RATE_PRESETS } = await import('../../src/lib/peerRateLimit.js');
		peerRateLimits.set('off');
		const { burst } = /** @type {any} */ (RATE_PRESETS.normal).edit;
		let ok = 0;
		for (let i = 0; i < burst + 200; i++) if (chargePlayGuest('flood-off')) ok++;
		// the refill over the loop's own run time may add a token or two, never hundreds
		expect(ok).toBeGreaterThanOrEqual(burst);
		expect(ok).toBeLessThan(burst + 20);
		expect(chargePlayGuest('flood-off')).toBe(false);
		// another guest has its own bucket
		expect(chargePlayGuest('other-off')).toBe(true);
		// an editor's create with limits off is still not counted
		const conn = { peer: 'editor-off', send: vi.fn() };
		for (let i = 0; i < burst + 200; i++) expect(admitRate(conn, 'create')).toBe(true);
	});
	it('strict stays at the strict numbers', async () => {
		const { chargePlayGuest, peerRateLimits } = await import('../../src/lib/peerRateGate.js');
		const { RATE_PRESETS } = await import('../../src/lib/peerRateLimit.js');
		peerRateLimits.set('strict');
		const { burst } = /** @type {any} */ (RATE_PRESETS.strict).edit;
		let ok = 0;
		for (let i = 0; i < burst + 100; i++) if (chargePlayGuest('flood-strict')) ok++;
		expect(ok).toBeGreaterThanOrEqual(burst);
		expect(ok).toBeLessThan(burst + 10);
	});
});
