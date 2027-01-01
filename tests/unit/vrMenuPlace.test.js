// where a hand panel stands (vr/menuPlaceCore.js): the lone hand, the choice, an opening keeps its place
import { describe, it, expect, beforeEach } from 'vitest';
import { noteTracked, loneHand, wantsFront, askPlace, frontSince, resetMenuPlace, menuPlaceOf, LONE_MS, EPISODE_FRAMES } from '../../src/lib/vr/menuPlaceCore.js';

beforeEach(() => resetMenuPlace());

describe('the lone hand', () => {
	it('one hand alone counts only after two seconds', () => {
		expect(noteTracked(0, ['left', 'right'])).toBe(null);
		expect(noteTracked(100, ['right'])).toBe(null);
		expect(noteTracked(100 + LONE_MS - 1, ['right'])).toBe(null);
		expect(noteTracked(100 + LONE_MS, ['right'])).toBe('right');
		expect(loneHand()).toBe('right');
	});
	it('a loss of tracking under two seconds changes nothing', () => {
		noteTracked(0, ['left', 'right']);
		noteTracked(10, ['left']);
		noteTracked(1500, ['left']);
		expect(noteTracked(1600, ['left', 'right'])).toBe(null);
		expect(noteTracked(1700 + LONE_MS - 200, ['left', 'right'])).toBe(null);
	});
	it('the second hand back ends it at once; no hand at all is not one-handed', () => {
		noteTracked(0, ['left']);
		noteTracked(LONE_MS, ['left']);
		expect(noteTracked(LONE_MS + 16, ['left', 'right'])).toBe(null);
		noteTracked(5000, []);
		expect(noteTracked(5000 + LONE_MS * 2, [])).toBe(null);
	});
	it('the other hand alone starts its own two seconds', () => {
		noteTracked(0, ['left']);
		noteTracked(LONE_MS, ['left']);
		expect(noteTracked(LONE_MS + 16, ['right'])).toBe(null);
		expect(noteTracked(LONE_MS * 2 + 16, ['right'])).toBe('right');
	});
});

describe('the choice', () => {
	it('automatic: in front only with a lone hand or One-handed on', () => {
		expect(wantsFront('auto', false)).toBe(false);
		expect(wantsFront('auto', true)).toBe(true);
		noteTracked(0, ['left']);
		noteTracked(LONE_MS, ['left']);
		expect(wantsFront('auto', false)).toBe(true);
		expect(wantsFront('hand', true)).toBe(false);
		expect(wantsFront('front', false)).toBe(true);
	});
	it('reads an unknown stored value as automatic', () => {
		expect(menuPlaceOf('front')).toBe('front');
		expect(menuPlaceOf('hand')).toBe('hand');
		expect(menuPlaceOf('x')).toBe('auto');
	});
});

describe('an opening keeps its place', () => {
	/** frames pass (two hands tracked, so nobody is alone) @param {number} n */
	const frames = (n) => { for (let i = 0; i < n; i++) noteTracked(0, ['left', 'right']); };
	it('on the hand, then the other hand is lost: it moves in front once and stays when the hand is back', () => {
		expect(askPlace(0, false).front).toBe(false);
		expect(frontSince()).toBe(-Infinity);
		frames(1);
		const moved = askPlace(16, true);
		expect(moved.front).toBe(true);
		expect(moved.anchor).toBe(null);
		moved.set('A');
		expect(frontSince()).toBe(16);
		frames(1);
		const stays = askPlace(32, false);
		expect(stays.front).toBe(true);
		expect(stays.anchor).toBe('A');
	});
	it('the next opening is on the hand again, and a new opening in front takes a new place', () => {
		askPlace(0, true).set('A');
		frames(EPISODE_FRAMES + 1);
		expect(askPlace(100, false).front).toBe(false);
		frames(EPISODE_FRAMES + 1);
		askPlace(2000, true).set('B');
		frames(EPISODE_FRAMES + 1);
		expect(askPlace(3000, true).anchor).toBe(null);
	});
	it('panels asked for in the same opening share the place, however long a frame took', () => {
		askPlace(0, true).set('A');
		frames(EPISODE_FRAMES);
		expect(askPlace(60000, true).anchor).toBe('A');
	});
});
