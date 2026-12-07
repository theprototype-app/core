// roadmap 112 (1.98 follow-ups): the Configure Scene > Play start rule write and the session's start seed (the host's,
// sent with play.starts, never kept in the scene state). The object menu's eight teams: e2e starts-by-rule (objectMenu
// does not load in vitest).
import { describe, it, expect } from 'vitest';
import { get } from 'svelte/store';
import { startsValue, adoptStartSeed, startSeed, FALL_DEPTH } from '../../src/lib/startSettings.js';
import { setScenePhysics, scenePlay, scenePhysicsState, applyRemoteScenePhysics, scenePhysicsSnapshot } from '../../src/lib/scenePhysics.js';

describe('startsValue: what play.starts is saved as', () => {
	it('the default (ring, 2 teams, -50 m) is no key at all', () => {
		expect(startsValue(null)).toBe(null);
		expect(startsValue({ rule: 'ring', teams: 2, fall: FALL_DEPTH })).toBe(null);
	});
	it('a rule, a team count or the fall switched off is kept whole', () => {
		expect(startsValue({ rule: 'team', teams: 8 })).toEqual({ rule: 'team', teams: 8, fall: FALL_DEPTH });
		expect(startsValue({ rule: 'random' })).toEqual({ rule: 'random', teams: 2, fall: FALL_DEPTH });
		expect(startsValue({ fall: null })).toEqual({ rule: 'ring', teams: 2, fall: null });
		expect(startsValue({ rule: 'team', teams: 9 })?.teams).toBe(2);
	});
	it('a row write lands in the scene play block and back to the default removes the key', () => {
		setScenePhysics({ play: { starts: startsValue({ rule: 'team', teams: 5 }) } });
		expect(get(scenePlay).starts).toEqual({ rule: 'team', teams: 5, fall: FALL_DEPTH });
		setScenePhysics({ play: { starts: startsValue({ rule: 'ring', teams: 2, fall: FALL_DEPTH }) } });
		expect(get(scenePlay).starts).toBeUndefined();
	});
});

describe('the session start seed', () => {
	it('takes a well-formed word only', () => {
		const before = startSeed();
		expect(adoptStartSeed('')).toBe(false);
		expect(adoptStartSeed('Not A Seed!')).toBe(false);
		expect(adoptStartSeed(42)).toBe(false);
		expect(adoptStartSeed('x'.repeat(17))).toBe(false);
		expect(startSeed()).toBe(before);
		expect(adoptStartSeed('abc123')).toBe(true);
		expect(startSeed()).toBe('abc123');
	});
	it('rides the handshake as play.starts.seed and is never saved', () => {
		adoptStartSeed('hostseed');
		setScenePhysics({ play: { starts: null } });
		const msg = scenePhysicsState();
		expect(msg.play.starts).toEqual({ seed: 'hostseed' });
		expect(get(scenePlay).starts).toBeUndefined();
		setScenePhysics({ play: { starts: startsValue({ rule: 'random' }) } });
		expect(scenePhysicsState().play.starts).toEqual({ rule: 'random', teams: 2, fall: FALL_DEPTH, seed: 'hostseed' });
		expect(scenePhysicsSnapshot()?.play?.starts).toEqual({ rule: 'random', teams: 2, fall: FALL_DEPTH });
	});
	it('a joiner takes the host\'s seed, never another peer\'s, and keeps it out of the state', () => {
		adoptStartSeed('mine');
		const later = (/** @type {any} */ play) => ({ ...scenePhysicsState(), changedAt: Date.now() + 1e6, play });
		applyRemoteScenePhysics(later({ starts: { seed: 'notthehost' } }), false);
		expect(startSeed()).toBe('mine');
		applyRemoteScenePhysics(later({ starts: { seed: 'thehost' } }), true);
		expect(startSeed()).toBe('thehost');
		// a seed alone is no start rule here
		expect(get(scenePlay).starts).toBeUndefined();
		applyRemoteScenePhysics({ ...later({ starts: { rule: 'slots', seed: 'thehost' } }), changedAt: Date.now() + 2e6 }, true);
		expect(get(scenePlay).starts).toEqual({ rule: 'slots', teams: 2, fall: FALL_DEPTH });
	});
});
