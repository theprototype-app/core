// @ts-nocheck
// THE PAGE THAT GAVE A GUEST ITS SCENE LEFT WHILE THE GUEST WAS STILL JOINING. Nobody was asked any more for what a
// third person made in the gap. Now the guest asks one person who is still there (wire/handshake.js missedStandIn),
// and that page answers a guest its own host told it about, from that time on (editStamps.js missedStandInRow).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
vi.mock('$app/navigation', () => ({ goto() {}, pushState() {}, replaceState() {}, beforeNavigate() {}, afterNavigate() {}, onNavigate() {} }));
vi.hoisted(() => { const s = (v) => v; s.raw = (v) => v; s.snapshot = (v) => v; globalThis.$state = s; const e = () => {}; e.root = () => () => {}; globalThis.$effect = e; globalThis.$derived = Object.assign((v) => v, { by: (f) => f() }); });
const { askMissed, missedRefused, missedStandIn, noteSceneGiver, resetMissedAsks } = await import('../../src/lib/wire/handshake.js');
const { sessionHost } = await import('../../src/lib/connectionState');
const { setPeerFeatures, dropPeerFeatures } = await import('../../src/lib/wireProto');
const { noteEditMessage, clearEditStamps, changedByPeer, missedFor, missedRow, noteGuestTold, missedStandInRow, MISSED_TOLD_GUESTS, MISSED_TOLD_MS } = await import('../../src/lib/editStamps');

const PEOPLE = ['host', 'other', 'maker', 'bot', 'old'];
let sent, self;
const link = (id) => ({ peer: id, open: true, send: (m) => sent.push({ to: id, ...m }) });
const asks = (to) => sent.filter((m) => m.type === 'getmissed' && (!to || m.to === to));
const agent = { agent: (id) => id === 'bot' };

describe('the guest: whom it asks when its host has left', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		resetMissedAsks();
		sent = [];
		self = { peer: { id: 'me' }, connections: { host: link('host'), other: link('other'), maker: link('maker') } };
		sessionHost.set('host');
		for (const id of PEOPLE) setPeerFeatures(id, id === 'old' ? [] : ['getmissed']);
		noteSceneGiver('host');
	});
	afterEach(() => {
		resetMissedAsks();
		for (const id of PEOPLE) dropPeerFeatures(id);
		sessionHost.set(null);
		vi.useRealTimers();
	});
	const hostLeaves = () => {
		self.connections.host.open = false;
		delete self.connections.host;
		sessionHost.set(null);
	};

	it('the host is there: it alone is asked, three times', () => {
		askMissed(self, self.connections.maker);
		vi.advanceTimersByTime(21000);
		expect(asks('host').length).toBe(3);
		expect(asks().length).toBe(3);
	});

	it('the host leaves after the first ask: the later asks go to somebody who is still there', () => {
		askMissed(self, self.connections.maker);
		vi.advanceTimersByTime(1);
		expect(asks('host').length).toBe(1);
		hostLeaves();
		vi.advanceTimersByTime(21000);
		expect(asks('other').length).toBe(2);
		expect(asks('other')[0].from).toBe('maker');
		expect(asks('maker').length).toBe(0);
	});

	it('the host left before the third person was linked: somebody else is asked, three times and no more', () => {
		hostLeaves();
		askMissed(self, self.connections.maker);
		vi.advanceTimersByTime(60000);
		expect(asks('other').length).toBe(3);
		expect(asks().length).toBe(3);
	});

	it('an answer of the page asked in its place is read as an answer', () => {
		hostLeaves();
		askMissed(self, self.connections.maker);
		vi.advanceTimersByTime(1);
		expect(missedRefused(self, 'other', ['a'], { held: () => true })).toBe(true);
		expect(missedRefused(self, 'maker', ['a'], { held: () => true })).toBe(false);
	});

	it('who is asked: a person with the ask, the lowest id; the one it is about only when nobody else is there; never an assistant', () => {
		hostLeaves();
		self.connections.bot = link('bot');
		self.connections.old = link('old');
		self.connections.alice = link('alice');
		setPeerFeatures('alice', ['getmissed']);
		expect(missedStandIn(self, 'maker', agent)).toBe('alice');
		expect(missedStandIn(self, 'maker', { ...agent, here: (id) => id !== 'alice' })).toBe('other'); // alice stands in another scene
		delete self.connections.alice;
		dropPeerFeatures('alice');
		expect(missedStandIn(self, 'maker', agent)).toBe('other');
		self.connections.other.open = false;
		expect(missedStandIn(self, 'maker', agent)).toBe('maker');
		expect(missedStandIn(self, 'bot', agent)).toBe('maker');
		delete self.connections.maker;
		expect(missedStandIn(self, 'bot', agent)).toBe('');
	});

	it('nobody is asked in its place while the page that gave us the scene is linked, long after the join, or when we joined nobody', () => {
		expect(missedStandIn(self, 'maker', agent)).toBe('');
		hostLeaves();
		expect(missedStandIn(self, 'maker', agent)).toBe('other');
		vi.advanceTimersByTime(MISSED_TOLD_MS + 1);
		expect(missedStandIn(self, 'maker', agent)).toBe('');
		resetMissedAsks();
		expect(missedStandIn(self, 'maker', agent)).toBe('');
		askMissed(self, self.connections.maker);
		vi.advanceTimersByTime(60000);
		expect(asks().length).toBe(0);
	});

	it('an assistant whose next host is the person it asks about: asked about their own work (our first host never is)', () => {
		sessionHost.set('maker');
		askMissed(self, self.connections.maker);
		vi.advanceTimersByTime(1);
		expect(asks().length).toBe(0); // the page that gave us the scene is linked, and it is not the maker
		resetMissedAsks();
		noteSceneGiver('maker');
		askMissed(self, self.connections.maker);
		vi.advanceTimersByTime(1);
		expect(asks().length).toBe(0); // our host's own work reaches us over its link
		resetMissedAsks();
		noteSceneGiver('host');
		hostLeaves();
		sessionHost.set('maker');
		askMissed(self, self.connections.maker);
		vi.advanceTimersByTime(1);
		expect(asks('maker').length).toBe(1);
	});

	it('the third person is all that is left: it is asked about its own work', () => {
		hostLeaves();
		delete self.connections.other;
		askMissed(self, self.connections.maker);
		vi.advanceTimersByTime(1);
		expect(asks('maker').length).toBe(1);
		expect(asks('maker')[0].from).toBe('maker');
	});
});

describe('the page that answers in the host\'s place', () => {
	const root = (uuid, n = 1) => ({ uuid, children: Array.from({ length: n - 1 }, (_, i) => ({ uuid: uuid + i })) });
	const moved = (uuid, at, from) => noteEditMessage({ type: 'move', uuid, pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] }, at, { from, holds: () => true });
	beforeEach(() => clearEditStamps());

	it('answers only a guest its host told it about, from a little before that time on, once', () => {
		const told = new Map();
		expect(missedStandInRow(told, 'guest', 50000)).toBe(null);
		noteGuestTold(told, 'guest', 40000);
		const row = missedStandInRow(told, 'guest', 50000);
		expect(row.since).toBe(35000);
		expect(row.standIn).toBe(true);
		expect(missedStandInRow(told, 'guest', 50000)).toBe(null);
	});

	it('the host says its list again (another newcomer, a new name): the first time stays; one from long ago is no reason to answer', () => {
		const told = new Map();
		noteGuestTold(told, 'guest', 1000);
		noteGuestTold(told, 'other', 2000);
		noteGuestTold(told, 'guest', 9000);
		expect(told.get('guest')).toBe(1000);
		expect([...told.keys()]).toEqual(['other', 'guest']);
		expect(missedStandInRow(told, 'guest', 1000 + MISSED_TOLD_MS + 1)).toBe(null);
		expect(told.has('guest')).toBe(false);
		noteGuestTold(told, 'late', 1000);
		noteGuestTold(told, 'late', 2000 + MISSED_TOLD_MS);
		expect(told.get('late')).toBe(2000 + MISSED_TOLD_MS);
	});

	it('keeps so many guests, the oldest leave first', () => {
		const told = new Map();
		for (let i = 0; i < MISSED_TOLD_GUESTS + 5; i++) noteGuestTold(told, 'g' + i, 1000 + i);
		expect(told.size).toBe(MISSED_TOLD_GUESTS);
		expect(told.has('g0')).toBe(false);
		expect(told.has('g' + (MISSED_TOLD_GUESTS + 4))).toBe(true);
	});

	it('its own work since then: what this page changed itself is found under no name', () => {
		moved('mine', 500, '');
		moved('old', 50, '');
		moved('theirs', 500, 'maker');
		const roots = [root('mine', 3), root('old'), root('theirs')];
		expect(changedByPeer('', roots, 100, 'guest').map((n) => n.uuid)).toEqual(['mine']);
		expect(changedByPeer('maker', roots, 100, 'guest').map((n) => n.uuid)).toEqual(['theirs']);
		const out = [];
		expect(missedFor(missedRow(100), '', roots, 100, { asker: 'guest', tell: () => {}, send: (ids) => (out.push(...ids), true) })).toBe(1);
		expect(out).toEqual(['mine']);
	});

	it('the guest\'s own work is not sent back to it as this page\'s', () => {
		moved('g', 500, 'guest');
		expect(changedByPeer('', [root('g')], 100, 'guest')).toEqual([]);
	});
});
