// A JAW IN ONE CLOSED SKIN (2.8.0, A2), through the connector's create_bones, with a second person in the session:
//   1. a closed snout (one mesh, no slit between the lips) is built from vertices; both people have it;
//   2. counterfactual: two bones alone, the jaw opened 25 degrees, drag the UPPER snout along;
//   3. one undo takes them off; with mouth {bone, corner, lip} the skin is cut and lined: the lower half opens, the upper
//      snout stays, on both screens;
//   4. a mouth line beside the skin is refused and changes nothing;
//   5. ONE undo step brings the closed mesh back for both, Redo the jaw;
//   6. saved and reloaded in a fresh tab the jaw opens the same.
//   JAW_GLB=<file> + JAW_MARKS=<json of landmarks>: also a real animal, four legs from its points (not in the battery).
// Run: APP_URL='https://localhost:7931/' node tests/e2e/agent-jaw.test.cjs
const fs = require('fs');
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');
const short = (v, n = 260) => JSON.stringify(v ?? null).slice(0, n);

/** a closed snout along +x: 2 m long, 0.4 m thick, 1 m up */
function snout(rings = 41, around = 24) {
	const vertices = [], faces = [];
	for (let i = 0; i < rings; i++) for (let a = 0; a < around; a++) { const t = (a / around) * Math.PI * 2; vertices.push([(i / (rings - 1)) * 2, 1 + Math.cos(t) * 0.2, Math.sin(t) * 0.2]); }
	for (let i = 0; i + 1 < rings; i++) for (let a = 0; a < around; a++) { const b = (a + 1) % around, q = i * around; faces.push([q + a, q + b, q + around + b, q + around + a]); }
	vertices.push([0, 1, 0], [2, 1, 0]);
	const e = (rings - 1) * around, c = rings * around;
	for (let a = 0; a < around; a++) { const b = (a + 1) % around; faces.push([c, b, a], [c + 1, e + a, e + b]); }
	return { vertices, faces };
}
const BONES = [{ name: 'head', head: [0, 1, 0], tail: [2, 1, 0] }, { name: 'jaw', parent: 'head', head: [1, 0.95, 0], tail: [2, 0.9, 0] }];
const MOUTH = { bone: 'jaw', corner: [1.2, 1, 0], lip: [2, 1, 0] };

/** open the jaw `deg` for one moment and read how far the skin above and below the mouth line moves (scene metres) */
const jawFacts = (page, uuid, deg = 25) =>
	page.evaluate(
		({ uuid, deg }) =>
			new Promise((r) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) => {
					const THREE = window.__tp.test.v1.THREE;
					const o = g?.getObjectByProperty('uuid', uuid);
					if (!o) return r(null);
					const skins = [];
					o.traverse((n) => n.isSkinnedMesh && skins.push(n));
					const jaw = o.getObjectByName('jaw');
					if (!jaw || !skins.length) return r({ bones: 0, skins: 0, mesh: !!(o.isMesh || o.children.length) });
					const read = () => {
						o.updateMatrixWorld(true);
						return skins.map((m) => { m.skeleton.update(); const n = m.geometry.attributes.position.count, out = []; for (let i = 0; i < n; i++) out.push(m.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(m.matrixWorld)); return out; });
					};
					const was = jaw.quaternion.clone();
					const rest = read();
					jaw.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), (-deg * Math.PI) / 180);
					const open = read();
					jaw.quaternion.copy(was);
					o.updateMatrixWorld(true);
					let upper = 0, lower = Infinity, n = 0;
					skins.forEach((m, k) => {
						if (/^Mouth/.test(m.name)) return;
						rest[k].forEach((p, i) => {
							if (p.x < 1.7) return;
							n++;
							const d = p.distanceTo(open[k][i]);
							if (p.y > 1.08) upper = Math.max(upper, d);
							if (p.y < 0.92) lower = Math.min(lower, d);
						});
					});
					const r3 = (v) => Math.round(v * 1000) / 1000;
					r({ bones: skins[0].skeleton.bones.length, skins: skins.length, skeletons: new Set(skins.map((m) => m.skeleton)).size, names: skins.map((m) => m.name).sort(), upper: r3(upper), lower: r3(lower), n, row: o.userData?.builtBones?.bones?.length ?? 0 });
				})()
			),
		{ uuid, deg }
	);

h.run(async () => {
	const browser = await h.launch({ args: [...h.GPU_ARGS] });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 800 } } });
	const page = A.page;
	page.on('console', (m) => /create_bones/.test(m.text()) && console.log('[A]', m.text().slice(0, 300)));
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page, undefined, {
		connection: { id: 'L1', client: 'Claude', app: 'Claude', account: 'ann' },
		connections: [{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'] }]
	});
	await installProvider(page, [{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'], lastUsed: Date.now() }]);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 30000);
	let seq = 0;
	const ex = async (tool, args = {}) => {
		const id = 'c' + ++seq;
		relay.call(id, tool, args, 'edit', 'g_1');
		const a = await relay.answer(id, 120000);
		return a ? (a.type === 'result' ? a.result : { error: a.error }) : { error: 'no answer' };
	};
	const said = (r) => String(r?.error?.message ?? r?.error ?? '');

	console.log('\n=== 1. a closed snout, both people have it ===');
	const s = snout();
	const made = await ex('create_mesh', { name: 'Snout', vertices: s.vertices, faces: s.faces, color: '#8a5a3a', smooth: true });
	const uuid = made?.created?.[0]?.uuid ?? '';
	h.check(!!uuid, '1. one closed mesh from vertices: ' + short(made, 160));
	await h.eventually(() => jawFacts(B.page, uuid), (f) => !!f?.mesh, '1. the second person has it', 20000);

	console.log('\n=== 2. two bones alone drag the upper snout (counterfactual) ===');
	const plain = await ex('create_bones', { object: uuid, space: 'world', bones: BONES });
	h.check(plain?.ok === true, '2. bones without an area: ' + short(plain, 200));
	const dragged = await jawFacts(page, uuid);
	h.check(dragged?.upper > 0.03, '2. the jaw opens 25 degrees and the upper snout moves ' + dragged?.upper + ' m with it');
	await ex('history', { action: 'undo' });
	await h.eventually(() => jawFacts(page, uuid), (f) => f?.bones === 0, '2. undone', 10000);

	console.log('\n=== 3. the mouth: cut, lined, only the lower half opens ===');
	const cut = await ex('create_bones', { object: uuid, space: 'world', bones: BONES, mouth: MOUTH });
	h.check(cut?.ok === true && cut.mouth === 'cut' && cut.parts?.some((p) => /^Mouth/.test(p.part)), '3. create_bones {mouth}: ' + short(cut, 400));
	const good = (f) => f?.bones === 2 && f.skins === 2 && f.skeletons === 1 && f.upper < 0.005 && f.lower > 0.2;
	const a = await jawFacts(page, uuid);
	h.check(good(a), '3. the upper snout stays (' + a?.upper + ' m), the lower opens (at least ' + a?.lower + ' m): ' + short(a));
	await h.eventually(() => jawFacts(B.page, uuid), good, '3. the second person\'s jaw opens the same', 30000);
	h.check((await ex('create_bones', { object: uuid, bones: BONES }))?.error !== undefined, '3. a second skeleton is refused');

	console.log('\n=== 5. one undo step, for both ===');
	const undone = await ex('history', { action: 'undo' });
	await h.eventually(() => jawFacts(page, uuid), (f) => f?.bones === 0 && f.mesh, '5. one undo: the closed mesh is back: ' + short(undone, 120), 10000);
	await h.eventually(() => jawFacts(B.page, uuid), (f) => f?.bones === 0 && f.mesh, '5. for the second person too', 20000);

	console.log('\n=== 4. a mouth line beside the skin ===');
	const off = await ex('create_bones', { object: uuid, space: 'world', bones: BONES, mouth: { ...MOUTH, corner: [1.2, 3, 0], lip: [2, 3, 0] } });
	h.check(/nothing was cut/.test(said(off)), '4. refused in words: ' + said(off).slice(0, 160));
	const badLimit = await ex('create_bones', { object: uuid, space: 'world', bones: [BONES[0], { ...BONES[1], limits: [{ at: [0, 0, 0], dir: [0, 0, 0], soft: 1 }] }] });
	h.check(/limits/.test(said(badLimit)), '4. a limit without a direction is refused: ' + said(badLimit).slice(0, 120));
	h.check((await jawFacts(page, uuid))?.bones === 0, '4. nothing changed');

	await page.evaluate(() => window.__tp.test.v1.history.redo());
	await h.eventually(() => jawFacts(page, uuid), good, '5. Redo: the jaw again', 15000);
	await h.eventually(() => jawFacts(B.page, uuid), good, '5. for the second person too', 30000);

	console.log('\n=== 6. saved and reloaded ===');
	const payload = await page.evaluate(() => window.__tp.test.v1.sessions.buildSessionPayload('jaw', { thumbnail: false }));
	const L = await h.setupPage(browser, 'L');
	await L.page.evaluate((p) => window.__tp.test.v1.sessions.applySession(p), payload);
	await h.eventually(() => jawFacts(L.page, uuid), (f) => good(f) && f.row === 2, '6. a fresh tab: the jaw opens, the snout stays, its row is there', 30000);
	await L.ctx.close();

	if (process.env.JAW_GLB) {
		console.log('\n=== 7. a real animal: four legs from its points ===');
		const b64 = fs.readFileSync(process.env.JAW_GLB).toString('base64');
		const marks = JSON.parse(fs.readFileSync(process.env.JAW_MARKS, 'utf8'));
		const id = await page.evaluate(async (b) => {
			const t = window.__tp.test.v1, bytes = Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
			const before = new Set(await new Promise((r) => t.objectsGroup.subscribe((g) => r(g.children.map((c) => c.uuid)))()));
			const dt = new DataTransfer();
			dt.items.add(new File([bytes], 'animal.glb', { type: 'model/gltf-binary' }));
			const at = document.querySelector('canvas');
			for (const type of ['dragenter', 'dragover', 'drop']) at.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: 640, clientY: 400 }));
			for (let i = 0; i < 100; i++) {
				await new Promise((r) => setTimeout(r, 200));
				const now = await new Promise((r) => t.objectsGroup.subscribe((g) => r(g.children.find((c) => !before.has(c.uuid))?.uuid))());
				if (now) return now;
			}
			return '';
		}, b64);
		h.check(!!id, '7. the animal is in the scene');
		await page.waitForTimeout(2000);
		const four = await ex('create_bones', { object: id, landmarks: marks });
		h.check(four?.ok === true && four.bones.includes('Jaw') && four.bones.includes('HToeR') && four.mouth === 'cut', '7. create_bones {landmarks}: ' + four?.bones?.length + ' bones in ' + four?.ms + ' ms, ' + four?.bytes + ' bytes ' + said(four));
		const bonesOn = (pg) => pg.evaluate((u) => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => { let n = 0; g.getObjectByProperty('uuid', u)?.traverse((o) => o.isBone && n++); r(n); })()), id);
		await h.eventually(() => bonesOn(B.page), (n) => n === four?.bones?.length, '7. the second person has every bone', 60000);
		if (process.env.JAW_OUT) {
			// pictures from inside the app, the same cameras for both: at rest, and the jaw open with the neck turned
			const way = [marks.nose[0] - marks.tail[0][0], marks.nose[2] - marks.tail[0][2]];
			const front = Math.abs(way[0]) > Math.abs(way[1]) ? (way[0] > 0 ? '+x' : '-x') : way[1] > 0 ? '+z' : '-z';
			const pose = (deg) => page.evaluate(({ id, deg, way }) => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => {
				const o = g.getObjectByProperty('uuid', id), T = window.__tp.test.v1.THREE;
				o.getObjectByName('Jaw').quaternion.setFromAxisAngle(new T.Vector3(-way[1], 0, way[0]).normalize(), (-deg * Math.PI) / 180);
				o.getObjectByName('Neck').quaternion.setFromAxisAngle(new T.Vector3(0, 1, 0), (deg * Math.PI) / 180);
				o.updateMatrixWorld(true);
				r(true);
			})()), { id, deg, way });
			const picture = (v) => { const go = (x) => { if (!x || typeof x !== 'object') return typeof x === 'string' && x.length > 5000 ? x : ''; for (const y of Object.values(x)) { const f = go(y); if (f) return f; } return ''; }; return go(v).replace(/^data:[^,]*,/, ''); };
			// the answer's look.hold (a box), as an object or inside a text part
			const holdIn = (x) => {
				if (typeof x === 'string' && x.length < 5000 && x.includes('"hold"')) try { return holdIn(JSON.parse(x)); } catch { return undefined; }
				if (!x || typeof x !== 'object') return undefined;
				if (x.hold && typeof x.hold === 'object') return x.hold;
				for (const y of Object.values(x)) { const f = holdIn(y); if (f) return f; }
				return undefined;
			};
			let hold;
			for (const [name, deg] of [['rest', 0], ['open', 24]]) {
				await pose(deg);
				const shot = await ex('screenshot', { look: hold ? { hold, front } : { front }, uuid: id });
				hold ??= holdIn(shot);
				const img = picture(shot);
				h.check(!!img && !!hold, '7. a look sheet with its cameras, ' + name + (img ? '' : ': ' + short(shot)));
				if (img) fs.writeFileSync(process.env.JAW_OUT + '-' + name + '.png', Buffer.from(img, 'base64'));
			}
		}
	}
	await h.finish(browser);
});
