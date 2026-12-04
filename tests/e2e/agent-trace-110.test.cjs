// 110-trace-button, row 3 THROUGH THE AGENT PACKAGE: a REAL MCP stdio client spawns `tools/agent/src/cli.js mcp <link>`,
// which joins the person's session as a peer. The scout's request: "trace the arrow on my reference into a flat shape".
//   1  the person shares the arrow (black, a round hole) as a reference; the agent lists it and asks for its picture, Yes
//   2  create_vector {kind: 'trace', on: {reference, size}, trace: {at}}: ONE call, the app follows the edge, the hole
//      comes with it; the shape lands in the PERSON's scene on the picture; mask IoU >= 0.98
//   3  a floor plan with a door swing touching the walls: plain trace takes the swing with it (two holes); trace.minWidth 8
//      leaves it out (one hole: the rooms meet at the door gap; IoU against the walls-only picture rises)
//   4  refusals in words: a backdrop pixel, a pixel outside the picture, no at
// Run: e2e-slot --dev <tree> 6041 -- node tests/e2e/agent-trace-110.test.cjs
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
	console.error('SCRIPT FAILED: agent-trace-110 passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const ref = await R.addArrow(A.page, { share: true });
	h.check(!!ref?.id && ref.px[0] === 800 && ref.px[1] === 600, 'premise: the person shared the arrow (800 x 600) (' + short(ref) + ')');
	const plan = await R.addPlan(A.page, { share: true });
	h.check(!!plan?.id, 'premise: the person shared a floor plan (' + short({ id: plan?.id, px: plan?.px }) + ')');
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
		const cv = tools.find((t) => t.name === 'create_vector')?.inputSchema?.properties;
		h.check(!!cv?.trace && !!cv?.on, '0. create_vector lists trace and on');
		let calls = 0;
		const req = (name, args) => (calls++, call(B.client, name, args));

		console.log('\n=== 1. the person\'s arrow ===');
		let list = null;
		for (let i = 0; i < 30 && !(list?.count >= 2); i++) {
			list = json(await call(B.client, 'list_scene', { references: true }));
			if (!(list?.count >= 2)) await pause(1000);
		}
		calls++;
		h.check(list?.count === 2 && (list.items ?? []).some((r) => r.id === ref.id), '1. list_scene {references: true}: the arrow and the plan (' + short(list?.items?.map((r) => r.name)) + ')');
		const ask = json(await req('screenshot', { reference: ref.id }));
		h.check(ask.needsConfirm === true, '1. its picture asks the person who holds it');
		await h.eventually(async () => (await R.toasts(A.page)).some((t) => /wants to see your reference image/.test(t)), (x) => x, '1. the card is on the person\'s screen', 15000);
		h.check(await R.press(A.page, 'Yes'), '1. the person presses Yes');
		const shot = await req('screenshot', { reference: ref.id, confirmId: ask.confirmId, wait: 30 });
		const pic = image(shot);
		const facts = merged(shot).reference ?? {};
		h.check(!!pic && facts.on?.reference === ref.id, '1. the picture and `on` (' + short(facts.on) + ')');
		const side = facts.on?.size ?? 1024;
		const k = side / 800;

		console.log('\n=== 2. the app follows the edge (row 3) ===');
		const tr = json(await req('create_vector', { kind: 'trace', name: 'Arrow', on: facts.on, trace: { at: [200 * k, 300 * k] } }));
		const tid = tr.created?.[0]?.uuid ?? tr.uuid;
		const traced = tr.on?.traced;
		h.check(!!tid && tr.on?.reference === ref.id && tr.changed?.counts?.created === 1, '2. create_vector {kind: trace, on, trace: {at}}: one call (' + short({ uuid: tid, on: tr.on, error: tr.error }) + ')');
		h.check(traced?.outlines === 1 && traced.holes === 1 && traced.backdrop === '#ffffff' && traced.colour === '#000000', '2. one outline and its hole, black on white (' + short(traced) + ')');
		let box = null;
		await h.eventually(async () => (box = tid ? await R.worldBox(A.page, tid) : null), (b) => !!b, '2. the person\'s scene has the shape', 15000);
		// the arrow: 4 m across 800 px around [-4, 0, 0]; x 100..700 -> -5.5..-2.5
		h.check(box && R.near(box.min[0], -5.5, 0.03) && R.near(box.max[0], -2.5, 0.03), '2. it lies on the arrow in the person\'s scene: x -5.5..-2.5 (' + short(box) + ')');
		const mask = await call(B.client, 'screenshot', { reference: { id: ref.id, overlay: tid, mask: true } });
		const m = image(mask) && pic ? await R.iou(A.page, image(mask), pic) : null;
		h.check(m && m.iou >= 0.98, '2. the trace over the picture: IoU >= 0.98 (' + short(m) + ')');
		console.log('TRACE REQUEST: done in ' + calls + ' calls (list_scene, screenshot, screenshot + confirmId, create_vector kind trace), one try each, no workaround; IoU ' + m?.iou);
		h.check(calls === 4, 'the trace request took four calls, each tried once');

		console.log('\n=== 3. the plan: thin lines touching the walls ===');
		const pon = { reference: plan.id, size: side };
		const at = [R.PLAN_AT[0] * k, R.PLAN_AT[1] * k];
		const plain = json(await call(B.client, 'create_vector', { kind: 'trace', name: 'Walls with swing', on: pon, trace: { at } }));
		const thin = json(await call(B.client, 'create_vector', { kind: 'trace', name: 'Walls', on: pon, trace: { at, minWidth: 8 } }));
		const pid = plain.created?.[0]?.uuid ?? plain.uuid;
		const wid = thin.created?.[0]?.uuid ?? thin.uuid;
		h.check(!!pid && !!wid, '3. both traces made (' + short({ plain: plain.error ?? plain.on?.traced, thin: thin.error ?? thin.on?.traced }) + ')');
		h.check(plain.on?.traced?.holes === 2 && thin.on?.traced?.holes === 1, '3. the rooms meet at the door gap (one hole); the swing cuts off a second unless minWidth leaves it out (' + plain.on?.traced?.holes + ', ' + thin.on?.traced?.holes + ')');
		h.check(thin.on?.traced?.areaPixels < plain.on?.traced?.areaPixels, '3. minWidth leaves the door swing out: ' + thin.on?.traced?.areaPixels + ' < ' + plain.on?.traced?.areaPixels + ' px');
		// the plan's picture is asked for on its own (once per reference per app)
		const pask = json(await call(B.client, 'screenshot', { reference: plan.id }));
		if (pask.needsConfirm) {
			await h.eventually(async () => (await R.toasts(A.page)).some((t) => /reference image "plan"/.test(t)), (x) => x, '3. the plan\'s card is on the person\'s screen', 15000);
			h.check(await R.press(A.page, 'Yes'), '3. the person presses Yes for the plan');
			await call(B.client, 'screenshot', { reference: plan.id, confirmId: pask.confirmId, wait: 30 });
		}
		const pm = pid ? await call(B.client, 'screenshot', { reference: { id: plan.id, overlay: pid, mask: true } }) : null;
		const wm = wid ? await call(B.client, 'screenshot', { reference: { id: plan.id, overlay: wid, mask: true } }) : null;
		const pi = image(pm) ? await R.iou(A.page, image(pm), plan.truth) : null;
		const wi = image(wm) ? await R.iou(A.page, image(wm), plan.truth) : null;
		h.check(wi && pi && wi.iou >= 0.97 && wi.iou > pi.iou, '3. against the walls-only picture: IoU ' + wi?.iou + ' with minWidth, ' + pi?.iou + ' without');

		console.log('\n=== 4. refusals say why ===');
		const bg = json(await call(B.client, 'create_vector', { kind: 'trace', on: facts.on, trace: { at: [20 * k, 20 * k] } }));
		h.check(/backdrop/.test(String(bg.error)), '4. a backdrop pixel: the answer says so (' + short(bg) + ')');
		const out = json(await call(B.client, 'create_vector', { kind: 'trace', on: facts.on, trace: { at: [5000, 5000] } }));
		h.check(/inside the picture/.test(String(out.error)), '4. outside the picture (' + short(out) + ')');
		const none = json(await call(B.client, 'create_vector', { kind: 'trace', on: facts.on }));
		h.check(/trace: \{at/.test(String(none.error)), '4. no at: the answer says what to give (' + short(none) + ')');
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	await bounded(h.finish(browser), 30000);
	process.exit(2);
});
