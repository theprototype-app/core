// FUR AND GRASS (userData.fur): a coat grows on the mesh on every screen, and is never part of the object.
//   1. no fur: nothing loaded; a preset grows a coat (undercoat and hairs), it compiles and it is in the picture
//   2. a peer gets it, a change too, undo takes one step back, a late joiner has it
//   3. copies: duplicate, an array, a prefab placed twice: each real copy grows its own coat once, none carries one along
//   4. painted fur (`_fur`) survives the way to a peer and a prefab; parts without it stay bare; it grows on bones
//   5. grass: a lawn on a box, and rings of blades on a ground of 200 m
//   6. a lower level draws less, off leaves the painted coat, None leaves nothing
//   9. a face that moves (a shape key) takes its hairs and its undercoat along, on bones too, and back
//   10. a page held to 30 pictures a second (a phone or a browser that saves energy) keeps its coat
//   APP_URL=https://theprototype.app:7231/ e2e-slot --remote-only --dev $PWD 7231 -- node tests/e2e/fur-look.test.cjs
const h = require('./helpers.cjs');

const debug = (page) => page.evaluate(() => window.__tp.test.v1.furRuntime?.furDebug?.() ?? { coats: [] });
const coats = async (page) => (await debug(page)).coats;
const setFur = (page, id, patch) => page.evaluate(([i, p]) => window.__tp.test.v1.furActions.setObjectFur(i, p), [id, patch]);
/** everything named like a coat: at the scene root, and inside the objects (must be none) */
const parts = (page) =>
	page.evaluate(() => {
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		const s = window.__tp.test.v1;
		const is = (o) => o.name === 'fur-coat' || o.name === 'fur-shells';
		let inside = 0;
		read(s.objectsGroup).traverse((o) => is(o) && inside++);
		return { root: read(s.globalScene).children.filter(is).length, inside };
	});
/** pixels the coats change in a picture @param {any} page @param {number[]} from @param {number[]} to @param {string[]} [names] only these parts of them */
const covers = (page, from, to, names = ['fur-coat', 'fur-shells']) =>
	page.evaluate(
		([from, to, names]) => {
			const s = window.__tp.test.v1;
			const read = (st) => {
				let v;
				st.subscribe((x) => (v = x))();
				return v;
			};
			const { THREE } = s;
			const r = read(s.globalRenderer);
			const scene = read(s.globalScene);
			const cam = new THREE.PerspectiveCamera(40, 1, 0.05, 300);
			cam.position.set(...from);
			cam.lookAt(...to);
			cam.updateMatrixWorld(true);
			const N = 160;
			const t = new THREE.WebGLRenderTarget(N, N, { samples: 4 });
			const take = () => {
				const old = r.getRenderTarget();
				const px = new Uint8Array(N * N * 4);
				r.setRenderTarget(t);
				r.render(scene, cam);
				r.readRenderTargetPixels(t, 0, 0, N, N, px);
				r.setRenderTarget(old);
				return px;
			};
			const list = scene.children.filter((o) => names.includes(o.name));
			const on = take();
			for (const o of list) o.visible = false;
			const off = take();
			for (const o of list) o.visible = true;
			t.dispose();
			let n = 0;
			for (let i = 0; i < on.length; i += 4) if (Math.abs(on[i] - off[i]) + Math.abs(on[i + 1] - off[i + 1]) + Math.abs(on[i + 2] - off[i + 2]) > 12) n++;
			return n / (N * N);
		},
		[from, to, names]
	);
/** @param {any} page @param {string} command @param {number[]} at @param {string} name */
const make = (page, command, at, name, scale = [1, 1, 1]) =>
	page.evaluate(
		([command, at, name, scale]) => {
			const s = window.__tp.test.v1;
			s.commandsHandler.sceneCommand(command);
			let o;
			s.selectedObject.subscribe((x) => (o = x))();
			o.name = name;
			o.position.set(...at);
			o.scale.set(...scale);
			o.updateMatrixWorld(true);
			s.selectedObjects?.set?.([]);
			return o.uuid;
		},
		[command, at, name, scale]
	);
/** every picture at least 33 ms after the one before, whatever the screen does */
const thirtyASecond = () => {
	const real = window.requestAnimationFrame.bind(window);
	/** @type {Map<number, FrameRequestCallback>} */
	let waiting = new Map();
	let id = 0;
	let last = 0;
	const tick = (/** @type {number} */ now) => {
		real(tick);
		if (now - last < 32) return;
		last = now;
		const list = waiting;
		waiting = new Map();
		for (const f of list.values()) {
			try {
				f(now);
			} catch (e) {
				setTimeout(() => {
					throw e;
				});
			}
		}
	};
	real(tick);
	window.requestAnimationFrame = (f) => (waiting.set(++id, f), id);
	window.cancelAnimationFrame = (n) => void waiting.delete(n);
};
const grown = (id, n = 1) => (list) => list.filter((c) => c.uuid === id && c.strands > 100).length === n;

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const [A, B] = await Promise.all([h.setupPage(browser, 'A'), h.setupPage(browser, 'B')]);
	/** @type {string[]} */
	const errors = [];
	for (const p of [A.page, B.page]) p.on('console', (m) => /THREE.*(Shader|Program)|shader error|fur could not grow/i.test(m.text()) && errors.push(m.text().slice(0, 1500)));

	// ---- 1
	const ball = await make(A.page, '/create sphere', [0, 1, 0], 'fur-ball');
	h.check((await coats(A.page)).length === 0 && (await parts(A.page)).root === 0, '1. nothing is furry: no coat');
	await setFur(A.page, ball, { preset: 'fox' });
	await h.eventually(() => coats(A.page), grown(ball), '1. a preset grows a coat', 30000);
	await A.page.evaluate(() => window.__tp.test.v1.furRuntime.forceFurLevel('mid')); // not what this machine's speed says
	await h.eventually(() => coats(A.page), (c) => c[0]?.shells > 0 && c[0].strands > 5000, '1. hairs and an undercoat', 20000);
	const share = await covers(A.page, [0, 1.4, 3.4], [0, 1, 0]);
	h.check(share > 0.15, `1. it is in the picture (${(share * 100).toFixed(1)} % of it)`);
	h.check(errors.length === 0, `1. it compiles (${errors[0] ?? 'no error'})`);

	// a coat leans in its shader: its shadow is drawn again then, and not while it rests
	const maps = () => A.page.evaluate(() => window.__tp.test.v1.shadowUpdates.shadowUpdateStats().drawn);
	const drawnIn = async (ms) => {
		const from = await maps();
		await A.page.waitForTimeout(ms);
		return (await maps()) - from;
	};
	await h.eventually(() => drawnIn(1000), (n) => n === 0, '1. a coat at rest asks for no new shadow', 30000);
	const push = (to) => A.page.evaluate(([id, x]) => new Promise((done) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', id);
		const from = o.position.x;
		const t0 = performance.now();
		(function step() {
			const f = Math.min(1, (performance.now() - t0) / 400);
			o.position.x = from + (x - from) * f;
			o.updateMatrixWorld(true);
			// two frames more: the ball itself has its last shadow by then
			f < 1 ? requestAnimationFrame(step) : requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)));
		})();
	}), [ball, to]);
	await push(1.5);
	const trailing = await drawnIn(1000);
	h.check(trailing >= 2, `1. the ball has stopped, its hairs still swing back: the shadow comes along (${trailing} times)`);
	await push(0);
	await h.eventually(() => drawnIn(1000), (n) => n === 0, '1. they hang still again: no more', 30000);

	// ---- 2
	await h.connect(A, B);
	await h.eventually(() => coats(B.page), grown(ball), '2. a joiner sees the fur', 40000);
	const long = async (page) => (await coats(page)).find((c) => c.uuid === ball)?.length ?? 0;
	await B.page.evaluate(() => window.__tp.test.v1.furRuntime.forceFurLevel('low'));
	const was = await long(A.page);
	await covers(B.page, [0, 1.4, 3.4], [0, 1, 0]);
	await setFur(A.page, ball, { length: 0.15 });
	const record = (page) => page.evaluate((id) => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return g.getObjectByProperty('uuid', id)?.userData?.fur ?? null; }, ball);
	await h.eventually(() => record(B.page), (f) => f?.length === 0.15, '2. a change reaches the peer', 10000);
	await covers(A.page, [0, 1.4, 3.4], [0, 1, 0]);
	// it grows again a moment after the record changed, later on a busy machine
	await h.eventually(() => long(A.page), (l) => l > was * 2, `2. and the coat is longer than ${was.toFixed(3)} m`, 15000);
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => record(B.page), (f) => f?.length === 0.05, '2. undo takes that one change back on both', 10000);

	// ---- 3
	const twin = await A.page.evaluate((id) => window.__tp.test.v1.objectActions.duplicateObject(id)?.uuid ?? null, ball);
	await h.eventually(() => coats(A.page), (c) => grown(ball)(c) && grown(twin)(c) && c.length === 2, '3. a duplicate grows its own coat, once', 30000);
	const placed = await A.page.evaluate(async (id) => {
		const s = window.__tp.test.v1;
		const entry = await s.prefabs.savePrefab(id, 'furry');
		for (const x of [4, 7]) s.prefabs.instantiatePrefab(entry, new s.THREE.Vector3(x, 1, 0));
		return !!entry;
	}, ball);
	h.check(placed, '3. premise: a prefab was saved and placed twice');
	await h.eventually(() => coats(A.page), (c) => c.length === 4 && c.every((x) => x.strands > 100), '3. each placed copy grows its own coat, once', 40000);
	await h.eventually(() => coats(B.page), (c) => c.length === 2, '3. the peer grows as many as its level allows (2 of 4)', 40000);
	const all = await parts(A.page);
	h.check(all.inside === 0 && all.root === 8, `3. no coat is inside an object, two parts a coat stand at the root (${JSON.stringify(all)})`);
	const saved = await A.page.evaluate(() => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		return JSON.stringify(g.toJSON()).includes('fur-coat');
	});
	h.check(!saved, '3. nor in what a save writes');
	const post = await make(A.page, '/create sphere', [0, 1, 5], 'fur-row', [0.4, 0.4, 0.4]);
	await setFur(A.page, post, { preset: 'short' });
	await h.eventually(() => coats(A.page), grown(post), '3. premise: one more furry ball', 30000);
	await A.page.evaluate((id) => window.__tp.test.v1.arrayActions.setArray(id, { mode: 'line', count: 5, step: [1, 0, 0] }), post);
	await A.page.waitForTimeout(2500);
	h.check((await coats(A.page)).length === 5, `3. an array's drawn copies grow none (${(await coats(A.page)).length} coats)`);

	// ---- 4
	const beast = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const { THREE } = s;
		const group = new THREE.Group();
		group.name = 'fur-beast';
		// a plain mesh, as a model file gives: a made cylinder is sent by its measures, without its paint
		const g = new THREE.BufferGeometry().copy(new THREE.CylinderGeometry(0.3, 0.3, 2, 16, 8));
		const n = g.attributes.position.count;
		g.setAttribute('_fur', new THREE.BufferAttribute(Float32Array.from({ length: n * 4 }, (_, i) => [0, -1, 0, g.attributes.position.getY(i >> 2) > 0 ? 1 : 0][i % 4]), 4));
		const body = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#8a5a30' }));
		const claw = new THREE.Mesh(new THREE.BoxGeometry(1, 0.2, 1), new THREE.MeshStandardMaterial({ color: '#111111' }));
		claw.position.y = -1;
		body.name = 'beast-body';
		claw.name = 'beast-claw';
		group.add(body, claw);
		group.position.set(-4, 1, 0);
		group.userData.fur = { length: 0.1 };
		s.objectsGroup.update((x) => (x.add(group), x));
		const entry = await s.prefabs.savePrefab(group.uuid, 'beast'); // placed, it goes out to the peer
		s.prefabs.instantiatePrefab(entry, new THREE.Vector3(-4, 1, 6));
		return body.uuid;
	});
	await h.eventually(() => coats(A.page), grown(beast), '4. painted fur grows', 30000);
	const names = (page) =>
		page.evaluate(() => {
			const s = window.__tp.test.v1;
			let g;
			s.objectsGroup.subscribe((x) => (g = x))();
			return s.furRuntime.furDebug().coats.map((c) => g.getObjectByProperty('uuid', c.uuid)?.name);
		});
	h.check(!(await names(A.page)).some((n) => /claw/.test(n)), `4. a part without paint stays bare (${await names(A.page)})`);
	const paint = (page) =>
		page.evaluate(() => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
			const found = [];
			g.traverse((o) => /^beast-body/.test(o.name ?? '') && found.push(o.geometry?.attributes?._fur?.itemSize ?? 0));
			return found;
		});
	await h.eventually(() => paint(B.page), (p) => p.length > 0 && p.every((x) => x === 4), '4. the paint arrived at the peer', 30000);
	const bones = await A.page.evaluate(() => {
		const s = window.__tp.test.v1;
		const { THREE } = s;
		const g = new THREE.CylinderGeometry(0.4, 0.4, 2, 16, 8);
		const n = g.attributes.position.count;
		g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4), 4));
		g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Float32Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : 1)), 4));
		const m = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial({ color: '#aa7744' }));
		const bone = new THREE.Bone();
		m.add(bone);
		m.bind(new THREE.Skeleton([bone]));
		bone.position.y = 3; // the coat has to go along
		m.position.set(-8, 1, 0);
		m.userData.fur = { length: 0.08 };
		m.name = 'fur-bones';
		s.objectsGroup.update((x) => (x.add(m), x));
		return m.uuid;
	});
	await h.eventually(() => coats(A.page), (c) => c.some((x) => x.uuid === bones && x.skinned && x.strands > 100), '4. fur grows on bones', 30000);
	const moved = await covers(A.page, [-8, 4, 6], [-8, 4, 0]);
	h.check(moved > 0.03, `4. and stands where the bone is (${(moved * 100).toFixed(1)} %)`);

	// ---- 5
	await A.page.evaluate((ids) => {
		for (const id of ids) window.__tp.test.v1.furActions.setObjectFur(id, null);
		let g;
		const s = window.__tp.test.v1;
		s.objectsGroup.subscribe((x) => (g = x))();
		for (const o of [...g.children]) if (o.userData.fur && !ids.includes(o.uuid)) s.furActions.setObjectFur(o.uuid, null);
	}, [ball, twin, post]);
	await h.eventually(() => parts(A.page), (p) => p.root === 0, '5. premise: None takes every coat off', 20000);
	const lawn = await make(A.page, '/create box', [20, 0, 0], 'fur-lawn', [2, 0.1, 2]);
	await setFur(A.page, lawn, { preset: 'meadow' });
	await h.eventually(() => coats(A.page), (c) => c.some((x) => x.uuid === lawn && !x.field && x.strands >= 50), '5. grass on a small ground', 30000);
	const small = await covers(A.page, [20, 1.2, 3], [20, 0.2, 0]);
	h.check(small > 0.08, `5. it is in the picture (${(small * 100).toFixed(1)} %)`);
	const ground = await make(A.page, '/create box', [200, 0, 0], 'fur-ground', [200, 0.1, 200]);
	// red roots, green tips: the ground takes the grass's mean colour, blades like it would not be counted
	await setFur(A.page, ground, { preset: 'lawn', color: '#ff0000', tip: '#00ff00' });
	await h.eventually(() => coats(A.page), (c) => c.some((x) => x.uuid === ground && x.field), '5. a big ground draws rings of blades', 30000);
	const [middle, edge] = [await covers(A.page, [200, 1.5, 0], [203, 0, 0]), await covers(A.page, [280, 1.5, 60], [283, 0, 60])];
	h.check(middle > 0.3 && edge > 0.3, `5. grass wherever one stands (${(middle * 100).toFixed(0)} %, ${(edge * 100).toFixed(0)} %)`);
	const beside = await covers(A.page, [340, 1.5, 0], [343, 0, 0]);
	h.check(beside < 0.01, `5. and none beside the ground (${(beside * 100).toFixed(1)} %)`);

	// ---- 6
	const strands = async () => (await coats(A.page)).reduce((n, c) => n + (c.strands ?? 0), 0);
	const mid = await strands();
	await A.page.evaluate(() => window.__tp.test.v1.furRuntime.forceFurLevel('simple'));
	await h.eventually(strands, (n) => n > 0 && n < mid / 2, '6. a simpler level draws less', 20000);
	await A.page.evaluate(() => window.__tp.test.v1.furRuntime.forceFurLevel('off'));
	await h.eventually(() => parts(A.page), (p) => p.root === 0, '6. off grows nothing', 20000);
	const painted = await A.page.evaluate((id) => window.__tp.test.v1.hairRuntime.hairDebug().some((x) => x.uuid === id && x.live), ground);
	h.check(painted, '6. the painted coat stays');

	// ---- 7. the Add menu
	await A.page.evaluate(() => window.__tp.test.v1.furRuntime.forceFurLevel('simple'));
	for (const label of ['Fur ball', 'Tall grass']) {
		const find = (page) => page.evaluate((n) => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); const o = g.children.find((c) => c.name === n); return o ? { uuid: o.uuid, fur: o.userData.fur ?? null } : null; }, label);
		const listed = await A.page.evaluate(async (label) => {
			const items = window.__tp.test.v1.addObjects.buildAddChildren(() => [0, 0, 40]).flatMap((g) => g.children ?? []);
			const item = items.find((i) => i.label === label);
			item?.action();
			return !!item;
		}, label);
		h.check(listed, `7. the Add menu has ${label}`);
		await h.eventually(() => Promise.all([find(A.page), find(B.page)]), ([a, b]) => !!a?.fur && JSON.stringify(a) === JSON.stringify(b), `7. ${label} stands on both screens, furry`, 15000);
		await A.page.evaluate(() => window.__tp.test.v1.history.undo());
		await h.eventually(() => Promise.all([find(A.page), find(B.page)]), ([a, b]) => !a && !b, `7. one undo takes ${label} away`, 10000);
	}
	// ---- 8. broken, it is drawn in pieces: its coat does not stay behind in the air
	const ai = (name, args) => A.page.evaluate(([n, x]) => window.__tp.test.v1.aiTools.executeAiTool(n, x), [name, args]);
	await A.page.evaluate(() => window.__tp.test.v1.furRuntime.forceFurLevel('mid'));
	await ai('create_objects', { objects: [{ kind: 'primitive', primitive: 'Sphere', params: [0.5, 32, 24], name: 'Piggy', position: [0, 1, 80] }] });
	const piggy = await A.page.evaluate(() => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return g.children.find((o) => o.name === 'Piggy')?.uuid; });
	await ai('update_objects', { updates: [{ uuid: piggy, set: { 'object.fur': 'fox', 'breakable.like': 'stone', 'breakable.pieces': 12 } }] });
	await ai('create_flow_nodes', { graph: 'scene', text: `n1 = keypress {code: "KeyK"}\nn2 = break {how: "place", radius: 2, target: "${piggy}"}\nn1 -> n2.trigger` });
	await h.eventually(() => coats(A.page), grown(piggy), '8. a furry ball that can break', 40000);
	const pieces = () => A.page.evaluate(async (id) => (await (await window.__tp.test.v1.softProps.loadSoft()).loadBreaking()).breakDebug(id), piggy);
	const see = () => covers(A.page, [0, 1.2, 82.6], [0, 1, 80]);
	await A.page.evaluate(() => window.__tp.test.v1.playMode.requestPlay());
	await h.eventually(pieces, (i) => i?.ready && !i.drawn, '8. playing, whole', 40000);
	const whole = await see();
	h.check(whole > 0.1, `8. its coat is in the picture (${(whole * 100).toFixed(1)} %)`);
	await A.page.keyboard.press('k');
	await h.eventually(pieces, (i) => i?.drawn, '8. broken', 30000);
	await h.eventually(see, (v) => v < 0.002, '8. no coat is left in the air', 10000);
	await A.page.evaluate(() => window.__tp.test.v1.playMode.exitPlay?.());
	await h.eventually(pieces, (i) => !i?.drawn, '8. whole again after Play', 40000);
	await h.eventually(see, (v) => v > whole * 0.7, '8. with its coat', 20000);
	// ---- 9. a shape key moves the skin: here all of it, three units up, on a ball without bones and on one with
	const shaped = await A.page.evaluate(() => {
		const s = window.__tp.test.v1, { THREE } = s;
		let group;
		s.objectsGroup.subscribe((x) => (group = x))();
		return [false, true].map((bones, i) => {
			const g = new THREE.SphereGeometry(0.5, 32, 24), n = g.attributes.position.count;
			g.morphAttributes.position = [new THREE.BufferAttribute(new Float32Array(n * 3).map((_, k) => (k % 3 === 1 ? 3 : 0)), 3)];
			g.morphTargetsRelative = true;
			g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4), 4));
			g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(n * 4).map((_, k) => (k % 4 ? 0 : 1)), 4));
			const m = new (bones ? THREE.SkinnedMesh : THREE.Mesh)(g, new THREE.MeshStandardMaterial({ color: '#c06020' }));
			m.frustumCulled = false;
			const top = new THREE.Group(), bone = new THREE.Bone();
			if (bones) m.add(bone);
			top.add(m);
			top.position.set(i * 20, 1, 120);
			group.add(top);
			top.updateMatrixWorld(true);
			if (bones) m.bind(new THREE.Skeleton([bone]));
			s.furActions.setObjectFur(top.uuid, { preset: 'fox' });
			return { mesh: m.uuid, x: i * 20, label: bones ? 'on bones' : 'without bones' };
		});
	});
	const pull = (id, w) => A.page.evaluate(([id, w]) => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); g.getObjectByProperty('uuid', id).morphTargetInfluences[0] = w; }, [id, w]);
	for (const { mesh, x, label } of shaped) {
		await h.eventually(() => coats(A.page), grown(mesh), `9. premise: a coat on a face, ${label}`, 40000);
		for (const part of ['fur-coat', 'fur-shells']) {
			const at = (y) => covers(A.page, [x, y, 122.6], [x, y, 120], [part]);
			const rest = await at(1);
			h.check(rest > 0.03 && (await at(4)) < 0.002, `9. ${part} ${label} stands on the face at rest (${(rest * 100).toFixed(1)} %)`);
			await pull(mesh, 1);
			await A.page.waitForTimeout(100);
			const [gone, there] = [await at(1), await at(4)];
			h.check(gone < 0.002 && there > rest * 0.7, `9. ${part} ${label} goes with the shape (${(there * 100).toFixed(1)} % there, ${(gone * 100).toFixed(1)} % left behind)`);
			await pull(mesh, 0);
			await A.page.waitForTimeout(100);
			h.check((await at(1)) > rest * 0.7 && (await at(4)) < 0.002, `9. ${part} ${label} comes back with it`);
		}
	}
	// ---- 10
	const C = await h.setupPage(browser, 'C', { init: thirtyASecond });
	const calm = await make(C.page, '/create sphere', [0, 1, 0], 'fur-calm');
	await setFur(C.page, calm, { preset: 'fox' });
	await h.eventually(() => coats(C.page), grown(calm), '10. a coat at 30 pictures a second', 30000);
	const gap = await C.page.evaluate(() => new Promise((done) => {
		const at = [];
		requestAnimationFrame(function f(t) {
			at.push(t);
			at.length < 61 ? requestAnimationFrame(f) : done((at[60] - at[0]) / 60);
		});
	}));
	h.check(gap > 31 && gap < 45, `10. premise: ${gap.toFixed(1)} ms from picture to picture`);
	const start = (await debug(C.page)).level;
	const seen = [start];
	for (const until = Date.now() + 40000; Date.now() < until; await C.page.waitForTimeout(250)) {
		const { level } = await debug(C.page);
		if (level !== seen[seen.length - 1]) seen.push(level);
	}
	h.check(seen.length > 1, `10. premise: it was slow enough to be looked at (${seen.join(', ')})`);
	// it looks one level lower, and one more where that one was not far enough, then gives it back: start, lower, lower, start
	const down = seen.slice(0, -1).map((l) => ['off', 'simple', 'low', 'light', 'mid', 'high'].indexOf(l));
	h.check(seen[seen.length - 1] === start && seen.length <= 4 && down.every((n, i) => n >= 0 && (!i || n < down[i - 1])), `10. 40 s later it is what it was, with one short look at less (${seen.join(', ')})`);
	h.check((await coats(C.page)).filter((c) => c.uuid === calm && c.strands > 100).length === 1, '10. and the coat is there');
	h.check(errors.length === 0, `no shader error (${errors[0] ?? 'none'})`);
	await h.finish(browser);
});
