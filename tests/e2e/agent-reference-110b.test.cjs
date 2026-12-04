// 110-reference-trace-b, rows 4 + 5 + 8 THROUGH THE AGENT PACKAGE: a REAL MCP stdio client spawns
// `tools/agent/src/cli.js mcp <link>`, which joins the person's session as a peer.
//   1  the person shares a side view of a bottle as a reference; the agent asks for its picture (the owner is asked), Yes
//   2  create_lathe {profile, on: {reference, axis, size, snap}}: points placed 3 px wide snap onto the edge; the
//      lathe lands in the PERSON's scene standing on the bottle, at the picture's scale
//   3  row 8: the person shares bottle-side.png in their Library; edit_reference {add} lays it as the AGENT's own
//      reference (its page holds it): calibrate works without row 7, its picture asks nobody (an agent page's own row),
//      and the person's tab never sees the unshared row; a URL is refused
// Run: e2e-slot --dev <tree> 6041 -- node tests/e2e/agent-reference-110b.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');
const R = require('./lib/reference110.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');

async function startBridge(args, onChanged) {
	const { Client } = await sdk('client/index.js');
	const { StdioClientTransport } = await sdk('client/stdio.js');
	const { ToolListChangedNotificationSchema } = await sdk('types.js');
	const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(agentDir, 'src/cli.js'), 'mcp', ...args, '--verbose'], env: { ...process.env }, stderr: 'pipe' });
	const client = new Client({ name: 'claude-code', version: 'e2e' });
	client.setNotificationHandler(ToolListChangedNotificationSchema, () => onChanged && onChanged());
	await client.connect(transport);
	return { client, transport };
}
const call = (client, name, args = {}) => client.callTool({ name, arguments: args }, undefined, { timeout: 150000 });
const texts = (r) => (r.content ?? []).filter((c) => c.type === 'text').map((c) => c.text);
const json = (r) => {
	for (const t of texts(r)) {
		try {
			return JSON.parse(t);
		} catch {}
	}
	return {};
};
const merged = (r) => {
	/** @type {any} */
	const out = {};
	for (const t of texts(r)) {
		try {
			Object.assign(out, JSON.parse(t));
		} catch {}
	}
	return out;
};
const image = (r) => {
	const c = (r.content ?? []).find((x) => x.type === 'image');
	return c ? 'data:' + c.mimeType + ';base64,' + c.data : null;
};
const short = (v) => JSON.stringify(v ?? null).slice(0, 260);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const CAP_MS = 15 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-reference-110b passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const ref = await R.addBottle(A.page, { share: true, width: 0.6, position: [2, 0.4, 0] });
	h.check(!!ref?.id && ref.px[0] === 600 && ref.px[1] === 800, 'premise: the person shared a bottle side view (600 x 800) standing 0.6 m wide at [2, 0.4, 0] (' + short(ref) + ')');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st?.joined && !st.loading)) await pause(1000);
		}
		h.check(st?.joined === true, 'the agent joined the person\'s session');
		const tools = (await B.client.listTools()).tools;
		h.check(!!tools.find((t) => t.name === 'create_lathe')?.inputSchema?.properties?.on && !!tools.find((t) => t.name === 'edit_reference')?.inputSchema?.properties?.add, '0. create_lathe lists on, edit_reference lists add');
		let calls = 0;
		const req = (name, args) => (calls++, call(B.client, name, args));

		console.log('\n=== 1. the person\'s side view ===');
		let list = null;
		for (let i = 0; i < 30 && !(list?.count > 0); i++) {
			list = json(await call(B.client, 'list_scene', { references: true }));
			if (!(list?.count > 0)) await pause(1000);
		}
		calls++;
		h.check(list?.count === 1 && list.items?.[0]?.id === ref.id && JSON.stringify(list.items[0].pixels) === '[768,1024]', '1. list_scene {references: true}: the bottle, facts only (' + short(list?.items?.[0]) + ')');
		const ask = json(await req('screenshot', { reference: ref.id }));
		h.check(ask.needsConfirm === true, '1. its picture asks the person who holds it');
		await h.eventually(async () => (await R.toasts(A.page)).some((t) => /wants to see your reference image "bottle"/.test(t)), (x) => x, '1. the card is on the person\'s screen', 15000);
		h.check(await R.press(A.page, 'Yes'), '1. the person presses Yes');
		const shot = await req('screenshot', { reference: ref.id, confirmId: ask.confirmId, wait: 30 });
		const pic = image(shot);
		const facts = merged(shot).reference ?? {};
		h.check(!!pic && facts.on?.reference === ref.id, '1. the picture and `on` (' + short(facts.on) + ')');
		const side = facts.on?.size ?? 1024;
		const k = side / 800;

		console.log('\n=== 2. the lathe, snapped (rows 4 + 5) ===');
		const lathe = json(await req('create_lathe', { name: 'Bottle', profile: R.bottleSide(side, 3), on: { ...facts.on, axis: R.BOTTLE_AXIS * k, snap: true } }));
		const lid = lathe.created?.[0]?.uuid;
		const mpp = 0.6 / (600 * k); // 0.6 m across the picture's 600 * k pixels
		h.check(!!lid && lathe.on?.reference === ref.id && lathe.changed?.counts?.created === 1, '2. create_lathe {on: {reference, axis, snap}}: one call (' + short({ created: lathe.created, on: lathe.on, error: lathe.error }) + ')');
		h.check(lathe.on?.snapped?.moved > 10 && R.near(lathe.on?.heightMetres, 650 * k * mpp, 0.003) && R.near(lathe.on?.radiusMetres, 110 * k * mpp, 0.002), '2. snapped, and the bottle\'s size at the picture\'s scale (' + short(lathe.on) + ')');
		let box = null;
		await h.eventually(async () => (box = await R.worldBox(A.page, lid)), (b) => !!b, '2. the person\'s scene has the lathe', 15000);
		// the picture: 0.6 x 0.8 m around [2, 0.4, 0]; the bottle's bottom at source y 740 -> 0.4 - (740 - 400) * 0.001 = 0.06
		h.check(box && R.near(box.min[1], 0.06, 0.004) && R.near(box.max[1], 0.71, 0.004) && R.near((box.min[0] + box.max[0]) / 2, 2, 0.004) && R.near((box.min[2] + box.max[2]) / 2, 0, 0.004), '2. it stands on the bottle in the person\'s scene: y 0.06..0.71, centred on x 2 (' + short(box) + ')');
		const mask = await call(B.client, 'screenshot', { reference: { id: ref.id, overlay: lid, mask: true } });
		const m = image(mask) && pic ? await R.iou(A.page, image(mask), pic) : null;
		h.check(m && m.iou >= 0.98, '2. the lathe over the picture: IoU >= 0.98 (' + short(m) + ')');
		console.log('LATHE REQUEST: done in ' + calls + ' calls (list_scene, screenshot, screenshot + confirmId, create_lathe on + snap), one try each, no workaround; IoU ' + m?.iou);
		h.check(calls === 4, 'the lathe request took four calls, each tried once');

		console.log('\n=== 3. the agent adds a reference from the Library (row 8) ===');
		const file = await R.bottleToLibrary(A.page, { share: true, name: 'bottle-side.png' });
		h.check(!!file?.hash, 'premise: the person shared bottle-side.png in their Library');
		// premise: the shared file reaches the agent's page (the Library travels on its own); then ONE add
		let add = null;
		let waits = 0;
		for (let i = 0; i < 60; i++) {
			add = json(await call(B.client, 'edit_reference', { add: { file: 'bottle-side.png', mode: 'view' } }));
			if (!/in the Library|downloading/.test(String(add.error ?? ''))) break;
			waits++;
			await pause(1000);
		}
		console.log('     (the shared file reached the agent page after ' + waits + ' s of waiting)');
		h.check(add?.ok === true && add.from?.hash === file.hash && add.changed?.counts?.added === 1, '3. edit_reference {add}: the agent laid it from the Library (' + short({ ok: add?.ok, from: add?.from, error: add?.error }) + ')');
		const own = json(await call(B.client, 'list_scene', { references: true }));
		const mine = (own.items ?? []).find((r) => r.id === add?.id);
		h.check(mine?.mine === true && mine.shared === false, '3. it is the agent\'s own, unshared (' + short(mine) + ')');
		const hostRows = await A.page.evaluate(() => {
			/** @type {any} */ let list;
			window.__tp.test.v1.underlays.underlays.subscribe((/** @type {any} */ v) => (list = v))();
			return (list ?? []).map((/** @type {any} */ u) => u.id);
		});
		h.check(!hostRows.includes(add?.id), '3. the person\'s tab does not get the unshared row');
		const cal = json(await call(B.client, 'edit_reference', { id: add?.id, calibrate: { a: [R.BOTTLE_AXIS * k, R.BOTTLE_BOTTOM * k], b: [R.BOTTLE_AXIS * k, R.BOTTLE_TOP * k], metres: 0.3, size: side } }));
		h.check(cal.ok === true && R.near(cal.metresPerPixel, 0.3 / (650 * k), 1e-5), '3. it owns it, so calibrate works (no row 7): ' + short(cal.error ?? cal.metresPerPixel));
		const before = (await R.askState(A.page))?.ownerAsked;
		const its = await call(B.client, 'screenshot', { reference: add?.id });
		h.check(!!image(its) && (await R.askState(A.page))?.ownerAsked === before, '3. its own row\'s picture: shown, nobody asked (an agent page\'s own row)');
		const url = json(await call(B.client, 'edit_reference', { add: { file: 'https://example.org/bottle.png' } }));
		h.check(/never added from a URL/.test(String(url.error)), '3. a URL is refused (' + short(url) + ')');
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	await bounded(h.finish(browser), 30000);
	process.exit(2);
});
