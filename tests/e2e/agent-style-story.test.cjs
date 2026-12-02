// Roadmap 110 (110-style-and-story) END TO END through the agent package: a REAL MCP stdio client spawns
// `tools/agent/src/cli.js mcp <link>`, the host approves, and every result is read back on the HOST page.
// The scout's own requests, each done in one call, no workaround:
//   1  key_object {style: "snappy cartoon"} on a hop: the answer's style block (applied, notes, moves, keysAdded);
//      the host clip wears the sheet and holds keys marked as made by it
//   2  a sloppy sheet still plays: clamped / ignored fields come back as notes
//   3  list_clips {object, clip} reads each key as [t, v, ease]; list_clips {style: true} reads a style FROM an
//      example (measured, with confidence), and key_object {style: <that sheet>} puts it on another object
//   4  the person saves snappy.style.json in the Library; key_object {style: its path} wears it; style: null takes it off
//   5  create_sequence {shots: the brave mouse}: one story camera, a shot per beat with its words, the mouse's move,
//      a caption with no sound, the spiders as labelled stand-ins listed unresolved; list_sequences returns the list
//   6  edit_sequence {style} styles the story's moves (not its camera); edit_sequence {shots} again replaces exactly
//      what the last list made; style: null brings the keys back as written
// Run: e2e-slot --dev <tree> 6060 -- node tests/e2e/agent-style-story.test.cjs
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
const call = (client, name, args = {}) => client.callTool({ name, arguments: args }, undefined, { timeout: 150000 });
const json = (r) => JSON.parse(r.content.find((c) => c.type === 'text').text);
const short = (v) => JSON.stringify(v ?? null).slice(0, 260);

const CAP_MS = 12 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-style-story passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);

const SNAPPY = { format: 'tp-anim-style', version: 1, name: 'snappy cartoon', timing: { scale: 0.8 }, phases: { anticipation: { amount: 0.2, share: 0.15 }, overshoot: { amount: 0.12 }, settle: { share: 0.2, bounces: 1 } }, squash: { amount: 0.25 }, arc: { lift: 0.1 } };
const HOP = [{ t: 0, position: [0, 0.5, 0], ease: 'anticipate' }, { t: 1, position: [2, 0.5, 0], ease: 'ease-in' }, { t: 2, position: [4, 0.5, 0] }];
const STORY = {
	format: 'tp-shot-list', version: 1, title: 'The brave mouse', style: SNAPPY,
	cast: [{ id: 'mouse', from: 'find: small grey mouse', note: 'quick, never still' }, { id: 'spiders', from: 'prefab: Spider', count: 3 }],
	places: [{ id: 'gate', at: 'object: Wall' }, { id: 'yard', at: [0, 0, 4] }],
	beats: [
		{ id: 'b1', duration: 4, place: 'yard', what: 'The mouse creeps toward the gate.', camera: { shot: 'wide', on: 'mouse', move: 'slow push in' }, action: [{ who: 'mouse', do: 'move', to: 'gate', pace: 'slow' }], caption: 'Nobody had crossed the gate in years.' },
		{ id: 'b2', duration: 3, place: 'gate', what: 'Three spiders drop from the wall.', camera: { shot: 'low', on: 'spiders' }, action: [{ who: 'spiders', do: 'drop', from: 'top of gate', stagger: 0.2 }], sound: 'find: sting' }
	]
};

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		const tools = (await B.client.listTools()).tools;
		const missing = ['key_object', 'list_clips', 'create_sequence', 'edit_sequence', 'list_sequences'].filter((n) => !tools.some((t) => t.name === n));
		h.check(!missing.length, '0. the timeline tools are listed (missing: ' + missing.join(', ') + '; listed: ' + tools.map((t) => t.name).filter((n) => /seq|clip|key|file|time/.test(n)).join(', ') + ')');
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');
		if (st?.joined !== true) throw new Error('the agent never joined: ' + short(st));
		const made = json(await call(B.client, 'create_objects', { objects: [
			{ kind: 'primitive', primitive: 'Box', name: 'Hopper', position: [0, 0.5, 0] },
			{ kind: 'primitive', primitive: 'Box', name: 'Copycat', position: [0, 0.5, 2] },
			{ kind: 'primitive', primitive: 'Sphere', name: 'Small grey mouse', position: [0, 0.3, 4], scale: [0.3, 0.3, 0.3] },
			{ kind: 'primitive', primitive: 'Box', name: 'Wall', position: [0, 1, -4], scale: [6, 2, 0.3] }
		] }));
		const [hopper, copycat, mouse] = made.created.map((c) => c.uuid);
		h.check(made.created.length === 4 && made.created.every((c) => c.uuid), 'premise: four objects made: ' + short(made));

		console.log('\n=== 1. key_object {style} ===');
		const k1 = json(await call(B.client, 'key_object', { object: 'Hopper', clip: 'Hop', keys: HOP, style: SNAPPY, play: false }));
		h.check(!k1.error && k1.style?.moves === 2 && k1.style.keysAdded > 0 && k1.style.applied?.timing?.scale === 0.8, '1. the answer says what the sheet made: ' + short(k1.style));
		await h.eventually(() => clipsOnHost(A.page, hopper), (cs) => cs.some((c) => c.name === 'Hop' && c.style?.sheet?.timing?.scale === 0.8 && c.tracks.some((t) => t.keys.some((k) => k.made === 'style'))), '1. the host clip wears the sheet, with keys marked as made by it', 20000);

		console.log('\n=== 2. a sloppy sheet still plays ===');
		const k2 = json(await call(B.client, 'key_object', { object: 'Copycat', clip: 'Slide', keys: HOP, style: { timing: { scale: 50 }, phases: { overshoot: { amount: 3 }, action: { ease: 'snappy' } }, glow: 1 }, play: false }));
		const notes = (k2.style?.notes ?? []).join(' | ');
		h.check(!k2.error && /above|used 10|clamp/i.test(notes) && /snappy/.test(notes) && /glow/.test(notes), '2. clamped, defaulted and ignored, each said: ' + notes.slice(0, 240));

		console.log('\n=== 3. eases read back; a style from an example ===');
		const plain = json(await call(B.client, 'key_object', { object: 'Copycat', clip: 'Plain', keys: HOP, play: false }));
		h.check(!plain.error, 'premise: a plain hop on Copycat');
		const back = json(await call(B.client, 'list_clips', { object: 'Copycat', clip: 'Plain' }));
		const px = back.clips?.[0]?.channels?.position?.find((c) => c.channel === 'pos.x');
		h.check(px?.keys?.[0]?.[2] === 'anticipate' && px.keys[1][2] === 'ease-in', '3. list_clips reads each key as [t, v, ease]: ' + short(px?.keys));
		const measured = json(await call(B.client, 'list_clips', { object: 'Copycat', clip: 'Plain', style: true }));
		const sr = measured.clips?.[0]?.styleRead;
		h.check(!!sr?.sheet && sr.measured !== 'worn' && Array.isArray(sr.measured), '3. list_clips {style: true} measures a sheet from the plain hop: ' + short(sr));
		const wear = json(await call(B.client, 'key_object', { object: 'Hopper', clip: 'Hop', keys: [], style: sr?.sheet ?? {}, play: false }));
		h.check(!wear.error && wear.style?.moves >= 1, '3. key_object {style: the read sheet} wears it on another object: ' + short(wear.style));

		console.log('\n=== 4. a sheet in the Library, by path; off ===');
		// the person saves the sheet in the Library (the agent bridge offers no files tool; the claude.ai connector's
		// files writes the same text file)
		const saved = await A.page.evaluate(async (text) => {
			const S = window.__tp.test.v1;
			const it = await S.explorer.addItemFromBytes(new TextEncoder().encode(text).buffer, 'snappy.style.json');
			// the agent works in its own joined tab: the file reaches its Library the way it reaches any peer's
			if (it?.id) S.sharedLibrary.shareItem(it.id);
			return it?.name ?? it?.hash ?? null;
		}, JSON.stringify(SNAPPY, null, 2));
		h.check(!!saved, '4. the sheet is a .json in the Library, shared with the session: ' + short(saved));
		await new Promise((r) => setTimeout(r, 8000)); // the shared index + bytes reach the agent's tab
		const byPath = json(await call(B.client, 'key_object', { object: 'Copycat', clip: 'Plain', keys: [], style: 'Styles/snappy.style.json', play: false }));
		h.check(!byPath.error && /snappy\.style\.json$/.test(byPath.style?.from ?? '') && byPath.style.name === 'snappy cartoon', '4. worn by path: ' + short(byPath.error ? byPath : byPath.style));
		const off = json(await call(B.client, 'key_object', { object: 'Copycat', clip: 'Plain', keys: [], style: null, play: false }));
		h.check(!off.error && off.style?.off === true, '4. style: null takes it off: ' + short(off.style));
		await h.eventually(() => clipsOnHost(A.page, copycat), (cs) => { const c = cs.find((x) => x.name === 'Plain'); return !!c && !c.style && c.tracks.every((t) => t.keys.every((k) => k.made !== 'style')); }, '4. the host clip is back to its keys as keyed', 20000);

		console.log('\n=== 5. create_sequence {shots} ===');
		const seq = json(await call(B.client, 'create_sequence', { shots: STORY }));
		h.check(!seq.error && seq.created?.name === 'The brave mouse', '5. the sequence is made from the list: ' + short(seq.created));
		h.check(seq.shots?.beats?.length === 2 && /wide, push in on mouse/.test(seq.shots.beats[0].made.camera), '5. the answer says per beat what was made: ' + short(seq.shots?.beats));
		h.check((seq.shots?.unresolved ?? []).some((u) => /spiders/.test(u)), '5. the missing spiders are listed unresolved: ' + short(seq.shots?.unresolved));
		const doc = await h.eventually(() => seqsOnHost(A.page), (all) => all.some((d) => d.name === 'The brave mouse'), '5. the host has the sequence', 20000).then(async () => (await seqsOnHost(A.page)).find((d) => d.name === 'The brave mouse'));
		const shotsTrack = doc.tracks.find((t) => t.kind === 'camera');
		h.check(shotsTrack?.items?.length === 2 && shotsTrack.items[0].beat === 'b1' && /creeps/.test(shotsTrack.items[0].note), '5. a shot per beat, with its words: ' + short(shotsTrack?.items));
		const audio = doc.tracks.find((t) => t.kind === 'audio');
		h.check(audio?.items?.some((i) => i.sound === '' && /Nobody/.test(i.caption)), '5. a caption with no sound: ' + short(audio?.items));
		h.check(doc.tracks.some((t) => t.kind === 'prop' && t.target === mouse && t.path === 'position'), '5. the mouse moves');
		h.check((doc.story?.standins ?? []).length === 3, '5. three labelled stand-ins play the spiders: ' + short(doc.story));
		const full = json(await call(B.client, 'list_sequences', { sequence: 'The brave mouse' }));
		h.check(full.shots?.title === 'The brave mouse' && full.shots.beats.length === 2 && full.style?.name === 'snappy cartoon', '5. list_sequences returns the list and the sheet it wears: ' + short({ shots: full.shots?.title, style: full.style?.name }));

		console.log('\n=== 6. edit_sequence {style} / {shots} ===');
		const restyle = json(await call(B.client, 'edit_sequence', { sequence: 'The brave mouse', style: { timing: { holdFrames: 2, fps: 12 } } }));
		h.check(!restyle.error && restyle.style?.applied?.timing?.holdFrames === 2, '6. edit_sequence {style}: ' + short(restyle.style));
		const d6 = (await seqsOnHost(A.page)).find((d) => d.name === 'The brave mouse');
		const camId = d6.story.camera;
		h.check(d6.tracks.filter((t) => t.kind === 'prop' && t.target === camId).every((t) => !t.style), '6. the story camera is not styled');
		const again = json(await call(B.client, 'edit_sequence', { sequence: 'The brave mouse', shots: { ...STORY, beats: [STORY.beats[0]] } }));
		h.check(!again.error && again.shots?.beats?.length === 1, '6. the list applied again: ' + short(again.shots?.beats));
		const d7 = (await seqsOnHost(A.page)).find((d) => d.name === 'The brave mouse');
		h.check(d7.tracks.filter((t) => t.kind === 'camera').length === 1 && d7.tracks.find((t) => t.kind === 'camera').items.length === 1 && d7.story.camera === camId, '6. it replaced exactly what the last list made (one shots track, one beat, the same camera)');
		const plainSeq = json(await call(B.client, 'edit_sequence', { sequence: 'The brave mouse', style: null }));
		h.check(!plainSeq.error && plainSeq.style?.off === true, '6. style: null answers off: ' + short(plainSeq.style));
		await h.eventually(async () => (await seqsOnHost(A.page)).find((d) => d.name === 'The brave mouse'), (d) => !!d && !d.style && d.tracks.every((t) => !t.style), '6. the host sequence is back to the keys as written', 20000);
	} finally {
		await bounded(B.client.close().catch(() => {}), 5000);
	}
	await bounded(h.finish(browser), 30000);
	process.exit(2);
});
