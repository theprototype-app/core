// THE VR MENU IS ONE LIST (vr/menuList.js), and the round menu only draws it. Emulated Quest 3.
//   1. the first page: the list's items are the sectors that are drawn, in order, with the same words
//   2. every page that an item opens: the same; an item's press is the press the laser makes
//   3. an item's state follows the app (lit, greyed), read when asked
//   4. the way out: Close on the first page, Selected with a selection, Back on a page
// Run: APP_URL=https://localhost:7700/ node tests/e2e/vr-menu-list-iwer.test.cjs
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { init: iwer.initScript(), context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;
	const g = (fn, arg) => page.evaluate(fn, arg);
	await iwer.enter(page);
	await g(() => window.__tp.test.v1.vrMenuHand.set('right'));
	await iwer.pose(page, 'right', [0.2, 1.25, -0.35]);
	await iwer.pose(page, 'left', [-0.2, 1.25, -0.35]);
	await iwer.frames(page, 4);

	/** the list's page, as plain data */
	const list = (hasSelection = false) => g((hasSelection) => {
		const s = window.__tp.test.v1; let ring; s.vrRadialMenu.activeRing.subscribe((v) => (ring = v))();
		const p = s.menuList.menuPage(ring, hasSelection);
		return { page: p.page, title: p.title, out: { id: p.out.id, words: p.out.words }, items: p.items.map((i) => ({ id: i.id, words: i.words, page: i.page, on: i.on, off: i.off, value: i.value })) };
	}, hasSelection);
	/** what the round menu draws: its sectors in the order they go round (clockwise from the top), its words, its hub */
	const drawn = () => g(() => {
		const s = window.__tp.test.v1; let sc; s.globalScene.subscribe((v) => (sc = v))();
		const menu = sc.getObjectByName('vr-quick-menu'); if (!menu) return null;
		const tiles = [], words = [];
		menu.traverse((o) => {
			if (o.name?.startsWith('vrmenu-') && o.name !== 'vrmenu-chat-badge') tiles.push({ id: o.name.slice(7), ring: o.geometry?.type === 'RingGeometry', start: o.geometry?.parameters?.thetaStart ?? 0, len: o.geometry?.parameters?.thetaLength ?? 0 });
			if (typeof o.text === 'string' && o.text) words.push(o.text);
		});
		// a sector's middle as an angle clockwise from 12 o'clock
		const clock = (t) => ((Math.PI / 2 - (t.start + t.len / 2)) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
		return { sectors: tiles.filter((t) => t.ring).sort((a, b) => clock(a) - clock(b)).map((t) => t.id), hub: tiles.find((t) => !t.ring)?.id ?? null, words };
	});
	const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
	const wordsOf = (l) => [...(l.title ? [l.title] : []), ...l.items.flatMap((i) => [i.page ? i.words + ' ›' : i.words, ...(i.value ? [i.value] : [])]), l.out.words];
	const ringNow = () => g(() => { let v; window.__tp.test.v1.vrRadialMenu.activeRing.subscribe((x) => (v = x))(); return v; });

	// --- 1. the first page, opened by the menu button ---
	await iwer.button(page, 'right', 'b-button', true); await iwer.frames(page, 4);
	await iwer.button(page, 'right', 'b-button', false); await iwer.frames(page, 10);
	await h.eventually(drawn, (d) => !!d && d.sectors.length >= 8, 'premise: the menu button opens the round menu', 8000);
	let l = await list(), d = await drawn();
	h.check(l.items.length >= 8 && same(l.items.map((i) => i.id), d.sectors), `the first page: the list's items are the drawn sectors, in order (${l.items.map((i) => i.id).join()} | ${d.sectors.join()})`);
	h.check(same([...wordsOf(l)].sort(), [...d.words].sort()), `with the same words (${wordsOf(l).length} of the list, ${d.words.length} drawn)`);
	h.check(l.out.id === 'close' && d.hub === 'close', `the way out of the first page is Close (${l.out.id}, drawn ${d.hub})`);

	// --- 2. every page an item opens ---
	const pages = l.items.filter((i) => i.page);
	h.check(pages.length >= 4, `premise: the first page has items that open pages (${pages.map((i) => i.page).join()})`);
	const seen = new Set(['root']);
	const queue = pages.map((i) => ({ from: 'root', id: i.id, page: i.page }));
	let walked = 0, bad = [];
	while (queue.length) {
		const step = queue.shift();
		if (seen.has(step.page)) continue;
		seen.add(step.page);
		// get to the page the item is on, then press the item through the list
		await g((from) => { const s = window.__tp.test.v1; s.vrRadialMenu.resetRings(); if (from !== 'root') s.vrRadialMenu.pushRing(from); }, step.from);
		await iwer.frames(page, 4);
		await g(({ from, id }) => { const s = window.__tp.test.v1; s.menuList.menuPage(from, false).items.find((i) => i.id === id).press(); }, step);
		await iwer.frames(page, 8);
		if ((await ringNow()) !== step.page) { bad.push(`${step.id} did not open ${step.page}`); continue; }
		// the page draws a few frames after it opens: wait for it (no row of its own; the comparison below is the row)
		for (let n = 0; n < 20; n++) {
			const [x, y] = [await list(), await drawn()];
			if (y && same(x.items.map((i) => i.id), y.sectors) && same([...wordsOf(x)].sort(), [...y.words].sort())) break;
			await iwer.frames(page, 3);
		}
		const [a, b] = [await list(), await drawn()];
		if (!same(a.items.map((i) => i.id), b.sectors)) bad.push(`${step.page}: list ${a.items.map((i) => i.id).join()} | drawn ${b.sectors.join()}`);
		else if (!same([...wordsOf(a)].sort(), [...b.words].sort())) bad.push(`${step.page}: words differ`);
		else if (a.out.id !== 'back' || b.hub !== 'back') bad.push(`${step.page}: way out ${a.out.id} / ${b.hub}`);
		walked++;
		for (const i of a.items) if (i.page && !seen.has(i.page)) queue.push({ from: step.page, id: i.id, page: i.page });
	}
	h.check(walked >= 8 && bad.length === 0, `${walked} pages opened by an item's press: each draws the list's items and words, the way out is Back (${bad.slice(0, 3).join('; ') || 'none differs'})`);

	// an item that acts: its press does the job
	await g(() => window.__tp.test.v1.vrRadialMenu.resetRings()); await iwer.frames(page, 6);
	const count = () => g(() => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((grp) => r(grp.children.length))()));
	const n0 = await count();
	await g(() => { const s = window.__tp.test.v1; s.menuList.menuPage('add', false).items.find((i) => i.id === 'box').press(); });
	await h.eventually(count, (n) => n === n0 + 1, "an item's press does the item's job (Add, Cube: one more object)", 6000);

	// --- 3. state follows the app ---
	const item = await g(() => { const s = window.__tp.test.v1; const i = s.menuList.menuPage('scene', false).items.find((x) => x.id === 'grid'); const a = i.on; s.showGrid.update((v) => !v); const b = i.on; s.showGrid.update((v) => !v); return { a, b, c: i.on }; });
	h.check(item.a !== item.b && item.a === item.c, `an item's lit state is read when asked: Grid follows the grid (${JSON.stringify(item)})`);
	const off = await g(() => { const s = window.__tp.test.v1; const i = s.menuList.menuPage('tools', false).items.find((x) => x.id === 'physics'); const a = i.off; s.physics.remoteSimulating.set(true); const b = i.off; s.physics.remoteSimulating.set(false); return { a, b }; });
	h.check(off.a === false && off.b === true, `and its greyed state: Simulate physics while somebody else runs it (${JSON.stringify(off)})`);

	// an item carries its icon and the shape it asks for; a shape the app does not know is not passed on
	const shaped = await g(async () => {
		const s = window.__tp.test.v1, m = s.menuList;
		s.vrRadialMenu.registerVRMenuEntry({ id: 't:pill', group: 'tlist', label: 'Pill', icon: 'circle', shape: 'pill' });
		s.vrRadialMenu.registerVRMenuEntry({ id: 't:odd', group: 'tlist', label: 'Odd', shape: 'star<script>' });
		const items = m.menuPage('tlist', false).items.map((i) => [i.id, i.icon, i.shape]);
		s.vrRadialMenu.unregisterVRMenuEntry('t:pill', 'tlist'); s.vrRadialMenu.unregisterVRMenuEntry('t:odd', 'tlist');
		return { items, add: m.menuPage('add', false).items.every((i) => typeof i.icon === 'string' && i.icon && i.shape === null), shapes: m.MENU_SHAPES };
	});
	h.check(same(shaped.items, [['t:pill', 'circle', 'pill'], ['t:odd', null, null]]) && shaped.add && shaped.shapes.length === 6, `an item carries its icon and its shape; an unknown shape is dropped (${JSON.stringify(shaped.items)})`);

	// --- 4. the way out ---
	const outs = await g(() => { const m = window.__tp.test.v1.menuList; return [m.menuPage('root', false).out.id, m.menuPage('root', true).out.id, m.menuPage('add', false).out.id]; });
	h.check(same(outs, ['close', 'nav:object', 'back']), `the way out: Close, Selected with a selection, Back on a page (${outs.join()})`);
	await g(() => { const s = window.__tp.test.v1; s.vrRadialMenu.resetRings(); s.vrRadialMenu.pushRing('add'); }); await iwer.frames(page, 6);
	await g(() => window.__tp.test.v1.menuList.menuPage('add', false).out.press()); await iwer.frames(page, 6);
	h.check((await ringNow()) === 'root', 'pressing Back goes back one page');
	await g(() => window.__tp.test.v1.menuList.menuPage('root', false).out.press()); await iwer.frames(page, 6);
	h.check((await g(() => { let v; window.__tp.test.v1.vrMenuOpen.subscribe((x) => (v = x))(); return v; })) === false, 'pressing Close closes the menu');

	await iwer.exit(page);
	await h.finish(browser);
});
