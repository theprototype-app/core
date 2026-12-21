// Plan 116: code from elsewhere runs apart. Script nodes written straight into the stores (no editor, no AI tool)
// stand for code that arrived from somewhere else; markMadeHere is what the code editor calls on a local save.
//   1  code synced from a peer runs with the foreign verdicts on the receiver, whatever tag its node data carries
//   2  foreign code reaches no network, storage, page or panel (probe rows); keys outside Play are refused
//   3  an over-budget foreign script is paused with the notice and Resume, and the scene keeps its frame time;
//      the same code made here is not paused by the foreign budget
// Run: e2e-slot --local ... -- env APP_URL=https://localhost:<port>/ node tests/e2e/community-sandbox.test.cjs
const h = require('./helpers.cjs');

const short = (v) => JSON.stringify(v ?? null).slice(0, 320);

const makeBox = (peer) =>
	peer.page.evaluate(() => {
		window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
		return new Promise((resolve) => window.__tp.test.v1.objectsGroup.subscribe((g) => resolve(g.children[g.children.length - 1].uuid))());
	});

/** a script node + its object selector, written into the stores (the script-nodes idiom) */
const addScript = (peer, id, code, uuid, extra = {}) =>
	peer.page.evaluate(
		([nodeId, src, target, more]) => {
			const nodes = [
				{ id: nodeId, type: 'script', position: { x: 0, y: 0 }, data: { type: 'script', code: src, ...more }, class: 'w-[150px]' },
				{ id: nodeId + '-sel', type: 'objectselector', position: { x: 300, y: 0 }, data: { type: 'objectselector', selected: target }, class: 'w-[150px]' }
			];
			window.__tp.test.v1.flowNodes.update((n) => [...n, ...nodes]);
			window.__tp.test.v1.flowEdges.update((e) => [...e, { id: 'e-' + nodeId, source: nodeId, target: nodeId + '-sel' }]);
		},
		[id, code, uuid, extra]
	);

const dropScript = (peer, id) =>
	peer.page.evaluate((nodeId) => {
		window.__tp.test.v1.flowNodes.update((n) => n.filter((x) => x.id !== nodeId && x.id !== nodeId + '-sel'));
		window.__tp.test.v1.flowEdges.update((e) => e.filter((x) => x.id !== 'e-' + nodeId));
	}, id);

const pos = (peer, uuid) =>
	peer.page.evaluate((id) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', id);
		return o ? [o.position.x, o.position.y, o.position.z] : null;
	}, uuid);

const badge = (peer, id) =>
	peer.page.evaluate((nodeId) => {
		let v = {};
		window.__tp.test.v1.scriptErrors.subscribe((m) => (v = m))();
		return v[nodeId] ?? null;
	}, id);

const origin = (peer, code) => peer.page.evaluate((c) => window.__tp.test.v1.madeHere.originOf(c), code);
const markHere = (peer, code) => peer.page.evaluate((c) => window.__tp.test.v1.madeHere.markMadeHere(c), code);
const slots = (peer) => peer.page.evaluate(() => window.__tp.test.v1.sandbox.foreignSlots());
const setPlay = (peer, on) => peer.page.evaluate((v) => window.__tp.test.v1.isLocked.set(v), on);
const fps = (peer) =>
	peer.page.evaluate(
		() =>
			new Promise((r) => {
				let n = 0;
				const t = performance.now();
				const f = () => (++n, performance.now() - t < 2000 ? requestAnimationFrame(f) : r(n / 2));
				requestAnimationFrame(f);
			})
	);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	await A.page.waitForFunction(() => !!window.__tp?.test.v1?.sandbox && !!window.__tp.test.v1.madeHere, null, { timeout: 60000 });
	await A.page.evaluate(() => window.__tp.test.v1.sandbox.loadSandbox());
	h.check(await A.page.evaluate(() => window.__tp.test.v1.sandbox.sandboxReady()), '0. premise: the script engine is loaded');

	console.log('\n=== 1. code from a peer is foreign on the receiver ===');
	const B = await h.setupPage(browser, 'guest');
	await h.connect(B, A);
	await B.page.waitForFunction(() => !!window.__tp?.test.v1?.sandbox && !!window.__tp.test.v1.madeHere, null, { timeout: 60000 });
	const box = await makeBox(A);
	const PEER = 'object.position.y = 0.5 + 0 * 101;';
	await markHere(A, PEER);
	h.check((await origin(A, PEER)) === 'here', '1. premise: the writer made it here (the code editor marks a local save)');
	// a tag in the node data claims it was made here: the receiver must not read it
	await addScript(A, 'peer1', PEER, box, { madeHere: true, origin: 'here', from: { here: true } });
	await h.eventually(
		() => B.page.evaluate(() => { let n = []; window.__tp.test.v1.flowNodes.subscribe((v) => (n = v))(); return n.some((x) => x.id === 'peer1'); }),
		(x) => x,
		'1. the node reached the peer'
	);
	// counterfactual (SANDBOX_CF=trust): a receiver that trusted everything must turn rows 1 and 3 red
	if (process.env.SANDBOX_CF === 'trust') for (const p of [A, B]) await p.page.evaluate(() => window.__tp.test.v1.madeHere.madeHereDebug.trustAll(true));
	h.check((await origin(B, PEER)) !== 'here', '1. on the peer the same code is foreign, whatever its tag says');
	await setPlay(B, true);
	await h.eventually(() => slots(B), (s) => s.some((x) => x.key === 'elsewhere'), '1. the peer runs it in the foreign runtime: ' + short(await slots(B)));
	await h.eventually(() => pos(B, box), (p) => p && Math.abs(p[1] - 0.5) < 1e-6, '1. and it still runs there (y = 0.5)');
	await setPlay(B, false);
	await dropScript(A, 'peer1');
	await B.page.close();

	console.log('\n=== 2. probe rows: foreign code reaches nothing of the page ===');
	const box2 = await makeBox(A);
	// each reachable thing adds a power of two to z: 0 = none reached
	const PROBE = [
		'let n = 0;',
		"try { if (typeof fetch !== 'undefined') n += 1; } catch (e) {}",
		"try { if (typeof localStorage !== 'undefined' || typeof indexedDB !== 'undefined') n += 2; } catch (e) {}",
		"try { if (typeof XMLHttpRequest !== 'undefined' || typeof WebSocket !== 'undefined') n += 4; } catch (e) {}",
		"try { if (typeof document !== 'undefined' || typeof window !== 'undefined') n += 8; } catch (e) {}",
		"try { if (typeof navigator !== 'undefined' || typeof postMessage !== 'undefined') n += 16; } catch (e) {}",
		"try { const f = (0, eval)('this'); if (f && (f.parent || f.top || f.opener)) n += 32; } catch (e) {}",
		'object.position.z = 0.25 + n;'
	].join('\n');
	await addScript(A, 'probe', PROBE, box2);
	await setPlay(A, true);
	await h.eventually(() => pos(A, box2), (p) => p && p[2] !== 0, '2. the probe ran');
	const z = (await pos(A, box2))[2];
	h.check(z === 0.25, '2. no network, storage, page, messaging or frame handle reached (z = ' + z + ', 0.25 = none)');
	await dropScript(A, 'probe');
	await setPlay(A, false);
	// keys are a Play-only row for foreign code: outside Play the call is refused with the words
	const KEYS = 'const k = api.keys(); object.position.x = 1;';
	const box3 = await makeBox(A);
	await addScript(A, 'keys', KEYS, box3, { inputs: [] });
	const kb = await h.eventually(() => badge(A, 'keys'), (b) => !!b, '2. a key read outside Play leaves a badge', 15000).catch(() => null);
	const kbText = String((await badge(A, 'keys')) ?? '');
	console.log('keys badge:', kbText.slice(0, 200), kb ? '' : '(none)');
	h.check(/Play only|not made on this device|not available/i.test(kbText), '2. outside Play a foreign key read is refused: ' + kbText.slice(0, 160));
	await dropScript(A, 'keys');

	console.log('\n=== 3. an over-budget foreign script is paused, the scene keeps its frame time ===');
	const box4 = await makeBox(A);
	// a fixed amount of guest work per run: tens of ms in the guest interpreter, under the 250 ms entry deadline and the loop counter
	const SLOW = 'let s = 0; for (let i = 0; i < 120000; i++) { s += Math.sin(i) * Math.cos(i); } object.position.z = base.pos[2] + 1 + 0 * s;';
	const base = await fps(A);
	await setPlay(A, true);
	const z4 = (await pos(A, box4))[2];
	// the slow script may run only a few frames before its overruns pause it (and Play puts the box back),
	// so read z on every frame instead of polling for it
	await A.page.evaluate((id) => {
		const seen = (window.__csSeen = []);
		const tick = () => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
			const o = g?.getObjectByProperty('uuid', id);
			if (o) seen.push(o.position.z);
			if (seen.length < 5000) requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	}, box4);
	await addScript(A, 'slow', SLOW, box4);
	await h.eventually(
		() => A.page.evaluate(() => window.__csSeen),
		(zs) => zs.some((z) => Math.abs(z - z4 - 1) < 1e-6),
		'3. premise: the slow script runs (z = base + 1)',
		20000
	);
	await h.eventually(() => slots(A), (s) => s.some((x) => x.key === 'elsewhere' && x.paused), '3. the foreign runtime is paused after its overruns', 30000);
	// the Play notice card (Play hides the editor toast)
	const noticeShown = async () => {
		const n = A.page.locator('#play-notice');
		return (await n.isVisible().catch(() => false)) && /was paused: it used too much time\./.test((await n.textContent().catch(() => '')) ?? '');
	};
	await h.eventually(noticeShown, (x) => x, '3. the Play notice names it', 10000);
	h.check(await A.page.locator('#play-notice').getByRole('button', { name: 'Resume' }).isVisible().catch(() => false), '3. the notice carries Resume');
	await A.page.waitForTimeout(1500);
	const zP = (await pos(A, box4))[2];
	h.check(Math.abs(zP - z4) < 1e-6, '3. while paused it does not run: the box is back at its base (z ' + zP + ', base ' + z4 + ')');
	const after = await fps(A);
	h.check(after >= Math.min(base * 0.6, base - 2), '3. the scene keeps its frame time (' + base + ' fps before, ' + after + ' while paused)');
	await dropScript(A, 'slow');
	await setPlay(A, false);
	await A.page.evaluate(() => window.__tp.test.v1.sandbox.resumeForeign('elsewhere'));
	// the same code made here: the foreign budget does not apply to it
	const SLOW_HERE = SLOW.replace('+ 1 + 0', '+ 2 + 0');
	await markHere(A, SLOW_HERE);
	const box5 = await makeBox(A);
	await setPlay(A, true);
	const before5 = await slots(A);
	const z5 = (await pos(A, box5))[2];
	await addScript(A, 'slowhere', SLOW_HERE, box5);
	await h.eventually(() => pos(A, box5), (p) => p && Math.abs(p[2] - z5 - 2) < 1e-6, '3. the made-here copy runs');
	await A.page.waitForTimeout(3000);
	const s5 = await slots(A);
	const used = (s5.find((x) => x.key === 'elsewhere')?.used ?? 0) - (before5.find((x) => x.key === 'elsewhere')?.used ?? 0);
	h.check(!s5.some((x) => x.paused) && used < 5, '3. made here: not counted against the foreign budget, not paused ' + short(s5));
	await dropScript(A, 'slowhere');
	await setPlay(A, false);

	await h.finish(browser);
});
