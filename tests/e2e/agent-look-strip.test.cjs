// @ts-nocheck
// screenshot {look} (the same cameras every time, a grey view, a blind compare) and screenshot {strip} (one camera over
// time), driven through the agent package as a connected AI does it.
//   1  look: one sheet, colour row red, grey row grey; the answer names views and rows; `hold` gives the same cameras again
//   2  blind: A and B carry no names; what is drawn as A is what {reveal} says A was
//   3  strip: a stretching bar changes between the pictures, a still one says nothing moved; a list is separate pictures
//   4  limits and refusals: what may not go along, one at a time, nothing of the person's view or the scene changed
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/agent-look-strip.test.cjs   (SHOTS=<dir> keeps the pictures)
const fs = require('fs');
const path = require('path');
const h = require('./helpers.cjs');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');
const BASE = h.URL.replace(/\/+$/, '');
const short = (v) => JSON.stringify(v ?? null).slice(0, 300);

const CAP_MS = 8 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-look-strip passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

const images = (r) => r.content.filter((c) => c.type === 'image');
const facts = (r) => json({ content: r.content.filter((c) => c.type === 'text') });
function keep(name, r) {
	if (!process.env.SHOTS) return;
	fs.mkdirSync(process.env.SHOTS, { recursive: true });
	images(r).forEach((im, i) => fs.writeFileSync(path.join(process.env.SHOTS, name + (i ? '-' + i : '') + '.jpg'), Buffer.from(im.data, 'base64')));
}
/** the mean colour of the middle of each cell of a sheet @returns {Promise<{width: number, height: number, cells: number[][]}>} */
const cellsOf = (page, im, cols, rows) =>
	page.evaluate(
		async ([data, mime, c, r]) => {
			const img = new Image();
			img.src = 'data:' + mime + ';base64,' + data;
			await img.decode();
			const cv = document.createElement('canvas');
			cv.width = img.naturalWidth;
			cv.height = img.naturalHeight;
			const ctx = cv.getContext('2d');
			ctx.drawImage(img, 0, 0);
			const cells = [], corners = [];
			for (let y = 0; y < r; y++)
				for (let x = 0; x < c; x++) {
					const d = ctx.getImageData(Math.round(((x + 0.5) * cv.width) / c) - 4, Math.round(((y + 0.5) * cv.height) / r) - 4, 8, 8).data;
					const m = [0, 0, 0];
					for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) m[k] += d[i + k] / 64;
					cells.push(m.map(Math.round));
					corners.push([...ctx.getImageData(Math.round(((x + 1) * cv.width) / c) - 14, Math.round(((y + 1) * cv.height) / r) - 14, 1, 1).data].slice(0, 3));
				}
			return { width: cv.width, height: cv.height, cells, corners };
		},
		[im.data, im.mimeType, cols, rows]
	);
const red = ([r, g, b]) => r > g + 40 && r > b + 40;
const blue = ([r, g, b]) => b > r + 40 && b > g + 20;
const grey = (c) => Math.max(...c) - Math.min(...c) < 14 && c[0] > 40;

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let ready = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => ready++);
	const shot = (args) => call(B.client, 'screenshot', args);
	const ask = async (name, args) => json(await call(B.client, name, args));
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => ready, (n) => n > 0, 'the host tools arrived', 60000);
		await h.eventually(async () => ask('status', {}), (s) => s?.joined && !s.loading, 'the agent joined', 90000);
		const made = await ask('create_objects', {
			verbose: true,
			objects: [
				{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'Old fox', position: [0, 0.5, 0], color: '#e01010' },
				{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'New fox', position: [1.2, 0.5, 0], color: '#1030e0' },
				{ kind: 'primitive', primitive: 'Box', params: [2, 0.2, 0.2], name: 'Bar', position: [0, 3, 0], color: '#20c020' }
			]
		});
		const [oldId, newId, barId] = (made.created ?? []).map((c) => c.uuid);
		h.check(!!oldId && !!newId && !!barId, 'premise: three objects were made: ' + short(made.error));
		const viewOf = () => A.page.evaluate(() => { let c; window.__tp.test.v1.globalCamera?.subscribe?.((x) => (c = x))?.(); return c ? c.matrixWorld.elements.map((n) => Math.round(n * 1000)) : null; });
		const viewBefore = await viewOf();

		console.log('\n=== 1. the standard look ===');
		let t0 = Date.now();
		const look = await shot({ look: true, uuid: oldId });
		const lookMs = Date.now() - t0;
		keep('look', look);
		const lf = facts(look)?.look;
		h.check(images(look).length === 1 && images(look)[0].mimeType === 'image/jpeg', '1. one JPEG (' + lookMs + ' ms, ' + (images(look)[0]?.data.length ?? 0) + ' characters): ' + short(facts(look)));
		h.check(short(lf?.views) === short(['three-quarter', 'front', 'right', 'behind']) && short(lf?.rows) === short(['shaded', 'grey']), '1. … four cameras, colour and grey: ' + short(lf));
		const px = await cellsOf(A.page, images(look)[0], 4, 2);
		h.check(Math.max(px.width, px.height) <= 1536 && px.width === lf.width, '1. … ' + px.width + ' x ' + px.height);
		h.check(px.cells.slice(0, 4).every(red), '1. the first row shows it in its colour: ' + short(px.cells.slice(0, 4)));
		h.check(px.cells.slice(4).every(grey), '1. the second row is grey: ' + short(px.cells.slice(4)));
		h.check(px.cells.slice(4).every((c, i) => c[0] - px.corners[4 + i][0] > 25), '1. … and stands out from its backdrop: ' + short(px.corners.slice(4)));
		await ask('update_objects', { updates: [{ uuid: oldId, scale: [1, 1.5, 1] }] });
		const held = facts(await shot({ look: { hold: lf.hold, views: ['front'], grey: false }, uuid: oldId }))?.look;
		h.check(short(held?.hold) === short(lf.hold), '1. hold: the same cameras after the object grew: ' + short(held));
		await ask('update_objects', { updates: [{ uuid: oldId, scale: [1, 1, 1] }] });

		console.log('\n=== 2. blind compare ===');
		const blind = await shot({ look: { blind: true, views: ['front', 'three-quarter'], grey: false }, uuids: [oldId, newId] });
		keep('blind', blind);
		const bf = facts(blind)?.look;
		const said = JSON.stringify(facts(blind));
		h.check(short(bf?.blind) === short(['A', 'B']) && !!bf?.code, '2. A and B, with a code: ' + short(bf));
		h.check(![oldId, newId, 'Old fox', 'New fox', 'hold'].some((s) => said.includes(s)), '2. … and nothing that says which is which');
		const bx = await cellsOf(A.page, images(blind)[0], 2, 2);
		const drawnA = red(bx.cells[0]) ? oldId : blue(bx.cells[0]) ? newId : null;
		const drawnB = red(bx.cells[2]) ? oldId : blue(bx.cells[2]) ? newId : null;
		h.check(!!drawnA && !!drawnB && drawnA !== drawnB, '2. each row holds one candidate alone: ' + short(bx.cells));
		const told = await ask('screenshot', { look: { reveal: bf.code } });
		h.check(told?.look?.candidates?.[0]?.uuid === drawnA && told.look.candidates[1]?.uuid === drawnB, '2. reveal names what was drawn: ' + short(told));

		console.log('\n=== 3. the strip ===');
		const still = facts(await shot({ strip: { seconds: 0.4, frames: 3 }, uuid: barId, only: true }))?.strip;
		h.check(/nothing moved/.test(still?.note ?? '') && still.times.length === 3, '3. a still object says so: ' + short(still));
		const anim = await ask('animate_parts', { object: barId, loop: true, keys: [{ t: 0, scale: [1, 1, 1] }, { t: 0.7, scale: [0.3, 4, 1] }, { t: 1.4, scale: [1, 1, 1] }] });
		h.check(!anim?.error, 'premise: the bar stretches: ' + short(anim));
		t0 = Date.now();
		const strip = await shot({ strip: { seconds: 1.4, frames: 8 }, uuid: barId, only: true, from: 'front' });
		const stripMs = Date.now() - t0;
		keep('strip', strip);
		const sf = facts(strip)?.strip;
		h.check(images(strip).length === 1 && sf?.times.length === 8 && sf.times[0] < 0.1 && sf.times[7] >= 1.39, '3. eight pictures over 1.4 s on one sheet (' + stripMs + ' ms): ' + short(sf));
		h.check(sf.changed.length === 7 && sf.changed.filter((c) => c > 0.1).length >= 5 && !/nothing moved/.test(sf.note ?? ''), '3. … and it moved between them: ' + short(sf.changed));
		const list = await shot({ strip: { seconds: 0.5, frames: 3, list: true }, uuid: barId, size: 400 });
		h.check(images(list).length === 3 && !('images' in (facts(list)?.strip ?? {})), '3. list: three separate pictures (' + images(list).length + ')');

		console.log('\n=== 4. limits ===');
		const no = async (args, re, what) => { const r = await ask('screenshot', args); h.check(re.test(String(r?.error)), '4. ' + what + ': ' + short(r?.error)); };
		await no({ look: true, strip: true }, /ask for one/, 'look and strip together are refused');
		await no({ look: true, references: true }, /does not go with references/, 'no reference image rides along');
		await no({ look: { blind: true }, uuids: [oldId] }, /2 to 4/, 'a blind look needs candidates');
		await no({ look: { reveal: 'nope' } }, /no blind look/, 'an unknown code');
		const [one, two] = await Promise.all([shot({ strip: { seconds: 2, frames: 4 }, uuid: barId }), shot({ look: true, uuid: oldId })]);
		h.check([one, two].filter((r) => images(r).length).length >= 1 && [one, two].every((r) => images(r).length || /being drawn/.test(String(json(r)?.error))), '4. two at once: one is drawn, the other waits or is told so');
		const capped = await shot({ strip: { seconds: 0.2, frames: 999 }, uuid: barId, size: 99999 });
		h.check(facts(capped)?.strip.times.length <= 12 && images(capped)[0].data.length < 4e6, '4. at most 12 pictures and 4 MB (' + facts(capped)?.strip.times.length + ', ' + images(capped)[0].data.length + ')');
		h.check(short(await viewOf()) === short(viewBefore), '4. the person\'s own view did not move');
		const plain = await shot({ view: 'focus', uuid: newId, only: true, size: 256 });
		h.check(blue((await cellsOf(A.page, images(plain)[0], 1, 1)).cells[0]), '4. an ordinary shot afterwards is in colour: nothing was left grey');
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	await bounded(h.finish(browser), 30000);
});
