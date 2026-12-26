// @ts-nocheck -- runs the script of a .svelte file against a hand-made scope
// The image editor stays usable while a save runs: what somebody does in that time is neither lost nor put in another
// picture. The rows run the component's OWN load, undo and save code, cut from the file, with the stores replaced.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { adjustRaster, rotateRaster, isIdentityAdjust } from '../../src/lib/image/imageOps.js';

const src = readFileSync(new URL('../../src/components/editors/ImageEditorWindow.svelte', import.meta.url), 'utf8');
const from = src.indexOf('// ---- load ---');
const to = src.indexOf('// ---- versions ---');
const code = src.slice(from, to);
const raster = (w, h, v) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(v) });
const settle = () => new Promise((r) => setTimeout(r, 0));

function editor() {
	expect(from > 0 && to > from, 'the two section marks are in the file').toBe(true);
	const files = { a: raster(4, 2, 10), b: raster(3, 3, 200) };
	const log = { toasts: [], opened: [], slots: [], saved: [], loads: 0 };
	const effects = [];
	let release;
	const gate = new Promise((r) => (release = r));
	const s = {
		items: { a: { id: 'a', name: 'a.png', hash: 'a0' }, b: { id: 'b', name: 'b.png', hash: 'b0' } },
		target: { itemId: 'a' },
		get item() { return s.items[s.target.itemId] ?? null; },
		work: null, undoStack: [], redoStack: [], UNDO_CAP: 24, brightness: 0, contrast: 0, saturation: 0,
		loading: false, saving: false, savingId: '', loadError: '', sourceType: '', loadedHash: '', loadedFor: '', loadRun: 0,
		get adjust() { return { brightness: s.brightness, contrast: s.contrast, saturation: s.saturation }; },
		get adjusted() { return !isIdentityAdjust(s.adjust); },
		get dirty() { return s.undoStack.length > 0 || s.adjusted; },
		encoding: { type: 'image/png' },
		$state: Object.assign((v) => v, { raw: (v) => v }), $derived: () => undefined, $effect: (f) => void effects.push(f),
		untrack: (f) => f(), tick: async () => {}, fit() {}, showToast: (m) => void log.toasts.push(m),
		adjustRaster, rotateRaster, isIdentityAdjust,
		itemBlob: async (id) => (log.loads++, { type: 'image/png', raster: files[id] }),
		decodeImage: async (b) => b.raster,
		encodeImage: async (r) => ({ type: 'image/png', raster: r }),
		// as the library does it: the record has its new hash well before the save is over
		saveImage: async (id, blob) => {
			files[id] = blob.raster;
			log.saved.push([id, blob.raster]);
			s.items[id] = { ...s.items[id], hash: id + log.saved.length };
			run();
			await gate;
			if (s.fail) throw new Error('disk');
			return { record: s.items[id], textures: 0 };
		},
		saveImageCopy: async () => (await gate, { id: 'c', name: 'a copy.png' }),
		openImageEditor: (id) => void log.opened.push(id)
	};
	const api = new Function('s', 'with (s) {' + code + '\n;return { save, saveCopy, rotate, undo, redo }; }')(s);
	const run = () => effects[0]();
	/** one tick of the page: the load effect looks at the open picture again */
	const page = async () => (run(), await settle());
	return { s, log, files, api, release, page };
}
const shown = (s) => (s.adjusted ? adjustRaster(s.work, s.adjust) : s.work);

it('a plain save: the editor holds what was saved, with nothing left to save', async () => {
	const { s, api, release, page, files } = editor();
	await page();
	api.rotate(1);
	s.brightness = 0.2;
	const job = api.save();
	release();
	await job;
	await page();
	expect(s.dirty).toBe(false);
	expect(s.saving).toBe(false);
	expect(shown(s)).toEqual(files.a);
});
it('a rotate while the save runs is kept, is still unsaved, and undo goes back to the saved picture', async () => {
	const { s, api, release, page, files, log } = editor();
	await page();
	api.rotate(1);
	const job = api.save();
	await settle();
	api.rotate(1);
	const mine = s.work;
	release();
	await job;
	await page();
	expect(s.work).toBe(mine);
	expect(s.dirty).toBe(true);
	expect(log.loads, 'the editor does not read its own save back').toBe(1);
	api.undo();
	expect(s.work).toEqual(files.a);
	expect(s.dirty).toBe(false);
});
it('an undo while the save runs is kept, and is unsaved', async () => {
	const { s, api, release, page, files } = editor();
	await page();
	const first = s.work;
	api.rotate(1);
	const job = api.save();
	await settle();
	api.undo();
	release();
	await job;
	await page();
	expect(s.work).toBe(first);
	expect(s.dirty).toBe(true);
	api.undo();
	expect(s.work).toEqual(files.a);
});
it('a slider moved while the save runs keeps its place and is not laid over the picture twice', async () => {
	const { s, api, release, page } = editor();
	await page();
	const base = s.work;
	s.brightness = 0.2;
	const job = api.save();
	await settle();
	s.brightness = 0.4;
	release();
	await job;
	await page();
	expect(s.brightness).toBe(0.4);
	expect(shown(s)).toEqual(adjustRaster(base, { brightness: 0.4, contrast: 0, saturation: 0 }));
	expect(s.dirty).toBe(true);
	s.brightness = 0;
	expect(s.dirty, 'back at zero is not what was saved').toBe(true);
});
it('another picture opened while the save runs keeps its own pixels', async () => {
	const { s, api, release, page, files, log } = editor();
	await page();
	api.rotate(1);
	const job = api.save();
	await settle();
	Object.assign(s, { loadedFor: '', undoStack: [], redoStack: [], target: { itemId: 'b' } }); // the leave question, answered
	await page();
	const b = s.work;
	release();
	await job;
	await page();
	expect(s.work).toBe(b);
	expect(b).toBe(files.b);
	expect(log.toasts).toEqual(['Saved a.png']);
	expect(s.dirty).toBe(false);
});
it('a save that fails half way keeps the edit', async () => {
	const { s, api, release, page, log } = editor();
	await page();
	api.rotate(1);
	const mine = s.work;
	s.fail = true;
	const job = api.save();
	release();
	await job;
	await page();
	expect(log.toasts).toEqual(['Could not save the image']);
	expect(s.work).toBe(mine);
	expect(s.dirty).toBe(true);
});
it('Save as copy opens the copy, unless the picture was changed meanwhile', async () => {
	for (const change of [false, true]) {
		const { s, api, release, page, log } = editor();
		await page();
		api.rotate(1);
		const job = api.saveCopy();
		await settle();
		if (change) api.rotate(1);
		const mine = s.work;
		release();
		await job;
		await page();
		expect(log.opened).toEqual(change ? [] : ['c']);
		expect(log.toasts).toEqual(['Saved a copy: a copy.png']);
		if (change) expect(s.work).toBe(mine);
	}
});
