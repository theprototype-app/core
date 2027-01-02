// FUR through the agent package: a REAL MCP stdio client (tools/agent/src/cli.js) gives a ball a coat and a ground grass with
// update_objects, and every result is read back on the HOST page.
// Run: e2e-slot --dev <tree> 7231 -- node tests/e2e/agent-fur.test.cjs
const h = require('./helpers.cjs');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');
const { foxParts, foxBones } = require('./lib/foxFixture.cjs');
const BASE = h.URL.replace(/\/+$/, '');
const short = (v) => JSON.stringify(v ?? null).slice(0, 300);

const onHost = (page, uuid) =>
	page.evaluate((u) => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		return { fur: g?.getObjectByProperty('uuid', u)?.userData?.fur ?? null, coats: (s.furRuntime?.furDebug?.().coats ?? []).filter((c) => c.uuid === u && c.strands > 0) };
	}, uuid);

setTimeout(() => {
	console.error('SCRIPT FAILED: agent-fur passed its 10 min cap');
	process.exit(2);
}, 600000).unref();

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'host');
	/** @type {string[]} */
	const shaderErrors = [];
	A.page.on('console', (m) => /THREE.*(Shader|Program)|shader error/i.test(m.text()) && shaderErrors.push(m.text().slice(0, 600)));
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	await h.approveButton(A.page).click({ timeout: 120000 });
	await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived', 60000);
	let st = null;
	for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
		st = json(await call(B.client, 'status'));
		if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
	}
	h.check(st?.joined === true, 'premise: the agent joined');
	const made = json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Sphere', params: [0.5, 32, 24], name: 'Beast', position: [0, 1.5, 0] }, { kind: 'primitive', primitive: 'Box', params: [4, 0.1, 4], name: 'Ground', position: [0, 0, 0] }] }));
	const [beast, ground] = [made.created?.[0]?.uuid, made.created?.[1]?.uuid];
	h.check(!!beast && !!ground, 'premise: the agent made a ball and a ground: ' + short(made));
	const set = async (uuid, fields) => json(await call(B.client, 'update_objects', { updates: [{ uuid, set: Object.fromEntries(Object.entries(fields).map(([k, v]) => ['object.' + k, v])) }] }));
	await A.page.evaluate(() => window.__tp.test.v1.furRuntime.forceFurLevel('mid'));

	const coat = await set(beast, { fur: 'fox' });
	h.check(!coat.error, '1. update_objects takes a coat: ' + short(coat));
	await h.eventually(() => onHost(A.page, beast), (w) => w.fur?.kind === 'fur' && w.coats.length === 1, '1. the host grows it', 30000);
	const lawn = await set(ground, { fur: 'lawn' });
	h.check(!lawn.error, '1. and grass: ' + short(lawn));
	await h.eventually(() => onHost(A.page, ground), (w) => w.fur?.kind === 'grass' && w.coats.length === 1, '1. the host grows that too', 30000);

	const tuned = await set(beast, { furLength: 0.12, furColor: '#aa3311', furComb: 'down' });
	h.check(!tuned.error, '2. the fields tune it: ' + short(tuned));
	await h.eventually(() => onHost(A.page, beast), (w) => w.fur?.length === 0.12 && w.fur?.color === '#aa3311' && w.fur?.comb === 'down', '2. the host has them', 20000);
	const bad = await set(beast, { furLength: 40 });
	h.check((await onHost(A.page, beast)).fur?.length === 0.12, '2. a value out of range changes nothing: ' + short(bad));

	const undo = json(await call(B.client, 'history', { action: 'undo' }));
	h.check(!undo.error, '3. the agent takes one step back: ' + short(undo));
	await h.eventually(() => onHost(A.page, beast), (w) => w.fur?.length === 0.05 && w.fur?.color === null, '3. the coat is as it was', 20000);
	const none = await set(beast, { fur: 'none' });
	h.check(!none.error, '3. none takes it off: ' + short(none));
	await h.eventually(() => onHost(A.page, beast), (w) => !w.fur && !w.coats.length, '3. nothing is left on the host', 20000);

	// 4. a program of its own marks where the hair grows: the head is bald, the eyes carry nothing
	const code = `const hide = material({ color: '#a0622c' });
add(sphere(0.4, { segments: 40 }).fur((p) => [0, 0, -1, p[2] > 0.15 ? 0 : 1]).scale(1, 0.8, 1.5).move(0, 0.6, 0).material(hide).name('body'));
add(sphere(0.05).move(0.12, 0.75, 0.5).material('#101010').name('eye'));`;
	const q = json(await call(B.client, 'build_with_code', { code, name: 'Furry thing', position: [3, 0, 0] }));
	h.check(q.needsConfirm === true, '4. the program is asked about: ' + short(q));
	await A.page.locator('.tp-toast', { hasText: 'wants to run a program' }).getByRole('button', { name: 'Allow', exact: true }).click({ timeout: 30000 });
	const built = json(await call(B.client, 'build_with_code', { confirmId: q.confirmId, wait: 60 }));
	h.check(!!built.uuid && /object\.fur/.test(built.note ?? ''), '4. it is built, and the answer says how to grow it: ' + short(built));
	const grown = await set(built.uuid, { fur: 'fox' });
	h.check(!grown.error, '4. the call the answer names works: ' + short(grown));
	await h.eventually(() => onHost(A.page, built.uuid), (w) => w.fur?.kind === 'fur', '4. the host has the record', 30000);
	const body = built.parts?.find((p) => /^Material.1/.test(p.name))?.uuid;
	await h.eventually(() => onHost(A.page, body), (w) => w.coats.length === 1, '4. the host grows it', 30000);
	const where = await A.page.evaluate(([u, body]) => {
		const s = window.__tp.test.v1;
		let g, scene;
		s.objectsGroup.subscribe((v) => (g = v))();
		s.globalScene.subscribe((v) => (scene = v))();
		/** @type {any[]} */
		const painted = [];
		g.getObjectByProperty('uuid', u).traverse((o) => o.isMesh && painted.push([o.geometry.attributes._fur?.itemSize ?? 0, o.geometry.attributes._fur?.count === o.geometry.attributes.position.count]));
		// how far forward the hairs stand, 0 = the tail end, 1 = the nose
		const coat = scene.children.filter((o) => o.name === 'fur-coat').at(-1);
		const at = coat.geometry.attributes.aRoot;
		const box = g.getObjectByProperty('uuid', body).geometry.boundingBox ?? (g.getObjectByProperty('uuid', body).geometry.computeBoundingBox(), g.getObjectByProperty('uuid', body).geometry.boundingBox);
		let front = -Infinity, back = Infinity;
		for (let i = 0; i < at.count; i++) (front = Math.max(front, at.getZ(i))), (back = Math.min(back, at.getZ(i)));
		const share = (z) => Math.round(((z - box.min.z) / (box.max.z - box.min.z)) * 100) / 100;
		return { painted, hairs: at.count, back: share(back), front: share(front) };
	}, [built.uuid, body]);
	console.log('built with hair:', JSON.stringify(where));
	h.check(where.painted.filter((p) => p[0] === 4 && p[1]).length === 1 && where.painted.length === 2, '4. the marks came through the import, on the body alone: ' + JSON.stringify(where.painted));
	// the program made everything before 0.69 of the length furry
	h.check(where.back < 0.1 && where.front > 0.6 && where.front < 0.75, '4. the hair stops where the program said: ' + where.back + ' to ' + where.front + ', ' + where.hairs + ' hairs');

	// 5. a coat by body part: worked out from the bones the agent gave an animal of seven parts
	/** @type {string[]} */
	const parts = [];
	for (const p of foxParts()) parts.push(json(await call(B.client, 'create_mesh', { name: p.name, vertices: p.vertices, faces: p.faces, color: p.color })).created?.[0]?.uuid);
	const fox = json(await call(B.client, 'group_objects', { name: 'Fox', memberUuids: parts })).groupUuid;
	const rig = json(await call(B.client, 'create_bones', { object: fox, space: 'world', ...foxBones() }));
	h.check(!!fox && !rig.error, '5. premise: a fox with bones: ' + short(rig));
	await set(fox, { fur: 'fox' });
	/** hair lengths by part of the body, from the hairs that stand on it */
	const lengths = () => A.page.evaluate((u) => {
		const s = window.__tp.test.v1;
		let g, scene;
		s.objectsGroup.subscribe((v) => (g = v))();
		s.globalScene.subscribe((v) => (scene = v))();
		const root = g.getObjectByProperty('uuid', u);
		const bones = [];
		root?.traverse((o) => o.isSkinnedMesh && bones.push(o.skeleton.bones.map((b) => b.name)));
		const sum = {};
		for (const c of scene.children.filter((o) => o.name === 'fur-coat' && o.geometry.attributes.fuIndex)) {
			const { aRoot, fuIndex, fuWeight } = c.geometry.attributes;
			for (let i = 0; i < aRoot.count; i++) {
				let k = 0;
				for (let e = 1; e < 4; e++) if (fuWeight.getComponent(i, e) > fuWeight.getComponent(i, k)) k = e;
				const name = /tail|head|spine/i.exec(bones[0]?.[Math.round(fuIndex.getComponent(i, k) * 255)] /* packed as a share of 255 */ ?? '')?.[0]?.toLowerCase();
				if (name) (sum[name] ??= []).push(aRoot.getW(i));
			}
		}
		return { fur: root?.userData?.fur ?? null, hanging: (sum.tail ?? []).filter((w) => w > 1).length, ...Object.fromEntries(Object.entries(sum).map(([k, l]) => [k, Math.round((l.reduce((a, b) => a + b, 0) / l.length) * 1000) / 1000])) };
	}, fox);
	await h.eventually(lengths, (w) => w.spine === 1 && w.head === 1 && w.tail === 1, '5. without the rule every hair is as long', 40000);
	const ruled = await set(fox, { furRule: 'animal' });
	h.check(!ruled.error, '5. the agent asks for the rule: ' + short(ruled));
	await h.eventually(lengths, (w) => w.fur?.rule === 'animal' && w.head < w.spine * 0.8 && w.tail > w.spine * 1.2, '5. short on the head, long on the tail', 40000);
	const longer = await lengths();
	const tail = await set(fox, { furTail: 0.4 });
	h.check(!tail.error, '5. one part of the body: ' + short(tail));
	await h.eventually(lengths, (w) => w.fur?.areas?.tail === 0.4 && w.hanging === 0 && w.tail < longer.tail * 0.6 && Math.abs(w.spine - longer.spine) < 0.05, '5. the tail alone is shorter', 40000);
	const maned = await set(fox, { furMane: 1 });
	h.check(!maned.error, '5. a mane: ' + short(maned));
	await h.eventually(lengths, (w) => w.fur?.areas?.mane === 1 && w.fur?.areas?.tail === 0.4 && w.hanging > 100, '5. long hair on the tail, on top of its coat', 40000);
	await set(fox, { furRule: 'none' });
	await h.eventually(lengths, (w) => w.fur && !w.fur.rule && w.head === 1 && w.hanging === 0, '5. and off again', 40000);

	h.check(shaderErrors.length === 0, `no shader error (${shaderErrors[0] ?? 'none'})`);
	await bounded(h.finish(browser), 30000);
	process.exit(2);
});
