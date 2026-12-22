// @ts-nocheck
// audit follow-up: an AI app's question cannot be answered by a click already under way when its toast appears.
import { describe, expect, test, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import { armActions, pressAllowed, ASK_ARM_MS } from '../../src/lib/askArm.js';

afterEach(() => vi.restoreAllMocks());
const read = (f) => fs.readFileSync(new URL('../../' + f, import.meta.url), 'utf8');

describe('armed ask buttons', () => {
	test('a press is refused before the wait, refused without a real event, taken after', () => {
		let now = 1000;
		vi.spyOn(performance, 'now').mockImplementation(() => now);
		const ran = [];
		const [allow, deny] = armActions([{ label: 'Allow', action: () => ran.push('allow') }, { label: 'Deny', action: () => ran.push('deny') }]);
		expect(ASK_ARM_MS).toBeGreaterThanOrEqual(600);
		expect(allow.armAt).toBe(1000 + ASK_ARM_MS);
		expect(deny.label).toBe('Deny');
		expect(pressAllowed(allow, { isTrusted: true })).toBe(false);
		now = 1000 + ASK_ARM_MS - 1;
		expect(pressAllowed(allow, { isTrusted: true })).toBe(false);
		now = 1000 + ASK_ARM_MS;
		expect(pressAllowed(allow, { isTrusted: false })).toBe(false);
		expect(pressAllowed(allow, undefined)).toBe(false);
		expect(pressAllowed(allow, { isTrusted: true })).toBe(true);
		// the function itself is the same one (the history bell and the debug hook call it)
		allow.action();
		expect(ran).toEqual(['allow']);
	});
	test('a button nobody armed is pressed as before', () => {
		expect(pressAllowed({ label: 'Undo', action() {} }, undefined)).toBe(true);
		expect(pressAllowed({ label: 'Undo', action() {} }, { isTrusted: false })).toBe(true);
	});
	test('the AI question sites arm their toast buttons, and the toast row checks before it answers or closes', () => {
		expect(read('src/lib/ai/personAsk.js')).toMatch(/showAskToast\(ask\.toastId, q\.prompt, armActions\(buttons\)/);
		expect(read('src/lib/agent/confirmGate.js')).toMatch(/return showToast\(\s*text,\s*armActions\(\[/);
		const row = read('src/components/menu/Toasts.svelte');
		expect(row).toMatch(/use:armWait=\{entry\}\s*onclick=\{\(e\) => \{[^}]*if \(!pressAllowed\(entry, e\)\) return;\s*entry\.action\(\);/);
	});
});
