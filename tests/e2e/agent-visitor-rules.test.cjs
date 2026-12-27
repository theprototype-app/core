// WHAT VISITORS MAY CLICK, as data, through the agent package: a REAL MCP stdio client sets the game's rule and marks a thing
// with update_objects; the HOST page has both, and so does a person who joins afterwards. Nothing here lets a visitor click
// (that comes with the host's own checks).
// Run: e2e-slot --dev <tree> 6931 -- node tests/e2e/agent-visitor-rules.test.cjs
const h = require('./helpers.cjs');
const { startBridge, call, json } = require('./lib/agentBridge.cjs');
const BASE = h.URL.replace(/\/+$/, '');
const short = (v) => JSON.stringify(v ?? null).slice(0, 300);

setTimeout(() => {
	console.error('SCRIPT FAILED: agent-visitor-rules passed its 8 min cap');
	process.exit(2);
}, 480000).unref();

/** the rule and the mark as one page holds them */
const held = (page, uuid) =>
	page.evaluate((u) => {
		const s = window.__tp.test.v1;
		let play, g;
		s.scenePhysics.scenePlay.subscribe((x) => (play = x))();
		s.objectsGroup.subscribe((x) => (g = x))();
		return JSON.stringify({ rule: play.visitors ?? null, mark: g?.getObjectByProperty('uuid', u)?.userData.visitorClick ?? null });
	}, uuid);
const both = (rule, mark) => JSON.stringify({ rule, mark });

h.run(async () => {
	const browser = await h.launch();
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
	const made = json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'Door', position: [0, 0.5, 0] }] }));
	const door = made.created?.[0]?.uuid;
	h.check(!!door, 'premise: the agent made a door: ' + short(made));
	await h.eventually(() => held(A.page, door), (v) => v === both(null, null), '1. a scene starts with touch only and nothing marked', 20000);
	const set = async (uuid, fields) => json(await call(B.client, 'update_objects', { updates: [{ uuid, set: fields }] }));

	const lone = await set(door, { 'visitorClick.reach': 2 });
	h.check(/visitorClick\.on/.test(JSON.stringify(lone)) && (await held(A.page, door)) === both(null, null), '2. a reach alone marks nothing, and the answer says what is missing: ' + short(lone));
	const marked = await set(door, { 'visitorClick.on': true, 'visitorClick.reach': 2, 'visitorClick.once': true });
	h.check(!marked.error, '2. update_objects marks the door: ' + short(marked));
	await h.eventually(() => held(A.page, door), (v) => v === both(null, { v: 1, reach: 2, once: true }), '2. the host has the mark', 20000);

	const asked = (await set('scene', { 'play.visitors.mode': 'marked', 'play.visitors.wait': 2 })).updated?.[0];
	h.check(asked?.needsConfirm === true && !!asked.confirmId, '3. the rule of the game asks the host first: ' + short(asked));
	h.check((await held(A.page, door)) === both(null, { v: 1, reach: 2, once: true }), '3. nothing has changed before Allow');
	await A.page.locator('.tp-toast', { hasText: 'play.visitors.mode' }).getByRole('button', { name: 'Allow', exact: true }).click({ timeout: 30000 });
	const ruled = json(await call(B.client, 'update_objects', { updates: [{ uuid: 'scene', confirmId: asked.confirmId, wait: 30 }] }));
	const all = both({ v: 1, mode: 'marked', reach: 3, wait: 2 }, { v: 1, reach: 2, once: true });
	await h.eventually(() => held(A.page, door), (v) => v === all, '3. the host has the rule of the game: ' + short(ruled), 20000);
	const wide = await set('scene', { 'play.visitors.reach': 500 });
	h.check((await held(A.page, door)) === all, '3. a reach out of range changes nothing: ' + short(wide));

	const C = await h.setupPage(browser, 'late');
	await h.connect(C, A);
	await h.eventually(() => held(C.page, door), (v) => v === all, '4. somebody who joins later has both', 60000);

	await set(door, { 'visitorClick.on': false });
	for (const [who, p] of [['host', A.page], ['late joiner', C.page]]) await h.eventually(() => held(p, door), (v) => v === both({ v: 1, mode: 'marked', reach: 3, wait: 2 }, null), `5. the mark is off again: ${who}`, 20000);
	await B.client.close().catch(() => {});
	await h.finish(browser);
});
