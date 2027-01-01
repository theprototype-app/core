// where a hand panel stands (vr/menuPlaceCore.js): the lone hand, the choice, an opening keeps its place
import { describe, it, expect, beforeEach } from 'vitest';
import { noteTracked, loneHand, wantsFront, askPlace, frontStands, strayed, resetMenuPlace, menuPlaceOf, LONE_MS, EPISODE_FRAMES, STRAY_M, BEHIND_MS } from '../../src/lib/vr/menuPlaceCore.js';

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
		expect(askPlace(false).front).toBe(false);
		expect(frontStands()).toBe(false);
		frames(1);
		const moved = askPlace(true);
		expect(moved.front).toBe(true);
		expect(moved.anchor).toBe(null);
		moved.set('A');
		expect(frontStands()).toBe(true);
		frames(1);
		const stays = askPlace(false);
		expect(stays.front).toBe(true);
		expect(stays.anchor).toBe('A');
	});
	it('the next opening is on the hand again, and a new opening in front takes a new place', () => {
		askPlace(true).set('A');
		frames(EPISODE_FRAMES + 1);
		expect(frontStands()).toBe(false);
		expect(askPlace(false).front).toBe(false);
		frames(EPISODE_FRAMES + 1);
		askPlace(true).set('B');
		frames(EPISODE_FRAMES + 1);
		expect(askPlace(true).anchor).toBe(null);
	});
	it('panels asked for in the same opening share the place', () => {
		askPlace(true).set('A');
		frames(EPISODE_FRAMES);
		expect(askPlace(true).anchor).toBe('A');
	});
});

describe('the hand that was pointing keeps pointing while its panel stands', () => {
	it('the second hand comes back: still the lone hand until the panel closes', () => {
		noteTracked(0, ['left']);
		noteTracked(LONE_MS, ['left']);
		askPlace(true).set('A');
		noteTracked(LONE_MS + 16, ['left', 'right']); // the right hand is back
		askPlace(false);
		expect(loneHand()).toBe('left');
		for (let i = 0; i < EPISODE_FRAMES + 1; i++) noteTracked(LONE_MS + 32, ['left', 'right']); // the panel closed
		expect(loneHand()).toBe(null);
	});
	it('a panel put in front by the setting, with both hands, names no lone hand', () => {
		noteTracked(0, ['left', 'right']);
		askPlace(true).set('A');
		expect(loneHand()).toBe(null);
	});
});

describe('left behind, a panel in front comes in front once more', () => {
	it('walked further than the limit from it: at once', () => {
		askPlace(true).set('A');
		expect(strayed(0, STRAY_M - 0.01, false)).toBe(false);
		expect(strayed(0, STRAY_M + 0.01, false)).toBe(true);
	});
	it('behind the person: only after the time, and looking back at it starts the time again', () => {
		askPlace(true).set('A');
		expect(strayed(1000, 0.65, true)).toBe(false);
		expect(strayed(1000 + BEHIND_MS - 1, 0.65, true)).toBe(false);
		expect(strayed(1000 + BEHIND_MS - 1, 0.65, false)).toBe(false);
		expect(strayed(1000 + BEHIND_MS + 5, 0.65, true)).toBe(false);
		expect(strayed(1000 + BEHIND_MS * 2 + 5, 0.65, true)).toBe(true);
	});
	it('a new place starts the time again', () => {
		const p = askPlace(true);
		p.set('A');
		strayed(0, 0.65, true);
		p.set('B');
		expect(strayed(BEHIND_MS + 1, 0.65, true)).toBe(false);
	});
});
