// WORLD SOUNDS through the agent package: a REAL MCP stdio client gives a floor a surface with update_objects, and the drop on it
// sounds different on the HOST page. The scene's switch and a wrong word are checked on the same path.
// Run: e2e-slot --dev <tree> 7231 -- node tests/e2e/agent-world-sounds.test.cjs
const h = require('./helpers.cjs');
const { startBridge, call, json } = require('./lib/agentBridge.cjs');
const BASE = h.URL.replace(/\/+$/, '');
const short = (v) => JSON.stringify(v ?? null).slice(0, 300);

setTimeout(() => {
	console.error('SCRIPT FAILED: agent-world-sounds passed its 8 min cap');
	process.exit(2);
}, 480000).unref();

h.run(async () => {
	const browser = await h.launch({ args: h.AUDIO_ARGS });
	const A = await h.setupPage(browser, 'host');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	await h.approveButton(A.page).click({ timeout: 120000 });
	await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived', 60000);
	let st = null;
	for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
		st = json(await call(B.client, 'status'));
		if (!(st.joined && !st.loading)) await h.sleep(1000);
	}
	h.check(st?.joined === true, 'premise: the agent joined');
	const made = json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [4, 0.2, 4], name: 'Slab', position: [0, 0.1, 0] }, { kind: 'primitive', primitive: 'Box', params: [0.5, 0.5, 0.5], name: 'Thing', position: [0, 2.5, 0] }] }));
	const [slab, thing] = [made.created?.[0]?.uuid, made.created?.[1]?.uuid];
	h.check(!!slab && !!thing, 'premise: the agent made a slab and a thing: ' + short(made));
	await h.eventually(() => A.page.evaluate((u) => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const [a, b] = u.map((x) => g.getObjectByProperty('uuid', x));
		if (!a || !b) return false;
		s.physics.setPhysicsFor(a.uuid, { mode: 'static' });
		s.physics.setPhysicsFor(b.uuid, { mode: 'dynamic', mass: 2 });
		return true;
	}, [slab, thing]), (v) => v, 'premise: the host has both', 20000);
	const set = async (uuid, fields) => json(await call(B.client, 'update_objects', { updates: [{ uuid, set: fields }] }));
	const tag = (uuid) => A.page.evaluate((u) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		return g.getObjectByProperty('uuid', u)?.userData.surface?.type ?? null;
	}, uuid);
	/** drop the thing once and name what the host heard */
	const drop = async () => {
		const since = await A.page.evaluate((u) => {
			const s = window.__tp.test.v1;
			let g;
			s.objectsGroup.subscribe((x) => (g = x))();
			const o = g.getObjectByProperty('uuid', u);
			o.position.set(0, 2.5, 0); // a stopped simulation leaves it where it fell
			o.rotation.set(0, 0, 0);
			s.physics.toggleSimulation();
			return performance.now();
		}, thing);
		await h.eventually(() => A.page.evaluate(() => !!window.__tp.test.v1.worldSound.worldSoundsNow()), (v) => v, 'the sounds are loaded', 30000);
		await A.page.waitForTimeout(3000);
		await A.page.evaluate(() => window.__tp.test.v1.physics.toggleSimulation());
		return A.page.evaluate((t0) => window.__tp.test.v1.worldSound.worldSoundsNow().worldSoundDebug().last.filter((x) => x.t >= t0).map((x) => x.surface), since);
	};
	await drop(); // loads it
	for (const surface of ['metal', 'snow', 'glass', 'grass']) {
		const r = await set(slab, { 'surface.type': surface });
		h.check(!r.error, `update_objects sets surface.type ${surface}: ${short(r)}`);
		await h.eventually(() => tag(slab), (v) => v === surface, `the host has ${surface}`, 20000);
		const heard = await drop();
		h.check(heard.includes(surface), `the drop sounds of ${surface} (${heard.join(' ')})`);
	}
	// every other part of it, and the scene's own choices
	const parts = { 'surface.version': 'recorded', 'surface.volume': 0.5, 'surface.pitch': -3, 'surface.soft': 0.25, 'surface.walks': false };
	const tuned = await set(slab, parts);
	h.check(!tuned.error, 'update_objects sets version, loudness, pitch, softness and walks: ' + short(tuned));
	await h.eventually(() => A.page.evaluate((u) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		return JSON.stringify(g.getObjectByProperty('uuid', u)?.userData.surface);
	}, slab), (v) => v === JSON.stringify({ type: 'grass', version: 'recorded', volume: 0.5, pitch: -3, soft: 0.25, walks: false }), 'the host has all of them', 20000);
	await set(slab, { 'surface.version': 'scene', 'surface.volume': 1, 'surface.pitch': 0, 'surface.soft': 0, 'surface.walks': true });
	const choices = { 'play.soundSet.versions.grass': 'generated', 'play.soundSet.steps.self': false };
	let scened = await set('scene', choices);
	const id = scened.updated?.[0]?.confirmId; // the scene's settings change it for everyone: the host is asked
	if (id) {
		h.check(await h.pressArmedLabel(A.page, /^\s*Allow( once)?\s*$/, { timeout: 30000 }), 'the host allows the write to the scene');
		scened = json(await call(B.client, 'update_objects', { updates: [{ uuid: 'scene', confirmId: id, wait: 30 }] }));
	}
	await h.eventually(() => A.page.evaluate(() => {
		let p;
		window.__tp.test.v1.scenePhysics.scenePlay.subscribe((x) => (p = x))();
		return JSON.stringify(p.soundSet ?? null);
	}), (v) => v === JSON.stringify({ versions: { grass: 'generated' }, quiet: ['self'] }), "the scene's own choices reach the host: " + short(scened), 20000);
	const bad = await set(slab, { 'surface.type': 'lava' });
	h.check((await tag(slab)) === 'grass', 'an unknown surface changes nothing: ' + short(bad));
	await set(slab, { 'surface.type': 'auto' });
	await h.eventually(() => tag(slab), (v) => v === null, 'auto takes the tag off', 20000);
	await B.client.close().catch(() => {});
	await h.finish(browser);
});
