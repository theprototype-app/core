// A scene file that is refused, damaged or too big to write says so, and the scene on screen stays as it was.
// Before this, a refused open ended in the console only and a failed save gave no reason.
const h = require('./helpers.cjs');
const { zipSync, strToU8 } = require('fflate');

/** a small file whose repeats expand past 50 MB: one mesh of about 1 MB named 60 times */
function bigWhenOpened() {
	const array = Array.from({ length: 180000 }, (_, i) => (i % 97) / 7);
	const shared = { type: 'BufferGeometry', data: { attributes: { position: { itemSize: 3, type: 'Float32Array', array, normalized: false } } } };
	const uses = Math.ceil((52 * 1024 * 1024) / JSON.stringify(shared).length);
	const objects = Array.from({ length: uses }, (_, i) => ({
		metadata: { version: 4.6, type: 'Object', generator: 'Object3D.toJSON' },
		geometries: [{ uuid: 'g' + i, type: 'BoxGeometry', width: 1, height: 1, depth: 1, sharedGeometry: 0 }],
		materials: [{ uuid: 'm' + i, type: 'MeshStandardMaterial' }],
		object: { uuid: 'o' + i, type: 'Mesh', name: 'Tree ' + i, geometry: 'g' + i, material: 'm' + i }
	}));
	return Buffer.from(zipSync({ 'session.json': strToU8(JSON.stringify({ format: 1, name: 'Forest', objects, sharedGeometries: [shared] })) }));
}

const names = (page) =>
	page.evaluate(() => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r((g?.children ?? []).map((c) => c.name)))()));
const toasts = (page) => page.evaluate(() => [...document.querySelectorAll('.tp-toast-text')].map((t) => t.textContent ?? '').join('\n'));
const open = (page, name, buffer) => page.locator('#load-file').setInputFiles({ name, mimeType: 'application/zip', buffer });

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await A.page.evaluate(() => {
		window.__tp.test.v1.closeMenu.set(false);
		window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
	});
	await h.eventually(() => names(A.page), (n) => n.includes('Box'), '0.0 a scene to keep (Box)');

	await open(A.page, 'forest.tpscene', bigWhenOpened());
	await h.eventually(() => toasts(A.page), (t) => /"forest\.tpscene" was not opened: .*50 MB.*did not change/.test(t), '1.0 a file past the limit says why');
	h.check((await names(A.page)).join() === 'Box', '1.1 the scene on screen is unchanged');

	await open(A.page, 'broken.tpscene', Buffer.from('not a zip'));
	await h.eventually(() => toasts(A.page), (t) => /"broken\.tpscene" was not opened: it is damaged/.test(t), '2.0 a damaged file says so');
	h.check((await names(A.page)).join() === 'Box', '2.1 the scene on screen is unchanged');

	// the engine's own error for text past its limit, for the scene file only (a real one costs gigabytes)
	await A.page.evaluate(() => {
		const real = JSON.stringify;
		/** @type {any} */ (window).__realStringify = real;
		JSON.stringify = function (v, ...rest) {
			if (v && typeof v === 'object' && 'formatMinor' in v && Array.isArray(v.objects)) throw new RangeError('Invalid string length');
			return real.call(this, v, ...rest);
		};
		void window.__tp.test.v1.fileHandler.save('tpscene');
	});
	await h.eventually(() => toasts(A.page), (t) => /Scene not saved: the scene is too big for one file\. Your scene is still open/.test(t), '3.0 a save that is too big says so');
	await A.page.evaluate(() => {
		JSON.stringify = /** @type {any} */ (window).__realStringify;
	});
	h.check((await names(A.page)).join() === 'Box', '3.1 the scene is still there');
	const download = A.page.waitForEvent('download', { timeout: 30000 });
	await A.page.evaluate(() => void window.__tp.test.v1.fileHandler.save('tpscene'));
	h.check(!!(await download), '3.2 the next save downloads the file');

	await h.finish(browser);
});
