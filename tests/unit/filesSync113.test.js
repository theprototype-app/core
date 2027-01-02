import { describe, it, expect } from 'vitest';
import { appendLines, textVersion, versionConflict, spliceLines, VERSION_CHARS, WRITE_ACTIONS } from '../../src/lib/ai/filesCore.js';
import { PERSON_AI_TOOLS, personToolReads } from '../../src/lib/ai/personTools.js';

// 113 rows 2 + 3 (owner, 4 Dec): two agents shared Notes/agent-chat.md; one wrote lines [11, 11] from its read while the
// other added a reply, and a message body vanished. append adds at the end (never by line numbers from a read); every
// read / write / append answers a version, and write {ifVersion} is refused, with the text as it is now, once it changed.

const chat = Array.from({ length: 11 }, (_, i) => (i < 10 ? 'line ' + (i + 1) : '')).join('\n'); // 11 lines, the last empty

describe('113 append', () => {
	it('adds at the end on a line of its own, and says which lines it added', () => {
		expect(appendLines('a\nb', 'c')).toEqual({ text: 'a\nb\nc', from: 3, to: 3 });
		expect(appendLines('a\nb\n', 'c\nd')).toEqual({ text: 'a\nb\nc\nd', from: 3, to: 4 });
		expect(appendLines('', 'first')).toEqual({ text: 'first', from: 1, to: 1 });
	});
	it('two appends one after the other keep both, in order', () => {
		const one = appendLines(chat, '[2] Voice: hello');
		const two = appendLines(one.text, '[3] Code: hi');
		expect(two.text.endsWith('[2] Voice: hello\n[3] Code: hi')).toBe(true);
	});
	it('is a write action (gated, counted) and not a read', () => {
		expect(WRITE_ACTIONS).toContain('append');
		expect(personToolReads('files', { action: 'append' })).toBe(false);
	});
});

describe('113 version / ifVersion', () => {
	it('a version is the same for the same text and changes with any change', async () => {
		const v = await textVersion(chat);
		expect(v).toMatch(new RegExp('^[0-9a-f]{' + VERSION_CHARS + '}$'));
		expect(await textVersion(chat)).toBe(v);
		expect(await textVersion(chat + ' ')).not.toBe(v);
	});
	it('ifVersion matching = no conflict; a stale one = refused with the text now (numbered) and its version', async () => {
		const v1 = await textVersion(chat);
		expect(versionConflict(chat, v1, v1)).toBeNull();
		expect(versionConflict(chat, v1, undefined)).toBeNull();
		const after = /** @type {{text: string}} */ (spliceLines(chat, '[2] Voice: header\nthe body of message two', [11, 11])).text;
		const v2 = await textVersion(after);
		const c = versionConflict(after, v2, v1);
		expect(c).toMatchObject({ conflict: true, version: v2, yours: v1, lines: { from: 1, to: 12, total: 12 } });
		expect(c?.note).toMatch(/changed since your read.*nothing was written/);
		expect(c && 'error' in c).toBe(false); // an answer: the connector would cut an error to one scrubbed line
		expect(c?.text).toContain('12| the body of message two');
	});
	it('the files schema lists append and ifVersion', () => {
		const p = PERSON_AI_TOOLS.find((t) => t.function.name === 'files').function.parameters;
		expect(p.properties.action.enum).toContain('append');
		expect(p.properties.ifVersion.type).toBe('string');
	});
});
