// oq-surfaces: FINER SURFACES on existing objects, for the connected AI (through the agent package's family actions, a
// real connector tab and a fake relay), asserted on geometry, colours and maps on the maker and on a second peer:
//   1. set_look {action: "mesh_bake", to: "vertices"}: a pot on a tray darkens the tray around its foot only; one undo
//      step for both; B gets the same colours; a plain box is refused with the way out.
//   2. set_look {action: "paint", rule: "contact"}: paint only near the pot; uneven breaks it up.
//   3. set_look {action: "relief"}: a weave normal map, the same on B; a second one is refused without replace.
//   4. edit_shape {action: "drape"}: a cloth above a box lies on it and hangs down its sides, one undo step, B alike.
// Run: APP_URL='https://localhost:7435/' node tests/e2e/surface-detail.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const agentDir = path.join(__dirname, '../../tools/agent');
const undoDepth = (peer) => peer.page.evaluate(() => new Promise((r) => window.__tp.test.v1.history.undoStack.subscribe((v) => r(v.length))()));
const undo = (peer) => peer.page.evaluate(() => window.__tp.test.v1.history.undo());
/** what one object looks like: corners in world space, the red part of its vertex colours, its normal map's bytes */
const read = (peer, uuid) =>
	peer.page.evaluate((uuid) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', uuid);
		if (!o?.geometry) return null;
		o.updateWorldMatrix(true, false);
		const p = o.geometry.attributes.position, c = o.geometry.attributes.color, ix = o.geometry.index;
		const n = ix ? ix.count : p.count;
		const V = p.constructor && o.position.constructor;
		const v = new V();
		const at = [], red = [];
		for (let i = 0; i < n; i++) {
			const j = ix ? ix.getX(i) : i;
			v.fromBufferAttribute(p, j).applyMatrix4(o.matrixWorld);
			at.push([v.x, v.y, v.z]);
			if (c) red.push([c.getX(j), c.getY(j), c.getZ(j)]);
		}
		const m = o.material;
		return { at, red, normal: m?.normalMap ? [m.normalMap.image?.width ?? 0] : null };
	}, uuid);
/** the mean brightness of the corners a ring around (x, z) holds */
const ring = (r, x, z, lo, hi) => {
	let s = 0, k = 0;
	r.at.forEach((p, i) => {
		const d = Math.hypot(p[0] - x, p[2] - z);
		if (d >= lo && d <= hi && p[1] > 0.01 && r.red[i]) (s += r.red[i][1]), k++;
	});
	return k ? s / k : -1;
};
const alike = (a, b, key) => a?.[key]?.length === b?.[key]?.length && a[key].every((p, i) => p.every((v, k) => Math.abs(v - b[key][i][k]) < 0.002));
const short = (x) => String(JSON.stringify(x)).slice(0, 320);

h.run(async () => {
	const catalog = require(path.join(agentDir, 'catalog.json'));
	const { resolveFamilyCall } = await import(pathToFileURL(path.join(agentDir, 'src/catalog.js')).href);
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await A.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(A.page);
	await installProvider(A.page);
	await A.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'A connected', 15000);
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);

	let seq = 0;
	const family = async (name, args) => {
		const r = resolveFamilyCall(catalog.connector.families, name, args);
		if (r?.error) return { error: r.error };
		const id = 's' + ++seq;
		relay.call(id, r ? r.tool : name, r ? r.args : args, 'edit');
		const a = await relay.answer(id, 90000);
		return a?.result ?? a;
	};
	const look = (action, args) => family('set_look', { action, ...args });
	/** a flat square sheet in the ground plane, seg squares a side, with UVs */
	const sheet = (size, seg) => {
		const vertices = [], faces = [], uvs = [];
		for (let j = 0; j <= seg; j++)
			for (let i = 0; i <= seg; i++) {
				vertices.push([(i / seg - 0.5) * size, 0, (j / seg - 0.5) * size]);
				uvs.push([i / seg, 1 - j / seg]);
			}
		for (let j = 0; j < seg; j++)
			for (let i = 0; i < seg; i++) {
				const a = j * (seg + 1) + i;
				faces.push([a, a + seg + 1, a + seg + 2], [a, a + seg + 2, a + 1]);
			}
		return { vertices, faces, uvs };
	};
	const mesh = async (name, position, size, seg) => {
		const r = await family('create_shape', { action: 'mesh', name, position, ...sheet(size, seg) });
		return r?.uuid ?? r?.created?.[0]?.uuid ?? r?.object ?? console.log('mesh answer: ' + short(r));
	};

	const made = await family('create_objects', {
		objects: [
			{ kind: 'primitive', primitive: 'Box', name: 'Pot', position: [0, 0.35, 0], params: [0.5, 0.6, 0.5] },
			{ kind: 'primitive', primitive: 'Box', name: 'Table', position: [5, 0.5, 0], params: [1, 1, 1] }
		]
	});
	const [pot, table] = (made?.created ?? []).map((c) => c.uuid);
	const tray = await mesh('Tray', [0, 0.05, 0], 2, 30);
	const cloth = await mesh('Cloth', [5, 1.1, 0], 1.8, 26);
	h.check(!!pot && !!table && !!tray && !!cloth, `pot, table, tray and cloth are there (${short(made)})`);
	await h.eventually(async () => (await read(B, cloth))?.at.length ?? 0, (n) => n > 3000, 'B has the cloth', 20000);

	console.log('\n=== 1. soft shading in the vertex colours ===');
	const d0 = await undoDepth(A);
	const soft = await look('mesh_bake', { objects: [tray], to: 'vertices', reach: 0.4 });
	h.check(soft?.updated?.[0]?.ok === true && soft.updated[0].near >= 1, `the tray is shaded by the pot (${short(soft)})`);
	h.check((await undoDepth(A)) === d0 + 1, '1. one undo step');
	const a1 = await read(A, tray);
	const foot = ring(a1, 0, 0, 0.27, 0.36), away = ring(a1, 0, 0, 0.85, 1.2);
	h.check(foot > 0 && foot < 0.85 && away > 0.98, `1. dark at the foot, clean further out (${foot.toFixed(2)} / ${away.toFixed(2)})`);
	await h.eventually(() => read(B, tray), (b) => alike(a1, b, 'red') && b.red.length > 0, '1. B has the same colours', 20000);
	const box = await look('mesh_bake', { objects: [table], to: 'vertices' });
	h.check(!box?.updated?.length && /too big/.test(box?.skipped?.[0]?.reason ?? ''), `1. a plain box is refused with the way out (${short(box)})`);
	await undo(A);
	await h.eventually(() => read(A, tray), (r) => !r.red.length || ring(r, 0, 0, 0.27, 0.36) > 0.99, '1. undo takes it off', 10000);

	console.log('\n=== 2. contact and uneven paint ===');
	await undoDepth(A);
	const url = await look('paint', { object: tray, rule: 'contact', color: '#ff0000', width: 0.15, uneven: 0.8, patch: 0.1 });
	h.check(url?.ok === true && url.near >= 1 && url.painted > 0, `2. contact paint near the pot (${short(url)})`);
	const none = await look('paint', { object: table, rule: 'contact', color: '#ff0000', width: 0.05 });
	h.check(none?.painted === 0 && /no other object/.test(none?.note ?? ''), `2. nothing near the table: it says so (${short(none)})`);

	console.log('\n=== 3. fine relief ===');
	const d3 = await undoDepth(A);
	const weave = await look('relief', { objects: [cloth], kind: 'weave', scale: 0.03 });
	h.check(weave?.updated?.[0]?.ok === true && weave.updated[0].kind === 'weave', `3. a weave (${short(weave)})`);
	h.check((await undoDepth(A)) === d3 + 1, '3. one undo step');
	await h.eventually(() => read(B, cloth), (r) => r?.normal?.[0] === weave?.updated?.[0]?.size, '3. B shows the normal map', 20000);
	const again = await look('relief', { objects: [cloth], kind: 'leather' });
	h.check(/already has a normal map/.test(again?.skipped?.[0]?.reason ?? ''), `3. a second one needs replace (${short(again)})`);
	const twice = await look('relief', { objects: [cloth], kind: 'fur' });
	h.check(!twice?.updated?.length, `3. an unknown kind is refused (${short(twice)})`);

	console.log('\n=== 4. a cloth settles ===');
	const d4 = await undoDepth(A);
	const flat = await read(A, cloth);
	const drape = await family('edit_shape', { action: 'drape', object: cloth, weight: 0.6 });
	h.check(drape?.ok === true && drape.touching > 50 && drape.landedOn >= 1, `4. it landed (${short(drape)})`);
	h.check((await undoDepth(A)) === d4 + 1, '4. one undo step');
	const a4 = await read(A, cloth);
	const ys = a4.at.map((p) => p[1]);
	const onTop = a4.at.filter((p) => Math.abs(p[0] - 5) < 0.35 && Math.abs(p[2]) < 0.35).map((p) => p[1]);
	h.check(Math.min(...ys) < 0.8 && Math.min(...ys) > 0, `4. its edge hangs down (${Math.min(...ys).toFixed(2)} m)`);
	h.check(onTop.length > 50 && onTop.every((y) => y > 0.99 && y < 1.1), `4. its middle lies on the table (${Math.min(...onTop).toFixed(3)} to ${Math.max(...onTop).toFixed(3)} m)`);
	h.check(!a4.at.some((p) => Math.abs(p[0] - 5) < 0.49 && Math.abs(p[2]) < 0.49 && p[1] < 0.99), '4. no corner is inside the table');
	const mids = a4.at.map((p, i) => { const q = a4.at[i % 3 === 2 ? i - 2 : i + 1]; return p.map((v, k) => (v + q[k]) / 2); });
	h.check(!mids.some((p) => Math.abs(p[0] - 5) < 0.498 && Math.abs(p[2]) < 0.498 && p[1] < 0.998), '4. the table does not poke through between the corners');
	await h.eventually(() => read(B, cloth), (b) => alike(a4, b, 'at'), '4. B has the same folds', 20000);
	await undo(A);
	await h.eventually(() => read(A, cloth), (r) => alike(flat, r, 'at'), '4. undo lays it flat again', 10000);
	const few = await family('edit_shape', { action: 'drape', object: table });
	h.check(/too few/.test(few?.error?.message ?? few?.error ?? ''), `4. a box is no cloth: it says why (${short(few)})`);

	await h.finish(browser);
});
