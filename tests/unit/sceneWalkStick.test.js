// @ts-nocheck
// A scene switches the phone's walk stick off without a module; one that asks for the stick by name keeps it.
import { expect, it } from 'vitest';
import { get } from 'svelte/store';
import { normalizeScenePhysics, setScenePhysics, scenePlay } from '../../src/lib/scenePhysics.js';
import { resolveTouchControls } from '../../src/lib/touchActions.js';
import { SCENE_PLAY_FIELDS, playPartial, readPatch } from '../../src/lib/ai/propPaths/areas/sceneFieldsCore.js';

it('is saved only when off, and comes back on', () => {
	expect('walkStick' in normalizeScenePhysics({ play: { walkStick: true } }).play).toBe(false);
	expect(normalizeScenePhysics({ play: { walkStick: false } }).play.walkStick).toBe(false);
	setScenePhysics({ play: { walkStick: false } });
	expect(get(scenePlay).walkStick).toBe(false);
	setScenePhysics({ play: { walkStick: true } });
	expect('walkStick' in get(scenePlay)).toBe(false);
});
it('takes the stick away and leaves looking; a module that declares it wins', () => {
	expect(resolveTouchControls({ walk: true })).toMatchObject({ stick: true, look: true });
	expect(resolveTouchControls({ walk: true, walkStick: false })).toMatchObject({ stick: false, look: true });
	expect(resolveTouchControls({ walkStick: false, declared: [{ owner: 'race', stick: true, actions: [] }] }).stick).toBe(true);
});
it('the AI sets it by path', () => {
	const { values, errors } = readPatch('play', SCENE_PLAY_FIELDS, { 'play.walkStick': false });
	expect(errors ?? {}).toEqual(Array.isArray(errors) ? [] : {});
	expect(playPartial({}, values).walkStick).toBe(false);
});
it('the AI picks the free mouse cursor, and the locked one again', () => {
	const set = (v) => {
		const { values } = readPatch('play', SCENE_PLAY_FIELDS, { 'play.cursor': v });
		setScenePhysics({ play: playPartial(get(scenePlay), values) });
		return get(scenePlay).cursor;
	};
	expect(set('free')).toBe('free');
	expect(set('locked')).toBe(undefined); // locked is the default, not saved
});
