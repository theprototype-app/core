// @ts-nocheck
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';

// The guest heap limit, measured from outside: every WebAssembly memory the engine runs in is recorded here.
// The engine's own tally counts a few bytes per block whatever its size, so it is never asked.
const RealMemory = WebAssembly.Memory;
/** @type {WebAssembly.Memory[]} */
const memories = [];
WebAssembly.Memory = new Proxy(RealMemory, {
	construct(target, args) {
		const memory = new target(...args);
		memories.push(memory);
		return memory;
	}
});
const MB = 1024 * 1024;
const biggest = () => Math.max(...memories.map((m) => m.buffer.byteLength)) / MB;
const current = () => memories[memories.length - 1].buffer.byteLength / MB;

const engine = await import('../../src/lib/sandbox/engine.js');
const { compileInGuest, runValueInGuest, forgetCompiled } = await import('../../src/lib/sandbox/scripts.js');
const { runPanelScriptInGuest } = await import('../../src/lib/sandbox/panels.js');
const { renderCustomInGuest } = await import('../../src/lib/sandbox/hud.js');
const { compileBehaviourInGuest } = await import('../../src/lib/sandbox/behaviours.js');
const { markMadeHere } = await import('../../src/lib/sandbox/madeHere.js');
const { loadSandbox, newForeignGuest, FOREIGN_MEMORY_LIMIT } = engine;

/** mark as written on this device, and give the text back @param {string} code */
const mine = (code) => (markMadeHere(code), code);

let n = 0;
const run = (body, inputs = {}, key = 'mem-' + ++n) => {
	try {
		const bad = compileInGuest(key, 'value', body);
		if (bad === null) return 'loading';
		if (bad) return 'refused: ' + bad;
		return runValueInGuest(key, inputs, 0);
	} catch (e) {
		return 'threw ' + e.name + ': ' + e.message;
	}
};
const BUFFERS = `const a = []; for (;;) a.push(new Uint8Array(1e6));`;
const SMALL = `const a = []; for (;;) a.push({ x: a.length, y: [1, 2, 3] });`;
const TEXT = `let s = 'abcdefgh'; const a = []; for (;;) { s += s.slice(0, 500000); a.push(s + a.length); }`;
const CAUGHT = `const a = []; for (;;) { try { for (;;) a.push(new Uint8Array(1e6)); } catch (e) {} }`;
/** the engine starts at 16 MB; a slot adds its own limit to what is there */
const FOREIGN_MOST = 16 + FOREIGN_MEMORY_LIMIT / MB + 1;
const MAIN_MOST = 16 + 256 + 1;

/** a foreign guest running plain text @param {string} key */
const foreign = (key) => newForeignGuest(key, {}, ['globalThis.__go = (json) => { new Function(JSON.parse(json).v[0])(); };'], key);

beforeAll(async () => void (await loadSandbox()));
beforeEach(async () => {
	for (const s of engine.foreignSlots()) engine.resumeForeign(s.key);
	await loadSandbox();
	forgetCompiled();
});
afterAll(() => void (WebAssembly.Memory = RealMemory));

describe('the guest heap limit holds', () => {
	for (const [what, body] of Object.entries({ buffers: BUFFERS, 'small objects': SMALL, text: TEXT, 'buffers, the error caught': CAUGHT })) {
		it('code made elsewhere: ' + what, async () => {
			memories.splice(0, memories.length - 1);
			const before = current();
			const g = foreign('kit:a');
			// small objects may meet the 250 ms deadline first
			expect(() => g.callEntry('__go', body)).toThrow();
			expect(biggest()).toBeLessThanOrEqual(Math.max(before, 16) + FOREIGN_MEMORY_LIMIT / MB + 1);
			await loadSandbox();
			expect(run('return 1 + 1;')).toBe(2);
		});
		it('code made here: ' + what, async () => {
			memories.splice(0, memories.length - 1);
			run(body + '\n// here ' + what);
			expect(biggest()).toBeLessThanOrEqual(MAIN_MOST);
			await loadSandbox();
			expect(run('return 1 + 1;')).toBe(2);
		});
	}

	it('the memory is given back: a new engine, at its first size', async () => {
		run(BUFFERS + '// back');
		await loadSandbox();
		expect(current()).toBeLessThan(20);
	});

	it('what is kept between calls counts too', async () => {
		memories.splice(0, memories.length - 1);
		const g = foreign('kit:b');
		let error = null;
		for (let i = 0; i < 400 && !error; i++) {
			try {
				g.callEntry('__go', '(globalThis.keep ??= []).push(new Uint8Array(1e6));');
			} catch (e) {
				error = e;
			}
		}
		expect(error?.name).toBe('SandboxPaused');
		expect(biggest()).toBeLessThanOrEqual(FOREIGN_MOST);
	});

	it('every slot at its limit together stays under the whole', async () => {
		memories.splice(0, memories.length - 1);
		let slots = 0;
		for (const { key } of [...engine.foreignSlots(), ...Array.from({ length: 9 }, (_v, i) => ({ key: 'kit:many' + i }))]) {
			const g = foreign(key);
			if (g) slots++;
			for (let k = 0; g && k < 15; k++) g.callEntry('__go', '(globalThis.keep ??= []).push(new Uint8Array(1e6));');
		}
		expect(slots).toBeGreaterThan(5);
		expect(memories.length).toBe(1);
		expect(biggest()).toBeLessThanOrEqual(16 + 256 + 8 * (FOREIGN_MEMORY_LIMIT / MB));
	});
});

describe('who is stopped', () => {
	it('the slot that filled its memory is paused, with the reason; the others run', async () => {
		const seen = [];
		const off = engine.onForeignPaused((s) => seen.push(s));
		const other = foreign('kit:a');
		expect(other.callEntry('__go', 'return 1;')).toBe(undefined);
		const g = foreign('kit:b');
		expect(() => g.callEntry('__go', BUFFERS)).toThrow('kit:b');
		off();
		expect(seen.map((s) => s.key)).toEqual(['kit:b']);
		expect(seen[0].text).toContain('too much memory');
		await loadSandbox();
		expect(() => foreign('kit:b').callEntry('__go', 'return 1;')).toThrow('too much memory');
		expect(foreign('kit:a').callEntry('__go', 'return 1;')).toBe(undefined);
		expect(run('return 5;')).toBe(5);
		engine.resumeForeign('kit:b');
		expect(foreign('kit:b').callEntry('__go', 'return 1;')).toBe(undefined);
	});

	it('code made here is stopped at the first time and says why; changed code runs', async () => {
		const body = BUFFERS + '// first';
		expect(run(body)).toContain('too much memory');
		await loadSandbox();
		expect(run(body)).toContain('too much memory');
		expect(run('return 7; // changed')).toBe(7);
	});

	it('the code that took the memory is stopped, not the one that asked last', async () => {
		const eater = mine(`const keep = []; for (let i = 0; i < 235; i++) keep.push(new Uint8Array(1e6)); globalThis.keep = keep; export default behaviour({ start() {} });`);
		expect((await compileBehaviourInGuest(eater)).def).toBeTruthy();
		const small = 'const a = []; for (let i = 0; i < 40; i++) a.push(new Uint8Array(1e6)); return a.length;';
		run(small); // past the limit here
		await loadSandbox();
		expect(run(small)).toBe(40);
		await expect(compileBehaviourInGuest(eater)).rejects.toThrow('too much memory');
	});

	it('code made elsewhere pays for what it has code made here take', async () => {
		const g = foreign('kit:b');
		const helper = 'const a = []; for (;;) a.push(new Uint8Array(1e6)); // helper';
		const caller = newForeignGuest('kit:b', { help: () => run(helper) }, ["globalThis.__go = () => { __bridge.call('help'); };"], 'kit:b');
		expect(() => caller.callEntry('__go')).toThrow();
		await loadSandbox();
		expect(() => foreign('kit:b').callEntry('__go', 'return 1;')).toThrow('too much memory');
		expect(engine.codeStopped(helper)).toBe(false);
		expect(g.disposed).toBe(true);
	});
});

describe('every user of the sandbox', () => {
	const after = async () => {
		await loadSandbox();
		expect(biggest()).toBeLessThanOrEqual(MAIN_MOST);
		expect(current()).toBeLessThan(20);
		expect(run('return 3;')).toBe(3);
	};
	beforeEach(() => void memories.splice(0, memories.length - 1));

	it('a panel script', async () => {
		const readers = { find: () => null, selected: () => [] };
		const out = runPanelScriptInGuest(BUFFERS + '// panel', { type: 'press' }, {}, 1, readers, 10);
		expect(out.error).toContain('too much memory');
		await after();
	});
	it('a behaviour', async () => {
		await expect(compileBehaviourInGuest(mine(BUFFERS + '\nexport default {};'))).rejects.toThrow('too much memory');
		await after();
	});
	it('a behaviour made elsewhere', async () => {
		await expect(compileBehaviourInGuest(BUFFERS + '\nexport default { /* elsewhere */ };')).rejects.toThrow('too much memory');
		await after();
	});
	it('a HUD element', async () => {
		try {
			renderCustomInGuest(mine(BUFFERS + '// hud'), {}, {});
		} catch {
			/* the element shows its error */
		}
		await after();
	});
});

describe('honest code', () => {
	it('one buffer larger than the limit is an ordinary error, the engine stays', async () => {
		const before = memories.length;
		expect(run('try { return new Uint8Array(4e8).length; } catch (e) { return e.message; }')).toBe('out of memory');
		expect(memories.length).toBe(before);
	});
	it('large buffers that are let go can be made for ever', async () => {
		const before = memories.length;
		for (let i = 0; i < 300; i++) expect(run('return new Uint8Array(2e7 + inputs.i).length > 0;', { i }, 'churn')).toBe(true);
		expect(memories.length).toBe(before);
		expect(current()).toBeLessThan(80);
	});
	it('many behaviour files fit', async () => {
		const before = memories.length;
		for (let i = 0; i < 250; i++) await compileBehaviourInGuest(`export default behaviour({ /* file ${i} */ start() {} });`);
		expect(memories.length).toBe(before);
	});
});
