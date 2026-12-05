// 113-consent (flag ai-together-3): the words table, the Tour rules, the new grant kinds.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { get } from 'svelte/store';
import { FLAG_DEFAULT, TOGETHER3_WORDS as W, createTour, setTogether3ForTest, together3On, tourChip, tourStopper, TOUR_MS } from '../../src/lib/ai/together3.js';
import { KIND_WORDS } from '../../src/lib/ai/showCore.js';
import { GRANT_KINDS, showGrants, revokeGrant } from '../../src/lib/ai/showGrants.js';
import { GRANT_WORDS } from '../../src/lib/ai/uiStateCore.js';

const { answerNewestAsk } = await import('../../src/lib/ai/personAsk.js');
const { showTool, showToolResetForTest, showToolClockForTest, gateOwnKind, paceNow, endTour } = await import('../../src/lib/ai/showTool.js');

afterEach(() => setTogether3ForTest(null));

describe('113-consent: the flag and the ONE words table (master Q2-Q8, verbatim)', () => {
	it('is off by default', () => {
		expect(FLAG_DEFAULT).toBe(false);
		setTogether3ForTest(null);
		expect(together3On()).toBe(false);
	});
	it('says the master\'s sentences word for word', () => {
		expect(W.tourPrompt('Claude')).toBe('Let Claude show you things faster for 10 minutes? Tour mode: about one step a second. Stop any time.');
		expect([W.tourYes, W.tourNo]).toEqual(['10 minutes', 'No']);
		expect(W.tourChip(9) + W.tourStop).toBe('Tour mode · 9 min · Stop');
		expect(W.serverCap(12)).toBe('Too many screen actions from this connection: wait 12 s');
		expect('Let Claude ' + W.dialog + '?').toBe("Let Claude answer the app's Save changes questions for you (Save or Cancel)?");
		expect(W.discardPrompt('Claude', 'notes.md')).toBe('Let Claude discard your changes to notes.md? They cannot be got back.');
		expect('Let Claude ' + W.code + '?').toBe('Let Claude open and close code tabs for you?');
		expect('Let Claude ' + W.chat + '?' + W.chatTail('Claude')).toBe("Let Claude post in this session's Chat? Everyone here sees its messages, marked as from Claude (agent).");
		expect('Let Claude ' + W.lock + '?' + W.lockTail).toBe('Let Claude lock the objects it is working on? Nobody else can change a locked object until it unlocks; you and the host can always unlock it.');
		expect(W.undoConfirm('Claude', 5, 2)).toBe("Undo Claude's last 5 steps? Changes others made stay. 2 steps cannot be undone because someone changed those objects since.");
		expect(W.undoMenu('Claude')).toBe("Undo Claude's steps");
	});
	it('the code kind\'s words widen only with the flag on, in the question and in Settings ▸ Privacy', () => {
		setTogether3ForTest(false);
		expect(KIND_WORDS.code).toBe('open code for you');
		expect(GRANT_WORDS.code).toBe('open code for you');
		setTogether3ForTest(true);
		expect(KIND_WORDS.code).toBe('open and close code tabs for you');
		expect(GRANT_WORDS.code).toBe('open and close code tabs for you');
	});
	it('dialog, chat and lock are grant kinds of their own', () => {
		for (const k of ['dialog', 'chat', 'lock']) {
			expect(GRANT_KINDS).toContain(k);
			expect(GRANT_WORDS[k]).toBe(W[/** @type {'dialog'} */ (k)]);
		}
	});
});

describe('113-consent Q2: the Tour rules (pure)', () => {
	let t = 0;
	const tour = createTour(() => t);
	beforeEach(() => {
		t = 1_000_000;
		tour.reset();
	});
	it('on for 10 minutes for the agent the person said yes to, and for nobody else', () => {
		expect(tour.mayAsk('A').why).toBe('');
		tour.asked('A');
		expect(tour.accept('A')).toBe(t + TOUR_MS);
		expect(tour.of('A')?.until).toBe(t + TOUR_MS);
		expect(tour.of('B')).toBe(null);
		t += TOUR_MS;
		expect(tour.of('A')).toBe(null);
	});
	it('after No that agent cannot ask again; any agent asks at most once per 10 minutes', () => {
		tour.asked('A');
		tour.decline('A');
		expect(tour.mayAsk('B').why).toMatch(/less than 10 minutes/);
		expect(tour.mayAsk('B').retryAfterMs).toBe(TOUR_MS);
		t += TOUR_MS;
		expect(tour.mayAsk('B').why).toBe('');
		expect(tour.mayAsk('A').why).toMatch(/said No/);
	});
	it('Stop ends it; a stop for another agent does not', () => {
		tour.accept('A');
		expect(tour.stop('B')).toBe(false);
		expect(tour.stop()).toBe(true);
		expect(tour.current()).toBe(null);
	});
});

describe('113-consent Q2: show {action: "pace", pace: "tour"} in the tab', () => {
	beforeEach(() => {
		showToolResetForTest();
		showToolClockForTest(5_000_000);
	});
	it('flag off: raising stays the person\'s, as before (no question)', async () => {
		setTogether3ForTest(false);
		const r = await showTool({ action: 'pace', pace: 'tour' }, { by: 'Claude' });
		expect(r.error).toMatch(/only the person raises it/);
		expect(r.needsConfirm).toBeUndefined();
	});
	it('flag on: asks on screen; "10 minutes" turns Tour on for THAT agent, the chip shows, every answer carries tourUntil', async () => {
		setTogether3ForTest(true);
		const r = await showTool({ action: 'pace', pace: 'tour' }, { by: 'Claude' });
		expect(r.needsConfirm).toBe(true);
		expect(r.choices).toEqual(['10 minutes', 'No']);
		expect(answerNewestAsk('10 minutes')).toBe(true);
		const st = paceNow('Claude');
		expect(st.pace).toBe('tour');
		expect(st.tourUntil).toBe(5_000_000 + TOUR_MS);
		expect(get(tourChip)).toEqual({ by: 'Claude', until: 5_000_000 + TOUR_MS });
		expect(paceNow('ChatGPT').tourUntil).toBeUndefined();
		const again = await showTool({ action: 'panels' }, { by: 'Claude' });
		expect(again.tourUntil).toBe(5_000_000 + TOUR_MS);
		expect(again.pace).toBe('tour');
		tourStopper.stop();
		expect(get(tourChip)).toBe(null);
		expect(paceNow('Claude').pace).toBe('normal');
	});
	it('after No, that agent is refused without a question; another agent waits out the 10 minutes', async () => {
		setTogether3ForTest(true);
		await showTool({ action: 'pace', pace: 'tour' }, { by: 'Claude' });
		answerNewestAsk('No');
		const r = await showTool({ action: 'pace', pace: 'tour' }, { by: 'Claude' });
		expect(r.error).toMatch(/said No/);
		const b = await showTool({ action: 'pace', pace: 'tour' }, { by: 'ChatGPT' });
		expect(b.error).toMatch(/less than 10 minutes/);
		expect(b.retryAfter).toBeGreaterThan(0);
	});
	it('Tour ends when that agent leaves', async () => {
		setTogether3ForTest(true);
		await showTool({ action: 'pace', pace: 'tour' }, { by: 'Claude' });
		answerNewestAsk('10 minutes');
		endTour('Claude');
		expect(paceNow('Claude').tourUntil).toBeUndefined();
	});
});

describe('113-consent: the own-kind question (dialog / chat / lock)', () => {
	beforeEach(() => showToolResetForTest());
	it('flag off: refused, nothing asked', async () => {
		setTogether3ForTest(false);
		const r = await gateOwnKind('chat', 'reply', {}, 'Claude', () => ({ ok: true }));
		expect(r.error).toBe('not available yet');
	});
	it('asks its own question in the master\'s words; Always is listed in Settings ▸ Privacy with Revoke', async () => {
		setTogether3ForTest(true);
		const r = await gateOwnKind('lock', 'update_objects', {}, 'Claude', () => ({ ok: true }), { tail: W.lockTail });
		expect(r.needsConfirm).toBe(true);
		expect(r.choices).toEqual(['Always', 'This time', 'No']);
		answerNewestAsk('Always');
		expect(await gateOwnKind('lock', 'update_objects', { confirmId: r.confirmId }, 'Claude', () => ({ ok: true }))).toMatchObject({ ok: true, answer: 'Always' });
		expect(showGrants().some((g) => g.kind === 'lock' && g.app === 'Claude' && g.answer === 'always' && g.what === W.lock)).toBe(true);
		expect(await gateOwnKind('lock', 'update_objects', {}, 'Claude', () => ({ ok: true }))).toEqual({ ok: true });
		revokeGrant('lock', 'Claude');
		expect(showGrants().some((g) => g.kind === 'lock' && g.answer === 'always')).toBe(false);
	});
	it('everyTime (Discard): This time / No only, asked on each call', async () => {
		setTogether3ForTest(true);
		const r = await gateOwnKind('dialog', 'show', { x: 1 }, 'Claude', () => ({ ok: true }), { everyTime: true, prompt: W.discardPrompt('Claude', 'a.md') });
		expect(r.choices).toEqual(['This time', 'No']);
		answerNewestAsk('This time');
		const again = await gateOwnKind('dialog', 'show', { x: 2 }, 'Claude', () => ({ ok: true }), { everyTime: true, prompt: W.discardPrompt('Claude', 'a.md') });
		expect(again.needsConfirm).toBe(true);
	});
});
