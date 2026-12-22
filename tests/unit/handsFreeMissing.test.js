import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import {
	handsFreeMissing,
	startHandsFree,
	handsFree,
	HANDS_FREE_TEXT
} from '../../src/lib/ai/handsFree.js';
import { sttConfig } from '../../src/lib/ai/stt.js';
import { ttsConfig } from '../../src/lib/ai/tts.js';
import { ttsPresetFor } from '../../src/lib/ai/tts.js';

// 197-handsfree-sw: hands-free does not start without someone to talk to. Before, it started with voice typing and
// a speech server alone; every turn was then heard, transcribed, not sent, and after five of them the mode ended
// with "too much background noise".

const ownAi = (/** @type {boolean} */ ready) => ({
	target: () => ({ agent: null, aiReady: ready })
});
const agent = (/** @type {object} */ a) => ({
	target: () => ({ agent: { name: 'Robo', present: true, ...a }, aiReady: false })
});

describe('197: handsFreeMissing requires a chat target', () => {
	beforeEach(() => {
		// voice typing and a speech server of the person's own: both ready
		sttConfig.update((c) => ({
			...c,
			enabled: true,
			preset: 'custom',
			baseUrl: 'http://192.168.1.20:8000/v1', // leakcheck: allow (test vector)
			model: 'whisper-1'
		}));
		ttsConfig.update((c) => ({ ...c, preset: 'custom', baseUrl: 'http://192.168.1.20:8000/v1' })); // leakcheck: allow (test vector)
		handsFree.update((s) => ({ ...s, notice: '', ask: false }));
	});
	it('premise: the voice side is ready (a custom server needs no key)', () => {
		expect(ttsPresetFor(get(ttsConfig).preset).server).toBe(true);
		expect(handsFreeMissing(ownAi(true))).toBe('');
	});
	it('no provider and no session agent: it says what is missing', () => {
		expect(handsFreeMissing(ownAi(false))).toBe(HANDS_FREE_TEXT.needsChat);
		expect(HANDS_FREE_TEXT.needsChat).toMatch(/assistant to talk to/);
	});
	it("no host at all falls back to the app's own assistant (none set up in a fresh profile)", () => {
		expect(handsFreeMissing()).toBe(HANDS_FREE_TEXT.needsChat);
	});
	it('a session agent is enough without a provider; one that left or is muted is not', () => {
		expect(handsFreeMissing(agent({}))).toBe('');
		expect(handsFreeMissing(agent({ present: false }))).toMatch(/Robo has left this session/);
		expect(handsFreeMissing(agent({ muted: true }))).toMatch(/Robo is muted by the host/);
	});
	it('voice typing and the speech server are still asked for first', () => {
		sttConfig.update((c) => ({ ...c, baseUrl: '' }));
		expect(handsFreeMissing(ownAi(false))).toBe(HANDS_FREE_TEXT.needsStt);
		expect(handsFreeMissing(ownAi(true))).toBe(HANDS_FREE_TEXT.needsStt);
	});
	it('startHandsFree: no target = it does not start, opens no microphone, and the notice says why', async () => {
		let sends = 0;
		const ok = await startHandsFree({ send: () => (sends++, true), ...ownAi(false), agreed: true });
		expect(ok).toBe(false);
		expect(get(handsFree)).toMatchObject({
			state: 'off',
			ask: false,
			notice: HANDS_FREE_TEXT.needsChat
		});
		expect(sends).toBe(0);
	});
	it('the not-sent and ended texts exist and are not the noise text', () => {
		expect(HANDS_FREE_TEXT.notSent).toBe('Not sent. ');
		expect(HANDS_FREE_TEXT.ended.unsent).toMatch(/could not be sent/);
		expect(HANDS_FREE_TEXT.ended.unsent).not.toBe(HANDS_FREE_TEXT.ended.noise);
	});
});
