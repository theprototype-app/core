// @ts-nocheck
// The time one entry into the script engine may take holds wherever the engine spends it, the loop guard's counter
// belongs to the guard, and one task cannot add up entry after entry.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import { loadSandbox, foreignSettled, foreignSlot, foreignSlots, foreignFrame, resumeForeign, newForeignGuest } from '../../src/lib/sandbox/engine.js';
import { compileInGuest, runValueInGuest } from '../../src/lib/sandbox/scripts.js';
import { runScriptValue } from '../../src/lib/scriptRuntime.js';
import { scriptErrors } from '../../src/stores/flowStore';
import { markMadeHere } from '../../src/lib/sandbox/madeHere.js';

beforeAll(async () => void (await loadSandbox()));
beforeEach(async () => {
	for (const s of foreignSlots()) resumeForeign(s.key);
	await loadSandbox();
});

let n = 0;
/** one value script, compiled and run: how long it took and what came of it */
function timed(body) {
	markMadeHere(body);
	const key = 'time-' + ++n;
	let out;
	const t = performance.now();
	try {
		const bad = compileInGuest(key, 'value', body);
		out = bad === null ? 'loading' : bad ? 'refused: ' + bad : runValueInGuest(key, {}, 0);
	} catch (e) {
		out = 'threw ' + e.name + ': ' + e.message;
	}
	return { ms: performance.now() - t, out };
}
/** the entry's 250 ms, the time the engine gets to stop by itself, and room for a loaded machine */
const MOST = 700;

// each takes from one to a few seconds without the check (finite, so a red run ends)
const SLOW = {
	'a search through an array-like': `return Array.prototype.indexOf.call({ length: 1e8 }, 1);`,
	'a join of an array-like': `return Array.prototype.join.call({ length: 1e8 }, '').length;`,
	'a big number to text': `const a = 3n ** 600000n; return String(a).length;`,
	'a big division': `const a = 3n ** 600000n, b = 7n ** 160000n; return Number((a / b) % 10n);`,
	'long texts compared in a loop': `const a = 'x'.repeat(4e6), b = 'x'.repeat(4e6 - 1); let k = 0; for (let i = 0; i < 3000; i++) if ((a + i) < (b + 'x' + i)) k++; return k;`,
	'large copies in a loop': `const a = new Uint8Array(3e7); for (let i = 0; i < 3000; i++) a.copyWithin(0, 1); return a[0];`,
	'large fills in a loop': `const a = new Uint8Array(3e7); for (let i = 0; i < 3000; i++) a.fill(i); return a[0];`,
	'numbers with a fraction as names': `const o = [1]; let a = 1.7976931348623157e308; for (let i = 0; i < 4000; i++) { ${'o[a];'.repeat(100)} } return 1;`,
	'much code between two jumps': `let x = 0, y = 1; for (let i = 0; i < 20000; i++) { ${'x = x + y;'.repeat(20000)} } return x;`,
	'a pattern that backtracks': `return /^(a+)+$/.test('a'.repeat(29) + 'b') ? 1 : 0;`,
	'a sort without a compare function': `const a = [], p = 'y'.repeat(20000); for (let i = 0; i < 1500; i++) a.push(p + ((i * 7919) % 1500)); for (let k = 0; k < 20; k++) a.toSorted(); return a.length;`
};

describe('one entry', () => {
	for (const [name, body] of Object.entries(SLOW))
		it('stops in ' + name, async () => {
			const r = timed(body);
			console.log(name, Math.round(r.ms), String(r.out).slice(0, 80));
			expect(String(r.out)).toMatch(/too much time|took longer|restarted/);
			expect(r.ms).toBeLessThan(MOST);
			// the engine is there again for the next script
			await loadSandbox();
			expect(timed('return 40 + 2;').out).toBe(42);
		}, 200000);
});

describe('the loop guard', () => {
	const badge = (id) => get(scriptErrors)[id];
	const LOOP = 'let k = 0; while (k < 1500000) { k++; RESET } return k;';
	const COUNT = 'while (k < 1500000) { k++; }';
	const cases = {
		'an assignment': '__lg = 0;',
		'an escaped name': '\\u005f_lg = 0;',
		'an escaped name with braces': '_\\u{5F}lg = 0;',
		'a built name': "if (k % 500000 === 0) eval('__l' + 'g = 0');"
	};
	for (const [name, reset] of Object.entries(cases))
		it('keeps its count: ' + name, () => {
			const code = LOOP.replace('RESET', reset);
			markMadeHere(code);
			const out = runScriptValue('guard-' + name, code, {}, 0, []);
			console.log(name, out, badge('guard-' + name));
			expect(String(badge('guard-' + name))).toMatch(/guard|limit/);
		});
	for (const [name, code] of Object.entries({
		'an HTML-like comment': `let k = 0; <!-- "\n${COUNT} //"\nreturn k;`,
		'the end of an HTML-like comment': `let k = 0;\n --> "\n${COUNT} //"\nreturn k;`,
		'the same after a comment': `let k = 0; /*\n*/ --> "\n${COUNT} //"\nreturn k;`,
		'a comment ended by a carriage return': `let k = 0; // \r${COUNT}\nreturn k;`,
		'a comment ended by a line separator': `let k = 0; // \u2028${COUNT}\nreturn k;`
	}))
		it('sees the loop behind ' + name, () => {
			markMadeHere(code);
			runScriptValue('hidden-' + name, code, {}, 0, []);
			console.log(name, String(badge('hidden-' + name)));
			expect(String(badge('hidden-' + name))).toMatch(/guard|limit/);
		});
	it('leaves a countdown alone', () => {
		const code = 'let n = 5, k = 0; while (n --> 0) k++; return { k };';
		markMadeHere(code);
		runScriptValue('countdown', code, {}, 0, []);
		expect(badge('countdown') ?? null).toBe(null);
	});
	it('keeps its count: a second one in an inner block', () => {
		const code = 'let k = 0; { let __lg = -1e9; while (k < 1500000) { k++; } } return k;';
		markMadeHere(code);
		runScriptValue('guard-inner', code, {}, 0, []);
		expect(String(badge('guard-inner'))).toMatch(/guard|limit/);
	});
});

describe('one task', () => {
	const GO = 'globalThis.__go = (json) => { new Function(JSON.parse(json).v[0])(); };';
	const HANG = 'for (;;) {}';
	async function guests(keys) {
		for (const k of keys) foreignSlot(k, k);
		await foreignSettled();
		return keys.map((k) => newForeignGuest(k, {}, [GO], k));
	}
	const task = () => new Promise((r) => setTimeout(r));
	const go = (g, code) => {
		try {
			g.callEntry('__go', code);
			return 'ran';
		} catch (e) {
			return e.name;
		}
	};
	it('does not add up entry after entry, frame or no frame', async () => {
		const [g] = await guests(['task-a']);
		await task();
		for (const frame of [false, true]) {
			if (frame) foreignFrame();
			const t = performance.now();
			for (let i = 0; i < 6; i++) go(g, HANG);
			const ms = performance.now() - t;
			console.log('six entries', frame, Math.round(ms));
			expect(ms).toBeLessThan(600);
			await task();
			resumeForeign('task-a');
		}
		await task();
		expect(go(g, 'let a = 1;')).toBe('ran'); // the next task starts anew
	});
	it('does not add up over slots', async () => {
		const gs = await guests(['task-b', 'task-c', 'task-d', 'task-e']);
		await task();
		const t = performance.now();
		for (const g of gs) go(g, HANG);
		const ms = performance.now() - t;
		console.log('four slots', Math.round(ms));
		expect(ms).toBeLessThan(600);
		await task();
		for (const g of gs) expect(go(g, 'let a = 1;')).toBe('ran');
	});
});
