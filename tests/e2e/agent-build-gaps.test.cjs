// gaps-ai-build-tools: the AI build gaps found while building template scenes, END TO END through the agent package
// (a real MCP stdio client spawns tools/agent/src/cli.js mcp <link>, the host approves) and read back on the HOST page.
//   1  create_objects size [w, h, d] metres on a default 2 m Box -> its scale; update_objects size on a group
//   2  create_objects material blocks: rows with one block share a call; roughness / emissive reach the host
//   3  rotationOrder YXZ (a yaw, then a tilt) -> the host holds that turn
//   4  update_objects color + emissiveIntensity on a 3D text -> its record and every material of it
//   5  create_text on + face: on the wall's front face, a few mm out, facing out; parentUuid nests it
//   6  set_material on 60 objects answers in time (timed, said)
//   7  convert_to_mesh byLook: 12 stalls in 3 looks -> one mesh, 3 draw groups (merge_static)
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/agent-build-gaps.test.cjs
const h = require('./helpers.cjs');

const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');
const BASE = h.URL.replace(/\/+$/, '');

/** what the HOST holds for one object @param {any} page @param {string} uuid */
const onHost = (page, uuid) =>
	page.evaluate((u) => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o) return null;
		o.updateMatrixWorld(true);
		const wp = o.getWorldPosition(new o.position.constructor());
		const q = o.getWorldQuaternion(new o.quaternion.constructor());
		const mats = [];
		o.traverse((c) => {
			for (const m of Array.isArray(c.material) ? c.material : c.material ? [c.material] : [])
				mats.push({ color: m.color?.getHexString?.(), rough: m.roughness, emissive: m.emissive?.getHexString?.(), ei: m.emissiveIntensity });
		});
		return {
			name: o.name,
			parent: o.parent?.uuid ?? null,
			p: o.position.toArray(),
			wp: wp.toArray(),
			q: q.toArray(),
			r: [o.rotation.x, o.rotation.y, o.rotation.z],
			s: o.scale.toArray(),
			text: o.userData.textPath ? { color: o.userData.textPath.color, emissive: o.userData.textPath.emissive } : null,
			mats
		};
	}, uuid);

const short = (v) => JSON.stringify(v ?? null).slice(0, 300);
const near = (a, b, eps = 0.01) => Math.abs(a - b) < eps;
const nearAll = (a, b, eps = 0.01) => Array.isArray(a) && a.length === b.length && a.every((v, i) => near(v, b[i], eps));

const CAP_MS = 15 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-build-gaps passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		const tools = (await B.client.listTools()).tools;
		const props = (n) => tools.find((t) => t.name === n)?.inputSchema?.properties ?? {};
		h.check(!!props('create_objects').objects?.items?.properties?.material && !!props('update_objects').updates?.items?.properties?.size, '0. the listing has create_objects material and update_objects size');
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');
		if (st?.joined !== true) throw new Error('the agent never joined: ' + short(st));

		console.log('\n=== 1. size in metres ===');
		const made = json(
			await call(B.client, 'create_objects', {
				objects: [
					{ kind: 'primitive', primitive: 'Box', name: 'Slab', size: [4, 1, 0.5], position: [0, 0.5, 0] },
					{ kind: 'primitive', primitive: 'Sphere', name: 'Ball', size: 0.5, position: [3, 0.25, 0] },
					{ kind: 'primitive', primitive: 'Box', name: 'Both', size: [1, 1, 1], scale: [2, 2, 2] }
				]
			})
		);
		const [slab, ball, both] = made.created ?? [];
		h.check(!!slab?.uuid && !!ball?.uuid, 'premise: two sized objects made: ' + short(made));
		h.check(!!both?.error && /size or scale/.test(both.error), '1. size with scale is refused, said: ' + short(both));
		await h.eventually(() => onHost(A.page, slab.uuid), (o) => nearAll(o?.s, [2, 0.5, 0.25]), '1. on the host the 2 m Box asked 4 x 1 x 0.5 m has scale 2, 0.5, 0.25', 20000);
		await h.eventually(() => onHost(A.page, ball.uuid), (o) => nearAll(o?.s, [0.25, 0.25, 0.25]), '1. a 2 m sphere asked 0.5 m has scale 0.25', 20000);
		const grp = json(await call(B.client, 'group_objects', { name: 'Pair', memberUuids: [slab.uuid, ball.uuid] }));
		const gid = grp.groupUuid ?? grp.uuid;
		h.check(!!gid, 'premise: grouped: ' + short(grp));
		const gs = json(await call(B.client, 'update_objects', { updates: [{ uuid: gid, size: [null, 2, null] }] }));
		h.check(gs.updated?.[0]?.ok === true, '1. update_objects size on a group answers ok: ' + short(gs));
		// the pair is 1 m tall (slab 0..1, ball 0..0.5): 2 m = scale y 2
		await h.eventually(() => onHost(A.page, gid), (o) => near(o?.s?.[1], 2, 0.02) && near(o?.s?.[0], 1), '1. on the host the group is scaled to 2 m tall by its whole box', 20000);

		console.log('\n=== 2. material blocks ===');
		const look = { roughness: 0.15, emissive: '#ff2200', emissiveIntensity: 2 };
		const mm = json(
			await call(B.client, 'create_objects', {
				objects: [
					{ kind: 'primitive', primitive: 'Box', name: 'Lit 1', size: [0.3, 0.3, 0.3], position: [-2, 0.15, 2], color: '#ffffff', material: look },
					{ kind: 'primitive', primitive: 'Box', name: 'Lit 2', size: [0.3, 0.3, 0.3], position: [-1, 0.15, 2], material: look },
					{ kind: 'primitive', primitive: 'Box', name: 'Rough', position: [0, 1, 2], material: { roughness: 0.9, metalness: 0.6 } },
					{ kind: 'primitive', primitive: 'Box', name: 'Odd', position: [2, 1, 2], material: { preset: 'No such preset' } }
				]
			})
		);
		const [l1, l2, rough, odd] = mm.created ?? [];
		h.check(l1?.material === true && l2?.material === true && rough?.material === true, '2. the rows say material: true: ' + short(mm));
		h.check(!!odd?.uuid && /material/.test(JSON.stringify(odd?.warnings ?? [])), '2. an out-of-range block is said on its row, the object still made: ' + short(odd));
		for (const u of [l1, l2])
			await h.eventually(() => onHost(A.page, u.uuid), (o) => near(o?.mats?.[0]?.rough, 0.15) && o?.mats?.[0]?.emissive === 'ff2200' && near(o?.mats?.[0]?.ei, 2), '2. ' + u.name + ' on the host: roughness 0.15, emissive ff2200 x2', 20000);
		await h.eventually(() => onHost(A.page, rough.uuid), (o) => near(o?.mats?.[0]?.rough, 0.9), '2. Rough on the host: roughness 0.9', 20000);

		console.log('\n=== 3. rotationOrder ===');
		const yawTilt = json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Canopy', size: [2, 0.1, 1], position: [0, 3, -3], rotationDeg: [20, 90, 0], rotationOrder: 'YXZ' }] }));
		const can = yawTilt.created?.[0];
		h.check(!!can?.uuid && !can.error, 'premise: canopy made: ' + short(yawTilt));
		// a yaw of 90 then a tilt of 20 about the TURNED x: three's Euler(20deg, 90deg, 0, 'YXZ')
		const want = await A.page.evaluate(() => {
			const THREE = window.__tp?.test?.v1?.THREE;
			return THREE ? new THREE.Quaternion().setFromEuler(new THREE.Euler((20 * Math.PI) / 180, Math.PI / 2, 0, 'YXZ')).toArray() : null;
		});
		const yq = [0, Math.sin(Math.PI / 4), 0, Math.cos(Math.PI / 4)];
		const xq = [Math.sin(Math.PI / 18), 0, 0, Math.cos(Math.PI / 18)];
		// q = yq * xq (Hamilton), when the page has no THREE handle
		const mulq = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
		const wq = want ?? mulq(yq, xq);
		const sameQ = (a, b) => Array.isArray(a) && Math.abs(Math.abs(a.reduce((n, v, i) => n + v * b[i], 0)) - 1) < 1e-4;
		await h.eventually(() => onHost(A.page, can.uuid), (o) => sameQ(o?.q, wq), '3. on the host the canopy is yawed 90 then tilted 20 about its turned x', 20000);

		console.log('\n=== 4. colour and glow on a 3D text ===');
		const tx = json(await call(B.client, 'create_text', { text: 'NEON', solid: true, depth: 0.05, position: [0, 1.5, 3], color: '#2244ff' }));
		const tid = tx.created?.uuid;
		h.check(!!tid, 'premise: solid text made: ' + short(tx));
		await h.eventually(() => onHost(A.page, tid), (o) => (o?.mats?.length ?? 0) >= 2, 'premise: the solid text has face + side materials on the host', 30000);
		const tu = json(await call(B.client, 'update_objects', { updates: [{ uuid: tid, color: '#ff00aa', materialParams: { emissiveIntensity: 2, roughness: 0.3 } }] }));
		h.check(tu.updated?.[0]?.ok === true, '4. update_objects color + glow on a text answers ok (no "several materials"): ' + short(tu));
		await h.eventually(() => onHost(A.page, tid), (o) => o?.text?.color === '#ff00aa' && near(o?.text?.emissive, 2) && (o?.mats ?? []).length >= 2 && o.mats.every((m) => m.ei > 0), '4. on the host the record says #ff00aa glow 2, every material (face + sides) glows', 30000);

		console.log('\n=== 5. text on a face, text nested ===');
		const wallMade = json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Wall', size: [4, 2.5, 0.2], position: [5, 1.25, 0], rotationDeg: [0, 90, 0] }] }));
		const wall = wallMade.created?.[0]?.uuid;
		h.check(!!wall, 'premise: wall made');
		const lab = json(await call(B.client, 'create_text', { text: 'EXIT', on: wall, face: 'front' }));
		const lid = lab.created?.uuid;
		h.check(!!lid && !lab.error, '5. create_text on: wall answers a text: ' + short(lab));
		// the wall's front (+Z) turned 90 about y faces +x: its face is at x = 5.1, the label a few mm past it, facing +x
		await h.eventually(() => onHost(A.page, lid), (o) => !!o && near(o.wp[0], 5.103, 0.004) && near(o.wp[1], 1.25) && near(o.wp[2], 0), '5. on the host the label sits on the wall\'s front face, 3 mm out', 20000);
		await h.eventually(() => onHost(A.page, lid), (o) => sameQ(o?.q, [0, Math.sin(Math.PI / 4), 0, Math.cos(Math.PI / 4)]), '5. the label faces out of the face (+x), upright', 20000);
		const nest = json(await call(B.client, 'create_text', { text: 'IN', parentUuid: wall, position: [0, 0.5, 0.2] }));
		const nid = nest.created?.uuid;
		await h.eventually(() => onHost(A.page, nid), (o) => o?.parent === wall && nearAll(o?.p, [0, 0.5, 0.2]), '5. parentUuid: nested in the wall at the LOCAL position given', 20000);
		const bad = json(await call(B.client, 'create_text', { text: 'X', on: wall, position: [0, 0, 0] }));
		h.check(!!bad.error, '5. on with a position is refused: ' + short(bad));

		console.log('\n=== 6. set_material on 60 objects answers in time ===');
		const many = json(await call(B.client, 'create_objects', { objects: Array.from({ length: 60 }, (_, i) => ({ kind: 'primitive', primitive: 'Box', name: 'Crate ' + i, size: 0.2, position: [(i % 10) * 0.4 - 2, 0.1, -6 - Math.floor(i / 10) * 0.4] })) }));
		const ids = (many.created ?? []).map((c) => c.uuid).filter(Boolean);
		h.check(ids.length === 60, 'premise: 60 crates');
		const t0 = Date.now();
		const sm = json(await call(B.client, 'set_material', { objects: ids, roughness: 0.4, metalness: 0.2, color: '#886644' }));
		const ms = Date.now() - t0;
		console.log('     set_material on 60 objects: ' + ms + ' ms');
		h.check((sm.updated?.length ?? 0) === 60 && ms < 60000, '6. set_material on 60 answered in ' + ms + ' ms: ' + short(sm).slice(0, 120));

		console.log('\n=== 7. merge static parts by look (merge_static) ===');
		const stalls = json(
			await call(B.client, 'create_objects', {
				objects: Array.from({ length: 12 }, (_, i) => ({ kind: 'primitive', primitive: 'Box', name: 'Stall ' + i, size: [0.5, 0.5, 0.5], position: [i * 0.7 - 4, 0.25, 6], color: ['#aa3311', '#3355aa', '#ccbb88'][i % 3], material: { roughness: 0.7 } }))
			})
		);
		const sids = (stalls.created ?? []).map((c) => c.uuid).filter(Boolean);
		h.check(sids.length === 12, 'premise: 12 stalls in three colours');
		const cv = json(await call(B.client, 'convert_to_mesh', { objects: sids, name: 'Market', byLook: true }));
		const mid = cv.created?.[0]?.uuid;
		h.check(!!mid && cv.created?.[0]?.drawCalls === 3 && cv.created?.[0]?.materials === 3, '7. 12 stalls in 3 looks merge into one mesh drawn in 3 calls: ' + short(cv));
		await h.eventually(
			() => A.page.evaluate((u) => {
				/** @type {any} */ let g;
				window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
				const o = g?.getObjectByProperty('uuid', u);
				return o ? { groups: o.geometry.groups.length, mats: Array.isArray(o.material) ? o.material.length : 1 } : null;
			}, mid),
			(o) => o?.groups === 3 && o?.mats === 3,
			'7. on the host the merged mesh has 3 draw groups and 3 materials',
			20000
		);
		const plain = json(await call(B.client, 'create_objects', { objects: [0, 1, 2, 3].map((i) => ({ kind: 'primitive', primitive: 'Box', name: 'Post ' + i, size: 0.2, position: [i, 0.1, 8], color: '#777777' })) }));
		const pids = (plain.created ?? []).map((c) => c.uuid);
		const cv2 = json(await call(B.client, 'convert_to_mesh', { objects: pids, name: 'Posts' }));
		h.check(!!cv2.created?.[0]?.uuid && cv2.created[0].drawCalls === undefined, '7. counterfactual: without byLook the answer is as before (no drawCalls): ' + short(cv2));
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
		try {
			if (B.transport.pid) process.kill(B.transport.pid);
		} catch {}
	}
	await bounded(h.finish(browser), 30000);
	process.exit(2);
});
