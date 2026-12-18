// plan 81: Ctrl/Cmd+V of a picture or file over the 3D view adds it like a drop (picture plane, a 2:1
// PNG offers "Use as sky", a model file imports); never while a text field has focus; a viewer cannot add.
const h = require('./helpers.cjs');

const OBJ = 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n';

const names = (page) =>
	page.evaluate(() => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(g.children.map((c) => c.name)))()));
const toasts = (page) =>
	page.evaluate(
		() =>
			new Promise((r) =>
				window.__tp.test.v1.toastStore.subscribe((list) =>
					r(list.map((t) => (typeof t === 'string' ? { text: t, actions: [] } : { text: t.text, actions: (t.actions ?? []).map((a) => a.label) })))
				)()
			)
	);

/** dispatch a synthetic paste carrying one generated file; returns whether the app cancelled it */
const paste = (page, spec) =>
	page.evaluate(async (spec) => {
		let file;
		if (spec.kind === 'png') {
			const c = document.createElement('canvas');
			c.width = spec.w;
			c.height = spec.h;
			const g = c.getContext('2d');
			g.fillStyle = '#c04040';
			g.fillRect(0, 0, spec.w, spec.h);
			const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
			file = new File([blob], spec.name, { type: 'image/png' });
		} else {
			file = new File([spec.text], spec.name, { type: 'model/obj' });
		}
		const dt = new DataTransfer();
		dt.items.add(file);
		const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
		(spec.target ? document.querySelector(spec.target) : document.body).dispatchEvent(ev);
		return ev.defaultPrevented;
	}, spec);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;

	// §1 a text field has focus: the paste stays the field's (not cancelled, nothing added)
	await page.evaluate(() => {
		const i = document.createElement('input');
		i.id = 'paste-probe';
		document.body.appendChild(i);
		i.focus();
	});
	const before = await names(page);
	const cancelled = await paste(page, { kind: 'png', name: 'typed.png', w: 64, h: 64, target: '#paste-probe' });
	await page.waitForTimeout(600);
	h.check(!cancelled, '§1 a paste into a focused text field is left alone');
	h.check((await names(page)).length === before.length, '§1 ... and nothing is added');
	await page.evaluate(() => document.querySelector('#paste-probe').remove());

	// §2 a picture over the 3D view: a picture plane
	await page.evaluate(() => document.activeElement?.blur?.());
	const c2 = await paste(page, { kind: 'png', name: 'shot.png', w: 64, h: 32 });
	await h.eventually(() => names(page), (n) => n.includes('shot'), '§2 a pasted picture becomes a picture plane');
	h.check(c2, '§2 ... and the paste is taken');

	// §3 a 2:1 PNG offers Use as sky (on empty space: clear the picture the centre now holds)
	await page.evaluate(() => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(g.children.slice().forEach((c) => g.remove(c))))()));
	await paste(page, { kind: 'png', name: 'pano.png', w: 1024, h: 512 });
	await page.waitForTimeout(4000);
	const t3 = (await toasts(page)).find((t) => /looks like a 360 photo/.test(t.text));
	h.check(!!t3 && t3.actions.includes('Use as sky'), '§3 a pasted 2:1 PNG offers Use as sky', JSON.stringify((await toasts(page)).map((t) => t.text)));

	// §4 a model file imports
	await paste(page, { kind: 'obj', name: 'tri.obj', text: OBJ });
	await h.eventually(() => names(page), (n) => n.some((x) => /tri/.test(x)), '§4 a pasted .obj is imported');

	// §5 a viewer cannot add
	const hasRoles = await page.evaluate(() => !!window.__tp.test.v1.cloudHooks?.rolesInfo);
	if (hasRoles) {
		await page.evaluate(() => window.__tp.test.v1.cloudHooks.rolesInfo.set({ myRole: 'viewer', roleOf: () => 'viewer' }));
		const n0 = (await names(page)).length;
		await paste(page, { kind: 'png', name: 'viewer.png', w: 64, h: 64 });
		await page.waitForTimeout(800);
		h.check((await names(page)).length === n0, '§5 a viewer pasting adds nothing');
		h.check((await toasts(page)).some((t) => /View only/.test(t.text)), '§5 ... and is told why');
		await page.evaluate(() => window.__tp.test.v1.cloudHooks.rolesInfo.set(null));
	} else {
		h.check(false, '§5 FIXTURE MISSING: no cloudHooks.rolesInfo to make a viewer');
	}

	h.check(h.pageErrors(A).length === 0, 'no page errors');
	await h.finish(browser);
});
