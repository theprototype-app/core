// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { setPlayGuestPolicy, playGuestPolicy, canApply, setCapabilityProvider } from '../../src/lib/cloudHooks.js';
import { createRateLimiter, RATE_PRESETS } from '../../src/lib/peerRateLimit.js';

// A viewer plays the host's game: the two seams the gate stands on.
describe('the play-guest policy (cloudHooks)', () => {
	it('is "no" with no policy, for anything but true, and when the policy throws', () => {
		setPlayGuestPolicy(null);
		expect(playGuestPolicy('a')).toBe(false);
		setPlayGuestPolicy((id) => (id === 'viewer' ? true : id === 'truthy' ? 'yes' : false));
		expect(playGuestPolicy('viewer')).toBe(true);
		expect(playGuestPolicy('truthy')).toBe(false);
		expect(playGuestPolicy('editor')).toBe(false);
		setPlayGuestPolicy(() => {
			throw new Error('broken plugin');
		});
		expect(playGuestPolicy('viewer')).toBe(false);
		setPlayGuestPolicy('not a function');
		expect(playGuestPolicy('viewer')).toBe(false);
	});
	it('never changes what the capability gate answers', () => {
		setCapabilityProvider((peerId, type) => !(peerId === 'viewer' && (type === 'kitreq' || type === 'nodetrigger')));
		const before = [canApply('viewer', 'kitreq'), canApply('viewer', 'nodetrigger'), canApply('editor', 'kitreq')];
		setPlayGuestPolicy(() => true);
		expect([canApply('viewer', 'kitreq'), canApply('viewer', 'nodetrigger'), canApply('editor', 'kitreq')]).toEqual(before);
		expect(before).toEqual([false, false, true]);
		setPlayGuestPolicy(null);
		setCapabilityProvider(null);
	});
});

describe('a play guest spends the edit bucket (peerRateLimit.takeKind)', () => {
	it('shares the one bucket with edits, at the preset numbers (the limiter itself is free with limits off; the floor is chargePlayGuest)', () => {
		let t = 0;
		const limiter = createRateLimiter(() => t);
		const { burst } = RATE_PRESETS.strict.edit;
		let ok = 0;
		for (let i = 0; i < burst + 50; i++) if (limiter.takeKind('v', 'edit', 'strict') === 'ok') ok++;
		expect(ok).toBe(burst);
		// the same bucket an edit would use: it is empty for that peer now, and untouched for another
		expect(limiter.take('v', 'duplicate', 'strict')).toBe('edit');
		expect(limiter.take('w', 'duplicate', 'strict')).toBe('ok');
		// chat is its own bucket
		expect(limiter.take('v', 'sent', 'strict')).toBe('ok');
		t += 1000;
		expect(limiter.takeKind('v', 'edit', 'strict')).toBe('ok');
		for (let i = 0; i < 5000; i++) expect(limiter.takeKind('v', 'edit', 'off')).toBe('ok');
		expect(limiter.takeKind('v', null, 'strict')).toBe('ok');
		expect(limiter.takeKind('v', 'nope', 'strict')).toBe('ok');
	});
	it('the presets did not change', () => {
		expect(RATE_PRESETS).toEqual({
			off: null,
			normal: { edit: { burst: 600, perSec: 120 }, chat: { burst: 12, perSec: 1 } },
			strict: { edit: { burst: 120, perSec: 20 }, chat: { burst: 4, perSec: 1 / 3 } }
		});
	});
});
