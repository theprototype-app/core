// @ts-nocheck
// a run's hand-over notice counts only from the peer this device knows as the one that steps the run
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';

vi.mock('$lib/geometries.svelte.js', () => ({ createGroup: () => '' }));
vi.mock('../../src/lib/geometries.svelte.js', () => ({ createGroup: () => '' }));

import { applySimHandoff, applySimulate, physicsPace, remoteSimulating, runMoving, physicsPeerDisconnected } from '../../src/lib/physics';
import { peers } from '../../src/stores/appStore';

const notice = (to = 'me') => ({ type: 'simhandoff', to, velocities: {}, before: {} });

describe('a hand-over notice', () => {
	beforeEach(() => {
		peers.set({ peer: { id: 'me' }, send() {}, openedPeers: [] });
		physicsPeerDisconnected('a');
		physicsPeerDisconnected('b');
		remoteSimulating.set(null);
	});
	it('is not taken while no run is on', () => {
		applySimHandoff(notice(), 'b');
		expect(physicsPace().pendingHandoff).toBe(null);
		expect(runMoving()).toBe(false);
	});
	it('is not taken from another peer than the one that steps', () => {
		remoteSimulating.set('a');
		applySimHandoff(notice(), 'b');
		expect(physicsPace().pendingHandoff).toBe(null);
	});
	it('is not taken when it names another device', () => {
		remoteSimulating.set('a');
		applySimHandoff(notice('c'), 'a');
		expect(physicsPace().pendingHandoff).toBe(null);
	});
	it('is taken from the peer that steps, and that peer leaving ends it', () => {
		remoteSimulating.set('a');
		applySimHandoff(notice(), 'a');
		expect(physicsPace().pendingHandoff).toBe('a');
		expect(runMoving()).toBe(true);
		physicsPeerDisconnected('a');
		expect(physicsPace().pendingHandoff).toBe(null);
	});
});
