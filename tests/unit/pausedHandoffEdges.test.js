// paused-handoff-edges: the three edge cards of host-away-cards.
//  1. the leave path (physicsPeerDisconnected) hands a PAUSED run over paused, as the away and silent paths do
//  2. a HIDDEN (not frozen) paused stepper whose handler did not run keeps beating on its timers: it is judged away
//     by its `linkaway`, not by its beats alone
//  3. a paused run goes to a page that keeps it paused; an older build (which starts it running) is the pick only
//     when it would start anyway (the stepper left) or nobody else can, and then the pick says `resumes`
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { stepperSilent, SILENT_MS } from '../../src/lib/simAway.js';
import { pickSuccessor, takeOverVerdict } from '../../src/lib/simSuccessor.js';

const now = 100000;

describe('card 1: the leave path carries the paused flag', () => {
	// physics.js does not load in vitest (Rapier, stores of the whole app); the e2e case `leavepaused` drives the path.
	// This row pins the wiring that case proves: the flag is read BEFORE remoteSimPaused is cleared, and passed on.
	const src = fs.readFileSync(path.resolve(__dirname, '../../src/lib/physics.js'), 'utf8');
	const body = src.slice(src.indexOf('export function physicsPeerDisconnected'), src.indexOf('// B5: drop that peer'));
	it('reads remoteSimPaused before it clears it, and arms the succession with it', () => {
		const read = body.indexOf('const paused = get(remoteSimPaused) === true');
		const clear = body.indexOf('remoteSimPaused.set(false)');
		expect(read).toBeGreaterThan(0);
		expect(clear).toBeGreaterThan(read);
		expect(body).toContain('armSuccession(peerId, false, false, paused)');
	});
});

describe('card 2: a hidden paused stepper is judged by its linkaway', () => {
	// still beating on its timer (heard 1.5 s ago): before, never silent while hidden
	const base = { now, heardAt: now - 1500, beats: 9, linkOpen: true };
	it('hidden past SILENT_MS: silent although it beats', () => {
		expect(stepperSilent({ ...base, awaySince: now - SILENT_MS - 1 })).toBe(true);
	});
	it('hidden only a moment, or visible: the beats decide as before', () => {
		expect(stepperSilent({ ...base, awaySince: now - 1000 })).toBe(false);
		expect(stepperSilent({ ...base, awaySince: 0 })).toBe(false);
		expect(stepperSilent(base)).toBe(false);
		expect(stepperSilent({ ...base, heardAt: now - SILENT_MS - 1 })).toBe(true);
	});
	it('the guards still hold (an older build, a closed link, a hidden judge, a stalled judge)', () => {
		const away = { ...base, awaySince: now - SILENT_MS - 1 };
		expect(stepperSilent({ ...away, beats: 0 })).toBe(false);
		expect(stepperSilent({ ...away, linkOpen: false })).toBe(false);
		expect(stepperSilent({ ...away, selfHidden: true })).toBe(false);
		expect(stepperSilent({ ...away, roundLateMs: 5000 })).toBe(false);
	});
});

describe('card 3: a paused run prefers a page that keeps it paused', () => {
	// b is an older build (no takesPaused in its votes); c and d keep a paused run paused
	const facts = { me: 'c', peers: ['a', 'b', 'd'], gone: 'a', playing: () => true, pausedTakers: ['c', 'd'] };
	it('a running run: the rule as it was (the lowest id, older or not)', () => {
		expect(pickSuccessor(facts)).toEqual({ pick: 'b', eligible: ['b', 'c', 'd'], why: 'ok' });
		expect(pickSuccessor({ ...facts, paused: false, olderStarts: false }).pick).toBe('b');
	});
	it('silent or away stepper (an older build would never start): the first taker, on every taker', () => {
		const r = pickSuccessor({ ...facts, paused: true, olderStarts: false });
		expect(r.pick).toBe('c');
		expect(r.resumes).toBeUndefined();
		expect(pickSuccessor({ ...facts, me: 'd', peers: ['a', 'b', 'c'], paused: true, olderStarts: false }).pick).toBe('c');
		expect(takeOverVerdict({ simulating: false, remote: null, me: 'c', pick: r.pick, why: r.why })).toBe('start');
	});
	it('the stepper left (an older build starts by itself): its pick stands and says the game resumes', () => {
		const r = pickSuccessor({ ...facts, paused: true, olderStarts: true });
		expect(r).toEqual({ pick: 'b', eligible: ['b', 'c', 'd'], why: 'ok', resumes: true });
		expect(takeOverVerdict({ simulating: false, remote: null, me: 'c', pick: r.pick, why: r.why })).toBe('wait');
	});
	it('no taker among the eligible: the older pick, with resumes', () => {
		const r = pickSuccessor({ ...facts, paused: true, olderStarts: false, playing: (id) => id !== 'c' && id !== 'd' });
		expect(r).toEqual({ pick: 'b', eligible: ['b'], why: 'ok', resumes: true });
	});
	it('the pick keeps it paused: no change, no resumes', () => {
		expect(pickSuccessor({ ...facts, paused: true, olderStarts: true, pausedTakers: ['b', 'c', 'd'] })).toEqual({ pick: 'b', eligible: ['b', 'c', 'd'], why: 'ok' });
	});
	it('an admin first among the takers too', () => {
		const roleOf = (/** @type {string} */ id) => (id === 'd' ? 'admin' : 'editor');
		expect(pickSuccessor({ ...facts, roleOf, paused: true, olderStarts: false, pausedTakers: ['c', 'd'] }).pick).toBe('d');
		const older = { ...facts, roleOf: (/** @type {string} */ id) => (id === 'b' ? 'admin' : 'editor'), paused: true };
		expect(pickSuccessor({ ...older, olderStarts: false }).pick).toBe('c');
		expect(pickSuccessor({ ...older, olderStarts: true })).toMatchObject({ pick: 'b', resumes: true });
	});
	it('away, agents and viewers still stay out of a paused pick', () => {
		expect(pickSuccessor({ ...facts, paused: true, olderStarts: false, away: ['c'] }).pick).toBe('d');
		expect(pickSuccessor({ ...facts, paused: true, olderStarts: false, agents: ['c'] }).pick).toBe('d');
		const roleOf = (/** @type {string} */ id) => (id === 'c' ? 'viewer' : 'editor');
		expect(pickSuccessor({ ...facts, paused: true, olderStarts: false, roleOf }).pick).toBe('d');
	});
});
