// roadmap 112 (1.98 follow-ups): the Configure Scene > Play start rule write and the session's start seed (the session
// host's peer id: nothing on the wire, nothing in the scene state or the file). The object menu's eight teams: e2e starts-by-rule (objectMenu
// does not load in vitest).
import { describe, it, expect } from 'vitest';
import { get } from 'svelte/store';
import { startsValue, sessionStartSeed, FALL_DEPTH } from '../../src/lib/startSettings.js';
import { setScenePhysics, scenePlay, scenePhysicsState, applyRemoteScenePhysics, scenePhysicsSnapshot, scenePhysicsRestore, normalizeScenePhysics } from '../../src/lib/scenePhysics.js';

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
	it('is the session host\'s id, this page\'s own while it hosts', () => {
		expect(sessionStartSeed('host-1', 'me-2')).toBe('host-1');
		expect(sessionStartSeed(null, 'me-2')).toBe('me-2');
		expect(sessionStartSeed(null, undefined)).toBe('');
		expect(sessionStartSeed('h'.repeat(200), 'me').length).toBe(64);
	});
	it('never rides the wire: the scene settings message carries no seed, and no starts block for the default', () => {
		setScenePhysics({ play: { starts: null } });
		const msg = scenePhysicsState();
		expect(JSON.stringify(msg)).not.toContain('seed');
		// what an older 2.0.0 peer keeps verbatim (its normalizer keeps unknown play keys) is only what is sent: nothing
		expect('starts' in msg.play).toBe(false);
		setScenePhysics({ play: { starts: startsValue({ rule: 'random' }) } });
		expect(scenePhysicsState().play.starts).toEqual({ rule: 'random', teams: 2, fall: FALL_DEPTH });
		expect(scenePhysicsSnapshot()?.play?.starts).toEqual({ rule: 'random', teams: 2, fall: FALL_DEPTH });
		setScenePhysics({ play: { starts: null } });
	});
	it('a seed from a peer or a file is dropped, and a seed-only or default block makes no starts block', () => {
		const later = (/** @type {any} */ play) => ({ ...scenePhysicsState(), changedAt: Date.now() + 1e6, play });
		applyRemoteScenePhysics(later({ starts: { seed: 'notthehost' } }));
		expect(get(scenePlay).starts).toBeUndefined();
		applyRemoteScenePhysics({ ...later({ starts: { rule: 'slots', seed: 'x' } }), changedAt: Date.now() + 2e6 });
		expect(get(scenePlay).starts).toEqual({ rule: 'slots', teams: 2, fall: FALL_DEPTH });
		// the file path
		expect(normalizeScenePhysics({ play: { starts: { seed: 'abc' } } }).play.starts).toBeUndefined();
		expect(normalizeScenePhysics({ play: { starts: { rule: 'ring', teams: 2, fall: FALL_DEPTH, seed: 'abc' } } }).play.starts).toBeUndefined();
		expect(normalizeScenePhysics({ play: { starts: { rule: 'team', teams: 4, seed: 'abc' } } }).play.starts).toEqual({ rule: 'team', teams: 4, fall: FALL_DEPTH });
		scenePhysicsRestore({ play: { starts: { seed: 'abc' } } });
		expect(get(scenePlay).starts).toBeUndefined();
		expect(scenePhysicsSnapshot()?.play?.starts).toBeUndefined();
		expect(JSON.stringify(scenePhysicsSnapshot() ?? {})).not.toContain('seed');
	});
});
