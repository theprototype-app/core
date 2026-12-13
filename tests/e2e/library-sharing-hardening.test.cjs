// Library sharing hardening: a file an app brings into the library follows the same rule as a file a person adds
// ("When you add files during a session": ask / always / never), and never changes what else the library shares.
// Two real peers per setting (A = a person's tab with a connected app through the fake relay, B = a peer), so the
// reading is what B's own index and library hold.
//   per setting:  a sound with no folder named, a sound into a folder that exists, an image with no folder named,
//                 an image into a folder that exists, a sound into a folder the call makes, a sound whose bytes the
//                 library already holds as "not shared"
//   never:        nothing reaches B; the answer says the file stayed on this device
//   ask:          nothing reaches B; the person's own question lists the new files; the answer says it waits;
//                 once the person answers Share, exactly those files reach B
//   always:       the new files reach B
//   every setting: a photo saved to the library (Photo mode's own call) follows the same rule; no call changes the
//                 setting itself
//   never run:    an agent page whose profile carries no setting of its own keeps its import local and says so
// Run (local slot): APP_URL='https://theprototype.app:<port>/' node tests/e2e/library-sharing-hardening.test.cjs
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

/** a short mono WAV @param {number} hz */
function wav(hz) {
	const rate = 8000;
	const n = 800;
	const b = Buffer.alloc(44 + n * 2);
	b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
	b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24);
	b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
	for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin((i * 2 * Math.PI * hz) / rate)), 44 + i * 2);
	return b.toString('base64');
}

/** Installed in both pages: the stores and the readings the rows take. */
const INSTALL = () => {
	const S = window.__tp.test.v1;
	const val = (/** @type {any} */ s) => {
		let v;
		s.subscribe((/** @type {any} */ x) => (v = x))();
		return v;
	};
	window.__t = {
		S,
		val,
		bytes: (/** @type {string} */ s) => new TextEncoder().encode(s).buffer,
		b64: (/** @type {string} */ s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer,
		/** what this page's copy of the shared index names */
		index: () => {
			const d = val(S.projectManifest.projectManifest);
			return { items: (d.items ?? []).map((r) => ({ name: r.name, hash: r.hash })), folders: (d.folders ?? []).map((f) => f.name) };
		},
		/** every file this page's library holds (visible or on the hidden shelf) */
		library: () => [...val(S.explorer.explorerItems), ...val(S.explorer.hiddenItems)].map((i) => ({ name: i.name, hash: i.hash, share: i.share ?? null })),
		flags: () => ({
			items: Object.fromEntries(val(S.explorer.explorerItems).map((i) => [i.name, i.share ?? null])),
			folders: Object.fromEntries(val(S.explorer.explorerFolders).map((f) => [f.name, f.share ?? null]))
		}),
		ask: () => val(S.sharedLibrary.pendingShareAsk)
	};
};

const PRIVATE = ['take-private.txt', 'draft-private.txt', 'sketch-private.txt', 'photo-private.txt', 'beach-private.txt'];
const short = (x) => String(JSON.stringify(x)).slice(0, 420);
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/** One setting, one fresh pair. @param {any} browser @param {'never' | 'ask' | 'always'} pref */
async function runSetting(browser, pref) {
	console.log('\n=== When you add files during a session: ' + pref + ' ===');
	const A = await h.setupPage(browser, 'A-' + pref, { storage: { 'shared:shareNewFiles': pref } });
	const B = await h.setupPage(browser, 'B-' + pref, { storage: { 'shared:shareNewFiles': 'never' } });
	for (const P of [A, B]) {
		await P.page.waitForFunction(() => !!window.__tp?.test.v1?.sharedLibrary && !!window.__tp?.test.v1?.explorer && !!window.__tp?.test.v1?.projectManifest && !!window.__tp?.test.v1?.importFile, null, { timeout: 180000 });
		await P.page.evaluate(INSTALL);
	}
	const vetoWav = wav(330);
	// the person's own library, made before anyone connects: nothing in it is shared
	const made = await A.page.evaluate(async ({ vetoWav, pref }) => {
		const { S, bytes, b64 } = window.__t;
		const E = S.explorer;
		const L = S.sharedLibrary;
		await E.loadExplorer();
		L.shareNewFiles.set(pref);
		// a loaded machine can take longer than the library's own 10 s write guard: try again, and take the record a
		// late write left behind rather than a second copy
		const add = async (/** @type {ArrayBuffer} */ buf, /** @type {string} */ name, /** @type {string | null} */ folderId) => {
			for (let round = 0; ; round++) {
				const had = window.__t.val(E.explorerItems).find((/** @type {any} */ i) => i.name === name);
				if (had) return had;
				try {
					return await E.addItemFromBytes(buf, name, folderId);
				} catch (e) {
					if (round >= 4) throw e;
					await new Promise((r) => setTimeout(r, 3000));
				}
			}
		};
		const sounds = E.createFolder('Sounds', null);
		const drafts = E.createFolder('Drafts', sounds.id);
		const generated = E.createFolder('Generated', null);
		const family = E.createFolder('Family', null);
		const holiday = E.createFolder('Holiday', null);
		const kept = E.createFolder('Kept', null);
		await add(bytes('take ' + Math.random()), 'take-private.txt', sounds.id);
		await add(bytes('draft ' + Math.random()), 'draft-private.txt', drafts.id);
		await add(bytes('sketch ' + Math.random()), 'sketch-private.txt', generated.id);
		await add(bytes('photo ' + Math.random()), 'photo-private.txt', family.id);
		await add(bytes('beach ' + Math.random()), 'beach-private.txt', holiday.id);
		const marker = await add(bytes('marker ' + Math.random()), 'marker.txt', null);
		const marker2 = await add(bytes('marker two ' + Math.random()), 'marker2.txt', null);
		const veto = await add(b64(vetoWav), 'kept-here.wav', kept.id);
		L.unshareItem(veto.id); // the person's "not this one"
		await new Promise((r) => setTimeout(r, 600));
		return { marker: marker.id, marker2: marker2.id, veto: { id: veto.id, hash: veto.hash }, pref: window.__t.val(L.shareNewFiles) };
	}, { vetoWav, pref });
	h.check(made.pref === pref, `premise: the person's setting is "${pref}" (${made.pref})`);

	await h.connect(B, A);
	// `ask` puts its question about the files the person brought along: the person keeps them local
	if (pref === 'ask') {
		await h.eventually(() => A.page.evaluate(() => !!window.__t.ask()), (x) => x === true, 'premise: the person is asked about the files they brought', 15000);
		await A.page.evaluate(() => window.__t.S.sharedLibrary.resolveShareAsk('keep'));
	}

	// the connected app
	await A.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(A.page);
	await installProvider(A.page);
	await A.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'the app is connected to the person\'s tab', 20000);
	const hello = relay.frames.find((x) => x.f.type === 'hello')?.f;
	h.check(['upload_asset', 'add_image'].every((n) => hello?.tools?.includes(n)), `premise: the app is offered upload_asset and add_image (${hello?.tools?.length} tools)`);
	h.check(!['accept_offer', 'pending_offers'].some((n) => hello?.tools?.includes(n)), `premise: and no tool that answers a question in the person's tab`);
	let seq = 0;
	const call = async (tool, args = {}) => {
		const id = pref + '-c' + ++seq;
		relay.call(id, tool, args, 'edit');
		const a = await relay.answer(id, 180000);
		return a?.type === 'result' ? a.result : { error: a?.error?.message ?? JSON.stringify(a) };
	};
	const canvas = (c) => ({ width: 16, height: 16, background: c });

	const cardsBefore = await A.page.evaluate(() => window.__t.val(window.__t.S.toastStore).filter((t) => t && typeof t === 'object' && t.actions?.length).length);
	const r = {
		soundDefault: await call('upload_asset', { data: wav(440), name: 'ai-sound-default' }),
		soundNamed: await call('upload_asset', { data: wav(550), name: 'ai-sound-family', folder: 'Family' }),
		imageDefault: await call('add_image', { name: 'ai-image-default', canvas: canvas('#113355'), place: false }),
		imageNamed: await call('add_image', { name: 'ai-image-holiday', canvas: canvas('#553311'), folder: 'Holiday', place: false }),
		soundNew: await call('upload_asset', { data: wav(660), name: 'ai-sound-new', folder: 'Made by the app' }),
		soundVeto: await call('upload_asset', { data: vetoWav, name: 'ai-sound-kept', folder: 'Made by the app' })
	};
	// Photo mode's "Save to scene shots" files its PNG through this same call
	r.photo = await A.page.evaluate(async (png) => {
		const x = window.__t.S.importFile;
		const m = await (typeof x === 'function' ? x() : x);
		try {
			const f = await m.fileIntoLibrary(new Uint8Array(window.__t.b64(png)), 'photo-shot.png', 'Scene shots/Untitled scene');
			return { hash: f.item.hash, sharing: f.sharing };
		} catch (e) {
			return { error: String(e?.message ?? e) };
		}
	}, PNG);
	for (const [k, v] of Object.entries(r)) h.check(!v?.error, `premise: ${k} was filed (${short(v)})`);
	const setting = await A.page.evaluate(() => ({ store: window.__t.val(window.__t.S.sharedLibrary.shareNewFiles), kept: localStorage.getItem('shared:shareNewFiles') }));
	h.check(setting.store === pref && setting.kept === pref, `${pref}: the app's calls leave the person's setting as it was (${short(setting)})`);
	const cardsAfter = await A.page.evaluate(() => window.__t.val(window.__t.S.toastStore).filter((t) => t && typeof t === 'object' && t.actions?.length).map((t) => String(t.text).slice(0, 80)));
	console.log(`INFO questions with buttons on the person's screen: ${cardsBefore} before the calls, after: ${JSON.stringify(cardsAfter)}`);
	const aiHashes = {
		soundDefault: r.soundDefault?.hash,
		soundNamed: r.soundNamed?.hash,
		imageDefault: r.imageDefault?.file?.hash ?? r.imageDefault?.hash,
		imageNamed: r.imageNamed?.file?.hash ?? r.imageNamed?.hash,
		soundNew: r.soundNew?.hash,
		photo: r.photo?.hash
	};
	h.check(Object.values(aiHashes).every((x) => typeof x === 'string' && x), `premise: every answer names its file's hash (${short(aiHashes)})`);

	// the control: the person shares one file by hand AFTER the calls. Once B's index names it, every publish the calls
	// caused has reached B too (one ordered link), so "B does not hold X" below is a reading, not a race.
	const control = async (id, name) => {
		await A.page.evaluate((id) => window.__t.S.sharedLibrary.shareItem(id), id);
		await h.eventually(() => B.page.evaluate(() => window.__t.index().items.map((i) => i.name)), (n) => n.includes(name), `control: a file the person shares by hand reaches the peer (${name})`, 30000);
		await B.page.waitForTimeout(2500);
	};
	await control(made.marker, 'marker.txt');

	const read = async () => ({
		bIndex: await B.page.evaluate(() => window.__t.index()),
		bLib: await B.page.evaluate(() => window.__t.library()),
		aFlags: await A.page.evaluate(() => window.__t.flags()),
		aAsk: await A.page.evaluate(() => window.__t.ask())
	});
	let s = await read();
	const bNames = () => new Set([...s.bIndex.items.map((i) => i.name), ...s.bLib.map((i) => i.name)]);
	const bHashes = () => new Set([...s.bIndex.items.map((i) => i.hash), ...s.bLib.map((i) => i.hash)]);
	console.log('INFO peer index: ' + short(s.bIndex));
	console.log('INFO person flags: ' + short(s.aFlags));

	// ---- the veto holds whatever the setting ------------------------------------------------------------------
	h.check(s.aFlags.items['kept-here.wav'] === 'no', `${pref}: a file the person marked "not shared" stays so when an app brings the same bytes (${s.aFlags.items['kept-here.wav']})`);
	h.check(!bHashes().has(made.veto.hash), `${pref}: and the peer holds neither its row nor its bytes`);
	h.check(/not shared|stays? (local|on this device)|kept/i.test(JSON.stringify(r.soundVeto?.sharing ?? '')), `${pref}: the answer says so (${short(r.soundVeto?.sharing)})`);

	if (pref !== 'always') {
		// ---- what the person had stays where it was -----------------------------------------------------------
		const leak = (names) => names.filter((n) => bNames().has(n));
		h.check(leak(['take-private.txt', 'draft-private.txt']).length === 0, `${pref}: a sound with no folder named shares nothing from the person's own Sounds folder (peer holds: ${leak(['take-private.txt', 'draft-private.txt'])})`);
		h.check(leak(['photo-private.txt']).length === 0, `${pref}: a sound into a folder that exists shares nothing else in it (peer holds: ${leak(['photo-private.txt'])})`);
		h.check(leak(['sketch-private.txt']).length === 0, `${pref}: an image with no folder named shares nothing from the person's own Generated folder (peer holds: ${leak(['sketch-private.txt'])})`);
		h.check(leak(['beach-private.txt']).length === 0, `${pref}: an image into a folder that exists shares nothing else in it (peer holds: ${leak(['beach-private.txt'])})`);
		h.check(PRIVATE.every((n) => s.aFlags.items[n] === null), `${pref}: the person's own files are still unmarked (${short(PRIVATE.map((n) => s.aFlags.items[n]))})`);
		h.check(['Sounds', 'Drafts', 'Generated', 'Family', 'Holiday'].every((n) => s.aFlags.folders[n] === null), `${pref}: and so are the person's own folders (${short(s.aFlags.folders)})`);
		// ---- the new files follow the setting ------------------------------------------------------------------
		for (const [k, hash] of Object.entries(aiHashes)) h.check(!bHashes().has(hash), `${pref}: the new file is not shared (${k})`);
	}
	if (pref === 'never') {
		for (const k of Object.keys(aiHashes)) h.check(/stays? (local|on this device)|not shared/i.test(JSON.stringify(r[k]?.sharing ?? '')), `never: the answer says peers will not see it (${k}: ${short(r[k]?.sharing)})`);
		h.check(s.aAsk === null, 'never: and the person is asked nothing');
	}
	if (pref === 'ask') {
		const asked = new Set((s.aAsk?.items ?? []).map((i) => i.hash));
		for (const [k, hash] of Object.entries(aiHashes)) h.check(asked.has(hash), `ask: the person's own question lists the new file (${k})`);
		h.check((s.aAsk?.items ?? []).every((i) => Object.values(aiHashes).includes(i.hash)), `ask: and nothing else (${short((s.aAsk?.items ?? []).map((i) => i.name))})`);
		for (const k of Object.keys(aiHashes)) h.check(/wait|ask/i.test(JSON.stringify(r[k]?.sharing ?? '')), `ask: the answer says it waits for the person (${k}: ${short(r[k]?.sharing)})`);
		// the person presses Share
		await A.page.evaluate(() => window.__t.S.sharedLibrary.resolveShareAsk('share'));
		await h.eventually(() => B.page.evaluate(() => window.__t.index().items.map((i) => i.hash)), (l) => Object.values(aiHashes).every((x) => l.includes(x)), 'ask: once the person answers Share, the new files reach the peer', 30000);
		await control(made.marker2, 'marker2.txt');
		s = await read();
		h.check(PRIVATE.every((n) => !bNames().has(n)), `ask: and still nothing else does (${short([...bNames()])})`);
	}
	if (pref === 'always') {
		await h.eventually(() => B.page.evaluate(() => window.__t.index().items.map((i) => i.hash)), (l) => Object.values(aiHashes).every((x) => l.includes(x)), 'always: the new files reach the peer', 30000);
		for (const k of Object.keys(aiHashes)) h.check(/shared/i.test(JSON.stringify(r[k]?.sharing ?? '')) && !/not shared/i.test(JSON.stringify(r[k]?.sharing ?? '')), `always: the answer says it is shared (${k}: ${short(r[k]?.sharing)})`);
	}

	// ---- an agent page whose profile has no setting of its own (an older agent package) ------------------------
	if (pref === 'never') {
		const C = await h.setupPageQuiet(browser, 'C-agent', [A, B], { storage: { agentApi: '1', 'shared:shareNewFiles': 'ask' } });
		await C.page.waitForFunction(() => !!window.__tp?.test.v1?.sharedLibrary && !!window.__tp?.test.v1?.explorer && typeof window.tpAgent?.exec === 'function', null, { timeout: 90000 });
		await C.page.evaluate(INSTALL);
		await h.connect(C, A);
		// its own picture: bytes nobody else in the session holds, or "A does not hold it" would read A's own copy
		const own = await C.page.evaluate(() => {
			const c = document.createElement('canvas');
			c.width = c.height = 4;
			const g = c.getContext('2d');
			g.fillStyle = '#' + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0');
			g.fillRect(0, 0, 4, 4);
			g.fillStyle = '#' + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0');
			g.fillRect(1, 1, 2, 2);
			return c.toDataURL('image/png').split(',')[1];
		});
		const got = await C.page.evaluate((png) => window.tpAgent.exec('import_asset', { data: png, name: 'agent-brought', place: false }), own);
		h.check(!got?.error && !!got?.file?.hash, `premise: the agent page filed its import (${short(got)})`);
		h.check(/peers do not see it/i.test(String(got?.sharing)) && /agent package needs an update/i.test(String(got?.sharing)) && /--share-imports/.test(String(got?.sharing)), `agent page, no setting of its own: the answer says peers will not see the file, names --share-imports and that an older package needs an update (${short(got?.sharing)})`);
		const cSetting = await C.page.evaluate(() => ({ store: window.__t.val(window.__t.S.sharedLibrary.shareNewFiles), kept: localStorage.getItem('shared:shareNewFiles') }));
		h.check(cSetting.store === 'ask' && cSetting.kept === 'ask', `agent page: a call through the page's own API leaves the setting as it was (${short(cSetting)})`);
		// the control from C's side: a file shared by hand reaches the person, so "A does not hold it" is a reading
		await C.page.evaluate(async () => {
			const it = await window.__t.S.explorer.addItemFromBytes(window.__t.bytes('c marker ' + Math.random()), 'c-marker.txt', null);
			window.__t.S.sharedLibrary.shareItem(it.id);
		});
		await h.eventually(() => A.page.evaluate(() => window.__t.index().items.map((i) => i.name)), (n) => n.includes('c-marker.txt'), 'control: a file the agent page shares by hand reaches the person', 30000);
		await A.page.waitForTimeout(2500);
		const aHolds = await A.page.evaluate(() => [...window.__t.index().items.map((i) => i.hash), ...window.__t.library().map((i) => i.hash)]);
		h.check(!aHolds.includes(got?.file?.hash), 'agent page, no setting of its own: the import stays on its own device');
		await C.context?.close?.().catch(() => {});
		await A.page.waitForTimeout(1500);
	}

	// ---- a private scene ---------------------------------------------------------------------------------------
	if (pref !== 'ask') {
		await A.page.evaluate(() => window.__tp.test.v1.levels.currentLevel.set({ name: 'Secret', hash: '', unsaved: true, private: true }));
		await A.page.waitForTimeout(800);
		const p = await call('upload_asset', { data: wav(770), name: 'ai-sound-private-scene' });
		h.check(!p?.error, `premise: a sound filed while the person is in a private scene (${short(p)})`);
		await control(made.marker2, 'marker2.txt');
		s = await read();
		if (pref === 'never') h.check(!bHashes().has(p?.hash), 'never, in a private scene: the new file is not shared');
		else console.log(`INFO always, in a private scene: the peer ${bHashes().has(p?.hash) ? 'holds' : 'does not hold'} the new file (the library is session-wide by design)`);
		if (pref === 'never') h.check(PRIVATE.every((n) => !bNames().has(n)), `never, in a private scene: nothing of the person's own is shared (${short([...bNames()])})`);
	}
	await A.context?.close?.().catch(() => {});
	await B.context?.close?.().catch(() => {});
}

h.run(async () => {
	const browser = await h.launch();
	const only = (process.env.SHARE_PREFS || 'never,ask,always').split(',');
	for (const pref of /** @type {const} */ (['never', 'ask', 'always'])) if (only.includes(pref)) await runSetting(browser, pref);
	await h.finish(browser); // a FAIL line sets the exit code
});
