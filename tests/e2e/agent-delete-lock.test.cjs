// fix-speed-hinge — AN AGENT'S DELETE MUST NOT LOCK WHAT IT JUST MADE. A new group is selected on the page that made
// it, without a lock. Deleting something ELSE put that selection back as a normal one, which took the lock; the host
// then gave the held object no physics body, so a pendulum hung still in every later run, hinge or no hinge, while
// everything else fell, and nothing said why (a copy of it, with a new uuid, worked).
//   1  a hinged pendulum swings; the agent deletes a table; the host holds no lock of the agent's; it swings again
//   2  the person's own lock survives their delete of something else (the agent's edit is still skipped)
//   3  a run that leaves out an object someone holds says so, by name, in control_simulation's answer
// Run: e2e-slot --dev <tree> 5981 -- node tests/e2e/agent-delete-lock.test.cjs
const h = require('./helpers.cjs');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');
const BASE = h.URL.replace(/\/+$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1000, height: 700 } } });
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	await h.approveButton(A.page).click({ timeout: 120000 });
	await h.eventually(async () => changed, (n) => n > 0, 'the agent is in (its tools arrived)', 60000);
	const tool = async (name, args) => json(await call(B.client, name, args));
	await h.eventually(() => tool('status', {}), (s) => s.joined && !s.loading, 'the agent has the scene', 60000);

	const locks = () => A.page.evaluate(() => new Promise((r) => window.__tp.test.v1.lockedObjects.subscribe((l) => r(l.map((x) => x[1])))()));
	const angle = (uuid) =>
		A.page.evaluate((u) => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
			return g.getObjectByProperty('uuid', u).rotation.z;
		}, uuid);
	/** start, watch the pendulum for ~1 s on the host, reset @param {string} uuid */
	const swing = async (uuid) => {
		const start = await angle(uuid);
		const answer = await tool('control_simulation', { action: 'start' });
		let most = 0;
		for (let i = 0; i < 10; i++) {
			await sleep(100);
			most = Math.max(most, Math.abs((await angle(uuid)) - start));
		}
		await tool('control_simulation', { action: 'reset' });
		return { most: Math.round(most * 100) / 100, answer };
	};

	console.log('\n=== 1. the pendulum swings after the agent deletes something else ===');
	const made = await tool('create_objects', {
		objects: [
			{ kind: 'primitive', primitive: 'Cylinder', params: [0.06, 0.06, 1.8], name: 'Bar', position: [0, 3.65, 0], rotationDeg: [90, 0, 0] },
			{ kind: 'primitive', primitive: 'Cylinder', params: [0.035, 0.035, 1.6], name: 'Rod', position: [-0.706, 3.27, 0], rotationDeg: [0, 0, -62] },
			{ kind: 'primitive', primitive: 'Sphere', params: [0.26], name: 'Bob', position: [-1.41, 2.9, 0] },
			{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'Table', position: [4, 0.5, 0] },
			{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'Shelf', position: [6, 0.5, 0] }
		],
		groups: [{ name: 'Pendulum', members: ['Rod', 'Bob'], pivot: [0, 3.65, 0] }]
	});
	const bar = made.ids?.Bar;
	const table = made.ids?.Table;
	const shelf = made.ids?.Shelf;
	const pendulum = made.groups?.Pendulum;
	h.check(!!bar && !!table && !!shelf && !!pendulum, '1. the parts and the pendulum group are made (' + JSON.stringify(made).slice(0, 200) + ')');
	await tool('set_physics', { updates: [{ uuid: pendulum, mode: 'dynamic', mass: 2.5, collider: 'compound' }] });
	const joint = await tool('create_joints', { joints: [{ kind: 'revolute', a: bar, b: pendulum, axis: 'y', anchor: [0, 3.65, 0], contacts: false }] });
	h.check(joint.joints?.[0]?.id, '1. it hangs on a hinge');
	const first = await swing(pendulum);
	h.check(first.most > 0.3, '1. it swings (' + first.most + ' rad)');
	const gone = await tool('delete_objects', { uuids: [table] });
	h.check(gone.deleted === 1, '1. the agent deletes the table');
	await sleep(500);
	h.check((await locks()).length === 0, '1. the host sees no lock of the agent\'s (' + JSON.stringify(await locks()) + ')');
	const second = await swing(pendulum);
	h.check(second.most > 0.3, '1. the pendulum still swings (' + second.most + ' rad)');
	h.check(!/stays? still/.test(second.answer.warning ?? ''), '1. and the answer names nothing left out');

	const kit = await tool('create_objects', {
		objects: [
			{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'Crate', position: [8, 0.5, 0] },
			{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'Lid', position: [8, 1.5, 0] }
		],
		groups: [{ name: 'Chest', members: ['Crate', 'Lid'] }]
	});
	await tool('delete_objects', { uuids: [kit.groups.Chest] });
	const back = await tool('history', { action: 'undo' });
	h.check(back.undone?.length === 1, '1. the agent deletes the group it just made and undoes that');
	await sleep(500);
	h.check((await locks()).length === 0, '1. the group is back without a lock (' + JSON.stringify(await locks()) + ')');

	console.log('\n=== 2. a person\'s lock survives their own delete of something else ===');
	await A.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), bar);
	const skipped = async () => {
		const r = await tool('update_objects', { updates: [{ uuid: bar, color: '#ff0000' }] });
		return String(r.updated?.[0]?.skipped ?? r.updated?.[0]?.error ?? r.error ?? '');
	};
	await h.eventually(skipped, (t) => /locked by/.test(t), '2. the person holds the bar: the agent\'s edit is skipped', 10000);
	await A.page.evaluate((u) => window.__tp.test.v1.objectActions.deleteObjectsByUuid([u]), shelf);
	await sleep(700);
	h.check(/locked by/.test(await skipped()), '2. and still held after they delete the shelf');
	await A.page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject());

	console.log('\n=== 3. a run names what it leaves out ===');
	await A.page.evaluate((u) => window.__tp.test.v1.lockedObjects.update((l) => [...l, ['someone-else', u]]), pendulum);
	await tool('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [0.3, 0.3, 0.3], name: 'Faller', position: [3, 4, 0], mass: 1 }] });
	const held = await swing(pendulum);
	h.check(held.answer.simulating === true && held.most < 0.01, '3. the run starts and the held pendulum stays still');
	h.check(/"Pendulum" stays still/.test(held.answer.warning ?? ''), '3. the answer says so by name (' + (held.answer.warning ?? 'no warning') + ')');

	await bounded(B.client.close().catch(() => {}), 10000);
	await h.finish(browser);
});
