// A LIGHT INSIDE A GROUP is picked like any mesh of the group: a click on a lit lantern selects the lantern.
//
// A light has nothing to raycast, so the editor tests a small wireframe handle at its place. That test ran
// before every object and selected the light itself, so a click on a lantern took the light alone and a drag
// left it behind; a locked layer did not stop it. Real mouse clicks on the handle's own pixel, a real gizmo drag:
//   1. the first click takes the group, a repeat on the same spot the light; Alt+click walks the same way;
//   2. a gizmo drag after one click moves the light and the lantern by the same amount;
//   3. a locked layer refuses the light, in a group and on its own;
//   4. a light on its own still takes the click at once.
// Run: APP_URL=https://localhost:7090/ npm run e2e -- light-in-group
const h = require('./helpers.cjs');

const selection = (page) =>
	page.evaluate(() => {
		let v;
		window.__tp.test.v1.selectedObjects.subscribe((x) => (v = x))();
		return v.slice();
	});

/** create with a real command, name and place it, return its uuid */
async function make(page, command, name, pos) {
	const uuid = await page.evaluate(async (command) => {
		const s = window.__tp.test.v1;
		const read = () => {
			let g;
			s.objectsGroup.subscribe((v) => (g = v))();
			return g.children;
		};
		const before = new Set(read().map((o) => o.uuid));
		s.commandsHandler.sceneCommand(command);
		for (let i = 0; i < 50; i++) {
			const made = read().find((o) => !before.has(o.uuid));
			if (made) return made.uuid;
			await new Promise((r) => setTimeout(r, 100));
		}
		return null;
	}, command);
	await page.waitForTimeout(700);
	await page.evaluate(
		({ uuid, name, pos }) => {
			const s = window.__tp.test.v1;
			let g;
			s.objectsGroup.subscribe((v) => (g = v))();
			const o = g.getObjectByProperty('uuid', uuid);
			o.name = name;
			o.position.fromArray(pos);
			delete o.userData.physics;
			o.updateMatrixWorld(true);
			s.objectsGroup.update((v) => v);
		},
		{ uuid, name, pos }
	);
	return uuid;
}

const worldOf = (page, uuid) =>
	page.evaluate((uuid) => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', uuid);
		o.updateWorldMatrix(true, false);
		return o.getWorldPosition(new s.THREE.Vector3()).toArray();
	}, uuid);

/** the pixel of an object's origin, and whether the light's handle is hit there */
const pixelOf = (page, uuid) =>
	page.evaluate((uuid) => {
		const s = window.__tp.test.v1;
		const T = s.THREE;
		let g, camera, renderer;
		s.objectsGroup.subscribe((v) => (g = v))();
		s.globalCamera.subscribe((v) => (camera = v))();
		s.globalRenderer.subscribe((v) => (renderer = v))();
		const p = g.getObjectByProperty('uuid', uuid).getWorldPosition(new T.Vector3()).project(camera);
		const rect = renderer.domElement.getBoundingClientRect();
		const x = rect.left + ((p.x + 1) / 2) * rect.width;
		const y = rect.top + ((1 - p.y) / 2) * rect.height;
		const ray = new T.Raycaster();
		ray.layers.enableAll();
		ray.setFromCamera(new T.Vector2(p.x, p.y), camera);
		let root = g;
		while (root.parent) root = root.parent;
		const handles = root.getObjectByName('light-proxies');
		const handle = !!handles && ray.intersectObject(handles, true).some((hit) => hit.object.visible && hit.object.userData.lightUuid === uuid);
		return { x, y, handle, onCanvas: document.elementFromPoint(x, y) === renderer.domElement };
	}, uuid);

const deselect = async (page) => {
	await page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject());
	await page.mouse.move(5, 300);
	await page.waitForTimeout(1700); // past the repeat window: the next click is a fresh one
};
const click = async (page, at) => {
	await page.mouse.click(at.x, at.y);
	await page.waitForTimeout(600); // past the double-click window, inside the repeat one
	return selection(page);
};
const same = (list, uuid) => list.length === 1 && list[0] === uuid;

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const { page } = await h.setupPage(browser, 'A', { context: { viewport: { width: 1440, height: 900 } } });
	await page.waitForFunction(() => !!window.__tp?.test.v1?.tidyActions && !!window.__tp.test.v1.gizmoFaces, null, { timeout: 60000 });

	// a cold dev server can hand over the page before the scene is mounted
	await page.waitForFunction(
		() => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
			return !!g;
		},
		null,
		{ timeout: 60000 }
	);
	const body = await make(page, '/create Box 0.6 0.6 0.6', 'Body', [0, 1, 0]);
	const light = await make(page, '/light point', 'Flame', [-1, 1.7, 0]);
	const lone = await make(page, '/light point', 'Lone', [3, 1, 0]);
	const lantern = await page.evaluate((ids) => {
		const s = window.__tp.test.v1;
		s.objectActions.applySelectionSet(ids);
		return s.objectActions.groupSelection();
	}, [body, light]);
	await page.waitForTimeout(800);
	await page.evaluate(() => window.__tp.test.v1.objectActions.flyTo([1, 2, 8], [1, 1, 0], 0));
	await page.waitForTimeout(1200);
	h.check(!!body && !!light && !!lone && !!lantern, '(premise) a lantern group of a box and a point light, and a light on its own');

	console.log('\n=== 1. the first click takes the group, going deeper takes the light ===');
	await deselect(page);
	const at = await pixelOf(page, light);
	const loneAt = await pixelOf(page, lone);
	h.check(at.onCanvas && at.handle && loneAt.onCanvas && loneAt.handle, '(premise) both pixels are the canvas and hit the light\'s handle | ' + JSON.stringify([at, loneAt]));
	const names = { [body]: 'body', [light]: 'light', [lone]: 'lone', [lantern]: 'lantern' };
	const say = (list) => JSON.stringify(list.map((u) => names[u] ?? u));
	let sel = await click(page, at);
	h.check(same(sel, lantern), 'a click on the light\'s handle selects the lantern | ' + say(sel));
	sel = await click(page, at);
	h.check(same(sel, light), 'a second click on the same spot selects the light in it | ' + say(sel));
	await deselect(page);
	await page.keyboard.down('Alt');
	sel = await click(page, at);
	const deeper = await click(page, at);
	await page.keyboard.up('Alt');
	h.check(same(sel, lantern) && same(deeper, light), 'Alt+click walks the same way: lantern, then light | ' + say(sel) + ' ' + say(deeper));

	console.log('\n=== 2. a drag moves the light and the lantern together ===');
	await deselect(page);
	await click(page, at);
	const before = [await worldOf(page, body), await worldOf(page, light)];
	// style B has drawn handles with a known screen point
	await page.evaluate(async () => (await window.__tp.test.v1.gizmoPrefs).gizmoStyle.set('B'));
	await page
		.waitForFunction(
			() => {
				let tc;
				window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
				return tc?._face?.style === 'B';
			},
			null,
			{ timeout: 15000 }
		)
		.catch(() => {});
	await page.waitForTimeout(300);
	const arrow = (along) =>
		page.evaluate(async (al) => {
			const s = window.__tp.test.v1;
			let tc;
			s.TControls.subscribe((v) => (tc = v))();
			return (await s.gizmoFaces).handlePoint(tc, 'arrows', 'X', al);
		}, along);
	const [a, b] = [await arrow(0.4), await arrow(0.9)];
	h.check(!!a && !!b, '(premise) the gizmo is up with its X arrow');
	if (a && b) {
		const from = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
		await page.mouse.move(from.x, from.y);
		await page.waitForTimeout(150);
		await page.mouse.down();
		await page.mouse.move(from.x + 40, from.y, { steps: 6 });
		await page.mouse.move(from.x + 110, from.y, { steps: 8 });
		await page.waitForTimeout(150);
		await page.mouse.up();
		await page.waitForTimeout(500);
	}
	const after = [await worldOf(page, body), await worldOf(page, light)];
	const moved = after.map((p, i) => p[0] - before[i][0]);
	h.check(moved[0] > 0.3 && Math.abs(moved[0] - moved[1]) < 0.01, 'the box and the light moved by the same amount | ' + JSON.stringify(moved));

	console.log('\n=== 3. a locked layer refuses the pick ===');
	const layer = await page.evaluate((ids) => {
		const t = window.__tp.test.v1.tidyActions;
		const id = t.addLayer('Lamps');
		t.setObjectsLayer(ids, id);
		t.updateLayer(id, { locked: true });
		return id;
	}, [lantern, lone]);
	await page.waitForTimeout(500);
	await deselect(page);
	const at2 = await pixelOf(page, light);
	h.check(at2.handle && at2.onCanvas, '(premise) the moved light\'s handle is under the pixel');
	sel = await click(page, at2);
	h.check(!sel.includes(light) && !sel.includes(lantern), 'locked: a click on the lantern\'s light selects neither | ' + say(sel));
	await deselect(page);
	sel = await click(page, loneAt);
	h.check(!sel.includes(lone), 'locked: a click on the light on its own does not select it | ' + say(sel));

	console.log('\n=== 4. unlocked, a light on its own takes the click ===');
	await page.evaluate((id) => window.__tp.test.v1.tidyActions.updateLayer(id, { locked: false }), layer);
	await page.waitForTimeout(500);
	await deselect(page);
	sel = await click(page, loneAt);
	h.check(same(sel, lone), 'a click selects the light on its own | ' + say(sel));

	await h.finish(browser);
});
