// SR2 (2.0.2): the grab indicator's table. A hold lives as long as the carrier's `held` stream.
import { describe, it, expect, beforeEach } from 'vitest';
import { noteRemoteHold, remoteHoldsNow, remoteHolderOf, clearRemoteHolds, HOLD_TTL_MS } from '../../src/lib/remoteHolds.js';

beforeEach(() => clearRemoteHolds());

describe('remoteHolds', () => {
	it('a held pose marks the sender as the holder', () => {
		noteRemoteHold('a', 'p1', true, 1000);
		expect(remoteHoldsNow(1010)).toEqual([{ uuid: 'a', peer: 'p1' }]);
		expect(remoteHolderOf('a', 1010)).toBe('p1');
	});
	it('ends by itself when the stream stops', () => {
		noteRemoteHold('a', 'p1', true, 1000);
		expect(remoteHoldsNow(1000 + HOLD_TTL_MS - 1)).toHaveLength(1);
		expect(remoteHoldsNow(1000 + HOLD_TTL_MS)).toEqual([]);
		expect(remoteHolderOf('a', 1000 + HOLD_TTL_MS)).toBeNull();
	});
	it("ends at once on the holder's own un-held pose (its release)", () => {
		noteRemoteHold('a', 'p1', true, 1000);
		noteRemoteHold('a', 'p1', false, 1050);
		expect(remoteHoldsNow(1060)).toEqual([]);
	});
	it("another peer's un-held pose (the physics stream) does not end it", () => {
		noteRemoteHold('a', 'p1', true, 1000);
		noteRemoteHold('a', 'stepper', false, 1050);
		expect(remoteHolderOf('a', 1060)).toBe('p1');
	});
	it('the newest held stream wins (a catch from another peer)', () => {
		noteRemoteHold('a', 'p1', true, 1000);
		noteRemoteHold('a', 'p2', true, 1100);
		expect(remoteHolderOf('a', 1110)).toBe('p2');
	});
	it('ignores a pose with no speaker or no object', () => {
		noteRemoteHold('', 'p1', true, 1000);
		noteRemoteHold('a', '', true, 1000);
		expect(remoteHoldsNow(1001)).toEqual([]);
	});
});
