// fix-batch-2 (1.45.1): an HDRI dragged from the Explorer onto the viewport said "Audio/text
// items are used where they plug in" (explorerDrop's generic branch). 81 X3: it now becomes the sky
// at once (one environment edit) and says so, with a way to Environment.
const h = require('./helpers.cjs');

const toasts = (page) =>
	page.evaluate(
		() =>
			new Promise((r) =>
				window.__tp.test.v1.toastStore.subscribe((list) =>
					r(list.map((t) => (typeof t === 'string' ? { text: t, actions: [] } : { text: t.text, actions: (t.actions ?? []).map((a) => a.label) })))
				)()
			)
	);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;

	// a minimal Radiance header is enough: the drop never decodes it
	const id = await page.evaluate(async () => {
		const bytes = new TextEncoder().encode('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 1\n\u0080\u0080\u0080\u0081');
		const item = await window.__tp.test.v1.explorer.addItemFromBytes(bytes.buffer, 'sky-test.hdr', null);
		return item?.id ?? null;
	});
	h.check(!!id, '§0 an .hdr item is in the Explorer');
	const kind = await page.evaluate(
		(id) => new Promise((r) => window.__tp.test.v1.explorer.explorerItems.subscribe((l) => r(l.find((i) => i.id === id)?.kind))()),
		id
	);
	h.check(kind === 'hdri', `§0 ... of kind hdri (${kind})`);

	const vp = page.viewportSize() ?? { width: 1280, height: 720 };
	await page.evaluate(({ id, x, y }) => window.__tp.test.v1.explorerDrop.dropExplorerItem({ id, kind: 'hdri', name: 'sky-test.hdr' }, x, y), {
		id,
		x: Math.round(vp.width / 2),
		y: Math.round(vp.height * 0.7)
	});
	await page.waitForTimeout(300);
	const list = await toasts(page);
	const last = list[list.length - 1];
	h.check(!!last && /is now the sky/.test(last.text), `§1 the toast says the HDRI is now the sky (${last?.text})`);
	h.check(!list.some((t) => /Audio\/text items/.test(t.text)), '§1 ... not the audio/text line');
	h.check(last?.actions.includes('Open Environment'), '§1 ... with an "Open Environment" action');
	const src = await page.evaluate(() => window.__tp.test.v1.environment.presetPayload()?.hdri?.src ?? null);
	h.check(/^hash:/.test(src ?? ''), `§1 the environment sky is the dropped file (${src})`);

	// 81 X3: a 2:1 PNG on empty space asks first (sky or picture) instead of placing a plane
	const pid = await page.evaluate(async () => {
		const c = document.createElement('canvas');
		c.width = 1024;
		c.height = 512;
		const g = c.getContext('2d');
		g.fillStyle = '#4a7bd0';
		g.fillRect(0, 0, 1024, 512);
		const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
		const item = await window.__tp.test.v1.explorer.addItemFromBytes(await blob.arrayBuffer(), 'pano-test.png', null);
		return item?.id ?? null;
	});
	await page.evaluate(({ id, x, y }) => window.__tp.test.v1.explorerDrop.dropExplorerItem({ id, kind: 'image', name: 'pano-test.png' }, x, y), {
		id: pid,
		x: 12,
		y: 12
	});
	await page.waitForTimeout(500);
	const list2 = await toasts(page);
	const ask = list2[list2.length - 1];
	h.check(!!ask && /looks like a 360 photo/.test(ask.text), `§2 a 2:1 png asks about a 360 photo (${ask?.text})`);
	h.check(ask?.actions.includes('Use as sky') && ask?.actions.includes('Place as picture'), '§2 ... with Use as sky and Place as picture');

	h.check(h.pageErrors(A).length === 0, 'no page errors');
	await h.finish(browser);
});
