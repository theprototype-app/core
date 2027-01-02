// 102-boot-diet-3 (Q3 = b) — the idle prefetch of the five dock editors: WHEN it may run (the link), and that a
// failure is SILENT (chunkReload.quietly keeps the "A new version is ready" notice for loads the person asked for).
// The page-level rows (after the load event, nothing fetched during boot, Save-Data / 2G skip, blocked chunks then a
// working first open) are tests/e2e/dock-on-demand section 2.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';

/** @type {any[]} */
const toasts = [];
vi.mock('../../src/stores/appStore.js', () => ({
	// 110: the stale-code notice is a sticky card (showInfoToast: id, text, actions) plus a history line
	showInfoToast: (/** @type {any} */ _id, /** @type {any} */ t) => toasts.push(t),
	pushNotification: () => {},
	dismissToastById: () => {}
}));
vi.mock('../../src/lib/playMode.js', async () => ({ embedMode: (await import('svelte/store')).writable(false) }));
/** what the writer's load answers: the class, or null for a lost file @type {any} */
let writer = null;
const loadGltfWriter = vi.fn(async () => writer);
vi.mock('../../src/lib/gltfWriter.js', () => ({ loadGltfWriter: () => loadGltfWriter() }));
vi.mock('../../src/lib/lazyPanels.js', () => ({ LOADERS: new Proxy({}, { get: () => async () => ({}) }) }));
vi.mock('../../src/lib/objectMenuLazy.js', () => ({ loadObjectMenu: async () => ({}) }));
const { embedMode } = await import('../../src/lib/playMode.js');
const { prefetchAllowed, prefetchDockPanels, prefetchState, PREFETCH_KEYS } = await import('../../src/lib/panelPrefetch.js');
const chunk = await import('../../src/lib/chunkReload.js');

describe('prefetchAllowed', () => {
	it('runs when the browser says nothing about the link', () => {
		expect(prefetchAllowed(undefined)).toBe(true);
		expect(prefetchAllowed(null)).toBe(true);
		expect(prefetchAllowed({})).toBe(true);
		expect(prefetchAllowed({ effectiveType: '4g' })).toBe(true);
		expect(prefetchAllowed({ effectiveType: '3g', saveData: false })).toBe(true);
	});
	it('stands down on Save-Data and on a 2G-class link', () => {
		expect(prefetchAllowed({ saveData: true, effectiveType: '4g' })).toBe(false);
		expect(prefetchAllowed({ effectiveType: '2g' })).toBe(false);
		expect(prefetchAllowed({ effectiveType: 'slow-2g' })).toBe(false);
	});
	it('covers exactly the five dock editors', () => {
		expect([...PREFETCH_KEYS].sort()).toEqual(['animation', 'hud', 'shader', 'timeline', 'uv']);
	});
});

describe('quietly', () => {
	it('a chunk failure inside a background load says nothing; a later one does', async () => {
		const fail = () =>
			Promise.reject(new Error('Failed to fetch dynamically imported module: /x.js'));
		await expect(
			chunk.quietly(() => fail().catch((e) => (chunk.noteStaleCode(), Promise.reject(e))))
		).rejects.toThrow();
		expect(toasts.length).toBe(0);
		expect(chunk.reloadPromptShown()).toBe(false);
		chunk.noteStaleCode(); // a load the person asked for
		expect(toasts.length).toBe(1);
	});
});

describe('a silent load in flight beside one a person waits for', () => {
	const gone = () => new TypeError('Failed to fetch dynamically imported module: /y.js');
	/** the build's import seam, without its wait: the second try fails too @param {any} c */
	const lost = (c) => Promise.reject(gone()).catch((e) => (c.noteStaleCode(), Promise.reject(e)));
	/** a fresh page with a silent load that is still on its way */
	const page = async () => {
		vi.resetModules();
		const c = await import('../../src/lib/chunkReload.js');
		toasts.length = 0;
		let done = () => {};
		const quiet = c.quietly(() => new Promise((r) => (done = () => r(undefined))));
		return { c, end: () => (done(), quiet) };
	};
	it('a part a person opens says that its file is gone', async () => {
		const { c, end } = await page();
		await expect(c.loadPart(() => lost(c))).rejects.toThrow();
		expect(toasts.length).toBe(1);
		await end();
	});
	it('a silent part still says nothing', async () => {
		const { c, end } = await page();
		await expect(c.loadPart(() => lost(c), { silent: true })).rejects.toThrow();
		expect(toasts.length).toBe(0);
		await end();
	});
	it('a part that throws by itself is no missing file', async () => {
		const { c, end } = await page();
		await expect(c.loadPart(() => Promise.reject(new Error('a fault in the part')))).rejects.toThrow();
		expect(toasts.length).toBe(0);
		await end();
	});
	it('the play page says it for its loading screen, and lets the game go first', () => {
		const src = readFileSync(new URL('../../src/lib/play/playBoot.js', import.meta.url), 'utf8');
		expect(src).toMatch(/startLoadScreen\(\)\)\.catch\(\(err\) => \{\s*releaseLoad\(\);\s*noteLostPart\(err\);/);
	});
});

describe('the glTF writer', () => {
	/** @param {any} [connection] */
	const run = async (connection) => {
		Object.assign(prefetchState, { done: [], failed: [], skipped: null });
		loadGltfWriter.mockClear();
		vi.stubGlobal('document', { readyState: 'complete' });
		vi.stubGlobal('requestIdleCallback', (/** @type {() => void} */ f) => f());
		vi.stubGlobal('navigator', { connection });
		await prefetchDockPanels();
		vi.unstubAllGlobals();
		return prefetchState;
	};
	it('is fetched first, before the panels', async () => {
		writer = class {};
		const s = await run();
		expect(s.done[0]).toBe('gltfWriter');
		expect(s.done.length).toBe(2 + PREFETCH_KEYS.length);
	});
	it('is fetched on Save-Data too, where the panels are not', async () => {
		writer = class {};
		const s = await run({ saveData: true });
		expect(s).toEqual({ done: ['gltfWriter'], failed: [], skipped: 'connection' });
	});
	it('a lost file stops nothing', async () => {
		writer = null;
		const s = await run();
		expect(s.failed).toEqual(['gltfWriter']);
		expect(s.done.length).toBe(1 + PREFETCH_KEYS.length);
	});
	it('is never fetched by a play page', async () => {
		/** @type {any} */ (embedMode).set(true);
		const s = await run();
		/** @type {any} */ (embedMode).set(false);
		expect(loadGltfWriter).not.toHaveBeenCalled();
		expect(s.skipped).toBe('embed');
	});
});
