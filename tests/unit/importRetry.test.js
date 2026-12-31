// @ts-nocheck -- fixture test: stubbed modules and loose mocks
// 54i (fix-batch-3 aa): a lazy chunk that fails to load is retried ONCE, then one "A new version
// is ready – Reload" toast — and the splice into vite's preload helper still matches this vite.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { buildReport, CHUNK_LOAD_MSG } from '../../src/lib/errorReportCore.js';

const require = createRequire(import.meta.url);
const { addImportRetry, HELPER_ID, ANCHOR, CSS_ANCHOR } = require('../../scripts/import-retry.cjs');

const toasts = [];
const dismissed = [];
const history = [];
vi.mock('../../src/stores/appStore.js', () => ({ showInfoToast: (...a) => toasts.push(a), dismissToastById: (id) => dismissed.push(id), pushNotification: (...a) => history.push(a) }));
const chunk = await import('../../src/lib/chunkReload.js');

const FAIL = () => new TypeError('Failed to fetch dynamically imported module: https://theprototype.app/_app/immutable/chunks/cm70kyiT.js');

describe('the vite preload helper splice', () => {
	it('matches the installed vite (a vite upgrade that moves it fails here)', () => {
		const src = readFileSync(new URL('../../node_modules/vite/dist/node/chunks/node.js', import.meta.url), 'utf8');
		expect(ANCHOR.test(src)).toBe(true);
		expect(CSS_ANCHOR.test(src)).toBe(true);
	});

	it('routes a failure through the retry, then vite’s own handler', async () => {
		const helper = 'function f(baseModule, handlePreloadError) { const res = null; for (const item of res || []) { if (item.status !== "rejected") continue; handlePreloadError(item.reason); } return baseModule().catch(handlePreloadError); }';
		const res = addImportRetry(helper, HELPER_ID);
		expect(res.matched).toBe(true);
		expect(addImportRetry(helper, '/src/x.js')).toBeNull();
		const f = new Function('return ' + res.code)();
		let calls = 0;
		const base = () => (++calls === 1 ? Promise.reject(FAIL()) : Promise.resolve('module'));
		globalThis.__tpImportRetry = (load) => load();
		await expect(f(base, (e) => { throw e; })).resolves.toBe('module');
		expect(calls).toBe(2);
		delete globalThis.__tpImportRetry;
		calls = 0;
		await expect(f(base, () => 'handled')).resolves.toBe('handled');
		expect(calls).toBe(1);
	});
});

describe('a stylesheet that fails to load (vite’s own helper, spliced)', () => {
	/** vite's helper out of the installed package, with a page whose stylesheet requests answer as `answers` says */
	function helper(answers) {
		const src = readFileSync(new URL('../../node_modules/vite/dist/node/chunks/node.js', import.meta.url), 'utf8');
		const cut = (from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));
		const code = addImportRetry(cut('function preload(baseModule', 'function getPreloadCode('), HELPER_ID).code;
		const once = cut('function preloadOnce(', 'function preload(baseModule');
		const asked = [];
		const doc = {
			getElementsByTagName: () => [],
			querySelector: () => null,
			createElement: () => {
				const on = {};
				return { on, setAttribute() {}, addEventListener: (type, fn) => (on[type] = fn), removeEventListener() {}, replaceWith: (link) => doc.head.appendChild(link) };
			},
			head: {
				appendChild(link) {
					link.isConnected = true;
					asked.push(link.href);
					const type = answers.shift() ? 'load' : 'error';
					queueMicrotask(() => link.on[type]({ type }));
				}
			}
		};
		const events = [];
		const run = new Function(
			'document', 'window', 'Event',
			`const scriptRel = 'modulepreload', seen = {}, failedCssLinks = {}, assetsURL = (d) => 'https://x.test/' + d, isCssPreloadUrl = (u) => u.pathname.endsWith('.css');
			${once} ${code.replaceAll('𝐢𝐦𝐩𝐨𝐫𝐭', 'import').replaceAll('import.meta', '({ url: "https://x.test/" })').replaceAll('__VITE_IS_MODERN__', 'true')} return preload;`
		)(doc, { dispatchEvent: (e) => events.push(e) }, class { constructor(type) { this.type = type; } });
		return { run, asked, events };
	}
	beforeEach(() => {
		globalThis.__tpImportRetry = (load) => load();
	});
	afterEach(() => {
		delete globalThis.__tpImportRetry;
	});

	it('is asked for once more, and then the part loads', async () => {
		const { run, asked, events } = helper([false, true]);
		await expect(run(() => Promise.resolve('module'), ['a.css'])).resolves.toBe('module');
		expect(asked).toEqual(['https://x.test/a.css', 'https://x.test/a.css']);
		expect(events).toEqual([]);
	});

	it('one retry only: a file that is gone reaches vite’s handler and the caller', async () => {
		const { run, asked, events } = helper([false, false, true]);
		const base = vi.fn();
		await expect(run(base, ['a.css'])).rejects.toThrow('Unable to preload CSS');
		expect(asked.length).toBe(2);
		expect(events.map((e) => e.type)).toEqual(['vite:preloadError']);
		expect(base).not.toHaveBeenCalled();
	});
});

describe('retryImport', () => {
	beforeEach(() => vi.useFakeTimers());

	it('a dropped fetch is retried once and recovers, with no notice', async () => {
		let n = 0;
		const p = chunk.retryImport(() => (++n, Promise.resolve('ok')), FAIL());
		await vi.advanceTimersByTimeAsync(chunk.RETRY_MS);
		await expect(p).resolves.toBe('ok');
		expect(n).toBe(1);
		expect(toasts.length).toBe(0);
	});

	it('a module that threw while evaluating is not retried', async () => {
		const load = vi.fn();
		await expect(chunk.retryImport(load, new Error('boom'))).rejects.toThrow('boom');
		expect(load).not.toHaveBeenCalled();
	});

	it('without a network nothing says "a new version": the file is not gone', async () => {
		vi.stubGlobal('navigator', { onLine: false });
		chunk.noteStaleCode();
		vi.unstubAllGlobals();
		expect(toasts.length).toBe(0);
		expect(chunk.reloadPromptShown()).toBe(false);
	});

	it('a chunk that is gone: one retry, then ONE sticky Reload toast however often it happens', async () => {
		const load = vi.fn(() => Promise.reject(FAIL()));
		const p1 = chunk.retryImport(load, FAIL());
		p1.catch(() => {});
		await vi.advanceTimersByTimeAsync(chunk.RETRY_MS);
		await expect(p1).rejects.toThrow(/dynamically imported module/);
		const p2 = chunk.retryImport(load, FAIL());
		p2.catch(() => {});
		await vi.advanceTimersByTimeAsync(chunk.RETRY_MS);
		await expect(p2).rejects.toThrow();
		expect(load).toHaveBeenCalledTimes(2);
		expect(toasts.length).toBe(1);
		// 110: a STICKY card under its own id (showInfoToast never times out), not a 15 s action toast
		const [id, message, actions] = toasts[0];
		expect(id).toBe(chunk.STALE_TOAST_ID);
		expect(message).toMatch(/^A new version is ready – Reload/);
		expect(actions.map((a) => a.label)).toEqual(['Reload']);
		// play-reload-card: Play hides every toast, so the same card is queued for PlayNotices (opts.play) -- once
		expect(toasts[0][5]).toEqual({ play: 'refresh-cw' });
		expect(history.map((a) => a[0])).toEqual([message]);
		// 80a-fix4-ui aa: one deploy, ONE reload prompt — the notice takes the update card's place, and a later
		// update check sees the prompt is up
		expect(dismissed).toEqual([chunk.UPDATE_TOAST_ID]);
		expect(chunk.reloadPromptShown()).toBe(true);
	});

	it('the update check stands down once the notice is up (source)', () => {
		const src = readFileSync(new URL('../../src/lib/updateCheck.js', import.meta.url), 'utf8');
		expect(src).toMatch(/if \(reloadPromptShown\(\)\) return;\s*showToastById\(UPDATE_TOAST_ID/);
	});
});

describe('error reports', () => {
	it('every chunk failure files under one signature', () => {
		const ctx = { origin: 'https://theprototype.app', release: '1.54.3', build: 'abc', device: 'phone', browser: 'chrome 140', os: 'android 15', gpu: 'webgl2', area: 'edit', env: 'prod' };
		const a = buildReport({ kind: 'rejection', message: FAIL().message }, ctx);
		const b = buildReport({ kind: 'rejection', message: 'Failed to fetch dynamically imported module: https://theprototype.app/_app/immutable/nodes/2.Xy.js', stack: 'TypeError\n    at x (https://theprototype.app/_app/immutable/chunks/a.js:1:2)' }, ctx);
		expect(a?.msg).toBe(CHUNK_LOAD_MSG);
		expect(b?.sig).toBe(a?.sig);
	});
});
