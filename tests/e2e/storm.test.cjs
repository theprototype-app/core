// The scene's storm (fx-storm, E3), end to end:
//   1  Configure Scene > Storm: Violent sets it, the joiner has the same storm and the SAME strikes (slot by slot);
//      Undo is one step; a stock scene still saves nothing
//   2  pixels: a strike brightens the view, the bolt is drawn, and the scene's own light is back exactly after it
//   3  photosensitivity: ten strikes and ten Screen Flashes at once = at most two flashes in a second; Reduce swells
//   4  Play: a Lightning node strikes on every peer from one key press, On Lightning pulses, Set Storm lasts for the
//      Play only, thunder plays (with its caption) after the flash and never while editing
//   5  the AI through the agent bridge: set_sky {storm} asks first, applies, get_environment reads it, null ends it
//   6  a received storm is cleaned
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/storm.test.cjs
const h = require('./helpers.cjs');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');

const BASE = h.URL.replace(/\/+$/, '');
const short = (v) => JSON.stringify(v ?? null).slice(0, 220);
const env = (peer) =>
	peer.page.evaluate(() => {
		let v = null;
		window.__tp.test.v1.environment.environment.subscribe((x) => (v = x))();
		return JSON.parse(JSON.stringify(v ?? null));
	});
const storm = (peer) => peer.page.evaluate(() => JSON.parse(JSON.stringify(window.__tp.test.v1.storm?.stormDebug?.() ?? null)));
/** strike in front of this camera @param {any} peer @param {any} [more] */
const strike = (peer, more = {}) =>
	peer.page.evaluate(async (o) => {
		const s = window.__tp.test.v1;
		const m = await s.environment.withStorm();
		let cam = null;
		s.globalCamera.subscribe((c) => (cam = c))();
		const e = cam.matrixWorld.elements;
		const len = Math.hypot(e[8], e[10]) || 1;
		m.strike({ position: [e[12] - (e[8] / len) * 200, 0, e[14] - (e[10] / len) * 200], seed: 7, test: true, ...o });
	}, more);
/** the rig's light + the storm's own, sampled every frame for `ms` @param {any} peer @param {number} ms */
const watch = (peer, ms) =>
	peer.page.evaluate(
		(t) =>
			new Promise((done) => {
				const s = window.__tp.test.v1;
				let scene = null;
				s.globalScene.subscribe((x) => (scene = x))();
				const hemi = scene.getObjectByName('env-rig-hemi');
				const rows = [];
				const t0 = performance.now();
				const step = () => {
					const d = s.storm.stormDebug();
					rows.push([Math.round(performance.now() - t0), +d.level.toFixed(3), hemi?.intensity ?? 0, d.bolt ? 1 : 0, d.light]);
					if (performance.now() - t0 < t) requestAnimationFrame(step);
					else done(rows);
				};
				requestAnimationFrame(step);
			}),
		ms
	);

async function answer(page, text, word) {
	const toast = page.locator('.tp-toast').filter({ hasText: text }).last();
	await toast.waitFor({ timeout: 30000 });
	await toast.getByRole('button', { name: word, exact: true }).click({ timeout: 30000 });
}

const CAP_MS = 10 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: storm passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const J = await h.setupPage(browser, 'joiner');
	await h.connect(J, A);

	console.log('\n=== 1. the storm in Configure Scene, the same for everyone ===');
	h.check((await A.page.evaluate(() => window.__tp.test.v1.environment.environmentSnapshot())) === null, '1. a stock scene still saves no environment');
	await A.page.evaluate(() => window.__tp.test.v1.openSceneSection('Storm'));
	await A.page.locator('#scene-storm').getByText('Violent', { exact: true }).click({ timeout: 20000 });
	await h.eventually(() => env(J), (e) => e?.storm?.rate === 14, '1. the joiner has the storm', 20000);
	h.check(short((await env(J)).storm) === short((await env(A)).storm), '1. ...the same one');
	await A.page.locator('#storm-test').waitFor({ timeout: 10000 });
	const fall = (peer) =>
		peer.page.evaluate(
			() =>
				new Promise((done) => {
					const seen = {};
					const t0 = Date.now();
					const id = setInterval(() => {
						const l = window.__tp.test.v1.storm?.stormDebug?.().last;
						if (l && l.slot > 0) seen[l.slot] = [Math.round(l.x), Math.round(l.z), l.kind, l.seed];
						if (Date.now() - t0 > 20000) {
							clearInterval(id);
							done(seen);
						}
					}, 30);
				})
		);
	const [a, j] = await Promise.all([fall(A), fall(J)]);
	const both = Object.keys(a).filter((k) => j[k]);
	h.check(both.length >= 2 && both.every((k) => short(a[k]) === short(j[k])), '1. both saw the same strikes: ' + both.length + ' of ' + Object.keys(a).length + ' / ' + Object.keys(j).length);
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => env(J), (e) => !e?.storm, '1. one Undo ends the storm for everyone', 15000);
	await h.eventually(() => storm(A), (d) => d && !d.clouds && !d.bolt && d.light === 0, '1. ...and nothing of it is drawn', 15000);

	console.log('\n=== 2. a strike on screen ===');
	await A.page.evaluate(() => window.__tp.test.v1.environment.setEnvironment('night'));
	await A.page.waitForTimeout(1200);
	const rest = (await watch(A, 100))[0];
	const [rows] = await Promise.all([watch(A, 3500), strike(A)]);
	const top = Math.max(...rows.map((r) => r[1]));
	h.check(top > 0.3, '2. the sky lights up: peak ' + top);
	h.check(rows.some((r) => r[3]), '2. the bolt is drawn');
	h.check(Math.max(...rows.map((r) => r[4])) > 0.3, '2. the scene is lit from the strike');
	const last = rows[rows.length - 1];
	h.check(last[2] === rest[2] && last[1] === 0 && last[4] === 0, "2. afterwards the scene's own light is exactly back: " + short([rest, last]));
	const rises = rows.filter((r, i) => i && r[1] > rows[i - 1][1] + 0.02);
	h.check(rises.every((r) => r[0] - rises[0][0] < 400), '2. it brightens once, then only falls');

	console.log('\n=== 3. never more than two flashes a second ===');
	const count = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		await new Promise((r) => setTimeout(r, 2100));
		const m = await s.environment.withStorm();
		const before = m.stormDebug();
		for (let i = 0; i < 6; i++) m.strike({ position: [100 + i, 0, 100], seed: i, test: true });
		await new Promise((r) => setTimeout(r, 700));
		const d = m.stormDebug();
		return { flashes: d.flashes - before.flashes, refused: d.refused - before.refused, strikes: d.strikes - before.strikes };
	});
	h.check(count.strikes === 6 && count.flashes <= 2 && count.refused >= 4, '3. six strikes at once: ' + short(count));
	// a page that hangs between the pulse and its next frame still shows the strike everyone else saw
	const hung = await A.page.evaluate(async () => {
		const m = await window.__tp.test.v1.environment.withStorm();
		const before = m.stormDebug().strikes;
		m.strike({ position: [100, 0, 100], seed: 9, test: true });
		for (const end = performance.now() + 3000; performance.now() < end; );
		for (const end = performance.now() + 10000; performance.now() < end && m.stormDebug().strikes === before; ) await new Promise((r) => setTimeout(r, 100));
		return m.stormDebug().strikes - before;
	});
	h.check(hung === 1, '3. a strike outlives a page that hangs for 3 s: ' + hung);
	await A.page.evaluate(() => window.__tp.test.v1.motion?.flashPref?.set('reduce'));
	await A.page.waitForTimeout(2600);
	const [soft] = await Promise.all([watch(A, 3500), strike(A)]);
	const peak = Math.max(...soft.map((r) => r[1]));
	h.check(peak > 0.02 && peak <= 0.2, '3. Reduce: a low swell, peak ' + peak);
	await A.page.evaluate(() => window.__tp.test.v1.motion?.flashPref?.set('system'));

	console.log('\n=== 4. the nodes in Play ===');
	await A.page.evaluate(() => {
		const s = window.__tp.test.v1;
		const n = (id, type, data = {}) => ({ id, type, position: { x: 0, y: 0 }, data: { type, label: type, ...data } });
		const e = (id, source, target) => ({ id, source, target, targetHandle: 'trigger' });
		s.updateGraph(s.SCENE_GRAPH, (g) => ({
			nodes: [...(g?.nodes ?? []), n('kL', 'keypress', { code: 'KeyL', pulse: 0.3 }), n('li', 'lightning', { distance: 300, thunder: 1 }), n('kV', 'keypress', { code: 'KeyV', pulse: 0.3 }), n('st', 'setstorm', { storm: 'violent' }), n('on', 'onlightning', { on: 'flash', pulse: 0.3 })],
			edges: [...(g?.edges ?? []), e('e1', 'kL', 'li'), e('e2', 'kV', 'st')]
		}));
	});
	await J.page.waitForTimeout(2500);
	const quiet = await storm(J);
	h.check(quiet.strikes > 0 && quiet.thunder === 0 && quiet.rumbles === 0, '4. no thunder while editing: ' + short([quiet.strikes, quiet.thunder]));
	for (const p of [A, J]) await p.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	await J.page.waitForTimeout(1200);
	const was = { a: (await storm(A)).strikes, j: (await storm(J)).strikes, t: (await storm(J)).thunder };
	// a press can miss a page that is still arriving in Play; one that reached the graph must strike
	const stampOf = () => J.page.evaluate(() => window.__tp.test.v1.flowRuntime.nodeTriggerStamp('kL') ?? null);
	let presses = 0;
	let seen = 0;
	for (; presses < 10 && !seen; presses++) {
		const before = await stampOf();
		await J.page.keyboard.press('l');
		await J.page.waitForTimeout(1500);
		if ((await stampOf()) !== before) seen++;
	}
	h.check(seen === 1, '4. premise: the key reached the graph (press ' + presses + ')');
	await h.eventually(() => storm(J), (d) => d.strikes === was.j + 1, '4. the key strikes for the one who pressed it', 10000);
	await h.eventually(() => storm(A), (d) => d.strikes === was.a + 1, '4. ...and for the other player', 10000);
	const [la, lj] = [(await storm(A)).last, (await storm(J)).last];
	h.check(la.seed === lj.seed && Math.abs(la.x - lj.x) < 1e-6, '4. the same bolt: ' + short([la.seed, lj.seed]));
	await h.eventually(() => storm(J), (d) => d.thunder > was.t, '4. thunder follows', 10000);
	h.check((await J.page.evaluate(() => window.__tp.test.v1.captions?.captionsDebug?.()?.last ?? [])).includes('Thunder'), '4. ...with its caption');
	await J.page.keyboard.press('v');
	await h.eventually(() => J.page.evaluate(() => window.__tp.test.v1.storm.stormNow()?.rate ?? 0), (r) => r === 14, '4. Set Storm: violent on the joiner', 10000);
	await h.eventually(() => J.page.evaluate(() => window.__tp.test.v1.flowRuntime.nodeValueOf('on')), (v) => Number(v) > 0, '4. On Lightning pulses at a strike', 30000);
	h.check(!(await env(J)).storm && !(await env(A)).storm, "4. the scene's own storm (none) is untouched");
	for (const p of [A, J]) await p.page.evaluate(() => window.__tp.test.v1.isLocked.set(false));
	await h.eventually(() => J.page.evaluate(() => window.__tp.test.v1.storm.stormNow()), (s) => s === null, '4. ...and is back when Play ends', 10000);

	console.log('\n=== 5. the AI sets it, after asking ===');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			await A.page.waitForTimeout(1000);
		}
		const bad = json(await call(B.client, 'set_sky', { storm: 'tornado' }));
		h.check(/violent/.test(bad.error ?? ''), '5. a name it does not know: ' + short(bad.error));
		const asked = json(await call(B.client, 'set_sky', { storm: { style: 'rolling', rate: 9 } }));
		h.check(!!asked.needsConfirm && !(await env(A)).storm, '5. nothing changes before the host answers: ' + short(asked));
		await answer(A.page, /storm with lightning/, 'Allow');
		const done = json(await call(B.client, 'set_sky', { confirmId: asked.confirmId, wait: 30 }));
		h.check(done.storm?.rate === 9, '5. applied after Allow: ' + short(done));
		await h.eventually(() => env(J), (e) => e?.storm?.rate === 9, '5. the joiner has it', 15000);
		h.check(json(await call(B.client, 'get_environment', {})).storm?.rate === 9, '5. get_environment reads it back');
		const flow = json(await call(B.client, 'create_flow_nodes', { text: 'o = onlightning {on: "thunder"}\nl = lightning {distance: 200}\no -> l.trigger' }));
		h.check(!flow.error, '5. the nodes through create_flow_nodes: ' + short(flow));
	} finally {
		await bounded(B.client.close?.() ?? Promise.resolve(), 5000);
	}

	console.log('\n=== 6. a received storm is data ===');
	const got = await J.page.evaluate(() => {
		const e = window.__tp.test.v1.environment;
		e.applyRemoteEnvironment({ preset: 'night', storm: { intensity: 50, rate: 1e9, near: -1, far: 'x', color: 'url(x)', evil: 1 }, changedAt: Date.now() + 1e7 });
		let v = null;
		e.environment.subscribe((x) => (v = x))();
		return JSON.parse(JSON.stringify(v.storm));
	});
	h.check(got.intensity === 1 && got.rate === 20 && got.near === 20 && got.color === '#cfd8ff' && !('evil' in got), '6. clamped, unknown keys out: ' + short(got));

	await bounded(h.finish(browser), 30000);
	process.exit(2);
});
