// INVITES WITH TWO TABS OF ONE BROWSER. B hosts and made the links; A is a second tab of the same person.
//   0 control: a link lets a guest in at B
//   1 a change in A is used by B for its next guest, and both list the same
//   2 a new link in B: both changes are kept, also after B reloads
//   3 Settings > AI in A: "Ask in every tab"
//   4 Settings > Privacy in A: "Revoke all"
// The links stay in this process's memory and are never printed.
//
// Run: APP_URL=https://theprototype.app:7391/ npm run e2e -- invite-tabs
const h = require('./helpers.cjs');

const inPage = (page, body, arg) =>
	page.evaluate(
		([src, a]) => {
			let pc = null;
			window.__tp.test.v1.peers.subscribe((v) => (pc = v))();
			return Object.getPrototypeOf(async function () {}).constructor('s', 'pc', 'arg', src)(window.__tp.test.v1, pc, a);
		},
		[body, arg ?? null]
	);
/** true as soon as `fn` says so, false when it did not within `ms` */
async function poll(fn, ms) {
	for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 300))) if (await fn()) return true;
	return false;
}
const ready = (page) => page.waitForFunction(() => !!window.__tp?.test.v1?.inviteStore?.createInvite, null, { timeout: 60000 });
const online = async (page, name) => h.check(await poll(() => inPage(page, 'return !!pc?.peer?.open'), 30000), 'setup: ' + name + ' is on the signaling server');
const stateIn = (page, id) => inPage(page, 'return s.inviteStore.listInvites().find((r) => r.id === arg)?.state ?? null', id);
const usesIn = (page, id) => inPage(page, 'return s.inviteStore.listInvites().find((r) => r.id === arg)?.uses.length ?? 0', id);
const mint = (page) => inPage(page, 'const r = s.inviteStore.createInvite({ hostId: pc.peer.id, kind: "person" }); return { id: r.record.id, link: r.link };');
/** a guest opens a link; its page and whether B let it in within `ms` */
async function guest(browser, B, link, name, ms) {
	const g = await h.setupPage(browser, name);
	const hash = new URL(link).hash;
	// leave the app first, so the link below is a fresh load. A file of the same site, not about:blank: the
	// setup's init scripts read localStorage, which a blank page refuses
	await g.page.goto(new URL('/version.json', process.env.APP_URL).href);
	await g.page.goto(new URL('/' + hash, process.env.APP_URL).href);
	await ready(g.page);
	await online(g.page, name);
	const id = await inPage(g.page, 'return pc.peer.id');
	const joined = () => inPage(B, 'return !!pc.openedPeers?.has(arg) && s.inviteStore.joinedVia(arg) === "invite"', id);
	return { page: g.page, id, joined: await poll(joined, ms) };
}

h.run(async () => {
	const browser = await h.launch();
	const b = await h.setupPage(browser, 'B');
	const B = b.page;
	await ready(B);
	await online(B, 'B');
	const [used, taken] = [await mint(B), await mint(B)];
	const A = await B.context().newPage();
	await A.goto(process.env.APP_URL);
	await ready(A);
	h.check((await stateIn(A, taken.id)) === 'active', 'setup: the second tab lists the link');

	console.log('\n=== 0. control ===');
	const g0 = await guest(browser, B, used.link, 'G0', 30000);
	h.check(g0.joined, '0.1 the link lets a guest in');
	await g0.page.context().close();

	console.log('\n=== 1. a change in A, a guest at B ===');
	await inPage(A, 's.inviteStore.revokeInvite(arg)', taken.id);
	const g1 = await guest(browser, B, taken.link, 'G1', 12000);
	h.check(!g1.joined, '1.1 B used the list as A left it');
	h.check((await usesIn(B, taken.id)) === 0, '1.2 no use was spent');
	h.check((await stateIn(B, taken.id)) === 'revoked', '1.3 B lists what A lists');
	await g1.page.context().close();

	console.log('\n=== 2. a change in B, then a reload ===');
	const more = await mint(B);
	h.check((await stateIn(A, taken.id)) === 'revoked', '2.1 the change is kept in A');
	await B.reload();
	await ready(B);
	h.check((await stateIn(B, taken.id)) === 'revoked', '2.2 and in B after its reload');
	h.check((await stateIn(B, more.id)) === 'active', '2.3 the new link is there');

	// 3 and 4 set and read the AI level and answers through /src modules: a dev server only
	if (!(await h.devOfficialListing(B))) h.sectionNotRun('3-4 the AI level and the session answers in two tabs', 'dev', 'this app serves no /src modules (a built or live site); run on a dev server');
	else {
		console.log('\n=== 3. AI level ===');
		const level = (page, set) =>
			page.evaluate(async (v) => {
				const m = await import('/src/lib/ai/trustLevel.js');
				if (v) m.setGlobalLevel(...v);
				return m.globalLevelOf();
			}, set ?? null);
		h.check((await level(B, ['bypass', 'hour'])) === 'bypass', '3.1 B holds Bypass for 1 hour');
		const settings = (page, key) => page.evaluate((k) => { const s = window.__tp.test.v1; s.settingsSection.set(k); s.settingsOpen.set(true); }, key);
		/** a real press of a settings button, and what it says after */
		const press = async (page, sel, says) => {
			await page.bringToFront();
			const b = page.locator('dialog.settings-dialog ' + sel);
			await b.waitFor({ state: 'visible', timeout: 15000 });
			await b.click();
			return poll(async () => (await b.textContent())?.trim() === says, 3000);
		};
		await settings(A, 'ai');
		h.check((await level(A)) === 'ask', '3.2 A itself is at Ask');
		h.check(await press(A, '#ai-trust-ask-all', 'Every tab asks'), '3.3 the button in A says it was done');
		h.check(await poll(async () => (await level(B)) === 'ask', 3000), '3.4 B asks again');

		console.log('\n=== 4. answers for this session ===');
		const allowed = (page, set) =>
			page.evaluate(async (v) => {
				const m = await import('/src/lib/ai/showGrants.js');
				if (v) m.allowForSession('camera', 'Claude');
				return m.sessionAllowed('camera', 'Claude');
			}, !!set);
		h.check((await allowed(B, true)) === true, '4.1 B holds an answer for this session');
		await settings(A, 'privacy');
		h.check((await A.locator('[id^="row-show-grant-"]').count()) === 0, '4.2 A lists none');
		h.check(await press(A, '#show-grant-revoke-all', 'All taken back'), '4.3 the button in A says it was done');
		h.check(await poll(async () => (await allowed(B)) === false, 3000), '4.4 B asks again');
	}
	await h.finish(browser);
});
