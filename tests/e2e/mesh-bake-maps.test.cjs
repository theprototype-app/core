// bake-ao-normal: "Bake from a detailed mesh" END TO END. The AI half runs through the agent bridge (a REAL MCP stdio
// client spawns `tools/agent/src/cli.js mcp <link>`, the host approves); the bake runs on the agent's page and every
// result is read back on the HOST page, so the maps crossed the wire:
//   1  bake_mesh_maps is listed; a bumpy sphere (create_mesh, smooth) over a plain UV sphere is baked into the plain
//      one's normal and AO maps: the normal map varies (the bumps) around a flat blue mean, the AO map has dark
//      creases; the counterfactual (the plain sphere's own AO) is near white everywhere
//   2  each bake has its AI log line; Undo on the lone line takes only that AO back, Undo on the pair's line takes
//      BOTH maps back (one step)
//   3  refusals: a target with no UVs, the detailed mesh as its own target, a normal map with no detailed mesh
//   4  the person's button: detailed selected, then the target (active): Inspector > Material shows
//      "Bake detail from Bumpy" (its title says the limits); it bakes the same maps; one undo takes both back, one
//      redo brings both back
// Run: APP_URL='https://localhost:<port>/' node tests/e2e/mesh-bake-maps.test.cjs
const h = require('./helpers.cjs');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');

const BASE = h.URL.replace(/\/+$/, '');
const short = (v) => JSON.stringify(v ?? null).slice(0, 240);

const CAP_MS = 10 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: mesh-bake-maps passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

/** a bumpy sphere of radius r around the origin: lat-long rings, bumps along both angles */
function bumpy(r) {
	const rings = 48, segs = 96;
	const vertices = [];
	const faces = [];
	for (let i = 0; i <= rings; i++) {
		const th = (i / rings) * Math.PI;
		for (let j = 0; j < segs; j++) {
			const ph = (j / segs) * Math.PI * 2;
			const k = r * (1 + 0.06 * Math.sin(th * 10) * Math.sin(ph * 10));
			vertices.push([+(k * Math.sin(th) * Math.cos(ph)).toFixed(5), +(k * Math.cos(th)).toFixed(5), +(k * Math.sin(th) * Math.sin(ph)).toFixed(5)]);
		}
	}
	for (let i = 0; i < rings; i++)
		for (let j = 0; j < segs; j++) {
			const a = i * segs + j, b = i * segs + ((j + 1) % segs), c = (i + 1) * segs + j, d = (i + 1) * segs + ((j + 1) % segs);
			faces.push([a, c, b], [b, c, d]);
		}
	return { vertices, faces };
}

/** the target's normal and AO maps on the host, read by pixel: mean + spread of each channel, darkest AO */
const maps = (page, uuid) =>
	page.evaluate(async (u) => {
		const T = window.__tp.test.v1;
		/** @type {any} */ let g;
		T.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o) return null;
		const m = Array.isArray(o.material) ? o.material[0] : o.material;
		const read = (tex) => {
			const img = tex?.image;
			if (!img?.width) return null;
			const c = document.createElement('canvas');
			c.width = img.width;
			c.height = img.height;
			const ctx = c.getContext('2d');
			ctx.drawImage(img, 0, 0);
			const d = ctx.getImageData(0, 0, c.width, c.height).data;
			const n = d.length / 4;
			const mean = [0, 0, 0], sq = [0, 0, 0];
			let min = 255;
			for (let i = 0; i < n; i++)
				for (let k = 0; k < 3; k++) {
					mean[k] += d[i * 4 + k];
					sq[k] += d[i * 4 + k] ** 2;
					if (k === 0) min = Math.min(min, d[i * 4]);
				}
			const out = { w: c.width, mean: mean.map((s) => Math.round(s / n)), sd: sq.map((s, k) => Math.round(Math.sqrt(Math.max(0, s / n - (mean[k] / n) ** 2)))), min };
			// share of AO pixels darker than 200 (the creases)
			let dark = 0;
			for (let i = 0; i < n; i++) if (d[i * 4] < 200) dark++;
			return { ...out, dark: Math.round((dark / n) * 1000) / 1000 };
		};
		return { normal: read(m.normalMap), ao: read(m.aoMap), hasNormal: !!m.normalMap, hasAo: !!m.aoMap };
	}, uuid);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		const tools = (await B.client.listTools()).tools;
		h.check(tools.some((t) => t.name === 'bake_mesh_maps'), '1. bake_mesh_maps is listed');
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		if (st?.joined !== true) throw new Error('the agent never joined: ' + short(st));

		const made = json(await call(B.client, 'create_objects', { objects: [
			{ kind: 'primitive', primitive: 'Sphere', name: 'Plain', position: [0, 0, 0] },
			{ kind: 'primitive', primitive: 'Sphere', name: 'Lone', position: [4, 0, 0] }
		] }));
		const [plain, lone] = (made?.created ?? []).map((x) => x.uuid);
		h.check(!!plain && !!lone, `premise: two UV spheres (${short(made)})`);
		// the detailed mesh is made the size of the plain sphere, in the same place (the origin: see the premise below)
		const radius = await A.page.evaluate((u) => {
			/** @type {any} */ let g;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
			const o = g.getObjectByProperty('uuid', u);
			o.geometry.computeBoundingSphere();
			return o.geometry.boundingSphere.radius * Math.max(o.scale.x, o.scale.y, o.scale.z);
		}, plain);
		h.check(radius > 0.1 && radius < 5, `premise: the sphere's radius is read (${radius})`);
		const mesh = json(await call(B.client, 'create_mesh', { ...bumpy(radius), smooth: true, name: 'Bumpy', position: [0, 0, 0] }));
		const bumpyId = mesh?.uuid ?? mesh?.created?.[0]?.uuid ?? mesh?.object?.uuid;
		h.check(!!bumpyId, `premise: the bumpy sphere is made (${short(mesh)})`);
		const centres = () => A.page.evaluate((ids) => {
			/** @type {any} */ let g;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
			return ids.map((u) => {
				const o = g.getObjectByProperty('uuid', u);
				o.updateWorldMatrix(true, false);
				o.geometry.computeBoundingBox();
				const b = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld);
				return [...[(b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2].map((v) => +v.toFixed(3))];
			});
		}, [plain, bumpyId]);
		// the bake looks for the detail where the target is: both must sit together on the HOST too
		await h.eventually(centres, (c) => !!c && Math.hypot(c[0][0] - c[1][0], c[0][1] - c[1][1], c[0][2] - c[1][2]) < 0.05, 'premise: the host has the bumpy sphere over the plain one', 20000);
		h.check((await maps(A.page, plain))?.hasNormal === false, 'premise: the plain sphere has no normal map yet');

		// ---- 1. bake through the agent ---------------------------------------------------------------------
		console.log('\n=== 1. bake_mesh_maps ===');
		const res = json(await call(B.client, 'bake_mesh_maps', { objects: [plain], from: bumpyId, size: 256, samples: 16 }));
		const done = res?.updated?.[0];
		h.check(done?.ok === true && done.maps?.join() === 'normal,ao' && done.hitShare > 0.95, `1. baked both maps, rays met the detail (${short(res)})`);
		await h.eventually(() => maps(A.page, plain), (s) => s?.normal?.w === 256 && s?.ao?.w === 256, '1. the host has both maps', 30000);
		const s1 = await maps(A.page, plain);
		h.check(s1.normal.sd[0] > 12 && s1.normal.sd[1] > 12, `1. the normal map carries the bumps (spread ${short(s1.normal)})`);
		h.check(Math.abs(s1.normal.mean[0] - 128) < 20 && Math.abs(s1.normal.mean[1] - 128) < 20 && s1.normal.mean[2] > 200, `1. ... around flat blue (${short(s1.normal.mean)})`);
		h.check(s1.ao.dark > 0.05, `1. the AO map has dark creases (${short(s1.ao)})`);
		// counterfactual: the lone sphere's own AO has nothing in the way
		const own = json(await call(B.client, 'bake_mesh_maps', { objects: [lone], size: 128, samples: 16 }));
		h.check(own?.updated?.[0]?.maps?.join() === 'ao', `1. without from: AO only (${short(own)})`);
		await h.eventually(() => maps(A.page, lone), (s) => !!s?.ao?.w, '1. the lone sphere has an AO map', 30000);
		const sLone = await maps(A.page, lone);
		h.check(sLone.ao.dark < 0.01 && !sLone.hasNormal, `1. ... near white, no normal map (${short(sLone)})`);

		// ---- 2. the AI log lines: one Undo each, both maps as one step ---------------------------------------
		console.log('\n=== 2. AI log Undo ===');
		const readLog = () => A.page.evaluate(() => new Promise((r) => window.__tp.test.v1.agentLog.agentLog.subscribe((v) => r(JSON.parse(JSON.stringify(v ?? []))))()));
		await h.eventually(
			readLog,
			(log) => log.filter((e) => e.tool === 'bake_mesh_maps' && e.ok !== false).length >= 2,
			'2. the AI log has a line per bake',
			20000
		);
		const lines = await readLog();
		const pairLine = lines.find((e) => e.tool === 'bake_mesh_maps' && /a detailed mesh into the maps of 1 object/.test(e.text ?? ''));
		const loneLine = lines.find((e) => e.tool === 'bake_mesh_maps' && /the AO of 1 object/.test(e.text ?? ''));
		h.check(!!pairLine && !!loneLine, `2. the lines say what happened (${short(lines.filter((e) => e.tool === 'bake_mesh_maps').map((e) => e.text))})`);
		await A.page.evaluate((e) => window.__tp.test.v1.agentLog.requestAgentUndo(e), loneLine);
		await h.eventually(() => maps(A.page, lone), (s) => s && !s.hasAo, '2. Undo on its line takes the lone AO back', 20000);
		h.check((await maps(A.page, plain))?.hasNormal === true, '2. ... and leaves the other bake');
		await A.page.evaluate((e) => window.__tp.test.v1.agentLog.requestAgentUndo(e), pairLine);
		await h.eventually(() => maps(A.page, plain), (s) => s && !s.hasNormal && !s.hasAo, '2. one Undo takes both maps back', 20000);

		// ---- 3. refusals ----------------------------------------------------------------------------------
		console.log('\n=== 3. refusals ===');
		const flat = json(await call(B.client, 'create_mesh', { vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], faces: [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]], unwrap: false, name: 'NoUv', position: [8, 0, 0] }));
		const noUvId = flat?.created?.[0]?.uuid;
		const noUv = json(await call(B.client, 'bake_mesh_maps', { objects: [noUvId], from: bumpyId }));
		h.check(!noUv?.updated?.length && /no UVs/.test(noUv?.skipped?.[0]?.reason ?? ''), `3. a target with no UVs is skipped (${short(noUv)})`);
		const self = json(await call(B.client, 'bake_mesh_maps', { objects: [plain], from: plain }));
		h.check(!!self?.error && /cannot also be a target/.test(self.error), `3. the detailed mesh as its own target is refused (${short(self)})`);
		const normalAlone = json(await call(B.client, 'bake_mesh_maps', { objects: [lone], maps: ['normal'] }));
		h.check(/different detailed mesh/.test(normalAlone?.skipped?.[0]?.reason ?? ''), `3. a normal map needs a detailed mesh (${short(normalAlone)})`);

		// ---- 4. the person's button -----------------------------------------------------------------------
		console.log('\n=== 4. Inspector button ===');
		h.check((await maps(A.page, plain))?.hasNormal === false, '4. premise: no maps on the plain sphere');
		await A.page.evaluate(([d, t]) => {
			const act = window.__tp.test.v1.objectActions;
			act.selectObject(d, true);
			act.selectObject(t, true, true); // the target last: the active object
		}, [bumpyId, plain]);
		await A.page.waitForTimeout(1000);
		await A.page.evaluate(() => {
			const heads = [...document.querySelectorAll('button .ui-section-label')];
			const mat = heads.find((b) => b.textContent.trim().startsWith('Material'));
			if (mat && !document.querySelector('#material-bake-mesh')) mat.click();
		});
		const button = A.page.locator('#material-bake-mesh');
		await button.waitFor({ timeout: 15000 });
		h.check(/Bake detail from Bumpy/.test((await button.textContent()) ?? ''), `4. the button names the detailed mesh (${await button.textContent()})`);
		h.check(/ray distance/.test((await button.getAttribute('title')) ?? ''), '4. the button says the limits');
		await button.click();
		await h.eventually(() => maps(A.page, plain), (s) => s?.normal?.w === 1024 && !!s?.ao?.w, '4. the button baked both maps', 120000);
		const s4 = await maps(A.page, plain);
		h.check(s4.normal.sd[0] > 12 && s4.ao.dark > 0.05, `4. the same detail (${short(s4)})`);
		await A.page.evaluate(() => window.__tp.test.v1.history.undo());
		await h.eventually(() => maps(A.page, plain), (s) => s && !s.hasNormal && !s.hasAo, '4. one undo takes the button bake back', 15000);
		await A.page.evaluate(() => window.__tp.test.v1.history.redo());
		await h.eventually(() => maps(A.page, plain), (s) => s?.normal?.w === 1024 && s?.ao?.w === 1024, '4. one redo brings both back', 15000);
	} finally {
		await bounded(B.transport.close(), 15000).catch(() => {});
	}
	await bounded(h.finish(browser), 30000);
});
