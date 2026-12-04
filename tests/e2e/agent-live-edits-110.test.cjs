// Roadmap 110 (110-live-edits): an edit that PLAYS OVER TIME in the person's tab, at the speed they say (pause, slower,
// faster, step, skip), and the SOFT MOVE (transform {falloff}). Part 1 runs through a REAL connector tab (the person's
// tab, the fake relay of connectorFake.cjs), where a play is seen: the canvas moves while the real mesh already holds
// the end shape. Part 2 runs the scout's request through the AGENT PACKAGE (a real MCP stdio client spawns
// tools/agent/src/cli.js mcp <link>): one call, done; there the play runs in the agent's own page and the answer says so.
//   1  the scout's call (section 9 scenario 3): a soft nose pull + a soft pinch, played over 8 s: the answer, the real
//      mesh at the end shape at once, the bar, the canvas moving between two moments
//   2  "pause" from the AI holds the picture; the person's Slower / Play / Skip on the bar; the bar leaves when done
//   3  step mode: nothing moves until a Step (the AI's word, then the person's button)
//   4  undo_last in the middle of a play: the play ends and the mesh is back (one undo step for the whole call)
//   5  the agent package: edit_mesh lists play + falloff; the scout's request is one call; the host has the end shape
//   4b 1.92 int (#820 L3, device-lab-192): a capture taken MID-PLAY in the person's tab (the scene thumbnail
//      sessions.viewportThumbnail, and the AI screenshot through the connector) draws the END shape, never the tween:
//      it equals the same capture after the play is skipped to its end and differs from the start shape's; the ROOM
//      thumbnail (cloudApi.captureThumbnail, room heartbeats + publish) too (device-lab-192 r1920-01 r2)
//   5b the same for the agent package's screenshot (the play runs in the agent's page, the picture is taken there)
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/agent-live-edits-110.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');
const short = (v) => JSON.stringify(v ?? null).slice(0, 260);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CAP_MS = 15 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-live-edits-110 passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);

/** a mesh's bounds as the page holds it (the REAL geometry: what saves, syncs and undoes) @param {any} page @param {string} uuid */
const mesh = (page, uuid) =>
	page.evaluate((u) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o?.geometry) return null;
		o.geometry.computeBoundingBox();
		const b = o.geometry.boundingBox;
		const r = (n) => Math.round(n * 1000) / 1000 || 0;
		return { min: b.min.toArray().map(r), max: b.max.toArray().map(r) };
	}, uuid);
/** the person's play bar: its words and speed, or null when it is gone @param {any} page */
const bar = (page) =>
	page.evaluate(() => {
		const b = document.querySelector('#edit-play-bar');
		if (!b) return null;
		return { words: b.querySelector('.ep-words')?.textContent ?? '', speed: b.querySelector('.ep-speed')?.textContent ?? '', toggle: document.querySelector('#edit-play-toggle')?.textContent ?? '' };
	});

/** the image of a tool answer (connector result or MCP content), as a data URL @param {any} r */
const shotUrl = (r) => {
	let img = null;
	const walk = (/** @type {any} */ o) => {
		if (img || !o) return;
		if (typeof o === 'object' && typeof o.data === 'string' && /^image\//.test(o.mimeType ?? '')) img = 'data:' + o.mimeType + ';base64,' + o.data;
		else if (typeof o === 'object') for (const v of Object.values(o)) walk(v);
	};
	walk(r);
	return img;
};
/** how many pixels of two pictures (data URLs) differ by more than a codec's noise @param {any} page @param {string|null} a @param {string|null} b */
const shotDelta = (page, a, b) =>
	page.evaluate(
		async ({ a, b }) => {
			if (!a || !b) return { error: 'no picture', changed: -1, total: 0 };
			const read = async (u) => {
				const img = new Image();
				await new Promise((res, rej) => {
					img.onload = res;
					img.onerror = rej;
					img.src = u;
				});
				const c = document.createElement('canvas');
				c.width = img.naturalWidth;
				c.height = img.naturalHeight;
				const x = c.getContext('2d', { willReadFrequently: true });
				x.drawImage(img, 0, 0);
				return x.getImageData(0, 0, c.width, c.height);
			};
			const A = await read(a);
			const B = await read(b);
			if (A.width !== B.width || A.height !== B.height) return { error: 'size ' + A.width + 'x' + A.height + ' vs ' + B.width + 'x' + B.height, changed: -1, total: 0 };
			let changed = 0;
			for (let i = 0; i < A.data.length; i += 4) if (Math.abs(A.data[i] - B.data[i]) + Math.abs(A.data[i + 1] - B.data[i + 1]) + Math.abs(A.data[i + 2] - B.data[i + 2]) > 24) changed++;
			return { changed, total: A.data.length / 4 };
		},
		{ a, b }
	);
/** the live-edit player's own counters in a page (frames drawn with a tween, the plays) @param {any} page */
const playDebug = (page) => page.evaluate(async () => (await import('/src/lib/ai/editPlayer.js')).editPlayDebug());
/** the scene thumbnail a save takes (sessions.viewportThumbnail), at the canvas's own size so the head is not a few pixels @param {any} page */
const thumbnail = (page) => page.evaluate(async () => (await import('/src/lib/sessions.js')).viewportThumbnail(4096));
/** the ROOM thumbnail (cloudApi.captureThumbnail: room heartbeats + publish) as a data URL, at the canvas's own size @param {any} page */
const roomThumb = (page) =>
	page.evaluate(async () => {
		const blob = await (await import('/src/lib/cloudPlugin.js')).makeCloudApi().captureThumbnail(4096);
		if (!blob) return null;
		return await new Promise((res) => {
			const fr = new FileReader();
			fr.onload = () => res(fr.result);
			fr.readAsDataURL(blob);
		});
	});
/** a fixed free camera on the head, so the start, mid-play and end pictures share one framing */
const SHOT_CAM = { position: [1.4, 1.5, 2.6], target: [0, 1, 0.5] };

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
const mcpCall = (client, name, args = {}) => client.callTool({ name, arguments: args }, undefined, { timeout: 150000 });
const json = (r) => JSON.parse(r.content.find((c) => c.type === 'text').text);

/** the scout's nose: the front vertices of a 0.8 m head, pulled out softly, then pinched softly (two steps) */
// the box reaches past where the nose ends up, so a later call picks the (moved) tip again
const NOSE = { mode: 'vertices', box: { min: [-0.1, -0.1, 0.7], max: [0.1, 0.1, 2] } };
const noseOps = (d = 0.35) => [
	{ op: 'transform', offset: [0, 0, d], falloff: { radius: 0.45, connected: true } },
	{ op: 'transform', scale: [0.6, 0.6, 1], falloff: { radius: 0.3, connected: true } }
];

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'person');
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page, undefined, {
		connection: { id: 'L1', client: 'Claude', app: 'Claude', account: 'ann' },
		connections: [{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'] }]
	});
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'premise: the connector is connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}, timeout = 90000) => {
		const id = 's' + ++seq;
		relay.call(id, tool, args, 'edit', 'g_1');
		const a = await relay.answer(id, timeout);
		if (a?.type === 'error') return { error: String(a.error?.message ?? ''), refused: a.error?.code === 'refused', code: a.error?.code };
		return a?.result ?? a;
	};
	await page.evaluate(async () => {
		await window.__tp.test.v1.faceEdit?.loadKernelOps?.();
	});

	const made = await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Sphere', params: [0.8], name: 'Head', position: [0, 1, 0] }] });
	const headId = made?.created?.[0]?.uuid;
	h.check(!!headId, 'premise: a 0.8 m head: ' + short(made).slice(0, 120));
	const head0 = await mesh(page, headId);
	h.check(head0?.max?.[2] === 0.8, 'premise: the head\'s front is at 0.8 m (' + short(head0) + ')');
	// a chrome-free square on the head (the nose comes toward the camera and grows in the picture)
	await page.mouse.move(5, 400);
	const clip = await h.centeredClip(A, [0, 1, 0.4], 320);
	const frame = () => h.grabFrame(A, clip);

	console.log('\n=== 1. the scout\'s call, section 9 scenario 3: "deform the nose ... see the positions transition" ===');
	const before = await frame();
	const r1 = await call('edit_mesh', { object: headId, play: { seconds: 8 }, select: NOSE, ops: noseOps() });
	h.check(r1?.updated?.[0]?.ok === true && r1.updated[0].ops.every((o) => o.soft > 0), '1. one call: both ops ran as soft moves (' + short(r1?.updated?.[0]?.ops) + ')');
	h.check(r1?.play?.state === 'playing' && r1.play.steps === 2 && r1.play.seconds === 8 && r1.play.where === undefined, '1. the answer: playing, 2 steps over 8 s, in the person\'s tab (' + short(r1?.play) + ')');
	const real1 = await mesh(page, headId);
	h.check(real1?.max?.[2] > 1.0, '1. the REAL mesh is the end shape at once (front at ' + real1?.max?.[2] + ' m): saves, peers and undo see it');
	const b1 = await bar(page);
	h.check(/^Head: step 1 of 2, transform \(soft\)/.test(b1?.words ?? '') && b1?.speed === 'x1', '1. the person\'s bar names the mesh, the step and the speed (' + short(b1) + ')');
	await sleep(1200);
	const t1 = await frame();
	await sleep(2000);
	const t2 = await frame();
	const moving = await h.frameDelta(page, t1, t2);
	h.check(moving.changed > 200, '1. the canvas MOVES between two moments of the play (' + moving.changed + ' pixels changed)');
	const fromStart = await h.frameDelta(page, before, t1);
	h.check(fromStart.changed > 0, '1. and it is already off the start shape (' + fromStart.changed + ')');

	console.log('\n=== 2. pause (the AI), Slower / Play / jump to the end (the person) ===');
	const r2 = await call('edit_mesh', { object: headId, play: 'pause' });
	h.check(r2?.play?.state === 'paused', '2. play: "pause" answers paused (' + short(r2?.play) + ')');
	await sleep(300);
	const p1 = await frame();
	await sleep(900);
	const p2 = await frame();
	const still = await h.frameDelta(page, p1, p2);
	h.check(still.changed < 40, '2. paused: the picture holds (' + still.changed + ' pixels changed in 0.9 s)');
	h.check(/\(paused\)/.test((await bar(page))?.words ?? '') && (await bar(page))?.toggle === 'Play', '2. the bar says paused and offers Play');
	await page.locator('#edit-play-slower').click();
	await h.eventually(() => bar(page), (b) => b?.speed === 'x0.5', '2. the person\'s Slower: x0.5', 5000);
	await page.locator('#edit-play-toggle').click();
	await h.eventually(() => bar(page), (b) => b?.toggle === 'Pause' && !/paused/.test(b.words), '2. the person\'s Play: playing again', 5000);
	await page.locator('#edit-play-skip').click();
	await h.eventually(() => bar(page), (b) => /done/.test(b?.words ?? ''), '2. the person\'s Skip: done', 5000);
	await h.eventually(() => bar(page), (b) => b === null, '2. the bar leaves when the play is done', 8000);
	const endShot = await frame();
	await sleep(500);
	h.check((await h.frameDelta(page, endShot, await frame())).changed < 40, '2. after the play the picture rests on the end shape');

	console.log('\n=== 3. step mode: nothing moves until a Step ===');
	const r3 = await call('edit_mesh', { object: headId, play: { seconds: 2, step: true }, select: NOSE, ops: noseOps(-0.15) });
	h.check(r3?.play?.state === 'waiting for step' && r3.play.steps === 2, '3. play {step: true} waits (' + short(r3?.play ?? r3) + ')');
	const s1 = await frame();
	await sleep(1200);
	h.check((await h.frameDelta(page, s1, await frame())).changed < 40, '3. waiting: nothing moves');
	const r3b = await call('edit_mesh', { object: headId, play: 'step' });
	h.check(r3b?.play?.state === 'playing', '3. the AI\'s Step plays one step (' + short(r3b?.play) + ')');
	await h.eventually(() => bar(page), (b) => /step 2 of 2.*waiting for step/.test(b?.words ?? ''), '3. ...then waits at the next one', 8000);
	h.check((await h.frameDelta(page, s1, await frame())).changed > 200, '3. and the picture moved by that step');
	await page.locator('#edit-play-step').click();
	await h.eventually(() => bar(page), (b) => b === null || /done/.test(b.words), '3. the person\'s Step plays the last one: done', 8000);

	console.log('\n=== 4. undo_last in the middle of a play ===');
	const mid0 = await mesh(page, headId);
	const r4 = await call('edit_mesh', { object: headId, play: { seconds: 30 }, select: NOSE, ops: noseOps(0.2) });
	h.check(r4?.play?.state === 'playing', '4. a 30 s play starts');
	await sleep(800);
	const u = await call('undo_last', {});
	h.check(!u?.error, '4. undo_last answers (' + short(u).slice(0, 120) + ')');
	await h.eventually(() => bar(page), (b) => b === null, '4. the play ends at the undo (the bar leaves)', 8000);
	const back = await mesh(page, headId);
	h.check(JSON.stringify(back) === JSON.stringify(mid0), '4. ONE undo step took the whole played call back (' + short(back) + ' = ' + short(mid0) + ')');

	console.log('\n=== 4b. a capture mid-play draws the end shape, not the tween (#820 L3: thumbnail + the AI screenshot) ===');
	await h.eventually(() => playDebug(page), (d) => d.plays.length === 0, 'premise: no play is running', 8000);
	const aiShot = async () => {
		const r = await call('screenshot', { camera: SHOT_CAM, aspect: '1:1', size: 512 });
		return { url: shotUrl(r), note: String(r?.note ?? '') };
	};
	const startThumb = await thumbnail(page);
	const startRoom = await roomThumb(page);
	const startPic = await aiShot();
	h.check(!!startThumb && !!startPic.url, 'premise: a start-shape thumbnail and AI screenshot (' + !!startThumb + ', ' + !!startPic.url + ')');
	const r6 = await call('edit_mesh', { object: headId, play: { seconds: 30 }, select: NOSE, ops: noseOps(0.3) });
	h.check(r6?.play?.state === 'playing', '4b. a 30 s play starts (' + short(r6?.play) + ')');
	await sleep(3500);
	const d0 = await playDebug(page);
	await sleep(1000);
	const d1 = await playDebug(page);
	h.check(d1.plays[0]?.state === 'playing' && d1.drawn > d0.drawn, '4b. mid-play: playing, and the live view draws the tween (' + d0.drawn + ' -> ' + d1.drawn + ' frames, t ' + d1.plays[0]?.t + ')');
	const midThumb = await thumbnail(page);
	const midRoom = await roomThumb(page);
	const midPic = await aiShot();
	const d2 = await playDebug(page);
	h.check(d2.plays[0]?.state === 'playing' && !d2.plays[0]?.done, '4b. both captures were taken mid-play (still playing after them: ' + short(d2.plays[0]) + ')');
	const rSkip = await call('edit_mesh', { object: headId, play: 'skip' });
	h.check(/done|none/.test(String(rSkip?.play?.state)), '4b. play: "skip" ends it (' + short(rSkip?.play) + ')');
	await h.eventually(() => bar(page), (b) => b === null, '4b. the bar leaves after the skip', 8000);
	await sleep(500);
	const endThumb = await thumbnail(page);
	const endRoom = await roomThumb(page);
	const endPic = await aiShot();
	const tMid = await shotDelta(page, midThumb, endThumb);
	const tStart = await shotDelta(page, startThumb, endThumb);
	h.check(tStart.changed > 120, '4b. counterfactual: the start shape\'s thumbnail differs from the end shape\'s (' + tStart.changed + ' of ' + tStart.total + ' pixels)');
	h.check(tMid.changed >= 0 && tMid.changed < 40, '4b. the thumbnail taken MID-PLAY is the end shape (' + tMid.changed + ' pixels differ from the end shape\'s, ' + short(tMid) + ')');
	// device-lab-192 r1920-01 r2: the room thumbnail (room heartbeats, publish) is a capture too (a JPEG: codec noise)
	const rMid = await shotDelta(page, midRoom, endRoom);
	const rStart = await shotDelta(page, startRoom, endRoom);
	h.check(rStart.changed > 120, '4b. counterfactual: the start shape\'s room thumbnail differs from the end shape\'s (' + rStart.changed + ' of ' + rStart.total + ' pixels)');
	h.check(rMid.changed >= 0 && rMid.changed < 40, '4b. the ROOM thumbnail taken MID-PLAY is the end shape (' + rMid.changed + ' pixels differ, ' + short(rMid) + ')');
	const sMid = await shotDelta(page, midPic.url, endPic.url);
	const sStart = await shotDelta(page, startPic.url, endPic.url);
	h.check(!/live canvas/.test(midPic.note), '4b. premise: the AI screenshot is the clean frame, not the live canvas (' + midPic.note.slice(0, 80) + ')');
	h.check(sStart.changed > 300, '4b. counterfactual: the start shape\'s AI screenshot differs from the end shape\'s (' + sStart.changed + ' of ' + sStart.total + ' pixels)');
	h.check(sMid.changed >= 0 && sMid.changed < 60, '4b. the AI screenshot taken MID-PLAY is the end shape (' + sMid.changed + ' pixels differ, ' + short(sMid) + ')');

	console.log('\n=== 5. the agent package: the scout\'s request in one call ===');
	const C = await h.setupPage(browser, 'host');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + C.id], () => changed++);
	try {
		await h.approveButton(C.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'premise: the host tools arrived (tools/list_changed)', 60000);
		const tool = (await B.client.listTools()).tools.find((t) => t.name === 'edit_mesh');
		h.check(!!tool?.inputSchema?.properties?.play && !!tool?.inputSchema?.properties?.ops?.items?.properties?.falloff, '5. the agent package lists edit_mesh with play and ops[].falloff');
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await mcpCall(B.client, 'status'));
			if (!(st.joined && !st.loading)) await sleep(1000);
		}
		h.check(st?.joined === true, 'premise: the agent joined');
		const madeC = json(await mcpCall(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Sphere', params: [0.8], name: 'Head', position: [0, 1, 0] }] }));
		const cId = madeC.created?.[0]?.uuid;
		await h.eventually(() => mesh(C.page, cId), (m) => m?.max?.[2] === 0.8, 'premise: the host has the head', 20000);
		const r5 = json(await mcpCall(B.client, 'edit_mesh', { object: cId, play: { seconds: 4, speed: 0.5 }, select: NOSE, ops: noseOps() }));
		h.check(r5?.updated?.[0]?.ok === true && r5.updated[0].ops.every((o) => o.soft > 0), '5. one call, no workaround: the nose is pulled and pinched softly (' + short(r5?.updated?.[0]?.ops) + ')');
		h.check(r5?.play?.steps === 2 && r5.play.speed === 0.5 && /agent page/.test(String(r5.play.where)), '5. the answer says the play ran in the agent\'s page and the person gets the end shape (' + short(r5?.play) + ')');
		await h.eventually(() => mesh(C.page, cId), (m) => m?.max?.[2] > 1.0, '5. the end shape landed on the host', 20000);
		const r5b = json(await mcpCall(B.client, 'edit_mesh', { object: cId, play: 'slower' }));
		h.check(r5b?.play?.speed === 0.25 || r5b?.play?.state === 'done' || r5b?.play?.state === 'none', '5. a steering word answers through the package (' + short(r5b?.play) + ')');

		console.log('\n=== 5b. the agent package: its screenshot mid-play draws the end shape (#820 L3) ===');
		const r6s = json(await mcpCall(B.client, 'edit_mesh', { object: cId, play: 'skip' }));
		h.check(!/playing|paused|waiting/.test(String(r6s?.play?.state)), 'premise: the earlier play is skipped to its end (' + short(r6s?.play ?? r6s) + ')');
		await sleep(800);
		const agentShot = async () => {
			const r = await mcpCall(B.client, 'screenshot', { camera: SHOT_CAM, aspect: '1:1', size: 512 });
			const note = (r?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join(' ');
			return { url: shotUrl(r), note };
		};
		const aStart = await agentShot();
		const r7 = json(await mcpCall(B.client, 'edit_mesh', { object: cId, play: { seconds: 30 }, select: NOSE, ops: noseOps(0.3) }));
		h.check(r7?.play?.state === 'playing' && /agent page/.test(String(r7.play.where)), '5b. a 30 s play starts in the agent\'s page (' + short(r7?.play) + ')');
		await sleep(4500);
		const aMid = await agentShot();
		const r7p = json(await mcpCall(B.client, 'edit_mesh', { object: cId, play: 'pause' }));
		h.check(r7p?.play?.state === 'paused', '5b. the screenshot was taken mid-play (a pause after it answers paused: ' + short(r7p?.play) + ')');
		const r7s = json(await mcpCall(B.client, 'edit_mesh', { object: cId, play: 'skip' }));
		h.check(/done|none/.test(String(r7s?.play?.state)), '5b. play: "skip" ends it (' + short(r7s?.play) + ')');
		await sleep(800);
		const aEnd = await agentShot();
		h.check(!!aStart.url && !!aMid.url && !!aEnd.url && !/live canvas/.test(aMid.note), '5b. premise: three clean pictures from the package (' + aMid.note.slice(0, 80) + ')');
		const aS = await shotDelta(C.page, aStart.url, aEnd.url);
		const aM = await shotDelta(C.page, aMid.url, aEnd.url);
		h.check(aS.changed > 300, '5b. counterfactual: the start shape\'s picture differs from the end shape\'s (' + aS.changed + ' of ' + aS.total + ' pixels)');
		h.check(aM.changed >= 0 && aM.changed < 60, '5b. the package\'s screenshot taken MID-PLAY is the end shape (' + aM.changed + ' pixels differ, ' + short(aM) + ')');
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	await bounded(h.finish(browser), 30000);
	process.exit(2);
});
