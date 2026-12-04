// mac-play-sim-successor: who takes a run over when its stepping peer has left, and when a take-over is refused.
import { describe, it, expect } from 'vitest';
import { pickSuccessor, takeOverVerdict } from '../../src/lib/simSuccessor.js';

const all = () => true;

describe('pickSuccessor', () => {
	it('the lowest id among the players left (the 29-F tie-break), never the one that left', () => {
		expect(pickSuccessor({ me: 'm', peers: ['a', 'z'], gone: 'a', playing: all }).pick).toBe('m');
		expect(pickSuccessor({ me: 'z', peers: ['m', 'b'], gone: 'b', playing: all }).pick).toBe('m');
	});

	it('every remaining peer reaches the same pick from its own view (me + its open links)', () => {
		const room = ['k1', 'k7', 'k3'];
		const picks = room.map((me) => pickSuccessor({ me, peers: room.filter((x) => x !== me), gone: 'k0', playing: all }).pick);
		expect(new Set(picks)).toEqual(new Set(['k1']));
	});

	it('only players in Play; a room of editors has no game to keep running', () => {
		const playing = (/** @type {string} */ id) => id === 'y';
		expect(pickSuccessor({ me: 'b', peers: ['y'], gone: 'a', playing }).pick).toBe('y');
		const r = pickSuccessor({ me: 'b', peers: ['c'], gone: 'a', playing: () => false });
		expect(r).toMatchObject({ pick: null, why: 'nobody-playing' });
	});

	it('an AI agent page never takes the world over', () => {
		expect(pickSuccessor({ me: 'm', peers: ['b'], gone: 'z', playing: all, agents: ['b'] }).pick).toBe('m');
		expect(pickSuccessor({ me: 'b', peers: [], gone: 'z', playing: all, agents: ['b'] }).why).toBe('nobody-playing');
	});

	it('under a roles map: viewers never (their messages are dropped), an admin first', () => {
		/** @type {Record<string, string>} */
		const roles = { a: 'viewer', b: 'editor', c: 'admin' };
		const roleOf = (/** @type {string} */ id) => roles[id];
		expect(pickSuccessor({ me: 'a', peers: ['b', 'c'], gone: 'h', playing: all, roleOf }).pick).toBe('c');
		expect(pickSuccessor({ me: 'a', peers: ['b'], gone: 'h', playing: all, roleOf }).pick).toBe('b');
		const v = pickSuccessor({ me: 'a', peers: ['d'], gone: 'h', playing: all, roleOf: () => 'viewer' });
		expect(v).toMatchObject({ pick: null, why: 'viewers-only' });
	});

	it('never me while my own signalling is down: a peer that is itself offline does not own the room game', () => {
		expect(pickSuccessor({ me: 'a', peers: ['b'], gone: 'h', playing: all, selfOffline: true }).pick).toBe('b');
		expect(pickSuccessor({ me: 'a', peers: [], gone: 'b', playing: all, selfOffline: true })).toMatchObject({ pick: null, why: 'nobody-playing' });
		expect(pickSuccessor({ me: 'a', peers: [], gone: 'b', playing: all, selfOffline: false }).pick).toBe('a');
	});

	it('no id yet: nothing to decide; a throwing reader counts as "not playing" / "no role"', () => {
		expect(pickSuccessor({ me: null, peers: ['b'] }).why).toBe('no-id');
		const r = pickSuccessor({
			me: 'm',
			peers: ['b'],
			gone: 'x',
			playing: (/** @type {string} */ id) => {
				if (id === 'b') throw new Error('x');
				return true;
			},
			roleOf: () => {
				throw new Error('y');
			}
		});
		expect(r.pick).toBe('m');
	});
});

describe('takeOverVerdict', () => {
	it('REFUSED while a stepper is present: ours, or a peer we believe steps', () => {
		expect(takeOverVerdict({ simulating: true, remote: null, me: 'm', pick: 'm', why: 'ok' })).toBe('present');
		expect(takeOverVerdict({ simulating: false, remote: 'a', me: 'm', pick: 'm', why: 'ok' })).toBe('present');
	});

	it('start when we are the pick, wait for the pick otherwise', () => {
		expect(takeOverVerdict({ simulating: false, remote: null, me: 'm', pick: 'm', why: 'ok' })).toBe('start');
		expect(takeOverVerdict({ simulating: false, remote: null, me: 'm', pick: 'b', why: 'ok' })).toBe('wait');
	});

	it('viewers only: the game pauses (and says so); nobody in Play: nothing', () => {
		expect(takeOverVerdict({ simulating: false, remote: null, me: 'm', pick: null, why: 'viewers-only' })).toBe('pause');
		expect(takeOverVerdict({ simulating: false, remote: null, me: 'm', pick: null, why: 'nobody-playing' })).toBe('none');
	});
});
