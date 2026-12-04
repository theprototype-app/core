// 141.2 sweep 3: the lasting notice a proposer gets when every peer accepted but its own "Backup before" could not
// be written, so nobody loaded. The card must stay (sticky info card, closable), name the session, and its
// Download scene button must either download or say why it cannot.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ cards: /** @type {any[]} */ ([]) }));
vi.mock('../../src/stores/appStore', () => ({
	showInfoToast: (/** @type {string} */ id, /** @type {string} */ text, /** @type {any[]} */ actions, /** @type {any} */ onDismiss, /** @type {any} */ noClose) =>
		h.cards.push({ id, text, actions, onDismiss, noClose })
}));

import { showProposalStopped, proposalStoppedText, PROPOSAL_STOPPED_ID, DOWNLOAD_TOO_LARGE } from '../../src/lib/proposalStopped.js';

const last = () => /** @type {any} */ (h.cards.at(-1));
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('stopped session proposal: the lasting notice (141.2 sweep 3)', () => {
	beforeEach(() => {
		h.cards.length = 0;
	});
	it('names the session, says nothing was replaced, and is a sticky card the person can close', () => {
		showProposalStopped('Arena', async () => {});
		expect(last().id).toBe(PROPOSAL_STOPPED_ID);
		expect(last().text).toBe(proposalStoppedText('Arena'));
		expect(last().text).toMatch(/not replaced because its backup could not be saved/);
		expect(last().text).toMatch(/"Arena" was not loaded for the room/);
		expect(last().noClose).toBeFalsy(); // the ✕ stays: dismissable by the person
		expect(last().actions.map((/** @type {any} */ a) => a.label)).toEqual(['Download scene']);
		expect(last().actions[0].keepOpen).toBe(true);
	});
	it('Download scene runs the existing scene download and leaves the card as it was', async () => {
		let n = 0;
		showProposalStopped('Arena', async () => void n++);
		last().actions[0].action();
		await flush();
		expect(n).toBe(1);
		expect(last().text).toBe(proposalStoppedText('Arena'));
	});
	it('a scene too large to write as a file says so on the card instead of failing silently', async () => {
		showProposalStopped('Arena', async () => {
			throw new RangeError('Invalid string length');
		});
		last().actions[0].action();
		await flush();
		expect(last().id).toBe(PROPOSAL_STOPPED_ID);
		expect(last().text).toBe(proposalStoppedText('Arena') + ' ' + DOWNLOAD_TOO_LARGE);
		expect(last().actions[0].label).toBe('Download scene'); // still there to try again
	});
	it('any other download failure is named too', async () => {
		showProposalStopped('Arena', async () => {
			throw new Error('disk full');
		});
		last().actions[0].action();
		await flush();
		expect(last().text).toMatch(/The download failed: disk full$/);
	});
});
