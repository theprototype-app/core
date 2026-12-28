// 77 (video desk) END TO END through the agent package: a REAL MCP stdio client spawns
// `tools/agent/src/cli.js mcp <link>`, the host approves, and every result is read back on the HOST page.
// "AI can use it too" for the rebased video desk: the existing timeline tools take the new track kinds.
//   1  create_sequence with a CAPTION track (a cue with a speaker) and a TITLE track (lower third, fade in):
//      the host holds both kinds with their fields; a scrub inside the cue puts the subtitle on screen
//   2  list_sequences {sequence} reads them back in the tool's words
//   3  edit_sequence changes the cue's text and takes the title's transition off (null)
//   4  a video item naming no Library clip is refused with a reason (nothing written)
//   5  77-cut-b K4: create_sequence with a ducked music track, a dialogue track and a volume curve; list reads
//      them back; edit takes ducking (duck: false) and the curve (vol: null) off
//   6  77-cut-b K6: screenshot {mode: "photo", video} films a 2 s cut (title + one cue) with captions: 'file': 24 frames written, a
//      .vtt beside it; an unknown captions choice is refused
//   7  the same film while the HOST is in the Cinematic view: made on the agent page, the host stays in Cinematic
// Counterfactual: on 1.92.1 create_sequence refuses `kind: caption` ("track kind ...: camera, clip, audio, event or property").
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/agent-video-desk-77.test.cjs
const path = require('path');
const h = require('./helpers.cjs');

const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');
const BASE = h.URL.replace(/\/+$/, '');

const read = (page, expr) =>
	page.evaluate(
		(e) => new Promise((r) => e.split('.').reduce((o, k) => o[k], window.__tp?.test.v1).subscribe((v) => r(JSON.parse(JSON.stringify(v ?? null))))()),
		expr
	);
const seqsOnHost = async (page) => Object.values((await read(page, 'sequences.sequences')) ?? {});

const short = (v) => JSON.stringify(v ?? null).slice(0, 300);
// a hard cap: whatever hangs, the slot is freed
const CAP_MS = 12 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-video-desk-77 passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
/** a promise that gives up after `ms` @param {Promise<any>} p @param {number} ms */

h.run(async () => {
	// part 7: the Cinematic view needs WebGPU on the host page (the arguments cinematic-film-net launches with)
	const browser = await h.launch({ args: h.GPU_ARGS });
	// debugCinematicSoftware: the slot's software adapter may start Cinematic (part 7); it changes nothing before that
	const A = await h.setupPage(browser, 'host', { storage: { debugCinematicSoftware: '1' } });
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

		console.log('\n=== 1. create_sequence with captions and a title ===');
		const made = json(await call(B.client, 'create_sequence', { name: 'Desk', duration: 6, tracks: [
			{ kind: 'caption', items: [{ t: 0.5, dur: 2, text: 'Hello there', speaker: 'Ana' }] },
			{ kind: 'title', items: [{ t: 0, dur: 3, text: 'Summer', sub: 'a short film', preset: 'lower', trans: { kind: 'fade', dur: 0.4 } }] }
		] }));
		const sid = made?.created?.id;
		h.check(!!sid && !made.error, '1. create_sequence takes caption and title tracks: ' + short(made));
		const onHost = await h.eventually(async () => (await seqsOnHost(A.page)).find((s) => s.id === sid), (s) => !!s, 'the sequence on the host', 15000).then(async () => (await seqsOnHost(A.page)).find((s) => s.id === sid));
		const cap = onHost?.tracks?.find((t) => t.kind === 'caption');
		const ttl = onHost?.tracks?.find((t) => t.kind === 'title');
		h.check(cap?.items?.[0]?.text === 'Hello there' && cap.items[0].speaker === 'Ana', '1. the host holds the caption cue with its speaker: ' + short(cap?.items));
		h.check(ttl?.items?.[0]?.preset === 'lower' && ttl.items[0].sub === 'a short film' && ttl.items[0].trans?.kind === 'fade', '1. ...and the lower third with its fade in: ' + short(ttl?.items));
		const sub = await A.page.evaluate(async (id) => {
			const s = window.__tp?.test.v1;
			s.sequencePlayer.scrubSequence(id, 1);
			await new Promise((r) => setTimeout(r, 300));
			let lines;
			s.captions.subtitleLines.subscribe((v) => (lines = v))();
			s.sequencePlayer.releaseScrub();
			return JSON.parse(JSON.stringify(lines ?? []));
		}, sid).catch((e) => ({ error: String(e) }));
		h.check(Array.isArray(sub) && sub.some((l) => l.text === 'Hello there' && l.speaker === 'Ana'), '1. a scrub inside the cue puts the subtitle on screen: ' + short(sub));

		console.log('\n=== 2. list_sequences reads them back ===');
		const full = json(await call(B.client, 'list_sequences', { sequence: sid }));
		const fc = full?.tracks?.find((t) => t.kind === 'caption');
		const ft = full?.tracks?.find((t) => t.kind === 'title');
		h.check(fc?.items?.[0]?.text === 'Hello there' && !fc.note && ft?.items?.[0]?.text === 'Summer' && ft.items[0].trans?.kind === 'fade', '2. list_sequences reads the cue and the title in words: ' + short(full?.tracks));

		console.log('\n=== 3. edit_sequence ===');
		const cueId = cap?.items?.[0]?.id;
		const ttlId = ttl?.items?.[0]?.id;
		const ed = json(await call(B.client, 'edit_sequence', { sequence: sid, change: [{ id: cueId, text: 'Hi' }, { id: ttlId, trans: null }] }));
		h.check(!ed.error, '3. edit_sequence answers: ' + short(ed));
		const after = await h.eventually(async () => (await seqsOnHost(A.page)).find((s) => s.id === sid), (s) => s?.tracks?.find((t) => t.kind === 'caption')?.items?.[0]?.text === 'Hi', 'the edit on the host', 15000).then(async () => (await seqsOnHost(A.page)).find((s) => s.id === sid));
		const ac = after?.tracks?.find((t) => t.kind === 'caption')?.items?.[0];
		const at = after?.tracks?.find((t) => t.kind === 'title')?.items?.[0];
		h.check(ac?.text === 'Hi' && ac.speaker === 'Ana', '3. the cue says the new text and keeps its speaker: ' + short(ac));
		h.check(!!at && at.trans === undefined && at.text === 'Summer', '3. the title comes in on a cut now (trans: null): ' + short(at));

		console.log('\n=== 4. a clip that is not in the Library ===');
		const before = JSON.stringify(await seqsOnHost(A.page));
		const bad = await call(B.client, 'edit_sequence', { sequence: sid, add: [{ kind: 'video', items: [{ t: 0, dur: 2, clip: 'no-such-clip.mp4' }] }] });
		const badText = bad.content?.map((c) => c.text).join(' ') ?? '';
		h.check(/no video or image/.test(badText), '4. a video item naming no Library clip is refused with a reason: ' + badText.slice(0, 200));
		h.check(JSON.stringify(await seqsOnHost(A.page)) === before, '4. ...and nothing was written');

		console.log('\n=== 5. 77-cut-b K4: the mix through the timeline tools (vol curve, fades, dialogue, ducking) ===');
		const mix = json(await call(B.client, 'create_sequence', { name: 'Mix', duration: 3, tracks: [
			{ kind: 'audio', name: 'Music', duck: 0.2, items: [{ t: 0, dur: 3, caption: 'beat', trans: 'fade', fadeOut: 1, vol: [{ t: 0, v: 1 }, { t: 2, v: 0.5 }] }] },
			{ kind: 'audio', name: 'Voice', voice: true, items: [{ t: 1, dur: 1, caption: 'line' }] }
		] }));
		const mid = mix?.created?.id;
		h.check(!!mid && !mix.error, '5. create_sequence takes duck / voice tracks and a volume curve: ' + short(mix));
		const mixHost = await h.eventually(async () => (await seqsOnHost(A.page)).find((s) => s.id === mid), (s) => !!s, 'the mix on the host', 15000).then(async () => (await seqsOnHost(A.page)).find((s) => s.id === mid));
		const mus = mixHost?.tracks?.find((t) => t.name === 'Music');
		const voi = mixHost?.tracks?.find((t) => t.name === 'Voice');
		h.check(mus?.duck === 0.2 && voi?.voice === true, '5. the host holds the music ducking under the dialogue track: ' + short({ duck: mus?.duck, voice: voi?.voice }));
		const mi = mus?.items?.[0];
		h.check(Array.isArray(mi?.vol) && mi.vol.length === 2 && mi.vol[1].t === 2 && mi.vol[1].v === 0.5 && mi.fadeOut === 1 && mi.trans?.kind === 'fade', '5. ...and the music item with its volume curve, fade in and fade out: ' + short(mi));
		const mixRead = json(await call(B.client, 'list_sequences', { sequence: mid }));
		const mr = mixRead?.tracks?.find((t) => t.name === 'Music');
		h.check(mr?.duck === 0.2 && mr.items?.[0]?.vol?.length === 2 && mixRead.tracks.find((t) => t.name === 'Voice')?.voice === true, '5. list_sequences reads the mix back in words: ' + short(mr));
		const mixEd = json(await call(B.client, 'edit_sequence', { sequence: mid, change: [{ id: mus?.id, duck: false }, { id: mi?.id, vol: null }] }));
		h.check(!mixEd.error, '5. edit_sequence answers: ' + short(mixEd));
		const mixAfter = await h.eventually(async () => (await seqsOnHost(A.page)).find((s) => s.id === mid), (s) => s?.tracks?.find((t) => t.name === 'Music')?.duck === false, 'the mix edit on the host', 15000).then(async () => (await seqsOnHost(A.page)).find((s) => s.id === mid));
		const ma = mixAfter?.tracks?.find((t) => t.name === 'Music');
		h.check(ma?.duck === false && ma.items?.[0] && !('vol' in ma.items[0]) && ma.items[0].fadeOut === 1, '5. duck off and vol: null take ducking and the curve off (the fade stays): ' + short(ma));

		console.log('\n=== 6. 77-cut-b K6: the cut filmed with its captions as a .vtt beside it ===');
		const subs = json(await call(B.client, 'create_sequence', { name: 'Subs', duration: 2, tracks: [
			{ kind: 'caption', items: [{ t: 0.5, dur: 1, text: 'In sync', speaker: 'Ana' }] },
			{ kind: 'title', items: [{ t: 0, dur: 2, text: 'Teaser', preset: 'title' }] }
		] }));
		h.check(!subs.error, '6. premise: a 2 s cut with a title and one cue: ' + short(subs.error ?? subs.created));
		const vArgs = { mode: 'photo', video: { sequence: 'Subs', format: 'webm', fps: 12, captions: 'file' } };
		let v = json(await call(B.client, 'screenshot', vArgs));
		for (let i = 0; i < 6 && v.filming; i++) {
			console.log('   still filming: ' + short(v.filming));
			v = json(await call(B.client, 'screenshot', vArgs));
		}
		h.check(!v.error && v.video?.frames === 24 && v.video.written === 24, '6. frame count exact: 2 s at 12 fps = 24 frames written: ' + short(v.video ?? v));
		h.check(v.captionsFile?.cues === 1 && /\.vtt$/.test(v.captionsFile.name), '6. a .vtt captions file is written beside the video: ' + short(v.captionsFile ?? v));
		const bad6 = json(await call(B.client, 'screenshot', { mode: 'photo', video: { sequence: 'Subs', captions: 'sometimes' } }));
		h.check(/burn, file/.test(String(bad6?.error ?? '')), '6. an unknown captions choice is refused with the choices: ' + short(bad6));

		console.log('\n=== 7. the host in the Cinematic view ===');
		const cine = () => A.page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug?.() ?? null).catch(() => null);
		await A.page.evaluate(() => window.__tp.test.v1.cinematicState.setCinematic(true));
		await h.eventually(cine, (d) => !!d && d.frames?.n > 3, '7. premise: the host draws the Cinematic view', 90000);
		const drawn = (await cine())?.frames?.n ?? 0;
		const cArgs = { mode: 'photo', video: { sequence: 'Subs', format: 'webm', fps: 12, captions: 'none', name: 'cine-host' } };
		let c = json(await call(B.client, 'screenshot', cArgs));
		for (let i = 0; i < 6 && c.filming; i++) c = json(await call(B.client, 'screenshot', cArgs));
		h.check(!c.error && c.video?.frames === 24 && c.video.written === 24 && c.video.bytes > 2000 && c.library?.folder === 'Recordings', '7. screenshot {video} films the cut while the host is in Cinematic: ' + short(c.video ?? c));
		const cineAfter = await cine();
		const mode = (await read(A.page, 'cinematicState.cinematicState').catch(() => null))?.mode;
		h.check(mode === 'on' && !!cineAfter && cineAfter.frames?.n > drawn, '7. the host stays in Cinematic and goes on drawing (' + drawn + ' -> ' + cineAfter?.frames?.n + ' frames, mode ' + mode + ')');
	} finally {
		await bounded(B.client.close().catch(() => {}), 5000);
	}
	await bounded(h.finish(browser), 30000);
});
