// host-away-followups: a page that is away stands aside as the kit authority (kit/authority.js `away`), and a paused
// run moves house paused, only to a build that promised to keep it paused (simAway.awayVotes / readDev)
import { describe, it, expect } from 'vitest';
import { pickAuthority, isAuthorityFor } from '../../src/lib/kit/authority.js';
import { awayVotes, readDev, pickAwayTarget } from '../../src/lib/simAway.js';

describe('pickAuthority: an away page stands aside', () => {
	it('no run on, the smallest id is hidden: the next visible id decides, on every peer', () => {
		const facts = { peers: ['a', 'b', 'c'], away: ['a'] };
		for (const me of ['a', 'b', 'c']) expect(pickAuthority({ ...facts, me, peers: facts.peers.filter((p) => p !== me) })).toBe('b');
		expect(isAuthorityFor({ me: 'a', peers: ['b', 'c'], away: ['a'] })).toBe(false);
		expect(isAuthorityFor({ me: 'b', peers: ['a', 'c'], away: ['a'] })).toBe(true);
	});
	it('nobody away: the rule as it was (smallest id)', () => {
		expect(pickAuthority({ me: 'b', peers: ['a', 'c'] })).toBe('a');
		expect(pickAuthority({ me: 'b', peers: ['a', 'c'], away: [] })).toBe('a');
	});
	it('everyone away: the rule as it was (a room never loses its authority)', () => {
		expect(pickAuthority({ me: 'b', peers: ['a', 'c'], away: ['a', 'b', 'c'] })).toBe('a');
	});
	it('an away incumbent stands aside; back, it decides again', () => {
		expect(pickAuthority({ me: 'a', peers: ['b', 'c'], incumbent: 'c', away: ['c'] })).toBe('a');
		expect(pickAuthority({ me: 'a', peers: ['b', 'c'], incumbent: 'c' })).toBe('c');
	});
	it('a stand-in that wrote the kit document keeps it when the away page comes back (no take-back)', () => {
		expect(pickAuthority({ me: 'a', peers: ['b', 'c'], incumbent: 'b' })).toBe('b');
	});
	it('an away admin stands aside for a visible admin, else for the editors', () => {
		const roles = /** @type {Record<string, string>} */ ({ a: 'admin', b: 'editor', c: 'admin', d: 'viewer' });
		const roleOf = (/** @type {string} */ id) => roles[id];
		expect(pickAuthority({ me: 'b', peers: ['a', 'c', 'd'], roleOf, away: ['a'] })).toBe('c');
		expect(pickAuthority({ me: 'b', peers: ['a', 'd'], roleOf, away: ['a'] })).toBe('b');
		expect(pickAuthority({ me: 'b', peers: ['a', 'd'], roleOf })).toBe('a');
	});
	it('a viewer never becomes the authority because the editors are away', () => {
		const roles = /** @type {Record<string, string>} */ ({ a: 'editor', b: 'viewer' });
		expect(pickAuthority({ me: 'b', peers: ['a'], roleOf: (id) => roles[id], away: ['a'] })).toBe('a');
	});
	it('an agent never becomes the authority because the person is away', () => {
		expect(pickAuthority({ me: 'a', peers: ['b'], agents: ['b'], away: ['a'] })).toBe('a');
	});
	it('the physics initiator is not judged here (it hands its run over itself)', () => {
		expect(pickAuthority({ me: 'a', peers: ['b', 'c'], initiator: 'c', away: ['c'] })).toBe('c');
	});
	it('an away id that is not in the room changes nothing', () => {
		expect(pickAuthority({ me: 'b', peers: ['a'], away: ['zz'] })).toBe('a');
	});
});

describe('awayVotes: who may take a PAUSED run', () => {
	const now = 100000;
	const votes = [
		{ peerId: 'b', frameMs: 8, at: now - 100, dev: 'desktop' },
		{ peerId: 'c', frameMs: 16, at: now - 100, dev: 'phone', takesPaused: true }
	];
	it('a running run: every voter', () => {
		expect(awayVotes(votes, false).map((v) => v.peerId)).toEqual(['b', 'c']);
		expect(pickAwayTarget(awayVotes(votes, false), now)).toBe('b');
	});
	it('a paused run: only a voter that keeps it paused (an older build would run it)', () => {
		expect(awayVotes(votes, true).map((v) => v.peerId)).toEqual(['c']);
		expect(pickAwayTarget(awayVotes(votes, true), now)).toBe('c');
	});
	it('a paused run with no such voter stays (nobody)', () => {
		expect(pickAwayTarget(awayVotes(votes.slice(0, 1), true), now)).toBe(null);
	});
	it('empty / missing votes', () => {
		expect(awayVotes([], true)).toEqual([]);
		expect(awayVotes(/** @type {any} */ (null), false)).toEqual([]);
	});
});

describe('readDev: the vote keeps its device kind (desktop first applies)', () => {
	it('known kinds pass, anything else is none', () => {
		expect(readDev('desktop')).toBe('desktop');
		expect(readDev('phone')).toBe('phone');
		expect(readDev('vr')).toBe('vr');
		expect(readDev('toaster')).toBe(undefined);
		expect(readDev(undefined)).toBe(undefined);
		expect(readDev(3)).toBe(undefined);
	});
	it('a phone that is faster still loses to a desktop once the kind is kept', () => {
		const now = 5000;
		const votes = [
			{ peerId: 'a', frameMs: 5, at: now, dev: readDev('phone') },
			{ peerId: 'b', frameMs: 12, at: now, dev: readDev('desktop') }
		];
		expect(pickAwayTarget(votes, now)).toBe('b');
	});
});
