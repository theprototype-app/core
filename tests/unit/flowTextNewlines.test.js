// flow-text-newlines (toolmap-recheck, 7 Dec): small models send create_flow_nodes' graph text as ONE line with the
// two characters \n where the line breaks belong, and got "could not read the graph text: line 1:28 unexpected".
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseGraphText, unescapeLineBreaks } from '../../src/lib/graphText.js';

const LINES = ['t = onenter "Touch" {}', 'c = counter "Hits" {}', 't -> c.trigger'];
const BS_N = '\\n'; // the two characters backslash, n

describe('unescapeLineBreaks', () => {
	it('a one-line text with literal \\n parses as the same graph as the real lines (red before: line 1 unexpected)', () => {
		const one = LINES.join(BS_N);
		expect(parseGraphText(one).errors.length).toBeGreaterThan(0); // the failure the models hit
		const fixed = unescapeLineBreaks(one);
		expect(fixed.unescaped).toBe(2);
		expect(fixed.text).toBe(LINES.join('\n'));
		const a = parseGraphText(fixed.text);
		expect(a.errors).toEqual([]);
		expect(JSON.stringify(a.graphs)).toBe(JSON.stringify(parseGraphText(LINES.join('\n')).graphs));
	});
	it('a literal \\r\\n and a trailing \\n are line breaks too', () => {
		expect(unescapeLineBreaks(LINES.join('\\r\\n')).text).toBe(LINES.join('\n'));
		expect(parseGraphText(unescapeLineBreaks(LINES.join(BS_N) + BS_N).text).errors).toEqual([]);
	});
	it('\\n inside a "string" is a JSON escape and is kept', () => {
		const one = 's = script "A\\nB" {code: "x = 1;\\ny = 2;", q: "say \\"hi\\"\\n"}' + BS_N + 's -> c.trigger';
		const fixed = unescapeLineBreaks(one);
		expect(fixed.unescaped).toBe(1);
		const { graphs, errors } = parseGraphText(fixed.text);
		expect(errors).toEqual([]);
		const n = graphs[''].nodes[0];
		expect(n.data.label).toBe('A\nB');
		expect(n.data.code).toBe('x = 1;\ny = 2;');
		expect(n.data.q).toBe('say "hi"\n');
	});
	it('a text with a real line break is never rewritten (also when it holds a literal \\n)', () => {
		const mixed = LINES[0] + '\n' + LINES[1] + BS_N + LINES[2];
		expect(unescapeLineBreaks(mixed)).toEqual({ text: mixed, unescaped: 0 });
		const ok = 's = script "x" {code: "a\\nb"}';
		expect(unescapeLineBreaks(ok)).toEqual({ text: ok, unescaped: 0 }); // one valid line, \n only in a string
	});
	it('a // comment with a lone quote does not swallow the breaks after it', () => {
		const one = '// it\'s the "touch' + BS_N + LINES.join(BS_N);
		const { graphs, errors } = parseGraphText(unescapeLineBreaks(one).text);
		expect(errors).toEqual([]);
		expect(graphs[''].nodes.length).toBe(2);
		expect(graphs[''].edges.length).toBe(1);
	});
	it('every text that parsed before is unchanged (the rewrite only reaches unparseable text)', () => {
		for (const t of [LINES.join('\n'), 'a = counter "n\\\\nope" {}', '~ {"id":"e1","source":"a","target":"b"}', ''])
			expect(unescapeLineBreaks(t).text).toBe(t);
	});
});

describe('create_flow_nodes uses it', () => {
	it('textToSpecs parses the unescaped text and the answer says so (red without the wiring)', () => {
		const src = readFileSync(new URL('../../src/lib/ai/flowTools.js', import.meta.url), 'utf8');
		const body = src.slice(src.indexOf('function textToSpecs(text)'));
		expect(body).toMatch(/const fixed = unescapeLineBreaks\(text\);/);
		expect(body).toMatch(/parseGraphText\(fixed\.text\)/);
		expect(src).toMatch(/if \('note' in fromText && fromText\.note\) scriptNotes\.unshift\(fromText\.note\);/);
	});
});
