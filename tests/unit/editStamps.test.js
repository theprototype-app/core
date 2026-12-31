// reconnect keeps the newest copy: the stamps a page keeps of each object's last change and removal, what a heal's
// ask says, and the answering side's verdict (which objects are left out of the reply, which are removed here).
import { describe, it, expect, beforeEach } from 'vitest';
import { noteEditMessage, ownChangeAt, editedAt, goneAt, knownForAsk, healVerdict, clearEditStamps, changedByPeer, removedByPeer, markHealRemoval, isHealRemoval, STAMPS_KEPT, KNOWN_SENT } from '../../src/lib/editStamps';
import { validateWireMessage } from '../../src/lib/wireValidate';
import { emptyHostRefusal } from '../../src/lib/hostSave';

const move = (/** @type {string} */ uuid) => ({ type: 'move', uuid, pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] });
const root = (/** @type {string} */ uuid, /** @type {string[]} */ parts = []) => ({ uuid, ids: [uuid, ...parts] });

describe('editStamps', () => {
	beforeEach(() => clearEditStamps());

	it('removedByPeer: what one person removed since, never more than asked for', () => {
		const holds = () => true;
		noteEditMessage({ type: 'delete', uuid: 'early' }, 100, { from: 'maker', holds });
		noteEditMessage({ type: 'delete', uuid: 'x' }, 210, { from: 'maker', holds });
		noteEditMessage({ type: 'delete', uuid: 'y' }, 220, { from: 'maker', holds });
		noteEditMessage({ type: 'delete', uuid: 'z' }, 230, { from: 'somebody', holds });
		expect(removedByPeer('maker', 200)).toEqual(['x', 'y']);
		expect(removedByPeer('maker', 200, 1)).toEqual(['x']);
		expect(removedByPeer('nobody', 0)).toEqual([]);
	});

	it('stamps an edit, a removal and a create, and a later stamp never goes back', () => {
		noteEditMessage(move('a'), 100);
		expect(editedAt('a')).toBe(100);
		noteEditMessage(move('a'), 100);
		expect(editedAt('a')).toBe(101); // several writes in one tick stay ordered
		noteEditMessage({ type: 'delete', uuid: 'a' }, 200);
		expect(editedAt('a')).toBeUndefined();
		expect(goneAt('a')).toBe(200);
		noteEditMessage(move('a'), 250); // what follows a removal about the same id is not a change of it
		noteEditMessage({ type: 'graphdelete', uuid: 'a' }, 260);
		expect([editedAt('a'), goneAt('a')]).toEqual([undefined, 200]);
		noteEditMessage(move('a'), 270, { live: () => false });
		expect(goneAt('a')).toBe(200);
		noteEditMessage(move('a'), 280, { live: () => true }); // it is in the scene again (it came back inside its parent)
		expect([editedAt('a'), goneAt('a')]).toEqual([280, undefined]);
		noteEditMessage({ type: 'delete', uuid: 'a' }, 290);
		noteEditMessage({ type: 'object', element: { object: { uuid: 'a' } } }, 300);
		expect(goneAt('a')).toBeUndefined();
		expect(editedAt('a')).toBe(300);
		noteEditMessage({ type: 'batch', items: [move('b'), move('c')] }, 400);
		expect([editedAt('b'), editedAt('c')]).toEqual([400, 400]);
		noteEditMessage({ type: 'camera', uuid: 'cam' }, 500); // not an edit of an object
		expect(editedAt('cam')).toBeUndefined();
	});

	it('what a new guest may have missed of one person: the highest objects they changed since, whoever changed them after', () => {
		const make = (/** @type {string} */ uuid, /** @type {number} */ at, from = 'maker') => noteEditMessage({ type: 'object', element: {}, uuids: [uuid] }, at, { from, holds: () => false });
		const moved = (/** @type {string} */ uuid, /** @type {number} */ at, from = 'maker') => noteEditMessage(move(uuid), at, { from, holds: () => true });
		const node = (/** @type {string} */ uuid, /** @type {any[]} */ children = []) => ({ uuid, children });
		const ids = (/** @type {any[]} */ list) => list.map((n) => n.uuid);
		noteEditMessage({ type: 'group', uuid: 'model' }, 100, { from: 'maker', holds: () => false }); // before the guest was answered
		make('old', 100);
		const roots = () => [node('model', [node('m1'), node('sub', [node('m2')])]), node('old'), node('other')];
		expect(changedByPeer('maker', roots(), 200)).toEqual([]);
		make('m1', 210); // its first mesh comes after the answer: the mesh alone, the guest holds the model
		make('other', 215, 'somebody');
		expect(changedByPeer('maker', roots(), 200)).toEqual([{ uuid: 'm1', ids: ['m1'], at: 210 }]);
		moved('m2', 220);
		expect(ids(changedByPeer('maker', roots(), 200))).toEqual(['m1', 'm2']);
		// a third person made the part it sits in since: that part goes whole, the guest may not hold it
		noteEditMessage({ type: 'group', uuid: 'sub' }, 230, { from: 'somebody', holds: () => false });
		expect(changedByPeer('maker', roots(), 200)[1]).toEqual({ uuid: 'sub', ids: ['sub', 'm2'], at: 220 });
		// the host, the guest or anybody else changed it last: it is still that person's work since
		moved('m1', 240, '');
		moved('m2', 241, 'guest');
		moved('old', 250);
		moved('old', 260, 'somebody');
		expect(ids(changedByPeer('maker', roots(), 200, 'guest'))).toEqual(['m1', 'sub', 'old']);
		expect(ids(changedByPeer('somebody', roots(), 200, 'guest'))).toEqual(['sub', 'old', 'other']);
		// the guest's own change above a part is no reason to send what is above
		moved('model', 270, 'guest');
		expect(ids(changedByPeer('maker', roots(), 200, 'guest'))).toEqual(['m1', 'sub', 'old']);
		expect(changedByPeer('maker', [node('gone')], 200)).toEqual([]); // no longer in the scene: not sent
	});

	it('an inbound plain create of an object the page holds is no news; a replacing one is', () => {
		const holds = (/** @type {string} */ u) => u === 'held';
		noteEditMessage({ type: 'object', element: { object: { uuid: 'held' } } }, 100, { from: 'p', holds });
		expect(editedAt('held')).toBeUndefined();
		noteEditMessage({ type: 'object', element: { object: { uuid: 'new' } } }, 100, { from: 'p', holds });
		expect(editedAt('new')).toBe(100);
		noteEditMessage({ type: 'object', element: { object: { uuid: 'held' } }, override: true }, 200, { from: 'p', holds });
		expect(editedAt('held')).toBe(200);
	});

	it('an inbound edit of an object the page does not hold is no news, and the ask leaves out what is no longer held', () => {
		const holds = (/** @type {string} */ u) => u === 'held';
		noteEditMessage(move('absent'), 100, { from: 'p', holds });
		expect(editedAt('absent')).toBeUndefined();
		noteEditMessage(move('held'), 100, { from: 'p', holds });
		expect(editedAt('held')).toBe(100);
		noteEditMessage(move('left'), 150); // ours, and since then it left the scene some other way
		noteEditMessage({ type: 'delete', uuid: 'dead' }, 160);
		expect(knownForAsk('q', holds)).toEqual({ e: [['held', 100]], g: [['dead', 160]] });
	});

	it('what was heard from a peer is not said back to it, and not held against it', () => {
		noteEditMessage(move('theirs'), 205, { from: 'p' }); // p changed it at 200; it reached us at 205
		noteEditMessage(move('ours'), 300);
		noteEditMessage({ type: 'delete', uuid: 'theirgone' }, 310, { from: 'p' });
		// a change heard from p is not said back to p; a removal is (p may have reloaded into an older copy that holds it)
		expect(knownForAsk('p')).toEqual({ e: [['ours', 300]], g: [['theirgone', 310]] });
		expect(knownForAsk('q')).toEqual({ e: [['theirs', 205], ['ours', 300]], g: [['theirgone', 310]] });
		// p asks with its own, earlier stamp of the change we heard from it: its copy is the one to keep
		const roots = [root('theirs'), root('ours')];
		expect([...healVerdict({ e: [['theirs', 200]] }, roots, false, 'p').skip]).toEqual(['theirs']);
		// the same rows from somebody else lose to our later stamp
		expect([...healVerdict({ e: [['theirs', 200]] }, roots, false, 'q').skip]).toEqual([]);
		// and p's removal, older than the change we heard from p itself, still removes it here
		expect(healVerdict({ g: [['theirs', 201]] }, roots, false, 'p').remove).toEqual(['theirs']);
	});

	it('the moves of a running world are not stamped; other edits are', () => {
		noteEditMessage(move('ball'), 100, { running: true });
		expect(editedAt('ball')).toBeUndefined();
		noteEditMessage({ type: 'batch', items: [move('ball')] }, 100, { running: true });
		expect(editedAt('ball')).toBeUndefined();
		noteEditMessage({ type: 'delete', uuid: 'ball' }, 120, { running: true });
		expect(goneAt('ball')).toBe(120);
		noteEditMessage(move('cube'), 130);
		expect(editedAt('cube')).toBe(130);
	});

	it('a clear forgets every stamp, and a removal an ask stands for is marked off the wire', () => {
		noteEditMessage(move('a'), 100);
		noteEditMessage({ type: 'delete', uuid: 'b' }, 100);
		noteEditMessage({ type: 'clearscene', peerId: 'p' }, 200, { from: 'p' });
		expect(knownForAsk()).toBeUndefined();
		const removal = markHealRemoval({ type: 'delete', uuid: 'x', peerId: 'p' }, 150);
		expect(isHealRemoval(removal)).toBe(true);
		noteEditMessage(removal, 900, { from: 'p', holds: () => true });
		expect(goneAt('x')).toBe(150); // stamped when the asker removed it, not when the heal ran
		noteEditMessage({ type: 'delete', uuid: 'never' }, 900, { from: 'p', holds: () => false });
		expect(goneAt('never')).toBeUndefined(); // a removal of what this page never held is no news
		expect(Object.keys(removal)).toEqual(['type', 'uuid', 'peerId']);
		expect(isHealRemoval({ ...removal })).toBe(false);
		expect(isHealRemoval(null)).toBe(false);
	});

	it('keeps an own change through a big scene of later edits, so a reconnect never prefers an older copy', () => {
		noteEditMessage(move('first'), 500);
		for (let i = 0; i < 2000; i++) noteEditMessage(move('o' + i), 1000 + i);
		expect(editedAt('first')).toBe(500);
		const v = healVerdict({ e: [['first', 400]] }, [root('first')], true);
		expect(v.skip.has('first')).toBe(false); // the asker's copy is older: ours goes back to it
	});

	it('stamps a paint stroke on an object', () => {
		noteEditMessage({ type: 'meshpaint', id: 's1', uuid: 'p', sp: [], c: '#fff' }, 300);
		expect(editedAt('p')).toBe(300);
		noteEditMessage({ type: 'uvpaint', id: 's2', uuid: 'q', seg: [], color: '#fff', size: 4 }, 310);
		expect(editedAt('q')).toBe(310);
		noteEditMessage({ type: 'uvpaint', id: 's3', uuid: 'r', seg: [] }, 320, { from: 'B', holds: () => false });
		expect(editedAt('r')).toBeUndefined(); // a stroke on an object this page does not hold changes nothing here
	});

	it('keeps a bounded table and sends the newest rows', () => {
		for (let i = 0; i < STAMPS_KEPT + 40; i++) noteEditMessage(move('o' + i), 1000 + i);
		expect(editedAt('o0')).toBeUndefined();
		expect(editedAt('o' + (STAMPS_KEPT + 39))).toBe(1000 + STAMPS_KEPT + 39);
		const known = knownForAsk();
		expect(KNOWN_SENT).toBe(512);
		expect(known?.e?.length).toBe(KNOWN_SENT);
		expect(known?.e?.at(-1)?.[0]).toBe('o' + (STAMPS_KEPT + 39));
		expect(known?.g).toBeUndefined();
		expect(validateWireMessage({ type: 'getobjects', count: 3, known })).toBe(true);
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
				expect(v.remove.filter((id) => id !== 'inner').sort()).toEqual(['dropped', 'never']);
		// a part removed from inside a tree is removed here too; the tree itself is sent as ever
		expect(v.remove).toContain('inner');
		expect([...v.skip].sort()).toEqual(['dropped', 'never', 'remade']);
	});

	it('a part we changed after the asker removed it stays, and one the asker made again is not removed', () => {
		noteEditMessage(move('inner'), 800);
		const roots = [root('box', ['inner', 'again', 'old'])];
		const v = healVerdict({ g: [['inner', 700], ['again', 300], ['old', 400]], e: [['again', 500]] }, roots, false, 'p');
		expect(v.remove).toEqual(['old']);
		expect(v.removedAt.get('old')).toBe(400);
		expect([...v.skip]).toEqual([]); // our change of `inner` (800) is newer than their `again` (500): the tree is sent
		noteEditMessage({ type: 'object', element: { object: { uuid: 'box' } } }, 900); // we made the whole tree again
		expect(healVerdict({ g: [['old', 400]] }, roots, false, 'p').remove).toEqual([]);
	});

	it('refuses a wrong `known` on the wire', () => {
		const ask = (/** @type {any} */ known) => validateWireMessage({ type: 'getobjects', count: 1, known });
		expect(ask({ e: [['a', 1]], g: [['b', 2]] })).toBe(true);
		expect(ask({ e: [['a', NaN]] })).toBe(false);
		expect(ask({ e: [['a']] })).toBe(false);
		expect(ask({ e: [[1, 1]] })).toBe(false);
		expect(ask({ g: 'all' })).toBe(false);
		expect(ask([])).toBe(false);
		expect(ask({ e: Array.from({ length: 512 }, (_, i) => ['o' + i, i]) })).toBe(true);
		expect(ask({ e: Array.from({ length: 513 }, (_, i) => ['o' + i, i]) })).toBe(false);
	});
});

describe('emptyHostRefusal', () => {
	it('refuses a host page holding under half of what the asking page holds', () => {
		expect(emptyHostRefusal(0, 5)).toMatch(/none of the 5 objects/);
		expect(emptyHostRefusal(0, 0)).toBeNull();
		expect(emptyHostRefusal(0, undefined)).toBeNull(); // an older peer says nothing
		expect(emptyHostRefusal(2, 5)).toMatch(/only 2 of the 5 objects/); // a reload that got part of the scene back
		expect(emptyHostRefusal(1, 2)).toBeNull();
		expect(emptyHostRefusal(3, 5)).toBeNull();
		expect(emptyHostRefusal(5, 5)).toBeNull();
		expect(emptyHostRefusal(9, 5)).toBeNull();
		expect(emptyHostRefusal(0, 'many')).toBeNull();
	});
});

describe('an envelope from a peer', () => {
	beforeEach(() => clearEditStamps());
	it('stamps nothing by itself: each item is stamped when it has passed the gates on its own', () => {
		const holds = () => true;
		noteEditMessage({ type: 'batch', items: [{ type: 'delete', uuid: 'held' }, move('m')] }, 100, { from: 'p1', holds });
		expect(goneAt('held')).toBeUndefined();
		expect(editedAt('m')).toBeUndefined();
		noteEditMessage(move('m'), 100, { from: 'p1', holds });
		noteEditMessage({ type: 'batch', items: [{ type: 'clearscene' }] }, 200, { from: 'p1', holds });
		expect(editedAt('m')).toBe(100);
		// our own envelope on the way out still stamps its items
		noteEditMessage({ type: 'batch', items: [move('own')] }, 300);
		expect(editedAt('own')).toBe(300);
	});

	it('an object put into a group is a change of that object by who did it; a group that arrives again is not', () => {
		const holds = () => true;
		noteEditMessage({ type: 'group', uuid: 'kid', group: 'grp' }, 700, { from: 'maker', holds });
		expect(editedAt('kid')).toBe(700);
		noteEditMessage({ type: 'group', uuid: 'grp', name: 'Group', groupparent: null }, 800, { from: 'maker', holds });
		expect(editedAt('grp')).toBe(undefined);
		noteEditMessage({ type: 'group', uuid: 'far', group: 'up' }, 900, { from: 'maker', holds: () => false });
		expect(editedAt('far')).toBe(undefined);
	});

	it('ownChangeAt: what this page changed or removed itself, also under a later change of somebody else', () => {
		noteEditMessage({ type: 'move', uuid: 'o', pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] }, 300);
		expect(ownChangeAt('o')).toBe(300);
		noteEditMessage({ type: 'move', uuid: 'o', pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] }, 400, { from: 'maker', holds: () => true });
		expect(ownChangeAt('o')).toBe(300);
		expect(ownChangeAt('never')).toBe(-Infinity);
		noteEditMessage({ type: 'delete', uuid: 'o' }, 500);
		expect(ownChangeAt('o')).toBe(500);
	});
});
