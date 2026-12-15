// @ts-nocheck
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { get } from 'svelte/store';

// claude:9 on #822 (boot-diet-191): a remote's UV-paint stroke loads uvEditor on its first message; if that load
// fails, the stroke is counted as a wire error (never a silent catch), so a peer whose strokes never land is visible.
vi.mock('../../src/stores/appStore', () => ({ showToast: () => {} }));
vi.mock('../../src/lib/diagnostics', () => ({ log: () => {}, registerDiagnosticsSection: () => {} }));
const { noteWireError, wireErrorCount, clearWireErrors } = await import('../../src/lib/wireErrors.js');

const src = readFileSync(new URL('../../src/lib/peerHandler.svelte.js', import.meta.url), 'utf8');

describe('a failed uvEditor load on a remote stroke is a wire error', () => {
	it('the uvpaint branch catches into noteWireError, not an empty catch', () => {
		// uv-peer-latency: the branch goes through uvEditorLazy (kept once loaded) with noteWireError as its `fail`
		expect(src).toMatch(/const uvEditorLazy = lazyOnce\(\(\) => import\('\$lib\/uvEditor'\)\)/);
		const line = src.split('\n').find((l) => l.includes('uvEditorLazy((m) =>'));
		expect(line).toBeTruthy();
		expect(line).toMatch(/, \(e\) => noteWireError\(conn\.peer, 'lazy:' \+ kind, e\)\);/);
		// no per-message import(...).then left for uvpaint: that re-import cost 1.2-2.0 s per segment on a busy peer
		expect(src.split('\n').filter((l) => l.includes("import('$lib/uvEditor').then"))).toEqual([]);
	});
	it('each failed stroke message counts once', () => {
		clearWireErrors();
		const before = get(wireErrorCount);
		noteWireError('peer-a', 'lazy:uvpaint', new Error('Failed to fetch dynamically imported module'), { quiet: true });
		noteWireError('peer-a', 'lazy:uvpaintend', new Error('Failed to fetch dynamically imported module'), { quiet: true });
		expect(get(wireErrorCount) - before).toBe(2);
	});
});

// uv-peer-latency: the kept module is handed to later messages in the SAME task; failures still reach `fail`
describe('lazyOnce with a fail handler', async () => {
	const { lazyOnce } = await import('../../src/lib/lazyOnce.js');
	it('after the first load, a message is applied synchronously and in order', async () => {
		const seen = [];
		const run = lazyOnce(() => Promise.resolve({ apply: (x) => seen.push(x) }));
		run((m) => m.apply(1), () => {});
		run((m) => m.apply(2), () => {});
		expect(seen).toEqual([]);
		await new Promise((r) => setTimeout(r, 0));
		expect(seen).toEqual([1, 2]);
		run((m) => m.apply(3), () => {});
		expect(seen).toEqual([1, 2, 3]);
	});
	it('a failed load reaches fail once per message, and the next message loads again', async () => {
		let calls = 0;
		const fails = [];
		const run = lazyOnce(() => (++calls === 1 ? Promise.reject(new Error('Failed to fetch')) : Promise.resolve({ ok: 1 })));
		run(() => {}, (e) => fails.push(String(e)));
		run(() => {}, (e) => fails.push(String(e)));
		await new Promise((r) => setTimeout(r, 0));
		expect(fails.length).toBe(2);
		const got = [];
		run((m) => got.push(m.ok), (e) => fails.push(String(e)));
		await new Promise((r) => setTimeout(r, 0));
		expect(got).toEqual([1]);
		expect(calls).toBe(2);
	});
	it('a use that throws or rejects on the kept path reaches fail', async () => {
		const fails = [];
		const run = lazyOnce(() => Promise.resolve({}));
		run(() => {}, () => {});
		await new Promise((r) => setTimeout(r, 0));
		run(() => { throw new Error('sync'); }, (e) => fails.push(e.message));
		run(() => Promise.reject(new Error('async')), (e) => fails.push(e.message));
		await new Promise((r) => setTimeout(r, 0));
		expect(fails).toEqual(['sync', 'async']);
	});
});
