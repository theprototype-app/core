// LIGHT PROBES end to end (two real peers): moving objects take baked bounce light from a probe grid
// the same Bake light run makes.
//
//   1. a room on a bright floor, a sun, one physics box (Mover) and its static twin (Statue)
//   2. the agent bakes (bake_light, probes default): the record carries a grid, Mover takes probe
//      light, no lightmapped mesh does, the grid is a scene asset
//   3. pixels: Mover is brighter with the probe light than with it switched off (bake_light do strength
//      probes false = the counterfactual on the same object, same frame setup), and back on again
//   4. the peer holds the same grid bytes and lights Mover with the same value
//   5. moving Mover resamples it (a new value), only that mesh
//   6. ONE undo takes lightmap and grid off together; redo puts both back
//   7. through the AGENT PACKAGE (a real MCP stdio client): bake_light status reports the probes, and
//      strength probes false switches them off after the host's Allow
//   8. probes false on a bake: no grid in the record, nothing patched
//
// Bake time is printed as `PROBE_MS=` for STATUS.

const h = require('./helpers.cjs');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');
const BASE = h.URL.replace(/\/+$/, '');

/** @param {any} page @param {string} name @param {any} args */
function tool(page, name, args) {
	return page.evaluate(([n, a]) => window.__tp.test.v1.aiTools.executeAiTool(n, a), [name, args]);
}

/** h.eventually that hands back the last value it read @param {() => Promise<any>} fn @param {(v: any) => boolean} ok @param {string} label @param {number} [timeout] */
async function until(fn, ok, label, timeout = 10000) {
	const start = Date.now();
	let last;
	while (Date.now() - start < timeout) {
		last = await fn();
		if (ok(last)) break;
		await new Promise((r) => setTimeout(r, 400));
	}
	const pass = ok(last);
	if (!pass) console.log('  last: ' + JSON.stringify(last)?.slice(0, 600));
	h.check(pass, label);
	return last;
}

/** record + the probe view of a page (uuid: also that mesh's probe value) @param {any} page @param {string} [uuid] */
function probeState(page, uuid = '') {
	return page.evaluate((u) => {
		const d = window.__tp.test.v1.sceneBake.sceneBakeDebug();
		const a = window.__tp.test.v1.bakeApply.bakeApplyDebug(u);
		/** @type {any} */ let group;
		window.__tp.test.v1.objectsGroup.subscribe((g) => (group = g))();
		const lit = [];
		group.traverse((o) => {
			if (!o.isMesh) return;
			const m = Array.isArray(o.material) ? o.material[0] : o.material;
			if (m?.lightMap?.userData?.bake) lit.push(o.uuid);
		});
		return { record: d.record, probes: a.probes, lit: lit.sort(), applied: d.shown.applied };
	}, uuid);
}

/**
 * Mean rgb of the mesh's screen box, read inside one render (no screenshot): the camera is aimed at
 * the mesh for this read and put back. @param {any} page @param {string} uuid
 */
function meshPixels(page, uuid) {
	return page.evaluate((u) => {
		const v1 = window.__tp.test.v1;
		/** @type {any} */ let r, scene, cam, group;
		v1.globalRenderer.subscribe((x) => (r = x))();
		v1.globalScene.subscribe((x) => (scene = x))();
		v1.globalCamera.subscribe((x) => (cam = x))();
		v1.objectsGroup.subscribe((x) => (group = x))();
		const mesh = group.getObjectByProperty('uuid', u);
		const was = { p: cam.position.clone(), q: cam.quaternion.clone() };
		const c = mesh.getWorldPosition(mesh.position.clone());
		cam.position.set(c.x + 2.5, c.y + 1.5, c.z + 2.5);
		cam.lookAt(c);
		cam.updateMatrixWorld();
		r.render(scene, cam);
		const gl = r.getContext();
		const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
		// the middle of the mesh on screen: a small block around its projected centre
		const ndc = c.clone().project(cam);
		const cx = Math.round(((ndc.x + 1) / 2) * W), cy = Math.round(((ndc.y + 1) / 2) * H);
		const s = Math.max(4, Math.round(H / 40));
		const buf = new Uint8Array(s * s * 4);
		gl.readPixels(cx - s / 2, cy - s / 2, s, s, gl.RGBA, gl.UNSIGNED_BYTE, buf);
		cam.position.copy(was.p);
		cam.quaternion.copy(was.q);
		cam.updateMatrixWorld();
		let t = [0, 0, 0];
		for (let i = 0; i < buf.length; i += 4) for (let k = 0; k < 3; k++) t[k] += buf[i + k];
		const n = buf.length / 4;
		return t.map((x) => Math.round((x / n) * 10) / 10);
	}, uuid);
}
const sum = (/** @type {number[]} */ p) => p[0] + p[1] + p[2];

/** a scene-wide bake_light call from A: the host (B) is asked, B allows, A repeats with the id @param {any} A @param {any} B @param {any} args @param {RegExp} text */
async function allowed(A, B, args, text) {
	const asked = await tool(A.page, 'bake_light', args);
	if (!asked.needsConfirm) return asked;
	const t = B.page.locator('.tp-toast').filter({ hasText: text }).last();
	await t.waitFor({ timeout: 30000 });
	await t.getByRole('button', { name: 'Allow', exact: true }).click({ timeout: 30000 });
	return tool(A.page, 'bake_light', { confirmId: asked.confirmId, wait: 90 });
}

// a hung bake must FAIL the suite, never hold an e2e slot
setTimeout(() => {
	console.log('SCRIPT FAILED: bake-probes watchdog: the suite ran over 420 s');
	process.exit(1);
}, 420000).unref();

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await h.connect(A, B);

	// ---------------------------------------------------------------- 1. the room
	console.log('\n=== 1. a room with a moving box ===');
	const made = await A.page.evaluate(async () => {
		const t = window.__tp.test.v1.aiTools;
		const box = (name, params, position) => ({ kind: 'primitive', primitive: 'Box', name, params, position });
		const r = await t.executeAiTool('create_objects', {
			objects: [
				box('Floor', [10, 0.2, 10], [0, -0.1, 0]),
				box('WallBack', [10, 3, 0.2], [0, 1.5, -5]),
				box('Statue', [0.8, 0.8, 0.8], [-2, 0.4, 1]),
				box('Mover', [0.8, 0.8, 0.8], [1.5, 0.6, 1]),
				{ kind: 'light', light: 'directional', name: 'Sun', position: [3, 8, 2] }
			]
		});
		return (r.created ?? []).map((c) => ({ name: c.name, uuid: c.uuid }));
	});
	const uuidOf = (name) => made.find((m) => m.name === name)?.uuid;
	h.check(made.length === 5, '1.1 premise: five objects created (' + made.map((m) => m.name).join(', ') + ')');
	// Mover moves (physics, local mark on A where the bake runs); every box is white so the bounce shows;
	// the floor is bright so it sends light up
	await A.page.evaluate(([mover]) => {
		/** @type {any} */ let group;
		window.__tp.test.v1.objectsGroup.subscribe((g) => (group = g))();
		group.traverse((o) => {
			if (!o.isMesh) return;
			o.material.color.setRGB(1, 1, 1); // tokens-ok: scene material, not chrome
		});
		group.getObjectByProperty('uuid', mover).userData.physics = { mode: 'dynamic' };
	}, [uuidOf('Mover')]);
	await h.eventually(
		() => B.page.evaluate((u) => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return !!g.getObjectByProperty('uuid', u); }, uuidOf('Mover')),
		(ok) => ok === true,
		'1.2 premise: B has the room',
		20000
	);

	// ---------------------------------------------------------------- 2. bake with probes
	console.log('\n=== 2. bake (probes by default) ===');
	await A.page.evaluate(() => window.__tp.test.v1.bakeRunner.setBakeTestLimits({ atlas: 256, rays: 8, ms: 45000, probeRays: 64, maxProbes: 512 }));
	const asked = await tool(A.page, 'bake_light', { do: 'bake', quality: 'normal' });
	h.check(asked.needsConfirm === true && !!asked.confirmId, '2.1 premise: the bake asks the host first (no new question for probes)');
	const toast = B.page.locator('.tp-toast').filter({ hasText: /bake the light/ }).last();
	await toast.waitFor({ timeout: 30000 });
	await toast.getByRole('button', { name: 'Allow', exact: true }).click({ timeout: 30000 });
	const baked = await tool(A.page, 'bake_light', { confirmId: asked.confirmId, wait: 90 });
	console.log('[bake] ' + JSON.stringify(baked).slice(0, 500));
	if (baked.stats) console.log('PROBE_MS=' + baked.stats.probeMs + ' BAKE_MS=' + baked.stats.ms + ' probes=' + baked.probes);
	h.check(baked.baked === true && !baked.error, '2.2 the agent bake finished (' + (baked.error || baked.ms + ' ms') + ')');
	h.check(typeof baked.probes === 'number' && baked.probes > 8, '2.3 the agent hears how many probes light moving objects (' + baked.probes + ')');
	const a1 = await until(
		() => probeState(A.page, uuidOf('Mover')),
		(s) => !!s.probes?.grid && s.probes.meshes.includes(uuidOf('Mover')) && s.probes.compiled > 0,
		'2.4 A lights Mover from the grid (and its material compiled with the probe line)',
		20000
	);
	h.check(a1.record?.probes?.hash && a1.probes?.grid?.hash === a1.record.probes.hash, '2.5 from the record\'s grid bytes');
	h.check(a1.lit.length >= 2 && !a1.lit.includes(uuidOf('Mover')), '2.6 premise: statics carry the lightmap, Mover does not (' + a1.lit.length + ')');
	h.check(a1.probes.meshes.every((u) => !a1.lit.includes(u)), '2.7 no lightmapped mesh also takes probe light (no double bounce)');
	h.check(Array.isArray(a1.probes.sample) && a1.probes.sample.some((x) => Math.abs(x) > 1e-4), '2.8 Mover\'s probe value is not zero (' + a1.probes.sample?.slice(0, 3).map((x) => x.toFixed(3)) + ')');
	// the scene asset list rebuilds on a store change or its 5 s safety tick (a new bake record is not a trigger yet): wait for it
	await h.eventually(
		() => A.page.evaluate(() => window.__tp.test.v1.sceneAssets.sceneAssetList().map((e) => e.hash ?? e.id)),
		(assets) => JSON.stringify(assets).includes(a1.record.probes.hash),
		'2.9 the grid is a scene asset (rides a .tpscene export)',
		10000
	);

	// ---------------------------------------------------------------- 3. pixels: on vs off
	console.log('\n=== 3. pixels ===');
	const on = await meshPixels(A.page, uuidOf('Mover'));
	const off1 = await allowed(A, B, { do: 'strength', probes: false }, /moving objects off/);
	h.check(!off1.error && off1.probes === 'off', '3.1 bake_light do strength probes false switches it off (' + JSON.stringify(off1).slice(0, 160) + ')');
	await until(() => probeState(A.page), (s) => (s.probes?.meshes.length ?? 0) === 0, '3.2 ...and Mover is unhooked', 10000);
	const off = await meshPixels(A.page, uuidOf('Mover'));
	console.log('[pixels] on ' + on + ' off ' + off);
	h.check(sum(on) > sum(off) + 3, '3.3 Mover is brighter with the probe light (' + sum(on).toFixed(1) + ' vs ' + sum(off).toFixed(1) + ')');
	await h.eventually(() => probeState(B.page), (s) => s.record?.probes?.off === true, '3.4 B gets the switch', 15000);
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await until(() => probeState(A.page), (s) => s.record?.probes?.off === false && s.probes?.meshes.includes(uuidOf('Mover')), '3.5 one undo switches it back on', 10000);
	const back = await meshPixels(A.page, uuidOf('Mover'));
	h.check(Math.abs(sum(back) - sum(on)) < 1.5, '3.6 ...with the same pixels (' + sum(back).toFixed(1) + ' vs ' + sum(on).toFixed(1) + ')');

	// ---------------------------------------------------------------- 4. the peer
	console.log('\n=== 4. the peer ===');
	// B renders Mover only when its own view draws it: aim B at it once
	const b1 = await until(
		async () => {
			await meshPixels(B.page, uuidOf('Mover'));
			return probeState(B.page, uuidOf('Mover'));
		},
		(s) => s.probes?.grid?.hash === a1.record.probes.hash && Array.isArray(s.probes.sample),
		'4.1 B holds the same grid bytes and lights Mover',
		30000
	);
	const maxDiff = (b1.probes?.sample ?? []).reduce((m, x, i) => Math.max(m, Math.abs(x - a1.probes.sample[i])), 0);
	h.check(maxDiff < 1e-4, '4.2 ...with the same value as A (max diff ' + maxDiff + ')');

	// ---------------------------------------------------------------- 5. moving resamples
	console.log('\n=== 5. moving Mover ===');
	const moved = await A.page.evaluate(async ([u, statue]) => {
		/** @type {any} */ let group;
		window.__tp.test.v1.objectsGroup.subscribe((g) => (group = g))();
		const m = group.getObjectByProperty('uuid', u);
		m.position.set(-3.5, 1.2, -4.2); // into the corner by the back wall
		m.updateMatrixWorld(true);
		return !!statue;
	}, [uuidOf('Mover'), uuidOf('Statue')]);
	await meshPixels(A.page, uuidOf('Mover'));
	const a5 = await probeState(A.page, uuidOf('Mover'));
	const changed = a5.probes.sample.reduce((m, x, i) => Math.max(m, Math.abs(x - a1.probes.sample[i])), 0);
	h.check(moved && changed > 1e-3, '5.1 a moved object takes a new probe value (max change ' + changed.toFixed(4) + ')');

	// ---------------------------------------------------------------- 6. one undo step
	console.log('\n=== 6. undo the bake ===');
	// undo back past the bake: the move above was not a history step, the bake is the last one
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await until(() => probeState(A.page), (s) => s.record === null && s.lit.length === 0 && (s.probes?.meshes.length ?? 0) === 0 && !s.probes?.grid, '6.1 ONE undo takes lightmap and grid off A', 10000);
	await h.eventually(() => probeState(B.page), (s) => s.record === null && (s.probes?.meshes.length ?? 0) === 0, '6.2 ...and off B', 15000);
	const mats = await A.page.evaluate(() => {
		/** @type {any} */ let group;
		window.__tp.test.v1.objectsGroup.subscribe((g) => (group = g))();
		let own = 0;
		group.traverse((o) => {
			if (o.isMesh && String(o.material.customProgramCacheKey?.() ?? '').includes('tpProbe')) own++;
		});
		return own;
	});
	h.check(mats === 0, '6.3 every material is back to its own shader (' + mats + ' patched)');
	await A.page.evaluate(() => window.__tp.test.v1.history.redo());
	await until(() => probeState(A.page), (s) => s.record?.probes?.hash === a1.record.probes.hash && s.probes?.meshes.length > 0 && s.lit.length === a1.lit.length, '6.4 redo puts both back', 15000);

	// ---------------------------------------------------------------- 7. the agent package
	console.log('\n=== 7. through the agent package ===');
	let listed = 0;
	const bridge = await startBridge([BASE + '/#' + B.id], () => listed++);
	try {
		await h.approveButton(B.page).click({ timeout: 120000 });
		await h.eventually(async () => listed, (n) => n > 0, '7.0 premise: the host tools arrived', 60000);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(bridge.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, '7.0b premise: the agent joined');
		const ps = json(await call(bridge.client, 'bake_light', { do: 'status' }));
		h.check(ps.probes === a1.record.probes.count, '7.1 the agent reads the probe count (' + JSON.stringify(ps).slice(0, 160) + ')');
		const ask = json(await call(bridge.client, 'bake_light', { do: 'strength', probes: false }));
		h.check(ask.needsConfirm === true && !!ask.confirmId, '7.2 switching them off asks the host first (' + JSON.stringify(ask).slice(0, 160) + ')');
		const t = B.page.locator('.tp-toast').filter({ hasText: /moving objects off/ }).last();
		await t.waitFor({ timeout: 30000 });
		await t.getByRole('button', { name: 'Allow', exact: true }).click({ timeout: 30000 });
		const done = json(await call(bridge.client, 'bake_light', { confirmId: ask.confirmId, wait: 30 }));
		h.check(done.probes === 'off', '7.3 ...and after Allow they are off (' + JSON.stringify(done).slice(0, 160) + ')');
		await until(() => probeState(A.page), (s) => s.record?.probes?.off === true && (s.probes?.meshes.length ?? 0) === 0, '7.4 A shows the scene without probe light', 15000);
	} finally {
		await bounded(bridge.client.close().catch(() => {}), 10000);
	}

	// ---------------------------------------------------------------- 8. a bake without probes
	console.log('\n=== 8. probes false ===');
	const r7 = await allowed(A, B, { do: 'bake', quality: 'draft', probes: false }, /bake the light/);
	h.check(r7.baked === true && r7.probes === 'none', '8.1 probes false bakes no grid (' + JSON.stringify(r7).slice(0, 200) + ')');
	await until(() => probeState(A.page), (s) => !s.record?.probes && (s.probes?.meshes.length ?? 0) === 0, '8.2 ...and nothing takes probe light', 10000);

	await h.finish(browser);
});
