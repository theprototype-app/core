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

// These rows are about memory. Filling it takes a good part of an entry's 250 ms, and more than that on a loaded machine,
// where the time limit would stop the code first: the clock runs at a fortieth of its speed here (sandboxTime.test.js has
// the time limit)
const clock = performance.now.bind(performance);
performance.now = () => clock() / 40;

const engine = await import('../../src/lib/sandbox/engine.js');
const { compileInGuest, runValueInGuest, forgetCompiled } = await import('../../src/lib/sandbox/scripts.js');
const { runPanelScriptInGuest } = await import('../../src/lib/sandbox/panels.js');
const { renderCustomInGuest } = await import('../../src/lib/sandbox/hud.js');
const { compileBehaviourInGuest } = await import('../../src/lib/sandbox/behaviours.js');
const { markMadeHere } = await import('../../src/lib/sandbox/madeHere.js');
const { loadSandbox, newForeignGuest, foreignSlot, foreignSettled, FOREIGN_MEMORY_LIMIT } = engine;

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

const GO = 'globalThis.__go = (json) => { new Function(JSON.parse(json).v[0])(); };';
/** a foreign guest running plain text, once the slot's engine is there @param {string} key @param {any} [ops] @param {string} [prelude] */
async function foreign(key, ops = {}, prelude = GO) {
	await loadSandbox();
	await nextTask();
	foreignSlot(key, key);
	await foreignSettled();
	return newForeignGuest(key, ops, [prelude], key);
}
/** foreign code has one entry's time per task: what needs more goes on in the next one */
const nextTask = () => new Promise((done) => setTimeout(done));
const KEEP = '(globalThis.keep ??= []).push(new Uint8Array(1e6));';

beforeAll(async () => void (await loadSandbox()));
beforeEach(async () => {
	for (const s of engine.foreignSlots()) engine.resumeForeign(s.key);
	await loadSandbox();
	forgetCompiled();
});
afterAll(() => {
	WebAssembly.Memory = RealMemory;
	performance.now = clock;
});

describe('the guest heap limit holds', () => {
	for (const [what, body] of Object.entries({ buffers: BUFFERS, 'small objects': SMALL, text: TEXT, 'buffers, the error caught': CAUGHT })) {
		it('code made elsewhere: ' + what, async () => {
			memories.length = 0;
			engine.resumeForeign('kit:a');
			const g = await foreign('kit:a');
			// small objects may meet the 250 ms deadline first
			expect(() => g.callEntry('__go', body)).toThrow();
			expect(biggest()).toBeLessThanOrEqual(FOREIGN_MOST);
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
		memories.length = 0;
		const g = await foreign('kit:b');
		let error = null;
		for (let i = 0; i < 400 && !error; i++) {
			try {
				g.callEntry('__go', KEEP);
			} catch (e) {
				error = e;
			}
		}
		expect(error?.name).toBe('SandboxPaused');
		expect(biggest()).toBeLessThanOrEqual(FOREIGN_MOST);
	});

	it('slots do not share memory: what one lets go no other can take, and none pays for another', async () => {
		const churn = await foreign('kit:churn');
		const hoard = await foreign('kit:hoard');
		const here = memories.length;
		let held = 0;
		let error = null;
		for (let i = 0; i < 12; i++) {
			await nextTask();
			churn.callEntry('__go', 'const a = []; for (let i = 0; i < 20; i++) a.push(new Uint8Array(1e6));');
			expect(run('const a = []; for (let i = 0; i < 60; i++) a.push(new Uint8Array(1e6)); return a.length;', {}, 'honest')).toBe(60);
			for (let k = 0; k < 10 && !error; k++) {
				try {
					hoard.callEntry('__go', KEEP);
					held++;
				} catch (e) {
					error = e;
				}
			}
		}
		expect(error?.message).toContain('too much memory');
		expect(held).toBeLessThan(FOREIGN_MOST);
		expect(memories.length).toBe(here); // no other engine was replaced
		expect(churn.disposed).toBe(false);
	});

	it('a slot may hold what its limit says, also beside a full engine of the code made here', async () => {
		const full = await compileBehaviourInGuest(mine(`const keep = []; for (let i = 0; i < 200; i++) keep.push(new Uint8Array(1e6)); globalThis.keep = keep; export default behaviour({ start() {} });`));
		for (const key of ['kit:x', 'kit:y', 'kit:z']) {
			const g = await foreign(key);
			for (let k = 0; k < 28; k++) g.callEntry('__go', KEEP);
			expect(g.disposed).toBe(false);
			g.dispose();
		}
		full.scope.dispose();
	});

	it('an argument that does not fit ends the engine before it is written', async () => {
		const g = await foreign('kit:z', {}, 'globalThis.__go = () => {}; globalThis.__fill = () => { globalThis.keep = []; for (let i = 0; i < 25; i++) keep.push(new Uint8Array(1e6)); };');
		g.callEntry('__fill');
		const own = memories.findLast((m) => m.buffer.byteLength > 30 * MB && m.buffer.byteLength <= FOREIGN_MOST * MB);
		const low = Buffer.from(own.buffer.slice(0, 4096));
		expect(() => g.callEntry('__go', 'A'.repeat(3e7))).toThrow('too much memory');
		expect(Buffer.from(own.buffer, 0, 4096).equals(low)).toBe(true);
	});
});

describe('who is stopped', () => {
	it('the slot that filled its memory is paused, with the reason; the others run', async () => {
		const seen = [];
		const off = engine.onForeignPaused((s) => seen.push(s));
		const other = await foreign('kit:a');
		expect(other.callEntry('__go', 'return 1;')).toBe(undefined);
		const g = await foreign('kit:b');
		expect(() => g.callEntry('__go', BUFFERS)).toThrow('kit:b');
		off();
		expect(seen.map((s) => s.key)).toEqual(['kit:b']);
		expect(seen[0].text).toContain('too much memory');
		await loadSandbox();
		await expect(foreign('kit:b')).rejects.toThrow('too much memory');
		expect((await foreign('kit:a')).callEntry('__go', 'return 1;')).toBe(undefined);
		expect(run('return 5;')).toBe(5);
		engine.resumeForeign('kit:b');
		expect((await foreign('kit:b')).callEntry('__go', 'return 1;')).toBe(undefined);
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
		const helper = 'const a = []; for (;;) a.push(new Uint8Array(1e6)); // helper';
		const caller = await foreign('kit:y', { help: () => run(helper) }, "globalThis.__go = () => { __bridge.call('help'); };");
		caller.callEntry('__go');
		await loadSandbox();
		expect(() => caller.callEntry('__go')).toThrow('too much memory');
		expect(engine.codeStopped(helper)).toBe(false);
	});
});

describe('data from one slot to another', () => {
	it('a text too large for one call is refused with an ordinary error; the receiver is not stopped', async () => {
		const receiver = await foreign('kit:x', {}, 'globalThis.__take = (json) => { globalThis.got = json.length; }; globalThis.__got = () => __bridge.encode(globalThis.got);');
		const sender = await foreign('kit:churn', { send: (text) => (receiver.callEntry('__take', text), 1) }, "globalThis.__send = (json) => { __bridge.call('send', 'x'.repeat(JSON.parse(json).v[0])); };");
		sender.callEntry('__send', 1000);
		expect(receiver.callEntry('__got')).toBeGreaterThan(1000);
		await nextTask();
		expect(() => sender.callEntry('__send', 9e6)).toThrow('too much data for one call');
		await nextTask();
		expect(receiver.callEntry('__got')).toBeLessThan(2000);
		expect(receiver.disposed || sender.disposed).toBe(false);
		receiver.callEntry('__take', 'x'.repeat(3e6)); // the app itself may pass more
		receiver.dispose();
		sender.dispose();
	});

	it('what code made elsewhere RETURNS is held to the same size: the app hands it on to other code', async () => {
		const g = await foreign('kit:x', {}, "globalThis.__big = (json) => __bridge.encode('x'.repeat(JSON.parse(json).v[0])); globalThis.__raw = (n) => 'x'.repeat(Number(n));");
		expect(g.callEntry('__big', 1000)).toHaveLength(1000);
		expect(() => g.callEntry('__big', 3e6)).toThrow('too much data for one call');
		expect(() => g.callRaw('__raw', ['3000000'])).toThrow('too much data for one call');
		expect(g.callRaw('__raw', ['2000'])).toHaveLength(2000);
		expect(g.disposed).toBe(false);
		// the code made here answers to the app alone
		const home = engine.newGuest({}, ["globalThis.__big = (json) => __bridge.encode('x'.repeat(JSON.parse(json).v[0]));"]);
		expect(home.callEntry('__big', 3e6)).toHaveLength(3e6);
		home.dispose();
		g.dispose();
	});

	it('foreign code that fills the engine of the code made here is stopped, not the honest text that holds most', async () => {
		const honest = mine(`const keep = []; for (let i = 0; i < 200; i++) keep.push(new Uint8Array(1e6)); globalThis.keep = keep; export default behaviour({ start() {} });`);
		await compileBehaviourInGuest(honest);
		const store = engine.newGuest({}, ['globalThis.__take = (json) => { (globalThis.all ??= []).push(new Uint8Array(1e6)); };']);
		const g = await foreign('kit:churn', { send: () => (store.callEntry('__take', 1), 1) }, "globalThis.__go = () => { for (;;) __bridge.call('send'); };");
		try {
			g.callEntry('__go');
		} catch {
			/* its call into the ended engine */
		}
		await loadSandbox();
		expect(engine.foreignSlots().find((s) => s.key === 'kit:churn').paused).toBe(true);
		const again = await compileBehaviourInGuest(honest);
		expect(again.def).toBeTruthy();
		again.scope.dispose();
		let resets = 0;
		const off = engine.onSandboxReset(() => resets++);
		engine.resumeForeign('kit:churn');
		off();
		expect(resets).toBe(1); // what could not start while it was paused is built now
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
		expect(biggest()).toBeLessThanOrEqual(FOREIGN_MOST);
		expect(run('return 3;')).toBe(3);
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
	it('garbage in reference cycles is found before the memory is full', async () => {
		const g = await foreign('kit:x');
		for (let i = 0; i < 1500; i++) g.callEntry('__go', 'const a = { b: new Uint8Array(1e5) }; a.self = a;');
		expect(g.disposed).toBe(false);
		g.dispose();
	});
	it('contexts that held much and are thrown away leave room for the next', async () => {
		for (let i = 0; i < 100; i++) {
			const g = await foreign('kit:x');
			g.callEntry('__go', 'globalThis.x = new Uint8Array(1e6);');
			g.dispose();
		}
		expect((await foreign('kit:x')).disposed).toBe(false);
	});
	it('many behaviour files fit', async () => {
		const before = memories.length;
		for (let i = 0; i < 250; i++) await compileBehaviourInGuest(mine(`export default behaviour({ /* file ${i} */ start() {} });`));
		expect(memories.length).toBe(before);
	});
});
