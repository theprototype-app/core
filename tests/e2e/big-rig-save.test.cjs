// A7: a rigged model over 12 MB used to be left out of a saved scene. It is saved with smaller textures, comes back with
// its bones, and one whose size is not its textures is saved whole.
const h = require('./helpers.cjs');
const fs = require('fs');
const path = require('path');
const { unzipSync, strFromU8 } = require('fflate');
const KNIGHT = fs.readFileSync(path.join(__dirname, '../../static/avatars/knight.glb')).toString('base64');

/** place the knight with its first picture swapped for noise of `side` px, or its file padded by `padMb` */
const place = (page, name, opts) =>
	page.evaluate(
		async ({ b64, name, side, padMb }) => {
			const src = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
			const dv = new DataView(src.buffer);
			const jl = dv.getUint32(12, true);
			const json = JSON.parse(new TextDecoder().decode(src.subarray(20, 20 + jl)));
			const bin = src.subarray(28 + jl, 28 + jl + dv.getUint32(20 + jl, true));
			let extra = new Uint8Array((padMb ?? 0) * 1048576);
			if (side) {
				const c = new OffscreenCanvas(side, side);
				const g = c.getContext('2d');
				const row = new ImageData(side, 64);
				for (let y = 0; y < side; y += 64) {
					for (let i = 0; i < row.data.length; i += 65536) crypto.getRandomValues(row.data.subarray(i, Math.min(i + 65536, row.data.length)));
					for (let i = 3; i < row.data.length; i += 4) row.data[i] = 255;
					g.putImageData(row, 0, y);
				}
				extra = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
			}
			const at = Math.ceil(bin.length / 8) * 8;
			const all = new Uint8Array(Math.ceil((at + extra.length) / 4) * 4);
			all.set(bin);
			all.set(extra, at);
			if (side) {
				json.bufferViews.push({ buffer: 0, byteOffset: at, byteLength: extra.length });
				json.images[0] = { mimeType: 'image/png', bufferView: json.bufferViews.length - 1 };
			}
			json.buffers[0].byteLength = all.length;
			let text = JSON.stringify(json);
			while (new TextEncoder().encode(text).length % 4) text += ' ';
			const j = new TextEncoder().encode(text);
			const head = new Uint32Array([0x46546c67, 2, 28 + j.length + all.length, j.length, 0x4e4f534a]);
			const mid = new Uint32Array([all.length, 0x004e4942]);
			const file = new File([head, j, mid, all], name + '.glb');
			await window.__tp.test.v1.fileHandler.importFile(file, name, undefined, [0, 0, 0]);
			return file.size;
		},
		{ b64: KNIGHT, name, ...opts }
	);
const facts = (page, name) =>
	page.evaluate((name) => {
		const s = window.__tp.test.v1;
		let out = null;
		s.objectsGroup.subscribe((g) => {
			const o = g?.children.find((c) => c.name === name);
			if (!o) return;
			let bones = 0;
			let width = 0;
			o.traverse((n) => {
				if (n.isBone) bones++;
				width = Math.max(width, n.material?.map?.image?.width ?? 0);
			});
			out = { bones, width, clips: o.userData.animatedClips?.length ?? 0, bytes: s.animatedImports.animatedImportPayload(o.uuid)?.byteLength ?? 0 };
		})();
		return out;
	}, name);
const toasts = (page) => page.evaluate(() => [...document.querySelectorAll('.tp-toast-text')].map((t) => t.textContent ?? '').join('\n'));
/** a change that lands while a write runs is in the next one: ask again until nothing is left to write */
const settled = (page) =>
	page.evaluate(async () => {
		const a = window.__tp.test.v1.autosave;
		await a.saveNow();
		let error = null;
		a.autosaveStatus.subscribe((v) => (error = v.lastError))();
		return { dirty: a.isDirty(), error };
	});

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await A.page.evaluate(() => window.__tp.test.v1.closeMenu.set(false));
	// 2048 px: not over what the import itself would make smaller, so the file arrives as it is
	const size = await place(A.page, 'Dragon', { side: 2048 });
	await h.eventually(() => facts(A.page, 'Dragon'), (f) => f?.bones > 0, '0.0 a rigged model is placed', 60000);
	const before = await facts(A.page, 'Dragon');
	h.check(before.bytes > 12 * 1048576, `0.1 premise: its file is over 12 MB (${(before.bytes / 1048576).toFixed(1)} of ${(size / 1048576).toFixed(1)} MB)`);

	// the first capture starts the smaller copy (this one is written whole); the next save uses it
	await A.page.evaluate(() => window.__tp.test.v1.autosave.saveNow());
	await h.eventually(() => toasts(A.page), (t) => /"Dragon" is \d+ MB, so saves of this scene keep it with smaller textures/.test(t), '0.2 the person is told', 60000);
	const wait = A.page.waitForEvent('download', { timeout: 120000 });
	await A.page.evaluate(() => void window.__tp.test.v1.fileHandler.save('tpscene'));
	const file = await (await wait).path();
	const session = JSON.parse(strFromU8(unzipSync(new Uint8Array(fs.readFileSync(file)))['session.json']));
	const entry = session.animated?.find((e) => e.name === 'Dragon');
	const saved = entry?.bytes ? Buffer.from(entry.bytes, 'base64').length : 0;
	h.check(saved > 0, '1.0 the saved scene holds the model');
	h.check(saved <= 12 * 1048576, `1.1 with a smaller file (${(saved / 1048576).toFixed(1)} MB)`);
	const live = await facts(A.page, 'Dragon');
	h.check(live.bytes === before.bytes && live.width === before.width, '1.2 the model on screen is unchanged');

	await A.page.evaluate(() => {
		window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
		return window.__tp.test.v1.autosave.saveNow();
	});
	await h.eventually(() => settled(A.page), (r) => r.dirty === false && !r.error, '2.0 the autosave is written', 60000);
	await h.freshReload(A);
	await h.answerRestore(A, 'restore', 20000);
	await h.eventually(() => facts(A.page, 'Dragon'), (f) => f?.bones === before.bones && f.clips === before.clips && f.width > 0 && f.width < before.width, `2.1 after a reload it is back with its ${before.bones} bones and smaller textures`, 60000);

	await place(A.page, 'Heavy', { padMb: 14 });
	await h.eventually(() => facts(A.page, 'Heavy'), (f) => f?.bones > 0, '3.0 a model that is big without its textures', 60000);
	const heavy = await facts(A.page, 'Heavy');
	await A.page.evaluate(() => window.__tp.test.v1.autosave.saveNow());
	await h.eventually(() => toasts(A.page), (t) => /"Heavy" is \d+ MB and smaller textures would not help, so it is saved whole/.test(t), '3.1 the person is told it is saved whole', 60000);
	await h.eventually(() => settled(A.page), (r) => r.dirty === false && !r.error, '3.2 the autosave is written', 60000);
	await h.freshReload(A);
	await h.answerRestore(A, 'restore', 20000);
	await h.eventually(() => facts(A.page, 'Heavy'), (f) => f?.bones === heavy.bones && f.bytes === heavy.bytes, '3.3 after a reload it is back whole', 60000);

	await h.finish(browser);
});
