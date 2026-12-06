// 110 reference-trace, rows 1 + 2 — THE SCOUT'S REQUEST 3 THROUGH THE AGENT PACKAGE: "trace this reference image as a
// flat shape". A REAL MCP stdio client spawns `tools/agent/src/cli.js mcp <link>`; the person (the host page) added an
// arrow with a round hole (800 x 600) as a reference image on the ground, 4 m wide at [-4, 0, 0], shared with the session.
//   1  list_scene {references: true}: the reference's facts (place, size, pixels), no picture, nobody asked
//   2  screenshot {reference}: NO picture; the person who holds it is asked on their own screen (the owner relay)
//   3  the person presses Yes; the same call with confirmId answers the picture and `on` (the pixels to trace in)
//   4  create_vector {kind: "path", on, vertices, holes}: one call, in picture pixels; it lies flat ON the arrow in the
//      person's scene (world box), with its hole
//   5  screenshot {reference: {id, overlay, mask}}: the trace over the picture; IoU against the picture's own figure
//   6  extrude_shape {on, points, holes, depth}: a slab on the picture, its back face on the plane
//   7  screenshot {references: true}: the frame with the reference in it, as the person sees it
//   8  a No is kept: another reference the person refuses stays refused, with no second card
// Run: e2e-slot --dev <tree> 8064 -- node tests/e2e/agent-reference-110.test.cjs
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
/** the first text block that is JSON @param {any} r */
const json = (r) => {
	for (const t of texts(r)) {
		try {
			return JSON.parse(t);
		} catch {}
	}
	return {};
};
/** every JSON text block merged (a shot answers the camera and the reference in separate blocks) @param {any} r */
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

const CAP_MS = 15 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-reference-110 passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const ref = await R.addArrow(A.page, { share: true });
	h.check(!!ref?.id && ref.px[0] === 800 && ref.px[1] === 600, 'premise: the person added the arrow (800 x 600) as a reference image and shared it (' + short(ref) + ')');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st?.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'the agent joined the person\'s session');
		const tools = (await B.client.listTools()).tools;
		const shotSchema = tools.find((t) => t.name === 'screenshot')?.inputSchema?.properties ?? {};
		h.check(!!shotSchema.reference && !!shotSchema.references && !!tools.find((t) => t.name === 'create_vector')?.inputSchema?.properties?.on, '0. screenshot lists reference / references, create_vector lists on');
		let calls = 0;
		const req = (name, args) => (calls++, call(B.client, name, args));

		console.log('\n=== 1. the facts ===');
		let list = null;
		for (let i = 0; i < 30 && !(list?.count > 0); i++) {
			list = json(await call(B.client, 'list_scene', { references: true }));
			if (!(list?.count > 0)) await new Promise((r) => setTimeout(r, 1000));
		}
		calls++;
		const item = list?.items?.[0] ?? {};
		h.check(list?.count === 1 && item.id === ref.id && list.more === false && typeof list.summary === 'string', '1. list_scene {references: true}: one reference, narrow shape (' + short({ count: list?.count, more: list?.more }) + ')');
		h.check(R.near(item.width, 4, 1e-3) && R.near(item.height, 3, 1e-3) && R.near(item.position?.[0], -4, 1e-3) && R.near(item.position?.[2], 0, 1e-3) && item.mode === 'ground', '1. its place and size in metres: 4 x 3 m at [-4, 0, 0], on the ground (' + short({ w: item.width, h: item.height, p: item.position, mode: item.mode }) + ')');
		h.check(JSON.stringify(item.pixels) === '[1024,768]' && R.near(item.metresPerPixel, 4 / 1024, 1e-6), '1. the pixels a picture is shown in, and metres per pixel (' + short({ px: item.pixels, mpp: item.metresPerPixel }) + ')');
		h.check(item.shared === true && item.mine === false && typeof item.owner === 'string' && item.owner.length > 0 && item.visible === true, '1. shared, not the agent\'s own, the holder in words (' + short({ shared: item.shared, mine: item.mine, owner: item.owner }) + ')');
		h.check(!JSON.stringify(list).includes('data:image') && JSON.stringify(list).length < 2500, '1. facts only: no picture in the answer (' + JSON.stringify(list).length + ' B)');
		h.check((await R.askState(A.page))?.ownerAsked === 0, '1. nobody was asked for the facts');

		console.log('\n=== 2. the picture asks its holder ===');
		const ask = await req('screenshot', { reference: ref.id });
		const q = json(ask);
		h.check(!image(ask) && q.needsConfirm === true && q.status === 'pending' && /^r[0-9a-f]{32}$/.test(String(q.confirmId)), '2. no picture: the question is open (' + short(q) + ')');
		h.check(/asked on their own screen/.test(String(q.note)) && /confirmId/.test(String(q.note)), '2. the answer says who was asked and how to come back');
		let card = '';
		await h.eventually(async () => (card = (await R.toasts(A.page)).find((t) => /wants to see your reference image/.test(t)) ?? ''), (t) => !!t, '2. the person sees the card on their own screen', 15000);
		h.check(/^Claude wants to see your reference image "arrow"\. The picture goes from here to that AI app\.$/.test(card), '2. the card names the app and the picture, in the tab\'s own words (' + card + ')');

		console.log('\n=== 3. Yes: the picture ===');
		h.check(await R.press(A.page, 'Yes'), '3. the person presses Yes');
		const shot = await req('screenshot', { reference: ref.id, confirmId: q.confirmId, wait: 30 });
		const pic = image(shot);
		const facts = merged(shot).reference ?? {};
		h.check(!!pic && facts.id === ref.id, '3. the same call with confirmId answers the picture (' + short(facts).slice(0, 200) + ')');
		const pp = pic ? await R.pixelsOf(A.page, pic) : null;
		h.check(pp && JSON.stringify(facts.picture) === JSON.stringify([pp.w, pp.h]) && facts.on?.reference === ref.id && facts.on?.size === Math.max(pp.w, pp.h), '3. the answer names the picture\'s size as sent, and `on` (' + short({ picture: facts.picture, on: facts.on, sent: pp && [pp.w, pp.h] }) + ')');
		h.check(pp && pp.dark > pp.total * 0.1 && pp.dark < pp.total * 0.2, '3. it is the arrow (' + (pp ? Math.round((pp.dark / pp.total) * 1000) / 10 : '?') + ' % dark)');
		const side = facts.on?.size ?? 1024;

		console.log('\n=== 4. the trace, in picture pixels ===');
		const made = json(await req('create_vector', { verbose: true, kind: 'path', name: 'Arrow trace', on: facts.on, vertices: R.outline(side), holes: [R.holeRing(side)] }));
		h.check(made.ok === true && typeof made.uuid === 'string' && made.on?.reference === ref.id, '4. create_vector {on, vertices, holes}: made in one call (' + short({ ok: made.ok, on: made.on, error: made.error }) + ')');
		h.check(made.changed?.objects?.[0]?.uuid === made.uuid && made.changed.counts?.created === 1 && made.changed.counts?.holes === 1 && made.changed.bounds?.before === null && !!made.changed.bounds?.after, '4. the answer carries `changed` (' + short(made.changed) + ')');
		h.check(/screenshot \{reference: \{id: "/.test(String(made.check)) && String(made.check).includes(String(made.uuid)), '4. ... and the call that checks it');
		let box = null;
		await h.eventually(async () => (box = await R.worldBox(A.page, made.uuid)), (b) => !!b, '4. the person\'s scene has the shape', 15000);
		// the arrow's box on the ground: x -5.5 .. -2.5, z -0.75 .. 0.75 (4 m / 800 px = 5 mm a source pixel)
		h.check(box && R.near(box.min[0], -5.5) && R.near(box.max[0], -2.5) && R.near(box.min[2], -0.75) && R.near(box.max[2], 0.75), '4. it lies ON the arrow in the person\'s scene: x -5.5..-2.5, z -0.75..0.75 (' + short(box) + ')');
		h.check(box && box.max[1] - box.min[1] < 0.02 && box.min[1] > -0.01 && box.max[1] < 0.05, '4. flat on the ground, not standing through it (y ' + (box ? box.min[1].toFixed(3) + '..' + box.max[1].toFixed(3) : '?') + ')');

		console.log('\n=== 5. the trace over the picture ===');
		const over = await req('screenshot', { reference: { id: ref.id, overlay: made.uuid } });
		const op = image(over) ? await R.pixelsOf(A.page, image(over)) : null;
		h.check(op && op.pink > 2000 && !json(over).needsConfirm && /1 object/.test(String(merged(over).reference?.overlay)), '5. overlay: the shape\'s pink outline is drawn over the picture, no second question (' + short({ pinkPixels: op?.pink, overlay: merged(over).reference?.overlay }) + ')');
		const mask = await call(B.client, 'screenshot', { reference: { id: ref.id, overlay: made.uuid, mask: true } });
		const m = image(mask) && pic ? await R.iou(A.page, image(mask), pic) : null;
		h.check(m && m.iou >= 0.97, '5. IoU of the trace against the picture\'s own figure >= 0.97 (' + short(m) + ')');
		console.log('REQUEST 3: done in ' + calls + ' calls (list_scene, screenshot, screenshot + confirmId, create_vector, screenshot overlay), one try, no workaround; IoU ' + m?.iou);
		h.check(calls === 5, 'Request 3 took five calls, each tried once');

		console.log('\n=== 6. a slab on the picture ===');
		const slab = json(await call(B.client, 'extrude_shape', { on: facts.on, points: R.outline(side), holes: [R.holeRing(side)], depth: 0.5, name: 'Arrow slab' }));
		const slabId = slab.created?.[0]?.uuid;
		h.check(!!slabId && slab.on?.reference === ref.id && slab.changed?.counts?.created === 1 && slab.changed.counts.holes === 1, '6. extrude_shape {on, points, holes, depth}: made, with `changed` (' + short({ created: slab.created, changed: slab.changed, error: slab.error }) + ')');
		let sb = null;
		await h.eventually(async () => (sb = await R.worldBox(A.page, slabId)), (b) => !!b, '6. the person\'s scene has the slab', 15000);
		h.check(sb && R.near(sb.min[0], -5.5) && R.near(sb.max[0], -2.5) && R.near(sb.min[2], -0.75) && R.near(sb.max[2], 0.75), '6. the slab stands on the arrow (' + short(sb) + ')');
		h.check(sb && R.near(sb.max[1] - sb.min[1], 0.5, 0.01) && sb.min[1] > -0.005 && sb.min[1] < 0.02, '6. 0.5 m deep, its back face on the picture\'s plane (y ' + (sb ? sb.min[1].toFixed(3) + '..' + sb.max[1].toFixed(3) : '?') + ')');
		const sm = await call(B.client, 'screenshot', { reference: { id: ref.id, overlay: slabId, mask: true } });
		const smi = image(sm) && pic ? await R.iou(A.page, image(sm), pic) : null;
		h.check(smi && smi.iou >= 0.97, '6. the slab\'s outline over the picture: IoU >= 0.97 (' + short(smi) + ')');

		console.log('\n=== 7. the frame with the reference in it ===');
		await call(B.client, 'delete_objects', { uuids: [made.uuid, slabId] }).catch(() => null);
		const view = { camera: { position: [-4, 9, 0.01], target: [-4, 0, 0] } };
		const plain = await call(B.client, 'screenshot', view);
		const withRef = await call(B.client, 'screenshot', { ...view, references: true });
		const refs = merged(withRef).references ?? merged(withRef).camera?.references ?? {};
		h.check(Array.isArray(refs.shown) && refs.shown.includes(ref.id), '7. screenshot {references: true} says which references are in the frame (' + short(refs) + ')');
		const d = image(plain) && image(withRef) ? await R.diff(A.page, image(plain), image(withRef)) : null;
		h.check(d !== null && d > 0.02 && d < 1 && !merged(plain).references && !merged(plain).camera?.references, '7. the reference is drawn in that frame and in no plain shot (' + d + ' of the pixels differ)');

		console.log('\n=== 8. a No is kept ===');
		const ref2 = await R.addArrow(A.page, { name: 'second.png', position: [4, 0.004, 0], share: true });
		let seen = null;
		for (let i = 0; i < 30 && !(seen?.count === 2); i++) {
			seen = json(await call(B.client, 'list_scene', { references: true }));
			if (seen?.count !== 2) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(seen?.count === 2, '8. premise: the agent lists the second reference');
		const ask2 = json(await call(B.client, 'screenshot', { reference: ref2.id }));
		h.check(ask2.needsConfirm === true, '8. another reference is another question (' + short(ask2).slice(0, 120) + ')');
		await h.eventually(async () => (await R.toasts(A.page)).some((t) => /reference image "second"/.test(t)), (x) => x, '8. the card names the second picture', 15000);
		h.check(await R.press(A.page, 'No'), '8. the person presses No');
		const no = await call(B.client, 'screenshot', { reference: ref2.id, confirmId: ask2.confirmId, wait: 30 });
		h.check(!image(no) && no.isError === true && /did not allow it: they said no — no picture was sent/.test(String(json(no).error)), '8. No: no picture, and the answer says so (' + short(json(no)) + ')');
		const asked = (await R.askState(A.page))?.ownerAsked;
		const again = await call(B.client, 'screenshot', { reference: ref2.id });
		h.check(!image(again) && /said no/.test(String(json(again).error)) && (await R.askState(A.page))?.ownerAsked === asked, '8. asked again: refused at once, no second card (' + short(json(again)) + ')');
		const still = await call(B.client, 'screenshot', { reference: ref.id });
		h.check(!!image(still), '8. the first reference stays allowed');
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	await bounded(h.finish(browser), 30000);
	process.exit(2); // finish exits; reaching here means it hung
});
