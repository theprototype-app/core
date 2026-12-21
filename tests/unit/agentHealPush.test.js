// an agent's page whose link to its host dropped for a moment: its heal ask says what it changed itself since it last
// heard the host, the host alone decides (healVerdict) and asks those back by id (`want`), and the page gives back only
// what it changed itself (editStamps.knownForAsk ownSince, ownChangedSince, stampsClearedAt; lockHeld.heardBeforeHeal)
import { describe, it, expect, beforeEach } from 'vitest';
import { noteEditMessage, knownForAsk, healVerdict, ownChangedSince, clearEditStamps, stampsClearedAt } from '../../src/lib/editStamps';
import { noteHeard, noteLinkHealed, heardBeforeHeal, forgetLink, LOCK_HEAL_FLOOR_MS } from '../../src/lib/lockHeld';
import { validateWireMessage } from '../../src/lib/wireValidate';

const move = (/** @type {string} */ uuid) => ({ type: 'move', uuid, pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] });
const root = (/** @type {string} */ uuid, /** @type {string[]} */ parts = []) => ({ uuid, ids: [uuid, ...parts] });
const all = () => true;

describe("the agent's heal ask", () => {
	beforeEach(() => clearEditStamps(0));

	it('says only what this page changed itself after it last heard the host', () => {
		noteEditMessage(move('before'), 100);
		noteEditMessage(move('mine'), 300);
		noteEditMessage(move('heard'), 310, { from: 'H', holds: all });
		expect(knownForAsk('H', all, { ownSince: 200 })?.e).toEqual([['mine', 300]]);
		expect(knownForAsk('H', all, { ownSince: null })?.e).toBeUndefined();
		// a person's ask is as it was
		expect(knownForAsk('H', all)?.e).toEqual([['before', 100], ['mine', 300]]);
	});
});

describe('the host decides, per tree, as between two people', () => {
	beforeEach(() => clearEditStamps(0));

	it('a tree both changed during the drop goes one way only: the newer side', () => {
		// the agent changed part a1 at 300 (its ask), the host changed part a2 of the same tree at 320
		noteEditMessage(move('a1'), 300);
		const ask = knownForAsk('H', all, { ownSince: 200 });
		clearEditStamps(0);
		noteEditMessage(move('a2'), 320);
		noteEditMessage(move('b'), 100);
		const roots = [root('A', ['a1', 'a2']), root('B', ['b'])];
		expect([...healVerdict(ask, roots, false, 'AG').skip]).toEqual([]); // host newer: its copy goes, nothing asked back
		// the agent's change is the newer one: the host leaves the tree out and asks it back
		clearEditStamps(0);
		noteEditMessage(move('a2'), 250);
		expect([...healVerdict(ask, roots, false, 'AG').skip]).toEqual(['A']);
	});
});

describe('ownChangedSince', () => {
	beforeEach(() => clearEditStamps(0));

	it('gives back only asked objects this page changed itself after the drop', () => {
		noteEditMessage(move('before'), 100); // before the drop: the host has it
		noteEditMessage(move('mine'), 300);
		noteEditMessage(move('heard'), 300, { from: 'H', holds: all }); // the host's own news
		noteEditMessage(move('part'), 310); // a part changed inside a tree
		noteEditMessage(move('notAsked'), 300);
		const roots = [root('before'), root('mine'), root('heard'), root('tree', ['part']), root('untouched'), root('notAsked')];
		const want = ['before', 'mine', 'heard', 'tree', 'untouched', 'elsewhere'];
		expect(ownChangedSince(want, roots, 200)).toEqual(['mine', 'tree']);
		expect(ownChangedSince([], roots, 200)).toEqual([]);
	});
});

describe('another scene on screen', () => {
	it('is dated, so a host can tell a scene put there during the drop', () => {
		clearEditStamps(1234);
		expect(stampsClearedAt()).toBe(1234);
		noteEditMessage({ type: 'clearscene', peerId: 'H' }, 2000);
		expect(stampsClearedAt()).toBe(2000);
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

describe('the ask back on the wire', () => {
	it('carries object ids only, at most 512', () => {
		const id = 'b3f1c2d4-1111-4222-8333-944455556666';
		expect(validateWireMessage({ type: 'getobjects', want: [id] })).toBe(true);
		expect(validateWireMessage({ type: 'getobjects', want: ['x'.repeat(200)] })).toBe(false);
		expect(validateWireMessage({ type: 'getobjects', want: 'all' })).toBe(false);
		expect(validateWireMessage({ type: 'getobjects', want: Array.from({ length: 513 }, () => id) })).toBe(false);
	});
});
