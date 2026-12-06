// fw-mesh-features stage 4: SEAM UNWRAP end to end (DESIGN 6 / 8.2 step 4).
//
//   CUBE     — a box with its 12 edges marked as seams unwraps "From seams" into 6 equal squares that do not overlap;
//              peer B gets the same coordinates; the seam marks stay; ONE undo brings the old coordinates back on both.
//   CLOSED   — a box with no seams is a closed island: the words say so ("is closed: mark seams that cut it open") and
//              nothing changes (not flattened into a mess).
//   CYLINDER — cap loops + one vertical edge as seams: 3 islands; the side is a rectangle whose sides are in the ratio
//              circumference : height.
//   CANCEL   — Cancel during a seam unwrap writes nothing and says so; the progress line goes away.
const h = require('./helpers.cjs');

/** uv islands of the object's slot-0 texture coordinates: triangles joined by shared uv points
 * @returns {{ islands: {tris: number, box: number[], area: number}[], key: string } | null} */
const uvFacts = (page, uuid) =>
	page.evaluate((uuid) => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', uuid);
		const uv = o?.geometry?.attributes?.uv;
		if (!uv) return null;
		const idx = o.geometry.index;
		const corners = idx ? idx.count : uv.count;
		const at = (k) => (idx ? idx.getX(k) : k);
		const tris = corners / 3;
		const parent = Array.from({ length: tris }, (_, i) => i);
		const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
		const owner = new Map();
		let key = '';
		for (let k = 0; k < corners; k++) {
			const u = uv.getX(at(k)), v = uv.getY(at(k));
			key += u.toFixed(4) + ',' + v.toFixed(4) + ';';
			const p = Math.round(u * 1e4) + ':' + Math.round(v * 1e4);
			const t = Math.floor(k / 3);
			if (owner.has(p)) parent[find(t)] = find(owner.get(p));
			else owner.set(p, t);
		}
		const groups = new Map();
		for (let t = 0; t < tris; t++) {
			const r = find(t);
			if (!groups.has(r)) groups.set(r, { tris: 0, box: [Infinity, Infinity, -Infinity, -Infinity], area: 0 });
			const isl = groups.get(r);
			isl.tris++;
			const c = [0, 1, 2].map((i) => [uv.getX(at(t * 3 + i)), uv.getY(at(t * 3 + i))]);
			for (const [u, v] of c) (isl.box[0] = Math.min(isl.box[0], u)), (isl.box[1] = Math.min(isl.box[1], v)), (isl.box[2] = Math.max(isl.box[2], u)), (isl.box[3] = Math.max(isl.box[3], v));
			isl.area += Math.abs((c[1][0] - c[0][0]) * (c[2][1] - c[0][1]) - (c[2][0] - c[0][0]) * (c[1][1] - c[0][1])) / 2;
		}
		return { islands: [...groups.values()], key };
	}, uuid);

const seamCount = (page, uuid) =>
	page.evaluate((uuid) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const val = g.getObjectByProperty('uuid', uuid)?.geometry.userData.__edges?.val ?? [];
		return [...val].filter((v) => v & 256).length;
	}, uuid);

/** in Edit Mesh edges mode, pick edges and mark them as seams. kind 'cube': axis-aligned edges; 'cylinder': the two
 * rim loops + the one vertical rim edge at +z @returns {Promise<{picked: number, changed: number}>} */
const markSeams = (page, uuid, kind) =>
	page.evaluate(
		async ({ uuid, kind }) => {
			const fe = window.__tp.test.v1.faceEdit;
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
			const o = g.getObjectByProperty('uuid', uuid);
			fe.enterFaceEdit(uuid);
			fe.setFaceSubmode('edges');
			const tris = fe.readTriangles(o.geometry);
			let r = 0, yMax = -Infinity;
			for (const t of tris) for (const v of t.slice(0, 3)) (r = Math.max(r, Math.hypot(v.x, v.z))), (yMax = Math.max(yMax, v.y));
			const keys = new Set();
			for (const t of tris)
				for (let i = 0; i < 3; i++) {
					const a = t[i], b = t[(i + 1) % 3];
					let take = false;
					if (kind === 'cube') take = [a.x !== b.x, a.y !== b.y, a.z !== b.z].filter(Boolean).length === 1;
					else {
						const rim = (v) => Math.abs(Math.hypot(v.x, v.z) - r) < 1e-4;
						const cap = (v) => Math.abs(Math.abs(v.y) - yMax) < 1e-4;
						if (rim(a) && rim(b) && cap(a) && cap(b) && Math.abs(a.y - b.y) < 1e-6) take = true;
						if (Math.abs(a.x) < 1e-4 && Math.abs(b.x) < 1e-4 && a.z > 0 && b.z > 0 && rim(a) && rim(b) && Math.abs(a.y - b.y) > 1e-6) take = true;
					}
					if (take) keys.add(fe.edgeKeyOf(a, b));
				}
			fe.edgeEditSelected.set([...keys]);
			const res = fe.markSelectedEdges({ seam: true });
			fe.edgeEditSelected.set([]);
			fe.exitFaceEdit();
			return { picked: keys.size, changed: res?.changed ?? 0, r, height: yMax * 2 };
		},
		{ uuid, kind }
	);

const create = (page, cmd) =>
	page.evaluate(async (cmd) => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand(cmd);
		await new Promise((r) => setTimeout(r, 300));
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		return g.children[g.children.length - 1].uuid;
	}, cmd);
const unwrapSeams = (page, uuid) => page.evaluate((u) => window.__tp.test.v1.uvEditor.unwrapObject(u, 'seams', { margin: 0.02 }), uuid);
const near = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b));

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	await A.page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/clear all'));

	// ---------------------------------------------------------------------- CUBE
	const box = await create(A.page, '/create Box 1 1 1');
	const m = await markSeams(A.page, box, 'cube');
	h.check(m.picked === 12 && m.changed === 12, `the box's 12 edges are marked as seams (${JSON.stringify(m)})`);
	await h.eventually(() => seamCount(B.page, box), (n) => n === 12, 'B carries the 12 seams', 15000);
	const before = await uvFacts(A.page, box);
	const ok = await unwrapSeams(A.page, box);
	h.check(ok === true, 'Unwrap "From seams" runs');
	const after = await uvFacts(A.page, box);
	const isl = after.islands;
	h.check(isl.length === 6, `6 islands (${isl.length})`);
	const squares = isl.every((i) => near(i.box[2] - i.box[0], i.box[3] - i.box[1], 0.01));
	const equal = isl.every((i) => near(i.area, isl[0].area, 0.01));
	h.check(squares && equal, `each island is a square of the same size (${isl.map((i) => ((i.box[2] - i.box[0]) / (i.box[3] - i.box[1])).toFixed(3) + '@' + i.area.toFixed(4)).join(' ')})`);
	const overlap = isl.some((a, i) => isl.some((b, j) => j > i && a.box[0] < b.box[2] - 1e-6 && b.box[0] < a.box[2] - 1e-6 && a.box[1] < b.box[3] - 1e-6 && b.box[1] < a.box[3] - 1e-6));
	h.check(!overlap && isl.every((i) => i.box[0] >= -1e-6 && i.box[3] <= 1 + 1e-6), 'the squares do not overlap and sit in 0..1');
	h.check(after.key !== before.key, 'the coordinates changed (counterfactual: not the box\'s own)');
	await h.eventually(() => uvFacts(B.page, box), (f) => f?.key === after.key, 'B gets the same coordinates', 15000);
	h.check((await seamCount(A.page, box)) === 12, 'the seam marks stay after the unwrap');
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => uvFacts(A.page, box), (f) => f?.key === before.key, 'ONE undo brings the old coordinates back on A', 10000);
	await h.eventually(() => uvFacts(B.page, box), (f) => f?.key === before.key, 'and on B', 15000);

	// ---------------------------------------------------------------------- CLOSED
	const plain = await create(A.page, '/create Box 1 1 1');
	const p0 = await uvFacts(A.page, plain);
	const okClosed = await unwrapSeams(A.page, plain);
	h.check(okClosed === false, 'a box with no seams is not unwrapped');
	await h.eventually(() => h.toastShown(A.page, 'is closed: mark seams that cut it open'), (v) => v === true, 'the words say it is closed and how to open it', 5000);
	h.check((await uvFacts(A.page, plain)).key === p0.key, 'its coordinates are untouched (not flattened into a mess)');

	// ---------------------------------------------------------------------- CYLINDER
	const cyl = await create(A.page, '/create Cylinder');
	const c = await markSeams(A.page, cyl, 'cylinder');
	h.check(c.changed > 8 && c.changed === c.picked, `cap loops + one vertical edge marked (${JSON.stringify(c)})`);
	h.check((await unwrapSeams(A.page, cyl)) === true, 'the cylinder unwraps from its seams');
	const cf = await uvFacts(A.page, cyl);
	h.check(cf.islands.length === 3, `3 islands: two caps and the side (${cf.islands.length})`);
	const side = cf.islands.slice().sort((a, b) => b.tris - a.tris)[0];
	const w = side.box[2] - side.box[0], hh = side.box[3] - side.box[1];
	const rectFill = side.area / (w * hh);
	const segs = Math.round(c.picked - 1) / 2;
	const circ = segs * 2 * c.r * Math.sin(Math.PI / segs);
	const ratio = Math.max(w, hh) / Math.min(w, hh);
	h.check(rectFill > 0.99, `the side is a rectangle (fills ${(rectFill * 100).toFixed(1)}% of its box)`);
	h.check(near(ratio, circ / c.height, 0.03), `its sides are circumference : height (${ratio.toFixed(3)} vs ${(circ / c.height).toFixed(3)})`);

	// ---------------------------------------------------------------------- CANCEL
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	const k0 = (await uvFacts(A.page, cyl)).key;
	const cancelled = await A.page.evaluate(async (u) => {
		const ue = window.__tp.test.v1.uvEditor;
		const run = ue.unwrapObject(u, 'seams', { margin: 0.02 });
		ue.cancelSeamUnwrap();
		const ok = await run;
		let p;
		ue.seamUnwrapProgress.subscribe((v) => (p = v))();
		return { ok, progress: p };
	}, cyl);
	h.check(cancelled.ok === false && cancelled.progress === null, `Cancel stops it: nothing written, the progress line is gone (${JSON.stringify(cancelled)})`);
	h.check((await uvFacts(A.page, cyl)).key === k0, 'the coordinates are the ones before');
	await h.eventually(() => h.toastShown(A.page, 'Unwrap cancelled'), (v) => v === true, 'the words say it was cancelled', 5000);

	await h.finish(browser);
});
