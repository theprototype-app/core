// paused-handoff-edges, the frozen case (the card #1009 left open).
// A paused stepper FREEZES; a newer page holds the run, paused. An older build never judged the frozen stepper, so
// when that stepper's link ends its own leave path starts the run RUNNING, with no epoch. The lower id decides:
//   - the newer holder has it: it keeps the run (paused) and tells the older page, which gives way: no flip
//   - the older page has it: the room runs again. That flip stands, and every newer page SAYS so, once.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { epochVerdict } from '../../src/lib/simAway.js';
import { simulateVerdict } from '../../src/lib/simAuthority.js';
import { olderResumesPaused } from '../../src/lib/simSuccessor.js';

const NEW = 'peer-n'; // holds the run paused, epoch 3
const NEW2 = 'peer-n2'; // a newer spectator watching NEW
/** @param {string | null} theirs */
const olderStart = (theirs) => ({ running: true, paused: false, epoch: null, theirs });

describe('who keeps the run: the lower id, because the older claim has no epoch', () => {
	it('an absent epoch decides nothing', () => {
		expect(epochVerdict(3, null)).toBe(null);
		expect(epochVerdict(3, undefined)).toBe(null);
	});
	it('the older page has the lower id: the holder yields, a spectator adopts', () => {
		expect(simulateVerdict({ running: true, mine: NEW, theirs: 'peer-a-old', simulating: true, remote: null })).toBe('yield');
		expect(simulateVerdict({ running: true, mine: NEW2, theirs: 'peer-a-old', simulating: false, remote: NEW })).toBe('adopt');
	});
	it('the holder has the lower id: it keeps the run and a spectator ignores the older start (no flip)', () => {
		expect(simulateVerdict({ running: true, mine: NEW, theirs: 'peer-z-old', simulating: true, remote: null })).toBe('keep');
		expect(simulateVerdict({ running: true, mine: NEW2, theirs: 'peer-z-old', simulating: false, remote: NEW })).toBe('ignore');
	});
});

describe('olderResumesPaused: the flip is recognised on every newer page', () => {
	it('the holder that yields its paused run', () => {
		expect(olderResumesPaused({ ...olderStart('peer-a-old'), verdict: 'yield', heldPaused: true, held: NEW })).toBe(true);
	});
	it('a spectator that adopts the older start over the paused stepper it watched', () => {
		expect(olderResumesPaused({ ...olderStart('peer-a-old'), verdict: 'adopt', heldPaused: true, held: NEW })).toBe(true);
	});
	it('not when the run was running: an ordinary race, the ordinary toast', () => {
		expect(olderResumesPaused({ ...olderStart('peer-a-old'), verdict: 'yield', heldPaused: false, held: NEW })).toBe(false);
	});
	it('not when the start carries an epoch (a build that knows the paused rule) or is itself paused', () => {
		expect(olderResumesPaused({ ...olderStart('peer-a'), epoch: 4, verdict: 'yield', heldPaused: true, held: NEW })).toBe(false);
		expect(olderResumesPaused({ ...olderStart('peer-a'), paused: true, verdict: 'adopt', heldPaused: true, held: NEW })).toBe(false);
	});
	it('not when this page keeps or ignores the claim (the holder has the lower id: nothing changed)', () => {
		expect(olderResumesPaused({ ...olderStart('peer-z-old'), verdict: 'keep', heldPaused: true, held: NEW })).toBe(false);
		expect(olderResumesPaused({ ...olderStart('peer-z-old'), verdict: 'ignore', heldPaused: true, held: NEW })).toBe(false);
	});
	it('not for a stop, a start with no sender id, or the same stepper again (its own resume)', () => {
		expect(olderResumesPaused({ running: false, epoch: null, theirs: 'peer-a-old', verdict: 'clear', heldPaused: true, held: NEW })).toBe(false);
		expect(olderResumesPaused({ ...olderStart(null), verdict: 'adopt', heldPaused: true, held: NEW })).toBe(false);
		expect(olderResumesPaused({ ...olderStart(NEW), verdict: 'adopt', heldPaused: true, held: NEW })).toBe(false);
		expect(olderResumesPaused(/** @type {any} */ (undefined))).toBe(false);
	});
});

describe('the wiring in physics.js (it does not load in vitest)', () => {
	const src = fs.readFileSync(path.resolve(__dirname, '../../src/lib/physics.js'), 'utf8');
	const apply = src.slice(src.indexOf('export function applySimulate'), src.indexOf('// ---- 78 F25: the slow-initiator handoff'));
	const note = src.slice(src.indexOf('function noteSuccessor'), src.indexOf('export function maybeTakeOverSimulation'));
	it('the paused state is read before the yield stops our run', () => {
		const read = apply.indexOf('const olderResumed = olderResumesPaused(');
		const stop = apply.indexOf('stopSimulation({ yielded: true })');
		expect(read).toBeGreaterThan(0);
		expect(stop).toBeGreaterThan(read);
		expect(apply).toContain('heldPaused: stepping ? get(simPaused) === true : !!watched && get(remoteSimPaused) === true');
	});
	it('the notice replaces the race toast and the "is simulating" toast, and is counted', () => {
		expect(apply).toContain("noteSuccessor(theirs, before, peer, data?.paused === true, olderResumed)");
		expect(apply).toContain('!data?.handoff && !olderResumed');
		const said = note.slice(note.indexOf('if (olderResumed) {'), note.indexOf('if (!knewLeft && !oldGone) return;'));
		expect(said).toContain('resumedByOlder++');
		expect(said).toContain('so the game is running again');
		expect(said).toContain('PLAY_NOTICE_USERS');
	});
});
