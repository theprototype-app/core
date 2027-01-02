// @ts-nocheck: fixture rows; the modules under test are typed
// "My files in a scene": which opened scenes have their files held, the setting the held list follows, and the
// game export's library images going through the same rule as the scene file.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';

const src = (/** @type {string} */ p) => readFileSync(new URL('../../src/lib/' + p, import.meta.url), 'utf8');

const rule = { value: null };
vi.mock('../../src/lib/sessionZip.js', () => ({ sceneFileRule: async () => rule.value }));
vi.mock('../../src/lib/explorer', () => ({
	itemByHash: (h) => (h === 'a'.repeat(64) ? { id: 'i1', hash: h } : null),
	itemBlob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })
}));

describe('opened scene files', () => {
	it('a file opened from disk is marked with the files it brought; nothing else is', async () => {
		const t = await import('../../src/lib/sceneRefTrust.js');
		const carried = new Set(['b'.repeat(64)]);
		t.noteFileCarried(carried);
		const mark = t.noteOpenedFile();
		expect(t.openedFileCarried(mark)).toBe(carried);
		t.noteFileCarried(new Set()); // a later zip read does not change what the opened file brought
		expect(t.openedFileCarried(mark)).toBe(carried);
		expect(t.openedFileCarried(undefined)).toBe(null);
		expect(t.openedFileCarried(true)).toBe(null);
	});
	it('only the from-disk open is marked; Library and Sessions opens are the person\u2019s own scenes', () => {
		expect(src('fileHandler.svelte.js')).toMatch(/unsaved: true, signature, fromFile: noteOpenedFile\(\)/);
		const v = src('sessionVolumes.js');
		expect(v).toMatch(/const carried = level\?\.unsaved \? openedFileCarried\(level\.fromFile\) : null;/);
		expect(v).not.toMatch(/carriedByFile/);
	});
	it('"This project" keeps the held list too, and the free text is read only when the file list moved', () => {
		const p = src('sessionProject.js');
		expect(p).toMatch(/holdingRefs = \(\) => sceneRefsStrict\(\) \|\| get\(shareScope\) === 'thisProject'/);
		expect(p).toMatch(/held: holdingRefs\(\) \? heldRefs : null/);
		expect(p).toMatch(/if \(!holdingRefs\(\)\) return \[\];/);
		expect(src('sessionVolumes.js')).toMatch(/if \(key === holdFilesKey\) return;/);
	});
});

describe('game export: library images follow the scene file rule', () => {
	const ref = 'a'.repeat(64);
	beforeEach(() => (rule.value = null));
	it('a file the rule keeps at home is not copied, and the person is told', async () => {
		const { exportLoadingScreen, exportTitleImage } = await import('../../src/lib/gameLevels/exportLoading.js');
		const left = [];
		rule.value = { may: () => false, leftOut: (h) => left.push(...h) };
		const out = {};
		const warnings = [];
		const cfg = await exportLoadingScreen(out, { physics: { levels: { loading: { image: ref, logo: ref } } } }, warnings);
		expect(Object.keys(out)).toEqual([]);
		expect(cfg?.image).toBeUndefined();
		const t = await exportTitleImage(out, { physics: { play: { menus: { title: { background: 'image', image: ref } } } } }, warnings);
		expect(t).toBe(null);
		expect(Object.keys(out)).toEqual([]);
		expect(left.length).toBeGreaterThan(0);
		expect(warnings.join(' ')).toMatch(/not shared/);
	});
	it('with no narrowing setting the image is copied as before', async () => {
		const { exportTitleImage } = await import('../../src/lib/gameLevels/exportLoading.js');
		const out = {};
		const path = await exportTitleImage(out, { physics: { play: { menus: { title: { background: 'image', image: ref } } } } }, []);
		expect(path).toMatch(/^assets\/loading\/title-/);
		expect(Object.keys(out)).toEqual([path]);
	});
});
