// build-with-code: an agent's program becomes one model: the host reads the whole program on the card, Allow and Deny only,
// asked for every run; the model reaches a connected peer and a late joiner whole, and a delete, undo, redo of it too.
// END TO END through the agent bridge (a real MCP stdio client), three pages.
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/build-with-code.test.cjs
const h = require('./helpers.cjs');
const { short, hostWithAgent } = require('./lib/agentExport.cjs');
const { PROGRAM, modelOn, same, card, build } = require('./lib/builtModel.cjs');

/** a small table with a cloth on it: every finishing helper once */
const FINISHED = `const wood = material({color: "#7a5230", tile: 0.5, relief: {kind: "grain"}});
add(box(1, 0.8, 1, {bevel: 0.01}).move(0, 0.4, 0).refine(0.06).material(wood).name("table").wear({rule: "edges", color: "#d8b48a", width: 0.05, uneven: 0.5}));
add(grid((u, v) => [(u - 0.5) * 1.5, 0.95, (v - 0.5) * 1.5], 30, 30).material({color: "#b03040", doubleSide: true}).name("cloth").drape({weight: 0.7}));
shade({reach: 0.3});`;

const CAP_MS = 9 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: build-with-code passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

h.run(async () => {
	const browser = await h.launch();
	const { A, T, close } = await hostWithAgent(browser);
	try {
		const B = await h.setupPage(browser, 'B');
		await h.connect(B, A);

		// --- the question
		const q = await T('build_with_code', { code: PROGRAM, name: 'Stone "ball"\u202e', position: [2, 0, 0] });
		h.check(q.needsConfirm === true && !!q.confirmId, '1. the first call only asks: ' + short(q));
		const c = card(A.page);
		await c.waitFor({ timeout: 20000 });
		const lines = PROGRAM.split('\n').length;
		const text = await c.locator('.tp-toast-text').innerText();
		h.check(text.includes('wants to run a program it wrote (' + lines + ' lines) to build "Stone ball"'), '1. the card says what it is: ' + text);
		h.check((await c.locator('.tp-toast-actions button').allInnerTexts()).join() === 'Allow,Deny', '1. Allow and Deny, nothing standing');
		h.check(!(await c.locator('pre').isVisible()), '1. the program is folded at first');
		await c.getByText('Show the program').click();
		h.check((await c.locator('pre').innerText()).trim() === PROGRAM, '1. opened, it is the whole program');
		h.check((await card(B.page).count()) === 0, '1. nobody else is asked');
		await A.page.waitForTimeout(16000);
		h.check(await c.locator('pre').isVisible(), '1. a card being read stays past its 15 s');
		await A.page.locator('#notif-bell').click();
		const row = A.page.locator('#notif-panel .notif-row', { hasText: 'wants to run a program' });
		h.check((await row.locator('summary').count()) === 1, '1. the bell\'s list shows the program too');
		await A.page.locator('.notif-backdrop').click({ position: { x: 5, y: 5 } });
		const early = await T('build_with_code', { confirmId: q.confirmId });
		h.check(early.status === 'pending', '1. unanswered = nothing runs: ' + short(early.status));

		// --- the run
		await c.getByRole('button', { name: 'Allow', exact: true }).click();
		const made = await T('build_with_code', { confirmId: q.confirmId, wait: 60, code: 'add(box(9, 9, 9))' });
		const uuid = made.uuid;
		h.check(made.created?.[0]?.name === 'Stone "ball"', '2. its name holds nothing unseen: ' + short(made.created));
		h.check(!!uuid && made.triangles > 40000 && made.log?.[0] === 'done' && made.touchingNothing?.length === 0, '2. the program that was asked about ran: ' + short({ ...made, code: undefined }));
		const onA = await h.eventually(() => modelOn(A.page, uuid), (m) => m?.meshes === 2 && m.maps >= 3, '2. the host has it, textures too', 60000).then(() => modelOn(A.page, uuid));
		h.check(onA?.tris === made.triangles && onA.pos[0] === 2, '2. at its place, every triangle: ' + short(onA));
		await h.eventually(() => modelOn(B.page, uuid), (m) => same(m, onA), '3. the connected peer has the same model', 60000);

		// --- delete, undo, redo, undo: on both (the agent's page holds no lock on it)
		const stepOn = (/** @type {string} */ fn) => A.page.evaluate((/** @type {string} */ f) => /** @type {any} */ (window).__tp.test.v1.history[f](), fn);
		await A.page.evaluate((/** @type {string} */ u) => /** @type {any} */ (window).__tp.test.v1.objectActions.deleteObjectsByUuid([u]), uuid);
		await h.eventually(() => modelOn(B.page, uuid), (m) => m === null, '4. deleted for the peer', 20000);
		for (const [fn, there, what] of [['undo', true, 'undo brings it back'], ['redo', false, 'redo takes it away'], ['undo', true, 'undo again']]) {
			await stepOn(/** @type {string} */ (fn));
			for (const [p, who] of [[A, 'host'], [B, 'peer']]) await h.eventually(() => modelOn(/** @type {any} */ (p).page, uuid), (m) => (there ? same(m, onA) : m === null), '4. ' + what + ' (' + who + ')', 60000);
		}

		// --- a heavy model with a group inside, away from the middle: every part comes back in its place for the peer
		const nested = await A.page.evaluate(() => {
			const t = /** @type {any} */ (window).__tp.test.v1, THREE = t.THREE;
			/** @type {any} */ let g;
			t.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))();
			const root = new THREE.Group(), inner = new THREE.Group();
			root.name = 'Nested';
			root.position.set(5, 0, 0);
			inner.position.set(1, 0, 0);
			inner.add(new THREE.Mesh(new THREE.BufferGeometry().copy(new THREE.SphereGeometry(0.4, 300, 300)), new THREE.MeshStandardMaterial()));
			root.add(inner);
			g.add(root);
			t.commandsHandler.sendObjects(null, root);
			return root.uuid;
		});
		const places = (/** @type {any} */ page) => page.evaluate((/** @type {string} */ u) => {
			/** @type {any} */ let g;
			/** @type {any} */ (window).__tp.test.v1.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))();
			const o = g?.getObjectByProperty('uuid', u);
			/** @type {string[]} */ const at = [];
			o?.updateWorldMatrix(true, true);
			o?.traverse((/** @type {any} */ m) => m !== o && at.push((m.isMesh ? 'mesh ' : 'group ') + m.matrixWorld.elements.slice(12, 15).map((/** @type {number} */ n) => Math.round(n * 100) / 100)));
			return at.join(' | ');
		}, nested);
		const right = 'group 6,0,0 | mesh 6,0,0';
		await h.eventually(() => places(B.page), (p) => p === right, '5. a model with a group inside: in place for the peer', 30000);
		await A.page.evaluate((/** @type {string} */ u) => /** @type {any} */ (window).__tp.test.v1.objectActions.deleteObjectsByUuid([u]), nested);
		await h.eventually(() => places(B.page), (p) => p === '', '5. deleted for the peer', 15000);
		await stepOn('undo');
		await h.eventually(() => places(A.page), (p) => p === right, '5. undo: in place here', 15000);
		await h.eventually(() => places(B.page), (p) => p === right, '5. undo: in place for the peer', 30000);

		// --- a late joiner
		const D = await h.setupPage(browser, 'D');
		await h.connect(D, A);
		await h.eventually(() => modelOn(D.page, uuid), (m) => same(m, onA), '5. a late joiner has the same model', 90000);

		// --- the finishing helpers, in the real worker: relief, wear, a cloth that settles, soft shading
		const fine = await build(A.page, T, { code: FINISHED, name: 'Finished' });
		h.check(!fine.error && fine.surfaces?.some((/** @type {string} */ l) => /^drape "cloth": \d+ of \d+ points touch/.test(l)), '6. the finishing work is told: ' + short(fine.surfaces ?? fine));
		const finish = (/** @type {any} */ page) => page.evaluate((/** @type {string} */ u) => {
			/** @type {any} */ let g;
			/** @type {any} */ (window).__tp.test.v1.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))();
			const o = g?.getObjectByProperty('uuid', u);
			if (!o) return null;
			const out = { meshes: 0, normals: 0, painted: 0, dark: 255, low: 9 };
			o.updateWorldMatrix(true, true);
			o.traverse((/** @type {any} */ m) => {
				if (!m.isMesh) return;
				out.meshes++;
				if (m.material.normalMap?.image?.width) out.normals++;
				const c = m.geometry.attributes.color, p = m.geometry.attributes.position;
				if (c && m.material.vertexColors) out.painted++;
				for (let i = 0; c && i < c.count; i++) out.dark = Math.min(out.dark, Math.round(c.getX(i) * 255));
				if (m.material.side === 2) for (let i = 0; i < p.count; i++) out.low = Math.min(out.low, Math.round(p.getY(i) * 100) / 100);
			});
			return out;
		}, fine.uuid);
		const good = (/** @type {any} */ f) => f?.meshes === 2 && f.normals === 1 && f.painted === 2 && f.dark < 120 && f.low < 0.75 && f.low > -0.01;
		await h.eventually(() => finish(A.page), good, '6. relief, paint and shading are on the model, the cloth hangs over the table', 60000);
		const mine = JSON.stringify(await finish(A.page));
		await h.eventually(() => finish(B.page), (f) => JSON.stringify(f) === mine, '6. the peer has the same finish', 60000);

		// --- two one-sided sheets, one wound each way: the one that faces down is named, the other is not
		const sheets = await build(A.page, T, { name: 'Two sheets', code: 'add(grid((u, v) => [u * 4, 0, v * 4], 4, 4).name("one")); add(grid((u, v) => [v * 4, 1, u * 4], 4, 4).name("two"));' });
		const down = (sheets.warnings ?? []).filter((/** @type {string} */ w) => /facing DOWN/.test(w)).join();
		h.check(!!sheets.uuid && /: one\./.test(down) !== /: two\./.test(down), '6b. a one-sided sheet facing down is named: ' + short(sheets.warnings ?? sheets));

		// --- a program that fails, then a No
		const bad = await build(A.page, T, { code: 'const r = 1;\nadd(sphere(r).move(NaN, 0, 0));', name: 'Bad' });
		h.check(bad.built === false && bad.line === 2, '7. an error names its line and builds nothing: ' + short(bad));

		// --- three questions open: the host's tab refuses the next by itself, which is not a No and starts no wait
		/** @type {string[]} */ const looks = [];
		for (const exposure of [1.3, 1.2, 1.1]) looks.push((await T('set_sky', { exposure })).confirmId);
		h.check(looks.every(Boolean) && new Set(looks).size === 3, '7a. premise: three questions are open: ' + short(looks));
		for (const size of [1.2, 1.3]) {
			const full = await T('build_with_code', { code: 'add(box(1, 1, ' + size + '));', name: 'Fourth' });
			h.check(full.needsConfirm === true, '7a. asking is not held back by a wait (' + size + '): ' + short(full));
			const r = full.confirmId ? await T('build_with_code', { confirmId: full.confirmId, wait: 20 }) : full;
			h.check(r.busy === true && r.status === 'busy' && !r.denied && !/(host|person) said no/.test(r.error), '7a. it was not shown, and nobody said no (' + size + '): ' + short(r));
			h.check(looks.every((id) => r.openQuestions?.some((/** @type {any} */ o) => o.confirmId === id)), '7a. the answer names the open ones (' + size + ')');
		}
		h.check((await A.page.locator('.tp-toast', { hasText: '"Fourth"' }).count()) === 0, '7a. the host saw no fourth card');
		// a card leaves the screen after 15 s and its question stays in the bell's list: answered there, however slow the host
		const said = async () => (await Promise.all(looks.map((id) => T('set_sky', { confirmId: id })))).filter((r) => r.denied === true).length;
		await A.page.locator('#notif-bell').click();
		const lookRows = A.page.locator('#notif-panel .notif-row', { hasText: 'wants to change the whole scene' });
		for (let no = 1; no <= 3; no++) {
			await lookRows.getByRole('button', { name: 'Deny', exact: true }).first().click({ timeout: 20000 });
			await h.eventually(said, (n) => n === no, '7a. ' + no + ' of 3 answered', 10000);
		}
		await A.page.locator('.notif-backdrop').click({ position: { x: 5, y: 5 } });
		for (const id of looks) h.check((await T('set_sky', { confirmId: id, wait: 20 })).denied === true, '7a. a real Deny still reads as a No');

		const no = await T('build_with_code', { code: 'add(box(1, 1, 1));', name: 'Box' });
		await card(A.page).getByRole('button', { name: 'Deny', exact: true }).click({ timeout: 20000 });
		const denied = await T('build_with_code', { confirmId: no.confirmId, wait: 20 });
		h.check(denied.denied === true, '8. a No builds nothing: ' + short(denied));
		const again = await T('build_with_code', { code: 'add(box(1, 1, 1.1));', name: 'Box' });
		h.check(!again.needsConfirm && again.refused === true, '8. and no new question straight after it: ' + short(again));
	} finally {
		await close();
	}
	await h.finish(browser);
});
