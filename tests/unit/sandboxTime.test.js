// @ts-nocheck
// The time one entry into the script engine may take holds wherever the engine spends it, the loop guard's counter
// belongs to the guard, and one task cannot add up entry after entry.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { instrument, nestedPast, codeMask } from '../../src/lib/loopGuard.js';
import { compileBehaviourInGuest } from '../../src/lib/sandbox/behaviours.js';
import { withClock } from '../../src/lib/sandbox/guestEngine.js';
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
function timed(text) {
	const key = 'time-' + ++n;
	const body = text + '\n// ' + key; // a code that was stopped is refused at once when it comes again: each try is its own
	markMadeHere(body);
	let out;
	const t = performance.now(), cpu = process.threadCpuUsage?.();
	try {
		const bad = compileInGuest(key, 'value', body);
		out = bad === null ? 'loading' : bad ? 'refused: ' + bad : runValueInGuest(key, {}, 0);
	} catch (e) {
		out = 'threw ' + e.name + ': ' + e.message;
	}
	const ms = performance.now() - t, used = cpu && process.threadCpuUsage(cpu);
	// on a loaded machine this process waits for its turn: the time it had the processor is what counts
	return { ms: used ? Math.min(ms, (used.user + used.system) / 1000) : ms, out };
}
/** the entry's 250 ms, the time the engine gets to stop by itself, and room for a loaded machine */
const MOST = 450;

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
	'a name looked up along a long chain': `let o = {}; for (let i = 0; i < 50000; i++) o = Object.create(o); ${'o.zz;'.repeat(4000)} return 1;`,
	'built-ins that call each other': `let p = {}; for (let i = 0; i < 300; i++) p = new Proxy(p, {}); const f = () => { ${'p.x;'.repeat(8000)} }; for (let i = 0; i < 20; i++) f(); return 1;`,
	'calls with many arguments': `const a = Array(60000).fill(1), f = () => 1; const g = new Function('f', 'a', ${JSON.stringify('f(...a);f.apply(null,a);'.repeat(4000))}); for (let i = 0; i < 20; i++) g(f, a); return 1;`,
	'the bits of a big number turned round': `const p = (1n << 1040000n) - 1n; ${'~p;'.repeat(20000)} return 1;`,
	'a pattern that backtracks': `return /^(a+)+$/.test('a'.repeat(29) + 'b') ? 1 : 0;`,
	'a sort without a compare function': `const a = [], p = 'y'.repeat(20000); for (let i = 0; i < 1500; i++) a.push(p + ((i * 7919) % 1500)); for (let k = 0; k < 20; k++) a.toSorted(); return a.length;`
};

describe('one entry', () => {
	for (const [name, body] of Object.entries(SLOW))
		// (a virtual machine can stand still for seconds, and that counts as time used too: a real gap fails each time)
		it('stops in ' + name, { retry: 2 }, async () => {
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
		it('keeps its count: ' + name, { retry: 2 }, () => {
			const id = 'guard-' + name + ++n;
			const code = LOOP.replace('RESET', reset) + '\n// ' + id; // (on a loaded machine the honest part alone can take too long)
			markMadeHere(code);
			const out = runScriptValue(id, code, {}, 0, []);
			console.log(name, out, badge(id));
			expect(String(badge(id))).toMatch(/guard|limit/);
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

describe('one entry after others', () => {
	it('stops at names that share a place in the table of names', { retry: 2, timeout: 60000 }, async () => {
		const slot = 'names' + ++n;
		foreignSlot(slot, slot);
		await foreignSettled();
		const g = newForeignGuest(slot, {}, ['globalThis.__go = (j) => { new Function(JSON.parse(j).v[0])(); };'], slot);
		const go = async (code) => {
			await new Promise((r) => setTimeout(r));
			foreignFrame();
			resumeForeign(slot);
			const t = performance.now();
			try {
				g.callEntry('__go', code);
				return { ms: performance.now() - t, out: 'ran' };
			} catch (e) {
				return { ms: performance.now() - t, out: e.message };
			}
		};
		expect((await go('globalThis.H = {}')).out).toBe('ran');
		for (let k = 0; k < 16; k++) expect((await go(`const h = globalThis.H; for (let i = ${k * 8192}; i < ${(k + 1) * 8192}; i++) h['a' + i] = 1`)).out).toBe('ran');
		expect((await go("const o = {}; for (let i = 1; i < 255; i++) o['a' + (i * 512 + 7)] = 1; globalThis.p = o")).out).toBe('ran');
		expect((await go(`globalThis.f = new Function('const p = globalThis.p;' + 'p.a519=1;'.repeat(20000))`)).out).toBe('ran');
		const { ms, out } = await go('f();'.repeat(250));
		console.log('names in one place', Math.round(ms), out);
		expect(out).not.toBe('ran');
		expect(ms).toBeLessThan(700);
	});
});

describe('the loop guard itself', () => {
	const took = (code) => {
		const t = performance.now();
		const out = instrument(code);
		return { ms: performance.now() - t, out };
	};
	it('reads a long text in one go', () => {
		for (const code of ['let x = 9;' + 'x-->0;'.repeat(33000), 'while (a) {}'.repeat(20000)]) {
			const { ms, out } = took(code);
			expect(out.error).toBe(undefined);
			expect(ms).toBeLessThan(1000);
		}
	});
	it('and one full of what could start a pattern', () => {
		const { ms, out } = took('x=1' + '+/['.repeat(60000));
		expect(out.error).toMatch(/inside each other/);
		expect(ms).toBeLessThan(1000);
		const t = performance.now();
		expect(nestedPast('x=1' + '+/['.repeat(60000), 256)).toBe(true);
		expect(codeMask('x=1' + '+/['.repeat(60000))).toBe(null);
		expect(performance.now() - t).toBeLessThan(1000);
		expect(nestedPast('a / b; c / d;'.repeat(20000), 256)).toBe(false);
	});
	it('refuses loops inside each other without end', () => {
		const { ms, out } = took('while(a)'.repeat(7500) + ';');
		expect(out.error).toMatch(/inside each other/);
		expect(ms).toBeLessThan(1000);
		expect(took('while (a) { k++; }').out.loops).toBe(1); // and the next text is read as ever
	});
});

describe('the engine file', () => {
	it('is refused when it is not whole', async () => {
		const file = new Uint8Array(readFileSync(createRequire(import.meta.url).resolve('@jitl/quickjs-wasmfile-release-sync/wasm')));
		expect(WebAssembly.validate(withClock(file))).toBe(true);
		for (const part of [0.1, 0.5, 0.9]) expect(() => withClock(file.slice(0, file.length * part))).toThrow();
	});
});

describe('one frame', () => {
	/** @returns {Promise<() => string>} calls code made elsewhere that only stops at its deadline */
	const hanging = async () => {
		const slot = 'frame' + ++n;
		foreignSlot(slot, slot);
		await foreignSettled();
		await new Promise((r) => setTimeout(r));
		const g = newForeignGuest(slot, {}, ['globalThis.__go = () => { for (;;) {} };'], slot);
		return () => {
			try {
				g.callEntry('__go');
				return 'ran';
			} catch (e) {
				return /stopped/.test(e.message) ? 'stopped' : e.name;
			}
		};
	};
	it('a slow entry does not make room for more by making its frame old', async () => {
		const call = await hanging();
		foreignFrame();
		const t = performance.now();
		const out = Array.from({ length: 12 }, call);
		expect(out).toEqual(['stopped', ...Array(11).fill('SandboxPaused')]);
		expect(performance.now() - t).toBeLessThan(800); // (12 x 250 ms before)
	});
	it('and frames made long that way pause the slot', async () => {
		const call = await hanging();
		let ms = 0;
		for (let frame = 0; frame < 6; frame++) {
			foreignFrame();
			const t = performance.now();
			for (let i = 0; i < 42; i++) call();
			ms += performance.now() - t;
			await new Promise((r) => setTimeout(r));
		}
		foreignFrame();
		expect(foreignSlots().find((s) => s.key === 'frame' + n).paused).toBe(true);
		expect(ms).toBeLessThan(2500); // (63 s before)
	}, 90000);
});

describe('honest code beside it', () => {
	it('behaviours that load together all start', async () => {
		const file = (i) => `let s = ${i}; for (let k = 0; k < 40000; k++) s += k % 7; export default behaviour({ state: { s }, start() {} });`;
		const all = await Promise.allSettled(Array.from({ length: 40 }, (_, i) => compileBehaviourInGuest(file(i))));
		expect(all.filter((r) => r.status === 'rejected').map((r) => String(r.reason))).toEqual([]);
		for (const r of all) r.value.scope.dispose();
	}, 30000);
	it('and with frames running too, and the slot is not paused', async () => {
		foreignFrame();
		const frames = setInterval(() => foreignFrame(), 16);
		const file = (i) => `const t = []; for (let k = 0; k < 30000; k++) t.push(Math.sin(k)); export default behaviour({ state: { i: ${i} }, start() {} });`;
		const all = await Promise.allSettled(Array.from({ length: 40 }, (_, i) => compileBehaviourInGuest(file(i))));
		clearInterval(frames);
		expect(all.filter((r) => r.status === 'rejected').map((r) => String(r.reason))).toEqual([]);
		expect(foreignSlots().filter((s) => s.paused)).toEqual([]);
		for (const r of all) r.value.scope.dispose();
	}, 30000);
	it('but files that come one by one and take long pause their slot at the third, as ever', async () => {
		foreignFrame();
		const frames = setInterval(() => foreignFrame(), 16);
		const file = (i) => `let s = ${i}; for (let k = 0; k < 500000; k++) s += Math.sin(k); export default behaviour({ state: { s }, start() {} });`;
		const out = [];
		for (let i = 0; i < 6; i++) {
			await compileBehaviourInGuest(file(i)).then((r) => (out.push('ok'), r.scope.dispose()), (e) => out.push(e.message));
			await new Promise((r) => setTimeout(r, 50));
		}
		clearInterval(frames);
		expect(out.slice(0, 3)).toEqual(['ok', 'ok', 'ok']);
		expect(out.slice(3).every((m) => /paused/.test(m))).toBe(true);
		expect(foreignSlots().some((s) => s.paused)).toBe(true);
		for (const s of foreignSlots()) resumeForeign(s.key);
	}, 30000);
	it('one that hangs does not take the others with it', async () => {
		const hang = "const x = `${(() => { while (true) {} })()}`; export default behaviour({ start() {} });";
		const all = await Promise.allSettled([hang, ...Array.from({ length: 20 }, (_, i) => `export default behaviour({ state: { i: ${i} }, start() {} });`)].map((c) => compileBehaviourInGuest(c)));
		expect(all.map((r) => r.status === 'fulfilled')).toEqual([false, ...Array(20).fill(true)]);
		for (const r of all) r.value?.scope.dispose();
	});
	it('is not stopped for the time of the code that calls it', async () => {
		for (const k of ['late-a', 'late-b']) foreignSlot(k, k);
		await foreignSettled();
		for (const ms of [150, 200, 230, 245, 260, 300, 340]) {
			await new Promise((r) => setTimeout(r));
			for (const s of foreignSlots()) resumeForeign(s.key);
			await loadSandbox();
			foreignSlot('late-a'), foreignSlot('late-b');
			await foreignSettled();
			const b = newForeignGuest('late-b', {}, ['globalThis.__take = (json) => { globalThis.got = JSON.parse(json); };'], 'late-b');
			const until = performance.now() + ms;
			const a = newForeignGuest('late-a', { early: () => performance.now() < until, hand: () => (b.callEntry('__take', 'x'.repeat(900000)), 1) }, ["globalThis.__go = () => { while (__bridge.call('early')) {} __bridge.call('hand'); for (;;) {} };"], 'late-a');
			try {
				a.callEntry('__go');
			} catch {
				/* stopped */
			}
			expect(foreignSlots().find((s) => s.key === 'late-b').paused).toBe(false);
		}
	}, 30000);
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
