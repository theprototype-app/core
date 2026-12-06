// build-one-call (wave card C5): "a whole build in one call" -- create_objects {objects, groups, rig, clip, onError}.
// END TO END through the agent package: a REAL MCP stdio client spawns `tools/agent/src/cli.js mcp <link>`, the host
// approves, the tools run in the HOST page; a SECOND browser peer (C) joins the host and must see the same build.
//   6  the lamp of design 3 in ONE call: 3 objects, 2 groups, 1 constraint on host and peer; the clip plays on the peer
//      (pose read in scene.onBeforeRender: the head swings)
//   7  ONE undo_last takes it all back on both; the AI's own list has ONE line for it ("built lamp (...)"). The tools
//      run in the AGENT's page, so the person's Undo list and the batch window are checked where the tools run in the
//      person's tab: connector-build-one-call
//   8  rollback: a missing target is refused by the check (at rig[0].target), a constraint rig refuses while running
//      (a part that is not there) takes the whole build back on both peers; the person's Undo list is as before
//   9  stop: objects and groups stay, notRun lists rig[0] and clip     10 skip: one bad object, the group is built from the rest
//   11 a member the peer holds: the lock words; rollback / stop / skip each do what design 3 says
//   12 regression pin: an objects-only call answers {created: [{uuid, name}]} as before
//   13 size: 200 objects + 50 groups + 32 constraints + a clip in one call under 3 s; 201 objects refused by the check
// Counterfactual: on origin/main f7ea18d85 create_objects ignores groups / rig / clip (no group, no constraint, no
// clip: rows 6, 8-11, 13 red; 12 green).
// Run: e2e-slot --dev <tree> 6150 -- node tests/e2e/agent-build-one-call.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');

async function startBridge(args, onChanged) {
	const { Client } = await sdk('client/index.js');
	const { StdioClientTransport } = await sdk('client/stdio.js');
	const { ToolListChangedNotificationSchema } = await sdk('types.js');
	const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(agentDir, 'src/cli.js'), 'mcp', ...args, '--verbose'], env: { ...process.env }, stderr: 'pipe' });
	const client = new Client({ name: 'claude-code', version: 'e2e' });
	client.setNotificationHandler(ToolListChangedNotificationSchema, () => onChanged && onChanged());
	await client.connect(transport);
	// diagnostic: the agent page's own console (--verbose) to a file when asked
	if (process.env.AGENT_STDERR) transport.stderr?.pipe(require('fs').createWriteStream(process.env.AGENT_STDERR));
	return { client, transport };
}
const call = (client, name, args = {}) => client.callTool({ name, arguments: args }, undefined, { timeout: 150000 });
/** the answer as data; an error answer of the agent package is text + isError: kept as {error: text} */
const json = (r) => {
	const text = r.content?.find((c) => c.type === 'text')?.text ?? '';
	try {
		const v = JSON.parse(text);
		return r.isError && typeof v === 'object' && v && !v.error ? { ...v, error: text } : v;
	} catch {
		return { error: text, isError: !!r.isError };
	}
};
const short = (v) => JSON.stringify(v ?? null).slice(0, 360);

const CAP_MS = 12 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-build-one-call passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);

const NAMES = ['base', 'arm', 'shade', 'head', 'lamp'];
const LAMP = () => ({
	objects: [
		{ kind: 'primitive', primitive: 'Cylinder', name: 'base', params: [0.2, 0.2, 0.05], position: [0, 0.025, 0] },
		{ kind: 'primitive', primitive: 'Box', name: 'arm', params: [0.05, 0.6, 0.05], position: [0, 0.35, 0] },
		{ kind: 'primitive', primitive: 'Cone', name: 'shade', params: [0.15, 0.2], position: [0, 0.7, 0] }
	],
	groups: [
		{ name: 'head', members: ['shade'], pivot: [0, 0.65, 0] },
		{ name: 'lamp', members: ['base', 'arm', 'head'] }
	],
	rig: [{ object: 'head', kind: 'limit', x: [-40, 40] }],
	clip: { object: 'lamp', clip: 'Nod', tracks: [{ part: 'head', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 0.5, rot: [30, 0, 0] }, { t: 1, rot: [0, 0, 0] }] }], loop: true }
});

/** "name<parent cN" rows for the named objects a page holds, sorted @param {any} page @param {string[]} names */
const treeOf = (page, names) =>
	page.evaluate((names) => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		/** @type {string[]} */
		const out = [];
		g?.traverse((/** @type {any} */ o) => {
			if (o !== g && names.includes(o.name)) out.push(o.name + '<' + (o.parent === g ? 'root' : o.parent.name) + ' c' + (o.userData.constraints?.length ?? 0));
		});
		return out.sort();
	}, names);
/** the person's Undo list on a page @param {any} page */
const undoTop = (page) =>
	page.evaluate(() => {
		/** @type {any[]} */ let s = [];
		window.__tp.test.v1.history.undoStack.subscribe((x) => (s = x))();
		return { size: s.length, label: s.at(-1)?.label ?? null, kind: s.at(-1)?.kind ?? null };
	});
/** how far `name` turns over `ms` on a page, read where the frame is drawn (scene.onBeforeRender, once a frame) */
const swing = (page, name, ms) =>
	page.evaluate(
		({ name, ms }) =>
			new Promise((res) => {
				const v = window.__tp.test.v1;
				const THREE = v.THREE;
				/** @type {any} */ let g;
				v.objectsGroup.subscribe((x) => (g = x))();
				const o = g?.getObjectByName(name);
				if (!o) return res({ n: 0, max: 0, why: 'no ' + name });
				let scene = g;
				while (scene.parent) scene = scene.parent;
				/** @type {any[]} */
				const qs = [];
				let last = -1;
				const prev = scene.onBeforeRender;
				scene.onBeforeRender = function (/** @type {any[]} */ ...a) {
					if (prev) prev.apply(this, a);
					const t = document.timeline.currentTime;
					if (t === last) return;
					last = t;
					o.updateWorldMatrix(true, false);
					const q = new THREE.Quaternion();
					o.matrixWorld.decompose(new THREE.Vector3(), q, new THREE.Vector3());
					qs.push(q);
				};
				setTimeout(() => {
					scene.onBeforeRender = prev;
					let max = 0;
					for (const q of qs) max = Math.max(max, THREE.MathUtils.radToDeg(qs[0].angleTo(q)));
					res({ n: qs.length, max: Math.round(max * 10) / 10 });
				}, ms);
			}),
		{ name, ms }
	);
/** a uuid by exact name on a page @param {any} page @param {string} name */
const uuidOn = (page, name) =>
	page.evaluate((n) => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		return g?.getObjectByName(n)?.uuid ?? null;
	}, name);
/** the peer selects (default lock mode "Lock while selected": every other peer, the agent's page too, sees it held) */
const peerSelects = (page, uuid) => page.evaluate((u) => (u ? window.__tp.test.v1.objectActions.selectObject(u) : window.__tp.test.v1.objectActions.deselectObject()), uuid);
/** does `page` see `uuid` held by someone else @param {any} page @param {string} uuid */
const seesHeld = (page, uuid) =>
	page.evaluate((u) => {
		/** @type {any[]} */ let rows = [];
		window.__tp.test.v1.lockedObjects.subscribe((x) => (rows = x))();
		return rows.some((r) => r?.[1] === u);
	}, uuid);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const C = await h.setupPage(browser, 'peer');
	await h.connect(C, A);
	let listChanged = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => listChanged++);
	const ask = async (/** @type {string} */ name, /** @type {any} */ args) => json(await call(B.client, name, args));
	/** both pages hold exactly these rows (or none of the names) */
	const bothHave = async (/** @type {string[]} */ rows, /** @type {string} */ label, names = NAMES) => {
		await h.eventually(() => treeOf(C.page, names), (t) => JSON.stringify(t) === JSON.stringify(rows), label + ' (peer)', 40000);
		await h.eventually(() => treeOf(A.page, names), (t) => JSON.stringify(t) === JSON.stringify(rows), label + ' (host)', 20000);
	};
	const LAMP_ROWS = ['arm<lamp c0', 'base<lamp c0', 'head<lamp c1', 'lamp<root c0', 'shade<head c0'];
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => listChanged, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		const tools = (await B.client.listTools()).tools;
		const co = tools.find((t) => t.name === 'create_objects');
		h.check(['groups', 'rig', 'clip', 'onError'].every((k) => co?.inputSchema?.properties?.[k]), 'premise: create_objects lists groups / rig / clip / onError: ' + short(Object.keys(co?.inputSchema?.properties ?? {})));

		// premise: the agent's edits reach both the host and the second peer
		// the agent links to the second peer AFTER its tools arrive: an edit before that link reaches only the host
		await h.eventually(() => C.page.evaluate(() => { /** @type {any} */ let p; window.__tp.test.v1.peers.subscribe((v) => (p = v))(); return p?.openedPeers?.size ?? 0; }), (n) => n >= 2, 'premise: the second peer is linked to the host and the agent', 60000);
		const probe = await ask('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'probe', params: [0.1, 0.1, 0.1], position: [0, 2, 0] }] });
		await h.eventually(() => treeOf(C.page, ['probe']), (t) => t.length === 1, 'premise: the peer sees the agent\'s edits', 60000);
		await ask('delete_objects', { uuids: [probe.created?.[0]?.uuid] });

		console.log('\n=== 6. the lamp in ONE call ===');
		const t6 = Date.now();
		const lamp = await ask('create_objects', LAMP());
		console.log('     lamp answer (' + (Date.now() - t6) + ' ms, ' + JSON.stringify(lamp).length + ' B): ' + short(lamp));
		h.check(!lamp.error && Object.keys(lamp.created ?? {}).join() === 'base,arm,shade' && Object.keys(lamp.groups ?? {}).join() === 'head,lamp' && lamp.rig?.length === 1 && lamp.clip?.clip === 'Nod' && lamp.clip?.parts?.includes('head'), '6. one call answers created {base, arm, shade}, groups {head, lamp}, rig [1 id], clip Nod on head');
		await bothHave(LAMP_ROWS, '6. host and peer hold the same tree: 3 objects, 2 groups, 1 constraint on head');
		const sw = await swing(C.page, 'head', 2500);
		h.check(sw.n >= 5 && sw.max > 10, '6. the clip plays on the PEER: the head turns ' + sw.max + ' degrees over ' + sw.n + ' drawn frames');

		console.log('\n=== 7. one undo_last ===');
		const preview = await ask('undo_last', { preview: true });
		h.check(preview.count === 1 && /^built lamp \(3 objects, 2 groups, 1 constraint, clip Nod\)$/.test(String(preview.wouldUndo?.[0]?.text)), '7. undo_last {preview} would take back ONE line, the whole build: ' + short(preview));
		const undone = await ask('undo_last', {});
		h.check(!undone.error, '7. undo_last answers: ' + short(undone));
		await bothHave([], '7. after one undo_last neither host nor peer holds any of the lamp');

		console.log('\n=== 8. rollback ===');
		const missing = LAMP();
		missing.rig = [{ object: 'head', kind: 'look_at', target: 'nowhere' }];
		const refused = await ask('create_objects', missing);
		h.check(/rig\[0\]\.target/.test(JSON.stringify(refused)) && /nothing was changed/.test(String(refused.error)), '8. a missing target is refused by the check at rig[0].target: ' + short(refused));
		await bothHave([], '8. ... and nothing was made');
		const bad = LAMP();
		bad.rig = [{ object: 'head', kind: 'look_at', target: 'base', target_part: 'no-such-part' }];
		const rolled = await ask('create_objects', bad);
		h.check(/rig\[0\]/.test(JSON.stringify(rolled)) && /rolledBack"?\s*:\s*true|rolled back|Nothing of this build was kept/i.test(JSON.stringify(rolled)), '8. a constraint rig refuses while running takes the build back; the answer names rig[0]: ' + short(rolled));
		await bothHave([], '8. the scene is as before on both peers');
		const pv8 = await ask('undo_last', { preview: true });
		h.check(!/^built/.test(String(pv8.wouldUndo?.[0]?.text ?? '')), '8. the AI\'s list has no build line to take back: ' + short(pv8));

		console.log('\n=== 9. stop ===');
		const stopped = await ask('create_objects', { ...bad, onError: 'stop' });
		h.check(stopped.stoppedAt === 'rig[0]' && JSON.stringify(stopped.notRun) === '["rig[0]","clip"]' && stopped.groups?.lamp, '9. stop keeps objects and groups, notRun = [rig[0], clip]: ' + short(stopped));
		await bothHave(['arm<lamp c0', 'base<lamp c0', 'head<lamp c0', 'lamp<root c0', 'shade<head c0'], '9. both peers hold the objects and groups, no constraint');
		const pv9 = await ask('undo_last', { preview: true });
		h.check(pv9.count === 1 && /^built lamp \(3 objects, 2 groups\), stopped at rig\[0\]$/.test(String(pv9.wouldUndo?.[0]?.text)), '9. what ran is ONE line for undo_last: ' + short(pv9));
		await ask('undo_last', {});
		await bothHave([], '9. undo_last clears it');

		console.log('\n=== 10. skip ===');
		const skipBuild = LAMP();
		skipBuild.objects.push({ kind: 'primitive', primitive: 'Box', name: 'bad', params: [-1, 1, 1] });
		skipBuild.groups[1].members.push('bad');
		skipBuild.onError = 'skip';
		const skippedAns = await ask('create_objects', skipBuild);
		const at10 = (skippedAns.skipped ?? []).map((/** @type {any} */ s) => s.at);
		h.check(at10[0] === 'objects[3]' && at10.includes('groups[1].members[3]') && skippedAns.groups?.lamp && skippedAns.clip?.clip === 'Nod', '10. skip: the bad object is left out, the lamp is built from the rest: ' + short(skippedAns));
		await bothHave(LAMP_ROWS, '10. both peers hold the lamp without the bad box', [...NAMES, 'bad']);
		await ask('undo_last', {});
		await bothHave([], '10. undo_last clears it', [...NAMES, 'bad']);

		console.log('\n=== 11. a member the peer holds ===');
		const tableAns = await ask('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'table', params: [1, 0.1, 1], position: [2, 0.5, 0] }] });
		const table = tableAns.created?.[0]?.uuid;
		h.check(!!table, 'premise: a table exists');
		await h.eventually(() => treeOf(C.page, ['table']), (t) => t.length === 1, 'premise: the peer has the table', 30000);
		await peerSelects(C.page, table);
		await h.eventually(() => seesHeld(A.page, table), (x) => x === true, 'premise: the peer holds the table (the host sees its lock)', 20000);
		const held = LAMP();
		held.groups[1].members.push('table');
		const r11 = await ask('create_objects', held);
		h.check(r11.failedAt === 'groups[1].members[3]' && /edit|hold|lock/i.test(String(r11.error)) && r11.rolledBack === true, '11. rollback: the held member fails with the lock words, all taken back: ' + short(r11));
		await bothHave([], '11. rollback: nothing of the lamp on either peer');
		const s11 = await ask('create_objects', { ...held, onError: 'stop' });
		h.check(s11.stoppedAt === 'groups[1].members[3]' && s11.groups?.head && !s11.groups?.lamp, '11. stop: the head stays, the lamp is not run: ' + short(s11));
		await ask('undo_last', {});
		const k11 = await ask('create_objects', { ...held, onError: 'skip' });
		h.check(k11.skipped?.[0]?.at === 'groups[1].members[3]' && k11.groups?.lamp && k11.clip?.clip === 'Nod', '11. skip: the lamp is made without the held table: ' + short(k11));
		await bothHave(LAMP_ROWS, '11. skip: both peers hold the lamp, the table is not in it');
		h.check(JSON.stringify(await treeOf(A.page, ['table'])) === '["table<root c0"]', '11. the held table did not move');
		await ask('undo_last', {});
		await peerSelects(C.page, null);

		console.log('\n=== 12. regression pin: objects only ===');
		const plain = await ask('create_objects', { objects: [{ kind: 'primitive', primitive: 'Sphere', name: 'pin', params: [0.2], position: [0, 3, 0] }] });
		h.check(Object.keys(plain).filter((k) => k !== 'changed').join() === 'created' && Array.isArray(plain.created) && plain.created[0]?.uuid && plain.created[0]?.name === 'pin', '12. an objects-only call answers {created: [{uuid, name}]} as before: ' + short(plain));

		console.log('\n=== 13. size ===');
		const objects = Array.from({ length: 200 }, (_, i) => ({ kind: 'primitive', primitive: 'Box', name: 'b' + i, params: [0.1, 0.1, 0.1], position: [(i % 20) * 0.2, 0.05, Math.floor(i / 20) * 0.2 + 5] }));
		const groups = Array.from({ length: 50 }, (_, k) => ({ name: 'g' + k, members: [0, 1, 2, 3].map((j) => 'b' + (k * 4 + j)) }));
		const rig = Array.from({ length: 32 }, (_, k) => ({ object: 'b' + (k * 4), kind: 'limit', y: [-20, 20] }));
		const clip = { object: 'g0', clip: 'Spin', tracks: [{ part: 'b1', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [0, 90, 0] }] }] };
		const t13 = Date.now();
		const big = await ask('create_objects', { objects, groups, rig, clip });
		const ms13 = Date.now() - t13;
		const { changed: _c13, ...core13 } = big; // `changed` is the probe every editing call carries; the build's own answer is ~4 KB
		h.check(!big.error && big.rig?.length === 32 && big.clip?.clip === 'Spin' && JSON.stringify(core13).length <= 4400, '13. 200 objects + 50 groups + 32 constraints + a clip in one call: ' + ms13 + ' ms, answer ' + JSON.stringify(core13).length + ' B (+ changed ' + JSON.stringify(_c13 ?? null).length + ' B): ' + short(core13).slice(0, 200));
		h.check(ms13 < 3000, '13. ... under 3 s (' + ms13 + ' ms)');
		const n13 = await A.page.evaluate(() => {
			/** @type {any} */ let g;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
			let n = 0;
			g.traverse((/** @type {any} */ o) => /^g\d+$/.test(o.name) && n++);
			return n;
		});
		console.log('     the host holds ' + n13 + ' groups right after the answer (it catches up below)');
		await h.eventually(
			() =>
				C.page.evaluate(() => {
					/** @type {any} */ let g;
					window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
					let n = 0;
					g.traverse((/** @type {any} */ o) => /^g\d+$/.test(o.name) && o.children.length === 4 && n++);
					return n;
				}),
			(n) => n === 50,
			'13. the second peer holds the 50 groups of 4',
			60000
		);
		// diagnostic (not a check): where the groups went on each page
		const hist = (page) => page.evaluate(() => {
			/** @type {any} */ let g;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
			/** @type {Record<string, number>} */ const by = {};
			let boxes = 0;
			g.traverse((/** @type {any} */ o) => { if (/^g\d+$/.test(o.name)) by[o.children.length] = (by[o.children.length] ?? 0) + 1; if (/^b\d+$/.test(o.name)) boxes++; });
			const errs = (window.__tp.test.v1.wireErrors?.wireErrors?.() ?? []).map((e) => [e.peerId ?? e.peer, e.type, e.count, String(e.sample ?? e.error ?? '').slice(0, 120)]);
			const ws = window.__tp.test.v1.sceneBudget?.wireStats?.()?.rows;
			const wire = ws ? Object.fromEntries(ws.filter((r) => /^(object|group|name|batch|lock.*|claim.*|unlock.*)$/.test(r.type)).map((r) => [r.type, r.in + '/' + r.out])) : 'no sceneBudget';
			/** @type {any} */ let locks = null;
			window.__tp.test.v1.lockedObjects?.subscribe((x) => (locks = x))();
			/** @type {any} */ let pc = null;
			window.__tp.test.v1.peers.subscribe((v) => (pc = v))();
			const stale = pc?.staleFilter?.stats ? JSON.stringify(pc.staleFilter.stats) : 'n/a';
			return { stale, groupsByChildren: by, boxes, errs, wire, locks: Array.isArray(locks) ? locks.length : typeof locks };
		});
		console.log('     [diag 13] host ' + JSON.stringify(await hist(A.page)) + ' peer ' + JSON.stringify(await hist(C.page)));
		const where = (page) => page.evaluate((want) => {
			/** @type {any} */ let g;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
			/** @type {any[]} */ const out = [];
			for (const [name, uuid] of Object.entries(want.groups)) {
				const o = g.getObjectByProperty('uuid', uuid);
				const n = o ? o.children.length : -1;
				if (n === 4 && o.name === name) continue;
				const kids = want.members[name].map((m) => { const b = g.getObjectByProperty('uuid', want.created[m]); return m + '@' + (b ? (b.parent === g ? 'root' : b.parent?.name + '/' + String(b.parent?.uuid).slice(0, 4)) : 'none'); });
				out.push([name, String(uuid).slice(0, 4), o ? o.name : 'MISSING', o ? o.type : '', n, kids.join(' ')]);
			}
			return out.slice(0, 12);
		}, { groups: big.groups ?? {}, created: big.created ?? {}, members: Object.fromEntries(groups.map((x) => [x.name, x.members])) });
		console.log('     [diag 13b] host ' + JSON.stringify(await where(A.page)) + '\n     [diag 13b] peer ' + JSON.stringify(await where(C.page)));
		// diagnostic: a later small edit -- does the missing tail follow it (held in the sender) or stay lost?
		await ask('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'kick', params: [0.1, 0.1, 0.1], position: [9, 0.05, 9] }] });
		await new Promise((r) => setTimeout(r, 15000));
		console.log('     [diag 13c] after a later edit: host ' + JSON.stringify(await hist(A.page)).slice(0, 80) + ' peer ' + JSON.stringify(await hist(C.page)).slice(0, 80));
		const over = await ask('create_objects', { objects: [...objects, { kind: 'primitive', primitive: 'Box', name: 'b200' }], groups: [{ name: 'x', members: ['b0'] }] });
		h.check(/at most 200 objects/.test(String(over.error)) && /"objects"|at.{0,4}objects/.test(JSON.stringify(over)), '13. 201 objects are refused by the check: ' + short(over));
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	await bounded(h.finish(browser), 30000);
});
