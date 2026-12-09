// reference-consent-dispatch (1.92, 110-int): THE CONFIRM RELAY'S DISPATCH HOP. peerHandler loads confirmGate.js lazily for
// agentconfirmreq / agentconfirmans. Every message used to go through import(...).then: on a slow page (headless Deck,
// ~850 ms frames) that hop took 5.2-5.5 s per message on both tabs, longer than gateOwner's 3 s quick window, so the holder's
// kept No (or "All my shared references") came back after the asker's call had already answered pending. The module is now
// kept once loaded: the first message loads it, every later one is handed to it in the same task. No rule, kind, wording or
// window changes.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { lazyOnce } from '../../src/lib/lazyOnce.js';

describe('lazyOnce: a lazy module, kept once loaded', () => {
	it('the first message waits for the load; the second is handed over in the same task, with no import hop', async () => {
		let loads = 0;
		const mod = { seen: /** @type {string[]} */ ([]) };
		const run = lazyOnce(async () => {
			loads++;
			return mod;
		});
		run((m) => m.seen.push('first'));
		expect(mod.seen).toEqual([]); // the load is still on its way
		await new Promise((r) => setTimeout(r, 0));
		expect(mod.seen).toEqual(['first']);
		run((m) => m.seen.push('second'));
		expect(mod.seen).toEqual(['first', 'second']); // synchronous: no promise, no task in between
		expect(loads).toBe(1);
	});

	it('messages that arrive while it loads keep their order, and the module loads once', async () => {
		let loads = 0;
		const seen = /** @type {number[]} */ ([]);
		const run = lazyOnce(async () => {
			loads++;
			return {};
		});
		for (const n of [1, 2, 3]) run(() => seen.push(n));
		await new Promise((r) => setTimeout(r, 0));
		run(() => seen.push(4));
		expect(seen).toEqual([1, 2, 3, 4]);
		expect(loads).toBe(1);
	});

	it('a failed load is swallowed (as before) and the next message tries again', async () => {
		let tries = 0;
		const seen = /** @type {string[]} */ ([]);
		const run = lazyOnce(async () => {
			if (++tries === 1) throw new Error('chunk failed');
			return {};
		});
		run(() => seen.push('lost'));
		await new Promise((r) => setTimeout(r, 0));
		run(() => seen.push('second'));
		await new Promise((r) => setTimeout(r, 0));
		expect(seen).toEqual(['second']);
		expect(tries).toBe(2);
	});

	it('a handler that throws does not unload the module', async () => {
		let loads = 0;
		const seen = /** @type {string[]} */ ([]);
		const run = lazyOnce(async () => {
			loads++;
			return {};
		});
		run(() => seen.push('loaded'));
		await new Promise((r) => setTimeout(r, 0));
		expect(() =>
			run(() => {
				throw new Error('bad message');
			})
		).toThrow('bad message'); // peerHandler's dispatch try/catch counts it, as for any other type
		run(() => seen.push('after'));
		expect(seen).toEqual(['loaded', 'after']);
		expect(loads).toBe(1);
	});
});

describe('peerHandler routes the confirm relay through it', () => {
	const src = readFileSync(new URL('../../src/lib/peerHandler.svelte.js', import.meta.url), 'utf8');
	it('agentconfirmreq / agentconfirmans go to the kept confirmGate module, never a fresh import per message', () => {
		const at = src.indexOf('\tagentconfirmreq(self, conn, data, dispatch) {');
		expect(at).toBeGreaterThan(0);
		const branch = src.slice(at, src.indexOf('\n\t},', at));
		expect(src).toContain('\tagentconfirmans(self, conn, data, dispatch) {\n\t\tAPPLY.agentconfirmreq(self, conn, data, dispatch);\n\t},');
		expect(branch).toMatch(/confirmRelay\(\s*\(m\)\s*=>\s*m\.handleConfirmRelay\(from, data\)\s*\)/);
		expect(branch).not.toMatch(/import\(/);
		expect(src).toMatch(/const confirmRelay = lazyOnce\(\(\) => import\('\$lib\/agent\/confirmGate\.js'\)\)/);
	});
});
