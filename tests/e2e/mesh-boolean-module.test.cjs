// Plan 99 K7: the boolean's worker path and the Mesh booleans module (Manifold), with the REAL module files
// (MODULES_REPO/modules/mesh-booleans, listed as official on the dev server with h.listOfficialModule, the modules
// CDN mocked by route).
//   1. offers switched off on the device (as on every other test page): a boolean asks nothing, cuts on the mesh worker (built-in engine), closed result
//   2. the module is listed: the first boolean asks "Load the Mesh booleans module?"; Not now = the built-in boolean
//      runs, and the page is not asked again
//   3. after a reload the question comes back; Load = the module loads and cuts (engine 'module'), closed result;
//      the next boolean asks nothing
//   4. a connected AI (boolean_objects, what the connector's edit_shape {action: "boolean"} reaches the tab as; fresh device): the person is asked
//      Allow once / Always for official modules / Allow everything / No; No = the boolean still runs, built-in,
//      nothing loaded, and holds for the session;
//      Allow once = the module loads and cuts; nothing is asked once it is loaded
//   5. the worker's chip, Cancel, one boolean at a time, and the re-check after the cut (a stand-in worker the test
//      answers by hand): Cancel leaves both shapes; a cutter moved while the worker cut = "changed", nothing replaced
const fs = require('fs');
const path = require('path');
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const ID = 'mesh-booleans';
const DIR = path.join(process.env.MODULES_REPO ? path.resolve(process.env.MODULES_REPO) : path.resolve(__dirname, '../../../modules'), 'modules', ID);

const info = (page, uuid) =>
	page.evaluate((uuid) => {
		const s = window.__tp?.test.v1;
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const object = g.getObjectByProperty('uuid', uuid);
		if (!object?.geometry) return null;
		object.updateMatrixWorld(true);
		const tris = s.faceEdit.readTriangles(object.geometry);
		let volume = 0;
		for (const t of tris) {
			const w = t.map((v) => v.clone().applyMatrix4(object.matrixWorld));
			volume += w[0].dot(w[1].clone().cross(w[2])) / 6;
		}
		return { tris: tris.length, volume, open: s.meshBoolean.openEdgeCount(tris) };
	}, uuid);

const twoBoxes = (page, dx) =>
	page.evaluate((dx) => {
		const s = window.__tp?.test.v1;
		s.commandsHandler.sceneCommand('/clear all');
		s.commandsHandler.sceneCommand('/create Box 1 1 1');
		s.commandsHandler.sceneCommand('/create Box 1 1 1');
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const [a, b] = g.children.slice(-2);
		a.position.set(0, 0, 0);
		b.position.set(dx, 0, 0);
		a.name = 'KA';
		b.name = 'KB';
		return [a.uuid, b.uuid];
	}, dx);

/** start a Boolean menu entry the way the context menu does; its answer lands in window.__menu */
const startMenu = (page, a, b, label) =>
	page.evaluate(
		({ a, b, label }) => {
			const m = window.__tp.test.v1.objectMenu;
			const boolean = m.findMenuItem(m.buildObjectMenuItems(a, { selection: [a, b] }), 'Boolean');
			window.__menu = { done: false, result: null };
			Promise.resolve(boolean.children.find((c) => c.label === label).action()).then((result) => (window.__menu = { done: true, result }));
		},
		{ a, b, label }
	);
const menuDone = async (page, timeout = 60000) => {
	// h.eventually gives no value back: read the answer after it
	const t0 = Date.now();
	while (Date.now() - t0 < timeout && !(await page.evaluate(() => window.__menu?.done === true))) await page.waitForTimeout(100);
	return (await page.evaluate(() => window.__menu)) ?? { done: false, result: null };
};
const thread = (page) => page.evaluate(() => window.__tp.test.v1.meshBoolean.lastBooleanThread);
const loaded = (page) => page.evaluate((id) => window.__tp.test.v1.moduleSDK.isModuleLoaded(id), ID);
const dialog = (page) => page.locator('#confirm-dialog-ok');
const short = (x) => JSON.stringify(x ?? null).slice(0, 300);

/** the modules CDN, answered from the module's folder */
const serveModule = (page, hits) =>
	page.route('**/gh/theprototype-app/modules@*/**', (route) => {
		const url = new URL(route.request().url());
		const rel = url.pathname.split('/modules@')[1].split('/').slice(1).join('/');
		hits.push(rel);
		if (rel === 'index.json')
			return route.fulfill({ contentType: 'application/json', body: JSON.stringify([{ id: ID, name: 'Mesh booleans', version: '1.0.0', description: 'e2e', author: 'e2e', source: 'modules/' + ID, zip: ID + '.zip' }]) });
		const file = path.join(DIR, rel.replace(/^modules\/mesh-booleans\//, ''));
		if (!rel.startsWith('modules/' + ID + '/') || !fs.existsSync(file)) return route.fulfill({ status: 404, body: 'no ' + rel });
		const type = file.endsWith('.json') ? 'application/json' : file.endsWith('.wasm') ? 'application/wasm' : file.endsWith('.txt') ? 'text/plain' : 'text/javascript';
		return route.fulfill({ contentType: type, body: fs.readFileSync(file), headers: { 'access-control-allow-origin': '*' } });
	});

const moduleFiles = () => {
	const manifest = JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8'));
	/** @type {Record<string, Buffer>} */
	const files = {};
	for (const name of new Set(['manifest.json', manifest.entry || 'module.js', ...(manifest.files ?? [])])) files[name] = fs.readFileSync(path.join(DIR, name));
	return files;
};

h.run(async () => {
	h.check(fs.existsSync(path.join(DIR, 'manifest.json')), 'premise: the module folder is there (MODULES_REPO)');
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { officialOffers: true });
	const p = A.page;
	/** page console lines about the boolean or the module (printed when a row is red) */
	const logs = [];
	const listen = (page, who) => page.on('console', (msg) => /boolean|engine|manifold|wasm|module/i.test(msg.text()) && logs.push(who + ': ' + msg.text().slice(0, 300)));
	listen(p, 'A');
	await p.locator('#restore-session-dismiss').click({ timeout: 3000 }).catch(() => {});

	// ------------------------------------------------------------------ 1. worker path, offers switched off on this device
	// (what every other suite's page has: helpers set the stored 'never' unless options.officialOffers)
	await p.evaluate(() => localStorage.setItem('tp:officialModulesAuto', 'never'));
	let [a, b] = await twoBoxes(p, 0.5);
	await startMenu(p, a, b, 'Subtract');
	let m = await menuDone(p);
	let after = await info(p, a);
	h.check(m.result === true && Math.abs(after.volume - 0.5) < 1e-4 && after.open === 0, `1. Subtract: closed, volume ${after?.volume?.toFixed(4)} = 0.5`);
	h.check((await thread(p)) === 'worker', '1. the cut ran on the mesh worker: ' + (await thread(p)));
	h.check((await dialog(p).count()) === 0 && !(await loaded(p)), '1. nothing was asked and no module loaded (offers are switched off on this device)');
	await p.evaluate(() => localStorage.removeItem('tp:officialModulesAuto'));
	await p.evaluate(() => window.__tp.test.v1.history.undo());
	const back = await info(p, a);
	h.check(Math.abs(back.volume - 1) < 1e-6, '1. one undo brings the box back');

	// ------------------------------------------------------------------ 2. listed: asked, Not now
	const hits = [];
	await serveModule(p, hits);
	await h.listOfficialModule(p, ID, moduleFiles());
	[a, b] = await twoBoxes(p, 0.5);
	await startMenu(p, a, b, 'Subtract');
	await dialog(p).waitFor({ timeout: 20000 });
	const words = await p.locator('dialog[open], [role="dialog"]').last().innerText();
	h.check(/Load the Mesh booleans module\?/.test(words) && /Booleans|boolean/i.test(words) && /official ThePrototype module/.test(words), '2. the question names the module: ' + short(words));
	h.check((await dialog(p).innerText()).trim() === 'Load' && (await p.locator('#confirm-dialog-cancel').innerText()).trim() === 'Not now', '2. Load / Not now');
	await p.locator('#confirm-dialog-cancel').click();
	m = await menuDone(p);
	after = await info(p, a);
	h.check(m.result === true && Math.abs(after.volume - 0.5) < 1e-4 && !(await loaded(p)), '2. Not now: the built-in boolean ran, nothing loaded');
	h.check((await thread(p)) === 'worker', '2. on the worker');
	[a, b] = await twoBoxes(p, 0.5);
	await startMenu(p, a, b, 'Union');
	m = await menuDone(p);
	h.check(m.result === true && (await dialog(p).count()) === 0, '2. the same page is not asked again');

	// ------------------------------------------------------------------ 3. reload: asked again, Load
	await h.freshReload(A);
	await p.locator('#restore-session-dismiss').click({ timeout: 4000 }).catch(() => {});
	[a, b] = await twoBoxes(p, 0.5);
	await startMenu(p, a, b, 'Union');
	await dialog(p).waitFor({ timeout: 30000 });
	await dialog(p).click();
	m = await menuDone(p, 120000);
	after = await info(p, a);
	h.check(await loaded(p), '3. Load: the module is loaded; fetched ' + short([...new Set(hits)]));
	h.check(m.result === true && Math.abs(after.volume - 1.5) < 1e-4 && after.open === 0, `3. Union: closed, volume ${after?.volume?.toFixed(4)} = 1.5`);
	h.check((await thread(p)) === 'main', '3. the module engine cut (this thread): ' + (await thread(p)));
	const backend = await p.evaluate(async () => {
		const core = window.__tp.test.v1.meshBoolean;
		return { has: core.hasBooleanEngine(), ready: await core.booleanEngineReady() };
	});
	console.log('DIAG backend ' + short(backend) + ' | console: ' + short(logs.slice(-10)));
	[a, b] = await twoBoxes(p, 0.5);
	const direct = await p.evaluate(({ a, b }) => window.__tp.test.v1.meshBoolean.booleanObjectsResult(a, b, 'intersect'), { a, b });
	after = await info(p, a);
	h.check(direct.ok && direct.engine === 'module' && Math.abs(after.volume - 0.5) < 1e-4 && after.open === 0, '3. Intersect: engine module, closed, 0.5: ' + short({ engine: direct.engine, v: after.volume }));
	h.check((await dialog(p).count()) === 0, '3. nothing is asked once it is loaded');

	// ------------------------------------------------------------------ 4. a connected AI, on a device without the module
	const C = await h.setupPage(browser, 'C', { officialOffers: true });
	const q = C.page;
	listen(q, 'C');
	await q.locator('#restore-session-dismiss').click({ timeout: 3000 }).catch(() => {});
	const hitsC = [];
	await serveModule(q, hitsC);
	await h.listOfficialModule(q, ID, moduleFiles());
	await q.evaluate(() => {
		const s = window.__tp.test.v1;
		s.aiAssistantHidden?.set('');
		s.showGrants.revokeAllGrants();
		s.showGrants.sessionAnswers.clear();
	});
	const relay = await fakeRelay(q, undefined, {
		connection: { id: 'L1', client: 'Claude', app: 'Claude', account: 'ann' },
		connections: [{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'] }]
	});
	await installProvider(q);
	await q.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(C), (v) => v === 'connected', '4. connector connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}, timeout = 120000) => {
		const id = 'c' + ++seq;
		relay.call(id, tool, args, 'edit', 'g_1');
		const r = await relay.answer(id, timeout);
		return r?.type === 'result' ? r.result : { error: r?.error?.message ?? JSON.stringify(r) };
	};
	const askToast = () => q.locator('.tp-toast[data-holds]').last();
	const buttons = async () => (await askToast().getByRole('button').allInnerTexts()).map((x) => x.trim()).filter((x) => x && x !== '✕');
	/** the AI's boolean on two fresh boxes; answers the module question with `word` when one comes */
	const aiBoolean = async (op, word) => {
		const [ka, kb] = await twoBoxes(q, 0.5);
		const pending = call('boolean_objects', { object: ka, cutter: kb, op });
		let asked = null;
		if (word) {
			await askToast().waitFor({ timeout: 30000 }).catch(async (error) => {
				const early = await Promise.race([pending, new Promise((r) => setTimeout(() => r('still pending'), 2000))]);
				console.log('DIAG no question toast; the call says: ' + short(early) + ' | toasts: ' + short(await q.locator('.tp-toast').allInnerTexts()) + ' | console: ' + short(logs.slice(-8)));
				throw error;
			});
			asked = { text: await askToast().innerText(), buttons: await buttons() };
			if (!(await h.pressArmed(askToast().getByRole('button', { name: word, exact: true }), { timeout: 30000 }))) throw new Error('the "' + word + '" button took no press'); // a question's buttons wait, then take a real press
		}
		let r = await pending;
		if (r?.confirmId && (r.needsConfirm || r.pending)) r = await call('boolean_objects', { object: ka, cutter: kb, op, confirmId: r.confirmId, wait: 60 });
		return { r, asked, shape: await info(q, ka) };
	};
	const no = await aiBoolean('subtract', 'No');
	h.check(/Let .* load the Mesh booleans module\?/.test(no.asked.text), '4. the person is asked: ' + short(no.asked.text));
	h.check(no.asked.buttons.join('|') === 'Allow once|Always for official modules|Allow everything|No', '4. Allow once / Always for official modules / Allow everything / No: ' + short(no.asked.buttons));
	h.check(!no.r.error && Math.abs(no.shape.volume - 0.5) < 1e-4 && !(await loaded(q)) && hitsC.length === 0, '4. No: the boolean still ran, built-in, nothing fetched: ' + short(no.r));
	h.check(no.r.engine === 'built-in' && /said no/i.test(short(no.r)), '4. the answer says built-in and that the person said no');
	// a No holds for this session: asked nothing, built-in (COUNTERFACTUAL for the question below)
	const held = await aiBoolean('subtract', null);
	h.check(!held.r.error && held.r.engine === 'built-in' && (await askToast().count()) === 0 && !(await loaded(q)), '4. the No holds for this session: not asked again, built-in: ' + short(held.r).slice(0, 120));
	await q.evaluate(() => window.__tp.test.v1.showGrants.sessionAnswers.clear());
	const once = await aiBoolean('union', 'Allow once');
	h.check(!once.r.error && once.r.engine === 'module' && (await loaded(q)), '4. Allow once: the module loaded and cut: ' + short(once.r));
	h.check(Math.abs(once.shape.volume - 1.5) < 1e-4 && once.shape.open === 0, `4. the AI's Union is closed, volume ${once.shape?.volume?.toFixed(4)} = 1.5`);
	const next = await aiBoolean('intersect', null);
	h.check(!next.r.error && next.r.engine === 'module' && (await askToast().count()) === 0, '4. loaded: the next AI boolean asks nothing: ' + short(next.r));
	await q.close();

	// ------------------------------------------------------------------ 5. chip, Cancel, busy, re-check (stand-in worker)
	const D = await h.setupPage(browser, 'D'); // the worker's chip and Cancel: no offer on this page (the helpers' default)
	const d = D.page;
	await d.locator('#restore-session-dismiss').click({ timeout: 3000 }).catch(() => {});
	await d.evaluate(() => {
		window.__jobs = [];
		window.__tp.test.v1.meshSession.setSessionWorkerFactoryForTest(() => {
			const w = { onmessage: null, onerror: null, terminated: false, terminate() { this.terminated = true; }, postMessage(message) { window.__jobs.push({ w, message }); } };
			return w;
		});
	});
	const chip = () => d.locator('.tp-toast', { hasText: 'is working' });
	[a, b] = await twoBoxes(d, 0.5);
	await startMenu(d, a, b, 'Subtract');
	await chip().waitFor({ timeout: 15000 });
	const job = await d.evaluate(() => ({ n: window.__jobs.length, type: window.__jobs[0]?.message?.type, op: window.__jobs[0]?.message?.job?.op, pos: window.__jobs[0]?.message?.job?.a?.attributes?.position?.array?.length }));
	h.check(job.n === 1 && job.type === 'boolean' && job.op === 'subtract' && job.pos > 0, '5. the worker got one boolean job with packed shapes: ' + short(job));
	h.check(/Subtract is working: checking the first shape \(1 of 4\)/.test(await chip().innerText()), '5. the chip says what it is doing: ' + short(await chip().innerText()));
	await d.evaluate(() => window.__jobs[0].w.onmessage({ data: { id: 1, progress: [2, 4] } }));
	await h.eventually(() => chip().innerText(), (t) => /cutting \(3 of 4\)/.test(t), '5. the chip follows the steps', 5000);
	const busy = await d.evaluate(({ a, b }) => window.__tp.test.v1.meshBoolean.booleanObjectsResult(a, b, 'union'), { a, b });
	h.check(busy.ok === false && /still running/.test(busy.error), '5. a second boolean is refused while one runs: ' + short(busy));
	await chip().getByRole('button', { name: 'Cancel', exact: true }).click();
	m = await menuDone(d);
	after = await info(d, a);
	h.check(m.result === false && Math.abs(after.volume - 1) < 1e-6 && (await info(d, b)) !== null, '5. Cancel: both shapes as they were');
	h.check(await d.evaluate(() => window.__jobs[0].w.terminated), '5. the worker was stopped');
	await chip().waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
	h.check((await chip().count()) === 0, '5. the chip is gone');
	h.check((await d.locator('.tp-toast', { hasText: 'Subtract cancelled' }).count()) === 1, '5. a toast says it was cancelled');
	// the cutter moves while the worker cuts: the late answer is not used
	const ANSWER = { id: 1, boolean: { attributes: { position: { array: new Array(9).fill(0).map((_, i) => (i % 4 ? 0 : 1)), itemSize: 3 } }, index: null, boolean: {} } };
	const answer = (i) =>
		d.evaluate(({ i, ANSWER }) => {
			ANSWER.boolean.attributes.position.array = new Float32Array(ANSWER.boolean.attributes.position.array);
			window.__jobs[i].w.onmessage({ data: ANSWER });
		}, { i, ANSWER });
	await startMenu(d, a, b, 'Subtract');
	await h.eventually(() => d.evaluate(() => window.__jobs.length), (n) => n === 2, '5. second job posted', 15000);
	await d.evaluate((b) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		g.getObjectByProperty('uuid', b).position.x += 0.2;
	}, b);
	await answer(1);
	m = await menuDone(d);
	after = await info(d, a);
	h.check(m.result === false && Math.abs(after.volume - 1) < 1e-6 && (await info(d, b)) !== null, '5. a cutter moved meanwhile: nothing replaced, nothing removed');
	h.check((await d.locator('.tp-toast', { hasText: 'changed while the boolean ran' }).count()) >= 1, '5. the toast says the shapes changed');
	// COUNTERFACTUAL: the same late answer with nothing moved IS used
	await startMenu(d, a, b, 'Subtract');
	await h.eventually(() => d.evaluate(() => window.__jobs.length), (n) => n === 3, '5. third job posted', 15000);
	await answer(2);
	m = await menuDone(d);
	after = await info(d, a);
	h.check(m.result === true && after.tris === 1 && (await info(d, b)) === null, '5. counterfactual: nothing moved, the worker answer is what lands: ' + short(after));
	await h.finish(browser);
});
