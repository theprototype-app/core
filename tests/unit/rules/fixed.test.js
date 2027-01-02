// @ts-nocheck: test fixtures read as plain data
// The small fixed run: the same random scenes and steps each time, so a red here is a change in the app. The seed and the
// fewest steps that break the rule are in the message. The long search is search.test.js; what is open is known.test.js.
import { test, expect, beforeAll } from 'vitest';
import { openWorld } from './world.js';
import { search } from './check.js';
import { DONE, OPS } from './ops.js';
import { mix, PAIRS } from './mix.js';

let W, B;
beforeAll(async () => {
	W = await openWorld('A');
	B = await openWorld('B');
}, 60000);

for (const [rule, n, what] of [
	['undo', 150, 'undo gives back every state on the way, redo too'],
	['undoFast', 100, 'undo and redo of all steps in one go'],
	['unseen', 100, 'the same when nothing is drawn in between'],
	['copy', 60, 'a copy, changed and deleted, leaves the first one alone'],
	['save', 25, 'a saved scene opens as it was'],
	['follow', 20, 'a person who only listens ends with the same scene'],
	['cross', 20, 'two people at work on different objects end the same']
])
	test(what, async () => {
		const found = await search(rule, W, { from: 1, n, length: 8, B });
		expect(found.map((f) => 'seed ' + f.seed + ': ' + f.key + ' ' + JSON.stringify(f.list) + ' ' + f.bad.where.slice(0, 3).join(' ; '))).toEqual([]);
	}, 60000);

test('nearly every kind of step really did something', () => {
	const idle = Object.keys(OPS).filter((k) => !DONE[k]?.[1]);
	expect(idle).toEqual([]);
});

/** a few rows of any edit of the reach list, menus and the AI's tools too (the long run: mix.test.js) */
for (const [who, two, n] of [['one person', false, 10], ['two people', true, 10]])
	test('rows of edits from the reach list, ' + who, async () => {
		for (const w of [W, B]) for (const [k, p] of [['explorer', 'lib/explorer.js'], ['origin', 'lib/objectOrigin.js']]) w[k] ??= await w.load(p);
		const found = await mix(W, B, { from: 1000, n, two });
		expect([...found].map(([sign, r]) => sign + ' <= ' + r.list.map((s) => s.name + ' ' + s.as.join('')).join(' + '))).toEqual([]);
		if (two) expect(PAIRS.compared).toBeGreaterThan(2);
	}, 60000);
