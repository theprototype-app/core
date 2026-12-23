// tpenv-v1: scene looks as files, end to end.
//   1  migration: an old saved preset (IndexedDB envpreset:<name>) moves into the library's global.tpenv on boot,
//      and the old record goes
//   2  global.tpenv edited in the library: its named looks reach the environment (project layer)
//   3  the AI through the agent bridge: set_sky saveLook saves a scene look (host asked first), the joiner has it,
//      get_environment lists it, set_sky preset "dusk" applies it again (scene > built-in)
//   4  the Code tab's scene.tpenv: a save adds a look for everyone; a broken file writes nothing; the Explorer
//      Scene > config row lists scene.tpenv
//   2b a broken global.tpenv: save, import, delete preset and the migration all refuse; the file stays as written
//   2c 40 old presets into the file: 32 move, 8 stay as records (told once), nothing lost
//   4b a viewer's Code tab save of scene.tpenv applies nothing
//   4c a received environment message runs its custom look and lights through the sanitizer
//   5  the Set Look Preset node in Play blends THIS peer to a named look; the host is untouched; leaving Play restores
// Run: e2e-slot --dev <tree> 5871 -- node tests/e2e/tpenv-looks.test.cjs
const h = require('./helpers.cjs');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');

const BASE = h.URL.replace(/\/+$/, '');
const short = (v) => JSON.stringify(v ?? null).slice(0, 220);
const env = (peer) =>
	peer.page.evaluate(() => {
		let v = null;
		window.__tp.test.v1.environment.environment.subscribe((x) => (v = x))();
		return JSON.parse(JSON.stringify(v ?? null));
	});
const libraryTpenv = (peer) =>
	peer.page.evaluate(async () => {
		const ex = window.__tp.test.v1.explorer;
		let items = [];
		ex.explorerItems.subscribe((x) => (items = x))();
		const rec = items.find((i) => String(i.name).toLowerCase() === 'global.tpenv');
		if (!rec) return null;
		const blob = await ex.itemBlob(rec.id);
		return blob ? JSON.parse(await blob.text()) : null;
	});

async function answer(page, text, word) {
	const toast = page.locator('.tp-toast').filter({ hasText: text }).last();
	await toast.waitFor({ timeout: 30000 });
	if (!(await h.pressArmed(toast.getByRole('button', { name: word, exact: true }), { timeout: 30000 }))) throw new Error('the "' + word + '" button took no press'); // a question's buttons wait, then take a real press
}

/** a set_sky the host allows; returns the applied result */
async function skyAllowed(B, A, args, label) {
	const asked = json(await call(B.client, 'set_sky', args));
	if (!asked.needsConfirm) return asked;
	await answer(A.page, /the sky/, 'Allow');
	const done = json(await call(B.client, 'set_sky', { confirmId: asked.confirmId, wait: 30 }));
	h.check(!done.error && !done.needsConfirm, label + ': applied after Allow: ' + short(done));
	return done;
}

const CAP_MS = 12 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: tpenv-looks passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');

	console.log('\n=== 1. old saved preset migrates into global.tpenv ===');
	await A.page.evaluate(() => window.__tp.test.v1.idb.idbPut('envpreset:OldWarm', { label: 'OldWarm', background: '#553311', exposure: 1.3 }));
	await h.freshReload(A, { label: 'migrate' });
	await h.eventually(() => libraryTpenv(A), (f) => !!f?.looks?.OldWarm, '1. global.tpenv holds OldWarm after boot', 20000);
	const migrated = await libraryTpenv(A);
	h.check(migrated?.looks?.OldWarm?.background === '#553311', '1. the look kept its background: ' + short(migrated?.looks?.OldWarm));
	const left = await A.page.evaluate(async () => (await window.__tp.test.v1.idb.idbKeys()).map(String).filter((k) => k.startsWith('envpreset:')));
	h.check(left.length === 0, '1. the old envpreset: records are gone: ' + short(left));

	await A.page.evaluate(() => window.__tp.test.v1.environment.saveEnvPreset('Saved here'));
	await h.eventually(() => libraryTpenv(A), (f) => !!f?.looks?.['Saved here'] && !!f.looks.OldWarm, '1. Save preset writes global.tpenv beside the migrated look', 15000);

	console.log('\n=== 2. editing global.tpenv feeds the project looks ===');
	await A.page.evaluate(async () => {
		const ex = window.__tp.test.v1.explorer;
		let items = [];
		ex.explorerItems.subscribe((x) => (items = x))();
		const rec = items.find((i) => String(i.name).toLowerCase() === 'global.tpenv');
		await ex.updateItemBytes(rec.id, JSON.stringify({ tpenv: 1, looks: { OldWarm: { background: '#553311' }, Warm: { preset: 'sunset', exposure: 1.2 } } }));
	});
	await h.eventually(() => A.page.evaluate(() => Object.keys(window.__tp.test.v1.environment.projectLooksNow())), (k) => k.includes('Warm'), '2. the project layer has Warm', 15000);
	// a broken edit keeps the last good looks
	await A.page.evaluate(async () => {
		const ex = window.__tp.test.v1.explorer;
		let items = [];
		ex.explorerItems.subscribe((x) => (items = x))();
		const rec = items.find((i) => String(i.name).toLowerCase() === 'global.tpenv');
		await ex.updateItemBytes(rec.id, '{"tpenv":1,"looks":');
	});
	await new Promise((r) => setTimeout(r, 1500));
	const kept = await A.page.evaluate(() => Object.keys(window.__tp.test.v1.environment.projectLooksNow()));
	h.check(kept.includes('Warm'), '2. a broken global.tpenv keeps the last good looks: ' + short(kept));

	console.log('\n=== 2b. a broken global.tpenv is never overwritten ===');
	const rawTpenv = (peer) =>
		peer.page.evaluate(async () => {
			const ex = window.__tp.test.v1.explorer;
			let items = [];
			ex.explorerItems.subscribe((x) => (items = x))();
			const rec = items.find((i) => String(i.name).toLowerCase() === 'global.tpenv');
			const blob = rec ? await ex.itemBlob(rec.id) : null;
			return blob ? await blob.text() : null;
		});
	const brokenText = await rawTpenv(A);
	h.check(brokenText === '{"tpenv":1,"looks":', 'premise: global.tpenv holds the hand-broken text');
	const refusals = await A.page.evaluate(async () => {
		const e = window.__tp.test.v1.environment;
		const out = [];
		for (const run of [() => e.saveEnvPreset('While broken'), () => e.importEnvPreset(JSON.stringify({ label: 'Imp', background: '#224466' })), () => e.deleteEnvPreset('Warm')]) {
			try {
				await run();
				out.push('wrote');
			} catch (err) {
				out.push(err?.projectFile ? 'refused' : 'other: ' + String(err?.message ?? err));
			}
		}
		return out;
	});
	h.check(JSON.stringify(refusals) === '["refused","refused","refused"]', '2b. save, import and delete preset refuse while the file does not parse: ' + short(refusals));
	h.check((await rawTpenv(A)) === brokenText, '2b. ...and the hand-edited file is untouched');
	// old records arriving while the file is broken: the migration on the next boot moves nothing and deletes nothing
	await A.page.evaluate(async () => {
		const idb = window.__tp.test.v1.idb;
		for (let i = 0; i < 40; i++) await idb.idbPut('envpreset:m' + String(i).padStart(2, '0'), { label: 'm' + i, background: '#10' + String(i).padStart(2, '0') + '20' });
	});
	const oldKeys = () => A.page.evaluate(async () => (await window.__tp.test.v1.idb.idbKeys()).map(String).filter((k) => k.startsWith('envpreset:')));
	await h.freshReload(A, { label: 'migrate-broken' });
	await h.eventually(() => A.page.evaluate(() => typeof window.__tp?.test?.v1?.environment?.projectLooksNow === 'function'), (ok) => ok, 'the app is back', 20000);
	await A.page.waitForTimeout(2500);
	h.check((await oldKeys()).length === 40, '2b. a broken file: all 40 old records stay: ' + (await oldKeys()).length);
	h.check((await rawTpenv(A)) === brokenText, '2b. ...and the file is still the hand-edited text');

	console.log('\n=== 2c. 40 old presets into a fixed file: 32 move, 8 stay, nothing lost ===');
	await A.page.evaluate(async () => {
		const ex = window.__tp.test.v1.explorer;
		let items = [];
		ex.explorerItems.subscribe((x) => (items = x))();
		const rec = items.find((i) => String(i.name).toLowerCase() === 'global.tpenv');
		await ex.updateItemBytes(rec.id, JSON.stringify({ tpenv: 1, looks: {} }));
		localStorage.removeItem('tp-envpreset-kept-told');
	});
	await h.freshReload(A, { label: 'migrate-40' });
	await h.eventually(() => libraryTpenv(A), (f) => Object.keys(f?.looks ?? {}).length === 32, '2c. global.tpenv holds 32 looks', 20000);
	await h.eventually(oldKeys, (k) => k.length === 8, '2c. 8 old records stay', 10000);
	const file40 = await libraryTpenv(A);
	const stay = await oldKeys();
	const lost = [];
	for (let i = 0; i < 40; i++) {
		const n = 'm' + String(i).padStart(2, '0');
		if (!(n in (file40?.looks ?? {})) && !stay.includes('envpreset:' + n)) lost.push(n);
	}
	h.check(lost.length === 0, '2c. every old preset is in the file or still a record: lost ' + short(lost));
	h.check(file40?.looks?.m00?.background === '#100020', '2c. a moved look kept its background: ' + short(file40?.looks?.m00));
	h.check((await A.page.evaluate(() => localStorage.getItem('tp-envpreset-kept-told'))) === '8', '2c. the person was told once that 8 stayed');
	// leave the file as section 3 expects it: Warm in the project layer, no old records
	await A.page.evaluate(async () => {
		const ex = window.__tp.test.v1.explorer;
		const idb = window.__tp.test.v1.idb;
		for (const k of (await idb.idbKeys()).map(String)) if (k.startsWith('envpreset:')) await idb.idbDelete(k);
		let items = [];
		ex.explorerItems.subscribe((x) => (items = x))();
		const rec = items.find((i) => String(i.name).toLowerCase() === 'global.tpenv');
		await ex.updateItemBytes(rec.id, JSON.stringify({ tpenv: 1, looks: { Warm: { preset: 'sunset', exposure: 1.2 } } }));
	});
	await h.eventually(() => A.page.evaluate(() => Object.keys(window.__tp.test.v1.environment.projectLooksNow())), (k) => k.length === 1 && k[0] === 'Warm', '2c. the project layer is back to Warm', 15000);

	console.log('\n=== 3. the AI saves and applies a named look ===');
	const J = await h.setupPage(browser, 'joiner');
	await h.connect(J, A);
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');
		if (st?.joined !== true) throw new Error('the agent never joined: ' + short(st));

		const saved = await skyAllowed(B, A, { background: '#2a1b3d', exposure: 0.6, saveLook: 'Dusk' }, '3. set_sky saveLook');
		h.check(saved.savedLook === 'Dusk', '3. the answer names the saved look: ' + short(saved.savedLook));
		await h.eventually(() => env(A), (e) => e?.looks?.Dusk?.background === '#2a1b3d' && e.looks.Dusk.exposure === 0.6, '3. the host holds the scene look Dusk', 20000);
		await h.eventually(() => env(J), (e) => e?.looks?.Dusk?.background === '#2a1b3d', '3. the joiner received Dusk', 20000);
		const read = json(await call(B.client, 'get_environment', { names: true }));
		h.check((read.looks ?? []).some((l) => l.name === 'Dusk' && l.from === 'scene'), '3. get_environment lists Dusk as a scene look: ' + short(read.looks));
		const bad = json(await call(B.client, 'set_sky', { saveLook: '__proto__' }));
		h.check(!!bad.error && !bad.needsConfirm, '3. a bad look name is refused before the host is asked: ' + short(bad));

		await skyAllowed(B, A, { preset: 'studio' }, '3. back to studio');
		await h.eventually(() => env(A), (e) => e?.preset === 'studio', '3. the host is on Studio', 20000);
		const back = await skyAllowed(B, A, { preset: 'dusk' }, '3. preset dusk');
		h.check(!back.error, '3. preset "dusk" names the scene look: ' + short(back.preset));
		await h.eventually(() => env(A), (e) => e?.preset === 'custom' && e.customPreset?.background === '#2a1b3d' && e.exposure === 0.6, '3. the host shows Dusk again', 20000);
	} finally {
		await bounded(B.client.close(), 15000).catch(() => {});
	}

	console.log('\n=== 4. the Code tab scene.tpenv and the Explorer row ===');
	const tab = await A.page.evaluate(() => window.__tp.test.v1.codeWorkspace.openCode({ source: 'looks', ref: {} }));
	h.check(typeof tab === 'string' && tab.length > 0, '4. the Looks tab opens: ' + short(tab));
	const text0 = await A.page.evaluate((id) => window.__tp.test.v1.codeWorkspace.tabById(id)?.code ?? '', tab);
	h.check(/"Dusk"/.test(text0) && /"tpenv": ?1/.test(text0), '4. scene.tpenv shows the scene look Dusk');
	const env0 = await env(A);
	const broken = await A.page.evaluate(async (id) => {
		const cw = window.__tp.test.v1.codeWorkspace;
		cw.setTabCode(id, '{"tpenv":1,"looks":{"Dusk":');
		return cw.saveCodeTab(id, { quiet: true });
	}, tab);
	h.check(broken?.ok === false, '4. a broken scene.tpenv does not save: ' + short(broken));
	h.check(JSON.stringify(await env(A)) === JSON.stringify(env0), '4. ...and wrote nothing to the scene');
	const good = await A.page.evaluate(async ([id, text]) => {
		const cw = window.__tp.test.v1.codeWorkspace;
		const doc = JSON.parse(text);
		doc.looks.Night2 = { preset: 'night', background: '#010203', exposure: 0.4 };
		cw.setTabCode(id, JSON.stringify(doc, null, '\t'));
		return cw.saveCodeTab(id, { quiet: true });
	}, [tab, text0]);
	h.check(good?.ok === true, '4. the edited scene.tpenv saves: ' + short(good));
	await h.eventually(() => env(J), (e) => e?.looks?.Night2?.background === '#010203' && !!e.looks.Dusk, '4. the joiner has Night2 beside Dusk', 20000);
	await h.eventually(
		() => A.page.evaluate(() => window.__tp.test.v1.sceneAssets.sceneAssetList().filter((e) => e.group === 'config' && /\.tpenv$/.test(e.name)).map((e) => e.name)),
		(n) => n.length === 1 && n[0] === 'scene.tpenv',
		'4. Explorer Scene > config lists scene.tpenv',
		10000
	);

	console.log('\n=== 4b. a viewer\'s Code tab save of scene.tpenv applies nothing ===');
	const envJ0 = await env(J);
	await J.page.evaluate(() => window.__tp.test.v1.cloudHooks.rolesInfo.set({ myId: 'x', myRole: 'viewer', amAdmin: false, order: [], roleOf: () => 'viewer', setRole() {} }));
	const viewerSave = await J.page.evaluate(async () => {
		const cw = window.__tp.test.v1.codeWorkspace;
		const id = await cw.openCode({ source: 'looks', ref: {} });
		const doc = JSON.parse(cw.tabById(id)?.code ?? '{}');
		doc.looks = { ...(doc.looks ?? {}), ViewerLook: { background: '#0a0b0c' } };
		cw.setTabCode(id, JSON.stringify(doc));
		return cw.saveCodeTab(id, { quiet: true });
	});
	await J.page.evaluate(() => window.__tp.test.v1.cloudHooks.rolesInfo.set(null));
	h.check(viewerSave?.ok === false, '4b. the viewer\'s save is refused: ' + short(viewerSave));
	await J.page.waitForTimeout(1500);
	h.check(JSON.stringify(await env(J)) === JSON.stringify(envJ0), '4b. ...the viewer\'s own scene look is unchanged');
	h.check(!(await env(A))?.looks?.ViewerLook, '4b. ...and the host never got ViewerLook');

	console.log('\n=== 4c. a received environment is sanitized ===');
	const recv = await J.page.evaluate((cur) => {
		const e = window.__tp.test.v1.environment;
		e.applyRemoteEnvironment({
			...cur,
			preset: 'custom',
			customPreset: { label: 'Wire', background: '#203040', evil: { run: 'x' }, exposure: 99, hemi: { sky: '#ffffff', ground: 'javascript:1', intensity: 1 } },
			lights: [{ id: 'a', kind: 'laser' }, { id: 'b', kind: 'point', color: '#ff0000', intensity: 2, position: [1, 2, 3], extra: 1 }],
			looks: { ...(cur.looks ?? {}), Junk: 'nope' },
			changedAt: (cur.changedAt ?? 0) + 1
		});
		let v = null;
		e.environment.subscribe((x) => (v = x))();
		return JSON.parse(JSON.stringify(v));
	}, envJ0);
	h.check(recv?.customPreset?.background === '#203040' && !('evil' in (recv?.customPreset ?? {})), '4c. the custom look arrived without its unknown key: ' + short(recv?.customPreset));
	h.check(recv?.customPreset?.exposure === 20 && recv?.customPreset?.hemi?.ground === undefined, '4c. ...exposure clamped, a bad colour left out');
	h.check(recv?.lights?.length === 1 && recv.lights[0].id === 'b' && !('extra' in recv.lights[0]), '4c. lights: an unknown kind and an unknown key left out: ' + short(recv?.lights));
	h.check(!!recv?.looks?.Night2 && !recv?.looks?.Junk, '4c. named looks validated, the good ones kept');

	console.log('\n=== 5. Set Look Preset in Play: this peer only ===');
	await A.page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.updateGraph(s.SCENE_GRAPH, (g) => ({
			nodes: [
				...(g?.nodes ?? []),
				{ id: 'kN', type: 'keypress', position: { x: 0, y: 0 }, data: { type: 'keypress', label: 'Key Press', code: 'KeyN', pulse: 0.3 } },
				{ id: 'lN', type: 'setlookpreset', position: { x: 300, y: 0 }, data: { type: 'setlookpreset', label: 'Set Look Preset', look: 'Night2', blend: 0 } }
			],
			edges: [...(g?.edges ?? []), { id: 'eN', source: 'kN', target: 'lN', targetHandle: 'trigger' }]
		}));
	});
	await h.eventually(() => J.page.evaluate(() => {
		let g = null;
		window.__tp.test.v1.flowGraphs.subscribe((x) => (g = x))();
		return (g?.scene?.nodes ?? []).some((n) => n.type === 'setlookpreset');
	}), (ok) => ok, '5. the joiner has the Set Look Preset node', 20000);
	const authored = await env(J);
	await J.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	await J.page.waitForTimeout(900);
	await J.page.keyboard.press('n');
	await h.eventually(() => J.page.evaluate(() => window.__tp.test.v1.environment.playLookNow()), (p) => !!p?.done, '5. the joiner runs a play look', 10000);
	const now = await J.page.evaluate(() => window.__tp.test.v1.environment.playLookNow());
	h.check(now?.to?.background === '#010203' && now?.exposure === 0.4, '5. ...to Night2: ' + short(now));
	h.check((await A.page.evaluate(() => window.__tp.test.v1.environment.playLookNow())) === null, '5. the host, still editing, runs no play look (the trigger reached it too)');
	h.check(JSON.stringify((await env(J))?.looks) === JSON.stringify(authored?.looks) && (await env(J))?.preset === authored?.preset, '5. the authored look is untouched on the joiner');
	await J.page.evaluate(() => window.__tp.test.v1.isLocked.set(false));
	await h.eventually(() => J.page.evaluate(() => window.__tp.test.v1.environment.playLookNow()), (p) => p === null, '5. leaving Play drops the play look', 10000);

	await bounded(h.finish(browser), 30000);
	process.exit(2);
});
