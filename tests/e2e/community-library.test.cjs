// 116: the community library in the app, core half: Templates > Community kind chips, kit cards, the listing view,
// the node palette's Community group. The cloud plugin's provider is a stand-in installed through the test
// facade (cloudHooks.setLibraryProvider), as my-nodes.test.cjs does; its rows carry markup and hidden characters
// on purpose, because a row is somebody else's text.
//   1  no provider: no kind chips, no Community group in the palette
//   2  a half-built provider is no provider
//   3  browse: chips Scenes / Systems / Nodes; a chip lists its kind only; fields are text (markup is not run)
//   4  search and sort reach the provider cleaned; an empty answer says so; More asks the next page
//   5  listing: server fields as text, pictures https only, versions by number, inside, needs, readme as nodes
//   6  the Add buttons by kind; a press hands over ids and reads no kit bytes; with no install answer NOTHING is
//      written (scene, node library, asset store unchanged)
//   7  report: a reason is required; the provider gets the id, the reason id and plain text
//   8  the palette's Community group opens the browser on Nodes; openLibraryBrowser({item}) opens a listing only
//   9  the provider goes away: chips and listing are gone, the tab is the scenes tab again
// Run: e2e-slot --remote-only --dev <tree> <port> -- node tests/e2e/community-library.test.cjs
const h = require('./helpers.cjs');

const short = (v) => JSON.stringify(v ?? null).slice(0, 320);
const MD = [
	'# Door system',
	'',
	'Opens **doors** with a `hinge`. <img src=x onerror="window.__kitXss=1">',
	'',
	'- one',
	'- two',
	'',
	'[docs](https://docs.example/door) and [bad](javascript:window.__kitXss=2) and [plain](http://plain.example/)',
	'',
	'```',
	'<script>window.__kitXss=3</script>',
	'```'
].join('\n');

/** the stand-in for the cloud plugin's library provider, in the page (state in window.__lib) */
const PROVIDER = `() => {
	const manifest = { contents: { nodes: [{}, {}, {}, {}], panels: [{}, {}], objects: 12, assets: [{ bytes: 1100000 }, { bytes: 1100000 }, { bytes: 2000 }] }, needs: { modules: [{ id: 'mesh-booleans', version: '1.0.0' }] } };
	const items = [
		{ id: 'door00000000001', kind: 'system', title: 'Door system', summary: 'Doors that open. <b id="kit-bold">bold</b>', handle: 'alice', tags: ['door', 'door ', 'door\u200b', 'hinge'], thumb: 'https://cdn.example/door.webp', license: 'MIT', version: '1.10.0', joined: '2026-11-03 10:00:00.000Z', shots: ['https://cdn.example/1.webp', 'https://cdn.example/1.webp', 'javascript:window.__kitXss=4', 'http://plain.example/2.webp', location.origin + '/favicon.png?kit=1', 'https://127.0.0.1/x.png', 'https://tracker.example/p.gif'] },
		{ id: 'race00000000002', kind: 'system', title: 'Race\\u202E kit <img src=x onerror="window.__kitXss=5">', summary: 'Laps and a timer.', handle: 'bob', license: 'CC0-1.0', version: '0.2.0', featured: true },
		{ id: 'hinge0000000003', kind: 'node', title: 'Hinge', summary: 'One hinge node.', handle: 'alice', license: 'MIT', version: '1.0.0' },
		{ id: 'town00000000004', kind: 'scene', title: 'Tiny town', summary: 'A whole scene.', handle: 'cara', license: 'CC-BY-4.0', version: '2.0.0' },
		{ id: '../../etc', kind: 'system', title: 'Bad id', handle: 'x' },
		{ id: 'mod000000000005', kind: 'module', title: 'A module', handle: 'x' }
	];
	const L = (window.__lib = { searches: [], gets: [], fetches: 0, reports: [], fail: false });
	window.__tp.test.v1.cloudHooks.setLibraryProvider({
		pictureHosts: ['cdn.example'],
		async search(o) {
			L.searches.push(o);
			if (L.fail) throw new Error('offline');
			// the stand-in ignores the kind on purpose: core must not show another kind under a chip
			let rows = items.filter((i) => !o.q || (i.title + ' ' + i.summary).toLowerCase().includes(o.q));
			if (o.sort === 'featured') rows = rows.filter((i) => i.featured);
			if (o.q === 'many') rows = Array.from({ length: 4 }, (_, n) => ({ id: 'many' + o.page + '000000000' + n, kind: 'system', title: 'Kit ' + o.page + '.' + n, handle: 'alice' }));
			return { items: rows, more: o.q === 'many' && o.page < 2 };
		},
		async get(id) {
			L.gets.push(id);
			return items.find((i) => i.id === id) || null;
		},
		async versions(id) {
			if (id !== 'door00000000001') return [{ id: 'v9', version: '1.0.0', created: '2026-12-01 09:00:00.000Z', license: 'MIT', manifest: { contents: { nodes: [{}] } } }];
			return [
				{ id: 'v1', version: '1.9.0', created: '2026-12-01 09:00:00.000Z', license: 'MIT', changes: 'First.', manifest, readme: 'old' },
				{ id: 'v2', version: '1.10.0', created: '2026-12-10 09:00:00.000Z', license: 'MIT', changes: 'Fix the hinge.', manifest, readme: ${JSON.stringify(MD)} },
				{ id: 'v2', version: '1.10.0', created: '2026-12-11 09:00:00.000Z', license: 'MIT', changes: 'A twin of the same id.', manifest },
				{ id: 'v5', version: '01.10.0', manifest },
				{ id: 'v3', version: '2.0.0', created: '2026-12-12 09:00:00.000Z', license: 'MIT', yanked: true, manifest },
				{ id: 'v4', version: 'latest', manifest }
			];
		},
		async fetchBundle() {
			L.fetches++;
			return new Uint8Array(4);
		},
		async report(id, reason, text) {
			L.reports.push({ id, reason, text });
			if (L.slow) await new Promise((r) => setTimeout(r, 1200));
			return { ok: true };
		}
	});
}`;
const install = (page) => page.evaluate(`(${PROVIDER})()`);
const lib = (page) => page.evaluate(() => window.__lib);
const kits = (page) => page.evaluate(() => [...document.querySelectorAll('#library-browser [data-kit]')].map((el) => el.getAttribute('data-kit')));
const chips = (page) => page.evaluate(() => [...document.querySelectorAll('#community-kinds [data-kind]')].map((el) => el.textContent.trim()));
const text = (page, sel) => page.evaluate((s) => (document.querySelector(s)?.textContent ?? '').replace(/\s+/g, ' ').trim(), sel);
/** what an Add would change: the scene's objects, the node library, the asset store */
const written = (page) =>
	page.evaluate(async () => {
		const t = window.__tp.test.v1;
		let objects = -1;
		try {
			let scene = null;
			t.globalScene.subscribe((x) => (scene = x))();
			let n = 0;
			scene.traverse(() => n++);
			objects = n;
		} catch {}
		let assets = -1;
		try {
			const list = await t.sceneAssets.sceneAssetList();
			assets = Array.isArray(list) ? list.length : -2;
		} catch {}
		return JSON.stringify({ objects, library: Object.keys(t.nodeLibrary.getNodeLibrary() ?? {}).sort(), assets });
	});
const openCommunity = async (page) => {
	await page.evaluate(() => window.__tp.test.v1.templatesModalOpen.set(true));
	await page.locator('#templates-tab-community').click();
	await page.waitForTimeout(400);
};

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const page = A.page;

	console.log('\n=== 1. no provider ===');
	await openCommunity(page);
	h.check((await page.locator('#community-kinds').count()) === 0, '1. no kind chips without a library provider');
	h.check((await page.locator('#library-browser').count()) === 0, '1. no kit browser without a library provider');
	await page.evaluate(() => window.__tp.test.v1.templatesModalOpen.set(false));
	await page.locator('p[title="Node editor (N)"]').click();
	await page.locator('#palette-filter').waitFor({ timeout: 30000 });
	h.check((await page.locator('#palette-community').count()) === 0, '1. no Community group in the palette without a library provider');

	console.log('\n=== 2. a half-built provider ===');
	await page.evaluate(() => window.__tp.test.v1.cloudHooks.setLibraryProvider({ search: async () => ({ items: [] }), get: async () => null }));
	await page.waitForTimeout(300);
	h.check((await page.locator('#palette-community').count()) === 0, '2. a provider without versions and fetchBundle is no provider');

	console.log('\n=== 3. browse ===');
	await install(page);
	const before = await written(page);
	h.check(JSON.parse(before).objects > 0 && JSON.parse(before).assets >= 0, '3. premise: the scene, node library and asset store can be read: ' + before);
	await openCommunity(page);
	h.check((await chips(page)).join() === 'Scenes,Systems,Nodes', '3. the chips are Scenes / Systems / Nodes: ' + short(await chips(page)));
	await page.locator('#community-kinds [data-kind="system"]').click();
	await page.locator('#library-browser [data-kit]').first().waitFor({ timeout: 15000 });
	h.check((await kits(page)).join() === 'door00000000001,race00000000002', '3. Systems lists the systems only (other kinds, a bad id and an unknown kind are dropped): ' + short(await kits(page)));
	const first = (await lib(page)).searches.filter((s) => s.kind === 'system')[0];
	h.check(first && first.q === '' && first.sort === 'recent' && first.page === 1, '3. the provider was asked for systems, Recent, page 1: ' + short(first));
	const card = await text(page, '[data-kit="door00000000001"]');
	h.check(card.includes('Door system') && card.includes('<b id="kit-bold">bold</b>') && card.includes('@alice') && card.includes('1.10.0') && card.includes('MIT'), '3. a card shows name, summary (markup as text), author, version, licence: ' + card);
	h.check((await page.locator('#kit-bold').count()) === 0, '3. markup in a summary made no element');
	const race = await text(page, '[data-kit="race00000000002"]');
	h.check(race.includes('Race kit <img src=x onerror="window.__kitXss=5">') && !/\u202E/.test(race), '3. markup in a name is text and the hidden direction character is gone: ' + race);
	await page.locator('#community-kinds [data-kind="node"]').click();
	await page.waitForFunction(() => document.querySelector('#library-browser')?.getAttribute('data-kind') === 'node' && document.querySelector('[data-kit="hinge0000000003"]'), null, { timeout: 15000 });
	h.check((await kits(page)).join() === 'hinge0000000003', '3. Nodes lists the node kit only: ' + short(await kits(page)));
	await page.locator('#community-kinds [data-kind="scene"]').click();
	await page.locator('[data-kit="town00000000004"]').waitFor({ timeout: 15000 });
	h.check((await kits(page)).join() === 'town00000000004', '3. Scenes keeps the scenes tab and lists scene kits under it: ' + short(await kits(page)));

	console.log('\n=== 4. search, sort, more ===');
	await page.locator('#community-kinds [data-kind="system"]').click();
	await page.locator('[data-kit="door00000000001"]').waitFor({ timeout: 15000 });
	await page.locator('#templates-search').fill('  RACE  ');
	await page.waitForFunction(() => document.querySelectorAll('#library-browser [data-kit]').length === 1, null, { timeout: 15000 });
	const asked = (await lib(page)).searches.at(-1);
	h.check(asked.q === 'race' && asked.kind === 'system', '4. the query reaches the provider lower-case and trimmed, with the kind: ' + short(asked));
	h.check((await kits(page)).join() === 'race00000000002', '4. the answer replaces the cards: ' + short(await kits(page)));
	await page.locator('#templates-search').fill('zebra');
	await page.locator('#library-empty').waitFor({ timeout: 15000 });
	h.check((await text(page, '#library-empty')) === 'No kits match “zebra”.', '4. an empty answer says so: ' + (await text(page, '#library-empty')));
	await page.locator('#templates-search').fill('');
	await page.locator('[data-kit="door00000000001"]').waitFor({ timeout: 15000 });
	await page.locator('#library-sorts [data-sort="featured"]').click();
	await page.waitForFunction(() => document.querySelectorAll('#library-browser [data-kit]').length === 1, null, { timeout: 15000 });
	h.check((await lib(page)).searches.at(-1).sort === 'featured' && (await kits(page)).join() === 'race00000000002', '4. Featured asks the provider with sort featured: ' + short((await lib(page)).searches.at(-1)));
	await page.locator('#library-sorts [data-sort="recent"]').click();
	await page.locator('#templates-search').fill('many');
	await page.locator('#library-more').waitFor({ timeout: 15000 });
	h.check((await kits(page)).length === 4, '4. premise: the first page has 4 kits');
	await page.locator('#library-more').click();
	await page.waitForFunction(() => document.querySelectorAll('#library-browser [data-kit]').length === 8, null, { timeout: 15000 });
	h.check((await lib(page)).searches.at(-1).page === 2 && (await page.locator('#library-more').count()) === 0, '4. More asks page 2, adds its kits, and goes when there is no more');
	await page.evaluate(() => (window.__lib.fail = true));
	await page.locator('#templates-search').fill('offline');
	await page.locator('#library-error').waitFor({ timeout: 15000 });
	h.check((await page.locator('#library-retry').count()) === 1, '4. a failed search shows the error and Retry');
	await page.evaluate(() => (window.__lib.fail = false));
	await page.locator('#library-retry').click();
	await page.locator('#library-empty').waitFor({ timeout: 15000 });
	h.check((await text(page, '#library-empty')) === 'No kits match “offline”.', '4. Retry asks again: ' + (await text(page, '#library-empty')));
	await page.locator('#templates-search').fill('');
	await page.locator('[data-kit="door00000000001"]').waitFor({ timeout: 15000 });

	console.log('\n=== 5. the listing ===');
	await page.locator('[data-kit="door00000000001"]').click();
	await page.locator('#kit-listing[data-phase="ready"]').waitFor({ timeout: 15000 });
	h.check((await text(page, '#kit-title')) === 'Door system', '5. the name');
	const by = await text(page, '#kit-by');
	h.check(by.includes('System by @alice (joined 2026-11), version 1.10.0, licence MIT'), '5. kind, author, joined month, newest version that can be added, licence: ' + by);
	h.check((await text(page, '#kit-summary')).includes('<b id="kit-bold">bold</b>') && (await page.locator('#kit-bold').count()) === 0, '5. the summary is text');
	h.check((await text(page, '#kit-inside')) === '4 code nodes, 2 panels with code, 12 objects, 3 files (2.1 MB)', '5. inside, from the manifest: ' + (await text(page, '#kit-inside')));
	h.check((await text(page, '#kit-needs')) === 'Needs the module: mesh-booleans 1.0.0. You are asked before a module is loaded.', '5. needs: ' + (await text(page, '#kit-needs')));
	const versions = await page.evaluate(() => [...document.querySelectorAll('#kit-versions li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim()));
	h.check(versions.length === 3 && versions[0].startsWith('1.10.0 2026-12-10') && versions[1].startsWith('1.9.0 2026-12-01') && versions[2].startsWith('2.0.0') && versions[2].includes('Withdrawn'), '5. versions by number, with dates, the withdrawn one last and marked; a bad number, a twin id and a second spelling of a number dropped: ' + short(versions));
	const shots = await page.evaluate(() => [...document.querySelectorAll('#kit-shots img')].map((i) => i.getAttribute('src')));
	h.check(shots.join() === 'https://cdn.example/1.webp', '5. pictures: once each, https, from the hosts the provider names (not this page, not an address, not another host): ' + short(shots));
	const tags = await page.evaluate(() => [...document.querySelectorAll('#kit-listing .lib-tags .lib-tag')].map((t) => t.textContent));
	h.check(tags.join() === 'door,hinge', '5. tags that clean to the same word are shown once (and the listing still draws): ' + short(tags));
	h.check((await text(page, '#kit-listing')).includes('Written by the author.'), '5. the readme is marked as the author\'s');
	h.check((await text(page, '#kit-listing')).includes('Pictures supplied by the author.'), '5. the pictures line');
	const readme = await page.evaluate(() => {
		const r = document.querySelector('#kit-readme');
		return {
			tags: [...new Set([...r.querySelectorAll('*')].map((e) => e.tagName.toLowerCase()))].sort().join(),
			links: [...r.querySelectorAll('a')].map((a) => [a.getAttribute('href'), a.getAttribute('rel'), a.getAttribute('target'), a.textContent, a.nextSibling?.textContent ?? '']),
			text: r.textContent
		};
	});
	h.check(readme.tags === 'a,code,h3,li,p,pre,strong,ul', '5. the readme is built from the known elements only: ' + readme.tags);
	h.check(readme.links.length === 1 && readme.links[0][0] === 'https://docs.example/door' && readme.links[0][1] === 'nofollow ugc noopener' && readme.links[0][2] === '_blank' && readme.links[0][4].startsWith(' (docs.example)'), '5. one link: https, new tab, nofollow, followed by its host: ' + short(readme.links));
	h.check(readme.text.includes('<img src=x onerror="window.__kitXss=1">') && readme.text.includes('<script>window.__kitXss=3</script>') && readme.text.includes('bad') && readme.text.includes('plain'), '5. markup and refused links are shown as text');
	h.check((await page.evaluate(() => window.__kitXss)) === undefined, '5. no picture error handler from a row or readme ran: ' + (await page.evaluate(() => String(window.__kitXss))));
	h.check((await page.evaluate(() => document.querySelectorAll('#kit-listing [onerror], #kit-listing script, #kit-listing a:not([href^="https://"]), #kit-listing img:not([src^="https://cdn.example/"])').length)) === 0, '5. the listing holds no handler attribute, no script, no link that is not https and no picture from another host');

	console.log('\n=== 6. the Add buttons ===');
	const buttons = await page.evaluate(() => [...document.querySelectorAll('#kit-listing [data-kit-add]')].map((b) => b.getAttribute('data-kit-add') + ':' + b.textContent.trim()));
	h.check(buttons.join() === 'scene:Add to scene,open:Open', '6. a system offers Add to scene and Open: ' + short(buttons));
	h.check((await lib(page)).fetches === 0, '6. the listing view itself reads no kit bytes: ' + (await lib(page)).fetches);
	await page.locator('#kit-listing [data-kit-add="scene"]').click();
	await page.waitForTimeout(1500);
	const state = await lib(page);
	const pressNote = (await page.evaluate(() => !!document.querySelector('#kit-note'))) ? await text(page, '#kit-note') : '';
	if (pressNote === 'Adding kits is not available in this build.') h.check(state.fetches === 0, '6. without the install path the press says so and reads no kit bytes: ' + state.fetches);
	// with the install path the press hands it ids only; the path reads the bundle once to check it against the
	// published digest, and this stand-in bundle does not match, so it refuses and adds nothing
	else h.check(state.fetches <= 1 && /does not match its published version/.test(pressNote), '6. the install path checks the bundle and refuses a kit that does not match: ' + state.fetches + ' ' + pressNote);
	h.check((await written(page)) === before, '6. nothing was written (scene, node library, asset store): ' + (await written(page)) + ' vs ' + before);
	await page.locator('#kit-back').click();
	await page.locator('#community-kinds [data-kind="node"]').click();
	await page.locator('[data-kit="hinge0000000003"]').click();
	await page.locator('#kit-listing[data-phase="ready"]').waitFor({ timeout: 15000 });
	const nodeButtons = await page.evaluate(() => [...document.querySelectorAll('#kit-listing [data-kit-add]')].map((b) => b.textContent.trim()));
	h.check(nodeButtons.join() === 'Add to My nodes,Add to scene', '6. a node offers Add to My nodes and Add to scene: ' + short(nodeButtons));
	h.check((await text(page, '#kit-inside')) === '1 code node', '6. inside for a node: ' + (await text(page, '#kit-inside')));

	console.log('\n=== 7. report ===');
	await page.locator('#kit-report').click();
	h.check(await page.locator('#kit-report-send').isDisabled(), '7. Send report waits for a reason');
	const reasons = await page.evaluate(() => [...document.querySelectorAll('#kit-report-form [data-reason]')].map((b) => b.textContent.trim()));
	h.check(reasons.join() === 'Spam,Not safe for work,Stolen,Illegal,Harmful code,Other', '7. the reasons: ' + short(reasons));
	await page.locator('#kit-report-form [data-reason="malicious"]').click();
	await page.locator('#kit-report-text').fill('reads\u202E files');
	await page.locator('#kit-report-send').click();
	await page.waitForFunction(() => document.querySelector('#kit-report-note')?.textContent, null, { timeout: 15000 });
	const reports = (await lib(page)).reports;
	h.check(reports.length === 1 && reports[0].id === 'hinge0000000003' && reports[0].reason === 'malicious' && reports[0].text === 'reads files', '7. the provider got the id, the reason id and plain text: ' + short(reports));
	h.check((await text(page, '#kit-report-note')) === 'Report sent. Thank you.' && (await page.locator('#kit-report-send').isDisabled()), '7. it says sent and cannot be sent twice');

	console.log('\n=== 7b. a late report answer stays with its listing ===');
	await page.evaluate(() => (window.__lib.slow = true));
	await page.locator('#kit-back').click();
	await page.locator('#community-kinds [data-kind="system"]').click();
	await page.locator('[data-kit="race00000000002"]').click();
	await page.locator('#kit-listing[data-phase="ready"]').waitFor({ timeout: 15000 });
	await page.locator('#kit-report').click();
	await page.locator('#kit-report-form [data-reason="spam"]').click();
	await page.locator('#kit-report-send').click();
	await page.locator('#kit-report-send').click({ force: true }).catch(() => {});
	await page.locator('#kit-back').click();
	await page.locator('[data-kit="door00000000001"]').click();
	await page.locator('#kit-listing[data-phase="ready"]').waitFor({ timeout: 15000 });
	await page.locator('#kit-report').click();
	await page.waitForTimeout(2000);
	const late = (await lib(page)).reports;
	h.check(late.length === 2 && late[1].id === 'race00000000002', '7b. two quick presses send one report, for the kit it was pressed on: ' + short(late));
	h.check((await page.locator('#kit-report-note').count()) === 0 && !(await page.locator('#kit-report-form [data-reason="spam"]').isDisabled()), '7b. the other listing is not told "sent" and can still be reported');
	await page.evaluate(() => (window.__lib.slow = false));

	console.log('\n=== 8. the palette group and a listing opened by id ===');
	await page.evaluate(() => window.__tp.test.v1.templatesModalOpen.set(false));
	await page.locator('#palette-community').waitFor({ timeout: 15000 });
	await page.locator('#palette-community').click();
	await page.waitForFunction(() => document.querySelector('#library-browser')?.getAttribute('data-kind') === 'node', null, { timeout: 15000 });
	h.check((await page.locator('#community-kinds [data-kind="node"].active').count()) === 1 && (await kits(page)).join() === 'hinge0000000003', '8. the palette group opens Templates > Community on Nodes');
	await page.evaluate(() => window.__tp.test.v1.templatesModalOpen.set(false));
	const f8 = (await lib(page)).fetches;
	await page.evaluate(() => window.__tp.test.v1.openLibraryBrowser({ item: 'door00000000001' }));
	await page.locator('#kit-listing[data-phase="ready"]').waitFor({ timeout: 15000 });
	h.check((await text(page, '#kit-title')) === 'Door system' && (await lib(page)).fetches === f8 && (await written(page)) === before, '8. opening by id shows the listing and adds nothing');
	await page.evaluate(() => window.__tp.test.v1.openLibraryBrowser({ item: 'nope00000000000' }));
	await page.locator('#kit-missing').waitFor({ timeout: 15000 });
	h.check((await text(page, '#kit-missing')) === 'This kit is not in the community library.', '8. an unknown id says so');

	console.log('\n=== 9. the provider goes away ===');
	await page.evaluate(() => window.__tp.test.v1.cloudHooks.setLibraryProvider(null));
	await page.waitForTimeout(500);
	h.check((await page.locator('#community-kinds').count()) === 0 && (await page.locator('#kit-listing').count()) === 0 && (await page.locator('#library-browser').count()) === 0, '9. chips, listing and kit cards are gone');
	h.check((await page.locator('#templates-tab-community').count()) === 1, '9. the Community tab is still there');
	h.check((await written(page)) === before, '9. and the scene, node library and asset store are as they were');

	h.check(h.pageErrors(A).length === 0, 'no page errors: ' + h.pageErrors(A).slice(0, 2).join(' | '));
	await h.finish(browser);
});
