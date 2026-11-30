// C2 (roadmap #13): constant-rotation physics nodes. An Angular Velocity node
// alone makes its object spin under physics (implied dynamic mass 1), a Motor
// node drives every revolute joint touching its object, param edits re-apply
// LIVE mid-sim, api applyTorqueImpulse spins a dynamic body, and the motion
// replicates to a second peer as plain moves (authoritative sync).
const h = require('./helpers.cjs');

const rotOf = (page, uuid) =>
	page.evaluate(
		(uuid) =>
			new Promise((resolve) => {
				window.__tp.test.v1.objectsGroup.subscribe((g) => {
					const o = g?.getObjectByProperty('uuid', uuid);
					resolve(o ? { y: o.rotation.y, qy: o.quaternion.y, qw: o.quaternion.w } : null);
				})();
			}),
		uuid
	);

h.run(async () => {
	const browser = await h.launch();
	{
		const warm = await h.setupPage(browser, 'warm');
		await warm.page.evaluate(() => window.__tp.test.v1.physics.warmup().catch(() => {}));
		await warm.page.waitForTimeout(4000);
		await warm.ctx.close();
	}
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);

	// scene: Spinner (only an Angular Velocity node), Base + Rotor hinged about y
	// (Rotor dynamic, floats above the base so nothing brakes the motor)
	const ids = await A.page.evaluate(async () => {
		const cmd = window.__tp.test.v1.commandsHandler.sceneCommand;
		cmd('/create box');
		cmd('/create box');
		cmd('/create box');
		const group = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
		const [spinner, base, rotor] = group.children;
		spinner.name = 'Spinner';
		base.name = 'Base';
		rotor.name = 'Rotor';
		spinner.position.set(0, 0.5, 0);
		base.position.set(6, 0.5, 0);
		rotor.position.set(6, 2.2, 0);
		rotor.userData.physics = { mode: 'dynamic', mass: 1 };
		// test-health-1: since 95df3a66 ("fun-by-default primitives") every created box is DYNAMIC, so
		// the Base this scene means as an anchor had a body and the "refused on a non-dynamic body"
		// check below found one; say it is the static anchor the comment above describes
		base.userData.physics = { mode: 'static' };
		const peer = await new Promise((r) => window.__tp.test.v1.peers.subscribe(r)());
		[spinner, base, rotor].forEach((o) => {
			peer.send({ type: 'move', uuid: o.uuid, pos: o.position.toArray(), rot: [0, 0, 0], scale: [1, 1, 1] });
			if (o.userData.physics)
				peer.send({ type: 'objectParameters', parameter: 'physics', uuid: o.uuid, physics: o.userData.physics });
		});
		// hinge Rotor to Base about y (replicated jointcreate inside createJoint)
		const joint = window.__tp.test.v1.joints.createJoint('revolute', base.uuid, rotor.uuid, 'y');
		// graph: angularvelocity -> Spinner, motor -> Rotor
		const nodes = [
			{ id: 'av1', type: 'angularvelocity', position: { x: 0, y: 0 }, data: { type: 'angularvelocity', axis: 'y', speed: 3 }, class: 'w-[150px]' },
			{ id: 'selS', type: 'objectselector', position: { x: 300, y: 0 }, data: { type: 'objectselector', selected: spinner.uuid }, class: 'w-[150px]' },
			{ id: 'mo1', type: 'motor', position: { x: 0, y: 200 }, data: { type: 'motor', vel: 4, maxForce: 150 }, class: 'w-[150px]' },
			{ id: 'selR', type: 'objectselector', position: { x: 300, y: 200 }, data: { type: 'objectselector', selected: rotor.uuid }, class: 'w-[150px]' }
		];
		const edges = [
			{ id: 'e-av1-selS', source: 'av1', target: 'selS' },
			{ id: 'e-mo1-selR', source: 'mo1', target: 'selR' }
		];
		window.__tp.test.v1.flowNodes.set(nodes);
		window.__tp.test.v1.flowEdges.set(edges);
		nodes.forEach((node) => peer.send({ type: 'nodecreate', node }));
		edges.forEach((edge) => peer.send({ type: 'edgecreate', edge }));
		return { spinner: spinner.uuid, base: base.uuid, rotor: rotor.uuid, joint: joint?.id ?? null };
	});
	h.check(!!ids.joint, 'revolute joint created');
	await A.page.waitForTimeout(2500);

	// simulate on A
	await A.page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject());
	await A.page.evaluate(() => window.__tp.test.v1.physics.toggleSimulation());
	await h.eventually(
		() => A.page.evaluate(() => new Promise((r) => window.__tp.test.v1.physics.simulating.subscribe(r)())),
		(v) => v === true,
		'simulation started on A'
	);

	// the Angular Velocity node made Spinner a dynamic body (implied mass 1) that
	// picked up spin — ground friction decays the angvel itself within ~a frame,
	// so assert the body's accumulated rotation, not the live velocity
	const debugOf = () => A.page.evaluate(() => window.__tp.test.v1.physics.physicsDebug());
	await h.eventually(
		debugOf,
		(d) => {
			const s = d.find((e) => e.uuid === ids.spinner);
			return s && s.mode === 'dynamic' && s.bodyRot && Math.abs(s.bodyRot.y) > 0.02;
		},
		'Spinner is a dynamic body that picked up y spin (no Mass node wired)'
	);
	await h.eventually(
		() => rotOf(A.page, ids.spinner),
		(r) => r && Math.abs(r.qy) > 0.05,
		'Spinner visibly rotates on A'
	);

	// the Motor node spins the hinged Rotor
	await h.eventually(
		() => rotOf(A.page, ids.rotor),
		(r) => r && Math.abs(r.qy) > 0.05,
		'Motor node spins the hinged Rotor on A',
		15000
	);

	// rotation replicates to B as plain moves
	await h.eventually(
		() => rotOf(B.page, ids.spinner),
		(r) => r && Math.abs(r.qy) > 0.05,
		'Spinner rotation replicated to B',
		15000
	);
	await h.eventually(
		() => rotOf(B.page, ids.rotor),
		(r) => r && Math.abs(r.qy) > 0.05,
		'Rotor rotation replicated to B',
		15000
	);

	// LIVE re-apply: flip the Angular Velocity sign mid-sim via setNodeData
	// mac-test-health-3: friction decays the live angvel "within ~a frame" (the premise above says so and asserts the
	// accumulated rotation); this check read the live value every 400 ms and caught it only on a fast frame. It now
	// passes on the same evidence as the premise: after the edit the body TURNS THE OTHER WAY (its yaw moves negative),
	// or a poll still sees the live angvel reversed.
	const yawOf = (d) => {
		const q = d.find((e) => e.uuid === ids.spinner)?.bodyRot;
		return q ? 2 * Math.atan2(q.y, q.w) : null;
	};
	const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
	const yaw0 = yawOf(await debugOf());
	await A.page.evaluate(() => window.__tp.test.v1.nodesHandler.setNodeData('av1', { speed: -5 }));
	await h.eventually(
		async () => {
			const d = await debugOf();
			const s = d.find((e) => e.uuid === ids.spinner);
			const yaw = yawOf(d);
			return { angvelY: s?.angvel?.y ?? null, turned: yaw != null && yaw0 != null ? +wrap(yaw - yaw0).toFixed(3) : null };
		},
		(r) => (r.angvelY != null && r.angvelY < -1) || (r.turned != null && r.turned < -0.02),
		'editing the node mid-sim re-applies the angular velocity (live: the spinner turns the other way)',
		10000
	);

	// SDK torque impulse on a dynamic body (initiator-only)
	const torqued = await A.page.evaluate(
		(uuid) => window.__tp.test.v1.physics.applyTorqueImpulse(uuid, [0, 4, 0]),
		ids.rotor
	);
	h.check(torqued === true, 'applyTorqueImpulse accepted on a dynamic body');
	const refused = await A.page.evaluate(
		(uuid) => window.__tp.test.v1.physics.applyTorqueImpulse(uuid, [0, 4, 0]),
		ids.base
	);
	h.check(refused === false, 'applyTorqueImpulse refused on a non-dynamic body');

	await A.page.evaluate(() => window.__tp.test.v1.physics.stopSimulation());
	await h.finish(browser);
});
