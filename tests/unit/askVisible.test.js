// ask-visible: an open AI question is noticeable (sound, Chat line, spoken in hands-free) and a spoken yes / no
// presses the same button a tap would. Nothing about what is asked changes.
import { describe, it, expect, beforeEach, vi } from 'vitest';

const { lines, pings, cards } = vi.hoisted(() => ({ lines: /** @type {any[]} */ ([]), pings: /** @type {string[]} */ ([]), cards: /** @type {any[]} */ ([]) }));
vi.mock('../../src/stores/appStore.js', () => ({
	addMessage: (/** @type {any} */ m) => lines.push(m),
	showAskToast: (/** @type {string} */ id, /** @type {string} */ text, /** @type {any[]} */ actions) => cards.push({ id, text, actions }),
	withdrawAskToast: () => {}
}));
vi.mock('../../src/lib/pingAudio.js', () => ({ playPing: (/** @type {string} */ s) => pings.push(s) }));
vi.mock('../../src/lib/debugHookRegistry.js', () => ({ registerDebugHook: () => {} }));

import { askPerson, personAskDebug, withdrawPersonQuestion } from '../../src/lib/ai/personAsk.js';
import { parseYesNo, voiceChoice, setSpokenAskHost, answerBySpeech } from '../../src/lib/ai/askVisible.js';

const CH = [{ label: 'Always', value: 'always' }, { label: 'This time', value: 'once' }, { label: 'No', value: 'no', cancel: true }];
/** @param {any} args @param {{apply?: any, choices?: any[]}} [o] */
const ask = (args, o = {}) => askPerson('play', args, { summary: 'start Play', prompt: 'Claude wants to start Play. Allow it?', choices: o.choices ?? CH, apply: o.apply ?? (() => ({ ok: true })) });

beforeEach(() => {
	for (const o of personAskDebug().open) withdrawPersonQuestion(o.id);
	lines.length = 0;
	pings.length = 0;
	cards.length = 0;
	setSpokenAskHost(null);
});

describe('parseYesNo', () => {
	it('takes only a whole-utterance yes or no', () => {
		expect(parseYesNo('Yes.')).toBe('yes');
		expect(parseYesNo('go ahead')).toBe('yes');
		expect(parseYesNo("Don't")).toBe('no');
		expect(parseYesNo('No!')).toBe('no');
		expect(parseYesNo('yes and also delete everything')).toBe('');
		expect(parseYesNo('make a red box')).toBe('');
	});
});

describe('voiceChoice', () => {
	it('never picks Always, and refuses two ways to say yes', () => {
		expect(voiceChoice(CH, 'yes')?.value).toBe('once');
		expect(voiceChoice(CH, 'no')?.value).toBe('no');
		expect(voiceChoice([{ label: 'Allow everything', value: 'all' }, { label: 'Always for this action', value: 'x' }, { label: 'Allow once', value: 'once' }, { label: 'No', value: 'no', cancel: true }], 'yes')?.value).toBe('once');
		expect(voiceChoice([{ label: 'Always', value: 'always' }, { label: 'No', value: 'no', cancel: true }], 'yes')).toBeNull();
		expect(voiceChoice([{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }, { label: 'No', value: 'no', cancel: true }], 'yes')).toBeNull();
		// standing grants under plain words stay tap only: This time = this page, This session, Only this kind, timed
		for (const v of ['session', 'one', 'tour', 'all'])
			expect(voiceChoice([{ label: 'This session', value: v }, { label: 'No', value: 'no', cancel: true }], 'yes')).toBeNull();
		expect(voiceChoice([{ label: 'This session', value: 'session' }, { label: 'No', value: 'no', cancel: true }], 'no')).toBeNull();
		expect(voiceChoice([{ label: 'Apply', value: 'apply' }, { label: 'Cancel', value: 'cancel', cancel: true }], 'yes')?.value).toBe('apply');
	});
});

describe('an open ask', () => {
	it('answers at once as pending + asked, plays a sound, and adds a Chat line with the same question', async () => {
		const r = await ask({ do: 'start' });
		expect(r.pending).toBe(true);
		expect(r.asked).toBe(true);
		expect(r.needsConfirm).toBe(true);
		expect(r.note).toMatch(/^Waiting for the person on screen/);
		expect(pings).toEqual(['pluck']);
		expect(lines).toHaveLength(1);
		expect(lines[0]).toMatchObject({ message: 'Claude asks: Claude wants to start Play. Allow it?', sender: 'SYSTEM' });
		expect(cards[0].text).toBe('Claude wants to start Play. Allow it?');
	});

	it('is not spoken or voice-answerable without hands-free, but a tap still grants once', async () => {
		const apply = vi.fn(() => ({ ok: true }));
		const r = await ask({ do: 'a' }, { apply });
		expect(answerBySpeech('yes')).toBe(false);
		cards[0].actions.find((/** @type {any} */ a) => a.label === 'This time').action();
		const done = await ask({ do: 'a', confirmId: r.confirmId });
		expect(apply).toHaveBeenCalledTimes(1);
		expect(done.ok).toBe(true);
	});

	it('hands-free: the question is spoken, a spoken yes grants once, Always is never spoken', async () => {
		const said = /** @type {string[]} */ ([]);
		setSpokenAskHost({ speak: (t) => said.push(t) });
		const apply = vi.fn(() => ({ ok: true }));
		const r = await ask({ do: 'b' }, { apply });
		expect(said).toEqual(['Claude wants to start Play. Allow it? Say yes or no.']);
		expect(answerBySpeech('make it red')).toBe(false);
		expect(answerBySpeech('yes')).toBe(true);
		expect(answerBySpeech('yes')).toBe(false); // nothing open any more
		const done = await ask({ do: 'b', confirmId: r.confirmId });
		expect(apply).toHaveBeenCalledTimes(1);
		expect(done.answer).toBe('This time');
	});

	it('a spoken no cancels without running the change', async () => {
		setSpokenAskHost({ speak: () => {} });
		const apply = vi.fn();
		const r = await ask({ do: 'c' }, { apply });
		expect(answerBySpeech('no')).toBe(true);
		const done = await ask({ do: 'c', confirmId: r.confirmId });
		expect(done.cancelled).toBe(true);
		expect(apply).not.toHaveBeenCalled();
	});

	it('voice stays out when yes is ambiguous (only Always) and when two questions are open', async () => {
		const said = /** @type {string[]} */ ([]);
		setSpokenAskHost({ speak: (t) => said.push(t) });
		await ask({ do: 'd' }, { choices: [{ label: 'Always', value: 'always' }, { label: 'No', value: 'no', cancel: true }] });
		expect(said).toEqual([]);
		expect(answerBySpeech('yes')).toBe(false);
	});

	it('a session-long grant is never voice-answerable, and a yes begun before the question went up does not answer it', async () => {
		const said = /** @type {string[]} */ ([]);
		setSpokenAskHost({ speak: (t) => said.push(t) });
		await ask({ do: 'e' }, { choices: [{ label: 'This session', value: 'session' }, { label: 'Always', value: 'always' }, { label: 'No', value: 'no', cancel: true }] });
		expect(said).toEqual([]);
		expect(answerBySpeech('yes')).toBe(false);
	});

	it('a yes whose speech began before the ask appeared is not the answer', async () => {
		setSpokenAskHost({ speak: () => {} });
		const apply = vi.fn();
		const before = Date.now() - 5000;
		await ask({ do: 'f' }, { apply });
		expect(answerBySpeech('yes', before)).toBe(false);
		expect(answerBySpeech('yes', Date.now() + 1)).toBe(true);
	});
});
