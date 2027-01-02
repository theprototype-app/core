// phone-host-handoff: the rules for a stepping peer that went away without leaving (src/lib/simAway.js)
import { describe, it, expect } from 'vitest';
import { pickAwayTarget, stepperSilent, startEpoch, nextEpoch, readEpoch, epochVerdict, resumeHoldMs, deviceOf, SILENT_MS, AWAY_GAP_MS, RESUME_HOLD_MS, JUDGE_LATE_MS } from '../../src/lib/simAway.js';
import { VOTE_STALE_MS, VOTE_EVERY_MS } from '../../src/lib/simPace.js';

const now = 100000;
/** @param {string} peerId @param {number} frameMs @param {string} [dev] @param {number} [age] */
const v = (peerId, frameMs, dev, age = 100) => ({ peerId, frameMs, at: now - age, ...(dev ? { dev } : {}) });

describe('pickAwayTarget: who takes the world from a page that is going away', () => {
	it('nobody voted: nobody', () => {
		expect(pickAwayTarget([], now)).toBe(null);
		expect(pickAwayTarget(/** @type {any} */ (null), now)).toBe(null);
	});
	it('a desktop before a faster phone', () => {
		expect(pickAwayTarget([v('a', 8, 'phone'), v('b', 30, 'desktop')], now)).toBe('b');
	});
	it('a desktop before a headset', () => {
		expect(pickAwayTarget([v('a', 11, 'vr'), v('b', 16, 'desktop')], now)).toBe('b');
	});
	it('among desktops the fastest frame, then the lowest id', () => {
		expect(pickAwayTarget([v('c', 16, 'desktop'), v('b', 9, 'desktop'), v('a', 20, 'desktop')], now)).toBe('b');
		expect(pickAwayTarget([v('c', 16, 'desktop'), v('b', 16, 'desktop')], now)).toBe('b');
	});
	it('phones only: the fastest phone still takes it', () => {
		expect(pickAwayTarget([v('a', 33, 'phone'), v('b', 17, 'phone')], now)).toBe('b');
	});
	it('a stale vote is a peer that stopped voting (hidden itself, or gone)', () => {
		expect(pickAwayTarget([v('a', 8, 'desktop', VOTE_STALE_MS + 1), v('b', 30, 'phone')], now)).toBe('b');
		expect(pickAwayTarget([v('a', 8, 'desktop', VOTE_STALE_MS + 1)], now)).toBe(null);
	});
	it('only a peer whose link is open, never an excluded one', () => {
		expect(pickAwayTarget([v('a', 8, 'desktop'), v('b', 30, 'desktop')], now, { open: ['b'] })).toBe('b');
		expect(pickAwayTarget([v('a', 8, 'desktop'), v('b', 30, 'desktop')], now, { exclude: ['a'] })).toBe('b');
		expect(pickAwayTarget([v('a', 8, 'desktop')], now, { open: [] })).toBe(null);
	});
	it('a vote without a device (an older build) ranks with the desktops', () => {
		expect(pickAwayTarget([v('a', 20), v('b', 10, 'phone')], now)).toBe('a');
	});
	it('a broken vote is skipped', () => {
		expect(pickAwayTarget([/** @type {any} */ ({ peerId: '', frameMs: 5, at: now }), v('a', NaN, 'desktop'), v('b', 0, 'desktop'), v('c', 40, 'phone')], now)).toBe('c');
	});
	it('this leaf and simPace agree on what a fresh vote is', () => {
		expect(pickAwayTarget([v('a', 8, 'desktop', VOTE_STALE_MS)], now)).toBe('a');
	});
});

describe('stepperSilent: a stepper whose link is up but whose page stopped', () => {
	const base = { now, heardAt: now - SILENT_MS - 1, beats: 3, linkOpen: true };
	it('silent past the limit', () => expect(stepperSilent(base)).toBe(true));
	it('not yet at the limit', () => expect(stepperSilent({ ...base, heardAt: now - SILENT_MS })).toBe(false));
	it('a closed link is the reconnect window\'s business, not this rule\'s', () => expect(stepperSilent({ ...base, linkOpen: false })).toBe(false));
	it('a stepper that never beat (an older build) is never judged', () => expect(stepperSilent({ ...base, beats: 0 })).toBe(false));
	// host-away-cards: was 'a paused run is not silence' (false). A paused stepper beats on its timer every round, so a
	// paused page frozen before its handler ran goes quiet too and is judged like a running one (hostAwayCards.test.js)
	it('a paused run is judged like a running one', () => expect(stepperSilent(/** @type {any} */ ({ ...base, paused: true }))).toBe(true));
	it('a hidden judge does not judge', () => expect(stepperSilent({ ...base, selfHidden: true })).toBe(false));
	it('a judge whose own timer stalled skips the round', () => {
		expect(stepperSilent({ ...base, roundLateMs: JUDGE_LATE_MS + 1 })).toBe(false);
		expect(stepperSilent({ ...base, roundLateMs: VOTE_EVERY_MS })).toBe(true);
	});
	it('the limit clears a hidden tab\'s 1 s timers and two lost rounds', () => expect(SILENT_MS).toBeGreaterThan(VOTE_EVERY_MS * 3));
});

describe('the epoch: one world, ordered claims', () => {
	it('each start is one above the highest seen', () => {
		expect(nextEpoch(0)).toBe(1);
		expect(nextEpoch(7)).toBe(8);
		expect(nextEpoch(NaN)).toBe(1);
		expect(nextEpoch(-3)).toBe(1);
	});
	it('a moved run outranks the page it left; a person\'s own Play does not outrank a run in the room', () => {
		expect(startEpoch(0, false)).toBe(1);
		expect(startEpoch(0, true)).toBe(1);
		expect(startEpoch(1, true)).toBe(2);
		expect(startEpoch(1, false)).toBe(1);
		expect(startEpoch(5, false)).toBe(5);
		expect(startEpoch(NaN, false)).toBe(1);
		// a forced second Play beside a run it has heard: equal epochs, so the lower-id rule decides
		expect(epochVerdict(startEpoch(1, false), 1)).toBe(null);
		// a Play after a succession still outranks the page that slept through it
		expect(epochVerdict(1, startEpoch(2, false))).toBe('theirs');
	});
	it('reads a wire epoch, refuses anything else', () => {
		expect(readEpoch(4)).toBe(4);
		expect(readEpoch(4.7)).toBe(4);
		for (const bad of [0, -1, NaN, Infinity, '4', null, undefined, {}, 2 ** 41]) expect(readEpoch(bad)).toBe(null);
	});
	it('the higher epoch keeps the world, whatever the ids', () => {
		expect(epochVerdict(3, 4)).toBe('theirs');
		expect(epochVerdict(4, 3)).toBe('mine');
	});
	it('equal epochs are a simultaneous start: the lower-id rule decides', () => expect(epochVerdict(3, 3)).toBe(null));
	it('an older build sends none: the lower-id rule decides', () => {
		expect(epochVerdict(3, undefined)).toBe(null);
		expect(epochVerdict(null, 3)).toBe(null);
		expect(epochVerdict(undefined, undefined)).toBe(null);
	});
	it('the handoff chain is strictly ordered: host 1 -> away target 2 -> a successor 3', () => {
		const host = nextEpoch(0);
		const target = nextEpoch(host);
		const successor = nextEpoch(target);
		expect([host, target, successor]).toEqual([1, 2, 3]);
		expect(epochVerdict(host, successor)).toBe('theirs'); // the woken host yields
		expect(epochVerdict(successor, host)).toBe('mine'); // the successor keeps
	});
});

describe('resumeHoldMs: a page that wakes reads its mail before it steps', () => {
	it('an ordinary frame gap: no hold', () => expect(resumeHoldMs(16, true)).toBe(0));
	it('a stall under the away gap: no hold', () => expect(resumeHoldMs(AWAY_GAP_MS, true)).toBe(0));
	it('back from away with peers: hold', () => expect(resumeHoldMs(AWAY_GAP_MS + 1, true)).toBe(RESUME_HOLD_MS));
	it('alone: nobody could have taken the run', () => expect(resumeHoldMs(60000, false)).toBe(0));
	it('the away gap is shorter than the silence limit (a deposed stepper always holds)', () => expect(AWAY_GAP_MS).toBeLessThan(SILENT_MS));
});

describe('deviceOf', () => {
	it('a desktop', () => expect(deviceOf({ ua: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/142', coarse: false })).toBe('desktop'));
	it('a phone by its UA', () => expect(deviceOf({ ua: 'Mozilla/5.0 (Linux; Android 15) Chrome/142 Mobile Safari', coarse: true })).toBe('phone'));
	it('a tablet with a desktop UA by its pointer', () => expect(deviceOf({ ua: 'Mozilla/5.0 (Macintosh)', coarse: true })).toBe('phone'));
	it('a headset', () => expect(deviceOf({ ua: 'Mozilla/5.0 OculusBrowser/40 Mobile VR', coarse: true })).toBe('vr'));
	it('no facts: a desktop', () => expect(deviceOf(/** @type {any} */ (undefined))).toBe('desktop'));
});
