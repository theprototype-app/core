// @ts-nocheck
// audit follow-up: an AI app's question cannot be answered by a click already under way when its toast appears.
import { describe, expect, test, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import { armActions, pressAllowed, armWait, ASK_ARM_MS } from '../../src/lib/askArm.js';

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
	test('every place that draws an ask\'s buttons arms them, and every ask another party can time is armed', () => {
		expect(read('src/components/menu/NotificationCenter.svelte')).toMatch(/use:armWait=\{a\} onclick=\{\(e\) => pressAllowed\(a, e\) && a\.action\(\)\}/);
		expect(read('src/components/menu/connect/ConnectInfoDrawer.svelte')).toMatch(/use:armWait=\{entry\} onclick=\{\(e\) => \{ if \(!pressAllowed\(entry, e\)\) return; entry\.action\(\);/);
		for (const f of ['src/lib/agent/hostRelay.js', 'src/lib/ai/referenceAsk.js', 'src/lib/ai/showLayout.js', 'src/lib/ai/sceneTool.js']) expect(read(f), f).toMatch(/armActions\(\[/);
		expect(read('src/lib/agent/confirmGate.js').match(/armActions\(\[/g)?.length).toBe(2);
	});
	test('a button waits from when it is in view, not from when the question was made', () => {
		vi.useFakeTimers();
		let now = 5000;
		vi.spyOn(performance, 'now').mockImplementation(() => now);
		let seen;
		globalThis.IntersectionObserver = class { constructor(cb) { seen = cb; } observe() {} disconnect() {} };
		try {
			const [allow] = armActions([{ label: 'Allow', action() {} }]);
			// drawn long after the question was made (the stack was hidden): the wait starts at the draw
			now += 10 * ASK_ARM_MS;
			const node = { disabled: false };
			const a = armWait(node, allow);
			const press = () => pressAllowed(allow, { isTrusted: true, currentTarget: node });
			expect(node.disabled).toBe(true);
			expect(press()).toBe(false);
			now += ASK_ARM_MS;
			vi.advanceTimersByTime(ASK_ARM_MS + 50);
			expect(node.disabled).toBe(false);
			expect(press()).toBe(true);
			// out of view, then back: disabled while away, and the wait runs again
			seen([{ isIntersecting: false }]);
			expect(node.disabled).toBe(true);
			now += 5 * ASK_ARM_MS;
			expect(press()).toBe(false);
			seen([{ isIntersecting: true }]);
			expect(press()).toBe(false);
			now += ASK_ARM_MS;
			expect(press()).toBe(true);
			expect(pressAllowed(allow, { isTrusted: false, currentTarget: node })).toBe(false);
			// an entry nobody armed is never disabled
			const plain = { disabled: false };
			armWait(plain, { label: 'Undo', action() {} });
			expect(plain.disabled).toBe(false);
			a.destroy();
		} finally {
			delete globalThis.IntersectionObserver;
			vi.useRealTimers();
		}
	});
	test('a button that moved after its wait does not take the press aimed at its old place', () => {
		vi.useFakeTimers();
		let now = 100;
		vi.spyOn(performance, 'now').mockImplementation(() => now);
		try {
			const [allow] = armActions([{ label: 'Allow', action() {} }]);
			let top = 300;
			const node = { disabled: false, getBoundingClientRect: () => ({ left: 40, top }) };
			armWait(node, allow);
			now += ASK_ARM_MS + 30;
			vi.advanceTimersByTime(ASK_ARM_MS + 30);
			const press = () => pressAllowed(allow, { isTrusted: true, currentTarget: node });
			expect(press()).toBe(true);
			top = 240; // the row above it went away
			expect(press()).toBe(false);
			expect(node.disabled).toBe(true);
			now += ASK_ARM_MS + 30;
			vi.advanceTimersByTime(ASK_ARM_MS + 30);
			expect(node.disabled).toBe(false);
			expect(press()).toBe(true);
		} finally {
			vi.useRealTimers();
		}
	});
	test('a button that slides during its wait waits again where it now is', () => {
		vi.useFakeTimers();
		let now = 100;
		vi.spyOn(performance, 'now').mockImplementation(() => now);
		try {
			const [allow] = armActions([{ label: 'Allow', action() {} }]);
			let top = 300;
			const node = { disabled: false, getBoundingClientRect: () => ({ left: 40, top }) };
			armWait(node, allow);
			const step = (/** @type {number} */ ms) => ((now += ms), vi.advanceTimersByTime(ms));
			const press = () => pressAllowed(allow, { isTrusted: true, currentTarget: node });
			step(ASK_ARM_MS - 50);
			top = 240; // a row above it went away just before the wait ended
			step(80);
			expect(node.disabled).toBe(true);
			expect(press()).toBe(false);
			step(ASK_ARM_MS - 200);
			expect(press()).toBe(false);
			step(400);
			expect(node.disabled).toBe(false);
			expect(press()).toBe(true);
		} finally {
			vi.useRealTimers();
		}
	});
	test('a button handed to another question made in the same instant waits again', () => {
		vi.useFakeTimers();
		let now = 5000;
		vi.spyOn(performance, 'now').mockImplementation(() => now);
		try {
			const [a] = armActions([{ label: 'Allow', action() {} }]);
			const [b] = armActions([{ label: 'Allow', action() {} }]);
			expect(a.armAt).toBe(b.armAt);
			const node = { disabled: false, getBoundingClientRect: () => ({ left: 40, top: 300 }) };
			const act = armWait(node, a);
			now += ASK_ARM_MS + 30;
			vi.advanceTimersByTime(ASK_ARM_MS + 30);
			expect(pressAllowed(a, { isTrusted: true, currentTarget: node })).toBe(true);
			act.update(b); // the list gave this button to the next card
			expect(node.disabled).toBe(true);
			expect(pressAllowed(b, { isTrusted: true, currentTarget: node })).toBe(false);
		} finally {
			vi.useRealTimers();
		}
	});
	test('other questions a peer or a scene can time are armed too, and Play\'s notice row checks the press', () => {
		for (const f of ['src/lib/lockControl.js', 'src/lib/levels.js', 'src/lib/sessionProjectSync.js']) expect(read(f), f).toMatch(/armActions\(\[/);
		const row = read('src/components/play/PlayNotices.svelte');
		expect(row).toMatch(/if \(a && !pressAllowed\(a, e\)\) return;\s*if \(a\) a\.action\(\);/);
		expect(row).toMatch(/use:armWait=\{a\} onclick=\{\(e\) => done\(head, a, e\)\}/);
	});
});
