// THE APPLY HALF OF A RESTORE IS FETCHED WHEN THE QUESTION IS ANSWERED (restoreApply.js, restore-on-demand).
// A slow or refused fetch of that file must never lose the answer or the saved copy.
//   0. a start does not fetch the file, not even with the restore question on screen
//   1. refused: Restore brings the question back, nothing is applied, the next start is not warned; allowed again, the same
//      button restores the scene
//   2. slow: the loading bar stands, no save goes over the copy; a reload in that wait asks again with the whole copy
//   3. slow, then there: the one answer is carried out once
// Runs on a dev server (the module) and on the built app (the file that holds it).
// Run: APP_URL='https://localhost:5203/' npm run e2e -- restore-on-demand
const fs = require('fs');
const path = require('path');
const h = require('./helpers.cjs');

const CHUNKS = path.resolve(__dirname, '../../build/_app/immutable/chunks');
/** the built file with the apply half: the smallest one holding a text only it logs */
const built = () =>
	fs.existsSync(CHUNKS)
		? fs
				.readdirSync(CHUNKS)
				.filter((f) => f.endsWith('.js') && fs.readFileSync(path.join(CHUNKS, f), 'utf8').includes('multi-material restore failed'))
				.sort((a, b) => fs.statSync(path.join(CHUNKS, a)).size - fs.statSync(path.join(CHUNKS, b)).size)[0]
		: undefined;

const state = (p) =>
	p.page.evaluate(() => {
		const s = window.__tp.test.v1;
		let offer, group, status;
		s.autosave.restoreAvailable.subscribe((v) => (offer = v))();
		s.objectsGroup.subscribe((v) => (group = v))();
		s.autosave.autosaveStatus.subscribe((v) => (status = v))();
		return {
			offer: offer ? { objects: offer.objects, risky: !!offer.risky } : null,
			names: (group?.children ?? []).map((c) => c.name).sort(),
			bar: !!document.querySelector('#scene-load-bar'),
			writes: status.writes
		};
	});
const press = (p) => p.page.evaluate(() => void window.__tp.test.v1.autosave.restoreSnapshot());
const WHOLE = 'Left,Right';

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const file = built();
	/** 'on' | 'refuse' | 'hold' */
	let mode = 'on';
	let asked = 0;
	/** @type {(() => void)[]} */
	const held = [];
	const isPart = (/** @type {URL} */ url) => /\/restoreApply\.js$/.test(url.pathname) || (!!file && url.pathname.endsWith('/' + file));
	await A.page.route(isPart, async (route) => {
		asked++;
		if (mode === 'refuse') return route.abort('failed');
		if (mode === 'hold') await new Promise((r) => held.push(() => r(undefined)));
		return route.fallback().catch(() => {}); // the page may have gone meanwhile
	});

	await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create box');
		s.commandsHandler.sceneCommand('/create sphere');
		const g = await new Promise((r) => s.objectsGroup.subscribe(r)());
		g.children[0].name = 'Left';
		g.children[1].name = 'Right';
		await s.autosave.saveNow();
	});
	h.check((await state(A)).names.join() === WHOLE, 'premise: a saved scene of two objects');

	// 0 + 1
	await h.freshReload(A);
	await h.eventually(() => state(A), (s) => s.offer?.objects === 2, 'premise: the restore question is there');
	h.check(asked === 0, `a start with the question on screen fetches nothing of the restore (${asked} requests)`);
	mode = 'refuse';
	await press(A);
	await h.eventually(async () => ({ ...(await state(A)), asked }), (s) => s.asked >= 1 && !!s.offer && !s.bar, 'REFUSED: the question comes back and the bar goes', 15000);
	h.check((await state(A)).names.length === 0, 'REFUSED: nothing was put in the scene');
	h.check((await A.page.evaluate(() => localStorage.getItem('restoreArmed'))) === null, 'REFUSED: the next start is not warned of a restore that failed');

	// 2 (a browser remembers a refused module for the page's life in some engines: each part starts from a reload)
	mode = 'hold';
	await h.freshReload(A);
	await h.eventually(() => state(A), (s) => s.offer?.objects === 2 && !s.offer.risky, 'the question is there again, without a warning');
	await press(A);
	await h.eventually(async () => ({ ...(await state(A)), held: held.length }), (s) => s.held === 1 && s.bar && !s.offer, 'SLOW: the bar stands while the file is on its way');
	const before = (await state(A)).writes;
	await A.page.evaluate(() => window.__tp.test.v1.autosave.debugAutoSave());
	await A.page.waitForTimeout(1500);
	h.check((await state(A)).writes === before, 'SLOW: no save goes over the copy in that wait');
	await h.freshReload(A);
	held.splice(0).forEach((go) => go());
	await h.eventually(() => state(A), (s) => s.offer?.objects === 2 && !s.offer.risky, 'SLOW: a reload in that wait asks again, with the whole copy and no warning');

	// 3
	await press(A);
	await h.eventually(() => held.length, (n) => n === 1, 'premise: the file is asked for again');
	await A.page.waitForTimeout(1000);
	h.check((await state(A)).names.length === 0, 'premise: nothing is restored before it is there');
	mode = 'on';
	held.splice(0).forEach((go) => go());
	await h.eventually(() => state(A), (s) => s.names.join() === WHOLE && !s.bar && !s.offer, 'THEN THERE: the answer is carried out, each object once', 30000);
	h.check(asked >= 3, `the file came on demand each time (${asked} requests)`);

	await h.finish(browser);
});
