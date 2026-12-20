// card-maker-tools: SPREAD OUT / PULL IN (an exploded view), END TO END THROUGH THE AGENT PACKAGE and the Inspector:
//   1  a real MCP stdio client (tools/agent cli.js mcp) makes a group of three boxes; update_objects {uuid: group, spread: 2}
//      answers ok with spread: 3 and every part on the host is twice as far from the parts' common centre (centre kept)
//   2  refusals by name: spread on a single box ("a group"), spread 50 (the 0.1-10 range); nothing moves
//   3  spread 0.5 pulls the parts back to where they started
//   4  the person's path: the group selected, Inspector > Tidy > Spread out (the real button, Spread by 1.5) moves the parts
//      1.5 times out; the agent peer sees the same positions (list_scene); ONE host undo puts them back
//   5  a part another peer holds (its lock row) is skipped: the free parts move, the held one stays
//   6  card-maker-2: held up or down the tree: the GROUP held = nothing moves; a held box INSIDE a part = that part stays
// Counterfactual on main 7c25e6530: update_objects ignores `spread` (ok, nothing moves) and there is no #tidy-spread.
// Run: APP_URL=https://localhost:<port>/ node tests/e2e/agent-spread-maker.test.cjs
const h = require('./helpers.cjs');
const { startBridge, call, json } = require('./lib/agentBridge.cjs');
const BASE = h.URL.replace(/\/+$/, '');

const short = (v) => JSON.stringify(v ?? null).slice(0, 400);
const CAP_MS = 8 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-spread-maker passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
const near = (a, b, eps = 0.01) => typeof a === 'number' && Math.abs(a - b) <= eps;

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host', { context: { viewport: { width: 1440, height: 900 } } });
	let listChanged = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => listChanged++);
	const ask = async (name, args) => json(await call(B.client, name, args));
	/** world x of each uuid on the host @param {string[]} ids */
	const xs = (ids) =>
		A.page.evaluate((list) => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
			return list.map((id) => {
				const o = g?.getObjectByProperty('uuid', id);
				if (!o) return null;
				o.updateMatrixWorld(true);
				const p = o.getWorldPosition(o.position.clone());
				return Math.round(p.x * 1e4) / 1e4;
			});
		}, ids);
	/** each value's distance from the values' mean @param {number[]} v */
	const spreadOf = (v) => {
		const m = v.reduce((s, x) => s + x, 0) / v.length;
		return { mid: m, d: v.map((x) => x - m) };
	};
	const rowErrors = (r) => (r?.updated ?? []).flatMap((x) => x.errors ?? (x.error ? [x.error] : [])).join(' | ');
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => listChanged, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');

		console.log('\n=== 1. update_objects {spread: 2} on a group ===');
		const g = await ask('create_objects', { objects: [{ kind: 'group', name: 'EngineSPR', position: [0, 0, 0] }] });
		const grp = g.created?.[0]?.uuid;
		h.check(!!grp, 'premise: a group: ' + short(g));
		const made = await ask('create_objects', {
			objects: [-1, 0, 2].map((x, i) => ({ kind: 'primitive', primitive: 'Box', params: [0.5, 0.5, 0.5], name: 'PartSPR' + i, position: [x, 0.25, 0], parentUuid: grp }))
		});
		const parts = (made.created ?? []).map((c) => c.uuid);
		h.check(parts.length === 3, 'premise: three parts in the group: ' + short(made));
		await h.eventually(() => xs(parts), (v) => v.every((x) => typeof x === 'number'), 'premise: the parts are on the host', 20000);
		const x0 = await xs(parts);
		const s0 = spreadOf(x0);
		h.check(s0.d.some((d) => Math.abs(d) > 0.5), 'premise: the parts are apart: ' + short(x0));

		const r1 = await ask('update_objects', { updates: [{ uuid: grp, spread: 2 }] });
		h.check(r1.updated?.[0]?.ok === true && r1.updated?.[0]?.spread === 3, '1. spread 2 answers ok, spread: 3: ' + short(r1));
		// the bridge is a full peer: the tool runs on its page and the host gets the moves over the wire
		const twice = (/** @type {number[]} */ v) => {
			const s1 = spreadOf(v);
			return near(s1.mid, s0.mid) && s1.d.every((d, i) => near(d, s0.d[i] * 2));
		};
		await h.eventually(() => xs(parts), twice, '1. on the host each part is twice as far from the common centre, the centre kept', 15000);
		const x1 = await xs(parts);
		console.log('x0 -> x1:', short({ x0, x1 }));

		console.log('\n=== 2. refusals by name ===');
		const r2 = await ask('update_objects', { updates: [{ uuid: parts[0], spread: 2 }] });
		h.check(r2.updated?.[0]?.ok === false && /spread: works on a group/.test(rowErrors(r2)), '2. spread on one box is refused: ' + short(r2));
		const r3 = await ask('update_objects', { updates: [{ uuid: grp, spread: 50 }] });
		h.check(r3.updated?.[0]?.ok === false && /spread: a factor from 0\.1 to 10/.test(rowErrors(r3)), '2. spread 50 is refused with the range: ' + short(r3));
		await new Promise((r) => setTimeout(r, 2000));
		h.check(JSON.stringify(await xs(parts)) === JSON.stringify(x1), '2. nothing moved on a refusal (read 2 s after)');

		console.log('\n=== 3. spread 0.5 pulls them back ===');
		const r4 = await ask('update_objects', { updates: [{ uuid: grp, spread: 0.5 }] });
		h.check(r4.updated?.[0]?.ok === true, '3. spread 0.5 answers ok: ' + short(r4));
		await h.eventually(() => xs(parts), (v) => v.every((x, i) => near(x, x0[i])), '3. on the host the parts are back where they started', 15000);

		console.log('\n=== 4. the Inspector button, one undo ===');
		await A.page.evaluate((u) => window.__tp.test.v1.objectActions.applySelectionSet([u], true), grp);
		await A.page.waitForSelector('#tidy-spread', { timeout: 20000 }).catch(() => {});
		const btn = A.page.locator('#tidy-spread');
		h.check((await btn.count()) === 1, '4. Inspector > Tidy shows Spread out for a selected group');
		await btn.scrollIntoViewIfNeeded();
		const xb = await xs(parts);
		await btn.click();
		await h.eventually(() => xs(parts), (v) => JSON.stringify(v) !== JSON.stringify(xb), '4. the button moved the parts', 10000);
		const x3 = await xs(parts);
		const sb = spreadOf(xb);
		const s3 = spreadOf(x3);
		h.check(near(s3.mid, sb.mid) && s3.d.every((d, i) => near(d, sb.d[i] * 1.5)), '4. Spread out (1.5) puts each part 1.5 times as far out: ' + short({ xb, x3 }));
		await h.eventually(
			async () => {
				const ls = await ask('list_scene', {});
				const objs = ls.objects ?? [];
				return parts.map((u) => objs.find((o) => o.uuid === u));
			},
			(rows) => rows.every((o, i) => o && Array.isArray(o.position) && near(o.position[0], x3[i], 0.02)),
			'4. the agent peer sees the spread positions (list_scene)',
			15000
		);
		await A.page.evaluate(() => window.__tp.test.v1.history.undo());
		await h.eventually(() => xs(parts), (v) => v.every((x, i) => near(x, xb[i])), '4. ONE undo puts every part back', 10000);

		console.log('\n=== 5. a part another peer holds stays where it is ===');
		await A.page.evaluate((u) => window.__tp.test.v1.lockedObjects.update((l) => [...l, ['spread-other-peer', u]]), parts[0]);
		const xl = await xs(parts);
		await btn.click();
		await h.eventually(() => xs(parts), (v) => near(v[1], xl[1]) === false || near(v[2], xl[2]) === false, '5. the free parts moved', 10000);
		const x5 = await xs(parts);
		h.check(near(x5[0], xl[0], 1e-4), '5. the held part did not move: ' + short({ xl, x5 }));
		await A.page.evaluate((u) => window.__tp.test.v1.lockedObjects.update((l) => l.filter((r) => r[1] !== u)), parts[0]);

		console.log('\n=== 6. held up or down the tree ===');
		const hold = (u) => A.page.evaluate((id) => window.__tp.test.v1.lockedObjects.update((l) => [...l, ['spread-other-peer', id]]), u);
		const letGo = (u) => A.page.evaluate((id) => window.__tp.test.v1.lockedObjects.update((l) => l.filter((r) => r[1] !== id)), u);
		await hold(grp);
		const x6 = await xs(parts);
		await btn.click();
		await new Promise((r) => setTimeout(r, 2000));
		h.check(JSON.stringify(await xs(parts)) === JSON.stringify(x6), '6. the group held by another peer: no part moved (read 2 s after)');
		await letGo(grp);
		const inner = await ask('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [0.1, 0.1, 0.1], name: 'BoltSPR', position: [0, 0.3, 0], parentUuid: parts[1] }] });
		const bolt = inner.created?.[0]?.uuid;
		h.check(!!bolt, 'premise: a bolt inside the middle part: ' + short(inner));
		await h.eventually(() => xs([bolt]), (v) => typeof v[0] === 'number', 'premise: the bolt is on the host', 20000);
		await A.page.evaluate((u) => window.__tp.test.v1.objectActions.applySelectionSet([u], true), grp);
		await hold(bolt);
		const x7 = await xs(parts);
		await btn.click();
		await h.eventually(() => xs(parts), (v) => !near(v[0], x7[0], 1e-4) || !near(v[2], x7[2], 1e-4), '6. the other parts moved', 10000);
		const x8 = await xs(parts);
		h.check(near(x8[1], x7[1], 1e-4), '6. the part holding a held bolt did not move: ' + short({ x7, x8 }));
		await letGo(bolt);
	} finally {
		await B.close?.().catch?.(() => {});
	}
	await h.finish(browser);
});
