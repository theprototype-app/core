// 102b-embed (row 16) — MATERIAL VARIANTS end to end. Data + check: src/lib/materialVariantsCore.js; edits:
// materialVariants.js; flow: materialVariants.showVariantLocal (lazy from flowRuntime) (Set Variant); glTF: materialVariants.js (unit round trip).
//   1. Editor, two peers: Inspector > Variants saves two looks (Enter and the Save button), B receives the list,
//      a chip switches (A and B wear it), ONE undo puts the old look back on both.
//   2. AI (update_objects area `variants`, Free): on the Product shot template (scenes repo, 3 looks) the describe
//      answer lists Red / Teal / Graphite, a write of the name switches the knot, `variants.save` keeps a new look.
//   3. A /play frame of that template whose scene lets the parent page fire the public event `colour`:
//      On Page Event -> Set Variant (variant from the event value) turns the knot Graphite; a name that is not a
//      variant changes nothing.
// Run: APP_URL='https://localhost:8048/' PRODUCT_TPSCENE=<scenes>/templates/product-shot/scene.tpscene npm run e2e -- material-variants
const fs = require('fs');
const path = require('path');
const h = require('./helpers.cjs');
const { zipSync, unzipSync, strToU8, strFromU8 } = require('fflate');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

// 197-int: the battery's scenes checkout (battery.json refs.scenes = scenes main with the product-shot variants) is the
// fixture; PRODUCT_TPSCENE still wins
const TPSCENE =
	process.env.PRODUCT_TPSCENE ||
	(process.env.SCENES_DIR
		? path.join(process.env.SCENES_DIR, 'templates/product-shot/scene.tpscene')
		: path.join(process.env.HOME, '.code/theprototype-app/wt-mac-102b-embed-scenes/templates/product-shot/scene.tpscene'));

/** the colour (hex) an object's first material wears, and its variants list @param {any} page @param {string} uuid */
const stateOf = (page, uuid) =>
	page.evaluate(
		(u) =>
			new Promise((r) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) => {
					const o = g?.getObjectByProperty('uuid', u);
					const m = Array.isArray(o?.material) ? o.material[0] : o?.material;
					const v = o?.userData?.variants;
					r({ colour: m?.color?.getHexString?.() ?? null, active: v?.active ?? null, names: (v?.looks ?? []).map((l) => l.name) });
				})()
			),
		uuid
	);

async function answer(page, text, word) {
	const toast = page.locator('.tp-toast').filter({ hasText: text }).last();
	await toast.waitFor({ timeout: 30000 });
	if (!(await h.pressArmed(toast.getByRole('button', { name: word, exact: true }), { timeout: 30000 }))) throw new Error('the "' + word + '" button took no press'); // a question's buttons wait, then take a real press
}

h.run(async () => {
	if (!fs.existsSync(TPSCENE)) {
		console.log('FIXTURE MISSING ' + TPSCENE);
		process.exit(2);
	}
	const template = JSON.parse(strFromU8(unzipSync(new Uint8Array(fs.readFileSync(TPSCENE)))['session.json']));
	const knot = template.objects.find((o) => o.object?.name === 'Product');
	const KNOT = knot.object.uuid;
	const browser = await h.launch();

	// ---- 1: the editor, two peers ---------------------------------------------------------------------
	console.log('\n=== 1. Inspector > Variants, two peers, one undo ===');
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	const box = await A.page.evaluate(async () => {
		window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
		const g = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
		return g.children[g.children.length - 1].uuid;
	});
	await h.eventually(() => stateOf(B.page, box), (s) => s.colour !== null, '1. the box reached B');
	const paint = (hex) =>
		A.page.evaluate(
			([u, c]) =>
				new Promise((r) =>
					window.__tp.test.v1.objectsGroup.subscribe((g) => {
						g.getObjectByProperty('uuid', u).material.color.set(c);
						r(true);
					})()
				),
			[box, hex]
		);
	await A.page.evaluate(async (u) => {
		window.__tp.test.v1.inspectorClose.set(false);
		window.__tp.test.v1.objectActions.selectObject(u, true); // opens the properties panel on it (inspector-multi-edit's way)
	}, box);
	const field = A.page.locator('#variants-name');
	await field.waitFor({ timeout: 20000, state: 'attached' });
	await field.scrollIntoViewIfNeeded();
	h.check((await A.page.locator('#variants-empty').count()) === 1, '1. the section says there are no variants yet');
	await paint('#ff0000');
	await field.fill('Red');
	await field.press('Enter');
	await paint('#0000ff');
	await field.fill('Blue');
	await A.page.locator('#variants-save').click();
	await h.eventually(() => stateOf(A.page, box), (s) => s.names.join() === 'Red,Blue' && s.active === 'Blue', '1. Enter and Save kept two looks, Blue active');
	h.check((await A.page.locator('#variants-chips [data-variant="Blue"] button[aria-pressed="true"]').count()) === 1, '1. the Blue chip shows pressed');
	await h.eventually(() => stateOf(B.page, box), (s) => s.names.join() === 'Red,Blue', '1. B received the list (objectparams variants)');
	await A.page.locator('#variants-chips [data-variant="Red"] button').first().click();
	await h.eventually(() => stateOf(A.page, box), (s) => s.colour === 'ff0000' && s.active === 'Red', '1. the Red chip switches A');
	await h.eventually(() => stateOf(B.page, box), (s) => s.colour === 'ff0000' && s.active === 'Red', '1. ... and B wears Red too');
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => stateOf(A.page, box), (s) => s.colour === '0000ff' && s.active === 'Blue', '1. ONE undo puts Blue back (look and active name)');
	await h.eventually(() => stateOf(B.page, box), (s) => s.colour === '0000ff' && s.active === 'Blue', '1. ... on B as well');
	await B.ctx.close();
	await A.ctx.close();

	// ---- 2: the AI half on the template ------------------------------------------------------------------
	console.log('\n=== 2. AI: update_objects area variants on the Product shot template ===');
	const C = await h.setupPage(browser, 'C');
	await C.page.evaluate((p) => window.__tp.test.v1.sessions.applySession(p), template);
	await h.eventually(() => stateOf(C.page, KNOT), (s) => s.names.join() === 'Red,Teal,Graphite' && s.active === 'Red', '2. the template knot holds Red / Teal / Graphite (Red active)');
	await C.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(C.page);
	await installProvider(C.page);
	await C.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(C), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}) => {
		const id = 'c' + ++seq;
		relay.call(id, tool, args, 'edit');
		const a = await relay.answer(id, 60000);
		return a?.type === 'result' ? a.result : { error: a?.error?.message ?? JSON.stringify(a) };
	};
	const short = (x) => JSON.stringify(x).slice(0, 500);
	const row = (res) => res?.updated?.[0] ?? res;
	/** a write, through the ask when there is one */
	const write = async (set) => {
		let r = row(await call('update_objects', { updates: [{ uuid: KNOT, set }] }));
		if (r?.needsConfirm) {
			await answer(C.page, /./, 'Allow');
			r = row(await call('update_objects', { updates: [{ uuid: KNOT, confirmId: r.confirmId, wait: 30 }] }));
		}
		return r;
	};
	const desc = await call('list_scene', { describe: KNOT });
	const area = desc?.areas?.find((a) => a.area === 'variants');
	const names = area?.fields?.find((f) => f.path === 'variants.names');
	h.check(!!area && JSON.stringify(names?.value ?? names) .includes('Graphite'), '2. describe lists the variants area with the names: ' + short(area?.fields));
	const sw = await write({ variants: 'Teal' });
	h.check(sw?.ok !== false, '2. the write applied: ' + short(sw));
	await h.eventually(() => stateOf(C.page, KNOT), (s) => s.colour === '1f7a8c' && s.active === 'Teal', '2. variants = "Teal" switches the knot (Free)');
	const miss = await write({ variants: 'Purple' });
	h.check(JSON.stringify(miss).includes('no variant'), '2. an unknown name is refused and says which exist: ' + short(miss));
	await C.page.evaluate((u) => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => { g.getObjectByProperty('uuid', u).material.color.set('#c0c0c0'); r(true); })()), KNOT);
	await write({ 'variants.save': 'Silver' });
	await h.eventually(() => stateOf(C.page, KNOT), (s) => s.names.join() === 'Red,Teal,Graphite,Silver' && s.active === 'Silver', '2. variants.save keeps what it wears as a 4th look');
	await C.ctx.close();

	// ---- 3: Play in a frame, the parent page picks the colour ----------------------------------------------
	console.log('\n=== 3. framed /play: On Page Event -> Set Variant ===');
	const ORIGIN = new URL(h.URL).origin;
	const graph = {
		nodes: [
			{ id: 'pe', type: 'onpageevent', position: { x: 0, y: 0 }, data: { name: 'colour', pulse: 0.3 } },
			{ id: 'os', type: 'objectselector', position: { x: 0, y: 200 }, data: { selected: KNOT } },
			{ id: 'sv', type: 'setvariant', position: { x: 300, y: 0 }, data: { variant: '' } }
		],
		edges: [
			{ id: 'e-t', source: 'pe', target: 'sv', targetHandle: 'trigger' },
			{ id: 'e-v', source: 'pe', sourceHandle: 'value', target: 'sv', targetHandle: 'variant' },
			{ id: 'e-o', source: 'os', target: 'sv', targetHandle: 'object' }
		]
	};
	// the template saves `graphs` (scene graph keyed 'scene'), which wins over top-level nodes / edges
	const played = { ...template, graphs: { ...template.graphs, scene: graph }, nodes: graph.nodes, edges: graph.edges, embed: { origins: [ORIGIN], events: ['colour'], values: [] } };
	const zipped = Buffer.from(zipSync({ 'session.json': strToU8(JSON.stringify(played)) }));
	const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
	await ctx.addInitScript(() => {
		try {
			localStorage.setItem('hasSeenDisclaimer', 'true');
			localStorage.setItem('hasSeenWelcome', 'true');
			localStorage.setItem('debugStores', 'true');
		} catch {}
	});
	await ctx.route('**/e2e-scenes/*.tpscene', (route) => route.fulfill({ status: 200, contentType: 'application/zip', body: zipped }));
	const page = await ctx.newPage();
	const errors = [];
	page.on('pageerror', (e) => errors.push(String(e)));
	await page.goto(`${h.URL}__frame-parent`, { waitUntil: 'domcontentloaded' });
	const sceneUrl = `${h.URL}e2e-scenes/variants.tpscene`;
	await page.setContent(
		`<script>window.__got = []; window.__embed = []; addEventListener('message', (e) => { if (!e.data) return; if (e.data.type === 'tp-play') window.__got.push(e.data.event); if (e.data.type === 'tp-embed') window.__embed.push(e.data); });</script>` +
			`<iframe id="f" src="${h.URL}play?scene=${encodeURIComponent(sceneUrl)}" style="width:640px;height:400px"></iframe>`,
		{ waitUntil: 'commit' }
	);
	await h.eventually(() => page.evaluate(() => window.__got), (v) => v.includes('loaded'), '3. the parent hears tp-play loaded', 120000);
	const send = (msg) => page.evaluate((m) => document.getElementById('f').contentWindow.postMessage(m, '*'), msg);
	const frame = page.frames().find((f) => f.url().includes('/play'));
	const knotIn = () => (frame ? stateOf(frame, KNOT) : Promise.resolve({ colour: null }));
	// /play publishes the debug hook from a lazy import (PlayApp), after "loaded": wait for it before the first read,
	// or a slow page (a dev server) fails the read itself with "__tp.test is undefined"
	await h.eventually(() => (frame ? frame.evaluate(() => !!(/** @type {any} */ (window).__tp?.test?.v1?.objectsGroup)).catch(() => false) : Promise.resolve(false)), (v) => v === true, '3. the frame published its test hook', 60000);
	await send({ type: 'tp-embed', v: 1, op: 'hello' });
	await h.eventually(() => page.evaluate(() => window.__embed), (v) => v.some((m) => m.op === 'ready'), '3. hello -> ready');
	await h.eventually(knotIn, (s) => s.colour === 'c1272d', '3. the knot starts Red in Play');
	await send({ type: 'tp-embed', v: 1, op: 'fire-event', name: 'colour', value: 'Graphite' });
	await h.eventually(knotIn, (s) => s.colour === '2b2d31', '3. fire-event colour "Graphite" -> Set Variant shows Graphite');
	h.check((await knotIn()).active === 'Red', '3. ... locally: the saved active variant is unchanged');
	await send({ type: 'tp-embed', v: 1, op: 'fire-event', name: 'colour', value: 'Purple' });
	await page.waitForTimeout(800);
	h.check((await knotIn()).colour === '2b2d31', '3. a name that is not a variant changes nothing');
	await send({ type: 'tp-embed', v: 1, op: 'fire-event', name: 'colour', value: 'Teal' });
	await h.eventually(knotIn, (s) => s.colour === '1f7a8c', '3. fire-event colour "Teal" -> Teal');
	h.check(errors.length === 0, '3. no page errors: ' + errors.slice(0, 2).join(' | '));
	await ctx.close();
	await h.finish(browser);
});
