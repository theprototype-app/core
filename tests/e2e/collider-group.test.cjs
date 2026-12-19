// A group's per-part collider and a trigger inside a group, in the real app: a new group (Group objects, the
// AI's group_objects) is stamped per part and a peer gets the stamp; the run gives it one shape per member
// (two cuboids, with the one box as the counterfactual: a ball dropped in the gap between the members lands
// on the ground, or on top of the box); the Inspector offers "Per part" on a group; a trigger inside the
// group gets its own pass-through body where it stands in the world; set_physics says nothing about a
// grouped trigger, still warns for a grouped body, and warns when the group around a trigger is one box.
const h = require('./helpers.cjs');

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

	// two stalls 10 m apart, a trigger pad between them, a ball above the gap
	const made = await A.page.evaluate(async () => {
		const t = window.__tp.test.v1;
		const cmd = t.commandsHandler.sceneCommand;
		let g;
		t.objectsGroup.subscribe((v) => (g = v))();
		const add = (command, name, at, scale) => {
			const before = new Set(g.children.map((c) => c.uuid));
			cmd(command);
			const o = g.children.find((c) => !before.has(c.uuid));
			o.name = name;
			o.position.set(at[0], at[1], at[2]);
			if (scale) o.scale.set(scale[0], scale[1], scale[2]);
			o.updateMatrixWorld(true);
			return o;
		};
		const left = add('/create Box', 'StallLeft', [-5, 0.5, 0]);
		const right = add('/create Box', 'StallRight', [5, 0.5, 0]);
		const pad = add('/create Box', 'Pad', [0, 0.25, 0], [1, 0.5, 1]);
		const ball = add('/create Sphere 0.2', 'Ball', [0, 4, 0]);
		window.__ball = ball;
		window.__park = () => {
			ball.position.set(0, 4, 0);
			ball.quaternion.set(0, 0, 0, 1);
			ball.updateMatrixWorld(true);
		};
		t.physics.setPhysicsFor(ball.uuid, { mode: 'dynamic', mass: 1, collider: 'sphere' });
		// the real entry: select the three and Group objects
		t.objectActions.applySelectionSet([left.uuid, right.uuid, pad.uuid]);
		const groupUuid = t.objectActions.groupSelection();
		const group = g.getObjectByProperty('uuid', groupUuid);
		window.__group = group;
		window.__pad = pad;
		t.objectActions.deselectObject();
		return { groupUuid, hint: group.userData.colliderHint, members: group.children.length, pad: pad.uuid, left: left.uuid };
	});
	h.check(made.members === 3, `Group objects made a group of the three (${made.members})`);
	h.check(made.hint === 'compound', `a new group is stamped per part (${made.hint})`);
	await h.eventually(
		() =>
			B.page.evaluate((uuid) => {
				let g;
				window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
				const o = g.getObjectByProperty('uuid', uuid);
				return o ? { hint: o.userData.colliderHint ?? null, members: o.children.length } : null;
			}, made.groupUuid),
		(v) => v && v.hint === 'compound' && v.members === 3,
		'the peer holds the group with the same stamp',
		20000
	);

	// --- 1) the Inspector offers Per part on a group and shows it as the pick
	await A.page.evaluate((uuid) => window.__tp.test.v1.objectActions.selectObject(uuid, true), made.groupUuid);
	await h.eventually(() => A.page.evaluate(() => !!document.querySelector('#physics-collider')), (v) => v, 'the Inspector opens on the group', 15000);
	const options = await A.page.evaluate(async () => {
		const sel = document.querySelector('#physics-collider');
		const label = sel.textContent.trim();
		sel.click();
		await new Promise((r) => setTimeout(r, 250));
		const opts = [...document.querySelectorAll('.ts-list .ts-opt')].map((o) => o.textContent.trim());
		sel.click();
		return { label, opts };
	});
	h.check(options.opts.includes('Per part'), `a group is offered Per part (${JSON.stringify(options.opts)})`);
	h.check(/Per part/.test(options.label), `the new group shows Per part (${options.label})`);
	await A.page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject());

	const start = async () => {
		await A.page.evaluate(() => window.__tp.test.v1.physics.toggleSimulation());
		await h.eventually(
			() => A.page.evaluate(() => new Promise((r) => window.__tp.test.v1.physics.simulating.subscribe(r)())),
			(v) => v === true,
			'simulation started'
		);
	};
	const stop = async () => {
		await A.page.evaluate(() => window.__tp.test.v1.physics.toggleSimulation());
		await A.page.waitForTimeout(400);
		await A.page.evaluate(() => window.__park());
	};
	const fixedOf = (name) =>
		A.page.evaluate((n) => window.__tp.test.v1.physics.physicsWorldDebug().fixed.find((f) => f.name === n) ?? null, name);
	/** where the ball comes to rest */
	const rest = () =>
		A.page.evaluate(async () => {
			const p = window.__tp.test.v1.physics;
			const t0 = Date.now();
			let still = 0;
			while (Date.now() - t0 < 20000) {
				await new Promise((r) => setTimeout(r, 200));
				const v = p.physicsDebug().find((b) => b.uuid === window.__ball.uuid)?.linvel;
				const speed = v ? Math.hypot(v.x, v.y, v.z) : 1;
				still = Date.now() - t0 > 800 && speed < 0.05 ? still + 1 : 0;
				if (still >= 3) break;
			}
			return window.__ball.position.y;
		});

	// --- 2) the pad is a solid part: three cuboids, the ball rests on the pad (top 0.5)
	await start();
	const three = await fixedOf('Selection Group');
	h.check(JSON.stringify(three?.shapes) === '["Cuboid","Cuboid","Cuboid"]', `the group is one cuboid per member (${JSON.stringify(three?.shapes)})`);
	const onPad = await rest();
	h.check(Math.abs(onPad - 0.7) < 0.08, `the ball rests on the pad between the stalls (y ${onPad.toFixed(2)})`);
	await stop();

	// --- 3) the pad becomes a trigger through the AI tool: no warning, its own pass-through body, the ball falls through it
	const sensorAnswer = await A.page.evaluate(
		(uuid) => window.__tp.test.v1.aiTools.executeAiTool('set_physics', { updates: [{ uuid, sensor: true }] }, { physics: true }),
		made.pad
	);
	h.check(!/will not simulate|nothing can get in/.test(JSON.stringify(sensorAnswer)), `set_physics on a grouped trigger warns of nothing (${JSON.stringify(sensorAnswer).slice(0, 200)})`);
	const bodyAnswer = await A.page.evaluate(
		(uuid) => window.__tp.test.v1.aiTools.executeAiTool('set_physics', { updates: [{ uuid, friction: 0.4 }] }, { physics: true }),
		made.left
	);
	h.check(/will not simulate/.test(JSON.stringify(bodyAnswer)), 'set_physics on a grouped body still says it will not simulate');
	// move the group so the trigger's world place is not its local one
	await A.page.evaluate(() => {
		window.__group.position.x += 2;
		window.__group.updateMatrixWorld(true);
		window.__ball.position.x += 2;
		const park = window.__park;
		window.__park = () => {
			park();
			window.__ball.position.x = window.__group.position.x;
			window.__ball.updateMatrixWorld(true);
		};
		window.__park();
	});
	await start();
	const two = await fixedOf('Selection Group');
	h.check(JSON.stringify(two?.shapes) === '["Cuboid","Cuboid"]', `the trigger is no longer part of the group's solid shape (${JSON.stringify(two?.shapes)})`);
	const padBody = await fixedOf('Pad');
	h.check(padBody?.colliders === 1, `the grouped trigger has its own body (${JSON.stringify(padBody)})`);
	const padOwner = await A.page.evaluate(() => {
		const p = window.__tp.test.v1.physics;
		const world = p.physicsRuntime().world;
		let found = null;
		world.forEachCollider((c) => {
			const owner = p.colliderOwnerOf(c.handle);
			if (owner?.uuid === window.__pad.uuid) found = { sensor: c.isSensor(), x: c.translation().x, y: c.translation().y };
		});
		const at = window.__pad.getWorldPosition(window.__pad.position.clone());
		return { found, wantX: at.x, localX: window.__pad.position.x };
	});
	h.check(!!padOwner.found?.sensor, `its collider is a trigger (${JSON.stringify(padOwner.found)})`);
	h.check(Math.abs((padOwner.found?.x ?? 99) - padOwner.wantX) < 0.01 && Math.abs(padOwner.wantX - padOwner.localX) > 1, `it stands at the pad's world place, not its place in the group (x ${padOwner.found?.x}, world ${padOwner.wantX}, local ${padOwner.localX})`);
	const through = await rest();
	h.check(Math.abs(through - 0.2) < 0.08, `the ball falls through the trigger onto the ground (y ${through.toFixed(2)})`);
	await stop();

	// --- 4) the counterfactual: one box on purpose catches the ball on top of the group, and the tool says the trigger is boxed in
	await A.page.evaluate((uuid) => window.__tp.test.v1.physics.setPhysicsFor(uuid, { collider: 'box' }), made.groupUuid);
	const boxedAnswer = await A.page.evaluate(
		(uuid) => window.__tp.test.v1.aiTools.executeAiTool('set_physics', { updates: [{ uuid, sensor: true }] }, { physics: true }),
		made.pad
	);
	h.check(/nothing can get in/.test(JSON.stringify(boxedAnswer)), 'set_physics says a trigger inside a one-box group cannot be reached');
	await start();
	const one = await fixedOf('Selection Group');
	h.check(JSON.stringify(one?.shapes) === '["Cuboid"]', `Box on a group is one box around it (${JSON.stringify(one?.shapes)})`);
	const onBox = await rest();
	h.check(Math.abs(onBox - 1.2) < 0.08, `the ball rests on top of the one box (y ${onBox.toFixed(2)})`);
	await stop();

	// --- 5) the AI's group_objects stamps its group too, and compound is a pick set_physics takes
	const ai = await A.page.evaluate(async (uuid) => {
		const t = window.__tp.test.v1;
		const answer = await t.aiTools.executeAiTool('group_objects', { memberUuids: [window.__ball.uuid], name: 'AI set' });
		let g;
		t.objectsGroup.subscribe((v) => (g = v))();
		const group = g.getObjectByProperty('uuid', answer.groupUuid);
		const back = await t.aiTools.executeAiTool('set_physics', { updates: [{ uuid, collider: 'compound' }] }, { physics: true });
		return { hint: group?.userData?.colliderHint ?? null, groupUuid: answer.groupUuid, collider: g.getObjectByProperty('uuid', uuid).userData.physics.collider, back: JSON.stringify(back).slice(0, 160) };
	}, made.groupUuid);
	h.check(ai.hint === 'compound', `group_objects stamps its group per part (${ai.hint})`);
	h.check(ai.collider === 'compound', `set_physics takes collider compound (${ai.collider}; ${ai.back})`);
	await h.eventually(
		() =>
			B.page.evaluate((uuid) => {
				let g;
				window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
				return g.getObjectByProperty('uuid', uuid)?.userData?.colliderHint ?? null;
			}, ai.groupUuid),
		(v) => v === 'compound',
		"the peer holds the AI's group with the stamp",
		20000
	);

	await h.finish(browser);
});
