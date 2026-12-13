// 2.0 (lane 20-sec-fixes): screenshot's photo mode keeps what the old photo tool asked for, through a real connector
// tab (the fake relay). One page, nothing sent to anyone.
//   1. a film (video: {sequence}) from a connected app is filmed on the PERSON's screen, so the person is asked the
//      view question first: the first call answers needsConfirm and no export starts; No refuses; nothing is filed
//   2. a viewer in the session: mode photo, a saved photo and a film are refused in the viewer's words and nothing
//      lands in the Library; the plain picture is still answered
// Run: APP_URL='https://theprototype.app:7410/' node tests/e2e/connector-photo-role.test.cjs
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page);
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}, scope = 'edit', timeout = 60000) => {
		const id = 'p' + ++seq;
		relay.call(id, tool, args, scope);
		return relay.answer(id, timeout);
	};
	const short = (x) => String(JSON.stringify(x)).slice(0, 320);
	const err = (r) => String(r?.error?.message ?? r?.result?.error ?? '');
	const res = (r) => r?.result ?? {};
	const files = () =>
		page.evaluate(() => {
			let v;
			window.__tp.test.v1.explorer.explorerItems.subscribe((x) => (v = x))();
			return (v ?? []).length;
		});
	const asked = () => page.evaluate(() => window.__tp.test.v1.personAsk.personAskDebug().asked);
	const recStatus = () =>
		page.evaluate(() => {
			let v;
			window.__tp.test.v1.recordingStores.recordingState.subscribe((x) => (v = x))();
			return String(v?.status ?? '');
		});

	// ---- 1. the film asks first ---------------------------------------------------------------------------------
	console.log('\n=== 1. a connected app\'s film asks the view question ===');
	const made = await call('create_sequence', { name: 'Teaser', tracks: [{ kind: 'event', name: 'Cues', items: [{ t: 0.5, name: 'go' }] }] });
	h.check(!!res(made).created?.id, `premise: the sequence is made (${short(made)})`);
	const files0 = await files();
	const asks0 = await asked();
	const film = { mode: 'photo', video: { sequence: 'Teaser', format: 'webm', fps: 12, resolution: '480p' } };
	const first = await call('screenshot', film);
	h.check(res(first).needsConfirm === true && typeof res(first).confirmId === 'string', `the first film call answers needsConfirm (${short(first)})`);
	h.check((await asked()) === asks0 + 1, 'the person was asked one question');
	h.check(/look through|view|camera/i.test(String(res(first).summary ?? '')), `the question is the view question (${short(res(first).summary)})`);
	const st = await recStatus();
	h.check(st === 'idle' || st === '', `no export started before the answer (status "${st}")`);
	const pressed = await page.evaluate(() => window.__tp.test.v1.personAsk.answerNewestAsk('No'));
	h.check(pressed === true, 'the person answers No');
	const after = await call('screenshot', { ...film, confirmId: res(first).confirmId, wait: 5 });
	h.check(res(after).cancelled === true && !res(after).video, `No = no film (${short(after)})`);
	const again = await call('screenshot', film);
	h.check(/said no/i.test(err(again)) && !res(again).video, `a later film call is refused for the session (${short(again)})`);
	h.check((await files()) === files0, 'nothing was filed in the Library');

	// ---- 2. a viewer ----------------------------------------------------------------------------------------------
	console.log('\n=== 2. a viewer in the session ===');
	await page.evaluate(() => window.__tp.test.v1.cloudHooks.rolesInfo.set({ myId: 'x', myRole: 'viewer', amAdmin: false, order: [], roleOf: () => 'viewer', setRole: () => {} }));
	const asks1 = await asked();
	const vPhoto = await call('screenshot', { mode: 'photo', samples: 1 });
	const vSave = await call('screenshot', { mode: 'photo', samples: 1, save: true });
	const vFilm = await call('screenshot', film);
	for (const [name, r] of [['a photo', vPhoto], ['a saved photo', vSave], ['a film', vFilm]])
		h.check(/view/i.test(err(r)) && !res(r).image && !res(r).saved && !res(r).video && !res(r).needsConfirm, `a viewer is refused ${name} (${short(r)})`);
	h.check((await files()) === files0, 'a viewer\'s photo calls filed nothing in the Library');
	h.check((await asked()) === asks1, 'a viewer\'s photo calls asked the person nothing');
	const vShot = await call('screenshot', { view: 'iso', size: 128 });
	h.check(!vShot?.error && !!res(vShot).image, `a viewer still gets the plain picture (${short(vShot).slice(0, 120)})`);
	// back to an editor: the call reaches the photo renderer again (whether this page's renderer makes a picture in time
	// is photo-mode's own suite; here only the role's refusal must be gone)
	await page.evaluate(() => window.__tp.test.v1.cloudHooks.rolesInfo.set(null));
	const ePhoto = await call('screenshot', { mode: 'photo', samples: 1, seconds: 5 }, 'edit', 120000);
	h.check(!!ePhoto && !/view-only/i.test(err(ePhoto)), `with the role gone the photo call is not refused for the role (${short(ePhoto).slice(0, 200)})`);

	await h.finish(browser);
});
