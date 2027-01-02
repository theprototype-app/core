// sound-nodes-a: the beat and pattern nodes on two peers. An On Beat -> Note Trigger chain plays on
// the same beats on both peers, on the transport's grid, once per beat, handed to the audio clock
// AHEAD of the beat; a Random in Key wired into the note gives the same notes on both (the seeded
// pattern, recomputed here from the pure maths); a tempo change mid-run plays no beat twice;
// Note Trigger's snap moves a free pulse onto the grid; stopping the transport stops the notes.
const h = require('./helpers.cjs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const inPage = (page, body, arg) =>
	page.evaluate(([src, a]) => Object.getPrototypeOf(async function () {}).constructor('s', 'ad', 'ap', 'mc', 'fr', 'nh', 'arg', src)(window.__tp?.test.v1, window.__tp.test.v1.audioDevices, window.__tp.test.v1.audioPatch, window.__tp.test.v1.musicClock, window.__tp.test.v1.flowRuntime, window.__tp.test.v1.nodesHandler, a), [body, arg ?? null]);
// a device that records every note it is handed: the note, its stamped time, and how early it came
const KINDS =
	'window.__bnNotes = [];' +
	"ad.registerAudioDevice({ kind: 'bn-osc', label: 'BN osc', ports: { in: [], out: [{ id: 'out', kind: 'audio' }] }, params: []," +
	'  build(ctx) { const g = ctx.createGain(); g.gain.value = 0; return { output: g, dispose() { g.disconnect(); } }; },' +
	'  onNote(hd, ev) { window.__bnNotes.push({ note: ev.note, at: ev.at, early: ev.at - window.__tp.test.v1.sessionClock.sessionNow() }); } });' +
	"window.__mk = (node, g) => { nh.createFlowNode(node, g); let p; s.peers.subscribe((x) => (p = x))(); if (p) p.send({ type: 'nodecreate', node: nh.serializeNode(node), graphId: g }); }; window.__wire = (edge, g) => { nh.createFlowEdge(edge, g); let p; s.peers.subscribe((x) => (p = x))(); if (p) p.send({ type: 'edgecreate', edge: nh.serializeEdge(edge), graphId: g }); };" +
	'return true';
const notes = (page) => inPage(page, 'return window.__bnNotes.slice()');
const RK = { root: 57, scale: 'minorpentatonic', octaves: 2, seed: 11, rate: 'beat' };

h.run(async () => {
	const mp = await import(pathToFileURL(path.join(__dirname, '../../src/lib/musicPatterns.js')).href);
	const browser = await h.launch({ args: h.AUDIO_ARGS });
	const A = await h.setupPage(browser, 'A', { audio: true });
	const B = await h.setupPage(browser, 'B', { audio: true });
	await inPage(A.page, KINDS);
	await inPage(B.page, KINDS);
	await h.connect(B, A);

	console.log('\n=== 0. the sockets know the new nodes ===');
	const sockets = await inPage(A.page, "const f = s.flowSockets; return { ob: f.outputType('onbeat'), eu: f.outputType('euclid'), sn: f.outputType('scalenote'), ar: f.outputType('arpeggio'), rk: f.outputType('randomkey'), arStep: f.inputType('arpeggio', 'step'), rkSeed: f.inputType('randomkey', 'seed') }");
	h.check(sockets.ob === 'event' && sockets.eu === 'event', '0.1 On Beat and Euclidean Rhythm output events (' + JSON.stringify(sockets) + ')');
	h.check(sockets.sn === 'number' && sockets.ar === 'number' && sockets.rk === 'number' && sockets.arStep === 'number' && sockets.rkSeed === 'number', '0.2 Scale Note, Arpeggio and Random in Key output numbers and take number inputs');

	console.log('\n=== 1. On Beat -> Note Trigger, Random in Key -> note, on two peers ===');
	const osc = await inPage(
		A.page,
		"const o = ad.addDevice('bn-osc', { position: [0, 0, 0] }); s.flowGraphsCtl.createObjectGraph(o.uuid);" +
			"window.__mk({ id: 'ob', type: 'onbeat', position: { x: 0, y: 0 }, data: { type: 'onbeat', every: 1, unit: 'beats', offset: 0 } }, o.uuid);" +
			"window.__mk({ id: 'rk', type: 'randomkey', position: { x: 0, y: 160 }, data: Object.assign({ type: 'randomkey' }, arg) }, o.uuid);" +
			"window.__mk({ id: 'nt', type: 'notetrigger', position: { x: 260, y: 0 }, data: { type: 'notetrigger', note: 60, velocity: 0.8 } }, o.uuid);" +
			"window.__wire({ id: 'e-ob-nt.trigger', source: 'ob', target: 'nt', targetHandle: 'trigger' }, o.uuid);" +
			"window.__wire({ id: 'e-rk-nt.note', source: 'rk', target: 'nt', targetHandle: 'note' }, o.uuid);" +
			'return o.uuid',
		RK
	);
	await h.eventually(() => inPage(B.page, "return ad.devicesDebug().built.some((b) => b.uuid === arg && b.builtAs === 'bn-osc')", osc), (v) => v === true, '1.0 (premise) B built its copy of the device', 8000);
	await h.eventually(() => inPage(B.page, "let g; s.flowGraphs.subscribe((x) => (g = x))(); const graph = g?.[arg]; return (graph?.nodes?.length ?? 0) + '/' + (graph?.edges?.length ?? 0)", osc), (v) => v === '3/2', '1.0b (premise) B holds the graph: 3 nodes, 2 wires', 8000);
	await A.page.waitForTimeout(700);
	const idle = await Promise.all([notes(A.page), notes(B.page)]);
	h.check(idle[0].length === 0 && idle[1].length === 0, '1.1 (premise) a stopped transport plays nothing (' + idle[0].length + '/' + idle[1].length + ')');

	await inPage(A.page, 'mc.setBpm(240); mc.playTransport();');
	await A.page.waitForTimeout(4200); // ~16 beats at 240
	await inPage(A.page, 'mc.stopTransport();');
	await A.page.waitForTimeout(600);
	const doc = await inPage(A.page, 'return mc.clockDebug().transport');
	const [nA, nB] = await Promise.all([notes(A.page), notes(B.page)]);
	const beatOf = (at) => ((at - doc.startedAt) / 60000) * doc.bpm;
	h.check(nA.length >= 12 && nB.length >= 10, '1.2 both peers played the beats (' + nA.length + ' on A, ' + nB.length + ' on B)');
	const offGrid = nA.concat(nB).filter((n) => Math.abs(beatOf(n.at) - Math.round(beatOf(n.at))) > 1e-6);
	h.check(offGrid.length === 0, '1.3 every note is stamped exactly on a beat of the shared grid (' + offGrid.length + ' off)');
	const dupes = (list) => list.length - new Set(list.map((n) => Math.round(beatOf(n.at)))).size;
	h.check(dupes(nA) === 0 && dupes(nB) === 0, '1.4 once per beat per peer (duplicates ' + dupes(nA) + '/' + dupes(nB) + ')');
	const byBeat = new Map(nA.map((n) => [Math.round(beatOf(n.at)), n]));
	const shared = nB.filter((n) => byBeat.has(Math.round(beatOf(n.at))));
	h.check(shared.length >= 8, '1.5 the peers share most beats (' + shared.length + ' beats on both)');
	const sameAt = shared.filter((n) => Math.abs(byBeat.get(Math.round(beatOf(n.at))).at - n.at) < 0.01);
	h.check(sameAt.length === shared.length, '1.6 a shared beat has the same audio time on both peers (' + sameAt.length + ' of ' + shared.length + ')');
	const sameNote = shared.filter((n) => byBeat.get(Math.round(beatOf(n.at))).note === n.note);
	h.check(sameNote.length === shared.length, '1.7 Random in Key gives the same note on both peers (' + sameNote.length + ' of ' + shared.length + ')');
	const expected = nA.filter((n) => n.note === mp.randomInKey(RK, Math.round(beatOf(n.at))));
	h.check(expected.length === nA.length, '1.8 and it is the seeded note of that beat (' + expected.length + ' of ' + nA.length + ')');
	h.check(new Set(nA.map((n) => n.note)).size >= 3, '1.9 (premise) the melody is not one note (' + [...new Set(nA.map((n) => n.note))].join(',') + ')');
	const early = nA.filter((n) => n.early > 0);
	h.check(early.length >= nA.length * 0.75, '1.10 the notes reach the device BEFORE their beat, so the audio clock starts them on it (' + early.length + ' of ' + nA.length + ' early on A)');
	const after = await Promise.all([notes(A.page), notes(B.page)]);
	await A.page.waitForTimeout(800);
	const after2 = await Promise.all([notes(A.page), notes(B.page)]);
	h.check(after2[0].length === after[0].length && after2[1].length === after[1].length, '1.11 Stop stops the notes');

	console.log('\n=== 2. a tempo change mid-run plays no beat twice ===');
	await inPage(A.page, 'window.__bnNotes.length = 0;', null);
	await inPage(B.page, 'window.__bnNotes.length = 0;', null);
	await inPage(A.page, 'mc.setBpm(240); mc.playTransport(); await new Promise((r) => setTimeout(r, 1530)); mc.setBpm(150); await new Promise((r) => setTimeout(r, 2000)); mc.stopTransport();');
	await A.page.waitForTimeout(600);
	const tc = await notes(A.page);
	const ats = tc.map((n) => n.at).sort((a, b) => a - b);
	const gaps = ats.slice(1).map((t, i) => t - ats[i]);
	h.check(tc.length >= 9, '2.1 (premise) beats on both sides of the change (' + tc.length + ')');
	h.check(gaps.every((g) => g > 200), '2.2 no two notes closer than a beat at the faster tempo allows (min gap ' + Math.round(Math.min(...gaps)) + ' ms; 250 at 240 bpm)');
	h.check(gaps.some((g) => g > 380), '2.3 and the later beats come at the slower tempo (max gap ' + Math.round(Math.max(...gaps)) + ' ms; 400 at 150 bpm)');

	console.log('\n=== 3. Note Trigger snap puts a free pulse on the beat ===');
	await inPage(
		A.page,
		"window.__bnNotes.length = 0; window.__mk({ id: 'kp', type: 'keypress', position: { x: 0, y: 320 }, data: { type: 'keypress', key: 'k' } }, arg);" +
			"window.__mk({ id: 'nt2', type: 'notetrigger', position: { x: 260, y: 320 }, data: { type: 'notetrigger', note: 100, velocity: 0.8, snap: 'beat' } }, arg);" +
			"window.__wire({ id: 'e-kp-nt2.trigger', source: 'kp', target: 'nt2', targetHandle: 'trigger' }, arg);" +
			"window.__mk({ id: 'nt3', type: 'notetrigger', position: { x: 260, y: 480 }, data: { type: 'notetrigger', note: 101, velocity: 0.8 } }, arg);" +
			"window.__wire({ id: 'e-kp-nt3.trigger', source: 'kp', target: 'nt3', targetHandle: 'trigger' }, arg);",
		osc
	);
	// the On Beat chain stays wired but only plays while the transport runs; at 60 bpm a beat is 1 s
	await inPage(A.page, 'mc.setBpm(60); mc.playTransport();');
	await A.page.waitForTimeout(1300);
	await inPage(A.page, 'fr.applyNodeTrigger(\'kp\', (window.__tp.test.v1.sessionClock.sessionNow() % 86400000) / 1000 + 0.0, true)');
	await A.page.waitForTimeout(1500);
	const snapDoc = await inPage(A.page, 'const t = mc.clockDebug().transport; mc.stopTransport(); return t');
	const sn = (await notes(A.page)).filter((n) => n.note === 100 || n.note === 101);
	const snapped = sn.find((n) => n.note === 100);
	const free = sn.find((n) => n.note === 101);
	const bOf = (at) => ((at - snapDoc.startedAt) / 60000) * snapDoc.bpm;
	h.check(!!snapped && !!free && sn.length === 2, '3.1 (premise) one pulse played both Note Triggers, once each (' + sn.length + ')');
	if (snapped && free) {
		h.check(Math.abs(bOf(free.at) - Math.round(bOf(free.at))) > 0.01, '3.2 (premise) the unsnapped note sits off the grid (beat ' + bOf(free.at).toFixed(3) + ')');
		h.check(Math.abs(bOf(snapped.at) - Math.round(bOf(snapped.at))) < 1e-6 && snapped.at > free.at && bOf(snapped.at) - bOf(free.at) <= 1, '3.3 the snapped one waits for the next beat (beat ' + bOf(snapped.at).toFixed(3) + ')');
	}

	await h.finish(browser);
});
