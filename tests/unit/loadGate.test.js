// A fault inside the loading screen's count must END it: nobody catches a throw in a timer, so
// without this the play page's full screen (or the editor's line) would stay for ever.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';

vi.mock('../../src/lib/sceneLoader', async () => ({ sceneLoad: (await import('svelte/store')).writable(null) }));
vi.mock('../../src/stores/appStore', async () => {
	const { writable } = await import('svelte/store');
	return { loading: writable([]), loadingcount: writable(0) };
});
vi.mock('../../src/stores/sceneStore', async () => {
	const { writable } = await import('svelte/store');
	return { globalRenderer: writable(null), globalCamera: writable(null) };
});
vi.mock('../../src/stores/flowStore', async () => ({
	flowPaused: (await import('svelte/store')).writable({ paused: false, reason: '' })
}));
vi.mock('../../src/lib/hdri/skyEnv.js', async () => ({
	hdriStatus: (await import('svelte/store')).writable({ state: 'ready' })
}));
vi.mock('../../src/lib/audioEngine', () => ({ setLoadQuiet: () => {} }));
vi.mock('../../src/lib/render/view.js', () => ({ frameCount: () => 0 }));
vi.mock('../../src/lib/playSpawn', () => ({ currentSpawn: () => null }));
vi.mock('../../src/lib/placeholders', () => ({ placeholderBoxOf: () => [0, 0, 0, 1, 1, 1] }));
const source = vi.hoisted(() => ({ broken: true, reads: 0 }));
vi.mock('../../src/lib/packRefs', () => ({
	stubLoadInfo: () => null,
	placeholderStubObjects: () => {
		source.reads++;
		if (source.broken) throw new Error('broken placeholder');
		return [];
	}
}));

const JOB = { phase: 'models', done: 1, total: 4 };
/** @type {{hidden: boolean}} */
let screen;
/** @type {any} */
let warn;

/** a fresh page: the gate and the hold keep their state in the module */
async function page() {
	vi.resetModules();
	const hold = await import('../../src/lib/play/loadHold.js');
	const gate = await import('../../src/lib/play/loadGate.js');
	const { sceneLoad } = /** @type {any} */ (await import('../../src/lib/sceneLoader'));
	/** @type {any} */
	const seen = { view: undefined, held: undefined };
	hold.loadView.subscribe((v) => (seen.view = v));
	hold.loadHeld.subscribe((v) => (seen.held = v));
	return { hold, gate, sceneLoad, seen };
}

beforeEach(() => {
	vi.useFakeTimers();
	source.broken = true;
	source.reads = 0;
	screen = { hidden: false };
	vi.stubGlobal('window', globalThis);
	vi.stubGlobal('document', { getElementById: (/** @type {string} */ id) => (id === 'tp-load' ? screen : null) });
	vi.stubGlobal('requestAnimationFrame', () => 0);
	// node ends the run on a throw in a microtask: here it only counts as "nobody caught it"
	vi.stubGlobal('queueMicrotask', (/** @type {() => void} */ fn) => void Promise.resolve().then(fn).catch(() => {}));
	warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/** @param {number} ms */
const run = async (ms) => {
	try {
		await vi.advanceTimersByTimeAsync(ms);
	} catch {
		// a throw out of the timer: what the page would leave to nobody
	}
};

describe('a fault in the loading count', () => {
	it('held: the hold ends and the page screen is hidden, with one warning', async () => {
		const { hold, gate, sceneLoad, seen } = await page();
		hold.holdLoad();
		sceneLoad.set(JOB);
		gate.startLoadGate({ hold: true });
		await run(1000);
		expect(seen.held).toBe(false);
		expect(screen.hidden).toBe(true);
		expect(seen.view).toBe(null);
		expect(warn).toHaveBeenCalledTimes(1);
		const reads = source.reads;
		await run(1000);
		expect(source.reads).toBe(reads);
	});

	it('not held: the line is gone, with one warning however often the load speaks', async () => {
		source.broken = false;
		const { gate, sceneLoad, seen } = await page();
		gate.startLoadGate();
		sceneLoad.set(JOB);
		await run(1000);
		expect(seen.view).not.toBe(null);
		source.broken = true;
		await run(1000);
		expect(seen.view).toBe(null);
		sceneLoad.set({ ...JOB, done: 2 });
		await run(1000);
		expect(seen.view).toBe(null);
		expect(warn).toHaveBeenCalledTimes(1);
		const reads = source.reads;
		await run(1000);
		expect(source.reads).toBe(reads);
	});

	it('not held: a fault that passed lets the next word of the load draw the line again', async () => {
		const { gate, sceneLoad, seen } = await page();
		gate.startLoadGate();
		sceneLoad.set(JOB);
		await run(1000);
		expect(seen.view).toBe(null);
		source.broken = false;
		sceneLoad.set({ ...JOB, done: 2 });
		await run(1000);
		expect(seen.view).not.toBe(null);
	});
});

describe('a play link that only joins a session', () => {
	it('the screen ends before the join; what the host sends after it is counted again, and goes by itself', async () => {
		source.broken = false;
		const { hold, gate, sceneLoad, seen } = await page();
		sceneLoad.set(null);
		const { loading, loadingcount } = /** @type {any} */ (await import('../../src/stores/appStore'));
		hold.holdLoad();
		gate.startLoadGate({ hold: true });
		await run(300);
		hold.releaseLoad(); // nothing to load of its own: the screen lets go (loadScreen.js)
		await run(500);
		expect(seen.view).toBe(null);
		loading.set(['a', 'b', 'c']);
		loadingcount.set(3);
		await run(200);
		expect(seen.view.line).toBe('Loading objects 0 of 3');
		loading.set(['c']);
		await run(200);
		expect(seen.view.line).toBe('Loading objects 2 of 3');
		expect(seen.held).toBe(false); // a line, never the full screen again: the player may be playing
		loading.set([]);
		await run(5000);
		expect(seen.view).toBe(null);
	});

	it('the play page draws that line, for a joined player only and never over the screen or a scene file', () => {
		const src = readFileSync(new URL('../../src/PlayApp.svelte', import.meta.url), 'utf8');
		expect(src).toMatch(/<Lazy load=\{loadSceneLoadBar\} when=\{!\$loadHeld && !\$sceneLoad && \(!!\$sessionHost \|\| \$waitingForApproval\.length > 0\)\} \/>/);
	});
});
