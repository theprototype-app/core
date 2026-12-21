// "My files in a scene: Only ones I added or shared", two real peers.
//
// H hosts with the setting on, G joins as an editor. Sharing is None, so only "the open scene uses it" can
// answer an ask. Each ask is a raw `getasset`: the point is what H answers whatever a peer sends.
//   1. a file the scene named before G came is answered (the host's own reference);
//   2. G makes the scene name another file of H's (a synced rename): refused, no bytes, and H is asked;
//   3. Keep private: still refused, and H is not asked about that file again;
//   4. another file, Share: it reaches G without a new ask;
//   4b. G gives a decal an image of H's (a push on assign, not an ask): the push is held, no bytes, no share mark;
//   5. the setting back on "Any the scene uses": the file from 2 is answered (the behaviour before).
//
// Run: APP_URL='https://localhost:5990/' npm run e2e -- asset-ask-refs
const h = require('./helpers.cjs');

const debug = (p) => p.page.evaluate(() => window.__tp.test.v1.sessionVolumes.volumeDebug());
const holds = (p, hash) => p.page.evaluate((x) => !!window.__tp.test.v1.explorer.itemByHash(x), hash);
const ask = (p, host, hash) =>
	p.page.evaluate(
		([id, x]) => {
			let peers;
			window.__tp.test.v1.peers.subscribe((v) => (peers = v))();
			peers.connections[id].send({ type: 'getasset', hash: x });
		},
		[host.id, hash]
	);
const lines = async (p, start) => (await debug(p)).log.filter((l) => l.startsWith(start)).length;
const refusals = (p, hash) => lines(p, 'refused getasset ' + hash.slice(0, 12));
const questions = async (p, hash) => (await debug(p)).log.filter((l) => l.startsWith('scene ref question') && l.includes(hash.slice(0, 12))).length;
const press = (p, label) =>
	p.page.evaluate((text) => {
		const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === text);
		b?.click();
		return !!b;
	}, label);
const sees = (p, text) => p.page.evaluate((t) => document.body.innerText.includes(t), text);
/** G renames the scene's box so the scene names `hash`; resolves when H's copy carries the name */
async function nameIt(G, H, hash) {
	await G.page.evaluate((x) => {
		const s = window.__tp.test.v1;
		let group;
		s.objectsGroup.subscribe((v) => (group = v))();
		s.objectActions.renameObject(group.children.find((c) => c.isMesh).uuid, x);
	}, hash);
	await h.eventually(
		() =>
			H.page.evaluate(() => {
				let group;
				window.__tp.test.v1.objectsGroup.subscribe((v) => (group = v))();
				return group.children.find((c) => c.isMesh)?.name ?? '';
			}),
		(n) => n === hash,
		"premise: G's rename reached H's scene",
		20000
	);
	// the answerer re-reads its scene at most every 5 s
	await H.page.waitForTimeout(5500);
}

/** G presses Save on host (a raw `volsave`); resolves with the asset entries of the scene file H wrote */
async function savedFiles(G, H, id) {
	const before = (await debug(H)).log.filter((l) => /^volsave from .+: saved /.test(l)).length;
	await G.page.evaluate(
		([host, x]) => {
			let peers;
			window.__tp.test.v1.peers.subscribe((v) => (peers = v))();
			peers.connections[host].send({ type: 'volsave', id: x, count: 1 });
		},
		[H.id, id]
	);
	await h.eventually(() => debug(H), (d) => d.log.filter((l) => /^volsave from .+: saved /.test(l)).length > before, `premise: H saved the scene for G (${id})`, 120000);
	return H.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		let level;
		s.levels.currentLevel.subscribe((v) => (level = v))();
		const item = s.explorer.itemByHash(level?.hash);
		if (!item) return null;
		const bytes = new Uint8Array(await (await s.explorer.itemBlob(item.id)).arrayBuffer());
		// the zip's central directory names every entry in plain text
		const text = new TextDecoder('latin1').decode(bytes);
		return [...new Set(text.match(/assets\/[0-9a-f]{16,}/g) ?? [])];
	});
}

h.run(async () => {
	const browser = await h.launch();
	const H = await h.setupPage(browser, 'H');
	const G = await h.setupPage(browser, 'G');
	for (const peer of [H, G]) {
		await peer.page.waitForFunction(() => !!window.__tp?.test.v1?.sessionVolumes && !!window.__tp?.test.v1?.explorer && !!window.__tp?.test.v1?.levels, null, { timeout: 60000 });
		await peer.page.evaluate(async () => {
			const s = window.__tp?.test.v1;
			await s.explorer.loadExplorer();
			await s.explorer.clearLibrary();
			s.levels.currentLevel.set(null);
		});
	}

	const f = await H.page.evaluate(async () => {
		const s = window.__tp?.test.v1;
		const add = async (name, text) => (await s.explorer.addItemFromBytes(new TextEncoder().encode(text).buffer, name, null)).hash;
		const out = {
			before: await add('before.txt', 'the scene named this before any guest came'),
			secret: await add('secret.txt', 'private: only a guest points the scene at this'),
			second: await add('second.txt', 'private until the host says Share')
		};
		// a real image: a decal decodes what it is given
		const c = document.createElement('canvas');
		c.width = c.height = 4;
		c.getContext('2d').fillRect(0, 0, 4, 4);
		const png = await new Promise((r) => c.toBlob(r, 'image/png'));
		out.picture = (await s.explorer.addItemFromBytes(await png.arrayBuffer(), 'picture.png', null)).hash;
		s.commandsHandler.sceneCommand('/create box');
		await new Promise((r) => setTimeout(r, 1300));
		s.objectActions.deselectObject();
		let group;
		s.objectsGroup.subscribe((v) => (group = v))();
		group.children.find((c) => c.isMesh).userData.anAssetReference = out.before;
		out.scene = (await s.levels.saveSceneAsLevel('Castle', null)).hash;
		s.sessionVolumes.setSceneRefs('mine');
		s.sessionVolumes.setShareScope('none');
		return out;
	});
	h.check(!!f.before && !!f.secret && !!f.second && !!f.picture && !!f.scene, 'premise: H holds its files and the saved scene');

	await h.connect(G, H);
	await h.eventually(() => debug(H), (d) => d.sentTo.includes(G.id), "premise: G is H's guest", 30000);
	await H.page.waitForTimeout(1500);

	// ---- 1. the host's own reference ---------------------------------------------------------------
	await ask(G, H, f.before);
	await h.eventually(() => holds(G, f.before), (x) => x === true, 'a file the scene named before the guest came is answered', 20000);

	// ---- 2. a reference a guest wrote ----------------------------------------------------------------
	await nameIt(G, H, f.secret);
	await ask(G, H, f.secret);
	await h.eventually(() => refusals(H, f.secret), (n) => n >= 1, 'a file only a guest pointed the scene at is refused', 15000);
	await h.eventually(() => questions(H, f.secret), (n) => n === 1, '...and the host is asked about it', 15000);
	h.check(await sees(H, 'The scene uses "secret.txt", which you have not shared.'), 'the question names the file');
	await G.page.waitForTimeout(1500);
	h.check(!(await holds(G, f.secret)), '...and no bytes reached G');

	// ---- 3. Keep private -------------------------------------------------------------------------------
	h.check(await press(H, 'Keep private'), 'premise: the question has a Keep private button');
	const n3 = await refusals(H, f.secret);
	await ask(G, H, f.secret);
	await h.eventually(() => refusals(H, f.secret), (n) => n === n3 + 1, 'Keep private: the same file is refused again', 15000);
	await G.page.waitForTimeout(1500);
	h.check((await questions(H, f.secret)) === 1, '...and the host is not asked about it a second time');
	h.check(!(await holds(G, f.secret)), '...and still no bytes reached G');

	// ---- 4. Send -----------------------------------------------------------------------------------------
	// one question at a time, 15 s apart
	await H.page.waitForTimeout(15000);
	await nameIt(G, H, f.second);
	await ask(G, H, f.second);
	await h.eventually(() => questions(H, f.second), (n) => n === 1, 'another file: refused first, and the host is asked', 30000);
	h.check(!(await holds(G, f.second)), '...no bytes before the answer');
	h.check(await press(H, 'Share'), 'premise: the question has a Share button');
	await h.eventually(() => holds(G, f.second), (x) => x === true, 'Share: the file reaches G without a new ask', 20000);

	// ---- 4b. a push on assign --------------------------------------------------------------------------
	// G puts a decal on the box and gives it H's picture: H's own scene code would push the image on assign
	const decal = await G.page.evaluate(async (x) => {
		const s = window.__tp.test.v1;
		let group;
		s.objectsGroup.subscribe((v) => (group = v))();
		const box = group.children.find((c) => c.isMesh);
		const e = await s.decalEdit;
		const made = e.placeDecalOn(box, [box.position.x + 0.5, box.position.y, box.position.z], [1, 0, 0], { size: [0.3, 0.3, 0.25], quiet: true });
		if (!made) return 'refused: ' + e.lastDecalRefusal();
		e.setDecalFor(made.uuid, { image: x });
		return made.uuid;
	}, f.picture);
	h.check(!!decal && !decal.startsWith('refused'), `premise: G placed a decal with H's picture (${decal})`);
	await h.eventually(
		() =>
			H.page.evaluate((u) => {
				let group;
				window.__tp.test.v1.objectsGroup.subscribe((v) => (group = v))();
				return group.getObjectByProperty('uuid', u)?.userData?.decal?.image ?? '';
			}, decal),
		(x) => x === f.picture,
		"premise: the decal and its image name reached H's scene",
		20000
	);
	await h.eventually(() => lines(H, 'held push ' + f.picture.slice(0, 12)), (n) => n >= 1, 'a push of a file only a guest assigned is held', 20000);
	await G.page.waitForTimeout(2500);
	h.check(!(await holds(G, f.picture)), '...and no bytes reached G');
	h.check(!(await H.page.evaluate((x) => window.__tp.test.v1.explorer.itemByHash(x)?.share, f.picture)), '...and the file got no share mark');

	// ---- 4c. Save on host: the scene file leaves out what the host did not let leave ----------------------
	// a scene file carries what the scene asset list names (a sample, a texture): name the three files there,
	// as a sound device or a material would, so the writer has to choose
	await H.page.evaluate((x) => {
		const s = window.__tp.test.v1;
		s.sceneAssets.registerSceneAssetSource(() => [
			{ hash: x.before, name: 'before.txt', kind: 'audio' },
			{ hash: x.secret, name: 'secret.txt', kind: 'audio' },
			{ hash: x.picture, name: 'picture.png', kind: 'image' }
		]);
		s.sceneAssets.refreshSceneAssets();
	}, f);
	await h.eventually(
		() => H.page.evaluate((x) => window.__tp.test.v1.sceneAssets.sceneAssetList().filter((a) => [x.before, x.secret, x.picture].includes(a.hash)).length, f),
		(n) => n === 3,
		'premise: the scene asset list names the three files',
		10000
	);
	const kept = await savedFiles(G, H, 'strict');
	h.check(Array.isArray(kept), `premise: H's saved scene file was read (${JSON.stringify(kept)})`);
	h.check(!!kept && kept.some((x) => x.includes(f.before)), "the saved scene file carries the host's own file");
	h.check(!!kept && !kept.some((x) => x.includes(f.picture)), '...and not the picture only a guest assigned');
	h.check(!!kept && !kept.some((x) => x.includes(f.secret)), '...nor the file the host kept private');
	h.check(!(await holds(G, f.picture)) && !(await holds(G, f.secret)), '...and neither reached G by the save');

	// ---- 5. the setting off: the behaviour before --------------------------------------------------------
	await H.page.evaluate(() => window.__tp.test.v1.sessionVolumes.setSceneRefs('any'));
	await nameIt(G, H, f.secret);
	await ask(G, H, f.secret);
	await h.eventually(() => holds(G, f.secret), (x) => x === true, 'Any the scene uses: the guest-named file is answered, as before', 20000);
	await G.page.waitForTimeout(11000); // the host takes one Save on host per guest every few seconds
	const all = await savedFiles(G, H, 'any');
	h.check(!!all && all.some((x) => x.includes(f.picture)), 'Any the scene uses: the saved scene file carries the picture, as before');

	const errs = [...(await h.pageErrors(H)), ...(await h.pageErrors(G))];
	h.check(errs.length === 0, `no page errors (${JSON.stringify(errs)})`);
	await h.finish(browser);
});
