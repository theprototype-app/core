// 199 subpart-anim: what the connected AI animates on the PARTS of an imported model is still there after the scene
// is saved and opened again. Driven through the agent package (a real MCP stdio client, lib/agentBridge.cjs).
//   1  key_object on a named part of an ANIMATED model (a glTF with a clip of its own: it is saved as its file and
//      parsed again on open, so its parts get new ids): the part's keys clip is there after save + open, bound to
//      the part as it is now, and it plays; a second save + open keeps it too
//   2  key_object on a named part of a STATIC model (an OBJ): the same
//   3  animate_parts on a model that stands INSIDE a group: its clip file is one of the scene's assets (so a
//      .tpscene carries it), and after save + open the model still lists the clip
// Run: APP_URL=https://theprototype.app:<port>/ e2e-slot --dev <tree> <port> -- node tests/e2e/agent-subpart-anim-reload.test.cjs
const h = require('./helpers.cjs');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');
const BASE = h.URL.replace(/\/+$/, '');
const short = (v) => JSON.stringify(v ?? null).slice(0, 300);
const b64 = (s) => Buffer.from(s).toString('base64');

setTimeout(() => {
	console.error('SCRIPT FAILED: agent-subpart-anim-reload passed its 20 min cap');
	process.exit(2);
}, 20 * 60 * 1000).unref();

/** a glTF with two named parts and ONE clip of its own (on Base), everything embedded @param {string} name */
function animatedGltf(name) {
	const buf = Buffer.alloc(68);
	[0, 0, 0, 0.5, 0, 0, 0, 0.5, 0].forEach((v, i) => buf.writeFloatLE(v, i * 4)); // one triangle
	[0, 1].forEach((v, i) => buf.writeFloatLE(v, 36 + i * 4)); // key times
	[0, 0, 0, 0, 0.2, 0].forEach((v, i) => buf.writeFloatLE(v, 44 + i * 4)); // Base: up 0.2 m
	return JSON.stringify({
		asset: { version: '2.0', generator: 'subpart-anim e2e' },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [{ name, children: [1, 2] }, { name: 'Lid', mesh: 0, translation: [0, 0.5, 0] }, { name: 'Base', mesh: 0 }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
		animations: [{ name: 'Hover', channels: [{ sampler: 0, target: { node: 2, path: 'translation' } }], samplers: [{ input: 1, output: 2, interpolation: 'LINEAR' }] }],
		accessors: [
			{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [0.5, 0.5, 0] },
			{ bufferView: 1, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] },
			{ bufferView: 2, componentType: 5126, count: 2, type: 'VEC3' }
		],
		bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 8 }, { buffer: 0, byteOffset: 44, byteLength: 24 }],
		buffers: [{ byteLength: 68, uri: 'data:application/octet-stream;base64,' + buf.toString('base64') }]
	});
}
const OBJ = 'o Lid\nv 0 0.5 0\nv 0.5 0.5 0\nv 0 1 0\nf 1 2 3\no Base\nv 0 0 0\nv 0.5 0 0\nv 0 0.5 0\nf 4 5 6\n';

/** what the page holds for the part `part` of the model named `model`: the part's keys clip and the model's clips
 * @param {any} page @param {string} model @param {string} part */
const partState = (page, model, part) =>
	page.evaluate(
		([m, p]) => {
			const s = window.__tp.test.v1;
			/** @type {any} */ let g, anims, states, assets;
			s.objectsGroup.subscribe((x) => (g = x))();
			s.animationPreview.animations.subscribe((x) => (anims = x))();
			s.animatedImports.animatedObjects.subscribe((x) => (states = x))();
			s.sceneAssets.sceneAssets.subscribe((x) => (assets = x))();
			/** @type {any} */ let root = null;
			g?.traverse((o) => !root && o.name === m && (root = o));
			if (!root) return null;
			/** @type {any} */ let node = null;
			root.traverse((o) => !node && o !== root && o.name === p && (node = o));
			const set = node ? s.animationPreview.getAnimSet(node.uuid) : null;
			const clips = Object.values(set?.clips ?? {}).map((c) => ({ name: c.name, tracks: c.tracks.length, keys: c.tracks.reduce((n, t) => n + t.keys.length, 0) }));
			return {
				root: root.uuid,
				nested: root.parent !== g,
				part: node?.uuid ?? null,
				rotZ: node ? Math.round(node.rotation.z * 1000) / 1000 : null,
				keyed: clips.filter((c) => c.tracks > 0),
				sets: Object.keys(anims ?? {}).length,
				modelClips: (states?.[root.uuid]?.clips ?? []).map((c) => c.name ?? c),
				refs: (root.userData?.clipRefs ?? []).map((r) => ({ name: r.name, hash: r.hash })),
				animAssets: (assets ?? []).filter((a) => a.kind === 'anim').map((a) => a.hash)
			};
		},
		[model, part]
	);

/** play the part's keys clip on the page and say how far the part turned @param {any} page @param {string} uuid */
const turns = (page, uuid) =>
	page.evaluate(async (u) => {
		const s = window.__tp.test.v1;
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		const set = s.animationPreview.getAnimSet(u);
		if (!o || !set) return null;
		s.animationPreview.play(u, set.active, { from: 0 });
		let far = 0;
		for (let i = 0; i < 30; i++) {
			await new Promise((r) => setTimeout(r, 100));
			far = Math.max(far, Math.abs(o.rotation.z));
		}
		s.animationPreview.stop?.(u);
		return Math.round(far * 1000) / 1000;
	}, uuid);

/** poll `fn` until `ok(value)`; one check row, and the last value back (h.eventually returns none)
 * @param {() => Promise<any>} fn @param {(v: any) => boolean} ok @param {string} label @param {number} [timeout] */
async function until(fn, ok, label, timeout = 20000) {
	const t0 = Date.now();
	let v = null;
	for (;;) {
		try {
			v = await fn();
		} catch {}
		if (ok(v) || Date.now() - t0 > timeout) break;
		await new Promise((r) => setTimeout(r, 400));
	}
	h.check(ok(v), label + (ok(v) ? '' : ' (last: ' + short(v) + ')'));
	return v;
}

/** save the scene under `name`, reload the page and open it again @param {any} A @param {string} name */
async function saveAndOpen(A, name) {
	const saved = await A.page.evaluate(async (n) => !!(await window.__tp.test.v1.levels.saveSceneAsLevel(n, null)), name);
	h.check(saved, 'premise: the scene is saved as ' + name);
	await h.freshReload(A);
	// the Explorer's list is read after the page is up: a fast machine asked for the scene before it was there
	await h.eventually(() => A.page.evaluate((n) => window.__tp.test.v1.projectManifest.latestSceneHash(n) || '', name), (v) => !!v, 'premise: the saved scene is in the Explorer after the reload', 30000);
	await A.page.evaluate((n) => window.__tp.test.v1.levels.travelToLevel(window.__tp.test.v1.projectManifest.latestSceneHash(n), n), name);
	await A.page.waitForTimeout(3000);
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	let openHash = '';
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');
		if (st?.joined !== true) throw new Error('the agent never joined: ' + short(st));

		console.log('\n=== build: the AI imports three models and animates their parts ===');
		const turn = [{ t: 0, rotation: [0, 0, 0] }, { t: 1, rotation: [0, 0, 90] }];
		const crate = json(await call(B.client, 'import_asset', { data: b64(animatedGltf('Crate')), name: 'Crate', position: [0, 0, -4] }));
		const crateLid = (crate.parts ?? []).find((p) => p.name === 'Lid');
		h.check(!!crateLid?.uuid, 'premise: the animated model is in with a part named Lid: ' + short(crate.error ?? crate.parts));
		const k1 = json(await call(B.client, 'key_object', { object: crateLid?.uuid, keys: turn, play: false }));
		h.check(!k1.error, 'premise: key_object keys the Lid of the animated model: ' + short(k1.error ?? k1.changed));

		const chest = json(await call(B.client, 'import_asset', { data: b64(OBJ), name: 'Chest', position: [2, 0, -4] }));
		const chestLid = (chest.parts ?? []).find((p) => p.name === 'Lid');
		h.check(!!chestLid?.uuid, 'premise: the static model is in with a part named Lid: ' + short(chest.error ?? chest.parts));
		const k2 = json(await call(B.client, 'key_object', { object: chestLid?.uuid, keys: turn, play: false }));
		h.check(!k2.error, 'premise: key_object keys the Lid of the static model: ' + short(k2.error ?? k2.changed));

		const box = json(await call(B.client, 'import_asset', { data: b64(OBJ), name: 'Trunk', position: [4, 0, -4] }));
		const grouped = json(await call(B.client, 'group_objects', { name: 'Shelf', memberUuids: [box.uuid] }));
		h.check(!grouped.error, 'premise: the third model stands inside a group: ' + short(grouped));
		const ap = json(await call(B.client, 'animate_parts', { object: box.uuid, clip: 'Open', tracks: [{ part: 'Lid', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [0, 0, 90] }] }], play: false }));
		h.check(ap.ok === true && !!ap.hash, 'premise: animate_parts writes the clip Open on the grouped model: ' + short(ap));
		openHash = ap.hash ?? '';

		const b1 = await until(() => partState(A.page, 'Crate', 'Lid'), (s) => !!s?.keyed.length, 'premise: the host holds the keys on the animated model\'s Lid', 20000);
		const b2 = await until(() => partState(A.page, 'Chest', 'Lid'), (s) => !!s?.keyed.length, 'premise: the host holds the keys on the static model\'s Lid', 20000);
		const b3 = await until(() => partState(A.page, 'Trunk', 'Lid'), (s) => !!s?.nested && s.refs.some((r) => r.name === 'Open'), 'premise: the grouped model holds the clip Open', 20000);
		console.log('INFO before: ' + short({ crate: b1, chest: b2, trunk: b3 }));

		console.log('\n=== 3a. the grouped model\'s clip file is a scene asset ===');
		await until(() => partState(A.page, 'Trunk', 'Lid'), (s) => !!s?.animAssets.includes(openHash), '3.1 the scene\'s assets list the clip file of the grouped model (a .tpscene carries it)', 15000);
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}

	for (const round of [1, 2]) {
		console.log('\n=== save + open, round ' + round + ' ===');
		await saveAndOpen(A, 'SubpartAnim199-' + round);
		const tag = round === 1 ? '' : ' (second save + open)';
		const c = await until(() => partState(A.page, 'Crate', 'Lid'), (s) => !!s?.part && s.keyed.length > 0, '1.' + round + ' the animated model\'s Lid still has its keys' + tag, 30000);
		console.log('INFO crate: ' + short(c));
		const far = c?.part ? await turns(A.page, c.part) : null;
		h.check((far ?? 0) > 0.3, '1.' + round + 'b played, the Lid turns (' + far + ' rad at most)' + tag);
		const s = await until(() => partState(A.page, 'Chest', 'Lid'), (x) => !!x?.part && x.keyed.length > 0, '2.' + round + ' the static model\'s Lid still has its keys' + tag, 30000);
		console.log('INFO chest: ' + short(s));
		const t = await until(() => partState(A.page, 'Trunk', 'Lid'), (x) => !!x?.nested && x.modelClips.includes('Open'), '3.' + (round + 1) + ' the grouped model still lists its clip Open' + tag, 30000);
		console.log('INFO trunk: ' + short(t));
		h.check(!!t?.animAssets.includes(openHash), '3.' + (round + 1) + 'b and its clip file is still a scene asset' + tag);
	}

	h.check((await h.pageErrors(A)).length === 0, 'no page errors (' + short(h.pageErrors(A)) + ')');
	await h.finish(browser);
});
