// @ts-nocheck — assertions on plain objects
// 37 R15: chat v2's text rules — shortcodes expand on send, @mentions resolve on render.
import { describe, it, expect } from 'vitest';
import { expandShortcodes, shortcodeSuggestions, tokenizeChat, mentionsIn, mentionSuggestions, mergeChat, SHORTCODES } from '../../src/lib/chatTokens.js';

const people = [
	{ id: 'p1', name: 'Ada' },
	{ id: 'p2', name: 'Ada Lovelace' },
	{ id: 'p3' },
	{ id: 'p4', name: 'Bob' }
];

describe('shortcodes', () => {
	it('expands known codes and leaves the rest', () => {
		expect(expandShortcodes('nice :tada: :+1:')).toBe('nice 🎉 👍');
		expect(expandShortcodes('meet at 12:30:45 :nope:')).toBe('meet at 12:30:45 :nope:');
		expect(expandShortcodes(':FIRE:')).toBe('🔥');
	});
	it('suggests by prefix, capped', () => {
		expect(shortcodeSuggestions('thu').map((s) => s.code)).toEqual(['thumbsup', 'thumbsdown']);
		expect(shortcodeSuggestions('')).toEqual([]);
		expect(shortcodeSuggestions('s', 3)).toHaveLength(3);
		expect(Object.values(SHORTCODES).every((e) => typeof e === 'string' && e.length)).toBe(true);
	});
});

describe('mentions', () => {
	it('longest name first, and only at a word end', () => {
		const t = tokenizeChat('hey @Ada Lovelace and @Ada, not @Adam', people);
		expect(t.filter((x) => x.kind === 'mention').map((x) => [x.text, x.id])).toEqual([
			['@Ada Lovelace', 'p2'],
			['@Ada', 'p1']
		]);
		expect(t.map((x) => x.text).join('')).toBe('hey @Ada Lovelace and @Ada, not @Adam');
	});
	it('a peer id works, case-insensitively; an email is not a mention', () => {
		expect(mentionsIn('@P3 look', people)).toEqual(['p3']);
		expect(mentionsIn('mail bob@Bob.com', people)).toEqual([]);
		expect(mentionsIn('@bob @Bob', people)).toEqual(['p4']);
	});
	it('a string can never become markup: tokens are text', () => {
		const t = tokenizeChat('<img src=x onerror=alert(1)> @Bob', people);
		expect(t[0]).toEqual({ kind: 'text', text: '<img src=x onerror=alert(1)> ' });
	});
	it('suggests people (not me) by name or id prefix', () => {
		expect(mentionSuggestions('ad', people, 'p1').map((p) => p.id)).toEqual(['p2']);
		expect(mentionSuggestions('p3', people).map((p) => p.label)).toEqual(['p3']);
	});
});

describe('mergeChat', () => {
	it('adds by id, keeps order by sender time, ignores duplicates and junk', () => {
		const mine = [{ id: 'a', text: 'one', at: 10 }, { id: 'c', text: 'three', at: 30 }];
		const merged = mergeChat(mine, [{ id: 'b', text: 'two', at: 20 }, { id: 'a', text: 'one', at: 10 }, { id: 'x', at: 5 }, null]);
		expect(merged.map((m) => m.id)).toEqual(['a', 'b', 'c']);
		expect(mergeChat(merged, [{ id: 'b', text: 'two', at: 20 }])).toBe(merged);
	});
	it('caps to the newest', () => {
		const many = Array.from({ length: 10 }, (_, i) => ({ id: 'm' + i, text: 't', at: i }));
		expect(mergeChat([], many, 4).map((m) => m.id)).toEqual(['m6', 'm7', 'm8', 'm9']);
	});
});

// 113-consent (fable-read-193): the `agent` mark of a Chat line is free text from the sending peer
import { cleanAgentMark, receivedChatAuthor, chatAuthorName, AGENT_MARK_MAX } from '../../src/lib/chatTokens.js';
import { readFileSync } from 'node:fs';
import { wireSource } from './helpers/wireSource.js';

describe('a Chat line\'s agent mark (fable-read-193)', () => {
	it('is one plain short line: control and direction characters out, empty = no mark', () => {
		expect(cleanAgentMark('  Claude \n')).toBe('Claude');
		expect(cleanAgentMark('Ana‮ (host)⁦​')).toBe('Ana (host)');
		expect(cleanAgentMark('a\nb\tc')).toBe('a b c');
		expect(cleanAgentMark('​‮ ')).toBeUndefined();
		expect(cleanAgentMark('')).toBeUndefined();
		expect(cleanAgentMark({ toString: () => 'x' })).toBeUndefined();
		expect([...String(cleanAgentMark('x'.repeat(500)))].length).toBe(AGENT_MARK_MAX);
	});
	it('a marked line is from the peer whose connection carried it, whatever `sender` says', () => {
		expect(receivedChatAuthor('mallory', { sender: 'ana1', agent: 'Claude' })).toEqual({ sender: 'mallory', agent: 'Claude' });
		expect(receivedChatAuthor('ana1', { sender: 'ana1', agent: ' Claude‮ ' })).toEqual({ sender: 'ana1', agent: 'Claude' });
	});
	it('an unmarked line (or a mark that cleans to nothing) is read as before', () => {
		expect(receivedChatAuthor('p1', { sender: 'p1' })).toEqual({ sender: 'p1' });
		expect(receivedChatAuthor('p1', { sender: 'p1', agent: '​' })).toEqual({ sender: 'p1' });
		expect(receivedChatAuthor('p1', { sender: 'p1', agent: 7 })).toEqual({ sender: 'p1' });
	});
	it('the name over a line says whose AI wrote when it came from another person\'s tab', () => {
		expect(chatAuthorName({ agent: 'Claude', senderName: 'Ana' })).toBe('Claude (agent) · Ana');
		expect(chatAuthorName({ agent: 'Ana', senderName: 'Mallory' })).toBe('Ana (agent) · Mallory');
		// my own connector's line, an agent peer's own line, an agent of the same name: the approved words alone
		expect(chatAuthorName({ agent: 'Claude', mine: true, own: 'Me' })).toBe('Claude (agent)');
		expect(chatAuthorName({ agent: 'Builder', senderName: 'Builder', senderIsAgent: true })).toBe('Builder (agent)');
		expect(chatAuthorName({ agent: 'Claude', senderName: 'claude' })).toBe('Claude (agent)');
		expect(chatAuthorName({ agent: 'Claude', senderName: '' })).toBe('Claude (agent)');
		// a person's line is unchanged
		expect(chatAuthorName({ mine: true, own: 'Me' })).toBe('Me');
		expect(chatAuthorName({ mine: true })).toBe('You');
		expect(chatAuthorName({ senderName: 'Ana' })).toBe('Ana');
	});
	it('the receive path, the store and the Chat tab use them', () => {
		const src = (/** @type {string} */ p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
		expect(wireSource()).toMatch(/const \{ sender, agent \} = receivedChatAuthor\(conn\.peer, data\);/);
		expect(wireSource()).not.toMatch(/type: 'received', sender: data\.sender/);
		expect(src('src/stores/appStore.js').match(/cleanAgentMark\(/g)?.length).toBeGreaterThanOrEqual(3);
		expect(src('src/components/menu/chat/ChatSession.svelte')).toMatch(/chatAuthorName\(\{ agent: m\.agent/);
	});
});
