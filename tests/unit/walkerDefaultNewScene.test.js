// walker-feet-above-ground (1.96) — THE DEFAULT WALKER IS ON FOR A NEW SCENE, AND OLD SCENES KEEP THEIR PLAY.
// `play.walker` (scenePhysics): always a boolean since 2.0. A new scene has it on: the app's first scene (the store's
// start), New scene / Clear everything (sessions.emptySessionPayload). A file that says nothing about it (every scene
// saved before 1.96, including one with no physics key at all) is opened with `walker: false` written out by upgrade
// step U05 (format/sceneSteps.js): the eye-height pin, as it played. A block that does not say is on, the one default.
import { describe, it, expect } from 'vitest';
import { get } from 'svelte/store';
import { scenePhysicsState_, scenePhysicsRestore, scenePhysicsSnapshot, normalizeScenePhysics, DEFAULT_SCENE_PHYSICS, NEW_SCENE_PHYSICS, scenePhysicsSetUp, physicsForSignature } from '../../src/lib/scenePhysics.js';
import { readFileSync } from 'node:fs';
import { walkerExplicit } from '../../src/lib/format/sceneSteps.js';

describe('walker-feet-above-ground: play.walker', () => {
	it('the app starts on a new scene: the default walker is on', () => {
		expect(get(scenePhysicsState_).play.walker).toBe(true);
		expect(NEW_SCENE_PHYSICS.play.walker).toBe(true);
	});
	it('a new empty scene payload carries it, and restoring it turns it on', () => {
		// sessionFormat.js does not load under vitest (runes): read emptySessionPayload's source (sessionTooLarge's precedent)
		const src = readFileSync(new URL('../../src/lib/sessionFormat.js', import.meta.url), 'utf8');
		const body = src.slice(src.indexOf('export function emptySessionPayload'), src.indexOf('export function emptySessionPayload') + 1200);
		expect(body).toMatch(/physics: \{ play: \{ \.\.\.NEW_SCENE_PHYSICS\.play \} \}/);
		scenePhysicsRestore(walkerExplicit({ objects: [] }).physics); // a file with no physics key, as the door hands it on
		expect(get(scenePhysicsState_).play.walker).toBe(false);
		scenePhysicsRestore({ play: { ...NEW_SCENE_PHYSICS.play } });
		expect(get(scenePhysicsState_).play.walker).toBe(true);
		// ...and it is saved: a new scene is not at the defaults
		expect(scenePhysicsSnapshot()?.play?.walker).toBe(true);
		// ...but Clear does not count a new scene's start as a setup to warn about
		expect(scenePhysicsSetUp()).toBe(false);
		scenePhysicsRestore({ play: { ...NEW_SCENE_PHYSICS.play, simOnPlay: true } });
		expect(scenePhysicsSetUp()).toBe(true);
	});
	it('an older scene keeps the pin: no physics key, or a play block without walker, opened through step U05', () => {
		const opened = (/** @type {any} */ physics) => walkerExplicit({ objects: [], physics }).physics;
		scenePhysicsRestore(opened(undefined));
		expect(get(scenePhysicsState_).play.walker).toBe(false);
		scenePhysicsRestore(opened({ gravity: -9.81, play: { interaction: 'grab', grounded: true, simOnPlay: true } }));
		expect(get(scenePhysicsState_).play.walker).toBe(false);
		expect(get(scenePhysicsState_).play.grounded).toBe(true);
		// ...and an opened old scene left alone is no setup to warn about
		expect(scenePhysicsSetUp()).toBe(true); // (this one has simOnPlay)
		scenePhysicsRestore(opened(undefined));
		expect(scenePhysicsSetUp()).toBe(false);
		expect('walker' in DEFAULT_SCENE_PHYSICS.play).toBe(false);
	});
	it('always a boolean: a block that does not say is on, only true is on, anything else is off', () => {
		expect(normalizeScenePhysics({ play: { walker: true } }).play.walker).toBe(true);
		expect(normalizeScenePhysics({ play: {} }).play.walker).toBe(true);
		expect(normalizeScenePhysics({ play: { walker: false } }).play.walker).toBe(false);
		expect(normalizeScenePhysics({ play: { walker: null } }).play.walker).toBe(false);
		expect(normalizeScenePhysics({ play: { walker: 'yes' } }).play.walker).toBe(false);
	});
});

// 197-int (owner ruling, 8 Dec): read old, write new. A saved scene keeps the eye height it had.
describe('play.feet: where the walker\'s shown feet and eye stand', () => {
	it('an old file (no physics key, or a play block that does not say) loads with the old height, and a save writes it out', () => {
		scenePhysicsRestore(null);
		expect(get(scenePhysicsState_).play.feet).toBe('capsule');
		expect(scenePhysicsSnapshot()?.play?.feet).toBe('capsule');
		// ...which is not a setup for Clear to warn about
		expect(scenePhysicsSetUp()).toBe(false);
		scenePhysicsRestore({ gravity: -9.81, play: { interaction: 'grab', grounded: true, simOnPlay: true } });
		expect(get(scenePhysicsState_).play.feet).toBe('capsule');
		expect(scenePhysicsSnapshot()?.play?.feet).toBe('capsule');
		// the saved value reads back the same
		expect(normalizeScenePhysics(JSON.parse(JSON.stringify(scenePhysicsSnapshot()))).play.feet).toBe('capsule');
	});
	it('a new scene stands on the ground, and says so in its file', () => {
		expect(NEW_SCENE_PHYSICS.play.feet).toBe('ground');
		scenePhysicsRestore({ play: { ...NEW_SCENE_PHYSICS.play } });
		expect(get(scenePhysicsState_).play.feet).toBe('ground');
		expect(scenePhysicsSnapshot()?.play?.feet).toBe('ground');
		expect(scenePhysicsSetUp()).toBe(false);
	});
	it('a scene signature does not count the written-out old height as a change', () => {
		// an old file: no physics key; the same scene after a load builds the defaults with feet 'capsule' (and, 2.0,
		// the walker off that step U05 wrote out)
		scenePhysicsRestore(walkerExplicit({ objects: [] }).physics);
		expect(physicsForSignature(null)).toBe(null);
		expect(physicsForSignature(scenePhysicsSnapshot())).toBe(null);
		// an old file with a block of its own: the live block is that block plus feet
		const old = { gravity: -3, play: { interaction: 'grab', grounded: true, simOnPlay: true } };
		scenePhysicsRestore(old);
		const { changedAt: _a, ...live } = physicsForSignature(scenePhysicsSnapshot());
		const { changedAt: _b, ...file } = normalizeScenePhysics(old);
		delete (/** @type {any} */ (file.play).feet);
		expect(JSON.stringify(live)).toBe(JSON.stringify(file));
		// a new scene's 'ground' is in the signature
		expect(physicsForSignature({ play: { walker: true, feet: 'ground' } })).toEqual({ play: { walker: true, feet: 'ground' } });
	});
	it('an unknown value is the old height, not a guess', () => {
		expect(normalizeScenePhysics({ play: { feet: 'floor' } }).play.feet).toBe('capsule');
		expect(normalizeScenePhysics({ play: { feet: true } }).play.feet).toBe('capsule');
	});
	it('the walker presents the rest gap only for a scene that says ground', () => {
		const src = readFileSync(new URL('../../src/lib/charController.js', import.meta.url), 'utf8');
		expect(src).toMatch(/play\?\.feet === 'ground'/);
		expect(src).toMatch(/gapTarget = onGround \? restGapTarget\(feet, groundUnder, grounded\) : 0;/);
	});
});
