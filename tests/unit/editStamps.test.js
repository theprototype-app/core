// reconnect keeps the newest copy: the stamps a page keeps of each object's last change and removal, what a heal's
// ask says, and the answering side's verdict (which objects are left out of the reply, which are removed here).
import { describe, it, expect, beforeEach } from 'vitest';
import { noteEditMessage, editedAt, goneAt, knownForAsk, healVerdict, clearEditStamps, STAMPS_KEPT, KNOWN_SENT } from '../../src/lib/editStamps';
import { validateWireMessage } from '../../src/lib/wireValidate';
import { emptyHostRefusal } from '../../src/lib/hostSave';

const move = (/** @type {string} */ uuid) => ({ type: 'move', uuid, pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] });
const root = (/** @type {string} */ uuid, /** @type {string[]} */ parts = []) => ({ uuid, ids: [uuid, ...parts] });

describe('editStamps', () => {
	beforeEach(() => clearEditStamps());

	it('stamps an edit, a removal and a create, and a later stamp never goes back', () => {
		noteEditMessage(move('a'), 100);
		expect(editedAt('a')).toBe(100);
		noteEditMessage(move('a'), 100);
		expect(editedAt('a')).toBe(101); // several writes in one tick stay ordered
		noteEditMessage({ type: 'delete', uuid: 'a' }, 200);
		expect(editedAt('a')).toBeUndefined();
		expect(goneAt('a')).toBe(200);
		noteEditMessage({ type: 'object', element: { object: { uuid: 'a' } } }, 300);
		expect(goneAt('a')).toBeUndefined();
		expect(editedAt('a')).toBe(300);
		noteEditMessage({ type: 'batch', items: [move('b'), move('c')] }, 400);
		expect([editedAt('b'), editedAt('c')]).toEqual([400, 400]);
		noteEditMessage({ type: 'camera', uuid: 'cam' }, 500); // not an edit of an object
		expect(editedAt('cam')).toBeUndefined();
	});

	it('an inbound plain create of an object the page holds is no news; a replacing one is', () => {
		const holds = (/** @type {string} */ u) => u === 'held';
		noteEditMessage({ type: 'object', element: { object: { uuid: 'held' } } }, 100, holds);
		expect(editedAt('held')).toBeUndefined();
		noteEditMessage({ type: 'object', element: { object: { uuid: 'new' } } }, 100, holds);
		expect(editedAt('new')).toBe(100);
		noteEditMessage({ type: 'object', element: { object: { uuid: 'held' } }, override: true }, 200, holds);
		expect(editedAt('held')).toBe(200);
	});

	it('keeps a bounded table and sends the newest rows', () => {
		for (let i = 0; i < STAMPS_KEPT + 40; i++) noteEditMessage(move('o' + i), 1000 + i);
		expect(editedAt('o0')).toBeUndefined();
		expect(editedAt('o' + (STAMPS_KEPT + 39))).toBe(1000 + STAMPS_KEPT + 39);
		const known = knownForAsk();
		expect(known?.e?.length).toBe(KNOWN_SENT);
		expect(known?.e?.at(-1)?.[0]).toBe('o' + (STAMPS_KEPT + 39));
		expect(known?.g).toBeUndefined();
		expect(validateWireMessage({ type: 'getobjects', count: 3, up: 1200, known })).toBe(true);
		clearEditStamps();
		expect(knownForAsk()).toBeUndefined();
	});

	it('the answer leaves out what the asker holds newer, and sends the rest', () => {
		noteEditMessage(move('mine'), 500); // we changed it last
		noteEditMessage(move('theirs'), 100); // they changed it after us
		noteEditMessage(move('tie'), 300);
		const known = { e: /** @type {[string, number][]} */ ([['mine', 400], ['theirs', 200], ['tie', 300], ['unseen', 50], ['part', 900]]) };
		const roots = [root('mine'), root('theirs'), root('tie'), root('unseen'), root('untouched'), root('group', ['part'])];
		const low = healVerdict(known, roots, true);
		expect([...low.skip].sort()).toEqual(['group', 'theirs', 'tie', 'unseen']);
		expect(low.remove).toEqual([]);
		const high = healVerdict(known, roots, false);
		expect([...high.skip].sort()).toEqual(['group', 'theirs', 'unseen']); // the tie goes to the lower id: ours
		expect(healVerdict(undefined, roots, true).skip.size).toBe(0);
	});

	it('a removal newer than our last change removes it here; an older one loses to our change', () => {
		noteEditMessage(move('kept'), 500);
		noteEditMessage(move('dropped'), 100);
		const known = { g: /** @type {[string, number][]} */ ([['kept', 400], ['dropped', 200], ['never', 10], ['inner', 700]]), e: /** @type {[string, number][]} */ ([['remade', 900]]) };
		const v = healVerdict({ ...known, g: [...known.g, ['remade', 800]] }, [root('kept'), root('dropped'), root('never'), root('box', ['inner']), root('remade')], false);
		expect(v.remove.sort()).toEqual(['dropped', 'never']);
		// a part removed from inside a tree makes the asker's tree the newer one: not sent, not removed
		expect([...v.skip].sort()).toEqual(['box', 'dropped', 'never', 'remade']);
	});

	it('refuses a wrong `known` on the wire', () => {
		const ask = (/** @type {any} */ known) => validateWireMessage({ type: 'getobjects', count: 1, known });
		expect(ask({ e: [['a', 1]], g: [['b', 2]] })).toBe(true);
		expect(ask({ e: [['a', NaN]] })).toBe(false);
		expect(ask({ e: [['a']] })).toBe(false);
		expect(ask({ e: [[1, 1]] })).toBe(false);
		expect(ask({ g: 'all' })).toBe(false);
		expect(ask([])).toBe(false);
		expect(ask({ e: Array.from({ length: 101 }, (_, i) => ['o' + i, i]) })).toBe(false);
		expect(validateWireMessage({ type: 'getobjects', count: 1, up: NaN })).toBe(false);
	});
});

describe('emptyHostRefusal', () => {
	it('refuses only an empty host page beside a full asking page', () => {
		expect(emptyHostRefusal(0, 5)).toMatch(/none of the 5 objects/);
		expect(emptyHostRefusal(0, 0)).toBeNull();
		expect(emptyHostRefusal(0, undefined)).toBeNull(); // an older peer says nothing
		expect(emptyHostRefusal(2, 5)).toBeNull();
		expect(emptyHostRefusal(0, 'many')).toBeNull();
	});
});
