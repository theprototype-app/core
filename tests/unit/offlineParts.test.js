// @ts-nocheck -- fixture test: a fake page, loose mocks
// offline-parts: a part of the app first opened while the network is off fails quietly with one short note, and loads by
// itself when the network is back (no page error, no reload, no "A new version is ready" card).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';

const notes = [];
const cards = [];
const dismissed = [];
vi.mock('../../src/stores/appStore.js', () => ({
	showToastById: (id, text) => notes.push({ id, text }),
	showInfoToast: (...a) => cards.push(a),
	dismissToastById: (id) => dismissed.push(id),
	pushNotification: () => {}
}));

const FAIL = () => new TypeError('Failed to fetch dynamically imported module: https://theprototype.app/_app/immutable/chunks/a.js');
let chunk;
let page;
let nav;
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const online = (on) => {
	nav.onLine = on;
	page.dispatchEvent(new Event(on ? 'online' : 'offline'));
};
const reject = (reason) => {
	const e = new Event('unhandledrejection', { cancelable: true });
	e.reason = reason;
	page.dispatchEvent(e);
	return e;
};

beforeEach(async () => {
	vi.useFakeTimers();
	vi.resetModules();
	notes.length = cards.length = dismissed.length = 0;
	page = new EventTarget();
	nav = { onLine: false };
	vi.stubGlobal('window', page);
	vi.stubGlobal('navigator', nav);
	chunk = await import('../../src/lib/chunkReload.js');
	chunk.installChunkReload();
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('code asked for while offline', () => {
	it('a load nobody catches is no page error and says one short note, once per time offline', async () => {
		expect(reject(FAIL()).defaultPrevented).toBe(true);
		reject(FAIL());
		await settle(100);
		expect(notes.map((n) => n.text)).toEqual([chunk.OFFLINE_TRY_AGAIN]);
		expect(cards).toEqual([]);
		online(true);
		online(false);
		reject(FAIL());
		await settle(100);
		expect(notes.length).toBe(2);
	});

	it('any other error stays a page error, and so does a lost file while online', () => {
		expect(reject(new Error('a real fault')).defaultPrevented).toBe(false);
		online(true);
		expect(reject(FAIL()).defaultPrevented).toBe(false);
		expect(cards.length).toBe(1);
	});

	it('a background load says nothing', async () => {
		const p = chunk.quietly(() => chunk.retryImport(() => Promise.reject(FAIL()), FAIL())).catch(() => 'silent');
		await settle(1000);
		expect(await p).toBe('silent');
		expect(notes).toEqual([]);
	});
});

describe('loadPart', () => {
	/** a part whose file answers only while the page is online (after `late` more misses) */
	const part = (late = 0) => {
		const p = { asked: 0, load: async () => (p.asked++, !nav.onLine || late-- > 0 ? Promise.reject(FAIL()) : 'part') };
		return p;
	};

	it('waits with one note and loads by itself when the network is back', async () => {
		const p = part();
		const waits = [];
		let got = null;
		chunk.loadPart(p.load, { onwait: () => waits.push(1) }).then((m) => (got = m));
		await settle(60000);
		expect([got, p.asked, waits.length]).toEqual([null, 1, 1]);
		expect(notes.map((n) => n.text)).toEqual([chunk.OFFLINE_OPENS_LATER]);
		online(true);
		await settle();
		expect([got, p.asked]).toEqual(['part', 2]);
		expect(dismissed).toEqual([chunk.OFFLINE_TOAST_ID]);
		expect(cards).toEqual([]);
	});

	it('a connection that is slow to carry again gets more tries, and no card meanwhile', async () => {
		const p = part(2);
		let got = null;
		chunk.loadPart(p.load).then((m) => (got = m));
		await settle();
		online(true);
		chunk.noteStaleCode();
		await settle(10000);
		expect([got, p.asked, cards.length]).toEqual(['part', 4, 0]);
	});

	it('goes offline again while trying: it keeps waiting', async () => {
		const p = part(1);
		let got = null;
		chunk.loadPart(p.load).then((m) => (got = m));
		await settle();
		online(true);
		await settle();
		online(false);
		await settle(60000);
		expect(got).toBe(null);
		online(true);
		await settle();
		expect(got).toBe('part');
	});

	it('a file that is really gone ends in the new version card and the caller hears it', async () => {
		let err = null;
		chunk.loadPart(part(99).load).catch((e) => (err = e));
		await settle();
		online(true);
		await settle(60000);
		expect(chunk.isChunkLoadError(err)).toBe(true);
		expect(cards.length).toBe(1);
	});

	it('online, or a fault of the part itself: passed straight on', async () => {
		await expect(chunk.loadPart(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
		online(true);
		const p = { load: vi.fn(() => Promise.reject(FAIL())) };
		await expect(chunk.loadPart(p.load)).rejects.toThrow(/dynamically imported/);
		expect(p.load).toHaveBeenCalledTimes(1);
	});

	it('silent: no note', async () => {
		let got = null;
		chunk.loadPart(part().load, { silent: true }).then((m) => (got = m));
		await settle(100);
		online(true);
		await settle();
		expect([got, notes.length]).toEqual(['part', 0]);
	});
});

describe('the parts go through it', () => {
	const src = (f) => readFileSync(new URL('../../src/' + f, import.meta.url), 'utf8');
	it.each([
		'components/shared/Lazy.svelte',
		'components/editors/LazyDockWindow.svelte',
		'components/Flow.svelte',
		'components/Menu.svelte',
		'App.svelte',
		'components/menu/Settings.svelte',
		'components/menu/settings/SettingsBackupCard.svelte',
		'components/preview/PreviewPill.svelte',
		'components/editors/TimelineEditor.svelte',
		'components/editors/Nodes.svelte',
		'components/editors/UvEditor.svelte',
		'components/editors/ImageEditorWindow.svelte',
		'components/hud/HudLayer.svelte',
		'components/hud/GameShellMenu.svelte',
		'components/play/EmbedChrome.svelte',
		'lib/gizmo/gizmoComponent.js',
		'lib/musicToolbox.js',
		'lib/explorerPick.js',
		'lib/testPlayers/testPlayers.js'
	])('%s', (f) => expect(src(f)).toMatch(/loadPart\(/));

	it('no part keeps a lost style file for good: a part loader never resets inside import().then(ok, failed)', () => {
		// the build moves that .then into vite's preload step, which a lost style file never reaches
		expect(src('components/Flow.svelte')).not.toMatch(/import\('[^']+\.svelte'\)\.then\(/);
	});
});
