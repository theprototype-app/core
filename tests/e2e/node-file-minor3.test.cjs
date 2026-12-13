// 2.0-n3c step 4/5 (roadmap 2.0 N4a, formatMinor 3): what the scene file carries (a custom node, a per-node `v`,
// the Convert to code marker) through a REAL reload (autosave), a .tpscene load
// into a live room, the phone node sheet, and (OLD_APP_URL = the previous release, the compat pass) an older build
// opening the newer file.
//
// 2.0 NODE-06 (20-convert): a custom node is a code node that holds its own module (a `controls` key); there is no
// definition list in a save or on the wire. The rows that pinned `nodeDefs` now pin its absence and the node's own code.
// The old shape (customnode + nodeDefs) is opened by convert-step part 7.
//
// §5 runs in the compat pass (desk.compat OLD_APP_URL = previous; claude:9 S3 on #814): the release before the tree
// opens what this build saves. Before mac-skip-is-red-sweep-2 it pointed at v1.67.1 (N3C_OLD_URL, the release before
// minor 3); that proof stands in the 1.71 lane's STATUS.
//
// Counterfactual (run 2026-11-20, evidence e2e-cf2-autosave-no-defs.log): autosave.js restoring no definitions ->
// "the custom node's definition comes back after a real reload" and "its instance draws its two sockets again" red
// (the v1.68.0 state of the reload path). The merge / v / data.type guards have unit counterfactuals
// (tests/unit/nodeFileMinor3.test.js).
const h = require('./helpers.cjs');
const fs = require('fs');
const os = require('os');
const path = require('path');

const OUT = path.join(os.homedir(), '.code/lanes-30/after-2.0/2.0-n3c/');
fs.mkdirSync(OUT, { recursive: true });
const OLD = process.env.OLD_APP_URL || '';

const DEF = {
	name: 'Wobble',
	params: [
		{ key: 'speed', kind: 'range', min: 0, max: 10, step: 0.1 },
		{ key: 'size', kind: 'range', min: 0, max: 5, step: 1 }
	],
	code: 'object.rotation.y = base.rot[1] + time * (data.speed ?? 1);\n'
};
const DOC = {
	scene: {
		nodes: [
			{ id: 'n1', type: 'number', position: { x: 0, y: 0 }, data: { type: 'number', label: 'n1', value: 3 } },
			{ id: 'n2', type: 'number', position: { x: 0, y: 120 }, data: { type: 'number', label: 'n2', value: 4 } },
			{ id: 'm', type: 'math', position: { x: 260, y: 0 }, data: { type: 'math', label: 'm', op: 'mul', a: 0, b: 0 } },
			{ id: 'cn1', type: 'script', position: { x: 260, y: 200 }, data: { type: 'script', label: 'Wobble', code: '', speed: 1, size: 2 } }
		],
		edges: [
			{ id: 'e-n1-m.a', source: 'n1', target: 'm', targetHandle: 'a' },
			{ id: 'e-n2-m.b', source: 'n2', target: 'm', targetHandle: 'b' },
			{ id: 'e-n1-cn1.speed', source: 'n1', target: 'cn1', targetHandle: 'speed' }
		]
	}
};

const graph = (page) =>
	page.evaluate(() => {
		let ns;
		window.__tp.test.v1.flowNodes.subscribe((v) => (ns = v))();
		return ns.map((n) => ({ id: n.id, type: n.type, v: n.v, data: JSON.parse(JSON.stringify(n.data ?? {})) }));
	});
const cn = (page) =>
	page.evaluate(() => {
		let ns, es;
		window.__tp.test.v1.flowNodes.subscribe((v) => (ns = v))();
		window.__tp.test.v1.flowEdges.subscribe((v) => (es = v))();
		const n = ns.find((x) => x.id === 'cn1');
		return { type: n?.type ?? null, code: n?.data?.code ?? '', speed: n?.data?.speed, wired: es.some((e) => e.target === 'cn1' && e.targetHandle === 'speed') };
	});
const value = (page, id) =>
	page.evaluate((id) => {
		let v;
		window.__tp.test.v1.flowValues.subscribe((x) => (v = x))();
		const r = v[id];
		return r && typeof r === 'object' && r.__handles ? r.__default : r;
	}, id);
const sockets = (page, id) => page.evaluate((id) => document.querySelectorAll(`.svelteFlow [data-id="${id}"] .script-in[data-socket]`).length, id);
const card = (id) => `.svelteFlow .svelte-flow__node[data-id="${id}"]`;

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { storage: { flowPropsOpen: 'true', flowPropsTab: 'info' } });
	const p = A.page;

	// --- 1. a scene with a custom node and a converted Math -------------------------------------
	console.log('\n=== 1. author ===');
	const CODE = await p.evaluate(
		async ([def, doc]) => {
			const t = window.__tp.test.v1;
			const { customModuleText } = await import('/src/lib/nodes/library/convertStep.js');
			const d = JSON.parse(JSON.stringify(doc));
			d.scene.nodes.find((n) => n.id === 'cn1').data.code = customModuleText(def);
			t.restoreGraphs(d);
			return d.scene.nodes.find((n) => n.id === 'cn1').data.code;
		},
		[DEF, DOC]
	);
	h.check(/controls:/.test(CODE) && CODE.includes('speed') && CODE.includes('size'), 'the custom node is a code node whose module names its controls');
	await p.locator('p[title="Node editor (N)"]').click();
	await p.waitForTimeout(1500);
	await h.eventually(() => sockets(p, 'cn1'), (n) => n === 2, 'the custom node draws a socket per range control (read from its own code)');
	const conv = await p.evaluate(() => window.__tp.test.v1.convertToCode.convertNode('m'));
	h.check(conv?.ok === true, 'Math converts to code');
	await h.eventually(() => value(p, 'm'), (v) => v === 12, 'the converted Math reads 12');
	const payload = await p.evaluate(() => JSON.parse(JSON.stringify(window.__tp.test.v1.sessions.buildSessionPayload('minor3'))));
	h.check(payload.formatMinor >= 3, `the file says formatMinor 3 or later (${payload.formatMinor})`);
	h.check(payload.nodeDefs === undefined, 'the .tpscene carries no definition list');
	const cnSaved = payload.graphs.scene.nodes.find((n) => n.id === 'cn1');
	h.check(cnSaved?.type === 'script' && cnSaved.data.code === CODE && cnSaved.data.speed === 1 && cnSaved.data.size === 2, 'the custom node is saved as a code node with its module and its control values');
	const mSaved = payload.graphs.scene.nodes.find((n) => n.id === 'm');
	h.check(mSaved?.type === 'script' && mSaved.data.convertedFrom?.type === 'math' && mSaved.v === undefined, 'the converted node is saved with its marker and no v (every core definition is v 1)');
	fs.writeFileSync(OUT + 'minor3-payload.json', JSON.stringify(payload));
	// a future file: a node with v 2 and a broken v beside it
	const future = JSON.parse(JSON.stringify(payload));
	future.graphs.scene.nodes.find((n) => n.id === 'n2').v = 2;
	future.graphs.scene.nodes.find((n) => n.id === 'n1').v = 'x';
	future.graphs.scene.nodes.find((n) => n.id === 'cn1').data.speed = 7;
	future.nodes = future.graphs.scene.nodes;

	// --- 2. a REAL reload (autosave) brings the definition and the marker back -------------------
	console.log('\n=== 2. real reload ===');
	await p.evaluate(async () => {
		const t = window.__tp.test.v1;
		t.autosave.autosaveEnabled.set(true);
		await t.autosave.saveNow();
	});
	await p.waitForTimeout(1200);
	await h.freshReload(A);
	await h.answerRestore(A, 'restore', 30000);
	await h.eventually(() => cn(p), (c) => c.type === 'script' && c.code === CODE && c.wired, 'the custom node comes back after a real reload with its module and its wire', 30000);
	await p.evaluate(() => window.__tp.test.v1.flowGraphClose.set(false));
	await p.waitForTimeout(1500);
	await h.eventually(() => sockets(p, 'cn1'), (n) => n === 2, 'and it draws its two sockets again', 15000);
	const afterReload = await graph(p);
	h.check(afterReload.find((n) => n.id === 'm')?.data.convertedFrom?.type === 'math', 'the converted Math keeps its marker across the reload');
	await h.eventually(() => value(p, 'm'), (v) => v === 12, 'and still reads 12');
	h.check((await p.evaluate(() => window.__tp.test.v1.convertToCode.convertNode('m', { back: true })))?.ok === true, 'Convert back still works after the reload (the code is unchanged)');
	h.check((await graph(p)).find((n) => n.id === 'm')?.type === 'math', 'it is a Math again');
	await p.screenshot({ path: OUT + 'minor3-01-after-reload.png' });

	// --- 3. a .tpscene load into a live room: the definition reaches the peer --------------------
	console.log('\n=== 3. .tpscene load with a peer ===');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	await h.eventually(() => cn(B.page), (c) => c.type === 'script' && c.code === CODE && c.speed === 1, 'the joiner receives the custom node as a code node (its module travels in the node)', 20000);
	await p.evaluate(async (payload) => {
		await window.__tp.test.v1.sessions.applySession(payload, { backup: false });
	}, future);
	await h.eventually(() => cn(p), (c) => c.type === 'script' && c.code === CODE && c.speed === 7 && c.wired, 'the .tpscene load brings the custom node of the file (module, control value, wire)');
	await h.eventually(() => cn(B.page), (c) => c.type === 'script' && c.code === CODE && c.speed === 7 && c.wired, 'and replicates it to the peer in the room', 20000);
	for (const peer of [A, B]) {
		const extra = await peer.page.evaluate(() => {
			let d;
			window.__tp.test.v1.customNodeDefs.subscribe((v) => (d = v))();
			return d.map((x) => x.id).filter((id) => !id.startsWith('mod-'));
		});
		h.check(extra.length === 0, `no definition was made on ${peer === A ? 'A' : 'B'} by the load (${extra.join(', ')})`);
	}
	const g3 = await graph(p);
	h.check(g3.find((n) => n.id === 'n2')?.v === 2, 'a valid per-node v is kept');
	h.check(g3.find((n) => n.id === 'n1') && g3.find((n) => n.id === 'n1').v === undefined, 'a broken v is dropped at the boundary, the node stays');
	await h.eventually(
		async () => [await p.evaluate(() => window.__tp.test.v1.nodesHandler.graphHash()), await B.page.evaluate(() => window.__tp.test.v1.nodesHandler.graphHash())],
		([a, b]) => a === b,
		'the peer agrees on the loaded graph (nodesync hash, v included)',
		20000
	);
	{
		const dump = (page) =>
			page.evaluate(() => {
				let all;
				window.__tp.test.v1.flowGraphs.subscribe((v) => (all = v))();
				const s = window.__tp.test.v1.nodesHandler.serializeNode;
				return Object.fromEntries(Object.entries(all).map(([k, g]) => [k, { nodes: g.nodes.map(s).sort((a, b) => a.id.localeCompare(b.id)), edges: g.edges.map((e) => e.id).sort() }]));
			});
		fs.writeFileSync(OUT + 'minor3-graphs-A-B.json', JSON.stringify({ A: await dump(p), B: await dump(B.page) }, null, 1));
	}
	await h.closePeer(B);

	// --- 4. the phone node sheet: the action is there, the code is read-only ---------------------
	console.log('\n=== 4. phone sheet ===');
	const P = await h.setupPage(browser, 'phone', {
		context: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2.9, userAgent: h.N6_UA },
		storage: { 'flowPropsOpen:touch': 'true', flowPropsTab: 'info', toursSeen: '{"editor-touch":true,"editor":true}' }
	});
	const q = P.page;
	await q.evaluate((payload) => window.__tp.test.v1.restoreGraphs(JSON.parse(JSON.stringify(payload.graphs))), payload);
	await q.evaluate(() => window.__tp.test.v1.flowGraphClose.set(false));
	await q.waitForTimeout(1500);
	await q.evaluate(() => window.__tp.test.v1.flowNodes.update((ns) => ns.map((n) => ({ ...n, selected: n.id === 'm' }))));
	await q.waitForTimeout(600);
	await q.locator(card('m')).tap({ position: { x: 20, y: 10 } }).catch(() => {});
	await q.waitForTimeout(600);
	const sheet = await q.evaluate(() => {
		const btn = document.querySelector('#flow-node-convert');
		const ro = document.querySelector('#flow-node-code-ro');
		return {
			handheld: matchMedia('(pointer: coarse)').matches && !matchMedia('(hover: hover)').matches,
			conversion: btn?.getAttribute('data-conversion') ?? null,
			label: btn?.textContent?.trim() ?? '',
			code: ro?.textContent ?? '',
			editable: ro ? ro.isContentEditable || ro.tagName !== 'PRE' : null
		};
	});
	h.check(sheet.handheld, 'the phone context is handheld (coarse pointer, no hover)');
	h.check(sheet.conversion === 'back' && sheet.label === 'Convert back', `the phone sheet offers Convert back (${JSON.stringify(sheet.label)})`);
	h.check(/convertedFrom: math/.test(sheet.code) && sheet.editable === false, 'the phone sheet shows the code read-only');
	h.check(!/\p{Extended_Pictographic}/u.test(sheet.label + sheet.code), 'no emoji in the sheet');
	await q.screenshot({ path: OUT + 'minor3-02-phone-sheet.png' });
	await q.locator('#flow-node-convert').tap();
	// 2.0-int: Convert to code is a lazy chunk now (off the editor boot), so the first convert on a page waits for it
	let back = null;
	for (let i = 0; i < 40 && back !== 'math'; i++) {
		await q.waitForTimeout(500);
		back = (await graph(q)).find((n) => n.id === 'm')?.type ?? null;
	}
	h.check(back === 'math', `tapping it on the phone converts back (${back})`);
	await h.closePeer(P);

	// --- 4b. old node shapes are upgraded once at the door (2.0 C1, NODE-04) ----------------------
	// Counterfactual: without step U07-node-versions the five nodes below keep their 1.x shape (no `direction`,
	// `who`, `pick`, `to`, no switcher `items`) and the first four rows are red.
	console.log('\n=== 4b. old node shapes at the door ===');
	const oldNode = (id, type, data) => ({ id, type, position: { x: 0, y: 0 }, data: { type, label: id, ...data } });
	const oldDoc = JSON.parse(JSON.stringify(payload));
	oldDoc.nodeDefs = [];
	oldDoc.graphs.scene.nodes = [oldNode('oi', 'onimpact', {}), oldNode('oe', 'onenter', {}), oldNode('os', 'objectselector', {}), oldNode('px', 'proximity', {}), oldNode('sw', 'switcher', { shape: 'pyramid' })];
	oldDoc.graphs.scene.edges = [];
	oldDoc.nodes = oldDoc.graphs.scene.nodes;
	oldDoc.edges = [];
	const applyDoc = (doc) => p.evaluate(async (d) => { await window.__tp.test.v1.sessions.applySession(d, { backup: false }); }, doc);
	const saveDoc = () => p.evaluate(() => JSON.parse(JSON.stringify(window.__tp.test.v1.sessions.buildSessionPayload('minor3'))));
	await applyDoc(oldDoc);
	await h.eventually(() => graph(p), (g) => g.length === 5 && g.some((n) => n.id === 'sw'), 'the old-shape file loads with its five nodes');
	const g4 = Object.fromEntries((await graph(p)).map((n) => [n.id, n]));
	h.check(g4.oi?.data.direction === 'down' && g4.oi.v === 2, `On Impact gets the old default written once (direction ${g4.oi?.data.direction}, v ${g4.oi?.v})`);
	h.check(g4.oe?.data.who === 'any' && g4.os?.data.pick === 'object' && g4.px?.data.to === 'object', `On Enter, Object Selector and Proximity too (${g4.oe?.data.who}, ${g4.os?.data.pick}, ${g4.px?.data.to})`);
	h.check(JSON.stringify(g4.sw?.data.items) === '["cube","pyramid"]' && g4.sw.data.index === 1 && g4.sw.v === 2, `the Switcher gets its list and points at the old shape (${JSON.stringify(g4.sw?.data.items)}, index ${g4.sw?.data.index}, v ${g4.sw?.v})`);
	h.check(g4.sw?.data.shape === 'pyramid', 'and keeps the old field (a step never drops data)');
	const saved1 = await saveDoc();
	await applyDoc(saved1);
	await h.eventually(() => graph(p), (g) => g.length === 5, 'the upgraded file loads again');
	const saved2 = await saveDoc();
	h.check(JSON.stringify(saved1.graphs) === JSON.stringify(saved2.graphs), 'saving it again changes nothing (the steps ran once)');

	// a 1.22 example file: its five Path Patrol nodes still hold waypoints (that step is not written yet), so they
	// load unstamped and come back the same from a save, a load and a second save (the graph store keeps its
	// own copy of each node since 20-save-shape, so the applied payload no longer shows the run-time `__graph` tag)
	const aqBytes = Array.from(fs.readFileSync(path.join(__dirname, '../fixtures/scenes-1.22/aquarium.tpscene')));
	const aq = await p.evaluate(async (arr) => {
		const s = window.__tp.test.v1;
		const doc = await s.sessions.readSessionZip(new Uint8Array(arr).buffer);
		if (doc.physics) delete doc.physics.simOnLoad;
		await s.sessions.applySession(doc, { backup: false });
		const one = JSON.parse(JSON.stringify(s.sessions.buildSessionPayload('aq')));
		await s.sessions.applySession(one, { backup: false });
		const two = JSON.parse(JSON.stringify(s.sessions.buildSessionPayload('aq')));
		const all = Object.values(one.graphs ?? {}).flatMap((g) => g.nodes ?? []);
		return { patrols: all.filter((n) => n.type === 'pathpatrol').length, stamped: all.filter((n) => n.v !== undefined).length, same: (() => { const pick = (/** @type {any} */ d) => JSON.stringify(Object.values(d.graphs ?? {}).flatMap((g) => g.nodes ?? []).filter((n) => n.type === 'pathpatrol').sort((x, y) => (x.id < y.id ? -1 : 1))); const a = pick(one), b = pick(two); let i = 0; while (i < a.length && a[i] === b[i]) i++; window.__aqDiff = a === b ? '' : `at ${i}: ${a.slice(Math.max(0, i - 120), i + 120)} / ${b.slice(Math.max(0, i - 120), i + 120)}`; return a === b; })(), diff: window.__aqDiff };
	}, aqBytes);
	h.check(aq.patrols === 5 && aq.stamped === 0, `the 1.22 aquarium opens with its 5 Path Patrol nodes untouched (${aq.patrols}, ${aq.stamped} stamped)`);
	h.check(aq.same, `and they are the same after save, load, save ${aq.diff}`);

	// --- 5. the previous release opens the file this build saves ---------------------------------
	console.log('\n=== 5. previous release ===');
	if (!OLD) h.sectionNotRun('5 the previous release opens the newer file', 'compat', 'OLD_APP_URL is not set (the previous release, served by the compat pass)');
	else {
		const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
		await ctx.addInitScript(() => {
			localStorage.setItem('debugStores', 'true');
			localStorage.setItem('hasSeenDisclaimer', 'true');
			localStorage.setItem('hasSeenWelcome', 'true');
		});
		const o = await ctx.newPage();
		const errors = [];
		o.on('pageerror', (e) => errors.push(String(e?.message ?? e)));
		await o.goto(OLD, { waitUntil: 'domcontentloaded', timeout: 120000 });
		await o.waitForFunction(() => !!(window.__tp?.test?.v1 || window.__tp?.test.v1)?.sessions, null, { timeout: 120000 });
		const res = await o.evaluate(async (payload) => {
			const t = window.__tp?.test?.v1 ?? window.__tp?.test.v1;
			let threw = null;
			try {
				await t.sessions.applySession(payload, { backup: false });
			} catch (e) {
				threw = String(e?.message ?? e);
			}
			// poll, never a fixed wait: a BUILT page's first evaluation lands 1-4 s after the load (191-int probe5, 2 Dec:
			// production 1.90.0 m=12 at 3.1-3.6 s, so a single read at 3 s raced it)
			let vals;
			const t0 = performance.now();
			do {
				await new Promise((r) => setTimeout(r, 250));
				t.flowValues.subscribe((x) => (vals = x))();
			} while (vals?.m === undefined && performance.now() - t0 < 20000);
			let ns, es, errs;
			t.flowNodes.subscribe((v) => (ns = v))();
			t.flowEdges?.subscribe((v) => (es = v))();
			t.scriptErrors?.subscribe((v) => (errs = v))();
			const c = ns.find((n) => n.id === 'cn1');
			const m = vals?.m;
			return {
				app: document.querySelector('meta[name="app-version"]')?.getAttribute('content') ?? null,
				threw,
				nodes: ns.map((n) => n.id + ':' + n.type).sort(),
				cnCode: c?.data?.code ?? null,
				cnSpeed: c?.data?.speed,
				cnWired: (es ?? []).some((e) => e.target === 'cn1' && e.targetHandle === 'speed'),
				cnError: errs?.cn1 ? String(errs.cn1).slice(0, 200) : null,
				m: m && typeof m === 'object' && m.__handles ? m.__default : m
			};
		}, payload);
		console.log('previous release:', JSON.stringify(res));
		fs.writeFileSync(OUT + 'minor3-previous-release.json', JSON.stringify({ url: OLD, ...res, errors }, null, 1));
		h.check(res.threw === null, `the previous release (${res.app}) opens the file this build saves without an error (${res.threw})`);
		h.check(JSON.stringify(res.nodes) === JSON.stringify(payload.graphs.scene.nodes.map((n) => n.id + ':' + n.type).sort()), 'with every node');
		h.check(res.m === 12, `and runs the converted Math (${res.m})`);
		h.check(res.cnCode === CODE && res.cnSpeed === 1, 'it keeps the custom node as a code node: module text and control value unchanged');
		console.log(`   previous release, custom node: wire into its control kept = ${res.cnWired}; script error = ${JSON.stringify(res.cnError)}`);
		h.check(errors.length === 0, `no page errors there (${JSON.stringify(errors).slice(0, 200)})`);
		await ctx.close();
	}

	await h.finish(browser);
});
