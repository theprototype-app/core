// 102b-embed (row 11) — THE EMBED API: the web page around an embedded scene sets a public stored
// value, fires a public game event and hears both, through `tp-embed` v1 postMessages. The handler is
// src/lib/play/embedApi.js (four guards: origin, rate, schema, public); its unit test has one case per
// guard (tests/unit/embedApi.test.js). This suite holds the wiring end to end:
//   1. AI (update_objects on "scene", area `embed`): the public event / value lists are written after the
//      person allows the scene ask; `embed.origins` is read-only to the AI; `embed.prepareOrigins` only
//      PREPARES (nothing live) until the person presses Confirm in Publish > Settings (a real click).
//   2. A /play frame whose scene names the parent's origin: hello -> ready (lists), fire-event `ping` ->
//      On Page Event -> Send to Page `pong` carries the value back, set-value `colour` -> the page hears
//      the stored value, a name that is not public -> refused, and the one-way tp-play notices still arrive.
//   3. The same scene with NO origins (every scene published before this): no listener — hello gets no
//      answer — while tp-play notices arrive exactly as before.
//   4. (runs at the end of 1, on the same page) the Publish check names a local page in the list and a page
//      waiting for Confirm (read by the AI through show {publish, state: check}, and on the Publish tab, whose
//      fix opens Publish > Settings); Clear objects (not a load) empties the lists, its Undo brings them back.
// Run: APP_URL='https://localhost:8048/' npm run e2e -- embed-api
const h = require('./helpers.cjs');
const { zipSync, strToU8 } = require('fflate');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

/** @param {any} page */
const embedState = (page) =>
	page.evaluate(async () => {
		const m = await window.__tp.test.v1.embedSettings;
		let s, p;
		m.embedSettings.subscribe((v) => (s = v))();
		m.pendingOrigins.subscribe((v) => (p = v))();
		return { ...s, pending: p };
	});

async function answer(page, text, word) {
	const toast = page.locator('.tp-toast').filter({ hasText: text }).last();
	await toast.waitFor({ timeout: 30000 });
	if (!(await h.pressArmed(toast.getByRole('button', { name: word, exact: true }), { timeout: 30000 }))) throw new Error('the "' + word + '" button took no press'); // a question's buttons wait, then take a real press
}

h.run(async () => {
	const browser = await h.launch();
	const ORIGIN = new URL(h.URL).origin;

	// ---- 1: the AI half -------------------------------------------------------------------------------
	console.log('\n=== 1. AI: update_objects scene embed.* ===');
	const A = await h.setupPage(browser, 'A');
	await A.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(A.page);
	await installProvider(A.page);
	await A.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}) => {
		const id = 'c' + ++seq;
		relay.call(id, tool, args, 'edit');
		const a = await relay.answer(id, 60000);
		return a?.type === 'result' ? a.result : { error: a?.error?.message ?? JSON.stringify(a) };
	};
	const short = (x) => JSON.stringify(x).slice(0, 600);
	const row = (res) => res?.updated?.[0] ?? res;

	const desc = await call('list_scene', { describe: 'scene' });
	const embedArea = desc?.areas?.find((a) => a.area === 'embed');
	h.check(!!embedArea && embedArea.fields.some((f) => f.path === 'embed.events') && embedArea.fields.some((f) => f.path === 'embed.prepareOrigins'), '1. describe "scene" lists the embed area: ' + short(embedArea?.fields?.map((f) => f.path)));

	const ro = row(await call('update_objects', { updates: [{ uuid: 'scene', set: { 'embed.origins': ORIGIN } }] }));
	h.check(ro?.ok === false && ro.errors?.some((e) => /embed\.origins: read-only/.test(e)), '1. embed.origins is read-only to the AI: ' + short(ro));

	const asked = row(await call('update_objects', { updates: [{ uuid: 'scene', set: { 'embed.events': 'ping, pong', 'embed.values': 'colour', 'embed.prepareOrigins': ORIGIN + ', http://evil.example' } }] }));
	h.check(asked?.needsConfirm === true, '1. a scene embed write asks the person first: ' + short(asked));
	await answer(A.page, /scene settings: embed\./, 'Allow');
	const applied = row(await call('update_objects', { updates: [{ uuid: 'scene', confirmId: asked.confirmId, wait: 30 }] }));
	h.check(applied?.ok === true || applied?.status === 'allowed', '1. Allow, re-call: applied: ' + short(applied));
	h.check(applied?.errors?.some?.((e) => /kept 1 of 2/.test(e)) ?? false, '1. ... and says it kept 1 of 2 origins (http on a public host refused): ' + short(applied?.errors));
	let st = await embedState(A.page);
	h.check(st.events.join() === 'ping,pong' && st.values.join() === 'colour', '1. events and values are set (Free tier): ' + short(st));
	h.check(st.origins.length === 0 && st.pending.join() === ORIGIN, '1. the origin is only PREPARED, nothing live: ' + short(st));

	await A.page.evaluate(async () => {
		const s = await window.__tp.test.v1.exportStores;
		s.publishExportTab.set('settings');
		s.publishExportOpen.set(true);
	});
	await A.page.locator('#embed-pending').waitFor({ timeout: 15000 });
	h.check((await A.page.locator('#embed-pending').textContent()).includes(ORIGIN), '1. Publish > Settings shows what the AI prepared');
	await A.page.locator('#embed-pending-confirm').click();
	st = await embedState(A.page);
	h.check(st.origins.join() === ORIGIN && st.pending.length === 0, '1. the person\'s Confirm applies it: ' + short(st));
	await A.page.locator('#embed-origin-input').fill('https://shop.example/path');
	await A.page.keyboard.press('Enter');
	h.check(await A.page.locator('#embed-origin-error').isVisible(), '1. a page address with a path is refused in the dialog (keyboard: Enter)');

	// ---- 4: the Publish check names the list; a Clear takes it, Undo brings it back -------------------
	console.log('\n=== 4. Publish check rows; Clear resets the lists, Undo restores them ===');
	const LOCAL = 'http://localhost:5173';
	const SHOP = 'https://shop.example';
	await A.page.locator('#embed-origin-input').fill(LOCAL);
	await A.page.keyboard.press('Enter');
	await A.page.evaluate(async (o) => (await window.__tp.test.v1.embedSettings).prepareOrigins([o]), SHOP);
	st = await embedState(A.page);
	h.check(st.origins.join() === ORIGIN + ',' + LOCAL && st.pending.join() === SHOP, '4. premise: a local page is live, one page waits: ' + short(st));
	const chk = await call('show', { action: 'publish', publish: { state: 'check' } });
	const probs = chk?.check?.problems ?? [];
	const pLocal = probs.find((p) => p.id === 'scene-embed-local');
	const pWait = probs.find((p) => p.id === 'scene-embed-waiting');
	// the suite's own page (ORIGIN) is a local page too when the app runs on localhost
	const expLocal = [ORIGIN, LOCAL].filter((o) => /^https?:\/\/(localhost|127\.)/.test(o));
	h.check(!!pLocal && pLocal.items?.join() === expLocal.join() && /local page on the viewer's machine could talk to this embed/.test(pLocal.detail ?? '') && pLocal.fix === 'scene-open-embed', '4. AI: show publish check names the local page: ' + short(pLocal ?? probs.map((p) => p.id)));
	h.check(!!pWait && pWait.title === 'A page is waiting for your Confirm: ' + SHOP && pWait.items?.join() === SHOP, '4. AI: ... and the page waiting for Confirm: ' + short(pWait ?? chk));
	// the person's list: the Publish tab (a stand-in plugin mount) shows the same two rows
	await A.page.evaluate(async () => {
		const s = await window.__tp.test.v1.exportStores;
		s.publishSlot.set(() => {});
		s.publishExportTab.set('publish');
	});
	const listText = () => A.page.locator('#publish-check-list').textContent().catch(() => '');
	await h.eventually(listText, (t) => !!pLocal && t.includes(pLocal.title) && t.includes(LOCAL) && t.includes('A page is waiting for your Confirm: ' + SHOP), '4. the Publish tab lists both rows', 30000);
	await A.page.locator('#publish-check-list').getByRole('button', { name: 'Open the embed settings' }).first().click();
	await A.page.locator('#embed-pending').waitFor({ timeout: 15000 });
	h.check((await A.page.locator('#embed-pending').textContent()).includes(SHOP), '4. its fix button opens Publish > Settings on the waiting page');
	await A.page.evaluate(async () => {
		const s = await window.__tp.test.v1.exportStores;
		s.publishExportOpen.set(false);
		(await window.__tp.test.v1.undoToast).undoTiming.ms = 60000;
		(await window.__tp.test.v1.commandsHandler).sceneCommand('/create box');
	});
	const objCount = () =>
		A.page.evaluate(async () => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))();
			return g?.children?.length ?? 0;
		});
	await h.eventually(objCount, (n) => n >= 1, '4. premise: a box to clear (so the Clear offers Undo)', 30000);
	await A.page.evaluate(async () => void (await window.__tp.test.v1.sceneTemplates).confirmClearScene());
	await A.page.locator('#confirm-dialog-clear').click({ timeout: 30000 });
	await h.eventually(() => embedState(A.page), (v) => v.origins.length === 0 && v.events.length === 0 && v.values.length === 0 && v.pending.length === 0, '4. Clear objects (not a load): the embed lists and the waiting page are gone', 30000);
	const pressUndo = () =>
		A.page.evaluate(() => {
			const b = [...document.querySelectorAll('.tp-toast--undo:not([inert]) .tp-toast-action')].find((x) => x.textContent.trim() === 'Undo');
			if (b) b.click();
			return !!b;
		});
	await h.eventually(pressUndo, (v) => v, '4. the Clear offers Undo', 30000);
	await h.eventually(() => embedState(A.page), (v) => v.origins.join() === ORIGIN + ',' + LOCAL && v.events.join() === 'ping,pong' && v.values.join() === 'colour', '4. Undo of the Clear restores the lists with the rest of the scene', 60000);
	st = await embedState(A.page);
	h.check(st.pending.length === 0, '4. ... the page that only waited is not restored (never saved, so not in the snapshot): ' + short(st));
	await A.ctx.close();

	// ---- 2/3: a framed /play ------------------------------------------------------------------------------
	const payload = (embed) => ({
		format: 1,
		name: 'Embed rig',
		count: 0,
		objects: [],
		nodes: [
			{ id: 'pe', type: 'onpageevent', position: { x: 0, y: 0 }, data: { name: 'ping', pulse: 0.3 } },
			{ id: 'sp', type: 'sendtopage', position: { x: 300, y: 0 }, data: { name: 'pong', value: 0 } }
		],
		edges: [
			{ id: 'e-t', source: 'pe', target: 'sp', targetHandle: 'trigger' },
			{ id: 'e-v', source: 'pe', sourceHandle: 'value', target: 'sp', targetHandle: 'value' }
		],
		annotations: [],
		joints: [],
		camera: null,
		...(embed ? { embed } : {})
	});
	const zip = (p) => Buffer.from(zipSync({ 'session.json': strToU8(JSON.stringify(p)) }));
	const scenes = {
		open: zip(payload({ origins: [ORIGIN], events: ['ping', 'pong'], values: ['colour'] })),
		closed: zip(payload(null))
	};

	/** @param {'open'|'closed'} which */
	async function framed(which) {
		const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
		await ctx.addInitScript(() => {
			try {
				localStorage.setItem('hasSeenDisclaimer', 'true');
				localStorage.setItem('hasSeenWelcome', 'true');
			} catch {}
		});
		await ctx.route('**/e2e-scenes/*.tpscene', (route) => route.fulfill({ status: 200, contentType: 'application/zip', body: scenes[which] }));
		const page = await ctx.newPage();
		const errors = [];
		page.on('pageerror', (e) => errors.push(String(e)));
		await page.goto(`${h.URL}__frame-parent`, { waitUntil: 'domcontentloaded' });
		const sceneUrl = `${h.URL}e2e-scenes/${which}.tpscene`;
		await page.setContent(
			`<script>window.__got = []; window.__embed = []; addEventListener('message', (e) => { if (!e.data) return; if (e.data.type === 'tp-play') window.__got.push(e.data.event); if (e.data.type === 'tp-embed') window.__embed.push(e.data); });</script>` +
				`<iframe id="f" src="${h.URL}play?scene=${encodeURIComponent(sceneUrl)}" style="width:640px;height:400px"></iframe>`,
			{ waitUntil: 'commit' }
		);
		await h.eventually(() => page.evaluate(() => window.__got), (v) => v.includes('loaded'), `${which}: the parent hears tp-play loaded`, 120000);
		const send = (msg) => page.evaluate((m) => document.getElementById('f').contentWindow.postMessage(m, '*'), msg);
		const heard = () => page.evaluate(() => window.__embed);
		return { ctx, page, send, heard, errors };
	}

	console.log('\n=== 2. framed /play, scene names the parent ===');
	const F = await framed('open');
	await F.send({ type: 'tp-embed', v: 1, op: 'hello' });
	await h.eventually(F.heard, (v) => v.some((m) => m.op === 'ready'), '2. hello -> ready', 15000);
	const ready = (await F.heard()).find((m) => m.op === 'ready');
	h.check(ready.events.join() === 'ping,pong' && ready.values.join() === 'colour', '2. ready lists the public events and values: ' + short(ready));
	// sent right after 'loaded', often while the loading screen still holds the game: the event waits for the start, it is not lost
	await F.send({ type: 'tp-embed', v: 1, op: 'fire-event', name: 'ping', value: 7 });
	await h.eventually(F.heard, (v) => v.some((m) => m.op === 'event' && m.name === 'pong' && m.value === 7), '2. fire-event ping -> On Page Event -> Send to Page pong carries 7 back', 15000);
	await F.send({ type: 'tp-embed', v: 1, op: 'set-value', name: 'colour', value: 'red' });
	await h.eventually(F.heard, (v) => v.some((m) => m.op === 'value' && m.name === 'colour' && m.value === 'red'), '2. set-value colour red -> the page hears the stored value', 15000);
	await F.send({ type: 'tp-embed', v: 1, op: 'fire-event', name: 'secret' });
	await h.eventually(F.heard, (v) => v.some((m) => m.op === 'refused'), '2. a name that is not public is refused', 15000);
	h.check(F.errors.length === 0, '2. no page errors: ' + F.errors.slice(0, 2).join(' | '));
	await F.ctx.close();

	console.log('\n=== 3. framed /play, scene names no page (the old behaviour) ===');
	const G = await framed('closed');
	await G.send({ type: 'tp-embed', v: 1, op: 'hello' });
	await G.page.waitForTimeout(2000);
	h.check((await G.heard()).length === 0, '3. no origins: no listener, hello gets no answer');
	h.check((await G.page.evaluate(() => window.__got)).includes('first-frame'), '3. ... and the one-way tp-play notices arrive as before');
	await G.ctx.close();
	await h.finish(browser);
});
