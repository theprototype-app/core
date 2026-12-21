// an agent's page whose link to its host dropped for a moment: what it changed itself meanwhile goes back to the host,
// nothing else of its world does (editStamps.ownNewerRoots, lockHeld.heardBeforeHeal)
import { describe, it, expect, beforeEach } from 'vitest';
import { noteEditMessage, ownNewerRoots, clearEditStamps } from '../../src/lib/editStamps';
import { noteHeard, noteLinkHealed, heardBeforeHeal, forgetLink, LOCK_HEAL_FLOOR_MS } from '../../src/lib/lockHeld';

const move = (/** @type {string} */ uuid) => ({ type: 'move', uuid, pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] });
const root = (/** @type {string} */ uuid, /** @type {string[]} */ parts = []) => ({ uuid, ids: [uuid, ...parts] });

describe('ownNewerRoots', () => {
	beforeEach(() => clearEditStamps());

	it('gives back only what this page changed itself after the drop, newer than the host', () => {
		noteEditMessage(move('before'), 100); // before the drop: the host has it
		noteEditMessage(move('mine'), 300); // during the drop
		noteEditMessage(move('hostNewer'), 300);
		noteEditMessage(move('heard'), 300, { from: 'H', holds: () => true }); // the host's own news
		noteEditMessage(move('part'), 310); // a part changed inside a tree
		const roots = [root('before'), root('mine'), root('hostNewer'), root('heard'), root('tree', ['part']), root('untouched')];
		const known = /** @type {any} */ ({ e: [['hostNewer', 350]] });
		expect(ownNewerRoots(known, roots, 200)).toEqual(['mine', 'tree']);
		expect(ownNewerRoots(undefined, roots, 200)).toEqual(['mine', 'hostNewer', 'tree']);
	});

	it('leaves out what the host removed later, and sends nothing with no own change', () => {
		noteEditMessage(move('a'), 300);
		expect(ownNewerRoots({ g: [['a', 400]] }, [root('a')], 200)).toEqual([]);
		expect(ownNewerRoots({ g: [['a', 250]] }, [root('a')], 200)).toEqual(['a']);
		clearEditStamps();
		expect(ownNewerRoots({}, [root('a')], 200)).toEqual([]);
	});
});

describe('heardBeforeHeal', () => {
	it('is the last time heard before the drop, only while the heal is fresh', () => {
		forgetLink('H');
		expect(heardBeforeHeal('H', 1000)).toBeNull();
		noteHeard('H', 500);
		noteLinkHealed('H', 900);
		expect(heardBeforeHeal('H', 1000)).toBe(500);
		expect(heardBeforeHeal('H', 900 + LOCK_HEAL_FLOOR_MS + 1)).toBeNull();
		forgetLink('H');
	});
});
