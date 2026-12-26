// @ts-nocheck two tabs over one localStorage: a list one tab saves keeps what the other saved, and a delete stays a delete.
// A tab = its own module instance; `reload` = a third one that only reads.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { get } from 'svelte/store';
for (const [k, v] of Object.entries({ $state: (x) => x, $derived: (x) => x, $effect: () => {} })) globalThis[k] = v;
globalThis.$state.raw = (v) => v;
globalThis.$derived.by = (f) => f();
globalThis.$effect.root = (f) => f();
const ls = new Map();
globalThis.localStorage = { getItem: (k) => ls.get(String(k)) ?? null, setItem: (k, v) => void ls.set(String(k), String(v)), removeItem: (k) => void ls.delete(String(k)), key: (i) => [...ls.keys()][i] ?? null, get length() { return ls.size; }, clear: () => ls.clear() };
vi.mock('../../src/lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/components/menu/MusicToolbox.svelte', () => ({ default: {} }));
beforeEach(() => ls.clear());

const theme = (m) => ({ [m.THEME_TOKENS.find((t) => /bg|surface|color/i.test(t)) ?? m.THEME_TOKENS[0]]: '#112233' });
/** each list: how a person adds one by name, removes it by name, and what a tab lists */
const LISTS = [
	{
		what: 'AI providers', load: () => import('../../src/lib/ai/providers.js'),
		add: (m, n) => m.addAiProvider({ preset: 'custom', label: n, baseUrl: 'http://x.test/v1', model: 'm' }),
		names: (m) => get(m.aiProviders).map((p) => p.label),
		drop: (m, n) => m.removeAiProvider(get(m.aiProviders).find((p) => p.label === n).id)
	},
	{
		what: '3D model providers', load: () => import('../../src/lib/ai/meshProviders.js'),
		add: (m, n) => m.addMeshProvider({ kind: 'comfyui', label: n, baseUrl: 'http://x.test' }),
		names: (m) => get(m.meshProviders).map((p) => p.label),
		drop: (m, n) => m.removeMeshProvider(get(m.meshProviders).find((p) => p.label === n).id)
	},
	{
		what: 'music presets', load: () => import('../../src/lib/musicToolbox.js'),
		add: (m, n) => m.savePreset('synth', n, { x: 1 }),
		names: (m) => m.presetsFor('synth').map((p) => p.name),
		drop: (m, n) => m.deletePreset('synth', n)
	},
	{
		what: 'themes', load: () => import('../../src/lib/themes.js'),
		add: async (m, n) => { m.registerCustomTheme({ name: n, tokens: theme(m) }); await new Promise((r) => setTimeout(r, 3)); },
		names: (m) => get(m.customThemes).map((t) => t.name),
		drop: (m, n) => m.removeCustomTheme(get(m.customThemes).find((t) => t.name === n).id)
	},
	{
		what: 'screen layouts', load: () => import('../../src/lib/uiLayouts.js'),
		add: (m, n) => m.saveLayout(n),
		names: (m) => get(m.uiLayouts).map((l) => l.name),
		drop: (m, n) => m.deleteLayout(get(m.uiLayouts).find((l) => l.name === n).id)
	}
];

describe.each(LISTS)('two tabs: $what', ({ load, add, names, drop }) => {
	const tab = async () => { vi.resetModules(); return load(); };
	const reload = async () => names(await tab());
	it('CONTROL: one tab adds and removes', async () => {
		const a = await tab();
		await add(a, 'Old');
		await add(a, 'New');
		await drop(a, 'Old');
		expect(await reload()).toEqual(['New']);
	}, 60000);
	it('an add in each tab: both are there', async () => {
		const [a, b] = [await tab(), await tab()];
		await add(a, 'A');
		await add(b, 'B');
		expect((await reload()).sort()).toEqual(['A', 'B']);
	}, 60000);
	it('removed in one tab, then an add in the other: it stays removed', async () => {
		await add(await tab(), 'Old');
		const [a, b] = [await tab(), await tab()];
		await drop(a, 'Old');
		await add(b, 'B');
		expect(await reload()).toEqual(['B']);
	}, 60000);
	it('a remove in one tab keeps what the other added', async () => {
		await add(await tab(), 'Old');
		const [a, b] = [await tab(), await tab()];
		await add(a, 'A');
		await drop(b, 'Old');
		expect(await reload()).toEqual(['A']);
	}, 60000);
});

describe('around the lists', () => {
	const music = () => import('../../src/lib/musicToolbox.js');
	it('music presets saved by an older version are kept', async () => {
		ls.set('musicPresets', JSON.stringify({ synth: [{ name: 'Old', params: { x: 1 } }], drum: [{ name: 'Kick', params: {} }] }));
		vi.resetModules();
		const m = await music();
		expect(m.presetsFor('synth')).toMatchObject([{ name: 'Old', params: { x: 1 } }]);
		m.savePreset('synth', 'New', {});
		vi.resetModules();
		const again = await music();
		expect(again.presetsFor('synth').map((p) => p.name)).toEqual(['Old', 'New']);
		expect(again.presetsFor('drum').map((p) => p.name)).toEqual(['Kick']);
	}, 60000);
	it('older music presets survive a save that does not fit', async () => {
		ls.set('musicPresets', JSON.stringify({ synth: [{ name: 'Old', params: { x: 1 } }] }));
		vi.resetModules();
		const m = await music();
		const set = vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation(() => {
			throw new DOMException('full', 'QuotaExceededError');
		});
		m.savePreset('synth', 'New', {});
		expect(m.presetsFor('synth').map((p) => p.name)).toEqual(['Old', 'New']);
		set.mockRestore();
		m.savePreset('synth', 'Newer', {});
		vi.resetModules();
		expect((await music()).presetsFor('synth').map((p) => p.name)).toEqual(['Old', 'New', 'Newer']);
	}, 60000);
	it('a list that is as it should be is not written again when a tab opens', async () => {
		for (const l of LISTS) {
			ls.clear();
			vi.resetModules();
			await l.add(await l.load(), 'A');
			const set = vi.spyOn(globalThis.localStorage, 'setItem');
			const before = [...ls.entries()].filter(([k]) => /Providers|Presets|Themes|Layouts$/.test(k)).map(([, v]) => v);
			vi.resetModules();
			await l.load();
			expect(set.mock.calls.filter(([k]) => /Providers|Presets|Themes|Layouts$/.test(k)), l.what).toEqual([]);
			expect(before.length).toBeGreaterThan(0);
			set.mockRestore();
		}
	}, 60000);
	it('a theme removed and then brought back by a settings file, or by Undo import, is there', async () => {
		const { applyImport, undoImport } = await import('../../src/lib/settings/settingsFile.js');
		const themes = LISTS.find((l) => l.what === 'themes');
		const storage = { ...globalThis.localStorage, keys: () => [...ls.keys()] };
		const tab = async () => { vi.resetModules(); return themes.load(); };
		const a = await tab();
		await themes.add(a, 'Mine');
		const saved = ls.get('customThemes');
		themes.drop(a, 'Mine');
		expect(themes.names(await tab())).toEqual([]);
		const { SECTIONS } = await import('../../src/lib/settings/settingsFile.js');
		const sec = SECTIONS.find((s) => s.keys.includes('customThemes')).id;
		applyImport({ sections: { [sec]: { customThemes: saved } } }, storage, { sections: [sec] });
		const b = await tab();
		expect(themes.names(b)).toEqual(['Mine']);
		themes.drop(b, 'Mine');
		applyImport({ sections: { [sec]: { customThemes: saved } } }, storage, { sections: [sec] });
		const c = await tab();
		expect(themes.names(c)).toEqual(['Mine']);
		applyImport({ sections: { [sec]: { customThemes: '[]' } } }, storage, { sections: [sec] });
		ls.set('customThemes:gone', JSON.stringify({ [JSON.parse(saved)[0].id]: Date.now() + 5 })); // an open tab removed it meanwhile
		undoImport(storage);
		expect(themes.names(await tab())).toEqual(['Mine']);
	}, 60000);
});

describe('an open tab hears the other one', () => {
	/** every tab's storage listeners; a browser tells all tabs but the one that wrote */
	let heard = [];
	const keep = globalThis.window;
	beforeEach(() => {
		heard = [];
		globalThis.window = Object.assign(new EventTarget(), { addEventListener: (type, fn) => type === 'storage' && heard.push(fn), removeEventListener: () => {} });
	});
	afterEach(() => void (keep ? (globalThis.window = keep) : delete globalThis.window));
	const tab = async (l) => {
		heard = [];
		vi.resetModules();
		const m = await l.load();
		const mine = heard;
		return { m, hear: (key) => mine.forEach((fn) => fn({ key })) };
	};
	const list = (what) => LISTS.find((l) => l.what === what);
	it('a theme taken up in one tab stays its choice after the other heard of it', async () => {
		const l = list('themes');
		globalThis.document = { documentElement: { style: { removeProperty() {}, setProperty() {} }, dataset: {}, classList: { toggle() {} } } };
		try {
			const [a, b] = [await tab(l), await tab(l)];
			await l.add(a.m, 'Mine');
			const id = get(a.m.theme);
			expect(ls.get('theme')).toBe(id);
			b.hear('customThemes');
			expect(l.names(b.m)).toEqual(['Mine']);
			expect(ls.get('theme')).toBe(id);
			expect(get(b.m.theme)).toBe('dark');
			// removed there while in use here
			b.m.theme.set(id);
			a.m.removeCustomTheme(id);
			a.m.theme.set('light');
			b.hear('customThemes');
			expect(get(b.m.theme)).toBe('light');
			expect(ls.get('theme')).toBe('light');
		} finally {
			delete globalThis.document;
		}
	}, 60000);
	it.each([['AI providers', 'aiActiveProvider'], ['3D model providers', 'meshActiveProvider']])('%s: the one in use removed in the other tab: this tab turns to the one left', async (what, active) => {
		const l = list(what);
		const first = await tab(l);
		await l.add(first.m, 'One');
		await l.add(first.m, 'Two');
		const [a, b] = [await tab(l), await tab(l)];
		l.drop(a.m, 'One');
		b.hear(what === 'AI providers' ? 'aiProviders' : 'meshProviders');
		expect(l.names(b.m)).toEqual(['Two']);
		expect(get(b.m[active])).toBe(get(a.m[active]));
		expect(get(b.m[active])).toBeTruthy();
	}, 60000);
});
