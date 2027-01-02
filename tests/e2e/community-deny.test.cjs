// 116 moderation (SR M9): a deny-listed piece is paused at open and does not start on a play page.
//   1  editor: a scene opened with a stand-in library provider whose deny-list names a script's bytes: that script
//      does not run in Play (its box stays put), a script the list does not name runs; the notice gives the fixed
//      reason and Keep running; pressing it lets the removed script run
//   2  play page (/play): the same scene never starts the removed script, and its notice has no Keep running
//   3  no provider (core alone): the same scene runs both scripts
//   4  play page, the plugin's own way in: the list comes from a PLUGIN MODULE the page loads itself (no test facade
//      sets the provider), and the scene is opened BEFORE that plugin has registered: its scripts wait, and once the
//      plugin is there the removed script never starts
//   5  (only with DENY_PLAY_PLUGIN=<path to a built play-side plugin file>) the same with that real plugin build:
//      it asks for the list once, without a cookie, and the removed script never starts
// Counterfactual: DENY_CF=off installs a provider without denylist(): rows 1, 2 and 4 turn red.
const crypto = require('node:crypto');
const h = require('./helpers.cjs');

const REMOVED = 'This kit was removed from the community library';
const BAD = 'object.position.z = 3 + 0 * 7;';
const GOOD = 'object.position.x = 2 + 0 * 7;';
// the piece hash bundleCore writes for a code text (sha256 of its bytes, base64url)
// the list as the library server writes it: lower-case sha256 hex of the bytes. DENY_FORM=stamp answers in the app's own
// form (`sha256-<base64url>`) instead: both must pause the same code.
const stamp = (code) => (process.env.DENY_FORM === 'stamp' ? 'sha256-' + crypto.createHash('sha256').update(code, 'utf8').digest('base64url') : crypto.createHash('sha256').update(code, 'utf8').digest('hex'));

const makeBox = (page) =>
	page.evaluate(() => {
		window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
		return new Promise((resolve) => window.__tp.test.v1.objectsGroup.subscribe((g) => resolve(g.children[g.children.length - 1].uuid))());
	});
const addScript = (page, id, code, uuid) =>
	page.evaluate(
		([nodeId, src, target]) => {
			const nodes = [
				{ id: nodeId, type: 'script', position: { x: 0, y: 0 }, data: { type: 'script', code: src }, class: 'w-[150px]' },
				{ id: nodeId + '-sel', type: 'objectselector', position: { x: 300, y: 0 }, data: { type: 'objectselector', selected: target }, class: 'w-[150px]' }
			];
			window.__tp.test.v1.flowNodes.update((n) => [...n, ...nodes]);
			window.__tp.test.v1.flowEdges.update((e) => [...e, { id: 'e-' + nodeId, source: nodeId, target: nodeId + '-sel' }]);
		},
		[id, code, uuid]
	);
const pos = (page, uuid) =>
	page.evaluate((id) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', id);
		return o ? [o.position.x, o.position.y, o.position.z] : null;
	}, uuid);
const setPlay = (page, on) => page.evaluate((v) => window.__tp.test.v1.isLocked.set(v), on);
/** a stand-in library provider; `pieces` = the deny-list it answers */
const provide = (page, pieces) =>
	page.evaluate(
		([list, withDeny, on]) => {
			const p = { search: async () => ({ items: [] }), get: async () => null, versions: async () => [], fetchBundle: async () => new Uint8Array(0) };
			if (withDeny) p.denylist = async () => ({ v: 1, digests: [], pieces: list });
			window.__tp.test.v1.cloudHooks.setLibraryProvider(on ? p : null);
		},
		[pieces ?? [], process.env.DENY_CF !== 'off', !!pieces]
	);
const load = (page, payload) => page.evaluate((p) => window.__tp.test.v1.sessions.applySession(p, { backup: false, workspace: false, quiet: true }), payload);
const notice = (page) =>
	page.evaluate(() => {
		const el = document.querySelector('#play-notice');
		return el ? { text: el.textContent ?? '', buttons: [...el.querySelectorAll('button')].map((b) => b.textContent?.trim() || b.getAttribute('aria-label') || '') } : null;
	});
const ready = (page) => page.waitForFunction(() => !!window.__tp?.test.v1?.sandbox && !!window.__tp.test.v1.madeHere && !!window.__tp.test.v1.sessions && !!window.__tp.test.v1.cloudHooks, null, { timeout: 90000 });

/** a play page (/play) of this app, test facade on; `storage` = extra localStorage, `routes(ctx)` runs before the load */
async function openPlay(browser, storage = {}, routes = async (_ctx) => {}) {
	const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
	await ctx.addInitScript((extra) => {
		try {
			localStorage.setItem('debugStores', 'true');
			localStorage.setItem('hasSeenDisclaimer', 'true');
			localStorage.setItem('hasSeenWelcome', 'true');
			for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v);
		} catch {
			/* no storage */
		}
	}, storage);
	await routes(ctx);
	const P = await ctx.newPage();
	P.on('pageerror', (e) => console.log('[play pageerror]', e.message));
	await P.goto(h.URL + 'play', { waitUntil: 'domcontentloaded', timeout: 90000 });
	// a dev-server /play boot can stop on a module-order TDZ elsewhere in the app (seen at the base too): one logged reload
	const up = await P.waitForFunction(() => !!window.__tp?.test.v1?.sessions && !!window.__tp.test.v1.cloudHooks, null, { timeout: 45000 }).then(() => true, () => false);
	if (!up) {
		console.log('play page: no facade after 45 s, one reload (dev boot order)');
		await P.reload({ waitUntil: 'domcontentloaded', timeout: 90000 });
	}
	await ready(P);
	await P.evaluate(() => window.__tp.test.v1.sandbox.loadSandbox());
	return { ctx, P };
}
/** a plugin file the page loads by itself, held back until `release()` (the plugin loads beside the app) */
function heldPlugin(ctx, url, body) {
	/** @type {() => void} */
	let release = () => {};
	const gate = new Promise((resolve) => (release = () => resolve(undefined)));
	let asked = 0;
	return ctx
		.route(url, async (route) => {
			asked++;
			await gate;
			await route.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*', 'cache-control': 'no-store' }, body }).catch(() => {});
		})
		.then(() => ({ release, asked: () => asked }));
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'editor');
	await ready(A.page);
	await A.page.evaluate(() => window.__tp.test.v1.sandbox.loadSandbox());

	// the scene: two boxes, two scripts written into the stores (not saved in an editor here: foreign on load)
	const badBox = await makeBox(A.page);
	const goodBox = await makeBox(A.page);
	await addScript(A.page, 'removed1', BAD, badBox);
	await addScript(A.page, 'kept1', GOOD, goodBox);
	const payload = await A.page.evaluate(() => window.__tp.test.v1.sessions.buildSessionPayload('deny-scene', { thumbnail: false }));
	h.check(Array.isArray(payload?.objects) && payload.objects.length >= 2, '0. premise: the scene payload holds the boxes (' + (payload?.objects?.length ?? 0) + ')');
	h.check((await A.page.evaluate((c) => window.__tp.test.v1.madeHere.originOf(c), BAD)) === 'foreign', '0. premise: the script is not made on this device');

	console.log('\n=== 1. editor: a deny-listed piece is paused at open, Keep running lifts it ===');
	await provide(A.page, [stamp(BAD)]);
	await load(A.page, payload);
	await h.eventually(() => A.page.evaluate((c) => window.__tp.test.v1.madeHere.isDenied(c), BAD), (x) => x === true, '1. the open matched the piece by its hash', 15000).catch(() => null);
	await setPlay(A.page, true);
	await h.eventually(() => pos(A.page, goodBox), (p) => p && Math.abs(p[0] - 2) < 1e-6, '1. premise: a script the list does not name runs', 20000).catch(() => null);
	await A.page.waitForTimeout(1500);
	const zA = (await pos(A.page, badBox))?.[2];
	h.check(zA === 0, '1. the deny-listed script did not run (z ' + zA + ', 0 = never ran)');
	// the notice came with the open, before Play: the editor's toast carries it (Play hides the editor's toasts)
	await setPlay(A.page, false);
	await h.eventually(() => h.toastShown(A.page, REMOVED), (x) => x, '1. the editor notice gives the fixed reason', 10000).catch(() => null);
	const keepBtn = h.toast(A.page, REMOVED).first().getByRole('button', { name: 'Keep running' });
	await h.eventually(() => keepBtn.isVisible().catch(() => false), (x) => x, '1. the editor offers Keep running', 10000).catch(() => null);
	await keepBtn.click({ timeout: 5000 }).catch((e) => console.log('Keep running click:', String(e).slice(0, 160)));
	await setPlay(A.page, true);
	await h.eventually(() => pos(A.page, badBox), (p) => p && Math.abs(p[2] - 3) < 1e-6, '1. after Keep running the script runs (z = 3)', 15000).catch(() => null);
	h.check(Math.abs(((await pos(A.page, badBox)) ?? [0, 0, 0])[2] - 3) < 1e-6, '1. Keep running: the removed script runs again');
	await setPlay(A.page, false);

	console.log('\n=== 2. play page: the deny-listed piece does not start, no Keep running ===');
	const { ctx, P } = await openPlay(browser);
	await provide(P, [stamp(BAD)]);
	await load(P, payload);
	await setPlay(P, true);
	await h.eventually(() => pos(P, goodBox), (p) => p && Math.abs(p[0] - 2) < 1e-6, '2. premise: the play page runs the scene (the other script moved its box)', 20000).catch(() => null);
	await P.waitForTimeout(1500);
	const zP = (await pos(P, badBox))?.[2];
	h.check(zP === 0, '2. on the play page the deny-listed script does not start (z ' + zP + ')');
	await h.eventually(() => notice(P), (n) => !!n && n.text.includes(REMOVED), '2. the play notice gives the fixed reason', 10000).catch(() => null);
	const nP = await notice(P);
	console.log('play notice:', JSON.stringify(nP));
	h.check(!!nP && nP.buttons.length > 0, '2. premise: the notice was read with its buttons (' + JSON.stringify(nP?.buttons ?? null) + ')');
	h.check(!!nP && !nP.buttons.includes('Keep running'), '2. the play page offers no Keep running');
	h.check((await P.evaluate(() => window.__tp.test.v1.sandbox.keepRemoved())) === false, '2. the play page cannot lift the removal');
	await P.waitForTimeout(500);
	h.check(((await pos(P, badBox)) ?? [0, 0, 0])[2] === 0, '2. and it still has not run');
	await ctx.close();

	console.log('\n=== 3. no provider: core alone runs the scene as it is ===');
	const C = await h.setupPage(browser, 'core');
	await ready(C.page);
	await C.page.evaluate(() => window.__tp.test.v1.sandbox.loadSandbox());
	await load(C.page, payload);
	await setPlay(C.page, true);
	await h.eventually(() => pos(C.page, badBox), (p) => p && Math.abs(p[2] - 3) < 1e-6, '3. with no library provider the script runs (z = 3)', 20000).catch(() => null);
	h.check(Math.abs(((await pos(C.page, badBox)) ?? [0, 0, 0])[2] - 3) < 1e-6, '3. no provider = no check');

	console.log('\n=== 4. play page: the list comes with the plugin, and the scene is there first ===');
	const PLUGIN_URL = h.URL + '__deny-test-plugin.js';
	const standIn =
		'export const compatibleHooks = 1;\n' +
		'export function register(api) {\n' +
		'  const p = { search: async () => ({ items: [] }), get: async () => null, versions: async () => [], fetchBundle: async () => new Uint8Array(0) };\n' +
		(process.env.DENY_CF !== 'off' ? '  p.denylist = async () => ({ v: 1, digests: [], pieces: ' + JSON.stringify([stamp(BAD)]) + ' });\n' : '') +
		'  api.setLibraryProvider(p);\n' +
		'}\n';
	/** @type {any} */
	let held4 = null;
	const four = await openPlay(browser, { cloudPluginUrl: PLUGIN_URL }, async (c) => {
		held4 = await heldPlugin(c, PLUGIN_URL, standIn);
	});
	await h.eventually(async () => held4.asked(), (n) => n >= 1, '4. premise: the play page asks for its plugin by itself', 30000).catch(() => null);
	h.check((await four.P.evaluate(() => window.__tp.test.v1.cloudHooks.rolesPending())) === true, '4. premise: the plugin has not registered when the scene opens');
	await load(four.P, payload);
	await setPlay(four.P, true);
	await four.P.waitForTimeout(1500);
	h.check(((await pos(four.P, badBox)) ?? [0, 0, 9])[2] === 0, '4. before the plugin is there the deny-listed script has not started');
	h.check(((await pos(four.P, goodBox)) ?? [9, 0, 0])[0] === 0, '4. scripts from elsewhere wait for the plugin (the other script has not run yet)');
	held4.release();
	await h.eventually(() => pos(four.P, goodBox), (p) => p && Math.abs(p[0] - 2) < 1e-6, '4. premise: with the plugin there the scene runs (the other script moved its box)', 20000).catch(() => null);
	await four.P.waitForTimeout(1500);
	h.check(((await pos(four.P, badBox)) ?? [0, 0, 9])[2] === 0, '4. the deny-listed script never starts');
	await h.eventually(() => notice(four.P), (n) => !!n && n.text.includes(REMOVED), '4. the play notice gives the fixed reason', 10000).catch(() => null);
	h.check(!((await notice(four.P))?.buttons ?? ['Keep running']).includes('Keep running'), '4. no Keep running');
	await four.ctx.close();

	const realPlugin = process.env.DENY_PLAY_PLUGIN || '';
	// row 5 needs a built play-side plugin file, which is not part of this repo: a run that has one names it
	if (realPlugin) {
		console.log('\n=== 5. play page with the built play-side plugin: it reads the list itself ===');
		const REAL_URL = h.URL + '__deny-real-plugin.js';
		const appOrigin = new URL(h.URL).origin;
		/** @type {{url: string, cookie: string, auth: string}[]} */
		const listReads = [];
		/** @type {any} */
		let held5 = null;
		const five = await openPlay(browser, { cloudPluginUrl: REAL_URL }, async (c) => {
			// nothing of this page reaches a real server: every other origin is cut, but for the list
			await c.route((url) => url.origin !== appOrigin, (route) => route.abort());
			await c.route('**/api/tp/lib/denylist', async (route) => {
				const hd = route.request().headers();
				listReads.push({ url: route.request().url(), cookie: hd.cookie || '', auth: hd.authorization || '' });
				await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ v: 1, digests: [], pieces: process.env.DENY_CF === 'off' ? [] : [stamp(BAD)] }) });
			});
			held5 = await heldPlugin(c, REAL_URL, require('node:fs').readFileSync(realPlugin, 'utf8'));
		});
		await h.eventually(async () => held5.asked(), (n) => n >= 1, '5. premise: the play page asks for its plugin', 30000).catch(() => null);
		await load(five.P, payload);
		await setPlay(five.P, true);
		held5.release();
		await h.eventually(() => pos(five.P, goodBox), (p) => p && Math.abs(p[0] - 2) < 1e-6, '5. premise: the scene runs (the other script moved its box)', 20000).catch(() => null);
		h.check((await five.P.evaluate(() => typeof window.__tp.test.v1.cloudHooks.libraryProvider === 'object')) === true, '5. premise: the facade is the play page');
		await five.P.waitForTimeout(1500);
		h.check(listReads.length === 1, '5. the play-side plugin read the list once (' + listReads.length + ')');
		h.check(listReads.length > 0 && listReads.every((r) => !r.cookie && !r.auth), '5. without a cookie or a token');
		h.check(((await pos(five.P, badBox)) ?? [0, 0, 9])[2] === 0, '5. the deny-listed script never starts');
		await h.eventually(() => notice(five.P), (n) => !!n && n.text.includes(REMOVED), '5. the play notice gives the fixed reason', 10000).catch(() => null);
		await five.ctx.close();
	}

	await h.finish(browser);
});
