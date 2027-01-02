// Plan 116: the community install path and its card, with a stand-in library provider (installed through the test
// facade, cloudHooks.setLibraryProvider, as my-nodes.test.cjs installs its provider). Kits are built with the real
// bundleCore.buildBundle in Node and served by the stand-in as bytes.
//   1  Add shows the card: words from the record, the name in its own box, buttons arm after 600 ms; busy while open
//   2  a scripted (untrusted) click or a forged event does not answer it
//   3  Not now writes nothing (files, node library, scene, panels unchanged)
//   4  the same version again asks again; Add writes ONE group with the tag, the nodes, the file, a held panel; one undo
//   5  a tampered zip is refused before any write (no card); a kit with module code is refused
//   6  a #kit= link opens the listing, never the card; a Viewer cannot add
//   7  an AI proposal shows "suggests" above the same card; after Not now it is not proposed again
//   8  an Editor's add reaches a peer with the tag, and the peer's toast is made there from the library
// Run: e2e-slot --local ... -- env APP_URL=https://localhost:<port>/ node tests/e2e/community-install.test.cjs
const { zipSync } = require('fflate');
const h = require('./helpers.cjs');

const ITEM = 'abc123def456ghi';
const OWNER = 'own123own123own';
const short = (v) => JSON.stringify(v ?? null).slice(0, 320);

function png() {
	// an 8x8 png header + a tiny body (the validator reads the header for its size)
	const b = Buffer.from('89504e470d0a1a0a0000000d4948445200000008000000080806000000c40fbe8b0000000d49444154789c63f8ffff3f0005fe02fea7d6a4d00000000049454e44ae426082', 'hex');
	return new Uint8Array(b);
}

async function kits() {
	const B = await import('../../src/lib/community/bundleCore.js');
	const LIB = B.communityLib('alice', ITEM, 'door');
	const CODE = `export default node({\n\tlib: "${LIB}",\n\tversion: "1.0.0",\n\tname: "Door",\n\tinputs: {},\n\toutputs: {},\n\trun() {}\n});\n`;
	const obj = (name, children = []) => ({ uuid: 'u-' + name, type: 'Group', name, layers: 1, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], userData: {}, children });
	const draft = {
		item: ITEM, owner: OWNER, kind: 'system', name: 'Door system', slug: 'door-system', version: '1.2.0', summary: 'A door.',
		tags: ['door'], license: 'MIT', appVersion: '2.4.0',
		nodes: [{ lib: LIB, version: '1.0.0', code: CODE }],
		panels: [{ id: 'doorpanel', spec: { title: 'Door', controls: [{ type: 'button', id: 'open', label: 'Open' }] }, script: 'on("open", () => {});\n' }],
		part: { format: 1, objects: [obj('door', [obj('handle')])], graphs: {} },
		assets: [{ bytes: png(), ext: 'png', name: 'wood.png', kind: 'texture', license: 'CC0-1.0' }]
	};
	const good = await B.buildBundle(draft);
	const goodRead = await B.readBundle(good.bytes);
	const goodValid = await B.validateBundle(goodRead.files);
	const digest = await B.bundleDigest(goodRead.files);
	// tampered: one byte of the node changed, re-zipped (its digest no longer matches the record)
	const bad = new Map(goodRead.files);
	const node = [...bad.keys()].find((k) => k.startsWith('nodes/'));
	bad.set(node, new TextEncoder().encode(CODE.replace('run() {}', 'run() { }')));
	const tampered = zipSync(Object.fromEntries(bad), { level: 6 });
	// module code: bundle.json lists a module (the record's digest is this file's own, so only the validator refuses it)
	const mod = new Map(goodRead.files);
	const m = JSON.parse(new TextDecoder().decode(mod.get('bundle.json')));
	m.modules = [{ id: 'x', file: 'x.js' }];
	mod.set('bundle.json', new TextEncoder().encode(JSON.stringify(m)));
	const modBytes = zipSync(Object.fromEntries(mod), { level: 6 });
	const modDigest = await B.bundleDigest(mod);
	return { LIB, good: Buffer.from(good.bytes).toString('base64'), tampered: Buffer.from(tampered).toString('base64'), mod: Buffer.from(modBytes).toString('base64'), digest, modDigest, valid: goodValid.ok, problems: goodValid.problems };
}

/** the stand-in for the cloud plugin's library provider, in a page */
const PROVIDER = `(k) => {
	const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
	window.__lib = { fetches: 0, serve: 'good', digest: k.digest };
	const listing = { id: k.item, kind: 'system', title: 'Door system', summary: 'A door.', handle: 'alice', joined: '2026-11-03T10:00:00Z', owner: k.owner, license: 'MIT', version: '1.2.0' };
	window.__tp.test.v1.cloudHooks.setLibraryProvider({
		search: async () => ({ items: [listing] }),
		get: async (id) => (id === k.item ? { ...listing } : null),
		versions: async (id) => (id === k.item ? [{ id: 'ver1', item: k.item, owner: k.owner, version: '1.2.0', license: 'MIT', created: '2026-12-01', digest: window.__lib.digest, yanked: !!window.__lib.yank }] : []),
		fetchBundle: async (vid) => { window.__lib.fetches++; return bytes(k[window.__lib.serve]); }
	});
}`;

/** what the page holds now: files, node library keys, top-level objects, panels */
const state = (page) =>
	page.evaluate(() => {
		const t = window.__tp.test.v1;
		let items = [];
		t.explorer.explorerItems.subscribe((x) => (items = x))();
		let group;
		t.objectsGroup.subscribe((g) => (group = g))();
		let panels;
		t.scenePanels.scenePanels.subscribe((p) => (panels = p))();
		const lib = t.nodeLibrary.getNodeLibrary();
		return {
			files: items.length,
			lib: Object.keys(lib),
			libFrom: Object.values(lib).map((e) => e.from ?? null),
			objects: group.children.length,
			kits: group.children.filter((o) => o.userData?.from).map((o) => ({ name: o.name, from: o.userData.from, kids: o.children.length })),
			panels: panels.list.length
		};
	});
const ask = (page, extra = {}) =>
	page.evaluate((extra) => {
		window.__ans = null;
		window.__tp.test.v1.communityInstall.requestKitInstall({ item: 'abc123def456ghi', version: '1.2.0', versionId: 'ver1', as: 'scene', ...extra }).then((a) => (window.__ans = a));
	}, extra);
const answer = (page) => page.evaluate(() => window.__ans);
const card = (page) => page.locator('[data-kit-card]');
const waitAnswer = (page, label) => h.eventually(() => answer(page), (a) => !!a, label, 15000).then(() => answer(page));

h.run(async () => {
	const K = await kits();
	h.check(K.valid, '0. premise: the stand-in kit is a valid kit ' + short(K.problems));
	const k = { item: ITEM, owner: OWNER, good: K.good, tampered: K.tampered, mod: K.mod, digest: K.digest };
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	await A.page.evaluate(() => window.__tp.test.v1.menuModalsLazy?.load?.());
	await h.eventually(() => A.page.evaluate(() => !!window.__tp.test.v1.communityInstall), (x) => x, '0. premise: the install path is on the page');
	await A.page.evaluate(`(${PROVIDER})(${JSON.stringify(k)})`);
	const before = await state(A.page);

	console.log('\n=== 1. Add shows the card ===');
	await ask(A.page);
	await card(A.page).waitFor({ timeout: 15000 });
	h.check(await A.page.locator('[data-kit-answer="add"]').isDisabled(), '1. Add is not armed at once');
	h.check((await A.page.locator('[data-kit-name]').textContent()).trim() === 'Door system', '1. the name sits in its own box');
	h.check((await A.page.locator('#kit-card-ask').textContent()).replace(/\s+/g, ' ').trim() === 'Add Door system to this scene?', '1. the question');
	h.check((await A.page.locator('[data-kit-byline]').textContent()).trim() === 'By @alice (joined Nov 2026), version 1.2.0, licence MIT. From the community library: ThePrototype has not checked it.', '1. the byline from the record');
	h.check((await A.page.locator('[data-kit-inside]').textContent()).trim() === 'Inside: 1 code node, 1 panel with code, 2 objects, 1 file (1 KB).', '1. what is inside, counted from the files: ' + (await A.page.locator('[data-kit-inside]').textContent()));
	h.check((await A.page.locator('[data-kit-sandbox]').textContent()).trim() === 'Its code runs in the sandbox. It cannot read your files, your account or the network.', '1. the sandbox line');
	const busy = await A.page.evaluate(() => window.__tp.test.v1.communityInstall.requestKitInstall({ item: 'abc123def456ghi', version: '1.2.0', as: 'scene' }));
	h.check(busy?.result === 'busy', '1. a second request while the card is open is busy: ' + short(busy));
	await A.page.waitForTimeout(800);
	h.check(!(await A.page.locator('[data-kit-answer="add"]').isDisabled()), '1. Add arms after 600 ms');
	await A.page.locator('[data-kit-view-code]').click();
	h.check(/nodes\/door@1\.0\.0\.js/.test(await A.page.locator('[data-kit-code]').textContent()), '1. View code shows the code as text');

	console.log('\n=== 2. scripted presses do not answer ===');
	await A.page.evaluate(() => document.querySelector('[data-kit-answer="add"]').click());
	await A.page.evaluate(() => document.querySelector('[data-kit-answer="add"]').dispatchEvent(new MouseEvent('click', { bubbles: true })));
	const forged = await A.page.evaluate(() => {
		let c;
		window.__tp.test.v1.communityInstall.kitCard.subscribe((x) => (c = x))();
		return window.__tp.test.v1.communityInstall.answerKitCard(c.id, 'add', { isTrusted: true });
	});
	await A.page.waitForTimeout(400);
	h.check(!forged, '2. a forged event object is refused');
	h.check((await card(A.page).count()) === 1 && (await answer(A.page)) === null, '2. the card is still open after scripted clicks');
	h.check((await state(A.page)).objects === before.objects, '2. nothing was written');

	console.log('\n=== 3. Not now writes nothing ===');
	await A.page.locator('[data-kit-answer="notnow"]').click();
	const no = await waitAnswer(A.page, '3. answered');
	h.check(no?.result === 'declined', '3. Not now = declined: ' + short(no));
	const after3 = await state(A.page);
	h.check(after3.files === before.files && after3.objects === before.objects && after3.panels === before.panels && after3.lib.length === before.lib.length, '3. files, scene, panels and node library unchanged: ' + short([before, after3]));

	console.log('\n=== 4. asked again; Add writes one step ===');
	const fetches = await A.page.evaluate(() => window.__lib.fetches);
	await ask(A.page);
	await card(A.page).waitFor({ timeout: 15000 });
	h.check((await A.page.evaluate(() => window.__lib.fetches)) === fetches + 1, '4. the second Add fetched and asked again');
	await A.page.waitForTimeout(800);
	await A.page.locator('[data-kit-answer="add"]').click();
	const yes = await waitAnswer(A.page, '4. answered');
	h.check(yes?.result === 'added', '4. added: ' + short(yes));
	const s4 = await state(A.page);
	h.check(s4.kits.length === 1 && s4.kits[0].name === 'Door system' && s4.kits[0].kids === 1, '4. ONE group holds the part: ' + short(s4.kits));
	h.check(s4.kits[0]?.from?.item === ITEM && s4.kits[0].from.version === '1.2.0' && s4.kits[0].from.digest === K.digest && s4.kits[0].from.handle === 'alice', '4. the group carries the tag');
	h.check(s4.lib.includes(K.LIB + '@1.0.0') && s4.libFrom.some((f) => f?.item === ITEM), '4. the node is in the node library under its by- id, with the tag: ' + short(s4.lib));
	h.check(s4.files === before.files + 1, '4. the file went into the library: ' + short([before.files, s4.files]));
	h.check(s4.panels === before.panels + 1, '4. the panel was added');
	const held = await A.page.evaluate(() => {
		let p;
		window.__tp.test.v1.scenePanels.scenePanels.subscribe((x) => (p = x))();
		const panel = p.list[p.list.length - 1];
		let mine;
		window.__tp.test.v1.scenePanels.scenePanelsMine.subscribe((x) => (mine = x))();
		return { mine: JSON.stringify(mine ?? null).includes(panel.id) };
	});
	h.check(!held.mine, '4. the kit panel is not marked as made here (it keeps its own Allow)');
	h.check(await h.toastShown(A.page, 'From the community: Door system by @alice 1.2.0'), '4. the scene line');
	const top = await A.page.evaluate(() => {
		let s;
		window.__tp.test.v1.history.undoStack.subscribe((x) => (s = x))();
		return s[s.length - 1]?.label;
	});
	h.check(top === 'Add Door system', '4. one undo step named for the kit: ' + short(top));
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => state(A.page), (s) => s.kits.length === 0, '4. one undo takes the group away');

	console.log('\n=== 5. refused before any write ===');
	const s5 = await state(A.page);
	await A.page.evaluate(() => (window.__lib.serve = 'tampered'));
	await ask(A.page);
	const t5 = await waitAnswer(A.page, '5. tampered answered');
	h.check(t5?.result === 'refused' && t5.code === 'mismatch' && t5.text === 'This kit does not match its published version, so it was not added.', '5. a tampered zip is refused: ' + short(t5));
	h.check((await card(A.page).count()) === 0, '5. no card for a tampered zip');
	await A.page.evaluate((d) => ((window.__lib.serve = 'mod'), (window.__lib.digest = d)), K.modDigest);
	await ask(A.page);
	const m5 = await waitAnswer(A.page, '5. module kit answered');
	h.check(m5?.result === 'refused' && m5.code === 'modules', '5. a kit with module code is refused: ' + short(m5));
	h.check(JSON.stringify(await state(A.page)) === JSON.stringify(s5), '5. nothing was written');
	await A.page.evaluate((d) => ((window.__lib.serve = 'good'), (window.__lib.digest = d)), K.digest);

	console.log('\n=== 5b. taken down while the card is open: Add writes nothing ===');
	const s5b = await state(A.page);
	await ask(A.page);
	await card(A.page).waitFor({ timeout: 15000 });
	await A.page.evaluate(() => (window.__lib.yank = true));
	await A.page.waitForTimeout(800);
	await A.page.locator('[data-kit-answer="add"]').click();
	const y5 = await waitAnswer(A.page, '5b. answered');
	h.check(y5?.result === 'refused' && y5.code === 'removed', '5b. a version taken down after the card opened is refused at Add: ' + short(y5));
	h.check(JSON.stringify(await state(A.page)) === JSON.stringify(s5b), '5b. nothing was written');
	await A.page.evaluate(() => (window.__lib.yank = false));

	console.log('\n=== 6. a link opens the listing; a Viewer cannot add ===');
	const f6 = await A.page.evaluate(() => window.__lib.fetches);
	// the Templates modal reads the browse target once and clears it, so every value it took is recorded
	await A.page.evaluate(() => { window.__browseSeen = []; window.__browseStop = window.__tp.test.v1.libraryBrowse.subscribe((x) => x && window.__browseSeen.push(x.item)); });
	await A.page.evaluate(() => (location.hash = '#kit=abc123def456ghi@1.2.0'));
	await h.eventually(() => A.page.evaluate(() => window.__browseSeen.slice()), (v) => v.includes(ITEM), '6. the link opens the listing');
	await A.page.evaluate(() => window.__browseStop?.());
	await A.page.waitForTimeout(800);
	h.check((await card(A.page).count()) === 0 && (await A.page.evaluate(() => window.__lib.fetches)) === f6, '6. no card and no fetch from a link');
	h.check((await A.page.evaluate(() => location.hash)) === '', '6. the hash is dropped');
	await A.page.evaluate(() => { window.__tp.test.v1.libraryBrowse.set(null); window.__tp.test.v1.templatesModalOpen.set(false); });
	await A.page.evaluate(() => window.__tp.test.v1.cloudHooks.rolesInfo.set({ myId: 'x', myRole: 'viewer', amAdmin: false, order: [], roleOf: () => 'viewer', setRole() {} }));
	await ask(A.page);
	const v6 = await waitAnswer(A.page, '6. viewer answered');
	h.check(v6?.result === 'refused' && v6.code === 'viewer' && (await card(A.page).count()) === 0, '6. a Viewer cannot add: ' + short(v6));
	await A.page.evaluate(() => window.__tp.test.v1.cloudHooks.rolesInfo.set(null));

	console.log('\n=== 7. an AI proposal ===');
	await A.page.evaluate(() => { window.__prop = null; window.__tp.test.v1.cloudHooks.getKitProposer()({ item: 'abc123def456ghi', version: '1.2.0', by: 'Claude' }).then((a) => (window.__prop = a)); });
	await card(A.page).waitFor({ timeout: 15000 });
	h.check((await A.page.locator('[data-kit-proposed]').textContent()).trim() === 'Claude suggests adding "Door system" to this scene.', '7. the proposal line above the same card');
	await A.page.waitForTimeout(800);
	await A.page.locator('[data-kit-answer="notnow"]').click();
	await h.eventually(() => A.page.evaluate(() => window.__prop), (p) => p === 'declined', '7. Not now answers declined');
	const again = await A.page.evaluate(() => window.__tp.test.v1.cloudHooks.getKitProposer()({ item: 'abc123def456ghi', version: '1.2.0', by: 'Claude' }));
	h.check(again === 'declined' && (await card(A.page).count()) === 0, '7. not proposed again after Not now: ' + short(again));

	console.log('\n=== 8. a peer sees it ===');
	const B = await h.setupPage(browser, 'guest');
	await B.page.evaluate(() => window.__tp.test.v1.menuModalsLazy?.load?.());
	await B.page.evaluate(`(${PROVIDER})(${JSON.stringify(k)})`);
	await h.connect(B, A);
	await ask(A.page);
	await card(A.page).waitFor({ timeout: 15000 });
	await A.page.waitForTimeout(800);
	await A.page.locator('[data-kit-answer="add"]').click();
	h.check((await waitAnswer(A.page, '8. answered'))?.result === 'added', '8. added on the host');
	await h.eventually(() => state(B.page), (s) => s.kits.length === 1 && s.kits[0].from?.item === ITEM, '8. the peer holds the group with the tag');
	await h.eventually(() => h.toastShown(B.page, /added Door system by @alice \(community\)\./), (x) => x, "8. the peer's own toast names the kit from the library");
	h.check((await card(B.page).count()) === 0, '8. the peer is not asked');

	await h.finish(browser);
});
