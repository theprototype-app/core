// 141.186: a session proposal, receiver side. Every accepting device keeps its own backup before it answers, the
// lasting card names that backup and restores it, a backup that cannot be written declines, and a proposer that
// stopped tells every peer who accepted, which clears that accept.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';

const h = vi.hoisted(() => ({ cards: /** @type {any[]} */ ([]), toasts: /** @type {string[]} */ ([]) }));
vi.mock('../../src/stores/appStore', () => ({
	showInfoToast: (/** @type {string} */ id, /** @type {string} */ text, /** @type {any[]} */ actions) => h.cards.push({ id, text, actions }),
	showToast: (/** @type {string} */ text) => h.toasts.push(text)
}));

import {
	acceptProposal,
	proposalStoppedByPeer,
	acceptState,
	acceptedText,
	declinedText,
	peerStoppedText,
	backupName,
	PROPOSAL_ACCEPTED_ID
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
		proposalStoppedByPeer({ from: 'A' }); // clear any accept left by the previous test
		h.cards.length = 0;
	});
	it('the backup is written BEFORE the answer goes out, and the answer is Accept', async () => {
		const { p, order, answers } = setup(() => ({ id: 'b1', name: backupName('Arena') }));
		expect(await p).toBe(true);
		expect(order).toEqual(['save', 'answer']);
		expect(answers).toEqual([true]);
		expect(acceptState()).toEqual({ from: 'A', name: 'Arena', backupId: 'b1' });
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
		proposalStoppedByPeer({ from: 'A' });
		h.cards.length = 0;
	});
	it('a peer who accepted is told in one notice, on the same card, and its accept state is cleared', async () => {
		await setup(() => ({ id: 'b1', name: 'Backup before "Arena"' })).p;
		expect(proposalStoppedByPeer({ from: 'A', name: 'Arena' })).toBe(true);
		expect(acceptState()).toBe(null);
		expect(last().id).toBe(PROPOSAL_ACCEPTED_ID); // replaces the accepted card: one notice
		expect(last().text).toBe('"Arena" was not loaded. Nobody\'s scene changed.');
		expect(last().text).toBe(peerStoppedText('Arena'));
		expect(last().actions).toEqual([]); // nothing to restore: the scene did not change
	});
	it('a stop from someone this device did not accept from changes nothing', async () => {
		await setup(() => ({ id: 'b1', name: 'Backup before "Arena"' })).p;
		const n = h.cards.length;
		expect(proposalStoppedByPeer({ from: 'C', name: 'Arena' })).toBe(false);
		expect(acceptState()?.from).toBe('A');
		expect(h.cards.length).toBe(n);
	});
	it('a second stop (already cleared) is not a second notice', async () => {
		await setup(() => ({ id: 'b1', name: 'Backup before "Arena"' })).p;
		proposalStoppedByPeer({ from: 'A', name: 'Arena' });
		const n = h.cards.length;
		expect(proposalStoppedByPeer({ from: 'A', name: 'Arena' })).toBe(false);
		expect(h.cards.length).toBe(n);
	});
});

describe('sessions.js wiring (141.186)', () => {
	const src = readFileSync(new URL('../../src/lib/sessions.js', import.meta.url), 'utf8');
	const recv = src.slice(src.indexOf('export function applySessionProposal('), src.indexOf('// ---- share-or-stash on connect'));
	const ans = src.slice(src.indexOf('export function applySessionAnswer('));
	it('Accept goes through acceptProposal with the "Backup before" save, never a bare answer(true)', () => {
		expect(recv).toMatch(/\{ label: 'Accept', action: accept \}/);
		expect(recv).not.toMatch(/answer\(true\)/);
		expect(recv).toMatch(/saveSession\(backupName\(name\), \{ listOnly: true \}\)/);
		expect(recv).toMatch(/restore: \(id\) => requestLoadSession\(id\)/);
	});
	it('a stop notice is read before the proposer-only check, and only by a peer it names', () => {
		const stop = ans.indexOf('if (data.stopped)');
		expect(stop).toBeGreaterThan(0);
		expect(stop).toBeLessThan(ans.indexOf('if (!pendingProposal'));
		expect(ans).toMatch(/data\.peers\.includes\(peer\?\.peer\?\.id\)\) proposalStoppedByPeer\(data\);\s*return;/);
	});
});
