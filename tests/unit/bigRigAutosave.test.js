// A7: a crash copy over its limit leaves out the biggest rigged models' files only when that makes it fit, and says which.
import { describe, expect, it } from 'vitest';
import { snapshotWithoutBiggest } from '../../src/lib/autosave.js';

const MB = 1024 * 1024;
const rig = (/** @type {string} */ name, /** @type {number} */ mb) => ({ uuid: 'u-' + name, name, bytes: 'A'.repeat(mb * MB) });
const snap = (/** @type {any[]} */ ...animated) => ({ animated, scene: { nodes: animated.filter((a) => a.name !== 'hidden').map((a) => ({ extras: { __uuid: a.uuid } })) }, graphs: {} });

describe('an autosave over its limit', () => {
	it('is left alone when it fits', () => {
		expect(snapshotWithoutBiggest(snap(rig('a', 20), rig('b', 20)), 50 * MB)).toBe(null);
	});
	it('leaves out the largest first, and no more than needed', () => {
		const before = snap(rig('small', 5), rig('mid', 20), rig('big', 40));
		const out = snapshotWithoutBiggest(before, 50 * MB);
		expect(out?.leftOut).toEqual(['big']);
		expect(out?.animated.map((/** @type {any} */ e) => e.name)).toEqual(['small', 'mid']);
		expect(before.animated).toHaveLength(3);
	});
	it('cuts models of an ordinary size too: a crash copy short of one is worth more than none', () => {
		const out = snapshotWithoutBiggest(snap(...Array.from({ length: 5 }, (_, i) => rig('n' + i, 11))), 50 * MB);
		expect(out?.leftOut).toHaveLength(1);
	});
	it('never drops one whose still shape is not in the copy', () => {
		expect(snapshotWithoutBiggest(snap(rig('hidden', 60)), 50 * MB)).toBe(null);
	});
});
