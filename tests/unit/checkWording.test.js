// Wording 2.0: the ratchet (scripts/check-wording.cjs): what it counts and what it lets through.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { findWording } = require('../../scripts/check-wording.cjs');

/** @param {string} s @param {string} f */
const rules = (s, f) => findWording(s, f).map((h) => h.rule);

describe('check:wording', () => {
	it('counts an em dash in a string and in markup text', () => {
		expect(rules("showToast('Saved — reloaded')", 'a.js')).toEqual(['em-dash']);
		expect(rules('<p>your own keys — every peer reads its own</p>', 'a.svelte')).toEqual([
			'em-dash'
		]);
		expect(rules('<button title="Revert — undo this">', 'a.svelte')).toEqual(['em-dash']);
	});
	it('counts an aside between two dashes once more', () => {
		expect(rules("'It saves — quietly, in the background — then closes'", 'a.js').sort()).toEqual([
			'dash-aside',
			'em-dash'
		]);
	});
	it('lets the value glyph and the placeholders through', () => {
		expect(rules("const v = '—';", 'a.js')).toEqual([]);
		expect(rules('<td>—</td>', 'a.svelte')).toEqual([]);
		expect(rules("label: '— none —'", 'a.js')).toEqual([]);
		expect(rules("label: '— pick one —'", 'a.js')).toEqual([]);
	});
	it('lets ranges, the minus sign, comments and the pragma through', () => {
		expect(rules("'0.5–3×'", 'a.js')).toEqual([]);
		expect(rules("'−3 dB'", 'a.js')).toEqual([]);
		expect(rules('// saved — quietly\nconst a = 1;', 'a.js')).toEqual([]);
		expect(rules('/* a — b\n c — d */\nconst a = 1;', 'a.js')).toEqual([]);
		expect(rules('<!-- the tab — x -->', 'a.svelte')).toEqual([]);
		expect(rules("log('x — y'); // wording-ok", 'a.js')).toEqual([]);
		expect(rules("console.warn('x — y')", 'a.js')).toEqual([]);
	});
	it('the shipped tree is at or under its baseline', async () => {
		const { execFileSync } = await import('child_process');
		expect(() =>
			execFileSync('node', ['scripts/check-wording.cjs'], { stdio: 'pipe' })
		).not.toThrow();
	});
});
