// agent-tooling-l2 (c): the answer-shape pin. A tool's answer is read by models and by saved prompts; its SHAPE (keys and
// value types, never the values) must not drift by accident. Each sampled answer below is reduced to its shape and
// compared with tests/unit/answer-shapes.json. A change fails the test until the tool's answer version (`v`, in SAMPLES)
// is bumped AND the new shape is added to the pin file under that version (older versions stay as history).
// Rule in words: tools/agent/README.md, "Answer shapes".
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { recipeAnswer, RECIPES } from '../../src/lib/ai/recipes.js';
import { toolHelp } from '../../src/lib/agent/toolHelp.js';
import { closestSettings, findSetting } from '../../src/lib/ai/prefsCore.js';

/** the shape of a value: keys sorted, types named, an array by the union of its items' shapes @param {any} v @returns {any} */
export function answerShape(v) {
	if (v === null) return 'null';
	if (Array.isArray(v)) {
		const items = [...new Set(v.map((x) => JSON.stringify(answerShape(x))))].sort();
		return items.length ? [...items.map((s) => JSON.parse(s))] : [];
	}
	if (typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, answerShape(v[k])]));
	return typeof v;
}

const fine = [{ name: 'demo', description: 'Does the demo. More words.', parameters: { type: 'object', properties: {} } }];
/** tool -> { v: the answer version declared for it, answer: a real answer built by the app's own code } */
const SAMPLES = {
	'recipes:one': { v: 1, answer: () => recipeAnswer(/** @type {any} */ (RECIPES[0]).recipe ?? RECIPES[0].name) },
	'recipes:all': { v: 1, answer: () => recipeAnswer(undefined) },
	'what_can_you_do:tool': { v: 1, answer: () => toolHelp(fine, { tool: 'demo' }) },
	'settings:closest': { v: 1, answer: () => closestSettings('shadow') },
	'settings:find': { v: 1, answer: () => ({ name: findSetting('Quality')?.label ?? '', tier: findSetting('Quality')?.tier ?? '' }) }
};

const PIN = JSON.parse(readFileSync(new URL('./answer-shapes.json', import.meta.url), 'utf8'));

describe('answer-shape pin (agent-tooling-l2 c)', () => {
	it('answerShape: keys and types, not values; an array by its item shapes', () => {
		expect(answerShape({ b: 1, a: 'x', c: [{ k: true }, { k: false }], d: null })).toEqual({ a: 'string', b: 'number', c: [{ k: 'boolean' }], d: 'null' });
		expect(answerShape({ a: 1 })).toEqual(answerShape({ a: 99 }));
		expect(answerShape({ a: 1 })).not.toEqual(answerShape({ a: '1' }));
	});
	for (const [tool, { v, answer }] of Object.entries(SAMPLES)) {
		it(tool + ' v' + v + ': the answer shape is the pinned one (bump v and pin the new shape when it changes on purpose)', () => {
			const pinned = PIN[tool]?.[String(v)];
			expect(pinned, tool + ' has no pin for v' + v + ': add its shape to answer-shapes.json').toBeTruthy();
			expect(answerShape(answer())).toEqual(pinned);
		});
	}
	it('a pin file holds no tool without a sample (no stale pins)', () => {
		expect(Object.keys(PIN).filter((k) => !(k in SAMPLES))).toEqual([]);
	});
	it('counterfactual: a changed shape is caught', () => {
		const pinned = PIN['what_can_you_do:tool']['1'];
		expect(answerShape({ ...toolHelp(fine, { tool: 'demo' }), extra: 1 })).not.toEqual(pinned);
	});
});
