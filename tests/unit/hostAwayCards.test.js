// host-away-cards: the two follow-up cards of host-away-followups.
//  1. a silent PAUSED stepper (its page frozen before its handler ran) is judged silent like a running one
//  2. the successor rule (the stepper LEFT) passes over a page that is away, as the frame-time vote does
import { describe, it, expect } from 'vitest';
import { stepperSilent, SILENT_MS } from '../../src/lib/simAway.js';
import { pickSuccessor, takeOverVerdict } from '../../src/lib/simSuccessor.js';

const now = 100000;

describe('card 1: a paused stepper that froze is silent', () => {
	const base = { now, heardAt: now - SILENT_MS - 1, beats: 4, linkOpen: true };
	it('paused and quiet past the limit: silent (was never judged)', () => {
		expect(stepperSilent(/** @type {any} */ ({ ...base, paused: true }))).toBe(true);
	});
	it('paused and still beating on its timer: not silent', () => {
		expect(stepperSilent(/** @type {any} */ ({ ...base, paused: true, heardAt: now - 1500 }))).toBe(false);
	});
	it('the guards still hold for a paused run (older build, closed link, hidden judge)', () => {
		expect(stepperSilent(/** @type {any} */ ({ ...base, paused: true, beats: 0 }))).toBe(false);
		expect(stepperSilent(/** @type {any} */ ({ ...base, paused: true, linkOpen: false }))).toBe(false);
		expect(stepperSilent(/** @type {any} */ ({ ...base, paused: true, selfHidden: true }))).toBe(false);
	});
});

describe('card 2: pickSuccessor reads away', () => {
	const facts = { me: 'c', peers: ['a', 'b', 'd'], gone: 'a', playing: () => true };
	it('an away page is passed over (was the lowest id)', () => {
		expect(pickSuccessor(facts).pick).toBe('b');
		const r = pickSuccessor({ ...facts, away: ['b'] });
		expect(r.pick).toBe('c');
		expect(r.eligible).toEqual(['c', 'd']);
	});
	it('every peer reaches the same pick from the same broadcast', () => {
		expect(pickSuccessor({ ...facts, me: 'd', peers: ['a', 'b', 'c'], away: ['b'] }).pick).toBe('c');
		expect(pickSuccessor({ ...facts, me: 'b', peers: ['a', 'c', 'd'], away: ['b'] }).pick).toBe('c');
	});
	it('an away admin is passed over too', () => {
		const roleOf = (/** @type {string} */ id) => (id === 'd' ? 'admin' : 'editor');
		expect(pickSuccessor({ ...facts, roleOf }).pick).toBe('d');
		expect(pickSuccessor({ ...facts, roleOf, away: ['d'] }).pick).toBe('b');
	});
	it('a room where every player is away keeps them (the run resumes when one is back)', () => {
		const r = pickSuccessor({ ...facts, away: ['b', 'c', 'd'] });
		expect(r.pick).toBe('b');
		expect(r.why).toBe('ok');
	});
	it('away does not make viewers eligible or change the verdicts', () => {
		const roleOf = (/** @type {string} */ id) => (id === 'c' ? 'editor' : 'viewer');
		expect(pickSuccessor({ ...facts, roleOf, away: ['c'] }).pick).toBe('c');
		const v = pickSuccessor({ ...facts, roleOf: () => 'viewer', away: ['b'] });
		expect(v.why).toBe('viewers-only');
		expect(takeOverVerdict({ simulating: false, remote: null, me: 'c', pick: v.pick, why: v.why })).toBe('pause');
	});
	it('the gone stepper and agents stay out whatever away says; no away = the rule as it was', () => {
		expect(pickSuccessor({ ...facts, agents: ['b'], away: ['c'] }).pick).toBe('d');
		expect(pickSuccessor({ ...facts, away: [] }).pick).toBe('b');
		expect(pickSuccessor({ ...facts, away: /** @type {any} */ (null) }).pick).toBe('b');
	});
});
