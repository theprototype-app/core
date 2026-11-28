// @ts-nocheck — fixtures and mocks
// A chat line from a peer is text of at most CHAT_TEXT_MAX characters, spoken by its own sender.
import { describe, it, expect } from 'vitest';
import { get } from 'svelte/store';
import { validateWireMessage, CHAT_TEXT_MAX } from '../../src/lib/wireValidate.js';
import { asSendersOwn } from '../../src/lib/rosterTrust.js';
import { addMessage, messages } from '../../src/stores/appStore.js';

const line = (message, extra = {}) => ({ type: 'sent', message, sender: 'p1', id: 'p1-a-b', at: 1, ...extra });

describe('chat line on the wire', () => {
	it('takes text up to the cap', () => {
		expect(CHAT_TEXT_MAX).toBe(4000);
		expect(validateWireMessage(line('hello'))).toBe(true);
		expect(validateWireMessage(line('x'.repeat(CHAT_TEXT_MAX)))).toBe(true);
		expect(validateWireMessage({ type: 'sent', message: 'from an older peer' })).toBe(true);
	});
	it('drops a longer line and anything that is not text', () => {
		expect(validateWireMessage(line('x'.repeat(CHAT_TEXT_MAX + 1)))).toBe(false);
		expect(validateWireMessage(line('B'.repeat(1_000_000)))).toBe(false);
		for (const m of [{ x: 1 }, 5, ['a'], null, undefined, true]) expect(validateWireMessage(line(m))).toBe(false);
		expect(validateWireMessage(line('ok', { id: 7 }))).toBe(false);
		expect(validateWireMessage(line('ok', { id: 'i'.repeat(129) }))).toBe(false);
		expect(validateWireMessage(line('ok', { at: 'soon' }))).toBe(false);
	});
	it('names its real sender whatever the line claims', () => {
		expect(asSendersOwn(line('hi', { sender: 'someone-else' }), 'p1').sender).toBe('p1');
		expect(asSendersOwn(line('hi'), 'p1').sender).toBe('p1');
	});
});

describe('chat view cap', () => {
	it('stores at most the cap, as text', () => {
		addMessage({ message: 'y'.repeat(9000), type: 'received', sender: 'p2', id: 'cap-1', at: 2 });
		addMessage({ message: /** @type {any} */ ({ x: 1 }), type: 'received', sender: 'p2', id: 'cap-2', at: 3 });
		const got = get(messages).filter((m) => m.id.startsWith('cap-'));
		expect(got[0].text.length).toBe(4000);
		expect(typeof got[1].text).toBe('string');
	});
});
