// A MODEL'S FACE (shape keys: a blink, a snarl) STAYS WITH IT, with a second person in the session:
//   1. a model file with two shapes: both people have them; the Inspector shows a Face slider, no Character section;
//   2. the AI holds a blink by path (update_objects set {"face.blink": 1}), both people see it; one undo step, and redo;
//   3. create_bones with an opened mouth: both shapes are still there, the same size and still held, for both people;
//   4. a late joiner, and a save opened in a fresh tab, have the shapes, held;
//   5. undo the bones: the plain model has both shapes again; redo: bones and shapes;
//   6. a face CLIP goes through the bones step and plays for both; a held shape stays under it;
//   7. a page reload brings it back from this device.
// Counterfactual: before this branch the bones step drops every shape and update_objects knows no face paths.
// Run: APP_URL='https://localhost:5612/' node tests/e2e/face-shapes.test.cjs
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');
const short = (v, n = 300) => JSON.stringify(v ?? null).slice(0, n);

/** a closed snout along +x, 2 m long, with blink (the upper back rises 5 cm) and snarl (the upper front rises 8 cm); clip = a Face clip */
function snout(clip) {
	const P = [], N = [], I = [], rings = 41, around = 24, r = 0.2;
	for (let i = 0; i < rings; i++) for (let a = 0; a < around; a++) { const t = (a / around) * Math.PI * 2; P.push((i / (rings - 1)) * 2, Math.cos(t) * r, Math.sin(t) * r); N.push(0, Math.cos(t), Math.sin(t)); }
	for (let i = 0; i + 1 < rings; i++) for (let a = 0; a < around; a++) { const b = (a + 1) % around, q = i * around; I.push(q + a, q + b, q + around + a, q + b, q + around + b, q + around + a); }
	const c0 = P.length / 3, e = (rings - 1) * around;
	P.push(0, 0, 0, 2, 0, 0); N.push(-1, 0, 0, 1, 0, 0);
	for (let a = 0; a < around; a++) { const b = (a + 1) % around; I.push(c0, b, a, c0 + 1, e + a, e + b); }
	const n = P.length / 3;
	const lift = (from, to, by) => Array.from({ length: n }, (_, v) => [0, P[v * 3] >= from && P[v * 3] <= to && P[v * 3 + 1] > 0.1 ? by : 0, 0]).flat();
	const bin = [], accessors = [], bufferViews = [];
	let size = 0;
	const add = (array, type, more = {}) => {
		const b = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
		bufferViews.push({ buffer: 0, byteOffset: size, byteLength: b.length });
		accessors.push({ bufferView: bufferViews.length - 1, componentType: array instanceof Uint32Array ? 5125 : 5126, count: array.length / { SCALAR: 1, VEC3: 3 }[type], type, ...more });
		bin.push(b); size += b.length;
		return accessors.length - 1;
	};
	const span = (a) => ({ min: [0, 1, 2].map((k) => Math.min(...a.filter((_, i) => i % 3 === k))), max: [0, 1, 2].map((k) => Math.max(...a.filter((_, i) => i % 3 === k))) });
	const vec = (a) => add(Float32Array.from(a), 'VEC3', span([...Float32Array.from(a)]));
	const prim = { attributes: { POSITION: vec(P), NORMAL: vec(N) }, indices: add(Uint32Array.from(I), 'SCALAR'), targets: [{ POSITION: vec(lift(0.4, 0.8, 0.05)) }, { POSITION: vec(lift(1.5, 1.9, 0.08)) }], material: 0 };
	const animations = clip ? [{ name: 'Face', samplers: [{ input: add(Float32Array.from([0, 0.5, 1, 1.5]), 'SCALAR', { min: [0], max: [1.5] }), output: add(Float32Array.from([0, 0, 1, 0, 0, 1, 0, 0]), 'SCALAR'), interpolation: 'LINEAR' }], channels: [{ sampler: 0, target: { node: 0, path: 'weights' } }] }] : undefined;
	const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'Snout', mesh: 0 }], meshes: [{ primitives: [prim], weights: [0, 0], extras: { targetNames: ['blink', 'snarl'] } }], materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.6, 0.4, 0.2, 1], metallicFactor: 0 } }], ...(animations ? { animations } : {}), accessors, bufferViews, buffers: [{ byteLength: size }] };
	let text = JSON.stringify(json); text += ' '.repeat((4 - (text.length % 4)) % 4);
	const head = Buffer.alloc(20), chunk = Buffer.alloc(8), total = 28 + text.length + size;
	head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(total, 8); head.writeUInt32LE(text.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
	chunk.writeUInt32LE(size, 0); chunk.writeUInt32LE(0x004e4942, 4);
	return Buffer.concat([head, Buffer.from(text), chunk, ...bin]).toString('base64');
}
const BONES = [{ name: 'head', head: [0, 0, 0], tail: [2, 0, 0] }, { name: 'jaw', parent: 'head', head: [1, -0.05, 0], tail: [2, -0.1, 0] }];
const MOUTH = { bone: 'jaw', corner: [1.2, 0, 0], lip: [2, 0, 0] };

const place = (page, b64, name) =>
	page.evaluate(async ({ b64, name }) => {
		const s = window.__tp.test.v1;
		const group = await new Promise((r) => s.objectsGroup.subscribe((g) => r(g))());
		const had = new Set(group.children.map((c) => c.uuid));
		await s.fileHandler.importFile(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name + '.glb'), name, undefined, [0, 0, 0]);
		for (let i = 0; i < 300; i++) { const o = group.children.find((c) => !had.has(c.uuid)); if (o) return o.uuid; await new Promise((r) => setTimeout(r, 100)); }
		return null;
	}, { b64, name });

/** bones, clips, held face, and for each shape: weight, its largest difference, how far that point is DRAWN from where it rests */
const facts = (page, uuid) =>
	page.evaluate((u) => {
		const s = window.__tp.test.v1;
		let root = null;
		s.objectsGroup.subscribe((g) => (root = g?.getObjectByProperty('uuid', u) ?? null))();
		if (!root) return null;
		const out = { bones: 0, clips: s.animatedImports.clipInfo(u).map((c) => c.name), held: root.userData.vrmExpressions ?? {}, shapes: {} };
		root.traverse((o) => {
			if (o.isBone) out.bones++;
			if (!o.isMesh || !o.morphTargetDictionary) return;
			for (const [name, i] of Object.entries(o.morphTargetDictionary)) {
				const a = o.geometry.morphAttributes.position?.[i];
				if (!a) continue;
				let max = 0, at = 0;
				for (let k = 0; k < a.count; k++) { const d = Math.hypot(a.getX(k), a.getY(k), a.getZ(k)); if (d > max) (max = d), (at = k); }
				const w = [...o.morphTargetInfluences], x = o.getVertexPosition(at, new s.THREE.Vector3()).clone();
				o.morphTargetInfluences.fill(0);
				const y = o.getVertexPosition(at, new s.THREE.Vector3()).clone();
				w.forEach((v, j) => (o.morphTargetInfluences[j] = v));
				out.shapes[name] = { w: +w[i].toFixed(3), max: +max.toFixed(4), drawn: +x.distanceTo(y).toFixed(4) };
			}
		});
		return out;
	}, uuid);
const both = (f) => Math.abs((f?.shapes.blink?.max ?? 0) - 0.05) < 1e-3 && Math.abs((f?.shapes.snarl?.max ?? 0) - 0.08) < 1e-3;
const held = (f, w = 1) => both(f) && Math.abs(f.shapes.blink.w - w) < 1e-3 && Math.abs(f.shapes.blink.drawn - 0.05 * w) < 2e-3;
/** the smallest and largest weight of each shape over a while */
const range = (page, uuid, ms = 3500) =>
	page.evaluate(async ({ uuid, ms }) => {
		let mesh = null;
		window.__tp.test.v1.objectsGroup.subscribe((g) => g?.getObjectByProperty('uuid', uuid)?.traverse((o) => o.morphTargetInfluences?.length && (mesh = o)))();
		const lo = [1, 1], hi = [0, 0], t0 = performance.now();
		while (performance.now() - t0 < ms) { mesh?.morphTargetInfluences.forEach((v, i) => { lo[i] = Math.min(lo[i], v); hi[i] = Math.max(hi[i], v); }); await new Promise(requestAnimationFrame); }
		return { lo, hi };
	}, { uuid, ms });

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const [A, B] = await Promise.all([h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 800 } } }), h.setupPage(browser, 'B')]);
	await h.connect(B, A);
	await A.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(A.page, undefined, {
		connection: { id: 'L1', client: 'Claude', app: 'Claude', account: 'ann' },
		connections: [{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'] }]
	});
	const people = [[A.page, 'A'], [B.page, 'B']];
	await installProvider(A.page, [{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'], lastUsed: Date.now() }]);
	await A.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 30000);
	let seq = 0;
	const ex = async (tool, args = {}) => {
		const id = 'c' + ++seq;
		relay.call(id, tool, args, 'edit', 'g_1');
		const a = await relay.answer(id, 120000);
		return a ? (a.type === 'result' ? a.result : { error: a.error }) : { error: 'no answer' };
	};
	const history = (what) => A.page.evaluate((w) => window.__tp.test.v1.history[w](), what);

	console.log('\n=== 1. a model file with a face ===');
	const uuid = await place(A.page, snout(false), 'Snout');
	for (const [p, who] of people) await h.eventually(() => facts(p, uuid), both, '1. ' + who + ' has both shapes', 30000);
	await A.page.evaluate((u) => { const s = window.__tp.test.v1; s.objectActions.selectObject(u); s.inspectorClose.set(false); s.sidebars.toggleSidebar('right', true); s.showSidebar('properties', { focus: true }); }, uuid);
	await h.eventually(() => A.page.evaluate(() => [...document.querySelectorAll('#face-section option')].map((o) => o.value).join()), (v) => v === 'blink,snarl', '1. the Inspector offers both under Face', 20000);
	h.check((await A.page.locator('#character-section').count()) === 0, '1. and no Character section');

	console.log('\n=== 2. the AI holds a blink ===');
	const listed = await ex('list_scene', { describe: uuid });
	h.check(/face\.blink/.test(JSON.stringify(listed ?? '')), '2. list_scene {describe} lists face.blink');
	const set = await ex('update_objects', { updates: [{ uuid, set: { 'face.blink': 1 } }] });
	h.check(!/"errors"|"error"/.test(JSON.stringify(set)), '2. update_objects set face.blink: ' + short(set));
	for (const [p, who] of people) await h.eventually(() => facts(p, uuid), (f) => held(f), '2. ' + who + ' sees the lid move', 15000);
	const wrong = await ex('update_objects', { updates: [{ uuid, set: { 'face.wink': 1 } }] });
	h.check(/face\.wink/.test(JSON.stringify(wrong)), '2. a shape it does not have is told: ' + short(wrong));
	await history('undo');
	for (const [p, who] of people) await h.eventually(() => facts(p, uuid), (f) => held(f, 0), '2. ' + who + ': one undo opens the eye', 15000);
	await history('redo');
	for (const [p, who] of people) await h.eventually(() => facts(p, uuid), (f) => held(f), '2. ' + who + ': redo closes it', 15000);

	console.log('\n=== 3. bones and an opened mouth ===');
	const boned = await ex('create_bones', { object: uuid, bones: BONES, mouth: MOUTH });
	h.check(boned?.ok === true && boned.mouth === 'cut', '3. create_bones {mouth}: ' + short(boned));
	for (const [p, who] of people) await h.eventually(() => facts(p, uuid), (f) => f?.bones === 2 && held(f), '3. ' + who + ' has bones, both shapes and the held blink', 30000);

	console.log('\n=== 4. a late joiner and a save ===');
	const C = await h.setupPage(browser, 'C');
	await h.connect(C, A);
	await h.eventually(() => facts(C.page, uuid), (f) => f?.bones === 2 && held(f), '4. the late joiner has them, held', 60000);
	await C.ctx.close();
	const payload = await A.page.evaluate(() => JSON.stringify(window.__tp.test.v1.sessions.buildSessionPayload('face', { thumbnail: false })));
	const L = await h.setupPage(browser, 'L');
	await L.page.evaluate((p) => window.__tp.test.v1.sessions.applySession(JSON.parse(p)), payload);
	await h.eventually(() => facts(L.page, uuid), (f) => f?.bones === 2 && held(f), '4. the save opens with them, held', 30000);
	await L.ctx.close();

	console.log('\n=== 5. undo and redo of the bones ===');
	await history('undo');
	for (const [p, who] of people) await h.eventually(() => facts(p, uuid), (f) => f?.bones === 0 && both(f), '5. ' + who + ': undo, the plain model has both shapes', 20000);
	await history('redo');
	for (const [p, who] of people) await h.eventually(() => facts(p, uuid), (f) => f?.bones === 2 && both(f), '5. ' + who + ': redo, bones and both shapes', 20000);

	console.log('\n=== 6. a face clip ===');
	const clip = await place(A.page, snout(true), 'Talker');
	const clipBones = await ex('create_bones', { object: clip, bones: BONES });
	h.check(clipBones?.ok === true, '6. a model with only a face clip may get bones: ' + short(clipBones));
	for (const [p, who] of people) await h.eventually(() => facts(p, clip), (f) => f?.bones === 2 && both(f) && f.clips.includes('Face'), '6. ' + who + ' has bones, shapes and the clip', 30000);
	await A.page.evaluate((u) => window.__tp.test.v1.animatedImports.setAnimationState(u, { clip: 'Face', playing: true, speed: 1 }), clip);
	await h.eventually(() => range(B.page, clip, 2500), (r) => r.hi[0] > 0.6 && r.hi[1] > 0.6 && r.lo[0] < 0.3, '6. it plays for B', 20000);
	const a = await range(A.page, clip);
	h.check(a.hi[0] > 0.6 && a.hi[1] > 0.6, '6. and for A: ' + short(a));
	await ex('update_objects', { updates: [{ uuid: clip, set: { 'face.snarl': 0.5 } }] });
	await h.eventually(() => range(B.page, clip, 2500), (r) => r.lo[1] >= 0.499 && r.hi[1] > 0.6 && r.hi[0] > 0.6, '6. a held snarl stays under the playing clip, for B', 20000);

	console.log('\n=== 7. a page reload ===');
	await A.page.evaluate(async () => { const m = window.__tp.test.v1.autosave; await m.saveNow(); for (let i = 0; i < 150 && (m.isSaving() || m.isDirty()); i++) await new Promise((r) => setTimeout(r, 200)); });
	await h.freshReload(A);
	await h.answerRestore(A, 'restore', 20000);
	await h.eventually(() => facts(A.page, uuid), (f) => f?.bones === 2 && held(f), '7. it is back with bones, shapes and the held blink', 40000);

	await h.finish(browser);
});
