// LIB-04 / LIB-06: "My nodes", a person's own nodes kept in their account (the cloud plugin's provider; here a stand-in
// installed through the test facade, cloudHooks.setMyNodesProvider). The person: Save to My nodes on a scene's own
// node({...}) node, the palette's My nodes group, import = embed + pin, a changed save is the next version and is
// offered as an update, signing out keeps the scene running. The AI (through the agent package): describe_node_types
// {source: "mine"} reads them, create_flow_nodes places one by its mine/ id, update_flow_nodes {save_to_my_nodes}
// only prepares: the card on the screen is pressed by the person (here the agent page's init script stands in for
// that press, on the card's own button) and only then is the node saved.
//   1  no account: no My nodes group, no Save to My nodes
//   2  Save to My nodes from the node menu: one row, mine/doubler 1.0.0, the text stamped with that id
//   3  the palette lists it under My nodes; a tap places an instance (no code) and the scene embeds the text; it runs
//   4  the same text again saves nothing; a changed text is 1.0.1, offered as "1.0.0 here, 1.0.1 available"
//   5  signed out: the group is gone, the scene keeps its copy and still runs
//   6  AI: read with source "mine" (and search), place by id, refused on an instance, save = a card, saved after the press;
//      remove = a card too: Not now removes nothing, the press removes it, and the scene's instance still runs (LIB-07)
//   7  the person (LIB-07): right-click in the palette > Delete old versions / Remove from My nodes, each behind one
//      confirm (Cancel removes nothing); a saved scene that uses the removed node reloads and runs from its own copy
// Run: e2e-slot --remote-only --dev <tree> <port> -- node tests/e2e/my-nodes.test.cjs
const fs = require('fs');
const os = require('os');
const path = require('path');
const h = require('./helpers.cjs');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');

const BASE = h.URL.replace(/\/+$/, '');
const short = (v) => JSON.stringify(v ?? null).slice(0, 320);
const local = (k) => `export default node({\n\tname: "Doubler",\n\tdoc: "Doubles a number.",\n\tinputs: { x: { id: "x", type: "number", value: 21 } },\n\toutputs: { out: { id: "out", type: "number" } },\n\teval(inputs) {\n\t\treturn { out: inputs.x * ${k} };\n\t}\n});\n`;
const LOCAL = local(2);
const LOCAL_2 = local(3);
const SEED = `export default node({\n\tlib: "mine/halver",\n\tversion: "1.0.0",\n\tname: "Halver",\n\tdoc: "Halves a number.",\n\tinputs: { x: { id: "x", type: "number", value: 10 } },\n\toutputs: { out: { id: "out", type: "number" } },\n\teval(inputs) {\n\t\treturn { out: inputs.x / 2 };\n\t}\n});\n`;

/** the stand-in for the cloud plugin's provider, in a page (rows live in window.__myNodes) */
const PROVIDER = `(seed) => {
	window.__myNodes = { rows: seed.slice(), saves: 0 };
	window.__tp.test.v1.cloudHooks.setMyNodesProvider({
		list: async () => window.__myNodes.rows.map((r) => ({ ...r })),
		save: async (r) => { window.__myNodes.saves++; window.__myNodes.rows.push({ lib: r.lib, version: r.version, code: r.code }); return { ok: true }; },
		remove: async (lib) => { const n = window.__myNodes.rows.filter((r) => r.lib === lib).length; window.__myNodes.rows = window.__myNodes.rows.filter((r) => r.lib !== lib); return { ok: true, removed: n }; },
		removeOld: async (lib) => {
			const num = (v) => v.split('.').map(Number).reduce((a, x) => a * 1000 + x, 0);
			const mine = window.__myNodes.rows.filter((r) => r.lib === lib).sort((a, b) => num(a.version) - num(b.version));
			const keep = mine.at(-1);
			window.__myNodes.rows = window.__myNodes.rows.filter((r) => r.lib !== lib || r === keep);
			return keep ? { ok: true, removed: mine.length - 1, kept: keep.version } : { ok: true, removed: 0 };
		}
	});
}`;
const signIn = (page, seed = []) => page.evaluate(`(${PROVIDER})(${JSON.stringify(seed)})`);
const signOut = (page) => page.evaluate(() => window.__tp.test.v1.cloudHooks.setMyNodesProvider(null));
const rows = (page) => page.evaluate(() => (window.__myNodes ? window.__myNodes.rows : []));
const palette = (page) => page.evaluate(() => [...document.querySelectorAll('aside [data-palette]')].map((el) => el.getAttribute('data-palette')));
const groups = (page) => page.evaluate(() => [...document.querySelectorAll('aside p.uppercase')].map((el) => el.textContent.trim()));
const sceneNodes = (page) =>
	page.evaluate(() => {
		let g;
		window.__tp.test.v1.flowGraphs.subscribe((x) => (g = x))();
		return (g.scene?.nodes ?? []).map((n) => ({ id: n.id, type: n.type, use: n.data?.use, hash: n.data?.hash, hasCode: 'code' in (n.data ?? {}) }));
	});
const library = (page) => page.evaluate(() => window.__tp.test.v1.nodeLibrary.getNodeLibrary());
const value = (page, id) =>
	page.evaluate((id) => {
		let v;
		window.__tp.test.v1.flowValues.subscribe((x) => (v = x))();
		const r = v[id];
		return r && typeof r === 'object' && r.__handles ? (r.__handles.out ?? r.__default) : r;
	}, id);
const updateRows = (page) => page.evaluate(() => [...document.querySelectorAll('aside .library-update')].map((el) => el.textContent.trim().replace(/\s+/g, ' ')));
/** put one scene-local code node on the canvas (local only: this part is one person) */
const putLocal = (page, code) =>
	page.evaluate((code) => {
		window.__tp.test.v1.flowNodes.set([{ id: 'own-1', type: 'script', position: { x: 160, y: 140 }, data: { type: 'script', label: 'Doubler', code }, class: 'w-[150px]' }]);
	}, code);
/** the node menu's items for the first card */
async function nodeMenu(page) {
	await page.keyboard.press('Escape');
	const box = await page.locator('.svelte-flow__node').first().boundingBox();
	await page.mouse.click(box.x + box.width / 2, box.y + 14, { button: 'right' });
	await page.waitForTimeout(300);
}

/** the agent page: the provider stand-in once the app is up, and the person's press on the card's own button */
const initScript = () => {
	const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tp-mine-')), 'mine.js');
	fs.writeFileSync(file, `(() => {
	try { localStorage.setItem('debugStores', '1'); } catch {}
	let up = false;
	setInterval(() => {
		const t = window.__tp && window.__tp.test && window.__tp.test.v1;
		if (!up && t && t.cloudHooks) { up = true; (${PROVIDER})(${JSON.stringify([{ lib: 'mine/halver', version: '1.0.0', code: SEED }])}); }
		const save = document.getElementById('prepare-card-apply');
		const text = document.getElementById('prepare-card-text');
		const said = (text && text.textContent) || '';
		if (save && /wants to (remove|delete)/.test(said)) {
			// LIB-07: the person's answer to a remove card: Not now the first time, then the card's own Remove
			window.__removeCards = (window.__removeCards || 0) + 1;
			window.__removeCard = said;
			(window.__removeCards === 1 ? document.getElementById('prepare-card-not-now') : save).click();
		} else if (save && /My nodes/.test(said)) { window.__myNodesCard = said; save.click(); }
	}, 300);
})();
`);
	return file;
};

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	await A.page.locator('p[title="Node editor (N)"]').click();
	await A.page.locator('#palette-filter').waitFor({ timeout: 30000 });

	console.log('\n=== 1. no account ===');
	await putLocal(A.page, LOCAL);
	await A.page.waitForTimeout(500);
	h.check(!(await groups(A.page)).includes('My nodes'), '1. no My nodes group without an account');
	await nodeMenu(A.page);
	h.check((await A.page.getByText('Open code', { exact: true }).count()) > 0, '1. premise: the node menu is open');
	h.check((await A.page.getByText('Save to My nodes', { exact: true }).count()) === 0, '1. no Save to My nodes without an account');

	console.log('\n=== 2. Save to My nodes ===');
	await A.page.keyboard.press('Escape');
	await signIn(A.page);
	await nodeMenu(A.page);
	await A.page.getByText('Save to My nodes', { exact: true }).click();
	await h.eventually(() => rows(A.page), (r) => r.length === 1, '2. one row saved', 15000);
	const [row] = await rows(A.page);
	h.check(row.lib === 'mine/doubler' && row.version === '1.0.0', '2. id and version: ' + short([row.lib, row.version]));
	h.check(row.code.includes('lib: "mine/doubler"') && row.code.includes('return { out: inputs.x * 2 }'), '2. the text is the node, stamped with its id');

	console.log('\n=== 3. the palette and import ===');
	await h.eventually(() => palette(A.page), (p) => p.includes('library:mine/doubler'), '3. the palette lists it', 15000);
	h.check((await groups(A.page)).includes('My nodes'), '3. under a My nodes group');
	await A.page.locator('aside [data-palette="library:mine/doubler"]').click();
	let inst = null;
	await h.eventually(async () => (inst = (await sceneNodes(A.page)).find((n) => n.use === 'mine/doubler@1.0.0')), (n) => !!n, '3. a tap places an instance', 15000);
	h.check(!inst.hasCode, '3. the instance holds no code');
	const lib = await library(A.page);
	h.check(lib['mine/doubler@1.0.0']?.code === row.code && lib['mine/doubler@1.0.0'].hash === inst.hash, '3. the scene embeds the saved text, and the node pins it');
	await h.eventually(() => value(A.page, inst.id), (v) => v === 42, '3. it runs: 21 * 2 = 42', 20000);

	console.log('\n=== 4. saving again ===');
	await putLocal(A.page, LOCAL);
	await A.page.waitForTimeout(400);
	await nodeMenu(A.page);
	await A.page.getByText('Save to My nodes', { exact: true }).click();
	await A.page.waitForTimeout(1500);
	h.check((await rows(A.page)).length === 1, '4. the same text again saves nothing');
	await putLocal(A.page, LOCAL_2);
	await A.page.waitForTimeout(400);
	await nodeMenu(A.page);
	await A.page.getByText('Save to My nodes', { exact: true }).click();
	await h.eventually(() => rows(A.page), (r) => r.length === 2 && r[1].version === '1.0.1', '4. a changed text is 1.0.1', 15000);
	// the instance placed in 3 went with the canvas reset; place 1.0.0 from the scene's own copy to see the offer
	await A.page.evaluate((use) => {
		const lib = window.__tp.test.v1.nodeLibrary.getNodeLibrary();
		window.__tp.test.v1.flowNodes.set([{ id: 'pin-1', type: 'script', position: { x: 160, y: 300 }, data: { type: 'script', label: 'Doubler', use, hash: lib[use].hash, params: {}, values: {}, sockets: { in: ['x'], out: ['out'] } }, class: 'w-[150px]' }]);
	}, 'mine/doubler@1.0.0');
	await h.eventually(() => updateRows(A.page), (r) => r.some((t) => /1\.0\.0 here, 1\.0\.1 available/.test(t)), '4. the newer saved version is offered, not applied', 15000);

	console.log('\n=== 5. signed out ===');
	await signOut(A.page);
	await h.eventually(() => groups(A.page), (g) => !g.includes('My nodes'), '5. the My nodes group is gone', 15000);
	h.check((await sceneNodes(A.page)).some((n) => n.use === 'mine/doubler@1.0.0'), '5. the scene keeps its node');
	await h.eventually(() => value(A.page, 'pin-1'), (v) => v === 42, '5. and it still runs from the scene\'s copy: 42', 20000);
	await A.page.evaluate(() => window.__tp.test.v1.flowNodes.set([]));

	console.log('\n=== 6. the AI ===');
	let changed = 0;
	process.env.TP_AGENT_INIT_SCRIPT = initScript();
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined && !st.loading, '6. the agent joined the session');
		let mine = null;
		await h.eventually(async () => (mine = json(await call(B.client, 'describe_node_types', { source: 'mine' }))).results?.length, (n) => n === 1, '6. source "mine" lists the account\'s node', 60000);
		const hit = mine.results[0];
		h.check(hit.type === 'mine/halver' && hit.library === 'mine/halver@1.0.0' && hit.inputs?.[0]?.name === 'x', '6. as a library card: ' + short(hit));
		const plain = json(await call(B.client, 'describe_node_types', { search: 'halver' }));
		h.check(!(plain.results ?? []).some((r) => r.type === 'mine/halver'), '6. a search without source does not read the account');
		const searched = json(await call(B.client, 'describe_node_types', { source: 'mine', search: 'halves' }));
		h.check(searched.results?.[0]?.type === 'mine/halver', '6. source "mine" with search finds it by its doc');
		const badSource = json(await call(B.client, 'describe_node_types', { source: 'everyone' }));
		h.check(/only source/.test(badSource.error ?? ''), '6. another source is refused: ' + short(badSource));

		const made = json(await call(B.client, 'create_flow_nodes', { graph: 'scene', text: 'hv = mine/halver' }));
		const hid = made.created?.[0]?.id;
		h.check(!made.error && hid, '6. create_flow_nodes places it by id: ' + short(made));
		await h.eventually(async () => (await sceneNodes(A.page)).find((n) => n.id === hid), (n) => n?.use === 'mine/halver@1.0.0' && !n.hasCode, '6. the host holds the instance', 20000);
		await h.eventually(async () => (await library(A.page))['mine/halver@1.0.0']?.code, (c) => c === SEED, '6. the host scene embeds its text', 20000);
		await h.eventually(() => value(A.page, hid), (v) => v === 5, '6. it runs on the host: 10 / 2 = 5', 20000);

		const own = json(await call(B.client, 'create_flow_nodes', { graph: 'scene', text: `dv = script {code: ${JSON.stringify(LOCAL)}}` }));
		const oid = own.created?.[0]?.id;
		h.check(!own.error && oid, '6. premise: the AI wrote a node of its own: ' + short(own));
		const onInstance = json(await call(B.client, 'update_flow_nodes', { graph: 'scene', save_to_my_nodes: { id: hid } }));
		h.check(/only a node written as node/.test(onInstance.error ?? ''), '6. a library instance is not offered: ' + short(onInstance));
		const offer = json(await call(B.client, 'update_flow_nodes', { graph: 'scene', save_to_my_nodes: { id: oid } }));
		h.check(offer.prepared === true && offer.status === 'pending' && offer.confirmId, '6. save is prepared, not done: ' + short(offer));
		h.check(!offer.saved, '6. the answer does not say saved before the press');
		const done = json(await call(B.client, 'update_flow_nodes', { graph: 'scene', save_to_my_nodes: { confirmId: offer.confirmId, wait: 30 } }));
		h.check(done.saved === true && done.lib === 'mine/doubler' && done.version === '1.0.0', '6. after the person\'s Save it is in My nodes: ' + short(done));
		const after = json(await call(B.client, 'describe_node_types', { source: 'mine' }));
		h.check((after.results ?? []).map((r) => r.type).sort().join() === 'mine/doubler,mine/halver', '6. and the next read lists both');
		const stranger = json(await call(B.client, 'update_flow_nodes', { graph: 'scene', save_to_my_nodes: { confirmId: 'mine-zz-000000' } }));
		h.check(/no save to My nodes/.test(stranger.error ?? ''), '6. an unknown confirmId reads nothing');

		// LIB-07: remove is prepare only too
		const oneOnly = json(await call(B.client, 'update_flow_nodes', { graph: 'scene', remove_from_my_nodes: { id: 'mine/halver', old_versions: true } }));
		h.check(/only one version/.test(oneOnly.error ?? ''), '6. old_versions on a node with one version is refused: ' + short(oneOnly));
		const ask1 = json(await call(B.client, 'update_flow_nodes', { graph: 'scene', remove_from_my_nodes: { id: 'mine/halver' } }));
		h.check(ask1.prepared === true && ask1.status === 'pending' && ask1.confirmId && ask1.removed === undefined, '6. remove is prepared, not done: ' + short(ask1));
		const no = json(await call(B.client, 'update_flow_nodes', { graph: 'scene', remove_from_my_nodes: { confirmId: ask1.confirmId, wait: 30 } }));
		h.check(no.cancelled === true, '6. the person said Not now: ' + short(no));
		const still = json(await call(B.client, 'describe_node_types', { source: 'mine' }));
		h.check((still.results ?? []).some((r) => r.type === 'mine/halver'), '6. after Not now it is still in My nodes');
		const ask2 = json(await call(B.client, 'update_flow_nodes', { graph: 'scene', remove_from_my_nodes: { id: 'mine/halver' } }));
		const yes = json(await call(B.client, 'update_flow_nodes', { graph: 'scene', remove_from_my_nodes: { confirmId: ask2.confirmId, wait: 30 } }));
		h.check(yes.removed === 1 && yes.lib === 'mine/halver', '6. after the person\'s Remove it is gone: ' + short(yes));
		const gone = json(await call(B.client, 'describe_node_types', { source: 'mine' }));
		h.check((gone.results ?? []).map((r) => r.type).join() === 'mine/doubler', '6. the next read lists only mine/doubler: ' + short(gone.results?.map((r) => r.type)));
		h.check((await library(A.page))['mine/halver@1.0.0']?.code === SEED, '6. the host scene still embeds the removed node\'s text');
		await h.eventually(() => value(A.page, hid), (v) => v === 5, '6. and the instance still runs: 5', 20000);
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}

	console.log('\n=== 7. the person removes: palette right-click, one confirm ===');
	await A.page.evaluate(() => window.__tp.test.v1.flowNodes.set([]));
	await signIn(A.page, await rows(A.page)); // the account from 2-4: mine/doubler 1.0.0 and 1.0.1
	h.check((await rows(A.page)).map((r) => r.version).join() === '1.0.0,1.0.1', '7. premise: two saved versions of mine/doubler');
	await h.eventually(() => palette(A.page), (p) => p.includes('library:mine/doubler'), '7. premise: the palette lists it', 15000);
	await A.page.locator('aside [data-palette="library:mine/doubler"]').click();
	let pinned = null;
	await h.eventually(async () => (pinned = (await sceneNodes(A.page)).find((n) => n.use === 'mine/doubler@1.0.1')), (n) => !!n, '7. an instance of 1.0.1 is placed', 15000);
	await h.eventually(() => value(A.page, pinned.id), (v) => v === 63, '7. it runs: 21 * 3 = 63', 20000);
	const payload = await A.page.evaluate(() => window.__tp.test.v1.sessions.buildSessionPayload('my-nodes-remove', { thumbnail: false }));
	h.check(!!payload.nodeLibrary?.['mine/doubler@1.0.1']?.code && payload.graphs.scene.nodes.some((n) => n.data?.use === 'mine/doubler@1.0.1' && n.data.code === undefined), '7. the saved scene embeds the node\'s text; the instance pins it');
	const mineMenu = async () => {
		await A.page.keyboard.press('Escape');
		await A.page.locator('aside [data-palette="library:mine/doubler"]').click({ button: 'right' });
		await A.page.getByText('Remove from My nodes', { exact: true }).waitFor({ timeout: 10000 });
	};
	await mineMenu();
	h.check((await A.page.getByText('Delete old versions (1)', { exact: true }).count()) === 1, '7. the menu offers Delete old versions (1)');
	await A.page.getByText('Delete old versions (1)', { exact: true }).click();
	await A.page.locator('#confirm-dialog-cancel').click({ timeout: 10000 });
	await A.page.waitForTimeout(800);
	h.check((await rows(A.page)).length === 2, '7. Cancel removes nothing');
	await mineMenu();
	await A.page.getByText('Delete old versions (1)', { exact: true }).click();
	await A.page.locator('#confirm-dialog-ok').waitFor({ timeout: 10000 });
	const msg = (await A.page.locator('.cf-msg').textContent()) ?? '';
	await h.eventually(() => A.page.evaluate(() => document.activeElement?.id ?? ''), (id) => id === 'confirm-dialog-cancel', '7. Cancel has the focus, so a stray Enter removes nothing', 5000);
	h.check(/1 older version of "Doubler"/.test(msg) && /1\.0\.1 stays/.test(msg), '7. the confirm says what goes and what stays: ' + msg.replace(/\s+/g, ' ').slice(0, 200));
	await A.page.locator('#confirm-dialog-ok').click();
	await h.eventually(() => rows(A.page), (r) => r.length === 1 && r[0].version === '1.0.1', '7. Delete keeps only the newest, 1.0.1', 15000);
	await mineMenu();
	h.check((await A.page.getByText(/^Delete old versions/).count()) === 0, '7. with one version left there is no Delete old versions');
	await A.page.getByText('Remove from My nodes', { exact: true }).click();
	await A.page.locator('#confirm-dialog-ok').click({ timeout: 10000 });
	await h.eventually(() => rows(A.page), (r) => r.length === 0, '7. Remove takes the node out of the account', 15000);
	await h.eventually(() => palette(A.page), (p) => !p.includes('library:mine/doubler'), '7. and out of the palette', 15000);
	h.check((await sceneNodes(A.page)).some((n) => n.use === 'mine/doubler@1.0.1'), '7. the open scene keeps its instance');
	await h.eventually(() => value(A.page, pinned.id), (v) => v === 63, '7. which still runs: 63', 20000);

	console.log('\n=== 7. the saved scene reloads after the remove ===');
	const C = await h.setupPage(browser, 'C');
	await signIn(C.page, []); // the same (now empty) account
	await C.page.evaluate((p) => window.__tp.test.v1.sessions.applySession(p), payload);
	await h.eventually(() => C.page.evaluate(() => window.__tp.test.v1.nodeLibrary.getNodeLibrary()['mine/doubler@1.0.1']?.code), (c) => c === payload.nodeLibrary['mine/doubler@1.0.1'].code, '7. the reloaded scene holds the node\'s text', 30000);
	await h.eventually(() => value(C.page, pinned.id), (v) => v === 63, '7. the reloaded instance runs from its own copy: 63', 30000);
	h.check(h.pageErrors(C).length === 0, 'no page errors on the reload page: ' + h.pageErrors(C).slice(0, 2).join(' | '));
	h.check(h.pageErrors(A).length === 0, 'no page errors on the host: ' + h.pageErrors(A).slice(0, 2).join(' | '));
	await bounded(h.finish(browser), 30000);
});
