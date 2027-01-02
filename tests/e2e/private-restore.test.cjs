// A PRIVATE SCENE STAYS PRIVATE THROUGH A RELOAD. "Restore previous session?" brings the scene of the autosave back; one that
// was open privately comes back private: nothing of it reaches the people in the session, by the restore itself, by a later
// edit, or by a full-state request from somebody who joins afterwards.
//   1. the host has a guest, opens a scene privately, reloads and restores while the guest links again
//   2. a copy of an ordinary scene comes back as an ordinary scene (the counter-case)
// Run: APP_URL='https://localhost:5203/' npm run e2e -- private-restore
const h = require('./helpers.cjs');

const SCENE = 'VaultR1';

const state = (p) =>
	p.page
		.evaluate(() => {
			const S = window.__tp.test.v1;
			let at, g, rows, pr;
			S.levels.currentLevel.subscribe((v) => (at = v))();
			S.objectsGroup.subscribe((v) => (g = v))();
			S.peerScenes.peerScenes.subscribe((v) => (rows = v))();
			S.peers.subscribe((v) => (pr = v))();
			return { at: at ?? null, objects: (g?.children ?? []).map((c) => c.uuid), rows, open: [...(pr?.openedPeers ?? [])], id: pr?.peer?.id ?? null };
		})
		.catch((e) => ({ at: null, objects: [], rows: {}, open: [], id: null, error: String(e).split('\n')[0] }));

const create = (p, what) =>
	p.page.evaluate((w) => {
		const S = window.__tp.test.v1;
		S.commandsHandler.sceneCommand('/create ' + w);
		S.objectActions.deselectObject();
	}, what);

const saveNow = (p) => p.page.evaluate(() => window.__tp.test.v1.autosave.saveNow());

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await A.page.waitForFunction(() => !!window.__tp?.test.v1?.scenePrivacy, { timeout: 30000 });

	// a scene of A's own, saved alone (two objects)
	await create(A, 'sphere');
	await create(A, 'cone');
	await h.eventually(() => state(A), (s) => s.objects.length === 2, 'premise: A made a scene of its own');
	await A.page.evaluate((n) => window.__tp.test.v1.levels.saveSceneAsLevel(n), SCENE);
	await h.eventually(() => state(A), (s) => s.at?.name === SCENE && !!s.at?.hash, 'premise: …and saved it');
	const hash = (await state(A)).at.hash;
	const secretIds = (await state(A)).objects;
	await saveNow(A);

	// 2 (first, it is the cheaper boot): an ordinary scene is restored as an ordinary one
	await h.freshReload(A);
	await h.answerRestore(A, 'restore');
	await h.eventually(() => state(A), (s) => s.objects.length === 2, 'premise: the ordinary scene is back', 30000);
	h.check((await state(A)).at?.private !== true, `ORDINARY: a restored scene that was not private is not private (${JSON.stringify((await state(A)).at)})`);

	// the session: A hosts an untitled world with one box, B joins it
	await A.page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/clear all'));
	await h.eventually(() => state(A), (s) => s.objects.length === 0, 'premise: A cleared the scene');
	await create(A, 'box');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	await h.eventually(() => state(B), (s) => s.objects.length === 1, 'premise: B joined A and has its box', 30000);
	const boxId = (await state(B)).objects[0];

	// 1. the host opens its scene privately, then reloads and restores
	await A.page.evaluate((k) => window.__tp.test.v1.levels.travelToLevel(k, '', { private: true }), hash);
	await h.eventually(() => state(A), (s) => s.at?.private === true && s.objects.length === 2, 'premise: A edits its scene privately', 20000);
	await create(A, 'torus');
	await h.eventually(() => state(A), (s) => s.objects.length === 3, 'premise: …and adds to it');
	for (const id of (await state(A)).objects) if (!secretIds.includes(id)) secretIds.push(id);
	await B.page.waitForTimeout(1500);
	h.check((await state(B)).objects.length === 1, 'premise: B sees nothing of it before the reload');
	const hostId = (await state(A)).id;
	await saveNow(A);
	await h.freshReload(A);
	await h.eventually(() => state(B), (s) => s.open.includes(hostId), 'premise: B is linked to the host again', 90000);
	// linked again, the restore question still open: what the host tells of its project leaves the private scene out
	const told = await A.page.evaluate(() => {
		const m = window.__tp.test.v1.projectManifest;
		let doc;
		m.projectManifest.subscribe((x) => (doc = x))();
		return { held: Object.keys(doc.scenes ?? {}), sent: Object.keys(m.outboundManifest(doc).scenes ?? {}) };
	});
	h.check(told.held.includes(SCENE) && !told.sent.includes(SCENE), `RELOAD: the project the session is sent still leaves the private scene out (${JSON.stringify(told)})`);
	await h.answerRestore(A, 'restore');
	await h.eventually(() => state(A), (s) => secretIds.every((id) => s.objects.includes(id)), 'premise: the private scene is back on A’s screen', 40000);
	await A.page.waitForTimeout(4000);
	const leaked = (s) => s.objects.filter((/** @type {string} */ id) => id !== boxId).length;
	let a = await state(A);
	let b = await state(B);
	h.check(a.at?.private === true && a.at?.name === SCENE, `RESTORE: the scene is private again (${JSON.stringify(a.at)})`);
	h.check(leaked(b) === 0, `…and none of its objects reached the other person (${leaked(b)})`);
	h.check(b.rows[hostId]?.private === true && !b.rows[hostId]?.scene, `…who is told private and no name (${JSON.stringify(b.rows[hostId])})`);

	// an edit, and a request for everything
	await create(A, 'box');
	await B.page.evaluate((id) => {
		let p;
		window.__tp.test.v1.peers.subscribe((v) => (p = v))();
		p.requestFullState(p.connections[id], { arriving: true });
	}, hostId);
	await B.page.waitForTimeout(4000);
	b = await state(B);
	h.check(leaked(b) === 0, `…nor by a later edit or a full-state request (${leaked(b)})`);

	// somebody who joins afterwards
	const D = await h.setupPage(browser, 'D');
	A.id = hostId;
	await h.connect(D, A);
	await D.page.waitForTimeout(6000);
	const d = await state(D);
	h.check(d.open.includes(hostId) && !d.objects.some((/** @type {string} */ id) => secretIds.includes(id)), `…nor to a person who joins afterwards (${d.objects.length} objects, linked ${d.open.includes(hostId)})`);
	const names = await D.page.evaluate((n) => {
		let doc;
		window.__tp.test.v1.projectManifest.projectManifest.subscribe((x) => (doc = x))();
		return JSON.stringify(doc).includes(n);
	}, SCENE);
	h.check(names === false, '…and its name is in nothing they were sent');

	for (const p of [A, B, D]) h.check((await h.pageErrors(p)).length === 0, `no page errors (${JSON.stringify(await h.pageErrors(p))})`);
	await h.finish(browser);
});
