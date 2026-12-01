// 111 deform-motion, AI CAN USE IT TOO: the lane's rows END TO END through the agent package (a REAL MCP stdio client
// spawns `tools/agent/src/cli.js mcp <link>`, the host approves; every result is read back on the HOST page). The
// agent's key_object / animate_parts / create_flow_nodes are the connector's timeline {action: 'keys'}, animate_parts
// and the flow family's create. Tier: Free (scene building, timeline, play).
//   1  key_object space absolute (the default): a bounce keyed 0.5 -> 2.5 -> 0.5 on a box standing at y = 3 moves
//      it to its first key and plays ON the floor line, not 3 m under it (the spike's bug); changed {space, moved};
//      ONE agent-log line, and Undo on it takes the move and the clip back
//   2  space relative: the same keys are offsets from where it stands (3 -> 4 -> 3), nothing moved
//   3  a wrong space is refused in a sentence; animate_parts forwards space
//   4  create_flow_nodes setform (the node is offered to the AI again): Play start blends the box to its form, Play
//      stop puts the shape back to its stored block
//   5  the Animation window's rows are named (Form: flat, Point 7 Y); REC armed + a control point let go of = a key on
//      its row and the point in the block, ONE undo step (the person's gesture, driven through the editor's hooks)
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/agent-deform-motion.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');

/** what the HOST holds for one object @param {any} page @param {string} uuid */
const onHost = (page, uuid) =>
	page.evaluate((u) => {
		const s = window.__tp.test.v1;
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o) return null;
		let hash = 0, floats = 0;
		o.traverse((/** @type {any} */ m) => {
			if (!m.isMesh) return;
			const a = m.geometry.attributes.position;
			for (let i = 0; i < a.count * 3; i++) hash = (Math.imul(hash, 31) + Math.round(a.array[i] * 1e3)) | 0;
			floats += a.count * 3;
		});
		const lat = o.userData?.lattice ?? null;
		const pose = lat && s.latticeRuntime.latticePoseOf(o);
		// the top of the DRAWN shape (the CPU's twin of what the GPU draws)
		let top = -Infinity;
		const v = new s.THREE.Vector3();
		const drawn = pose ? s.latticeRuntime.latticeDrawnPositions(o) : [];
		if (drawn.length)
			for (const { mesh, positions } of drawn) {
				mesh.updateWorldMatrix(true, false);
				for (let i = 0; i < positions.length; i += 3) top = Math.max(top, v.set(positions[i], positions[i + 1], positions[i + 2]).applyMatrix4(mesh.matrixWorld).y);
			}
		else top = new s.THREE.Box3().setFromObject(o, true).max.y;
		return { name: o.name, hash, floats, lattice: lat ? JSON.parse(JSON.stringify(lat)) : null, live: s.latticeRuntime.latticeStats().owners, top: Math.round(top * 1000) / 1000 };
	}, uuid);

async function startBridge(args, onChanged) {
	const { Client } = await sdk('client/index.js');
	const { StdioClientTransport } = await sdk('client/stdio.js');
	const { ToolListChangedNotificationSchema } = await sdk('types.js');
	const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(agentDir, 'src/cli.js'), 'mcp', ...args, '--verbose'], env: { ...process.env }, stderr: 'pipe' });
	const client = new Client({ name: 'claude-code', version: 'e2e' });
	client.setNotificationHandler(ToolListChangedNotificationSchema, () => onChanged && onChanged());
	await client.connect(transport);
	return { client, transport };
}
const call = (client, name, args = {}) => client.callTool({ name, arguments: args }, undefined, { timeout: 150000 });
const json = (r) => JSON.parse(r.content.find((c) => c.type === 'text').text);
const short = (v) => JSON.stringify(v ?? null).slice(0, 260);
const read = (page, expr) => page.evaluate((e) => new Promise((r) => e.split('.').reduce((o, k) => o[k], window.__tp?.test.v1).subscribe((v) => r(JSON.parse(JSON.stringify(v ?? null))))()), expr);

const CAP_MS = 15 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-deform-motion passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);

const host = (page, js, arg) => page.evaluate(js, arg);
/** poll until ok (h.eventually returns nothing): one check row, and the last value @param {() => Promise<any>} fn @param {(v: any) => boolean} ok @param {string} label @param {number} ms */
async function until(fn, ok, label, ms) {
	const t0 = Date.now();
	let v = null;
	for (;;) {
		v = await fn().catch(() => null);
		if (v && ok(v)) break;
		if (Date.now() - t0 > ms) break;
		await new Promise((r) => setTimeout(r, 300));
	}
	h.check(!!v && ok(v), label + (v && ok(v) ? '' : ': ' + short(v)));
	return v;
}
/** where the box stands, its default clip's pos.y keys, and whether it plays @param {any} page @param {string} uuid */
const motion = (page, uuid) =>
	host(page, (u) => {
		const s = window.__tp.test.v1;
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o) return null;
		const set = s.animationPreview.getAnimSet(u);
		const clip = set?.clips?.[set.active];
		const y = clip?.tracks?.find((/** @type {any} */ t) => t.channel === 'pos.y');
		const base = s.flowRuntime.animatedBaseOf?.(u);
		return { y: o.position.y, base: base?.pos?.[1] ?? null, keys: y ? y.keys.map((/** @type {any} */ k) => Math.round(k.v * 1000) / 1000) : null, tracks: clip?.tracks?.length ?? 0 };
	}, uuid);
/** the lowest and highest y the box takes while its clip plays for `ms` @param {any} page @param {string} uuid */
const sweep = (page, uuid, ms) =>
	host(page, async ({ u, ms }) => {
		const s = window.__tp.test.v1;
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const o = g.getObjectByProperty('uuid', u);
		const set = s.animationPreview.getAnimSet(u);
		s.animationPreview.play(u, set.active, { from: 0 });
		let lo = Infinity, hi = -Infinity;
		const t0 = performance.now();
		while (performance.now() - t0 < ms) {
			lo = Math.min(lo, o.position.y);
			hi = Math.max(hi, o.position.y);
			await new Promise((r) => requestAnimationFrame(() => r(0)));
		}
		s.animationPreview.stop?.(u);
		return { lo: Math.round(lo * 1000) / 1000, hi: Math.round(hi * 1000) / 1000 };
	}, { u: uuid, ms });

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		const tools = (await B.client.listTools()).tools;
		const ko = tools.find((t) => t.name === 'key_object');
		h.check(!!ko?.inputSchema?.properties?.space && /absolute/.test(ko.description ?? ''), '0. key_object lists space and says what absolute means');
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');
		if (st?.joined !== true) throw new Error('the agent never joined: ' + short(st));
		const lines = async () => ((await read(A.page, 'agentLog.agentLog')) ?? []).filter((l) => !l.undone);
		const made = json(await call(B.client, 'create_objects', { objects: [
			{ kind: 'primitive', primitive: 'Box', name: 'Hopper', position: [0, 3, 0] },
			{ kind: 'primitive', primitive: 'Box', name: 'Floater', position: [2, 3, 0] },
			{ kind: 'primitive', primitive: 'Box', name: 'Parts', position: [4, 3, 0] },
			{ kind: 'primitive', primitive: 'Box', name: 'Squasher', position: [6, 0.5, 0] }
		] }));
		const [hop, flo, parts, sq] = (made.created ?? []).map((c) => c.uuid);
		await until(() => motion(A.page, sq), (o) => !!o, 'premise: the host has the four boxes', 20000);
		const bounce = [{ t: 0, position: [0, 0.5, 0] }, { t: 0.5, position: [0, 2.5, 0], ease: 'ease-out' }, { t: 1, position: [0, 0.5, 0], ease: 'ease-in' }];

		console.log('\n=== 1. space absolute (default) ===');
		const before = (await lines()).length;
		const k1 = json(await call(B.client, 'key_object', { object: hop, keys: bounce, play: false }));
		h.check(!k1.error && k1.changed?.space === 'absolute' && JSON.stringify(k1.changed?.moved) === '[0,0.5,0]', '1.1 changed says absolute and where it moved: ' + short(k1.changed ?? k1));
		const m1 = await until(() => motion(A.page, hop), (o) => Math.abs(o.y - 0.5) < 1e-3 && JSON.stringify(o.keys) === '[0.5,2.5,0.5]', '1.2 the host: the box stands at its first key, the keys as given', 20000);
		console.log('INFO 1.2 ' + short(m1));
		const s1 = await sweep(A.page, hop, 2500);
		h.check(s1.lo >= 0.45 && s1.hi <= 2.55 && s1.hi > 1.5, '1.3 it bounces between 0.5 and 2.5 m (not 3 m lower): ' + short(s1));
		const mine = (await lines()).slice(before).filter((l) => /key_object|Animate/i.test(JSON.stringify(l)));
		h.check(mine.length === 1, '1.4 ONE line in the agent log (' + mine.length + ')');
		if (mine[0]) await host(A.page, (e) => window.__tp.test.v1.agentLog.requestAgentUndo(e), mine[0]);
		await until(() => motion(A.page, hop), (o) => Math.abs(o.y - 3) < 1e-3 && !o.keys, '1.5 Undo on that line: the box back at y = 3 and no bounce clip', 20000);

		console.log('\n=== 2. space relative ===');
		const k2 = json(await call(B.client, 'key_object', { object: flo, space: 'relative', keys: [{ t: 0, position: [0, 0, 0] }, { t: 0.5, position: [0, 1, 0] }, { t: 1, position: [0, 0, 0] }], play: false }));
		h.check(!k2.error && k2.changed?.space === 'relative' && !k2.changed?.moved, '2.1 changed says relative, nothing moved: ' + short(k2.changed ?? k2));
		const m2 = await until(() => motion(A.page, flo), (o) => !!o.keys, '2.2 premise: the clip arrived', 20000);
		h.check(!!m2 && Math.abs(m2.y - 3) < 1e-3 && JSON.stringify(m2.keys) === '[3,4,3]', '2.3 it stays at 3 and the keys are 3 -> 4 -> 3: ' + short(m2));
		const s2 = await sweep(A.page, flo, 2000);
		h.check(s2.lo >= 2.95 && s2.hi <= 4.05 && s2.hi > 3.5, '2.4 it bobs between 3 and 4 m: ' + short(s2));

		console.log('\n=== 3. refusal + animate_parts ===');
		const k3 = json(await call(B.client, 'key_object', { object: flo, space: 'world', keys: bounce }));
		h.check(typeof k3.error === 'string' && /absolute/.test(k3.error) && /relative/.test(k3.error), '3.1 a wrong space is a sentence: ' + short(k3));
		const k4 = json(await call(B.client, 'animate_parts', { object: parts, space: 'relative', keys: [{ t: 0, position: [0, 0, 0] }, { t: 1, position: [0, 1, 0] }], play: false }));
		h.check(!k4.error && k4.changed?.space === 'relative', '3.2 animate_parts forwards space: ' + short(k4.changed ?? k4));

		console.log('\n=== 4. create_flow_nodes setform + reset on Play stop ===');
		const d = json(await call(B.client, 'deform_shape', { object: sq, preset: 'squash', amount: 0.5, axis: 'y' }));
		h.check(!d.error, '4.0 premise: the box is squashed: ' + short(d));
		const sv = json(await call(B.client, 'shape_form', { object: sq, op: 'save', name: 'flat' }));
		const back = json(await call(B.client, 'shape_form', { object: sq, op: 'apply', name: 'rest', seconds: 0 }));
		h.check(!sv.error && !back.error, '4.1 premise: form "flat" saved, the box back at rest: ' + short([sv, back]));
		const rest = await until(() => onHost(A.page, sq), (o) => !!o?.lattice && o.top > 0.9, '4.2 premise: the host draws it at rest', 20000);
		const fl = json(await call(B.client, 'create_flow_nodes', { graph: sq, text: 'a = onplaystart\nb = setform {form: "flat", seconds: 0}\na -> b' }));
		h.check(!fl.error, '4.3 the AI can make a Set form node again: ' + short(fl));
		await host(A.page, () => window.__tp.test.v1.isLocked.set(true));
		const inPlay = await until(() => onHost(A.page, sq), (o) => !!rest && o.top < rest.top - 0.15, '4.4 Play start: the box blends to "flat" (it was ' + rest.top + ' m tall)', 30000);
		h.check(!!inPlay && !!rest && JSON.stringify(inPlay.lattice.p) === JSON.stringify(rest.lattice.p), '4.5 the stored block is not changed by the game');
		await host(A.page, () => window.__tp.test.v1.isLocked.set(null));
		await until(() => onHost(A.page, sq), (o) => !!rest && Math.abs(o.top - rest.top) < 0.02, '4.6 Play stop: the shape is back to its stored block', 20000);
		console.log('\n=== 5. timeline rows + record a played edit (REC) ===');
		const rec = json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Recorder', position: [8, 0.5, 0] }] })).created?.[0]?.uuid;
		const rd = json(await call(B.client, 'deform_shape', { object: rec, lattice: [2, 2, 2], preset: 'stretch', amount: 0.1, axis: 'y' }));
		h.check(!!rec && !rd.error, '5.0 premise: a deformed box: ' + short(rd));
		const rows = await host(A.page, (u) => {
			const s = window.__tp.test.v1;
			/** @type {any} */ let g;
			s.objectsGroup.subscribe((x) => (g = x))();
			const o = g.getObjectByProperty('uuid', u);
			return { label: s.animationPreview.channelLabel('lat.form.flat') + ' | ' + s.animationPreview.channelLabel('lat.7.y'), applies: s.animationPreview.channelApplies(o, 'lat.7.y') };
		}, rec);
		h.check(rows.label === 'Form: flat | Point 7 Y' && rows.applies === true, '5.1 the rows are named and apply to the box: ' + short(rows));
		const r = await host(A.page, async (u) => {
			const s = window.__tp.test.v1;
			/** @type {any} */ let g, c, stack;
			s.objectsGroup.subscribe((x) => (g = x))();
			const o = g.getObjectByProperty('uuid', u);
			s.selectedObjects.set([u]);
			s.latticeEdit.startLatticeEdit(u);
			s.latticeEdit.selectLatticePoint(7);
			s.TControls.subscribe((x) => (c = x))();
			const proxy = c?.object;
			if (!proxy?.userData?.isLatticeProxy) return { error: 'no proxy on the gizmo' };
			const fromY = o.userData.lattice.p[7 * 3 + 1];
			s.history.undoStack.subscribe((v) => (stack = v.length))();
			const depth0 = stack;
			s.animationPreview.autoKeyFor.set(u);
			s.latticeEdit.onLatticeProxyDragChanged(true);
			proxy.position.y += 0.3;
			proxy.updateMatrixWorld(true);
			s.latticeEdit.onLatticeProxyMoved();
			s.latticeEdit.onLatticeProxyDragChanged(false);
			s.animationPreview.autoKeyFor.set(null);
			s.history.undoStack.subscribe((v) => (stack = v.length))();
			const set = s.animationPreview.getAnimSet(u);
			const clip = set?.clips?.[set.active];
			const tr = clip?.tracks?.find((/** @type {any} */ t) => t.channel === 'lat.7.y');
			const after = { fromY, blockY: o.userData.lattice.p[7 * 3 + 1], keys: tr ? tr.keys.map((/** @type {any} */ k) => [Math.round(k.t * 1000) / 1000, Math.round(k.v * 1000) / 1000]) : null, steps: stack - depth0, others: (clip?.tracks ?? []).filter((/** @type {any} */ t) => t.channel !== 'lat.7.y' && t.channel.startsWith('lat.7.')).length };
			s.history.undo();
			const set2 = s.animationPreview.getAnimSet(u);
			const clip2 = set2?.clips?.[set2.active];
			s.latticeEdit.stopLatticeEdit();
			return { ...after, undoneBlockY: o.userData.lattice.p[7 * 3 + 1], undoneTrack: !!clip2?.tracks?.find((/** @type {any} */ t) => t.channel === 'lat.7.y') };
		}, rec);
		console.log('INFO 5 ' + short(r));
		h.check(!r.error && !!r.keys && r.keys.length >= 1 && Math.abs(r.keys[r.keys.length - 1][1] - (r.fromY + 0.3)) < 0.02, '5.2 REC + a point let go of = a key on its Y row at the playhead');
		h.check(!r.error && Math.abs(r.blockY - (r.fromY + 0.3)) < 0.02 && r.others === 0, '5.3 the point is in the block too; the axes that did not move got no row');
		h.check(r.steps === 1, '5.4 ONE undo step (' + r.steps + ')');
		h.check(Math.abs(r.undoneBlockY - r.fromY) < 1e-4 && r.undoneTrack === false, '5.5 one Undo takes the key and the point back');
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
		try {
			if (B.transport.pid) process.kill(B.transport.pid);
		} catch {}
	}
	await h.finish(browser);
});
