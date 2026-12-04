// Roadmap 110 (110-tour) END TO END through the agent package: a REAL MCP stdio client spawns
// `tools/agent/src/cli.js mcp <link>`, the host approves, and every result is read back on the HOST page.
// The scout's scenarios 1 and 4 on a courtyard (ground, wall, chest, fountain, tree, two lamps), each step one call:
//   1  screenshot {suggest: 3}: ranked viewpoints as data, no picture; the back of the wall is not the best view;
//      suggest with a uuid; defect 7: a camera looking away over the ground does not read "Ground (100 %)"
//   2  create_objects cameras at the suggested viewpoints with lookAt: each camera's lens faces its target
//   3  create_sequence {tour}: held shots, glides, captions with no sound, stop-n events; list_sequences shows stops
//   4  take_photo {video: {sequence}}: the tour filmed into Library/Recordings on the agent page
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/agent-tour-110.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');

const read = (page, expr) =>
	page.evaluate(
		(e) => new Promise((r) => e.split('.').reduce((o, k) => o[k], window.__tp?.test.v1).subscribe((v) => r(JSON.parse(JSON.stringify(v ?? null))))()),
		expr
	);
const clipsOnHost = async (page, uuid) => Object.values((await read(page, 'animationPreview.animations'))?.[uuid]?.clips ?? {});
const seqsOnHost = async (page) => Object.values((await read(page, 'sequences.sequences')) ?? {});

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
const json = (r) => JSON.parse(r.content.find((c) => c.type === 'text').text);
const short = (v) => JSON.stringify(v ?? null).slice(0, 300);
// a hard cap: whatever hangs, the slot is freed
const CAP_MS = 12 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-tour-110 passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
/** a promise that gives up after `ms` @param {Promise<any>} p @param {number} ms */
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);
const call = (client, name, args = {}) => client.callTool({ name, arguments: args }, undefined, { timeout: 150000 });

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');
		if (st?.joined !== true) throw new Error('the agent never joined: ' + short(st));
		const made = json(await call(B.client, 'create_objects', { objects: [
			{ kind: 'primitive', primitive: 'Box', name: 'Ground', position: [0, -0.05, 0], scale: [20, 0.1, 20] },
			{ kind: 'primitive', primitive: 'Box', name: 'Wall', position: [0, 1.5, -4], scale: [8, 3, 0.3] },
			{ kind: 'primitive', primitive: 'Box', name: 'Chest', position: [-2, 0.3, 0], scale: [0.8, 0.6, 0.5] },
			{ kind: 'primitive', primitive: 'Cylinder', name: 'Fountain', position: [0, 0.5, -1], scale: [1.6, 1, 1.6] },
			{ kind: 'primitive', primitive: 'Cylinder', name: 'Tree', position: [2.5, 1.5, -2], scale: [0.6, 3, 0.6] },
			{ kind: 'primitive', primitive: 'Box', name: 'Lamp 1', position: [-3, 1, 2], scale: [0.2, 2, 0.2] },
			{ kind: 'primitive', primitive: 'Box', name: 'Lamp 2', position: [3, 1, 2], scale: [0.2, 2, 0.2] }
		] }));
		h.check(made.created?.length === 7 && made.created.every((c) => c.uuid), 'premise: the courtyard is built: ' + short(made.created?.map((c) => c.name)));
		const chest = made.created.find((c) => c.name === 'Chest').uuid;

		console.log('\n=== 1. screenshot {suggest} ===');
		const r1 = await call(B.client, 'screenshot', { suggest: 3 });
		h.check(!r1.isError && !r1.content.some((c) => c.type === 'image'), '1. suggest answers data, no picture');
		const s1 = json(r1);
		h.check(s1.count === 32 && s1.items?.length === 3 && s1.items.every((it) => it.camera?.position?.length === 3 && it.score > 0), '1. 32 viewpoints scored, the best 3 answered: ' + short(s1.summary));
		h.check(s1.items[0].camera.position[2] > -4, '1. the back of the wall is not the best view: ' + short(s1.items[0].from));
		const seen = s1.items[0].sees.map((x) => x.name);
		h.check(['Wall', 'Chest', 'Fountain', 'Tree', 'Lamp 1', 'Lamp 2'].filter((n) => seen.includes(n)).length >= 3, '1. the best view sees the courtyard: ' + seen.join(', '));
		const s1b = json(await call(B.client, 'screenshot', { suggest: 2, uuid: chest }));
		h.check(/of Chest/.test(s1b.summary) && s1b.items?.[0]?.sees.some((x) => x.name === 'Chest'), '1. suggest with a uuid ranks views of that object: ' + short(s1b.items?.[0]?.sees));
		const away = await call(B.client, 'screenshot', { camera: { position: [0, 1.6, 9], target: [0, 1.6, 30] }, size: 256 });
		const awayText = away.content.filter((c) => c.type === 'text').map((c) => c.text).join(' ');
		h.check(!away.isError && !/Ground \(100 %\)/.test(awayText), '1. defect 7: looking away over the ground is not "Ground (100 %)": ' + (awayText.match(/In the picture[^.]*\.|Nothing of the scene[^.]*\./) ?? ['(no frame words)'])[0]);

		console.log('\n=== 2. cameras at the viewpoints, aimed with lookAt ===');
		const cams = json(await call(B.client, 'create_objects', { objects: s1.items.map((it, i) => ({ kind: 'camera', name: 'Tour cam ' + (i + 1), position: it.camera.position, lookAt: it.camera.target })) }));
		h.check(cams.created?.length === 3 && cams.created.every((c) => c.uuid), '2. three cameras made: ' + short(cams.created?.map((c) => c.name)));
		const aims = await A.page.evaluate(({ uuids, targets }) => {
			const g = window.__tp?.test.v1.objectsGroup;
			let group = null;
			g?.subscribe((v) => (group = v))();
			return uuids.map((u, i) => {
				const o = group?.getObjectByProperty('uuid', u);
				if (!o) return null;
				o.updateWorldMatrix(true, false);
				const e = o.matrixWorld.elements;
				const fwd = [-e[8], -e[9], -e[10]];
				const p = [e[12], e[13], e[14]];
				const d = targets[i].map((t, k) => t - p[k]);
				const n = Math.hypot(...d) * Math.hypot(...fwd);
				return (fwd[0] * d[0] + fwd[1] * d[1] + fwd[2] * d[2]) / n;
			});
		}, { uuids: (cams.created ?? []).map((c) => c.uuid), targets: s1.items.map((it) => it.camera.target) });
		h.check(aims.length === 3 && aims.every((c) => c !== null && c > 0.99), '2. each camera\'s lens faces its target on the host (cos ' + aims.map((c) => (c === null ? 'gone' : c.toFixed(3))).join(', ') + ')');

		console.log('\n=== 3. create_sequence {tour} ===');
		const tour = json(await call(B.client, 'create_sequence', { name: 'Courtyard tour', tour: [
			{ camera: 'Tour cam 1', caption: 'The courtyard', hold: 2, glide: 1 },
			{ camera: 'Tour cam 2', caption: 'The fountain', hold: 2, glide: 1 },
			{ camera: 'Tour cam 3', caption: 'The old wall', hold: 2 }
		] }));
		h.check(!tour.error && tour.tour?.stops?.length === 3 && tour.tour.stops[1].t === 3, '3. three stops, the second at 3 s: ' + short(tour.tour ?? tour.error));
		const doc = (await seqsOnHost(A.page)).find((d) => d.name === 'Courtyard tour');
		const camTrack = doc?.tracks.find((t) => t.kind === 'camera');
		const beatTrack = doc?.tracks.find((t) => t.kind === 'audio');
		h.check(camTrack?.items.length === 5 && camTrack.items.filter((i) => i.to).length === 2, '3. the host sequence holds 3 shots and 2 glides');
		h.check(beatTrack?.items.length === 3 && beatTrack.items.every((i) => i.caption && !i.sound), '3. one caption per stop, with no sound: ' + short(beatTrack?.items.map((i) => i.caption)));
		const listed = json(await call(B.client, 'list_sequences', { sequence: 'Courtyard tour' }));
		h.check(listed.stops?.length === 3 && listed.stops[2].caption === 'The old wall', '3. list_sequences shows the stops: ' + short(listed.stops));

		console.log('\n=== 4. take_photo {video} ===');
		// a short cut of the tour: the agent page draws in software (seconds a frame), so 18 frames prove the chain
		const cut = json(await call(B.client, 'create_sequence', { name: 'Tour teaser', tour: [
			{ camera: 'Tour cam 1', caption: 'The courtyard', hold: 0.5, glide: 0.5 },
			{ camera: 'Tour cam 2', caption: 'The fountain', hold: 0.5 }
		] }));
		h.check(!cut.error, '4. premise: the teaser sequence is made: ' + short(cut.error ?? cut.stops));
		const vArgs = { video: { sequence: 'Tour teaser', format: 'webm', fps: 12 } };
		let v = json(await call(B.client, 'take_photo', vArgs));
		// a film longer than one call's wait answers its progress; the same call again picks the render up
		let filmCalls = 1;
		for (let i = 0; i < 6 && v.filming; i++) {
			filmCalls++;
			console.log('   still filming: ' + short(v.filming) + ' debug ' + JSON.stringify(v.debug ?? null));
			v = json(await call(B.client, 'take_photo', vArgs));
		}
		h.check(!v.error && v.video?.frames > 0 && v.library?.folder === 'Recordings' && v.video.width === 854 && v.video.frames === 18, '4. the teaser is filmed into the Library (480p by default on the agent page; the tour ends at its last stop: 1.5 s = 18 frames): ' + short(v.video ?? v));
		if (v.error) console.log('   video answer: ' + short(v));
		h.check(filmCalls === 1, '4. the agent page films every frame it asks for (no 5 s draw gap): done in ' + filmCalls + ' call(s)');
	} finally {
		await bounded(B.client.close().catch(() => {}), 5000);
	}
	await bounded(h.finish(browser), 30000);
});
