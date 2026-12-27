// Roadmap 114 (lane 114-docs-page) — the public page "What an AI can do in ThePrototype" is GENERATED from code
// (scripts/ai-can-do.mjs). This test fails when the code and the committed page disagree: change one tier, one
// preference row, one refused surface or one pace number, and the page must be regenerated (npm run docs:ai).

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderAiCanDo, aiCanDoData, PAGE_PATH, TIERS } from '../../scripts/ai-can-do.mjs';
import { PREFS, NEVER_SURFACES } from '../../src/lib/ai/prefsCore.js';
import { KIND_WORDS, PACES, PACE_ORDER } from '../../src/lib/ai/showCore.js';
import { BLOCKED } from '../../src/lib/ai/panelsCore.js';
import { LOOK_GRANT_KINDS, LOOK_KIND_WORDS } from '../../src/lib/agent/confirmCore.js';
import { GRANT_KINDS } from '../../src/lib/ai/showGrants.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (/** @type {string} */ p) => readFileSync(root + p, 'utf8');
const page = read(PAGE_PATH);
/** the text of one tier's section @param {string} id */
const section = (id) => {
	const t = TIERS.find((x) => x.id === id);
	if (!t) throw new Error('no tier ' + id);
	const at = page.indexOf('## ' + t.title);
	expect(at, 'section "' + t.title + '" on the page').toBeGreaterThanOrEqual(0);
	const next = page.indexOf('\n## ', at + 3);
	return page.slice(at, next < 0 ? undefined : next);
};

describe('114 docs page: one source', () => {
	it('the committed page is exactly what the code generates (else: npm run docs:ai)', () => {
		expect(page).toBe(renderAiCanDo());
	});

	it('four tiers in order: freely, asks once, prepares, never', () => {
		expect(TIERS.map((t) => t.id)).toEqual(['free', 'ask', 'prepare', 'never']);
	});

	it('every kind a person is asked about is under "asks you once", in the same words Settings ▸ Privacy uses', () => {
		expect([...GRANT_KINDS]).toEqual(Object.keys(KIND_WORDS));
		const ask = section('ask').toLowerCase();
		for (const k of GRANT_KINDS) expect(ask).toContain(KIND_WORDS[k].toLowerCase());
		for (const k of LOOK_GRANT_KINDS) expect(ask).toContain(LOOK_KIND_WORDS[k].toLowerCase());
	});

	it('every preference row an app may change is listed under "asks you once", and none under "never"', () => {
		const ask = section('ask');
		const never = section('never');
		for (const p of PREFS) {
			expect(ask).toContain(p.label);
			expect(never).not.toContain('| ' + p.label + ' |');
		}
	});

	it('every refused surface (the prefs never list and show\'s deny-list) is under "never"', () => {
		const never = section('never');
		for (const s of NEVER_SURFACES) expect(never.toLowerCase()).toContain(s.toLowerCase());
		for (const b of BLOCKED) expect(never).toContain(b.title);
	});

	it('publishing is prepared, never pressed', () => {
		expect(section('prepare')).toMatch(/Publish/);
		expect(section('never')).toMatch(/Publish/);
	});

	it('the pace numbers are the code\'s', () => {
		for (const name of PACE_ORDER) {
			const p = PACES[name];
			expect(page).toContain('| ' + name[0].toUpperCase() + name.slice(1));
			expect(page).toContain(String(p.burst));
			expect(page).toContain(String(p.refillMs / 1000) + ' s');
		}
	});

	it('the places the page sends a person to exist in the app', () => {
		expect(read('src/components/menu/settings/AssistantViewSettings.svelte')).toContain('label="Assistant on your screen"');
		expect(read('src/components/menu/settings/AssistantViewSettings.svelte')).toContain("'Revoke all'}</Button>");
		expect(read('src/components/menu/settings/AiSettings.svelte')).toContain('label="Pace"');
		expect(read('src/components/menu/settings/AiSettings.svelte')).toContain('label="Camera moves"');
	});

	it('counterfactual: moving one row to another tier changes the page', () => {
		const d = aiCanDoData();
		const moved = { ...d, prefs: d.prefs.slice(1), neverExtra: [...d.neverExtra, d.prefs[0].label] };
		expect(renderAiCanDo(moved)).not.toBe(page);
		const slower = { ...d, paces: { ...d.paces, normal: { ...d.paces.normal, refillMs: 10_000 } } };
		expect(renderAiCanDo(slower)).not.toBe(page);
	});
});
