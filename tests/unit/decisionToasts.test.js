// decision-toasts-sweep: A DECISION SOMEBODY ELSE WAITS ON NEVER RIDES A PLAIN TIMED TOAST.
// A plain action toast closes itself after 15 s (Toasts.svelte autoDismiss). #768-3 found the session proposal's
// Accept / Decline leaving from under the person's finger while the proposer waited; the sweep found the same under the
// connector's askPerson questions, the take-control ask and the photo hand-off's Stop. Each is now one sticky card per
// ask id (appStore.showAskToast), replaced only by the answer or its withdrawal (withdrawAskToast).
//
// Part 1 is the GUARD: it reads every timed toast call in src (showToast / showLastingToast / showToastById with
// buttons) and fails when one of them is an ask with a waiting side: answer buttons (Accept / Decline / Approve / Deny /
// Allow), "asks to" / "wants to" words, or a known waiting site. The only exceptions are the consent / permission
// prompts claude:9 reads (CONSENT_LEFT), each named with its reason; a stale exception fails too.
// Part 2 drives the helper and the swept sites: sticky past 15 s, one card per id, gone on the answer or withdrawal.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { get } from 'svelte/store';

const ROOT = path.resolve(import.meta.dirname, '../..');

// ---------------------------------------------------------------------------------------------- the static scan

/** @typedef {{file: string, line: number, fn: string, text: string, actions: string}} Call */

/** every timed toast call with buttons in `src` (a balanced-paren read of the call's top-level arguments)
 * @param {string} file @param {string} s @returns {Call[]} */
export function timedActionCalls(file, s) {
	/** @type {Call[]} */
	const out = [];
	const re = /\b(showToast|showToastById|showLastingToast)\s*\(/g;
	let m;
	while ((m = re.exec(s))) {
		if (/function\s+$/.test(s.slice(Math.max(0, m.index - 20), m.index))) continue; // the definition itself
		let i = m.index + m[0].length;
		let depth = 1;
		/** @type {string | null} */
		let q = null;
		const args = [''];
		for (; i < s.length && depth > 0; i++) {
			const c = s[i];
			if (q) {
				if (c === '\\') {
					args[args.length - 1] += c + s[++i];
					continue;
				}
				if (c === q) q = null;
				args[args.length - 1] += c;
				continue;
			}
			if (c === '"' || c === "'" || c === '`') q = c;
			else if ('([{'.includes(c)) depth++;
			else if (')]}'.includes(c)) depth--;
			if (depth === 0) break;
			if (c === ',' && depth === 1) {
				args.push('');
				continue;
			}
			args[args.length - 1] += c;
		}
		const at = m[1] === 'showToastById' ? 2 : 1;
		const actions = (args[at] ?? '').trim();
		if (!actions || actions === '[]' || actions === 'undefined') continue;
		out.push({ file, line: s.slice(0, m.index).split('\n').length, fn: m[1], text: (args[at - 1] ?? '').trim(), actions });
	}
	return out;
}

const ANSWER_LABEL = /label:\s*(['"`])(Accept|Decline|Approve|Deny|Allow)\b/;
const ASK_WORDS = /\b(asks|wants) to\b/;
/** sites whose waiting side the words above cannot see (file + a fragment of the toast's text) */
const WAITING_SITES = [
	{ file: 'src/lib/photo/photoMode.js', text: 'Rendering a photo for', waits: 'the asking device, for its photo' },
	{ file: 'src/lib/ai/personAsk.js', text: 'q.prompt', waits: 'the connector / assistant call, up to 2 min' },
	{ file: 'src/lib/proposalAccept.js', text: 'text', waits: 'the proposer (#768-3)' }
];
/** consent / permission prompts LEFT AS THEY ARE by claude:9's ruling (theirs to read); file + text fragment */
const CONSENT_LEFT = [
	{ file: 'src/lib/agent/confirmGate.js', text: 'text', why: 'promptHere: Allow / Deny of an agent change (scene-wide, device settings)' }
];

/** @param {Call} c */
const isAsk = (c) =>
	ANSWER_LABEL.test(c.actions) || ASK_WORDS.test(c.text) || WAITING_SITES.some((w) => w.file === c.file && c.text.includes(w.text));
/** @param {Call} c */
const leftForConsent = (c) => CONSENT_LEFT.some((e) => e.file === c.file && c.text === e.text);

/** @param {string} [only] a single file to scan (the fail proof) */
function scan(only) {
	const files = only
		? [only]
		: execSync("git ls-files src | grep -E '\\.(js|ts|svelte)$'", { cwd: ROOT }).toString().trim().split('\n');
	return files.filter((f) => f !== 'src/stores/appStore.js').flatMap((f) => timedActionCalls(f, fs.readFileSync(path.join(ROOT, f), 'utf8')));
}

describe('guard: an ask with a waiting side cannot use a plain timed toast', () => {
	const calls = scan();

	it('reads the timed action toasts in src (the scan is alive)', () => {
		expect(calls.length).toBeGreaterThan(40);
		// positive control: a known timed action toast with no waiting side is found and is not an ask
		const undo = calls.find((c) => c.file === 'src/lib/meshSimplifyAction.js');
		expect(undo).toBeTruthy();
		expect(isAsk(/** @type {Call} */ (undo))).toBe(false);
	});

	it('no timed toast is an ask, except the consent prompts left by ruling', () => {
		const bad = calls.filter((c) => isAsk(c) && !leftForConsent(c)).map((c) => `${c.file}:${c.line} ${c.fn}(${c.text.slice(0, 60)})`);
		expect(bad).toEqual([]);
	});

	it('every consent exception still exists (a stale one fails)', () => {
		for (const e of CONSENT_LEFT) expect(calls.some((c) => c.file === e.file && c.text === e.text), e.file).toBe(true);
	});

	it('the swept sites ask through showAskToast', () => {
		for (const f of ['src/lib/ai/personAsk.js', 'src/lib/lockControl.js', 'src/lib/photo/photoMode.js'])
			expect(fs.readFileSync(path.join(ROOT, f), 'utf8'), f).toMatch(/showAskToast\(/);
	});

	it('fail proof: the old take-control and askPerson calls are caught', () => {
		const old = [
			"showToast(nameOf(from) + ' asks to control \"' + objectName + '\"', [ { label: 'Approve', action: () => x() }, { label: 'Deny', action: () => y() } ]);",
			"showToast(q.prompt, q.choices.map((c) => ({ label: c.label, action: () => answer(ask, c.value) })), { keep: true });",
			"showToast('Rendering a photo for ' + who + '…', [{ label: 'Stop', action: () => stop() }]);"
		];
		const files = ['src/lib/lockControl.js', 'src/lib/ai/personAsk.js', 'src/lib/photo/photoMode.js'];
		old.forEach((src, i) => {
			const found = timedActionCalls(files[i], src);
			expect(found.length).toBe(1);
			expect(isAsk(found[0])).toBe(true);
			expect(leftForConsent(found[0])).toBe(false);
		});
	});
});

// ---------------------------------------------------------------------------------------------- the behaviour

const app = await import('../../src/stores/appStore.js');
const card = (/** @type {string} */ id) => get(app.toastStore).find((t) => t && typeof t === 'object' && t.id === id);

describe('showAskToast: one sticky card per ask id', () => {
	beforeEach(() => {
		app.toastStore.set([]);
		app.notificationActions.set({});
	});

	it('is sticky (autoDismiss skips it) and keeps its buttons on the history entry', () => {
		const pressed = vi.fn();
		app.showAskToast('ask:1', 'Q?', [{ label: 'Yes', action: pressed }]);
		const row = card('ask:1');
		expect(row?.sticky).toBe(true);
		expect(row?.actions.map((/** @type {any} */ a) => a.label)).toEqual(['Yes']);
		const bell = Object.values(get(app.notificationActions));
		expect(bell.length).toBe(1);
		// the answer from the bell closes the card too, once
		bell[0][0].action();
		expect(pressed).toHaveBeenCalledTimes(1);
		expect(card('ask:1')).toBeUndefined();
		expect(Object.keys(get(app.notificationActions))).toEqual([]);
	});

	it('a second ask under the same id replaces the card in place (one card, one set of bell buttons)', () => {
		app.showAskToast('ask:2', 'first', [{ label: 'Yes', action: () => {} }]);
		app.showAskToast('ask:2', 'second', [{ label: 'Yes', action: () => {} }]);
		expect(get(app.toastStore).filter((t) => t?.id === 'ask:2').map((t) => t.text)).toEqual(['second']);
		expect(Object.keys(get(app.notificationActions)).length).toBe(1);
	});

	it('an ask is never an agent offer (claude:9): agents do not answer it; a plain action toast still is one', () => {
		app.showAskToast('ask:4', 'Q?', [{ label: 'Yes', action: () => {} }]);
		// the FIRST write the agent page's subscriber sees already carries the mark (one store write, no unmarked frame)
		/** @type {any[][]} */
		const seen = [];
		const off = app.toastStore.subscribe((l) => seen.push(l));
		app.showAskToast('ask:5', 'Q2?', [{ label: 'Yes', action: () => {} }]);
		off();
		expect(seen.length).toBe(2); // the current value, then exactly one write
		expect(seen[1].find((t) => t?.id === 'ask:5')?.ask).toBe(true);
		expect(app.agentMayAnswer(card('ask:4'))).toBe(false);
		expect(app.agentMayAnswer(card('ask:5'))).toBe(false);
		app.showToast('Plain?', [{ label: 'Open', action: () => {} }]);
		const plain = get(app.toastStore).find((t) => t && typeof t === 'object' && t.text === 'Plain?');
		expect(app.agentMayAnswer(plain)).toBe(true);
		// the agent page's offer loop goes through this predicate (tpAgent cannot load under vitest: svelte runes)
		const tp = fs.readFileSync(path.join(ROOT, 'src/lib/agent/tpAgent.js'), 'utf8');
		expect(tp).toMatch(/if \(!actions\.length \|\| onlyOpensModules \|\| !agentMayAnswer\(entry\)\) \{/);
	});

	it('withdrawal takes the card and the bell buttons away, and can say why', () => {
		app.showAskToast('ask:3', 'Q?', [{ label: 'Yes', action: () => {} }]);
		app.withdrawAskToast('ask:3', 'They stopped asking.');
		expect(card('ask:3')).toBeUndefined();
		expect(Object.keys(get(app.notificationActions))).toEqual([]);
		expect(get(app.toastStore)).toContain('They stopped asking.');
	});
});

describe('askPerson: the connector question waits for the person', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		app.toastStore.set([]);
		app.notificationActions.set({});
	});
	afterEach(() => vi.useRealTimers());

	it('stays past 15 s, answers once, and is withdrawn at the end of its life', async () => {
		const { askPerson, ASK_TTL_MS } = await import('../../src/lib/ai/personAsk.js');
		const apply = vi.fn(() => ({ done: true }));
		const q = { summary: 'delete x', prompt: 'Claude wants to delete x.', choices: [{ label: 'Delete', value: 'yes' }, { label: 'Keep', value: 'no', cancel: true }], apply };
		const first = await askPerson('files', { a: 1 }, q);
		const id = 'person-ask-' + first.confirmId;
		vi.advanceTimersByTime(16_000);
		expect(card(id)?.sticky).toBe(true);
		// a second ask, unanswered, ends with its life
		const second = await askPerson('files', { a: 2 }, q);
		const id2 = 'person-ask-' + second.confirmId;
		card(id)?.actions.find((/** @type {any} */ a) => a.label === 'Delete').action();
		expect(card(id)).toBeUndefined();
		const r = await askPerson('files', { a: 1, confirmId: first.confirmId }, q);
		expect(r).toEqual({ done: true, answer: 'Delete' });
		expect(card(id2)).toBeTruthy();
		vi.advanceTimersByTime(ASK_TTL_MS + 100);
		expect(card(id2)).toBeUndefined();
		expect(Object.keys(get(app.notificationActions))).toEqual([]);
	});
});
