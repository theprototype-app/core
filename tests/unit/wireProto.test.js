// The session protocol number (2 in 2.0: absent = 1 = refused, unreadable = refused) and the features list.
import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import {
	WIRE_PROTO,
	PROTO_ABSENT,
	protoOf,
	protoVerdict,
	FEATURE_IDS,
	FEATURES_MAX,
	FEATURE_ID_MAX,
	myFeatures,
	featuresOf,
	setPeerFeatures,
	peerHas,
	dropPeerFeatures,
	prunePeerFeatures,
	peerFeaturesForTest,
	refuseMessage,
	isRefuseMessage,
	olderPeers,
	noteOlderPeer,
	clearOlderPeer,
	resetWireProto,
	setWireProtoForTest
} from '../../src/lib/wireProto.js';
import { FEATURES } from '../../src/lib/wireFeatures.js';

describe('wireProto', () => {
	beforeEach(() => {
		setWireProtoForTest(2);
		resetWireProto();
	});

	it('this release speaks protocol 2; a peer that says nothing is protocol 1 (a 1.x build) and must reload', () => {
		expect(WIRE_PROTO).toBe(2);
		expect(PROTO_ABSENT).toBe(1);
		expect(protoOf(undefined)).toBe(1);
		expect(protoOf(null)).toBe(1);
		expect(protoVerdict(protoOf(undefined))).toBe('older');
		expect(protoVerdict(protoOf(1))).toBe('older');
		expect(protoVerdict(protoOf(2))).toBe('ok');
		// what a 1.x build concludes about us: it is the stale one
		expect(protoVerdict(2, 1)).toBe('stale');
	});

	it('anything that is not a positive integer is unreadable, and unreadable is refused (fail closed)', () => {
		for (const bad of ['2', 1.5, 0, -1, NaN, Infinity, {}, [], true, 1001]) {
			expect(Number.isNaN(protoOf(bad))).toBe(true);
			expect(protoVerdict(protoOf(bad))).not.toBe('ok');
		}
		expect(protoOf(2)).toBe(2);
	});

	it('higher = we are stale, lower = they must reload', () => {
		expect(protoVerdict(2, 1)).toBe('stale');
		expect(protoVerdict(1, 2)).toBe('older');
		expect(protoVerdict(3, 3)).toBe('ok');
		expect(protoVerdict(NaN, 1)).toBe('older');
	});

	it('the test hook moves the live binding; bad values are ignored', () => {
		expect(setWireProtoForTest(3)).toBe(3);
		expect(WIRE_PROTO).toBe(3);
		expect(refuseMessage()).toEqual({ type: 'refuse', reason: 'proto', need: 3 });
		setWireProtoForTest(0);
		setWireProtoForTest(2.5);
		expect(WIRE_PROTO).toBe(3);
	});

	it('the registry: every row says id, since, what and what a sender does without it; ids are unique and short', () => {
		expect(FEATURES.length).toBeGreaterThan(0);
		const ids = FEATURES.map((f) => f.id);
		expect(ids).toEqual(FEATURE_IDS);
		expect(new Set(ids).size).toBe(ids.length);
		for (const f of FEATURES) {
			expect(f.id).toMatch(/^[a-z][a-z0-9]{0,31}$/);
			expect(f.since).toMatch(/^\d+\.\d+$/);
			expect(f.what.length).toBeGreaterThan(10);
			expect(['fallback', 'skip', 'tell']).toContain(f.without);
		}
		// 2.0 ships the truly optional ones only: every 1.x capability flag is plain behaviour
		expect(ids).toEqual(['fc', 'getstate', 'askprogram', 'getmissed']);
	});

	it('my features: a sorted array of ids; fc only when the fast channel is on', () => {
		expect(myFeatures()).toEqual(['askprogram', 'getmissed', 'getstate']);
		expect(myFeatures({ fc: true })).toEqual(['askprogram', 'fc', 'getmissed', 'getstate']);
		const all = myFeatures({ fc: true });
		expect([...all].sort()).toEqual(all);
	});

	it('a peer\'s features: only an array of strings counts, bounded in count and length', () => {
		expect([...featuresOf(['fc'])]).toEqual(['fc']);
		for (const bad of [undefined, null, 'fc', 1, { fc: 1 }, ['fc', 1], [['fc']], [null]]) expect(featuresOf(bad).size).toBe(0);
		expect(featuresOf(Array.from({ length: 100 }, (_, i) => 'k' + i)).size).toBe(FEATURES_MAX);
		expect([...featuresOf(['ok', 'x'.repeat(FEATURE_ID_MAX), 'x'.repeat(FEATURE_ID_MAX + 1), ''])]).toEqual(['ok', 'x'.repeat(FEATURE_ID_MAX)]);
	});

	it('an unknown id is kept in that link\'s set and read by nobody; peerHas is per link', () => {
		setPeerFeatures('aaaa1', ['zz9', 'fc', 'future2']);
		setPeerFeatures('bbbb1', { fc: 1 }); // a 1.x caps object is not a list: empty
		expect(peerHas('aaaa1', 'fc')).toBe(true);
		expect(peerHas('aaaa1', 'future2')).toBe(true);
		expect(peerHas('bbbb1', 'fc')).toBe(false);
		expect(peerHas('nobody', 'fc')).toBe(false);
		expect(peerFeaturesForTest()).toEqual({ aaaa1: ['fc', 'future2', 'zz9'], bbbb1: [] });
		// `modules` is the one that counts: a later list replaces the dial's
		setPeerFeatures('aaaa1', []);
		expect(peerHas('aaaa1', 'fc')).toBe(false);
		dropPeerFeatures('bbbb1');
		expect(Object.keys(peerFeaturesForTest())).toEqual(['aaaa1']);
		resetWireProto();
		expect(peerFeaturesForTest()).toEqual({});
	});

	it('the per-link sets are bounded: the oldest go first, never a live link', () => {
		for (let i = 0; i < 10; i++) setPeerFeatures('p' + i, ['fc']);
		prunePeerFeatures(4, (id) => id === 'p0');
		expect(Object.keys(peerFeaturesForTest())).toEqual(['p0', 'p7', 'p8', 'p9']);
	});

	it('a refuse message has to be well formed to count', () => {
		expect(isRefuseMessage({ type: 'refuse', reason: 'proto', need: 2 })).toBe(true);
		expect(isRefuseMessage({ type: 'refuse', reason: 'proto', need: '2' })).toBe(false);
		expect(isRefuseMessage({ type: 'refuse', reason: 'other', need: 2 })).toBe(false);
		expect(isRefuseMessage({ type: 'refuse', reason: 'proto', need: 0 })).toBe(false);
		expect(isRefuseMessage(null)).toBe(false);
	});

	it('People rows: deduped per peer, newest first, bounded, cleared by a return and by leaving', () => {
		noteOlderPeer('aaaa1', 'Ada', 1);
		noteOlderPeer('bbbb1', '', 1);
		noteOlderPeer('aaaa1', 'Ada', 1);
		expect(get(olderPeers).map((r) => r.peerId)).toEqual(['aaaa1', 'bbbb1']);
		for (let i = 0; i < 20; i++) noteOlderPeer('p' + i, '', 1);
		expect(get(olderPeers).length).toBe(8);
		clearOlderPeer('p19');
		expect(get(olderPeers).some((r) => r.peerId === 'p19')).toBe(false);
		resetWireProto();
		expect(get(olderPeers)).toEqual([]);
	});
});
