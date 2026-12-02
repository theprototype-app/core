// A peer's photo request: counted like a chat line, and no bigger than this device's own Photo mode offers.
import { describe, it, expect } from 'vitest';
import { photoPlan, PEER_LIMITS, PHOTO_SAMPLES, PHOTO_SECONDS } from '../../src/lib/photo/photoCore.js';
import { rateKind } from '../../src/lib/peerRateLimit.js';

describe('photo requests from peers', () => {
	it('are rate-limited', () => {
		expect(rateKind('photoreq')).toBe('chat');
		expect(rateKind('photores')).toBeNull();
	});
	it('stay inside what this device offers itself', () => {
		expect(PEER_LIMITS.samples).toBeLessThanOrEqual(PHOTO_SAMPLES.max);
		expect(PEER_LIMITS.seconds).toBeLessThanOrEqual(PHOTO_SECONDS.max);
		const p = photoPlan({ width: 4000, height: 2000, samples: 99999, seconds: 9999 }, { peer: true, ownMaxSide: 1600 });
		expect(Math.max(p.width, p.height)).toBe(1600);
		expect(p.samples).toBe(PEER_LIMITS.samples);
		expect(p.seconds).toBe(PEER_LIMITS.seconds);
		const q = photoPlan({ width: 4000, height: 2000 }, { peer: true, ownMaxSide: 8000 });
		expect(Math.max(q.width, q.height)).toBe(PEER_LIMITS.maxSide);
		const r = photoPlan({ width: 4000, height: 2000 }, { peer: true });
		expect(Math.max(r.width, r.height)).toBe(PEER_LIMITS.maxSide);
	});
});
