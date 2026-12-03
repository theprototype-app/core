// 141.186: a session proposal, receiver side. Every accepting device keeps its own backup before it answers, the
// lasting card names that backup and restores it, a backup that cannot be written declines, and a proposer that
// stopped tells every peer who accepted, which clears that accept.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';

const h = vi.hoisted(() => ({
	cards: /** @type {any[]} */ ([]),
	toasts: /** @type {string[]} */ ([]),
	dismissed: /** @type {string[]} */ ([]),
	byId: /** @type {any[]} */ ([]),
	history: /** @type {string[]} */ ([])
}));
vi.mock('../../src/stores/appStore', () => ({
	showInfoToast: (/** @type {string} */ id, /** @type {string} */ text, /** @type {any[]} */ actions, /** @type {any} */ onDismiss) =>
		h.cards.push({ id, text, actions, onDismiss }),
	showToast: (/** @type {string} */ text) => h.toasts.push(text),
	showToastById: (/** @type {string} */ id, /** @type {string} */ text, /** @type {any[]} */ actions) => h.byId.push({ id, text, actions }),
	dismissToastById: (/** @type {string} */ id) => h.dismissed.push(id),
	pushNotification: (/** @type {string} */ text) => h.history.push(text),
	// decision-toasts-sweep-2: the proposal is an ask (sticky, its buttons on the bell: the history line is the store's)
	showAskToast: (/** @type {string} */ id, /** @type {string} */ text, /** @type {any[]} */ actions, /** @type {any} */ onDismiss, /** @type {any} */ opts) => {
		h.cards.push({ id, text, actions, onDismiss, opts });
		h.history.push(text);
	},
	withdrawAskToast: (/** @type {string} */ id, /** @type {string=} */ notice) => (h.dismissed.push(id), notice && h.byId.push({ id, text: notice, actions: [] }))
}));

import {
	acceptProposal,
	proposalStoppedByPeer,
	acceptState,
	acceptedText,
	declinedText,
	peerStoppedText,
	backupName,
	PROPOSAL_ACCEPTED_ID,
	proposalLoadArrived,
	cleanName,
	NAME_MAX,
	closeProposal,
	closedName,
	stopMessage,
	askProposal,
	proposalAskStopped,
	askIdFor
} from '../../src/lib/proposalAccept.js';

const last = () => /** @type {any} */ (h.cards.at(-1));

/** @param {any} save */
function setup(save) {
	/** @type {string[]} */
	const order = [];
	/** @type {boolean[]} */
	const answers = [];
	/** @type {string[]} */
	const restored = [];
	const p = acceptProposal({
		from: 'A',
		pid: 'p1',
		name: 'Arena',
		save: async () => {
			order.push('save');
			return save();
		},
		answer: (ok) => {
			order.push('answer');
			answers.push(ok);
		},
		restore: (id) => restored.push(id)
	});
	return { p, order, answers, restored };
}

describe('session proposal, receiver side: its own backup before it accepts (141.186)', () => {
	beforeEach(() => {
		h.cards.length = 0;
		h.toasts.length = 0;
		proposalLoadArrived('A'); // clear any accept left by the previous test
		h.cards.length = 0;
	});
	it('the backup is written BEFORE the answer goes out, and the answer is Accept', async () => {
		const { p, order, answers } = setup(() => ({ id: 'b1', name: backupName('Arena') }));
		expect(await p).toBe(true);
		expect(order).toEqual(['save', 'answer']);
		expect(answers).toEqual([true]);
		expect(acceptState()).toEqual({ from: 'A', pid: 'p1', name: 'Arena', backupId: 'b1' });
	});
	it('the backup has the proposer\'s "Backup before" name', () => {
		expect(backupName('Arena')).toBe('Backup before "Arena"');
	});
	it('the lasting card names the backup, and Restore backup restores exactly that one', async () => {
		const { p, restored } = setup(() => ({ id: 'b1', name: 'Backup before "Arena"' }));
		await p;
		expect(last().id).toBe(PROPOSAL_ACCEPTED_ID);
		expect(last().text).toBe(acceptedText('Arena', 'Backup before "Arena"'));
		expect(last().text).toMatch(/kept in Sessions as "Backup before "Arena""/);
		expect(last().actions.map((/** @type {any} */ a) => a.label)).toEqual(['Restore backup']);
		last().actions[0].action();
		expect(restored).toEqual(['b1']);
	});
	it('a backup that cannot be written answers Decline and says why; nothing is accepted', async () => {
		const { p, answers } = setup(() => null);
		expect(await p).toBe(false);
		expect(answers).toEqual([false]);
		expect(acceptState()).toBe(null);
		expect(h.toasts).toEqual([declinedText('Arena')]);
		expect(h.cards).toEqual([]);
	});
	it('a backup that throws counts as not written (Decline), never an uncaught rejection', async () => {
		const { p, answers } = setup(() => {
			throw new RangeError('Invalid string length');
		});
		expect(await p).toBe(false);
		expect(answers).toEqual([false]);
	});
	it('an empty scene needs no backup: it accepts with no card', async () => {
		const { p, answers } = setup(() => undefined);
		expect(await p).toBe(true);
		expect(answers).toEqual([true]);
		expect(h.cards).toEqual([]);
		expect(acceptState()?.backupId).toBe(null);
	});
});

describe('session proposal, receiver side: the proposer stopped (141.186, sweep 1 "Known, left" 2)', () => {
	beforeEach(() => {
		h.cards.length = 0;
		proposalLoadArrived('A');
		h.cards.length = 0;
	});
	it('a peer who accepted is told in one notice, on the same card, and its accept state is cleared', async () => {
		await setup(() => ({ id: 'b1', name: 'Backup before "Arena"' })).p;
		expect(proposalStoppedByPeer({ pid: 'p1' }, 'A')).toBe(true);
		expect(acceptState()).toBe(null);
		expect(last().id).toBe(PROPOSAL_ACCEPTED_ID); // replaces the accepted card: one notice
		expect(last().text).toBe('"Arena" was not loaded. Nobody\'s scene changed.');
		expect(last().text).toBe(peerStoppedText('Arena'));
		expect(last().actions).toEqual([]); // nothing to restore: the scene did not change
	});
	it('a stop from someone this device did not accept from changes nothing', async () => {
		await setup(() => ({ id: 'b1', name: 'Backup before "Arena"' })).p;
		const n = h.cards.length;
		expect(proposalStoppedByPeer({ pid: 'p1' }, 'C')).toBe(false);
		expect(acceptState()?.from).toBe('A');
		expect(h.cards.length).toBe(n);
	});
	it('a second stop (already cleared) is not a second notice', async () => {
		await setup(() => ({ id: 'b1', name: 'Backup before "Arena"' })).p;
		proposalStoppedByPeer({ pid: 'p1' }, 'A');
		const n = h.cards.length;
		expect(proposalStoppedByPeer({ pid: 'p1' }, 'A')).toBe(false);
		expect(h.cards.length).toBe(n);
	});
});

describe('sessions.js wiring (141.186)', () => {
	const src = readFileSync(new URL('../../src/lib/sessions.js', import.meta.url), 'utf8');
	const recv = src.slice(src.indexOf('export function applySessionProposal('), src.indexOf('// ---- share-or-stash on connect'));
	const ans = src.slice(src.indexOf('export function applySessionAnswer('));
	it('Accept goes through acceptProposal with the "Backup before" save, never a bare answer(true)', () => {
		expect(recv).toMatch(/askProposal\(\{[\s\S]*?\n\t\taccept,\n/);
		expect(recv).not.toMatch(/answer\(true\)/);
		expect(recv).toMatch(/saveSession\(backupName\(name\), \{ listOnly: true \}\)/);
		expect(recv).toMatch(/restore: \(id\) => requestLoadSession\(id\)/);
	});
	it('a stop notice is read before the proposer-only check, and only by a peer it names', () => {
		const stop = ans.indexOf('if (data.stopped)');
		expect(stop).toBeGreaterThan(0);
		expect(stop).toBeLessThan(ans.indexOf('if (!pendingProposal'));
		expect(ans).toMatch(/data\.peers\.includes\(peer\?\.peer\?\.id\)\) \{\s*if \(!proposalStoppedByPeer\(data, link, \(id\) => deleteSession\(id\)\)\) proposalAskStopped\(data, link\);\s*\}\s*return;/);
	});
});

describe('#768 row 1: a stop counts only from the proposer, only for the proposal open here', () => {
	beforeEach(() => {
		proposalLoadArrived('A');
		h.cards.length = 0;
	});
	/** @param {string[]} removed */
	const rm = (removed) => (/** @type {string} */ id) => removed.push(id);
	it('a third peer that sends the stop (right pid, its own link) is dropped silently', async () => {
		await setup(() => ({ id: 'b1', name: 'Backup before "Arena"' })).p;
		/** @type {string[]} */
		const removed = [];
		const n = h.cards.length;
		expect(proposalStoppedByPeer({ pid: 'p1' }, 'C', rm(removed))).toBe(false);
		expect(acceptState()?.pid).toBe('p1');
		expect(removed).toEqual([]);
		expect(h.cards.length).toBe(n);
		expect(h.toasts.length).toBe(0);
	});
	it('the proposer naming another proposal, or none, is dropped silently', async () => {
		await setup(() => ({ id: 'b1', name: 'Backup before "Arena"' })).p;
		const n = h.cards.length;
		expect(proposalStoppedByPeer({ pid: 'p0' }, 'A')).toBe(false);
		expect(proposalStoppedByPeer({}, 'A')).toBe(false);
		expect(proposalStoppedByPeer(/** @type {any} */ (null), 'A')).toBe(false);
		expect(acceptState()?.pid).toBe('p1');
		expect(h.cards.length).toBe(n);
	});
	it('a proposal with no pid (an older proposer) is never stopped', async () => {
		await acceptProposal({ from: 'A', name: 'Arena', save: async () => ({ id: 'b1', name: 'x' }), answer: () => {}, restore: () => {} });
		expect(acceptState()?.pid).toBe(null);
		expect(proposalStoppedByPeer({ pid: undefined }, 'A')).toBe(false);
		expect(proposalStoppedByPeer({ pid: null }, 'A')).toBe(false);
	});
	it('with nothing accepted, any stop is dropped silently', () => {
		expect(acceptState()).toBe(null);
		expect(proposalStoppedByPeer({ pid: 'p1' }, 'A')).toBe(false);
		expect(h.cards).toEqual([]);
	});
	it('once the load arrived (the proposer cleared the scene) the proposal is no longer open', async () => {
		await setup(() => ({ id: 'b1', name: 'Backup before "Arena"' })).p;
		expect(proposalLoadArrived('C')).toBe(false); // somebody else's clear settles nothing
		expect(proposalLoadArrived('A')).toBe(true);
		/** @type {string[]} */
		const removed = [];
		expect(proposalStoppedByPeer({ pid: 'p1' }, 'A', rm(removed))).toBe(false);
		expect(removed).toEqual([]);
	});
});

describe('#768 row 2: the name a peer sent is plain text, 80 characters, no control or bidi characters', () => {
	it('control, bidi-override, isolate and mark characters are removed', () => {
		const rlo = String.fromCharCode(0x202e), lri = String.fromCharCode(0x2066), pdi = String.fromCharCode(0x2069);
		const raw = 'Ar' + rlo + 'ena' + String.fromCharCode(0) + '\n\t' + lri + 'x' + pdi + String.fromCharCode(0x200f, 0x061c, 0xfeff, 0x9b, 0x2028);
		expect(cleanName(raw)).toBe('Arenax');
	});
	it('cut at 80 characters, by code point (no half emoji pair left)', () => {
		expect(NAME_MAX).toBe(80);
		expect(cleanName('a'.repeat(200))).toBe('a'.repeat(80));
		const astral = String.fromCodePoint(0x1f600);
		const cut = cleanName('a'.repeat(79) + astral + 'b');
		expect([...cut].length).toBe(80);
		expect(cut.endsWith(astral)).toBe(true);
		expect(cleanName('a'.repeat(79) + astral + astral)).toBe('a'.repeat(79) + astral);
	});
	it('markup stays text (it is never parsed), a non-string becomes text, nothing left = scene', () => {
		expect(cleanName('<img src=x onerror=alert(1)>')).toBe('<img src=x onerror=alert(1)>');
		expect(cleanName(42)).toBe('42');
		expect(cleanName(undefined)).toBe('scene');
		expect(cleanName(String.fromCharCode(0x202e, 0x202e))).toBe('scene');
	});
	it('sessions.js cleans the name before the prompt and the backup see it', () => {
		const src = readFileSync(new URL('../../src/lib/sessions.js', import.meta.url), 'utf8');
		const recv = src.slice(src.indexOf('export function applySessionProposal('), src.indexOf('// ---- share-or-stash on connect'));
		expect(recv).toMatch(/const name = cleanName\(data\.name\);/);
		expect(recv).toMatch(/wants to load session "' \+ name \+ '"/);
		expect(recv).not.toMatch(/data\.name \+/);
	});
});

describe('#768 row 3: a stopped load deletes the backup it took; an applied one keeps it', () => {
	beforeEach(() => {
		proposalLoadArrived('A');
		h.cards.length = 0;
	});
	it('the stop deletes exactly the backup this accept took, and the card has nothing to restore', async () => {
		await setup(() => ({ id: 'b1', name: 'Backup before "Arena"' })).p;
		/** @type {string[]} */
		const removed = [];
		expect(proposalStoppedByPeer({ pid: 'p1' }, 'A', (id) => removed.push(id))).toBe(true);
		expect(removed).toEqual(['b1']);
		expect(last().text).toBe(peerStoppedText('Arena'));
		expect(last().actions).toEqual([]);
	});
	it('an empty scene took no backup: nothing to delete', async () => {
		await setup(() => undefined).p;
		/** @type {string[]} */
		const removed = [];
		expect(proposalStoppedByPeer({ pid: 'p1' }, 'A', (id) => removed.push(id))).toBe(true);
		expect(removed).toEqual([]);
	});
	it('a delete that fails is not an uncaught rejection, and the notice still shows', async () => {
		await setup(() => ({ id: 'b1', name: 'x' })).p;
		expect(proposalStoppedByPeer({ pid: 'p1' }, 'A', () => Promise.reject(new Error('idb')))).toBe(true);
		expect(last().text).toBe(peerStoppedText('Arena'));
	});
	it('an applied load keeps its backup and its card (Restore stays)', async () => {
		await setup(() => ({ id: 'b1', name: 'Backup before "Arena"' })).p;
		proposalLoadArrived('A');
		expect(last().text).toBe(acceptedText('Arena', 'Backup before "Arena"'));
		expect(last().actions.map((/** @type {any} */ a) => a.label)).toEqual(['Restore backup']);
	});
	it('the peer handler settles the accept on the proposer\'s scene clear', () => {
		const ph = readFileSync(new URL('../../src/lib/peerHandler.svelte.js', import.meta.url), 'utf8');
		expect(ph).toMatch(/applyClearScene\(conn\.peer\);\s*noteSceneClearedBy\(conn\.peer\);/);
		expect(ph).toMatch(/applySessionProposal\(data, conn\.peer\)/);
		expect(ph).toMatch(/applySessionAnswer\(data, conn\.peer\)/);
	});
});

describe('#768 row 4: a decline stops the load for everyone; the accepters are told the same', () => {
	const src = readFileSync(new URL('../../src/lib/sessions.js', import.meta.url), 'utf8');
	const ans = src.slice(src.indexOf('export function applySessionAnswer('));
	it('the stop message is the sessionanswer stop with no `to`', () => {
		const m = stopMessage({ from: 'A', pid: 'p1', name: 'Arena', peers: ['B'] });
		expect(m).toEqual({ type: 'sessionanswer', stopped: true, pid: 'p1', name: 'Arena', from: 'A', peers: ['B'] });
		expect('to' in m).toBe(false);
	});
	it('a closed proposal is remembered (for a late accept), at most 8', () => {
		for (let i = 0; i < 12; i++) closeProposal('q' + i, 'N' + i);
		expect(closedName('q11')).toBe('N11');
		expect(closedName('q4')).toBe('N4');
		expect(closedName('q3')).toBe(undefined);
		expect(closedName(7)).toBe(undefined);
	});
	it('a decline from a peer the proposal asked closes it and sends the stop to every other peer it asked', () => {
		const dec = ans.slice(ans.indexOf('if (!data.accept) {'));
		expect(dec).toMatch(/if \(!pendingProposal\.needed\.includes\(link\)\) return;/);
		// #768-3: every peer the proposal asked except the one who declined: the accepters are told, an open prompt closes
		expect(dec).toMatch(/closeProposal\(pid, name\);\s*(?:\/\/[^\n]*\s*)?const others = needed\.filter\(\(id\) => id !== link\);\s*if \(others\.length\) peer\.send\(stopMessage\(\{ from: peer\.peer\.id, pid, name, peers: others \}\)\);\s*pendingProposal = null;/);
	});
	it('an accept that arrives after the proposal closed is answered with the stop, and never counted', () => {
		const late = ans.slice(ans.indexOf('if (data.accept && typeof data.pid'), ans.indexOf('if (!pendingProposal) return;'));
		expect(late).toMatch(/closedName\(data\.pid\)/);
		expect(late).toMatch(/peers: \[link\]/);
		expect(late).toMatch(/return;\s*\}\s*$/);
	});
	it('the proposal names itself (pid) and the receiver echoes it on its answer', () => {
		expect(src).toMatch(/type: 'sessionproposal',[\s\S]{0,80}pid,/);
		expect(src).toMatch(/peer\.send\(\{ type: 'sessionanswer', accept, pid, from: peer\.peer\.id, to: data\.from \}\)/);
	});
});

// #768-3 (the red on pc + Deck): C's Accept/Decline card closed itself after 15 s (Toasts.svelte autoDismiss, a plain
// action toast), so on a slow host it was gone under the person's click and the proposal stayed open with nobody
// to answer it. The prompt is now one sticky card per proposal (id'd by its pid, so the stack keeps its node); only
// the person's answer, the proposer's own stop for that pid, or a newer proposal from the same proposer replaces it.
describe('#768-3: the proposal prompt waits for the person', () => {
	// the prompts are module state: each test asks from its own proposers
	let run = 0;
	/** @param {string} x */
	const L = (x) => x + run;
	beforeEach(() => {
		run++;
		h.cards.length = 0;
		h.dismissed.length = 0;
		h.byId.length = 0;
		h.history.length = 0;
	});
	/** @param {string} link @param {string | undefined} pid */
	const ask = (link, pid, name = 'Arena') => {
		const said = /** @type {string[]} */ ([]);
		askProposal({ link, pid, name, text: 'A wants to load session "' + name + '"', accept: () => said.push('accept'), decline: () => said.push('decline') });
		return { said, card: last() };
	};
	it('the card is sticky and id\'d by the pid (never a timed toast), and lands in the history', () => {
		const { card } = ask(L('A'), 'p7');
		expect(card.id).toBe(askIdFor(L('A'), 'p7'));
		expect(card.actions.map((/** @type {any} */ a) => a.label)).toEqual(['Accept', 'Decline']);
		expect(h.toasts).not.toContain('A wants to load session "Arena"');
		expect(h.history).toEqual(['A wants to load session "Arena"']);
		// an ask an agent page may answer: the explicit kind session-load (claude:9), still mirrored into Play
		expect(card.opts).toEqual({ play: 'hand', offer: 'session-load' });
	});
	it('a stop from a third peer, or naming another proposal, leaves the card alone', () => {
		ask(L('A'), 'p7');
		expect(proposalAskStopped({ pid: 'p7' }, L('C'))).toBe(false);
		expect(proposalAskStopped({ pid: 'other' }, L('A'))).toBe(false);
		expect(proposalAskStopped({}, L('A'))).toBe(false);
		expect(h.byId).toEqual([]);
		expect(h.dismissed).toEqual([]);
	});
	it('the proposer\'s own stop for that pid withdraws the card with the notice, once', () => {
		ask(L('A'), 'p8');
		expect(proposalAskStopped({ pid: 'p8' }, L('A'))).toBe(true);
		expect(h.dismissed).toEqual([askIdFor(L('A'), 'p8')]);
		expect(h.byId).toEqual([{ id: askIdFor(L('A'), 'p8'), text: peerStoppedText('Arena'), actions: [] }]);
		expect(proposalAskStopped({ pid: 'p8' }, L('A'))).toBe(false);
		expect(h.byId.length).toBe(1);
	});
	it('a newer proposal from the same proposer replaces the older card; another proposer\'s does not', () => {
		ask(L('A'), 'p1');
		ask(L('B'), 'q1');
		ask(L('A'), 'p2');
		expect(h.dismissed).toEqual([askIdFor(L('A'), 'p1')]);
		expect(proposalAskStopped({ pid: 'p1' }, L('A'))).toBe(false);
		expect(proposalAskStopped({ pid: 'q1' }, L('B'))).toBe(true);
	});
	it('an answer settles the card: a later stop for it is the accept\'s business, not the prompt\'s', () => {
		const { said, card } = ask(L('A'), 'p9');
		card.actions[1].action();
		expect(said).toEqual(['decline']);
		expect(proposalAskStopped({ pid: 'p9' }, L('A'))).toBe(false);
		const two = ask(L('A'), 'p10');
		two.card.onDismiss();
		expect(proposalAskStopped({ pid: 'p10' }, L('A'))).toBe(false);
	});
	it('an older proposer (no pid) gets a card keyed by its link that no stop can close', () => {
		const { card } = ask(L('A'), undefined);
		expect(card.id).toBe(askIdFor(L('A'), undefined));
		expect(proposalAskStopped({ pid: undefined }, L('A'))).toBe(false);
	});
	it('sessions.js asks through askProposal (no plain showToast), and a stop that is not for an accept goes to the prompt', () => {
		const src = readFileSync(new URL('../../src/lib/sessions.js', import.meta.url), 'utf8');
		const prop = src.slice(src.indexOf('export function applySessionProposal('), src.indexOf('// ---- share-or-stash on connect'));
		expect(prop).toMatch(/askProposal\(\{/);
		expect(prop).not.toMatch(/showToast\(/);
		const ans = src.slice(src.indexOf('export function applySessionAnswer('));
		expect(ans).toMatch(/if \(!proposalStoppedByPeer\(data, link, \(id\) => deleteSession\(id\)\)\) proposalAskStopped\(data, link\);/);
	});
});
