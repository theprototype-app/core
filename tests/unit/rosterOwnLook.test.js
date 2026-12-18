import { describe, it, expect } from 'vitest';
import { ownRowLook } from '../../src/lib/rosterKindCore.js';

// people-opens-late: the host re-shares its roster when a peer's OWN row brings a new name or avatar
describe('ownRowLook: what a peer row says about how it looks in People', () => {
	const rows = [['h1', 'Guest 1', ''], ['b2', '', ''], ['c3', 'Ana', '', null, null, { color: 'red' }]];
	it('is empty for a peer the roster has no row for', () => {
		expect(ownRowLook(rows, 'zz')).toBe('');
		expect(ownRowLook(/** @type {any} */ (null), 'zz')).toBe('');
	});
	it('changes when the row gains a name (the newcomer naming itself)', () => {
		const before = ownRowLook(rows, 'b2');
		const after = ownRowLook([['h1', 'Guest 1', ''], ['b2', 'Guest 2', '']], 'b2');
		expect(after).not.toBe(before);
	});
	it('changes when the avatar changes, not when another row does', () => {
		const before = ownRowLook(rows, 'c3');
		expect(ownRowLook([rows[0], rows[1], ['c3', 'Ana', '', null, null, { color: 'blue' }]], 'c3')).not.toBe(before);
		expect(ownRowLook([['h1', 'Someone', ''], rows[1], rows[2]], 'c3')).toBe(before);
	});
	it('ignores a row slot it does not show (kind/presence meta)', () => {
		const before = ownRowLook(rows, 'c3');
		expect(ownRowLook([rows[0], rows[1], ['c3', 'Ana', '', null, null, { color: 'red' }, { presence: 'busy' }]], 'c3')).toBe(before);
	});
	it('does not throw on an avatar it cannot serialise', () => {
		/** @type {any} */ const cyc = {};
		cyc.self = cyc;
		expect(() => ownRowLook([['x', 'X', '', null, null, cyc]], 'x')).not.toThrow();
	});
});
