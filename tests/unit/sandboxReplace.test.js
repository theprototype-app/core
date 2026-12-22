// @ts-nocheck
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import * as engine from '../../src/lib/sandbox/engine.js';
import { compileInGuest, runValueInGuest, runEffectInGuest, forgetCompiled } from '../../src/lib/sandbox/scripts.js';
import { runPanelScriptInGuest } from '../../src/lib/sandbox/panels.js';
import { renderCustomInGuest } from '../../src/lib/sandbox/hud.js';
import { compileBehaviourInGuest } from '../../src/lib/sandbox/behaviours.js';
import { markMadeHere } from '../../src/lib/sandbox/madeHere.js';

// Code that recurses where the engine's own check cannot see it (its parser, its JSON) ends in the host's
// stack error, and that leaves the engine in an unknown state. Whatever a scene's code does, the code that
// runs after it must find a whole engine: the same depth to recurse, working built-ins.

const { loadSandbox } = engine;
let n = 0;
/** compile + run a value script; the outcome as text or the value */
const run = (body, inputs = {}) => {
	const key = 'rep-' + ++n;
	try {
		const bad = compileInGuest(key, 'value', body);
		if (bad === null) return 'loading';
		if (bad) return 'refused: ' + bad;
		return runValueInGuest(key, inputs, 0);
	} catch (e) {
		return 'threw ' + e.name + ': ' + e.message;
	}
};
const DEPTH = `let d = 0; const f = () => { d++; f(); }; try { f(); } catch (e) {} return d;`;
const HONEST = `return [JSON.stringify({ a: 1 }), Math.max(1, 5), [3, 1, 2].map((x) => x * 2).join(','), String(new Error('e'))].join('|');`;
const HONEST_OUT = '{"a":1}|5|6,2,4|Error: e';

const ATTACKS = {
	'text built at run time, nested deep': `return new Function('return ' + '('.repeat(100000) + '1' + ')'.repeat(100000))();`,
	'the same inside try/catch': `try { return new Function('return ' + '['.repeat(100000) + ']'.repeat(100000))().length; } catch (e) { return 'caught'; }`,
	'a chain without brackets': `return new Function('return ' + 'a=>'.repeat(100000) + '1')() ? 1 : 0;`,
	'JSON of a deep array': `let a = []; for (let i = 0; i < 100000; i++) a = [a]; return JSON.stringify(a).length;`,
	'a deep value returned': `let a = 1; for (let i = 0; i < 100000; i++) a = [a]; return a;`,
	'a deep value thrown': `let a = {}; for (let i = 0; i < 100000; i++) a = { a }; throw a;`,
	'plain recursion': `const f = () => f(); return f();`,
	'a message that is read deep': `throw { get message() { return new Function('return ' + '('.repeat(100000) + '1' + ')'.repeat(100000))(); } };`
};

let full = 0;
beforeAll(async () => {
	await loadSandbox();
	full = run(DEPTH);
	expect(full).toBeGreaterThan(300);
});
beforeEach(async () => {
	await loadSandbox();
	forgetCompiled();
});

describe('the engine stays whole', () => {
	for (const [what, body] of Object.entries(ATTACKS)) {
		it('after ' + what, async () => {
			for (let i = 0; i < 3; i++) {
				run(body + '\n// ' + i); // another text each time: the first one is stopped
				await loadSandbox();
				expect(run(DEPTH)).toBe(full);
				expect(run(HONEST)).toBe(HONEST_OUT);
			}
			const g = engine.newGuest({}, [`Object.defineProperty(globalThis, '__p', { value: () => __bridge.encode((function f(d) { try { return f(d + 1); } catch (e) { return d; } })(0)) });`]);
			expect(g.callEntry('__p')).toBeGreaterThan(full * 0.8);
			g.dispose();
		});
	}

	it('after an effect that hands back a deep value', async () => {
		compileInGuest('fx-deep', 'v1', `let a = 1; for (let i = 0; i < 100000; i++) a = [a]; return a;`);
		expect(() => runEffectInGuest('fx-deep', false, null, null, {}, 0)).toThrow();
		await loadSandbox();
		expect(run(DEPTH)).toBe(full);
	});

	it('after a panel script and a HUD element', async () => {
		const deep = `new Function('return ' + '('.repeat(100000) + '1' + ')'.repeat(100000))();`;
		markMadeHere(deep);
		const p = runPanelScriptInGuest(deep, {}, {}, 1, { find: () => null, selected: () => [] }, 10);
		await loadSandbox();
		expect(p.error).toBeTruthy();
		expect(run(DEPTH)).toBe(full);
		const hud = deep + ' // hud';
		markMadeHere(hud);
		const h = renderCustomInGuest(hud, {}, {});
		await loadSandbox();
		expect(h.error).toBeTruthy();
		expect(run(DEPTH)).toBe(full);
	});
});

const DEEP_PARSE = (tag) => `return new Function('return ' + '('.repeat(100000) + '1' + ')'.repeat(100000))(); // ${tag}`;

describe('the code that did it is stopped', () => {
	it('its text does not run again, other text does', async () => {
		const bad = DEEP_PARSE('once');
		let resets = 0;
		const off = engine.onSandboxReset(() => resets++);
		expect(run(bad)).toBe('threw SandboxPaused: ' + engine.PAUSED_TEXT);
		expect(resets).toBe(1);
		expect(run(HONEST)).toBe('loading'); // as while the engine loads the first time
		await loadSandbox();
		expect(run(bad)).toBe('refused: ' + engine.PAUSED_TEXT);
		expect(resets).toBe(1);
		expect(run(HONEST)).toBe(HONEST_OUT);
		off();
	});

	it('a caller of such code gets away with it once, not twice', async () => {
		// `outer` calls the app, the app runs other code: that code breaks the engine
		const make = () =>
			engine.newGuest({ other: (i) => (run(DEEP_PARSE('nested' + i)), 1) }, [
				`Object.defineProperty(globalThis, '__p', { value: (j) => { const v = __bridge.call('other', __bridge.decode(j)[0]); for (let i = 0; i < 1e6; i++); return __bridge.encode(v); } });`
			]);
		let g = make();
		g.source = 'outer code';
		expect(() => g.callEntry('__p', 1)).toThrow(engine.SandboxReset);
		expect(engine.codeStopped('outer code')).toBe(false);
		await loadSandbox();
		g = make();
		g.source = 'outer code';
		expect(() => g.callEntry('__p', 2)).toThrow();
		expect(engine.codeStopped('outer code')).toBe(true);
		await loadSandbox();
		expect(run(HONEST)).toBe(HONEST_OUT);
	});

	it('a foreign slot is paused with the usual notice; Resume lets it try again', async () => {
		const told = [];
		const off = engine.onForeignPaused((s) => told.push(s));
		let resets = 0;
		const offR = engine.onSandboxReset(() => resets++);
		const foreign = (body) => {
			const key = 'repf-' + ++n;
			try {
				return compileInGuest(key, 'value', body, 'elsewhere') || runValueInGuest(key, {}, 0);
			} catch (e) {
				return e.name + ': ' + e.message;
			}
		};
		foreign('return 7;'); // starts the slot's engine
		await engine.foreignSettled();
		expect(foreign('return 7;')).toBe(7);
		expect(foreign(DEEP_PARSE('foreign'))).toBe('SandboxPaused: Code by someone else was paused: it used too much time');
		expect(told).toEqual([{ key: 'elsewhere', name: 'Code by someone else', text: engine.PAUSED_TEXT }]);
		await loadSandbox();
		expect(run(DEPTH)).toBe(full); // code made here goes on
		expect(foreign('return 7;')).toMatch(/^SandboxPaused/);
		expect(resets).toBe(1);
		engine.resumeForeign('elsewhere');
		expect(resets).toBe(2); // what could not start meanwhile is built now
		foreign('return 7;');
		await engine.foreignSettled();
		expect(foreign('return 7;')).toBe(7);
		off();
		offR();
	});

	it('code that catches the break gets nothing more from the app', async () => {
		let acts = 0;
		const g = engine.newGuest({ brk: () => (run(DEEP_PARSE('caught')), 1), act: () => ++acts }, [
			`Object.defineProperty(globalThis, '__p', { value: () => { try { __bridge.call('brk'); } catch (e) {} for (;;) { try { __bridge.call('act'); } catch (e) {} } } });`
		]);
		expect(() => g.callEntry('__p')).toThrow(engine.SandboxReset);
		expect(acts).toBe(0);
		await loadSandbox();
		expect(run(HONEST)).toBe(HONEST_OUT);
	});

	it('foreign code that has the app call code made here is the one that is paused', async () => {
		const slot = engine.foreignSlot('kit:blame', 'A kit');
		await engine.foreignSettled();
		const text = DEEP_PARSE('made here, called by the kit');
		const g = engine.newForeignGuest('kit:blame', { other: () => (run(text), 1) }, [
			`Object.defineProperty(globalThis, '__p', { value: () => __bridge.encode(__bridge.call('other')) });`
		]);
		const old = await loadSandbox();
		g.callEntry('__p'); // its own engine is whole: this call ends, the next is refused
		expect(() => g.callEntry('__p')).toThrow(engine.SandboxPaused);
		expect(slot.paused).toBe(true);
		expect(engine.codeStopped('"use strict";\n' + text) || engine.codeStopped(text)).toBe(false);
		expect(await loadSandbox()).not.toBe(old); // the broken engine is let go
		engine.resumeForeign('kit:blame');
	});

	it('the same code twice on the stack counts once', async () => {
		let deep = 0;
		const g = engine.newGuest({ again: () => (deep++ ? (run(DEEP_PARSE('twice')), 1) : g.callEntry('__p')) }, [
			`Object.defineProperty(globalThis, '__p', { value: () => __bridge.encode(__bridge.call('again')) });`
		]);
		g.source = 'code that calls itself through the app';
		expect(() => g.callEntry('__p')).toThrow();
		expect(engine.codeStopped(g.source)).toBe(false);
		await loadSandbox();
	});

	it('a behaviour: its handler is stopped, the file says so, another file loads', async () => {
		const bad = `export default behaviour({ boom() { return new Function('return ' + '('.repeat(100000) + '1' + ')'.repeat(100000))(); } });`;
		const good = `export default behaviour({ hi() { return 'hi'; } });`;
		markMadeHere(bad);
		markMadeHere(good);
		const b = await compileBehaviourInGuest(bad);
		const g = await compileBehaviourInGuest(good);
		expect(() => b.def.boom()).toThrow(engine.PAUSED_TEXT);
		expect(b.scope.dead && g.scope.dead).toBe(true);
		expect(() => g.def.hi()).toThrow(engine.SandboxReset);
		b.scope.dispose();
		g.scope.dispose();
		await expect(compileBehaviourInGuest(bad)).rejects.toThrow(engine.PAUSED_TEXT);
		const again = await compileBehaviourInGuest(good);
		expect(again.def.hi()).toBe('hi');
		again.scope.dispose();
	});
});

describe('size limits before the engine', () => {
	it('source nested too deep is refused without a new engine', () => {
		let resets = 0;
		const off = engine.onSandboxReset(() => resets++);
		const deep = 'return ' + '['.repeat(400) + ']'.repeat(400) + ';';
		expect(run(deep)).toBe('refused: InternalError: stack overflow');
		expect(renderCustomInGuest((markMadeHere(deep), deep), {}, {})).toEqual({ error: 'stack overflow' });
		expect(run('return ' + '['.repeat(200) + ']'.repeat(200) + '.length;')).toBe(1);
		expect(run(`return ${JSON.stringify('([{'.repeat(400))}.length; // ${'('.repeat(400)}`)).toBe(1200); // text and comments do not count
		expect(engine.nestedTooDeep('f(`https://x.y/${a}`);\n'.repeat(400) + 'const r = /[(]/;\n'.repeat(400))).toBe(false);
		expect(resets).toBe(0);
		off();
	});

	it('a value is written up to 1000 levels, wide values freely', () => {
		let resets = 0;
		const off = engine.onSandboxReset(() => resets++);
		const nest = (k) => `let a = 1; for (let i = 0; i < ${k}; i++) a = [a]; return a;`;
		let v = run(nest(900));
		let d = 0;
		while (Array.isArray(v)) (v = v[0]), d++;
		expect(d).toBe(900);
		expect(run(nest(1100))).toBe('threw InternalError: stack overflow');
		const wide = run(`const s = { q: 1 }; return Array.from({ length: 3000 }, (_, i) => ({ i, s, l: [[i]] }));`);
		expect(wide.length).toBe(3000);
		expect(wide[2999]).toEqual({ i: 2999, s: { q: 1 }, l: [[2999]] });
		expect(resets).toBe(0);
		off();
	});

	it('thrown values keep their words', () => {
		expect(run(`throw new TypeError('no');`)).toBe('threw TypeError: no');
		expect(run(`throw 'text';`)).toBe('threw Error: text');
		expect(run(`throw null;`)).toBe('threw Error: null');
		expect(run(`throw { message: 5 };`)).toBe('threw Error: 5');
		expect(run(`throw {};`)).toBe('threw Error: [object Object]');
		expect(run(`throw { get message() { throw 1; } };`)).toBe('threw Error: [object Object]');
	});
});
