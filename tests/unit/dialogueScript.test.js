// 92-dialogue (GC6): the Dialogue script — what a line, a choice, a section, a set and a jump read as.
import { describe, test, expect } from 'vitest';
import { parseScript, toScript, toLines, lineCount, labelKey, SCRIPT_MAX, parseWhen, whenHolds, whenText } from '../../src/lib/dialogue/script.js';

const SAMPLE = `@portrait Old Man = old-man.png
// the greeting
Old Man: Welcome, traveller!
Old Man: Will you find my cat?
> Yes, I will. [set helping = 1] -> yes
> Not today. -> no
# yes
Old Man: Thank you! It went north.
[set gold += 5]
-> end
# no
The old man sighs.`;

describe('parseScript', () => {
	test('lines, speakers, choices, sections, sets and jumps', () => {
		const s = parseScript(SAMPLE);
		expect(s.errors).toEqual([]);
		expect(s.order).toEqual(['', 'yes', 'no']);
		expect(s.portraits).toEqual({ 'Old Man': 'old-man.png' });
		const top = s.sections[''];
		expect(top[0]).toEqual({ kind: 'line', speaker: 'Old Man', text: 'Welcome, traveller!', choices: [] });
		expect(top[1].kind).toBe('line');
		expect(/** @type {any} */ (top[1]).choices).toEqual([
			{ text: 'Yes, I will.', set: [{ name: 'helping', op: 'set', value: 1 }], goto: 'yes' },
			{ text: 'Not today.', set: [], goto: 'no' }
		]);
		expect(s.sections.yes[1]).toEqual({ kind: 'set', set: [{ name: 'gold', op: 'add', value: 5 }] });
		expect(s.sections.yes[2]).toEqual({ kind: 'goto', to: 'end' });
		expect(s.sections.no[0]).toEqual({ kind: 'line', speaker: '', text: 'The old man sighs.', choices: [] });
		expect(lineCount(s)).toBe(4);
	});

	test('set forms: = number, += / -=, toggle, quoted and bare text', () => {
		const s = parseScript('[set a = 3] [set b += 2] [set c -= 1] [toggle d] [set e = "hi there"] [set f = happy]');
		expect(s.errors).toEqual([]);
		expect(s.sections[''][0]).toEqual({
			kind: 'set',
			set: [
				{ name: 'a', op: 'set', value: 3 },
				{ name: 'b', op: 'add', value: 2 },
				{ name: 'c', op: 'subtract', value: 1 },
				{ name: 'd', op: 'toggle', value: 0 },
				{ name: 'e', op: 'text', value: 'hi there' },
				{ name: 'f', op: 'text', value: 'happy' }
			]
		});
	});

	test('what it cannot read is an error, never a throw', () => {
		const s = parseScript('> orphan choice\nHi -> nowhere\n# end\n[set = 3]\n@portrait broken');
		expect(s.errors.length).toBeGreaterThanOrEqual(4);
		expect(s.errors.join(' ')).toMatch(/no line above/);
		expect(s.errors.join(' ')).toMatch(/no section "# nowhere"/);
		expect(() => parseScript(/** @type {any} */ (null))).not.toThrow();
		expect(/** @type {any} */ (parseScript('x'.repeat(SCRIPT_MAX * 2)).sections[''][0]).text.length).toBeLessThanOrEqual(300);
	});

	test('labels match however they are typed', () => {
		expect(labelKey('  The Cat  Is Found ')).toBe('the-cat-is-found');
		const s = parseScript('Hi\n> go -> Cat Found\n# cat found\nYay');
		expect(s.errors).toEqual([]);
		expect(/** @type {any} */ (s.sections[''][0]).choices[0].goto).toBe('cat-found');
	});
});

describe('toScript / toLines', () => {
	test('structured lines round-trip through the script', () => {
		const lines = [
			{ speaker: 'Old Man', text: 'Welcome, traveller!', portrait: 'old-man.png' },
			{ speaker: 'Old Man', text: 'Will you help?', choices: [{ text: 'Yes', set: { name: 'helping', value: 1 }, goto: 'yes' }, { text: 'No', goto: 'end' }] },
			{ label: 'yes', speaker: 'Old Man', text: 'Thanks!', set: { name: 'gold', op: 'add', value: 5 } }
		];
		const { script, errors } = toScript(lines);
		expect(errors).toEqual([]);
		expect(script).toContain('@portrait Old Man = old-man.png');
		expect(script).toContain('> Yes [set helping = 1] -> yes');
		const back = toLines(parseScript(script));
		expect(back[0]).toEqual({ speaker: 'Old Man', text: 'Welcome, traveller!' });
		expect(back[1].choices).toEqual([{ text: 'Yes', set: [{ name: 'helping', op: 'set', value: 1 }], goto: 'yes' }, { text: 'No', goto: 'end' }]);
		expect(back[2]).toEqual({ label: 'yes', speaker: 'Old Man', text: 'Thanks!' });
	});

	test('a text cannot break the syntax', () => {
		const { script } = toScript([{ speaker: 'A:B', text: '# not a label [set x = 1] -> gone' }]);
		const s = parseScript(script);
		expect(s.order).toEqual(['']);
		expect(s.sections[''].length).toBe(1);
		expect(s.sections[''][0].kind).toBe('line');
	});
});

describe('gaps-logic-nodes: [if] conditions', () => {
	test('parseWhen reads the ops, on / off, numbers and text', () => {
		expect(parseWhen('bread = 1')).toEqual({ name: 'bread', op: 'eq', value: 1 });
		expect(parseWhen('bread == 1')).toEqual({ name: 'bread', op: 'eq', value: 1 });
		expect(parseWhen('gold >= 5')).toEqual({ name: 'gold', op: 'gte', value: 5 });
		expect(parseWhen('gold<5')).toEqual({ name: 'gold', op: 'lt', value: 5 });
		expect(parseWhen('mood != "sad"')).toEqual({ name: 'mood', op: 'neq', value: 'sad' });
		expect(parseWhen('mood = happy')).toEqual({ name: 'mood', op: 'eq', value: 'happy' });
		expect(parseWhen('has key')).toEqual({ name: 'has key', op: 'on', value: 0 });
		expect(parseWhen('not helping')).toEqual({ name: 'helping', op: 'off', value: 0 });
		/** @type {string[]} */
		const errors = [];
		expect(parseWhen('mood > happy', errors)).toBe(null);
		expect(parseWhen('x =', errors)).toBe(null);
		expect(parseWhen('', errors)).toBe(null);
		expect(errors).toHaveLength(3);
	});
	test('whenHolds: a variable never set reads as 0 / off', () => {
		const h = (/** @type {string} */ body, /** @type {any} */ v) => whenHolds(parseWhen(body) ?? undefined, v);
		expect(h('bread = 1', 1)).toBe(true);
		expect(h('bread = 1', '1')).toBe(true);
		expect(h('bread = 1', undefined)).toBe(false);
		expect(h('bread = 0', undefined)).toBe(true);
		expect(h('bread != 1', undefined)).toBe(true);
		expect(h('gold >= 5', 5)).toBe(true);
		expect(h('gold > 5', 5)).toBe(false);
		expect(h('gold <= 5', 6)).toBe(false);
		expect(h('mood = happy', 'happy')).toBe(true);
		expect(h('mood != happy', 'sad')).toBe(true);
		expect(h('mood = happy', undefined)).toBe(false);
		expect(h('key', true)).toBe(true);
		expect(h('key', 0)).toBe(false);
		expect(h('not key', undefined)).toBe(true);
		expect(h('not key', 'yes')).toBe(false);
		expect(whenHolds(undefined, 3)).toBe(true);
	});
	test('a line, a set, a jump and a choice carry their condition; text without [if] is unchanged', () => {
		const p = parseScript(`[if bread = 1] -> thanks
[if gold < 2] Aldric: Short of coin? [set pity = 1] -> end
[if not met] [set met = 1]
Aldric: Bread?
> [if gold >= 2] Buy [set bread = 1] -> thanks
> Leave
# thanks
Aldric: Enjoy!`);
		expect(p.errors).toEqual([]);
		const top = p.sections[''];
		expect(top[0]).toEqual({ kind: 'goto', to: 'thanks', when: { name: 'bread', op: 'eq', value: 1 } });
		const poor = { name: 'gold', op: 'lt', value: 2 };
		expect(top[1]).toEqual({ kind: 'set', set: [{ name: 'pity', op: 'set', value: 1 }], when: poor });
		expect(top[2]).toEqual({ kind: 'line', speaker: 'Aldric', text: 'Short of coin?', choices: [], when: poor });
		expect(top[3]).toEqual({ kind: 'goto', to: 'end', when: poor });
		expect(top[4]).toMatchObject({ kind: 'set', when: { name: 'met', op: 'off' } });
		expect(top[5].when).toBeUndefined();
		const last = /** @type {any} */ (top[5]);
		expect(last.choices[0]).toMatchObject({ text: 'Buy', goto: 'thanks', when: { name: 'gold', op: 'gte', value: 2 } });
		expect(last.choices[1].when).toBeUndefined();
	});
	test('an [if] that cannot be read leaves its line out and says so; a second [if] is reported', () => {
		const p = parseScript('[if mood > happy] A: hidden\nA: shown\n[if a = 1] [if b = 2] A: one');
		expect(p.sections[''].map((/** @type {any} */ s) => s.text)).toEqual(['shown', 'one']);
		expect(p.errors.join(' | ')).toMatch(/compares text with = or != only/);
		expect(p.errors.join(' | ')).toMatch(/one \[if\]/);
	});
	test('structured lines round-trip `if`', () => {
		const { script, errors } = toScript([
			{ speaker: 'Aldric', text: 'Thanks for the bread!', if: 'bread = 1', goto: 'end' },
			{ speaker: 'Aldric', text: 'Bread?', choices: [{ text: 'Buy', if: 'gold >= 2', set: { name: 'bread', op: 'set', value: 1 } }, 'Leave'] }
		]);
		expect(errors).toEqual([]);
		expect(script).toBe('[if bread = 1] Aldric: Thanks for the bread!\n[if bread = 1] -> end\nAldric: Bread?\n> [if gold >= 2] Buy [set bread = 1]\n> Leave');
		const lines = toLines(parseScript(script));
		expect(lines[0]).toMatchObject({ text: 'Thanks for the bread!', if: 'bread = 1', goto: 'end' });
		expect(lines[1].choices[0]).toMatchObject({ text: 'Buy', if: 'gold >= 2' });
		expect(whenText({ name: 'mood', op: 'eq', value: 'happy' })).toBe('[if mood = "happy"]');
		expect(whenText(parseWhen('not met'))).toBe('[if not met]');
	});
});
