// @ts-nocheck
import { beforeEach, describe, expect, it } from 'vitest';
import { safeStorage } from '../../src/lib/safeStorage.js';
import { ROOMS_KEY, SCANS_ROOM_KEY, WANTS_ROOM_KEY, dropRoomWish, enteredWithout, noteAsked, entryFeatures, entryInit, entryMode, registerRoomKey, wantRoomAnchors, wantRoomScan } from '../../src/lib/xrEntry.js';

const PLAIN = ['local-floor', 'bounded-floor', 'hand-tracking', 'layers', 'depth-sorted-layers'];
beforeEach(() => {
	safeStorage.removeItem(ROOMS_KEY);
	safeStorage.removeItem(WANTS_ROOM_KEY);
	safeStorage.removeItem(SCANS_ROOM_KEY);
	registerRoomKey(() => null);
});
describe('what a headset session is asked with', () => {
	it('plain VR asks for no room data', () => expect(entryFeatures('immersive-vr')).toEqual(PLAIN));
	it('passthrough keeps the whole list', () => expect([...entryFeatures('immersive-ar')].sort()).toEqual([...PLAIN, 'anchors', 'plane-detection', 'hit-test', 'mesh-detection'].sort()));
	it('anchors in plain VR: a saved room, a room set now, or the wish', () => {
		safeStorage.setItem(ROOMS_KEY, '{"a":{}}');
		expect(entryFeatures('immersive-vr')).toContain('anchors');
		safeStorage.setItem(ROOMS_KEY, '{}');
		expect(entryFeatures('immersive-vr')).not.toContain('anchors');
		safeStorage.setItem(ROOMS_KEY, 'broken');
		expect(entryFeatures('immersive-vr')).not.toContain('anchors');
		registerRoomKey(() => 'room-1');
		expect(entryFeatures('immersive-vr')).toContain('anchors');
		registerRoomKey(() => null);
		expect(wantRoomAnchors()).toBe(true);
		expect(wantRoomAnchors()).toBe(false);
		expect(entryFeatures('immersive-vr')).toContain('anchors');
		dropRoomWish();
		expect(entryFeatures('immersive-vr')).not.toContain('anchors');
	});
	it('the planes in plain VR: only on a device that scans, and only the planes', () => {
		wantRoomScan();
		expect(entryFeatures('immersive-vr')).toEqual([...PLAIN, 'plane-detection']);
		wantRoomAnchors();
		expect(entryFeatures('immersive-vr')).toEqual([...PLAIN, 'anchors', 'plane-detection']);
		dropRoomWish();
		expect(entryFeatures('immersive-vr')).toEqual([...PLAIN, 'plane-detection']);
	});
	it('one init object reads the list again at every entry, and the session knows what it was asked with', () => {
		const init = entryInit('immersive-vr');
		expect(init.optionalFeatures).toEqual(PLAIN);
		const first = {}, second = {}, told = { enabledFeatures: ['anchors'] };
		for (const s of [first, told]) noteAsked(s, init);
		expect(enteredWithout(first, 'anchors')).toBe(true);
		expect(enteredWithout(told, 'anchors')).toBe(false);
		expect(enteredWithout({}, 'anchors')).toBe(false);
		wantRoomAnchors();
		expect(init.optionalFeatures).toContain('anchors');
		noteAsked(second, init);
		expect(enteredWithout(second, 'anchors')).toBe(false);
		expect(enteredWithout(first, 'anchors')).toBe(true);
	});
	it('the mode follows the Play preference', () => expect([entryMode(false), entryMode(true)]).toEqual(['immersive-vr', 'immersive-ar']));
});
