// 107b-timeline (roadmap 107 part 2 T1 + owner 29 Nov) — THE TIMELINE AND CLIPS TOOLS through a real connector tab
// (fake relay), with a second tab in the session.
//   1. key_object keys a whole object with easing (move + fade): ONE undo step; B gets the same clip (animdata)
//   2. create_sequence builds a cutscene in one call (two shots with a glide, the crate's clip, a sound with a caption,
//      an event, a property track): ONE undo step; B holds the byte-same document; a scrub at the same moment in both
//      tabs poses the lamp and picks the shot the same way (it plays the same in a second tab)
//   3. edit_sequence (autoplay + loop, a moved shot, an added event, a removed track) is ONE undo step; undo on A takes
//      the whole edit back on B too
//   4. list_sequences / list_clips read in a READ-scoped grant; create_sequence is refused there
//   5. play_clip stops and plays the crate's clip on every peer
//   6. .tpanim: list_clips {file} reads a clip file; edit_clip trims it and re-keys a track into NEW files (the original
//      stays); assign puts it on a parts model
//   7. show_timeline: the Timeline opens on the sequence and previews it HERE only (B does not play); play: false stops
//   8. by hand: a double-click on a .tpanim with nothing selected opens the clip viewer (it used to only toast)
// Counterfactual (STATUS): on v1.86.0 the connector offers none of these tools, and the double-click only toasts.
// Run: APP_URL='https://localhost:7300/' npm run e2e -- connector-timeline
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

h.run(async () => {
	// two tabs in one headless browser. On a Mac the tabs only open a data channel with plain host candidates
	// (--disable-features=WebRtcHideLocalIpsWithMdns): pass it through E2E_CHROMIUM_EXTRA_ARGS (107b-int-1), not here.
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const pa = A.page;
	await pa.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);

	// ---------- the scene: two cameras, a crate, a lamp, a sound, a clip file ----------
	const made = await pa.evaluate(async () => {
		const S = window.__tp.test.v1;
		const list = () => {
			let g;
			S.objectsGroup.subscribe((v) => (g = v))();
			return [...g.children];
		};
		const before = new Set(list().map((o) => o.uuid));
		const make = async (cmd, name, pos) => {
			S.commandsHandler.sceneCommand(cmd);
			await new Promise((r) => setTimeout(r, 400));
			const o = list().find((x) => !before.has(x.uuid));
			before.add(o.uuid);
			o.name = name;
			o.position.set(...pos);
			o.updateMatrix();
			return o;
		};
		const cam1 = await make('/create Camera', 'Cam A', [0, 2, 8]);
		const cam2 = await make('/create Camera', 'Cam B', [6, 3, 4]);
		const crate = await make('/create box', 'Crate', [0, 1, 0]);
		const lamp = await make('/create box', 'Lamp', [3, 1, 0]);
		const rate = 8000;
		const n = 3200;
		const buf = new ArrayBuffer(44 + n * 2);
		const v = new DataView(buf);
		const w = (o, str) => {
			for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i));
		};
		w(0, 'RIFF');
		v.setUint32(4, 36 + n * 2, true);
		w(8, 'WAVE');
		w(12, 'fmt ');
		v.setUint32(16, 16, true);
		v.setUint16(20, 1, true);
		v.setUint16(22, 1, true);
		v.setUint32(24, rate, true);
		v.setUint32(28, rate * 2, true);
		v.setUint16(32, 2, true);
		v.setUint16(34, 16, true);
		w(36, 'data');
		v.setUint32(40, n * 2, true);
		for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(Math.sin((i / rate) * 2 * Math.PI * 440) * 12000), true);
		const sound = await S.explorer.addItemFromBytes(buf, 'whoosh.wav');
		// a two-node clip file: "arm" turns 90 degrees about z over one second
		const s45 = Math.SQRT1_2;
		const tp = {
			name: 'Wave',
			duration: 1,
			fps: 30,
			frames: 30,
			loop: true,
			rootMotion: 'inplace',
			nodes: [
				{ name: 'body', parent: -1, t: [0, 0, 0], r: [0, 0, 0, 1], s: [1, 1, 1] },
				{ name: 'arm', parent: 0, t: [0, 1, 0], r: [0, 0, 0, 1], s: [1, 1, 1] },
				{ name: 'hand', parent: 1, t: [0, 1, 0], r: [0, 0, 0, 1], s: [1, 1, 1] }
			],
			tracks: [{ node: 1, path: 'rotation', times: new Float32Array([0, 0.5, 1]), values: new Float32Array([0, 0, 0, 1, 0, 0, s45, s45, 0, 0, 0, 1]), interp: 'LINEAR' }],
			humanoid: null,
			sig: '',
			provenance: { tool: 'test' },
			tpExtras: true
		};
		const clip = await S.explorer.addItemFromBytes(S.tpanim.encodeTpanim(tp), 'Wave.tpanim', null, { kind: 'anim' });
		return { cam1: cam1.uuid, cam2: cam2.uuid, crate: crate.uuid, lamp: lamp.uuid, sound: sound.hash, clip: clip?.hash, clipId: clip?.id };
	});
	h.check(!!made.cam1 && !!made.crate && !!made.sound && !!made.clip, 'the scene: two cameras, a crate, a lamp, a sound and a clip file');

	await h.eventually(() => B.page.evaluate((u) => { let g; window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))(); return !!g.getObjectByProperty('uuid', u); }, made.lamp), (x) => x, 'B has the scene', 30000);

	const relay = await fakeRelay(pa);
	await installProvider(pa);
	await pa.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 30000);
	const hello = relay.frames.find((x) => x.f.type === 'hello')?.f;
	for (const t of ['list_sequences', 'create_sequence', 'edit_sequence', 'list_clips', 'play_clip', 'key_object', 'edit_clip', 'show_timeline'])
		h.check(hello?.tools?.includes(t), `the connector offers ${t}`);
	// An answer is an EVENT, so a row waits for the tab's answer frame, not for a wall-clock number. Measured (190-int):
	// a Deck local slot draws ~1.7 frames a second (software GL: 5 frames in 3 s on both pages) and every answer is paced
	// by frames there: a read 11 s, edit_clip 38 s, show_timeline {play: true} 70 s. The 60 s this helper used to allow
	// measured the slot, not the app (v1.89.0 was red on a local slot too; a pc slot answers well inside it). The wait
	// ends early only when the connector is no longer connected (then no answer can come). HANG_MS is no expectation:
	// it turns a dead tab into a FAIL row instead of the runner's kill.
	const HANG_MS = 600000;
	const answered = async (id) => {
		const t0 = Date.now();
		for (;;) {
			const a = relay.frames.find((x) => x.f.id === id && (x.f.type === 'result' || x.f.type === 'error'));
			if (a) return a.f;
			if (Date.now() - t0 > HANG_MS || (await connectorPhase(A).catch(() => null)) !== 'connected') return null;
			await new Promise((r) => setTimeout(r, 150));
		}
	};
	let seq = 0;
	const ex = async (tool, args = {}, scope = 'edit') => {
		const id = 't' + ++seq;
		relay.call(id, tool, args, scope);
		const a = await answered(id);
		return a ? (a.type === 'result' ? a.result : { error: a.error?.message ?? a.error }) : { error: 'no answer' };
	};
	const short = (x) => String(JSON.stringify(x)).slice(0, 320);
	const undoDepth = () => pa.evaluate(() => { let s; window.__tp.test.v1.history.undoStack.subscribe((v) => (s = v))(); return s.length; });
	const animOf = (page, uuid) => page.evaluate((u) => { let m; window.__tp.test.v1.animationPreview.animations.subscribe((v) => (m = v))(); const set = m[u]; return set ? JSON.stringify(Object.values(set.clips).map((c) => [c.name, c.duration, c.loop, c.tracks.map((t) => [t.channel, t.keys.map((k) => [k.t, Math.round(k.v * 1e4) / 1e4])])])) : null; }, uuid);
	// a sequence document minus the per-item merge stamps (sequenceMerge.stripStamps, mirrored), keys sorted
	const plain = (json) => {
		if (!json) return json;
		const { metaAt: _m, orderAt: _o, gone: _g, stampedAt: _s, resetAt: _r, ...d } = JSON.parse(json);
		d.tracks = (d.tracks ?? []).map(({ at: _a, ...t }) => (Array.isArray(t.items) ? { ...t, items: t.items.map(({ at: _b, ...it }) => it) } : t));
		// keys sorted: a merge writes the fields name-first, a local write id-first
		const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
		return JSON.stringify(sorted(d));
	};
	// the same document, stamps kept, keys sorted: a peer that merged a remote edit lists the fields in the merge's
	// order and the sender in its own (the merge is no longer sent back just to make the bytes agree)
	const keySorted = (json) => { if (!json) return json; const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v); return JSON.stringify(sorted(JSON.parse(json))); };
	const seqOf = (page, id) => page.evaluate((i) => { let m; window.__tp.test.v1.sequences.sequences.subscribe((v) => (m = v))(); const d = m[i]; return d ? JSON.stringify({ ...d, changedAt: 0 }) : null; }, id);

	// ---- 1. key_object ------------------------------------------------------------------------------------------
	let d0 = await undoDepth();
	const keyed = await ex('key_object', { object: 'Crate', clip: 'Slide', loop: 'once', keys: [{ t: 0, position: [0, 1, 0], opacity: 1 }, { t: 2, position: [4, 1, 0], ease: 'ease-out' }, { t: 3, opacity: 0.2 }], play: false });
	h.check(keyed?.clip === 'Slide' && keyed.duration === 3 && keyed.keyed?.includes('position') && keyed.keyed?.includes('opacity'), `key_object keys position and opacity on the whole crate (${short(keyed)})`);
	h.check((await undoDepth()) === d0 + 1, 'key_object is ONE undo step');
	const animA = await animOf(pa, made.crate);
	await h.eventually(() => animOf(B.page, made.crate), (b) => b === animA, 'B holds the same clip (animdata)', 15000);

	// ---- 2. create_sequence -------------------------------------------------------------------------------------
	d0 = await undoDepth();
	const made2 = await ex('create_sequence', {
		name: 'Intro',
		tracks: [
			{ kind: 'camera', items: [{ t: 0, dur: 2, camera: 'Cam A' }, { t: 2, dur: 3, camera: 'Cam A', to: 'Cam B', ease: 'linear' }] },
			{ kind: 'clip', items: [{ t: 1, dur: 3, object: 'Crate', clip: 'Slide' }] },
			{ kind: 'audio', items: [{ t: 0, dur: 1, sound: 'whoosh.wav', caption: 'Long ago' }] },
			{ kind: 'event', name: 'Cues', items: [{ t: 4, name: 'lights' }] },
			{ kind: 'property', object: 'Lamp', path: 'position.y', keys: [{ t: 0, v: 1, ease: 'linear' }, { t: 4, v: 3 }] }
		]
	});
	const sid = made2?.created?.id;
	h.check(!!sid && made2.created.duration === 10 && made2.tracks?.length === 5, `create_sequence builds the cutscene in one call (${short(made2)})`);
	h.check((await undoDepth()) === d0 + 1, 'create_sequence is ONE undo step');
	const docA = await seqOf(pa, sid);
	await h.eventually(() => seqOf(B.page, sid), (b) => b === docA, 'B holds the byte-same sequence', 15000);
	// the same moment in both tabs: the lamp at its key value, the shot half-way through the glide
	const at = async (page) => page.evaluate(({ id, lamp }) => {
		const S = window.__tp.test.v1;
		S.sequencePlayer.scrubSequence(id, 3);
		let g;
		S.objectsGroup.subscribe((v) => (g = v))();
		const y = g.getObjectByProperty('uuid', lamp).position.y;
		const dbg = S.sequencePlayer.sequencePlayerDebug?.() ?? {};
		S.sequencePlayer.releaseScrub?.();
		return { y: Math.round(y * 1000) / 1000, preview: dbg.preview ?? null, blend: dbg.blend !== undefined && dbg.blend !== null ? Math.round(dbg.blend * 100) / 100 : null };
	}, { id: sid, lamp: made.lamp });
	const sa = await at(pa);
	const sb = await at(B.page);
	h.check(Math.abs(sa.y - 2.5) < 0.01 && sa.preview === made.cam1 && Math.abs(sa.blend - 0.33) < 0.02 && JSON.stringify(sa) === JSON.stringify(sb), `a scrub to 3 s poses the lamp and picks the shot the same in both tabs (A ${short(sa)}, B ${short(sb)})`);

	// ---- 3. edit_sequence ---------------------------------------------------------------------------------------
	const full = await ex('list_sequences', { sequence: 'Intro' }, 'read');
	const shot2 = full?.tracks?.[0]?.items?.[1]?.id;
	const cues = full?.tracks?.find((t) => t.name === 'Cues')?.id;
	const audioTrack = full?.tracks?.find((t) => t.kind === 'audio')?.id;
	h.check(full?.tracks?.[0]?.items?.[1]?.toName === 'Cam B' && full.tracks[2].items[0].caption === 'Long ago', `list_sequences {sequence} reads it in full with names (${short(full?.tracks?.[0])})`);
	// count the 'seq' sends of each tab (a wrapped peer.send): one edit on A = one send from A and none back from B
	const countSeq = (pg) => pg.evaluate(() => { let p; window.__tp.test.v1.peers.subscribe((v) => (p = v))(); if (!p.__seqSent) { p.__seqSent = 0; const o = p.send.bind(p); p.send = (m) => { if (m?.type === 'seq') p.__seqSent++; return o(m); }; } p.__seqSent = 0; });
	await countSeq(pa); await countSeq(B.page);
	d0 = await undoDepth();
	const edited = await ex('edit_sequence', { sequence: 'Intro', set: { autoplay: true, loop: true }, change: [{ id: shot2, dur: 4 }], add: [{ track: cues, items: [{ t: 6, name: 'door' }] }], remove: [audioTrack] });
	h.check(edited?.edited?.autoplay === true && edited.edited.loop === true && edited.removed?.[0] === audioTrack, `edit_sequence sets, changes, adds and removes (${short(edited)})`);
	h.check((await undoDepth()) === d0 + 1, 'edit_sequence is ONE undo step');
	const editedA = await seqOf(pa, sid);
	await h.eventually(() => seqOf(B.page, sid), (b) => keySorted(b) === keySorted(editedA), 'B holds the edited sequence', 15000);
	await pa.waitForTimeout(1500);
	const sent = async (pg) => pg.evaluate(() => { let p; window.__tp.test.v1.peers.subscribe((v) => (p = v))(); return p.__seqSent; });
	const [sentA, sentB] = [await sent(pa), await sent(B.page)];
	h.check(sentA >= 1 && sentB === 0, `one remote edit is sent once: A sent ${sentA} seq, B sent ${sentB} back (0 wanted)`);
	await pa.evaluate(() => window.__tp.test.v1.history.undo());
	// Where sequences merge per item (77), undo is a DELTA written with fresh stamps (`at`, `metaAt`,
	// `orderAt`, `gone`, `stampedAt`): the undone document has the old CONTENT, never the old bytes.
	// So: content as before the edit (stamps stripped, as a save and the scene signature see it),
	// and A and B the same document (stamps included, key order aside).
	const undoneA = await seqOf(pa, sid);
	await h.eventually(async () => { const b = await seqOf(B.page, sid); return { b, same: keySorted(b) === keySorted(await seqOf(pa, sid)) }; }, (r) => r.same && plain(r.b) === plain(docA) && plain(undoneA) === plain(docA), 'one undo on A takes the whole edit back, on B too', 15000);
	await pa.evaluate(() => window.__tp.test.v1.history.redo());

	// ---- 4. read scope ------------------------------------------------------------------------------------------
	const ls = await ex('list_sequences', {}, 'read');
	h.check(ls?.sequences?.length === 1 && ls.sequences[0].name === 'Intro' && ls.sequences[0].autoplay === true, `list_sequences reads under a read grant (${short(ls)})`);
	const lc = await ex('list_clips', { object: 'Crate' }, 'read');
	h.check(lc?.clips?.some((c) => c.clip === 'Slide' && c.kind === 'keys'), `list_clips reads the crate's clips (${short(lc)})`);
	const refused = await ex('create_sequence', { name: 'Nope' }, 'read');
	h.check(!!refused?.error, `create_sequence is refused under a read grant (${short(refused)})`);

	// ---- 5. play_clip -------------------------------------------------------------------------------------------
	const playing = (page) => page.evaluate((u) => { let m; window.__tp.test.v1.animationPreview.playback.subscribe((v) => (m = v))(); return !!m[u]?.playing; }, made.crate);
	const pl = await ex('play_clip', { object: 'Crate', clip: 'Slide' });
	h.check(pl?.state === 'play' && pl.kind === 'keys', `play_clip plays the crate's clip (${short(pl)})`);
	await h.eventually(() => playing(B.page), (x) => x === true, 'B plays it too', 10000);
	await ex('play_clip', { object: 'Crate', state: 'stop' });
	await h.eventually(() => playing(B.page), (x) => x === false, 'and stop reaches B', 10000);

	// ---- 6. .tpanim ---------------------------------------------------------------------------------------------
	const view = await ex('list_clips', { file: 'Wave', track: 0 }, 'read');
	h.check(view?.clip === 'Wave' && view.tracks?.[0]?.node === 'arm' && view.tracks[0].property === 'rotation' && Math.abs(view.keys?.keys?.[1]?.[1]?.[2] - 90) < 0.5, `list_clips {file} reads the clip file and a track in degrees (${short(view)})`);
	const names = () => pa.evaluate(() => { let it; window.__tp.test.v1.explorer.explorerItems.subscribe((v) => (it = v))(); return it.filter((i) => i.kind === 'anim').map((i) => i.name).sort(); });
	const tr = await ex('edit_clip', { op: 'trim', file: 'Wave', from: 0, to: 0.5 });
	h.check(tr?.wrote?.[0] === 'Wave (trim).tpanim', `edit_clip trims a Library file into a new one (${short(tr)})`);
	const rk = await ex('edit_clip', { op: 'keys', file: 'Wave', track: 0, keys: [[0, [0, 0, 0]], [1, [0, 0, 45]], [2, [0, 0, 0]]] });
	h.check(rk?.wrote?.[0] === 'Wave (edit).tpanim', `edit_clip re-keys a track into a new file (${short(rk)})`);
	const after = await names();
	h.check(after.includes('Wave.tpanim') && after.includes('Wave (trim).tpanim') && after.includes('Wave (edit).tpanim'), `the original stays beside the new files (${after.join(', ')})`);
	const rv = await ex('list_clips', { file: 'Wave (edit)' }, 'read');
	h.check(Math.abs(rv?.duration - 2) < 0.01 && rv.tracks?.[0]?.keys === 3, `the re-keyed file is 2 s with three keys (${short(rv)})`);

	// ---- 7. show_timeline ---------------------------------------------------------------------------------------
	await pa.evaluate(() => { const s = window.__tp.test.v1; s.showGrants.setAlways('panel', true, 'Claude'); s.showGrants.setAlways('camera', true, 'Claude'); s.showTool.showToolResetForTest(); });
	const op = await ex('show_timeline', { sequence: 'Intro', play: true });
	h.check(op?.shown === 'Timeline' && op.previewing === true && op.lookingThroughShots === true, `show_timeline opens the Timeline and previews it here (${short(op)})`);
	const prev = (page) => page.evaluate((i) => { let m; window.__tp.test.v1.sequencePlayer.seqTransport.subscribe((v) => (m = v))(); return !!m[i]?.playing; }, sid);
	const act = await pa.evaluate(() => { let a; window.__tp.test.v1.sequences.activeSequence.subscribe((v) => (a = v))(); return a; });
	h.check(act === sid && (await prev(pa)) === true, 'the Timeline shows Intro and the preview runs in A');
	h.check((await prev(B.page)) === false, 'and B does not play it (a preview is local)');
	const st = await ex('show_timeline', { sequence: 'Intro', play: false });
	h.check(st?.previewing === false && (await prev(pa)) === false, `play: false stops the preview (${short(st)})`);

	// ---- 8. by hand: the clip viewer ----------------------------------------------------------------------------
	await pa.evaluate(() => window.__tp.test.v1.selectedObjects.set([]));
	await pa.evaluate((id) => {
		const S = window.__tp.test.v1;
		S.fileWindows?.openFilePreview?.({ title: 'Wave.tpanim', kind: 'anim', itemId: id, name: 'Wave.tpanim' });
	}, made.clipId);
	await pa.locator('#clip-file-viewer canvas').waitFor({ state: 'visible', timeout: 15000 });
	const factsText = await pa.locator('#clip-file-facts').innerText();
	h.check(/1\.00 s/.test(factsText) && /30 fps/.test(factsText) && /skeleton, 3 bones/.test(factsText), `the clip viewer shows its facts (${factsText.replace(/\s+/g, ' ')})`);
	await pa.locator('#clip-file-loop').click();
	// the same rule by hand: the row waits for the file to be in the Explorer (the write's own event), not for 10 s of a slot's clock
	await h.eventually(names, (n) => n.includes('Wave (loop).tpanim'), 'Loop it writes a new file', HANG_MS);
	await h.finish?.(browser);
});
