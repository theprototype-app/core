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

import { missingToolsFor, BEHAVIOURS_LOADING } from '../../src/lib/agent/toolPolicy.js';
import { recipeAnswer, behaviourGapNote } from '../../src/lib/ai/recipes.js';

// (2) "unknown tool create_behaviour" in one run, create_behaviour working in the next on the same profile: the page lists
// the behaviour tools only once code behaviours have loaded, and a client that read the list before that never saw them
describe('(2) create_behaviour while code behaviours load', () => {
	const facts = { meshLocal: true, meshHost: false, hostKnown: false, physics: true, behaviours: false };
	it('status says "loading" while they load, not "not in this build" (the bridge waits on that word)', () => {
		const loading = missingToolsFor({ ...facts, behavioursLoading: true }).filter((m) => m.name.endsWith('_behaviour'));
		expect(loading.map((m) => m.name)).toEqual(['create_behaviour', 'edit_behaviour']);
		expect(loading[0].reason).toBe(BEHAVIOURS_LOADING);
		expect(loading[0].reason).toMatch(/^loading\b/);
		expect(missingToolsFor(facts).find((m) => m.name === 'create_behaviour')?.reason).toMatch(/not available in this build/);
		expect(missingToolsFor({ ...facts, behaviours: true, behavioursLoading: true }).some((m) => m.name === 'create_behaviour')).toBe(false);
	});
	it('a recipe whose steps name create_behaviour says so when the caller lacks it; one without it does not', () => {
		const withTool = recipeAnswer('touch-behaviour');
		expect(withTool.note).toBeUndefined();
		const loading = recipeAnswer('touch-behaviour', BEHAVIOURS_LOADING);
		expect(loading.steps.join(' ')).toMatch(/create_behaviour/);
		expect(loading.note).toMatch(/not in your tools yet .*still loading/);
		expect(recipeAnswer('touch-behaviour', 'code behaviours did not load in this page').note).toMatch(/script node \(create_flow_nodes\)/);
		expect(behaviourGapNote('x')).not.toMatch(/still loading/);
		expect(recipeAnswer('', BEHAVIOURS_LOADING).note).toMatch(/not in your tools yet/); // the list too
	});
	it('the page and describe_node_types are wired to it (red without the wiring)', () => {
		const tp = readFileSync(new URL('../../src/lib/agent/tpAgent.js', import.meta.url), 'utf8');
		expect(tp).toContain('behavioursLoading: !behaviourHost() && behavioursLoading(),');
		const ft = readFileSync(new URL('../../src/lib/ai/flowTools.js', import.meta.url), 'utf8');
		expect(ft).toMatch(/behaviourHost\(\) \? \{\} : \{ behaviourGap: behavioursLoading\(\) \? BEHAVIOURS_LOADING/);
		const nt = readFileSync(new URL('../../src/lib/ai/nodeTypesCore.js', import.meta.url), 'utf8');
		expect(nt).toContain('recipeAnswer(args.recipe === true ? \'\' : args.recipe, src?.behaviourGap)');
	});
});
