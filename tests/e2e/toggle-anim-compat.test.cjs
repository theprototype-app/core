// 141.9892 follow-up (#731) — A TOGGLE ANIMATION SAVED BY v1.88.1 BEHAVES EXACTLY AS BEFORE.
//   #731 lets a Toggle Animation drive a tag / group / name selector. A single-object door (a plain
//   Object Selector, or the owner of an object graph) must not change at all: same poses, same timing,
//   same pulses. The proof uses a scene MADE BY v1.88.1, committed as a fixture:
//     tests/e2e/fixtures/toggle-anim-v1881.tpscene        the scene, saved by the v1.88.1 app
//     tests/e2e/fixtures/toggle-anim-v1881.expected.json  what the v1.88.1 app measured playing it
//   The scene holds three single-object doors:
//     Door A  scene graph, plain selector, poses captured the way the v1.88.1 card's Set does
//             (closed where it stands, open lifted 1 m, slid 0.4 m and turned 1.2 rad), then NUDGED
//             so it is saved standing away from its captured "closed"; 0.6 s smooth, opened / closed
//             counters;
//     Door B  its OWN object graph, no selector (the owner is the target), default poses, 0.4 s linear;
//     Door C  scene graph, plain selector, three poses (closed / ajar / open), saved standing at
//             "ajar", 0.5 s smooth.
//   TA_COMPAT=make  (run against a v1.88.1 server ONLY): builds the scene, saves the fixture, loads it
//                   back and writes the expected file from that v1.88.1 measurement.
//   default (check) loads the fixture and plays the same presses; every rest pose, every end pose and
//                   every move's start->end span must equal v1.88.1's, and the pose read every 20 ms of
//                   runtime clock (the page clock is pinned, so slow frames do not matter) must equal
//                   v1.88.1's at the same instant; the counters
//                   must pulse the same, and the node data must not be rewritten on load.
//   APP_URL=https://localhost:<port>/ node tests/e2e/toggle-anim-compat.test.cjs
const h = require('./helpers.cjs');
const fs = require('fs');
const path = require('path');

const MODE = process.env.TA_COMPAT === 'make' ? 'make' : 'check';
const FIX = path.resolve(__dirname, 'fixtures/toggle-anim-v1881.tpscene');
const EXP = path.resolve(__dirname, 'fixtures/toggle-anim-v1881.expected.json');
const NAMES = ['Door A', 'Door B', 'Door C'];

/** build the three-door scene the v1.88.1 way and return the .tpscene bytes */
async function makeScene(page) {
	return page.evaluate(async () => {
		const S = window.__tp.test.v1;
		const wait = (ms) => new Promise((r) => setTimeout(r, ms));
		S.commandsHandler.sceneCommand('/clear all');
		await wait(600);
		let g;
		const make = async (name, x, ry) => {
			S.commandsHandler.sceneCommand('/create box');
			await wait(300);
			S.objectsGroup.subscribe((v) => (g = v))();
			const o = g.children[g.children.length - 1];
			o.name = name;
			o.position.set(x, 0.5, 0);
			o.rotation.set(0, ry, 0);
			o.updateMatrixWorld(true);
			return o;
		};
		const a = await make('Door A', -3, 0.3);
		const b = await make('Door B', 0, 0);
		const c = await make('Door C', 3, -0.2);
		S.objectActions.deselectObject();
		// the v1.88.1 card's capture, verbatim: current() rounds to 4 places; Set writes {name, p, r, s}
		const current = (o) => {
			const r = (n) => +n.toFixed(4);
			return { p: o.position.toArray().map(r), r: [o.rotation.x, o.rotation.y, o.rotation.z].map(r), s: o.scale.toArray().map(r) };
		};
		const at = (o, fn) => {
			const keep = { p: o.position.clone(), r: o.rotation.clone() };
			fn(o);
			o.updateMatrixWorld(true);
			const pose = current(o);
			o.position.copy(keep.p);
			o.rotation.copy(keep.r);
			o.updateMatrixWorld(true);
			return pose;
		};
		const posesA = [
			{ name: 'closed', ...current(a) },
			{ name: 'open', ...at(a, (o) => { o.position.set(-3, 1.5, 0.4); o.rotation.set(0, 0.3 + 1.2, 0); }) }
		];
		// Door A is nudged AFTER its poses were Set (an ordinary edit): it is saved standing away from
		// its captured "closed", so the absolute rule (snap to closed) and #731's set rule (offsets
		// from where it stands) would put it in different places — the fixture can tell them apart
		a.position.set(-3.6, 0.5, 0.3);
		a.rotation.set(0, 0.1, 0);
		a.updateMatrixWorld(true);
		const posesC = [
			{ name: 'closed', ...current(c) },
			{ name: 'ajar', ...at(c, (o) => o.rotation.set(0, -0.2 + 0.6, 0)) },
			{ name: 'open', ...at(c, (o) => { o.position.set(3.5, 0.5, 0); o.rotation.set(0, -0.2 + 1.5, 0); }) }
		];
		const N = (id, type, data, x = 0, y = 0) => ({ id, type, position: { x, y }, data: { label: id, type, ...data } });
		const E = (id, source, target, targetHandle, sourceHandle) => ({
			id,
			source,
			target,
			...(targetHandle ? { targetHandle } : {}),
			...(sourceHandle ? { sourceHandle } : {})
		});
		const scene = {
			nodes: [
				N('kA', 'keypress', { code: 'KeyJ', edge: 'down', pulse: 0.3 }, 0, 0),
				N('doorA', 'toggleanim', { duration: 0.6, ease: 'smooth', interrupt: 'reverse', autoClose: 0, poses: posesA }, 260, 0),
				N('selA', 'objectselector', { selected: a.uuid }, 520, 0),
				N('cOpened', 'counter', { op: 'up', step: 1 }, 520, 160),
				N('cClosed', 'counter', { op: 'up', step: 1 }, 520, 260),
				N('kC', 'keypress', { code: 'KeyL', edge: 'down', pulse: 0.3 }, 0, 400),
				N('doorC', 'toggleanim', { duration: 0.5, ease: 'smooth', interrupt: 'reverse', autoClose: 0, poses: posesC, state: 'ajar' }, 260, 400),
				N('selC', 'objectselector', { selected: c.uuid }, 520, 400)
			],
			edges: [
				E('e1', 'kA', 'doorA', 'trigger'),
				E('e2', 'doorA', 'selA'),
				E('e3', 'doorA', 'cOpened', 'pulse', 'opened'),
				E('e4', 'doorA', 'cClosed', 'pulse', 'closed'),
				E('e5', 'kC', 'doorC', 'trigger'),
				E('e6', 'doorC', 'selC')
			]
		};
		const own = {
			nodes: [
				N('kB', 'keypress', { code: 'KeyK', edge: 'down', pulse: 0.3 }, 0, 0),
				N('doorB', 'toggleanim', { duration: 0.4, ease: 'linear', interrupt: 'reverse', autoClose: 0 }, 260, 0)
			],
			edges: [E('eb1', 'kB', 'doorB', 'trigger')]
		};
		S.flowGraphs.update((gr) => ({ ...gr, scene, [b.uuid]: own }));
		S.flowNodes.set(scene.nodes);
		S.flowEdges.set(scene.edges);
		await wait(800);
		const zip = await S.sessions.exportSessionZip(S.sessions.buildSessionPayload('toggle-anim-v1881'), { assets: true, packs: false, flow: true });
		return { bytes: Array.from(zip), version: S.version ?? null };
	});
}

/** load the fixture bytes and play the presses; every pose is read from the live objects */
async function measure(page, bytes) {
	return page.evaluate(
		async ({ arr, names }) => {
			const S = window.__tp.test.v1;
			const wait = (ms) => new Promise((r) => setTimeout(r, ms));
			const payload = await S.sessions.readSessionZip(new Uint8Array(arr).buffer);
			if (!payload) return { error: 'readSessionZip refused the fixture' };
			await S.sessions.applySession(payload, { backup: false });
			await wait(1500);
			let g;
			S.objectsGroup.subscribe((v) => (g = v))();
			const objs = names.map((n) => g.getObjectByName(n));
			if (objs.some((o) => !o)) return { error: 'missing objects ' + JSON.stringify(objs.map((o) => !!o)) };
			const r4 = (n) => +n.toFixed(4);
			const pose = (o) => ({ p: o.position.toArray().map(r4), r: [o.rotation.x, o.rotation.y, o.rotation.z].map(r4), s: o.scale.toArray().map(r4) });
			const now = () => (Date.now() % 86400000) / 1000;
			const FR = S.flowRuntime;
			const counts = () => {
				let t;
				S.flowTriggers.subscribe((v) => (t = v))();
				return { opened: t.cOpened?.count ?? 0, closed: t.cClosed?.count ?? 0 };
			};
			const nodeData = () => {
				let gr;
				S.flowGraphs.subscribe((v) => (gr = v))();
				const out = {};
				for (const doc of Object.values(gr)) for (const n of doc?.nodes ?? []) if (n.type === 'toggleanim') out[n.id] = { poses: n.data.poses ?? null, duration: n.data.duration, ease: n.data.ease ?? null };
				return out;
			};
			const debug = () => Object.fromEntries(['doorA', 'doorB', 'doorC'].map((id) => [id, FR.toggleAnimDebug(id)]));
			// THE CLOCK IS PINNED while a move is sampled: the runtime reads the synced clock
			// (sessionNow = Date.now + offset), so holding Date.now at t0 + k * 20 ms and waiting two
			// frames reads the pose AT exactly k * 20 ms after the press, however slow the machine is
			const realNow = Date.now.bind(Date);
			let pinned = null;
			Date.now = () => pinned ?? realNow();
			const frames = (n) => new Promise((res) => { const f = () => (--n <= 0 ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); });
			const STEP_MS = 20;
			/** press `key` at a pinned instant, then read `o` every 20 ms of runtime clock up to `ms` */
			const press = async (key, o, id, ms) => {
				const t0ms = Math.floor(realNow());
				pinned = t0ms;
				const t0 = (t0ms % 86400000) / 1000;
				FR.applyNodeTrigger(key, t0, true);
				const samples = [];
				for (let k = 0; k * STEP_MS <= ms; k++) {
					pinned = t0ms + k * STEP_MS;
					await frames(2);
					samples.push({ e: r4((k * STEP_MS) / 1000), ...pose(o) });
				}
				const d = FR.toggleAnimDebug(id);
				pinned = null;
				await frames(2);
				return { samples, span: d ? r4(d.end - d.start) : null, startLag: d ? r4(d.start - t0) : null, to: d?.to ?? null, end: pose(o) };
			};
			const out = { data: nodeData(), rest: objs.map(pose), first: debug(), counts0: counts() };
			out.aOpen = await press('kA', objs[0], 'doorA', 900);
			out.countsAfterOpen = counts();
			out.aClose = await press('kA', objs[0], 'doorA', 900);
			out.countsAfterClose = counts();
			out.bOpen = await press('kB', objs[1], 'doorB', 700);
			out.cToggle = await press('kC', objs[2], 'doorC', 800);
			out.cAgain = await press('kC', objs[2], 'doorC', 800);
			out.final = objs.map(pose);
			return out;
		},
		{ arr: Array.from(bytes), names: NAMES }
	);
}

const EPS = 1e-3;
const same = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= EPS);
const samePose = (a, b) => !!a && !!b && same(a.p, b.p) && same(a.r, b.r) && same(a.s, b.s);

/** the samples are taken at the SAME runtime instants on both builds (the pinned clock), so each
 * one must equal v1.88.1's at the same elapsed time; returns the ones that differ */
function offCurve(got, ref) {
	const bad = [];
	if (got.samples.length !== ref.samples.length) bad.push({ count: got.samples.length, want: ref.samples.length });
	got.samples.forEach((s, k) => {
		const r = ref.samples[k];
		if (!r || r.e !== s.e || !samePose(s, r)) bad.push({ e: s.e, got: { p: s.p, r: s.r }, want: r ? { p: r.p, r: r.r } : null });
	});
	return bad;
}
/** frames strictly inside the move whose pose is neither end (it really was sampled moving) */
const inFlight = (m) => {
	const first = m.samples[0];
	const last = m.end;
	return m.samples.filter((s) => !samePose(s, first) && !samePose(s, last)).length;
};

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 720 } } });
	console.log(`mode: ${MODE}`);

	if (MODE === 'make') {
		console.log('\n=== make: the v1.88.1 app builds and saves the scene ===');
		const ver = await A.page.evaluate(() => fetch('/version.json').then((r) => r.json()).catch(() => null));
		h.check(ver?.version === '1.88.1', 'make runs against a v1.88.1 server | ' + JSON.stringify(ver));
		if (ver?.version !== '1.88.1') return h.finish(browser);
		const made = await makeScene(A.page);
		const bytes = Buffer.from(made.bytes);
		fs.writeFileSync(FIX, bytes);
		// measure in a FRESH page, the way check mode does: nothing from building the scene carries over
		const M = await h.setupPage(browser, 'M', { context: { viewport: { width: 1280, height: 720 } } });
		const m = await measure(M.page, bytes);
		h.check(h.pageErrors(M).length === 0, 'no page error on the measuring page | ' + h.pageErrors(M).join(' / ').slice(0, 300));
		h.check(!m.error, 'v1.88.1 loads its own save | ' + (m.error ?? ''));
		fs.writeFileSync(EXP, JSON.stringify({ madeBy: ver.version, at: new Date().toISOString().slice(0, 10), ...m }, null, 1) + '\n');
		console.log(`wrote ${path.basename(FIX)} (${bytes.length} B) and ${path.basename(EXP)}`);
		for (const key of ['aOpen', 'aClose', 'bOpen', 'cToggle', 'cAgain'])
			h.check(m[key] && inFlight(m[key]) >= 15, `v1.88.1 sampled ${key} mid-move on the 20 ms grid (>= 15 frames) | ` + (m[key] ? inFlight(m[key]) : 'n/a'));
	} else {
		console.log('\n=== check: the v1.88.1 scene plays the same here ===');
		const ref = JSON.parse(fs.readFileSync(EXP, 'utf8'));
		const ver = await A.page.evaluate(() => fetch('/version.json').then((r) => r.json()).catch(() => null));
		console.log(`server ${ver?.version}; expected made by ${ref.madeBy} on ${ref.at}`);
		const m = await measure(A.page, fs.readFileSync(FIX));
		h.check(!m.error, 'the v1.88.1 save loads | ' + (m.error ?? ''));
		if (m.error) return h.finish(browser);

		h.check(JSON.stringify(m.data) === JSON.stringify(ref.data), 'node data is not rewritten on load (poses, duration, ease) | ' + JSON.stringify(m.data).slice(0, 200));
		h.check(m.rest.every((p, i) => samePose(p, ref.rest[i])), 'at rest every door stands where v1.88.1 stood it (C at its saved "ajar") | ' + JSON.stringify(m.rest));
		const closedA = m.data.doorA?.poses?.[0];
		h.check(!!closedA && same(m.rest[0].p, closedA.p) && same(m.rest[0].r, closedA.r), 'Door A (saved nudged away) stands on its captured ABSOLUTE "closed", the single-object rule | ' + JSON.stringify([m.rest[0], closedA]));
		// a door at rest now knows since when it stands (Auto close counts from there); v1.88.1 said null. All else is equal
		const atRest = (/** @type {any} */ doors) => JSON.stringify(Object.fromEntries(Object.entries(doors).map(([id, d]) => [id, d.moving ? d : { ...d, start: null, end: null }])));
		h.check(atRest(m.first) === atRest(ref.first), 'first-sight door states equal v1.88.1 | ' + JSON.stringify(m.first));
		for (const [key, label, span] of [
			['aOpen', 'Door A opens (captured poses, smooth 0.6 s)', 0.6],
			['aClose', 'Door A closes', 0.6],
			['bOpen', 'Door B opens (owner graph, default poses, linear 0.4 s)', 0.4],
			['cToggle', 'Door C toggles from "ajar" (three poses, 0.5 s)', 0.5],
			['cAgain', 'Door C toggles again', 0.5]
		]) {
			const got = m[key];
			const want = ref[key];
			h.check(got.to === want.to, `${label}: heads for pose ${want.to} as v1.88.1 did (got ${got.to})`);
			h.check(got.span === want.span && got.span === span, `${label}: the move lasts ${want.span} s as on v1.88.1 (got ${got.span})`);
			h.check(Math.abs(got.startLag) <= 0.001 && Math.abs(want.startLag) <= 0.001, `${label}: the move starts AT the press stamp on both (lag ${got.startLag} / ${want.startLag})`);
			h.check(samePose(got.end, want.end), `${label}: ends on v1.88.1's pose | ${JSON.stringify(got.end)} vs ${JSON.stringify(want.end)}`);
			const n = inFlight(got);
			const bad = offCurve(got, want);
			h.check(n >= 15 && bad.length === 0, `${label}: ${got.samples.length} poses on the 20 ms grid (${n} mid-move), each equal to v1.88.1's at the same instant | off: ${JSON.stringify(bad.slice(0, 3))}`);
		}
		h.check(
			m.countsAfterOpen.opened - m.counts0.opened === ref.countsAfterOpen.opened - ref.counts0.opened &&
				m.countsAfterClose.closed - m.countsAfterOpen.closed === ref.countsAfterClose.closed - ref.countsAfterOpen.closed &&
				m.countsAfterOpen.opened - m.counts0.opened === 1 &&
				m.countsAfterClose.closed - m.countsAfterOpen.closed === 1,
			'Door A pulses opened once and closed once, as on v1.88.1 | ' + JSON.stringify([m.counts0, m.countsAfterOpen, m.countsAfterClose])
		);
		h.check(m.final.every((p, i) => samePose(p, ref.final[i])), 'every door ends where v1.88.1 left it | ' + JSON.stringify(m.final));
	}
	h.check(h.pageErrors(A).length === 0, 'no page error | ' + h.pageErrors(A).join(' / ').slice(0, 300));
	await h.finish(browser);
});
