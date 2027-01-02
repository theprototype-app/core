// @ts-nocheck
// 113-consent (flag ai-together-3): the words table, the Tour rules, the new grant kinds.
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
// row 6 reaches lockControl -> geometries.svelte.js (runes): the shared stub
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
import { get } from 'svelte/store';
import { FLAG_DEFAULT, TOGETHER3_WORDS as W, openDialogs, unsavedDialog, createTour, setTogether3ForTest, together3On, tourChip, tourStopper, TOUR_MS } from '../../src/lib/ai/together3.js';
import { KIND_WORDS } from '../../src/lib/ai/showCore.js';
import { GRANT_KINDS, showGrants, revokeGrant, setAlways } from '../../src/lib/ai/showGrants.js';
import { GRANT_WORDS } from '../../src/lib/ai/uiStateCore.js';

const { answerNewestAsk } = await import('../../src/lib/ai/personAsk.js');
const { showTool, showToolResetForTest, showToolClockForTest, gateOwnKind, paceNow, endTour } = await import('../../src/lib/ai/showTool.js');

afterEach(() => setTogether3ForTest(null));

describe('113-consent: the flag and the ONE words table (master Q2-Q8, verbatim)', () => {
	it('is on by default since the owner\'s OK (6 Dec); a device\'s "0" turns it off', () => {
		expect(FLAG_DEFAULT).toBe(true);
		setTogether3ForTest(null);
		expect(together3On()).toBe(true);
		SafeStore.safeStorage.setItem('tp:flag:ai-together-3', '0');
		expect(together3On()).toBe(false);
		SafeStore.safeStorage.removeItem('tp:flag:ai-together-3');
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
	}, 30000); // cold imports of the whole AI stack: past 5 s on a loaded runner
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

// ---- rows 3-4: a tiny fake DOM (the unit env is node; no jsdom in the tree)
class El {
	/** @param {Record<string, string>} attrs @param {string} text @param {El[]} kids */
	constructor(attrs = {}, text = '', kids = [], tag = 'div') {
		this.attrs = attrs; this.text = text; this.kids = kids; this.tag = tag; this.hidden = false; this.isConnected = true; this.clicks = 0;
	}
	getAttribute(n) { return this.attrs[n] ?? null; }
	closest() { return null; }
	get textContent() { return [this.text, ...this.kids.map((k) => k.textContent)].filter(Boolean).join(' '); }
	all() { return this.kids.flatMap((k) => [k, ...k.all()]); }
	/** a few selectors only: tag, [type="password"], [data-choice="x"] */
	match(sel) {
		if (sel === 'button') return this.tag === 'button';
		if (sel === 'input[type="password"]') return this.tag === 'input' && this.attrs.type === 'password';
		const m = /^\[([\w-]+)="([^"]*)"\]$/.exec(sel);
		return !!m && this.attrs[m[1]] === m[2];
	}
	querySelectorAll(sel) { return this.all().filter((e) => e.match(sel)); }
	querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
	click() { this.clicks++; }
}
const fakeDoc = (/** @type {El[]} */ ...roots) => ({
	querySelectorAll: (/** @type {string} */ sel) => {
		const every = roots.flatMap((r) => [r, ...r.all()]);
		if (sel.includes(',')) return every.filter((e) => e.attrs.role === 'dialog' || e.attrs.role === 'alertdialog' || e.attrs['aria-modal'] === 'true');
		return every.filter((e) => e.match(sel));
	},
	getElementById: () => null
});
const btn = (/** @type {string} */ t, /** @type {string} */ c) => new El({ 'data-choice': c }, t, [], 'button');
const unsaved = (/** @type {string} */ file) =>
	new El({ role: 'alertdialog', 'aria-modal': 'true', 'aria-label': 'Save changes?', 'data-ai-dialog': 'unsaved', 'data-file': file }, 'Save changes to ' + file + '?', [btn('Save', 'save'), btn('Cancel', 'cancel'), btn('Discard', 'discard')]);

describe('113-consent row 3: inspect {action: "ui"} lists open dialogs; a private question is only named', () => {
	it('lists the app\'s own dialog with title, text and buttons; a sign-in / consent / password one without any text', () => {
		const signIn = new El({ role: 'dialog', 'aria-label': 'Sign in' }, 'Sign in with your email', [new El({ type: 'password' }, '', [], 'input'), btn('Continue', '')]);
		const consent = new El({ role: 'dialog', 'data-ai-dialog': 'private' }, 'Keep these rooms?', [btn('Yes', '')]);
		// fable-read-193: a dialog nobody marked and whose words miss the private list (a join approval) is named, never read
		const other = new El({ role: 'dialog', 'aria-label': 'Join request' }, 'Sam Carter wants to join from 203.0.113.7', [btn('Approve', ''), btn('Deny', '')]);
		const hiddenOne = new El({ role: 'dialog', 'aria-label': 'Old' }, 'gone');
		hiddenOne.hidden = true;
		const list = openDialogs(/** @type {any} */ (fakeDoc(unsaved('notes.md'), signIn, consent, other, hiddenOne)));
		expect(list).toEqual([
			{ kind: 'unsaved', title: 'Save changes?', file: 'notes.md', choices: ['save', 'cancel', 'discard'], text: 'Save changes to notes.md? Save Cancel Discard', buttons: ['Save', 'Cancel', 'Discard'] },
			{ kind: 'private', title: W.dialogHidden },
			{ kind: 'private', title: W.dialogHidden },
			{ kind: 'other', title: 'Join request' }
		]);
		expect(JSON.stringify(list)).not.toMatch(/Sam Carter|203\.0\.113|Approve|Deny/);
		expect(W.dialogHidden).toBe('a question only you can answer');
		expect(JSON.stringify(list)).not.toMatch(/email|Keep these rooms/);
	});
	it('unsavedDialog picks the one for the file, else the newest, never another dialog', () => {
		const d = fakeDoc(unsaved('a.md'), new El({ role: 'dialog' }, 'x'), unsaved('b.md'));
		expect(unsavedDialog(/** @type {any} */ (d))?.file).toBe('b.md');
		expect(unsavedDialog(/** @type {any} */ (d), 'a.md')?.file).toBe('a.md');
		expect(unsavedDialog(/** @type {any} */ (d), 'c.md')).toBe(null);
	});
	it("the Code window's close question (every unsaved file in data-file) is found by any one of them", () => {
		const d = fakeDoc(unsaved('notes.md, b.js'));
		expect(unsavedDialog(/** @type {any} */ (d), 'b.js')?.file).toBe('notes.md, b.js');
		expect(unsavedDialog(/** @type {any} */ (d), 'notes.md')?.file).toBe('notes.md, b.js');
		expect(unsavedDialog(/** @type {any} */ (d), 'b')).toBe(null);
	});
});

describe('113-consent row 3: show {action: "dialog", choice} (kind dialog; Discard asks each time)', () => {
	/** @type {El} */ let dlg;
	beforeEach(() => {
		showToolResetForTest();
		revokeGrant('dialog', 'Claude');
		dlg = unsaved('notes.md');
		/** @type {any} */ (globalThis).document = fakeDoc(dlg);
	});
	afterEach(() => { delete (/** @type {any} */ (globalThis).document); });
	const press = (/** @type {string} */ c) => dlg.querySelector('[data-choice="' + c + '"]')?.clicks;
	it('flag off: no such action, nothing pressed', async () => {
		setTogether3ForTest(false);
		const r = await showTool({ action: 'dialog', dialog: { choice: 'save' } }, { by: 'Claude' });
		expect(r.error).toBeDefined();
		expect(press('save')).toBe(0);
	});
	it('Save asks the dialog kind once (Always), then presses Save without asking', async () => {
		setTogether3ForTest(true);
		const r = await showTool({ action: 'dialog', dialog: { choice: 'save' } }, { by: 'Claude' });
		expect(r.needsConfirm).toBe(true);
		expect(r.choices).toEqual(['Always', 'This time', 'No']);
		expect(press('save')).toBe(0);
		answerNewestAsk('Always');
		const ok = await showTool({ action: 'dialog', dialog: { choice: 'save' }, confirmId: r.confirmId }, { by: 'Claude' });
		expect(ok).toMatchObject({ dialog: 'unsaved', file: 'notes.md', choice: 'save', pressed: true });
		expect(press('save')).toBe(1);
		const c = await showTool({ action: 'dialog', dialog: { choice: 'cancel' } }, { by: 'Claude' });
		expect(c).toMatchObject({ choice: 'cancel', pressed: true });
		expect(press('cancel')).toBe(1);
	});
	it('Discard asks each time in the master\'s words, even with dialog on Always', async () => {
		setTogether3ForTest(true);
		setAlways('dialog', true, 'Claude');
		const r = await showTool({ action: 'dialog', dialog: { choice: 'discard' } }, { by: 'Claude' });
		expect(r.needsConfirm).toBe(true);
		expect(r.choices).toEqual(['This time', 'No']);
		expect(r.summary).toBe('discard your changes to notes.md');
		answerNewestAsk('No');
		const no = await showTool({ action: 'dialog', dialog: { choice: 'discard' }, confirmId: r.confirmId }, { by: 'Claude' });
		expect(no.pressed).toBeUndefined();
		expect(press('discard')).toBe(0);
	});
	it('no Save-changes question open: refused, the other dialogs are only listed', async () => {
		setTogether3ForTest(true);
		/** @type {any} */ (globalThis).document = fakeDoc(new El({ role: 'dialog', 'aria-label': 'Publish' }, 'Publish to the web?', [btn('Publish', 'save')]));
		const r = await showTool({ action: 'dialog', dialog: { choice: 'save' } }, { by: 'Claude' });
		expect(r.error).toMatch(/not yours to answer/);
		expect(r.dialogs).toEqual([{ kind: 'private', title: W.dialogHidden }]);
		expect(r.needsConfirm).toBeUndefined();
	});
	it('a bad choice is refused', async () => {
		setTogether3ForTest(true);
		expect((await showTool({ action: 'dialog', dialog: { choice: 'ok' } }, { by: 'Claude' })).error).toMatch(/save, cancel or discard/);
	});
});

describe('113-consent row 4: show {action: "code", state: "close_tab", path}', () => {
	/** @type {any} */ let ws;
	beforeEach(async () => {
		showToolResetForTest();
		revokeGrant('code', 'Claude');
		ws = await import('../../src/lib/codeWorkspace');
		ws.codeTabs.set([
			{ id: 't1', title: 'door.js', code: 'a', saved: 'a' },
			{ id: 't2', title: 'notes.md', code: 'b2', saved: 'b' },
			{ id: 't3', title: 'x.js', code: '', saved: '' },
			{ id: 't4', title: 'x.js', code: '', saved: '' }
		]);
	});
	afterEach(() => ws.codeTabs.set([]));
	it('flag off: refused', async () => {
		setTogether3ForTest(false);
		const r = await showTool({ action: 'code', code: { state: 'close_tab', path: 'door.js' } }, { by: 'Claude' });
		expect(r.error).toMatch(/not available/);
		expect(ws.codeTabs).toBeDefined();
	});
	it('a tab with unsaved changes is never closed: blocked "unsaved" + the file, before any question', async () => {
		setTogether3ForTest(true);
		setAlways('code', true, 'Claude');
		const r = await showTool({ action: 'code', code: { state: 'close_tab', path: 'Scripts/notes.md' } }, { by: 'Claude' });
		expect(r).toMatchObject({ blocked: 'unsaved', file: 'notes.md' });
		expect(r.needsConfirm).toBeUndefined();
		expect(get(ws.codeTabs).length).toBe(4);
	});
	it('no such tab, or two of that name: refused with the list', async () => {
		setTogether3ForTest(true);
		const none = await showTool({ action: 'code', code: { state: 'close_tab', path: 'nope.js' } }, { by: 'Claude' });
		expect(none.error).toMatch(/no open Code tab/);
		const two = await showTool({ action: 'code', code: { state: 'close_tab', path: 'x.js' } }, { by: 'Claude' });
		expect(two.error).toMatch(/names 2 tabs/);
		expect(two.tabs.map((/** @type {any} */ t) => t.tabId)).toEqual(['t3', 't4']);
	});
	it('a saved tab closes after the code kind\'s (widened) question', async () => {
		setTogether3ForTest(true);
		const r = await showTool({ action: 'code', code: { state: 'close_tab', path: 'door.js' } }, { by: 'Claude' });
		expect(r.needsConfirm).toBe(true);
		expect(JSON.stringify(r)).toContain('open and close code tabs for you');
		answerNewestAsk('This time');
		const ok = await showTool({ action: 'code', code: { state: 'close_tab', path: 'door.js' }, confirmId: r.confirmId }, { by: 'Claude' });
		expect(ok).toMatchObject({ closed: 'door.js', tabId: 't1', left: 3 });
		expect(get(ws.codeTabs).map((/** @type {any} */ t) => t.id)).toEqual(['t2', 't3', 't4']);
	});
});

// ---- row 5: the session Chat (Q6)
import { createInbox, CHAT_SAY_PER_MIN } from '../../src/lib/agent/agentInboxCore.js';
import { CHAT_PER_MIN } from '../../src/lib/ai/together3.js';
import { validateWireMessage as validateWire } from '../../src/lib/wireValidate.js';

describe('113-consent row 5: show {action: "say", say: {text}} (connector, the person\'s tab)', () => {
	/** @type {any[]} */ let lines;
	beforeEach(async () => {
		showToolResetForTest();
		showToolClockForTest(9_000_000);
		revokeGrant('chat', 'Claude');
		lines = [];
		(await import('../../src/lib/ai/showTool.js')).chatSendForTest((text, mark) => (lines.push({ text, ...mark }), true));
	});
	const say = async (/** @type {any} */ a) => (await import('../../src/lib/ai/showTool.js')).chatSayTool(a, { by: 'Claude' });
	it('flag off: refused, nothing asked, nothing posted', async () => {
		setTogether3ForTest(false);
		const r = await say({ to: 'chat', text: 'hi' });
		expect(r.error).toMatch(/not available/);
		expect(r.needsConfirm).toBeUndefined();
		expect(lines).toEqual([]);
	});
	it('113-final Q6b: muted by the host, the line is still sent (display-only mute) and the AI is told', async () => {
		setTogether3ForTest(true);
		const { setAlways: always } = await import('../../src/lib/ai/showGrants.js');
		always('chat', true, 'Claude');
		const mute = await import('../../src/lib/connectorMute.js');
		peers.set(/** @type {any} */ ({ peer: { id: 'me1' } }));
		mute.receiveConnectorMute('host1', { to: 'me1', mute: true }, { host: 'host1' });
		const r = await say({ to: 'chat', text: 'still here' });
		expect(r).toMatchObject({ said: true, mutedByHost: true });
		expect(lines).toEqual([{ text: 'still here', agent: 'Claude' }]);
		mute.resetConnectorMutes();
		expect((await say({ to: 'chat', text: 'again' })).mutedByHost).toBeUndefined();
		revokeGrant('chat', 'Claude');
		peers.set(/** @type {any} */ (null));
	});
	it('asks the chat kind in Q6\'s words; then posts marked as from the agent', async () => {
		setTogether3ForTest(true);
		const r = await say({ to: 'chat', text: 'The bridge is done' });
		expect(r.needsConfirm).toBe(true);
		expect(r.summary).toBe(W.chat);
		expect(lines).toEqual([]);
		answerNewestAsk('This time');
		const ok = await say({ to: 'chat', text: 'The bridge is done', confirmId: r.confirmId });
		expect(ok).toMatchObject({ said: true, to: 'chat', as: 'Claude (agent)' });
		expect(lines).toEqual([{ text: 'The bridge is done', agent: 'Claude' }]);
	});
	it(`at most ${CHAT_PER_MIN} a minute; never a / command; to other than "chat" is an agent's`, async () => {
		setTogether3ForTest(true);
		setAlways('chat', true, 'Claude');
		for (let i = 0; i < CHAT_PER_MIN; i++) expect((await say({ to: 'chat', text: 'line ' + i })).said).toBe(true);
		const over = await say({ to: 'chat', text: 'one more' });
		expect(over).toMatchObject({ limited: true });
		expect(over.retryAfterMs).toBeGreaterThan(0);
		expect(lines.length).toBe(CHAT_PER_MIN);
		showToolClockForTest(9_000_000 + 60_001);
		expect((await say({ to: 'chat', text: 'later' })).said).toBe(true);
		expect((await say({ to: 'chat', text: '/clear' })).error).toMatch(/never a \/ command/);
		// voice-to-agent: any other `to` is a task for an agent (here: no session, so refused)
		expect((await say({ to: 'agent2', text: 'x' })).error).toMatch(/not in a session/);
	});
	it('the wire takes the agent mark (at most 64 characters)', () => {
		expect(validateWire({ type: 'chat', message: 'hi', agent: 'Claude' })).toBe(true);
		expect(validateWire({ type: 'chat', message: 'hi', agent: 'x'.repeat(65) })).toBe(false);
	});
});

describe('113-consent row 5: the bridge (reply {to: "chat"}) and messages from the Chat in wait_for_message', () => {
	function fake(over = {}) {
		/** @type {any[]} */ const chat = [];
		let t = 1000;
		const roster = [{ id: 'host1', name: 'Alex', kind: 'person' }, { id: 'agent1', name: 'Claude', kind: 'agent' }];
		const inbox = createInbox({
			selfId: () => 'agent1', roleOf: () => 'editor', host: () => 'host1',
			nameOf: (/** @type {string} */ id) => roster.find((r) => r.id === id)?.name ?? '',
			myName: () => 'Claude', peerList: () => roster.filter((r) => r.id !== 'agent1'),
			send: () => {}, now: () => t, setTimer: () => 0, clearTimer: () => {},
			together3: () => true, sendChat: (/** @type {string} */ text, /** @type {any} */ mark) => (chat.push({ text, ...mark }), true),
			...over
		});
		return { inbox, chat, tick: (/** @type {number} */ ms) => (t += ms) };
	}
	it('a Chat line that @mentions the agent (or @agents) arrives in wait_for_message; others, agents\' and muted ones do not', async () => {
		const { inbox } = fake();
		expect(inbox.receiveChatLine('host1', { type: 'chat', message: 'nice work everyone', sender: 'host1', id: 'host1-a-1' })).toBe(false);
		expect(inbox.receiveChatLine('host1', { type: 'chat', message: 'hey @claude, make it red', sender: 'host1', id: 'host1-a-2' })).toBe(true);
		expect(inbox.receiveChatLine('agent2', { type: 'chat', message: '@claude hi', sender: 'agent2', agent: 'Voice', id: 'agent2-a-3' })).toBe(false);
		expect(inbox.receiveChatLine('host1', { type: 'chat', message: '@claude spoof', sender: 'someone-else', id: 'host1-a-4' })).toBe(false);
		const m = await inbox.next(0);
		expect(m).toMatchObject({ from: 'host1', text: 'hey @claude, make it red', via: 'chat', chatId: 'session' });
		expect(inbox.receiveChatLine('host1', { type: 'chat', message: '@agents stop', sender: 'host1', id: 'host1-a-5' })).toBe(true);
		inbox.receive('host1', { type: 'agentchat', from: 'host1', to: 'agent1', mute: true });
		expect(inbox.receiveChatLine('host1', { type: 'chat', message: '@claude now', sender: 'host1', id: 'host1-a-6' })).toBe(false);
	});
	it('flag off: no Chat line is delivered', () => {
		const { inbox } = fake({ together3: () => false });
		expect(inbox.receiveChatLine('host1', { type: 'chat', message: '@claude hi', sender: 'host1', id: 'host1-b-1' })).toBe(false);
	});
	it('reply {to: "chat"} is refused without the person\'s yes (not wired yet), and while muted', () => {
		const { inbox, chat } = fake();
		expect(inbox.reply({ to: 'chat', text: 'hi' })).toMatchObject({ ok: false, refused: true });
		inbox.receive('host1', { type: 'agentchat', from: 'host1', to: 'agent1', mute: true });
		expect(inbox.reply({ to: 'chat', text: 'hi' })).toMatchObject({ ok: false, muted: true });
		expect(chat).toEqual([]);
	});
	it(`with the yes: posts marked as from the agent, at most ${CHAT_SAY_PER_MIN} a minute`, () => {
		const { inbox, chat, tick } = fake({ chatAllowed: () => true });
		for (let i = 0; i < CHAT_SAY_PER_MIN; i++) expect(inbox.reply({ to: 'chat', text: 'l' + i }).ok).toBe(true);
		expect(inbox.reply({ to: 'chat', text: 'more' })).toMatchObject({ ok: false, limited: true });
		tick(60_001);
		expect(inbox.reply({ to: 'chat', text: 'later' })).toMatchObject({ ok: true, as: 'Claude (agent)' });
		expect(chat[0]).toEqual({ text: 'l0', agent: 'Claude' });
		expect(CHAT_SAY_PER_MIN).toBe(CHAT_PER_MIN);
	});
});

import * as THREE from 'three';
import { writable as writableStore } from 'svelte/store';
import { objectsGroup, lockedObjects, selectedObjects } from '../../src/stores/sceneStore';
import { peers } from '../../src/stores/appStore';
import { sessionHost } from '../../src/lib/connectionState';
import { myLocks, lockMessage, claimLocks, dropMyLocks } from '../../src/lib/lockHeld';
import { pinAgentLock, locksOf, agentsField, idleAgentLocks, unpinAgentLocks, noteRemoteAgents, resetAgentLocksForTest, isAgentPinned } from '../../src/lib/agentLocks.js';
import { LOCKS_PER_AGENT, LOCK_IDLE_MS } from '../../src/lib/ai/together3.js';
import { lockHolder, lockNoteText, lockSkip } from '../../src/lib/ai/lockNote.js';
import { connectorState } from '../../src/lib/connector/connectorStore.js';
import * as SafeStore from '../../src/lib/safeStorage';
void writableStore;

describe('113-consent row 6: per-agent object locks (update_objects {lock}), Q7', () => {
	/** @type {any[]} */ let sent;
	/** @type {THREE.Mesh[]} */ let objs;
	const T0 = 50_000_000;
	beforeEach(() => {
		showToolResetForTest();
		showToolClockForTest(T0);
		revokeGrant('lock', 'Claude');
		resetAgentLocksForTest();
		myLocks.set(new Map());
		lockedObjects.set([]);
		selectedObjects.set([]);
		const g = new THREE.Group();
		objs = [0, 1, 2].map((i) => {
			const m = new THREE.Mesh();
			m.name = 'Box' + i;
			g.add(m);
			return m;
		});
		objectsGroup.set(/** @type {any} */ (g));
		sent = [];
		peers.set(/** @type {any} */ ({ peer: { id: 'me-peer' }, send: (/** @type {any} */ m) => sent.push(m) }));
		sessionHost.set(/** @type {any} */ ('host-peer'));
	});
	afterEach(() => {
		peers.set(/** @type {any} */ (null));
		SafeStore.removeItem('agentApi');
	});
	// objectActions loads animationPreview lazily at module start: let it finish before the environment goes
	afterAll(async () => void (await import('../../src/lib/animationPreview.js')));
	const tool = async (/** @type {any} */ a, rows = /** @type {any[]} */ ([])) =>
		(await import('../../src/lib/ai/showTool.js')).lockObjectsTool(a, { by: 'Claude', lockSkip }, async (r) => (rows.push(...r), { updated: r.map((x) => ({ uuid: x.uuid })) }));

	it('the pure rules: at most 50 per agent, one agent per object, idle after 10 minutes, the names for the wire', () => {
		for (let i = 0; i < LOCKS_PER_AGENT; i++) expect(pinAgentLock('u' + i, 'Claude', 0)).toBe('');
		expect(pinAgentLock('one-more', 'Claude', 0)).toMatch(/at most 50 locks per agent/);
		expect(pinAgentLock('u0', 'Gemini', 0)).toBe('locked by Claude (agent)');
		expect(pinAgentLock('g', 'Gemini', 5)).toBe('');
		expect(idleAgentLocks(LOCK_IDLE_MS - 1).length).toBe(0);
		expect(idleAgentLocks(LOCK_IDLE_MS).length).toBe(LOCKS_PER_AGENT);
		expect(agentsField(['u1', 'g', 'nobody'])).toEqual({ u1: 'Claude', g: 'Gemini' });
		expect(unpinAgentLocks(null, 'Gemini')).toEqual(['g']);
		expect(locksOf('Claude').length).toBe(LOCKS_PER_AGENT);
	});

	it('flag off: refused, nothing asked, nothing held', async () => {
		setTogether3ForTest(false);
		const r = await tool({ updates: [{ uuid: objs[0].uuid }], lock: true });
		expect(r.error).toMatch(/not available/);
		expect(r.needsConfirm).toBeUndefined();
		expect(isAgentPinned(objs[0].uuid)).toBe(false);
	});

	it("asks the lock kind in Q7's words (the edits apply first, Free); then holds the objects, named as the agent's, for everyone", async () => {
		setTogether3ForTest(true);
		/** @type {any[]} */ const rows = [];
		const r = await tool({ updates: [{ uuid: objs[0].uuid, position: [1, 0, 0] }, { uuid: objs[1].uuid }], lock: true }, rows);
		expect(rows.map((x) => x.uuid)).toEqual([objs[0].uuid]); // a row with only a uuid is no edit
		expect(r.updated.length).toBe(1);
		expect(r.needsConfirm).toBe(true);
		expect(r.summary).toBe(W.lock);
		expect(isAgentPinned(objs[0].uuid)).toBe(false);
		answerNewestAsk('This time');
		const ok = await tool({ lock: true, updates: [], confirmId: r.confirmId }, rows);
		expect(rows.length).toBe(1); // the confirm call does not edit again
		expect(ok.locked).toEqual([objs[0].uuid, objs[1].uuid]);
		expect(ok.locks).toBe(2);
		const msg = sent.filter((m) => m.type === 'lock').at(-1);
		expect(msg.uuids).toEqual([objs[0].uuid, objs[1].uuid]);
		expect(msg.agents).toEqual({ [objs[0].uuid]: 'Claude', [objs[1].uuid]: 'Claude' });
		expect(validateWire(msg)).toBe(true);
	});

	it("the person's own selection and edit windows never drop an agent's lock; Release does", async () => {
		setTogether3ForTest(true);
		setAlways('lock', true, 'Claude');
		expect((await tool({ updates: [{ uuid: objs[0].uuid }], lock: true })).locked).toEqual([objs[0].uuid]);
		const sel = lockMessage([objs[2].uuid], 'me-peer');
		expect(sel.uuids).toEqual([objs[0].uuid, objs[2].uuid]);
		expect(sel.uuid).toBe(objs[2].uuid);
		claimLocks([]);
		dropMyLocks([objs[0].uuid, objs[2].uuid]);
		expect([...get(myLocks).keys()]).toEqual([objs[0].uuid]);
		const { broadcastSelectionRelease } = await import('../../src/lib/objectActions.js');
		sent.length = 0;
		broadcastSelectionRelease([objs[0].uuid]);
		expect(sent.filter((m) => m.type === 'unlock')).toEqual([]);
		const { letGoOf } = await import('../../src/lib/lockControl.js');
		letGoOf([objs[0].uuid]); // the person's right-click Release
		expect(isAgentPinned(objs[0].uuid)).toBe(false);
		expect(sent.filter((m) => m.type === 'unlock').map((m) => m.uuid)).toEqual([objs[0].uuid]);
	});

	it('lock: false is Free and lets go (no rows = all of its locks); the 50 cap and a held object are skipped with why', async () => {
		setTogether3ForTest(true);
		setAlways('lock', true, 'Claude');
		lockedObjects.set([['other-peer', objs[2].uuid, 1]]);
		const r = await tool({ updates: [{ uuid: objs[0].uuid }, { uuid: objs[1].uuid }, { uuid: objs[2].uuid }, { uuid: 'nope' }], lock: true });
		expect(r.locked).toEqual([objs[0].uuid, objs[1].uuid]);
		expect(r.lockSkipped.join('\n')).toMatch(/Box2.*locked by/);
		expect(r.lockSkipped.join('\n')).toMatch(/nope: no object/);
		revokeGrant('lock', 'Claude');
		sent.length = 0;
		const off = await tool({ updates: [], lock: false });
		expect(off.needsConfirm).toBeUndefined();
		expect(off.unlocked).toEqual([objs[0].uuid, objs[1].uuid]);
		expect(off.locks).toBe(0);
		expect(sent.filter((m) => m.type === 'unlock').length).toBe(2);
	});

	it('ends after 10 minutes without an edit (an edit restarts it), and on Revoke', async () => {
		setTogether3ForTest(true);
		setAlways('lock', true, 'Claude');
		await tool({ updates: [{ uuid: objs[0].uuid }, { uuid: objs[1].uuid }], lock: true });
		const { sweepAgentLocks } = await import('../../src/lib/ai/showTool.js');
		const { touchAgentLock } = await import('../../src/lib/agentLocks.js');
		touchAgentLock(objs[1].uuid, T0 + LOCK_IDLE_MS - 1000);
		showToolClockForTest(T0 + LOCK_IDLE_MS);
		await sweepAgentLocks();
		expect(locksOf('Claude')).toEqual([objs[1].uuid]);
		revokeGrant('lock', 'Claude');
		await sweepAgentLocks();
		expect(locksOf('Claude')).toEqual([]);
	});

	it('ends when that agent disconnects (the connector\'s connected apps)', async () => {
		setTogether3ForTest(true);
		setAlways('lock', true, 'Claude');
		connectorState.set(/** @type {any} */ ({ phase: 'open', connections: [{ app: 'Claude' }] }));
		await tool({ updates: [{ uuid: objs[0].uuid }], lock: true });
		await new Promise((r) => setTimeout(r, 0));
		connectorState.set(/** @type {any} */ ({ phase: 'open', connections: [] }));
		await new Promise((r) => setTimeout(r, 0));
		expect(locksOf('Claude')).toEqual([]);
	});

	it('the host can always unlock: their ask is the answer; anyone else gets the usual Approve / Deny', async () => {
		setTogether3ForTest(true);
		setAlways('lock', true, 'Claude');
		await tool({ updates: [{ uuid: objs[0].uuid }, { uuid: objs[1].uuid }], lock: true });
		const { applyLockRequest } = await import('../../src/lib/lockControl.js');
		applyLockRequest({ uuid: objs[0].uuid }, 'guest-peer');
		expect(isAgentPinned(objs[0].uuid)).toBe(true);
		applyLockRequest({ uuid: objs[1].uuid }, 'host-peer');
		expect(isAgentPinned(objs[1].uuid)).toBe(false);
		expect(sent.filter((m) => m.type === 'unlock').map((m) => m.uuid)).toEqual([objs[1].uuid]);
	});

	it("an agent's own page (an invited bridge peer) cannot ask yet: refused", async () => {
		setTogether3ForTest(true);
		SafeStore.setItem('agentApi', '1');
		const r = await tool({ updates: [{ uuid: objs[0].uuid }], lock: true });
		expect(r).toMatchObject({ refused: true });
		expect(isAgentPinned(objs[0].uuid)).toBe(false);
	});

	it('other tabs name the agent (lockNote) and the wire checks the names', () => {
		lockedObjects.set([['alex-peer', objs[0].uuid, 1]]);
		noteRemoteAgents('alex-peer', { [objs[0].uuid]: 'Claude' });
		const h = /** @type {any} */ (lockHolder(objs[0].uuid));
		expect(h.agent).toBe('Claude');
		expect(lockNoteText(objs[0].uuid, 'Box0', { ...h, name: 'Alex' })).toMatch(/locked by Claude \(agent, working for Alex \(peer alex-peer\)\)/);
		const base = { type: 'lock', uuid: objs[0].uuid, uuids: [objs[0].uuid] };
		expect(validateWire({ ...base, agents: { [objs[0].uuid]: 'x'.repeat(65) } })).toBe(false);
		expect(validateWire({ ...base, agents: ['Claude'] })).toBe(false);
		expect(validateWire({ ...base, agents: { [objs[0].uuid]: 'Claude' } })).toBe(true);
	});
});

// ---------------------------------------------------------------- row 7: per-peer undo (the person's own button)
describe('113-consent row 7: History ▸ Undo <agent>\'s steps', () => {
	it('splits the agent\'s steps: undo the clean ones newest first, keep the ones someone changed since', async () => {
		const { peerUndoPlan } = await import('../../src/lib/undoLastCore.js');
		const log = [
			{ id: 'L1', peer: 'ag', at: 100, uuids: ['a'], undoable: true },
			{ id: 'X1', peer: 'other', at: 110, uuids: ['z'], undoable: true },
			{ id: 'L2', peer: 'ag', at: 200, uuids: ['b'], undoable: true },
			{ id: 'L3', peer: 'ag', at: 300, uuids: ['c'], undoable: true, undone: true },
			{ id: 'L4', peer: 'ag', at: 400, uuids: ['d'], undoable: false },
			{ id: 'L5', peer: 'ag', at: 500, uuids: ['e'], undoable: true },
			{ id: 'L6', peer: 'ag', at: 600, uuids: ['f'], undoable: true }
		];
		// the agent's own later edit is no conflict; a third peer's edit before the step is none either
		const edits = { ag: [{ at: 650, uuid: 'b', verb: 'moved' }], p3: [{ at: 50, uuid: 'a', verb: 'moved' }, { at: 550, uuid: 'e', verb: 'recolored' }] };
		// the person at this tab changed `a` after L1 (a step on the local stack)
		const local = [{ kind: 'transform', uuid: 'a', at: 120 }, { kind: 'transform', uuid: 'f', at: 590 }];
		const plan = peerUndoPlan(log, 'ag', edits, local);
		expect(plan.undo.map((l) => l.id)).toEqual(['L6', 'L2']);
		expect(plan.blocked.map((l) => l.id)).toEqual(['L5', 'L1']);
		expect(plan.n).toBe(4);
		expect(plan.k).toBe(2);
		// steps other agents' own lines and the person's older edits never block
		expect(peerUndoPlan(log, 'other', edits, local)).toMatchObject({ n: 1, k: 0 });
		expect(peerUndoPlan([], 'ag', {}, [])).toMatchObject({ n: 0, k: 0, undo: [], blocked: [] });
	});

	it('the confirm says the master\'s Q8 words (k = 0 leaves the second sentence out)', () => {
		expect(W.undoMenu('Claude')).toBe("Undo Claude's steps");
		expect(W.undoConfirm('Claude', 4, 2)).toBe("Undo Claude's last 4 steps? Changes others made stay. 2 steps cannot be undone because someone changed those objects since.");
		expect(W.undoConfirm('Claude', 3, 0)).toBe("Undo Claude's last 3 steps? Changes others made stay.");
		expect([W.undoYes, W.undoNo]).toEqual(['Undo', 'Cancel']);
	});
});

describe('113-consent row 7: the requests', () => {
	it('asks the agent\'s page for each clean step, newest first, and stops when the agent has left', async () => {
		const { peers } = await import('../../src/stores/appStore');
		const { requestAgentUndos } = await import('../../src/lib/agentLog.js');
		const sent = [];
		const conn = { open: true, send: (/** @type {any} */ m) => sent.push(m) };
		peers.set(/** @type {any} */ ({ peer: { id: 'me' }, connections: { ag: conn } }));
		expect(requestAgentUndos([{ id: 'L6', peer: 'ag' }, { id: 'L2', peer: 'ag' }])).toBe(2);
		expect(sent).toEqual([{ type: 'agentundo', id: 'L6' }, { type: 'agentundo', id: 'L2' }]);
		conn.open = false;
		expect(requestAgentUndos([{ id: 'L1', peer: 'ag' }])).toBe(0);
		peers.set(/** @type {any} */ ({}));
	});
});

describe('113-consent: the connector can reach rows 3-4 (show schema)', () => {
	it('show lists action dialog with choice, and state close_tab', async () => {
		const { PERSON_AI_TOOLS } = await import('../../src/lib/ai/personTools.js');
		const show = PERSON_AI_TOOLS.find((t) => t.function?.name === 'show');
		const p = show.function.parameters.properties;
		expect(p.action.enum).toContain('dialog');
		expect(p.code.properties.state.enum).toContain('close_tab');
		expect(p.dialog.properties.choice.enum).toEqual(['save', 'cancel', 'discard']);
	});
});

// ---------------------------------------------------------------- the consent fixture: every new sentence, word for word
describe('113-consent: every new sentence is pinned (tests/unit/fixtures/together3-sentences.json)', () => {
	it('matches the fixture (refresh with UPDATE_TOGETHER3_FIXTURE=1 only after the owner edits the words)', async () => {
		const fs = await import('node:fs');
		const FIX = new URL('./fixtures/together3-sentences.json', import.meta.url);
		setTogether3ForTest(true);
		const ask = (/** @type {string} */ kind, tail = '') => 'Let Claude ' + KIND_WORDS[kind] + '?' + tail;
		const now = {
			'Q2 tour question': W.tourPrompt('Claude'),
			'Q2 tour buttons': [W.tourYes, W.tourNo],
			'Q2 chip (9 min left)': W.tourChip(9) + W.tourStop,
			'Q3 server refusal (59 s)': W.serverCap(59),
			'Q4 dialog question (Always / This time / No)': ask('dialog'),
			'Q4 discard question (asked each time)': W.discardPrompt('Claude', 'Scripts/door.js'),
			'Q4 a private dialog in inspect ui': W.dialogHidden,
			'Q5 code question, widened': ask('code'),
			'Q6 chat question': ask('chat', W.chatTail('Claude')),
			'Q7 lock question': ask('lock', W.lockTail),
			'Q8 button': W.undoMenu('Claude'),
			'Q8 confirm (n 4, k 2)': W.undoConfirm('Claude', 4, 2),
			'Q8 confirm (n 3, k 0)': W.undoConfirm('Claude', 3, 0),
			'Q8 buttons': [W.undoYes, W.undoNo],
			'Settings ▸ Privacy rows (kind words)': { dialog: GRANT_WORDS.dialog, chat: GRANT_WORDS.chat, lock: GRANT_WORDS.lock, code: GRANT_WORDS.code }
		};
		if (process.env.UPDATE_TOGETHER3_FIXTURE) {
			fs.mkdirSync(new URL('./fixtures/', import.meta.url), { recursive: true });
			fs.writeFileSync(FIX, JSON.stringify(now, null, '\t') + '\n');
		}
		expect(JSON.parse(fs.readFileSync(FIX, 'utf8'))).toEqual(JSON.parse(JSON.stringify(now)));
	});
});
