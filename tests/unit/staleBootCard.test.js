// @ts-nocheck: a fake page run in a vm context
// stale-tab-500: the reload card static/boot-prefs.js shows when a chunk fails before the app is up.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import vm from 'node:vm';
import { CHUNK_LOAD_RE } from '../../src/lib/errorReportCore.js';

const BOOT_PREFS = fs.readFileSync(new URL('../../static/boot-prefs.js', import.meta.url), 'utf8');

/** boot-prefs.js in a page with a body and window events */
function boot() {
	const listeners = {};
	let reloads = 0;
	const el = (tag) => {
		const node = { tag, id: '', style: {}, children: [], attrs: {} };
		node.setAttribute = (k, v) => (node.attrs[k] = v);
		node.appendChild = (c) => (node.children.push(c), c);
		return node;
	};
	const body = el('body');
	const document = {
		body,
		documentElement: { dataset: {}, classList: { remove() {} }, style: { setProperty() {} }, setAttribute() {}, hasAttribute: () => false },
		createElement: (tag) => (tag === 'script' ? { noModule: false } : el(tag)),
		createTextNode: (text) => ({ text }),
		getElementById: (id) => body.children.find((c) => c.id === id) ?? null,
		addEventListener() {}
	};
	const window = { addEventListener: (k, fn) => (listeners[k] = fn) };
	const ctx = vm.createContext({ document, window, localStorage: { getItem: () => null }, structuredClone, location: { reload: () => reloads++ } });
	vm.runInContext(BOOT_PREFS, ctx);
	const text = (n) => (n.text || '') + (n.children || []).map(text).join(' ');
	const find = (n, tag) => (n.tag === tag ? n : (n.children || []).map((c) => find(c, tag)).find(Boolean));
	return {
		listeners,
		window,
		ctx,
		cards: () => body.children.filter((c) => c.id === 'stale-boot'),
		text: () => text(body),
		press: () => find(body, 'button').onclick(),
		reloads: () => reloads
	};
}

const MESSAGES = [
	'Failed to fetch dynamically imported module: https://x/_app/immutable/entry/start.js',
	'error loading dynamically imported module',
	'Importing a module script failed.',
	'Unable to preload CSS for /_app/immutable/assets/a.css'
];

describe('boot-prefs.js reload card', () => {
	it('knows every message the app calls a chunk failure', () => {
		const b = boot();
		const re = vm.runInContext('TP_CHUNK_RE', b.ctx);
		for (const m of MESSAGES) {
			expect(CHUNK_LOAD_RE.test(m)).toBe(true);
			expect(re.test(m)).toBe(true);
		}
		expect(re.source.startsWith(CHUNK_LOAD_RE.source)).toBe(true);
	});
	it('a preload error before the app is up shows one card, and only the press reloads', () => {
		const b = boot();
		b.listeners['vite:preloadError']({});
		b.listeners['vite:preloadError']({});
		expect(b.cards().length).toBe(1);
		expect(b.text()).toContain('A new version is ready');
		expect(b.reloads()).toBe(0);
		b.press();
		expect(b.reloads()).toBe(1);
	});
	it('a rejected entry import shows it too; any other rejection does not', () => {
		const b = boot();
		b.listeners.unhandledrejection({ reason: new TypeError('x is not a function') });
		b.listeners.unhandledrejection({});
		expect(b.cards().length).toBe(0);
		b.listeners.unhandledrejection({ reason: new TypeError(MESSAGES[0]) });
		expect(b.cards().length).toBe(1);
	});
	it('stands down once the app is up (chunkReload.js has its own notice)', () => {
		const b = boot();
		b.window.__tpAppUp = true;
		b.ctx.window.__tpAppUp = true;
		b.listeners['vite:preloadError']({});
		expect(b.cards().length).toBe(0);
	});
	it("SvelteKit's error page asking after the app is up gets the card; with no chunk failure it does not claim a new version", () => {
		const b = boot();
		b.window.__tpAppUp = true;
		b.window.tpShowReloadCard();
		expect(b.cards().length).toBe(1);
		expect(b.text()).toContain('This page did not load');
		expect(b.text()).not.toContain('new version');
	});
});
