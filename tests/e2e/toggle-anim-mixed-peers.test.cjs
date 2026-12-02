// 141.9892 follow-up (#731) — A TOGGLE ANIMATION ON A SET, WITH AN OLDER PEER IN THE SESSION.
//   The node is evaluated on every peer from the replicated graph, so a peer still on v1.88.1 draws
//   a tag-selector door with ITS OWN rules. This suite puts a #731 host (A, APP_URL) and a second
//   peer (B, TA_OLD_URL — a v1.88.1 server for the real question, the same build as A for the
//   control) in one session and reads what each one DRAWS. Everything is built on A BEFORE B joins,
//   so the objects, their tags and the graph reach B through the ordinary join sync; every press is
//   made on A and reaches B as a replicated trigger (the wire, not a local rebuild).
//     Door S  one object, plain selector, captured absolute poses: must draw the same on both
//             (the single-object half of the #731 promise, on the wire);
//     Flaps   two objects tagged "flap", a tag selector, DEFAULT poses (a quarter turn);
//     Hinges  three objects tagged "hinge", a tag selector, poses captured on Hinge 2 (the #731
//             card's Set on a set): closed where Hinge 2 stands, open lifted 1 m and turned 90 deg.
//   A (#731) must draw every member from its own place. What B draws is REPORTED in a
//   "B draws:" line per stage; with TA_EXPECT_OLD=1 the checks assert v1.88.1's measured drawing
//   (see the PR), otherwise B must draw exactly what A draws.
//   APP_URL=https://localhost:<#731 port>/ TA_OLD_URL=https://localhost:<v1.88.1 port>/ TA_EXPECT_OLD=1 \
//     node tests/e2e/toggle-anim-mixed-peers.test.cjs
const h = require('./helpers.cjs');

const OLD_URL = process.env.TA_OLD_URL || h.URL;
const EXPECT_OLD = process.env.TA_EXPECT_OLD === '1';
const QUARTER = Math.PI / 2;
const NAMES = ['Door S', 'Flap 1', 'Flap 2', 'Hinge 1', 'Hinge 2', 'Hinge 3', 'Plain box'];
const near = (a, b, e = 0.02) => Math.abs(a - b) < e;
const at = (r, n) => r[NAMES.indexOf(n)];
const samePlace = (x, y) => !!x && !!y && [0, 1, 2].every((i) => near(x.p[i], y.p[i])) && near(x.ry, y.ry);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 720 } } });
	const verA = await A.page.evaluate(() => fetch('/version.json').then((r) => r.json()).catch(() => null));

	console.log('\n=== build on A (the #731 host) ===');
	const ids = await A.page.evaluate(async () => {
		const S = window.__tp.test.v1;
		const wait = (ms) => new Promise((r) => setTimeout(r, ms));
		let g;
		const make = async (name, x, z, ry) => {
			S.commandsHandler.sceneCommand('/create box');
			await wait(250);
			S.objectsGroup.subscribe((v) => (g = v))();
			const o = g.children[g.children.length - 1];
			o.name = name;
			o.userData.physics = { mode: 'static' };
			o.position.set(x, 0.5, z);
			o.rotation.set(0, ry, 0);
			o.updateMatrixWorld(true);
			return o;
		};
		const s = await make('Door S', -6, 0, 0.2);
		const flaps = [await make('Flap 1', -3, 3, 0), await make('Flap 2', 0, 3, 0.5)];
		const hinges = [await make('Hinge 1', -3, 0, -0.3), await make('Hinge 2', 0, 0, 0), await make('Hinge 3', 3, 0, 0.3)];
		const box = await make('Plain box', 6, 0, 0);
		S.objectActions.deselectObject();
		const tags = await import('/src/lib/objectTags.js');
		tags.addTag(flaps.map((o) => o.uuid), 'Flap');
		tags.addTag(hinges.map((o) => o.uuid), 'Hinge');
		await import('/src/lib/selectorPick.js').then((m) => m.loadSelectorCore());
		const cap = (o, fn) => {
			const keep = { p: o.position.clone(), r: o.rotation.clone() };
			fn?.(o);
			o.updateMatrixWorld(true);
			const r = (n) => +n.toFixed(4);
			const pose = { p: o.position.toArray().map(r), r: [o.rotation.x, o.rotation.y, o.rotation.z].map(r), s: o.scale.toArray().map(r) };
			o.position.copy(keep.p);
			o.rotation.copy(keep.r);
			o.updateMatrixWorld(true);
			return pose;
		};
		const posesS = [{ name: 'closed', ...cap(s) }, { name: 'open', ...cap(s, (o) => { o.position.x += 0.5; o.rotation.y += 1.0; }) }];
		const h2 = hinges[1];
		const posesH = [{ name: 'closed', ...cap(h2) }, { name: 'open', ...cap(h2, (o) => { o.position.y += 1; o.rotation.y += Math.PI / 2; }) }];
		const N = (id, type, data, x = 0, y = 0) => ({ id, type, position: { x, y }, data: { label: id, type, ...data } });
		const E = (id, source, target, targetHandle) => ({ id, source, target, ...(targetHandle ? { targetHandle } : {}) });
		const door = (extra) => ({ duration: 0.4, ease: 'smooth', interrupt: 'reverse', autoClose: 0, ...extra });
		const nodes = [
			N('kS', 'keypress', { code: 'KeyJ', edge: 'down', pulse: 0.3 }, 0, 0),
			N('doorS', 'toggleanim', door({ poses: posesS }), 260, 0),
			N('selS', 'objectselector', { selected: s.uuid }, 520, 0),
			N('kF', 'keypress', { code: 'KeyK', edge: 'down', pulse: 0.3 }, 0, 200),
			N('doorF', 'toggleanim', door({}), 260, 200),
			N('selF', 'objectselector', { pick: 'tag', match: 'flap' }, 520, 200),
			N('kH', 'keypress', { code: 'KeyL', edge: 'down', pulse: 0.3 }, 0, 400),
			N('doorH', 'toggleanim', door({ poses: posesH }), 260, 400),
			N('selH', 'objectselector', { pick: 'tag', match: 'hinge' }, 520, 400)
		];
		const edges = [E('e1', 'kS', 'doorS', 'trigger'), E('e2', 'doorS', 'selS'), E('e3', 'kF', 'doorF', 'trigger'), E('e4', 'doorF', 'selF'), E('e5', 'kH', 'doorH', 'trigger'), E('e6', 'doorH', 'selH')];
		S.flowGraphs.update((gr) => ({ ...gr, scene: { nodes, edges } }));
		S.flowNodes.set(nodes);
		S.flowEdges.set(edges);
		await wait(600);
		return { box: box.uuid };
	});

	// each object's own place, taken from A's OBJECTS before the graph touched them: the doors' bases
	const posesOf = (page) =>
		page.evaluate((names) => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
			return names.map((n) => {
				const o = g.getObjectByName(n);
				return o ? { p: o.position.toArray().map((v) => +v.toFixed(3)), ry: +o.rotation.y.toFixed(3) } : null;
			});
		}, NAMES);
	const restA = await posesOf(A.page);
	const own = { 'Flap 1': [-3, 0.5, 3, 0], 'Flap 2': [0, 0.5, 3, 0.5], 'Hinge 1': [-3, 0.5, 0, -0.3], 'Hinge 2': [0, 0.5, 0, 0], 'Hinge 3': [3, 0.5, 0, 0.3] };
	const place = (n, dy = 0, dry = 0) => ({ p: [own[n][0], own[n][1] + dy, own[n][2]], ry: own[n][3] + dry });

	console.log('\n=== B joins (TA_OLD_URL) ===');
	const B = await h.setupPage(browser, 'B', { url: OLD_URL, context: { viewport: { width: 1280, height: 720 } } });
	const verB = await B.page.evaluate(() => fetch('/version.json').then((r) => r.json()).catch(() => null));
	console.log(`A runs ${JSON.stringify(verA)}; B runs ${JSON.stringify(verB)}; expect B = ${EXPECT_OLD ? "v1.88.1's measured drawing" : 'A'}`);
	await h.connect(B, A);
	await h.eventually(
		() =>
			B.page.evaluate(() => {
				let gr;
				let g;
				window.__tp.test.v1.flowGraphs.subscribe((v) => (gr = v))();
				window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
				return { nodes: gr?.scene?.nodes?.length ?? 0, tagged: g.children.filter((o) => (o.userData?.tags ?? []).length).length };
			}),
		(r) => r.nodes === 9 && r.tagged === 5,
		'B received the graph (9 nodes) and the five tagged objects over the join sync',
		30000
	);
	await A.page.waitForTimeout(1500);

	const press = async (key) => {
		const t = await A.page.evaluate(() => (Date.now() % 86400000) / 1000);
		await A.page.evaluate((t) => window.__tp.test.v1.flowRuntime.applyNodeTrigger(t.key, t.t, true), { key, t });
	};
	const settle = async (want, label) => {
		await h.eventually(() => posesOf(A.page), (r) => want(r, 'A'), `A (#731): ${label}`, 8000);
		let rB = await posesOf(B.page);
		for (let i = 0; i < 12 && JSON.stringify(rB) !== JSON.stringify(await posesOf(B.page)); i++) await B.page.waitForTimeout(300);
		await B.page.waitForTimeout(800);
		rB = await posesOf(B.page);
		return { rA: await posesOf(A.page), rB };
	};
	const show = (r, list) => list.map((n) => `${n} ${JSON.stringify(at(r, n))}`).join('; ');
	const report = (stage, r, list) => console.log(`  B draws (${stage}): ${show(r.rB, list)}`);
	const flaps = ['Flap 1', 'Flap 2'];
	const hinges = ['Hinge 1', 'Hinge 2', 'Hinge 3'];

	console.log('\n=== §1 at rest ===');
	const r1 = await settle((r) => hinges.every((n) => samePlace(at(r, n), place(n))) && flaps.every((n) => samePlace(at(r, n), place(n))), 'every member stands at its own place');
	report('rest', r1, ['Door S', ...flaps, ...hinges]);
	h.check(samePlace(at(r1.rB, 'Door S'), at(r1.rA, 'Door S')), 'Door S (single object) stands in the same place on both | ' + show(r1.rA, ['Door S']) + ' / ' + show(r1.rB, ['Door S']));
	h.check(flaps.every((n) => samePlace(at(r1.rB, n), place(n))), 'flaps (default poses) stand at their own places on B too');
	if (EXPECT_OLD) h.check(hinges.every((n) => samePlace(at(r1.rB, n), place('Hinge 2'))), 'B (v1.88.1) stacks every hinge onto Hinge 2\'s captured "closed" (absolute poses) | ' + show(r1.rB, hinges));
	else h.check(hinges.every((n) => samePlace(at(r1.rB, n), at(r1.rA, n))), 'B draws every hinge where A does | ' + show(r1.rB, hinges));
	h.check(samePlace(at(r1.rA, 'Plain box'), at(r1.rB, 'Plain box')), 'the untagged box is untouched on both');

	console.log('\n=== §2 open: one press on A, replicated ===');
	for (const k of ['kS', 'kF', 'kH']) await press(k);
	const r2 = await settle(
		(r) => hinges.every((n) => samePlace(at(r, n), place(n, 1, QUARTER))) && flaps.every((n) => samePlace(at(r, n), place(n, 0, QUARTER))),
		'every hinge opens from its own place (up 1 m, +90 deg), every flap +90 deg'
	);
	report('open', r2, ['Door S', ...flaps, ...hinges]);
	h.check(samePlace(at(r2.rB, 'Door S'), at(r2.rA, 'Door S')) && !samePlace(at(r2.rA, 'Door S'), at(r1.rA, 'Door S')), 'Door S opens to the same pose on both | ' + show(r2.rA, ['Door S']) + ' / ' + show(r2.rB, ['Door S']));
	h.check(flaps.every((n) => samePlace(at(r2.rB, n), place(n, 0, QUARTER))), 'flaps (default poses) open from their own places on B too | ' + show(r2.rB, flaps));
	if (EXPECT_OLD) h.check(hinges.every((n) => samePlace(at(r2.rB, n), place('Hinge 2', 1, QUARTER))), 'B (v1.88.1) opens every hinge onto Hinge 2\'s captured "open" | ' + show(r2.rB, hinges));
	else h.check(hinges.every((n) => samePlace(at(r2.rB, n), at(r2.rA, n))), 'B draws every open hinge where A does | ' + show(r2.rB, hinges));

	console.log('\n=== §3 close ===');
	for (const k of ['kS', 'kF', 'kH']) await press(k);
	const r3 = await settle((r) => hinges.every((n) => samePlace(at(r, n), place(n))) && flaps.every((n) => samePlace(at(r, n), place(n))), 'every member back at its own place');
	report('closed', r3, ['Door S', ...flaps, ...hinges]);
	h.check(samePlace(at(r3.rB, 'Door S'), at(r1.rB, 'Door S')) && samePlace(at(r3.rA, 'Door S'), at(r1.rA, 'Door S')), 'Door S closes back to its rest pose on both');
	if (EXPECT_OLD) h.check(hinges.every((n) => samePlace(at(r3.rB, n), place('Hinge 2'))), 'B (v1.88.1) closes every hinge onto Hinge 2\'s captured "closed" again | ' + show(r3.rB, hinges));
	else h.check(hinges.every((n) => samePlace(at(r3.rB, n), at(r3.rA, n))), 'B draws every closed hinge where A does');

	console.log('\n=== §4 nothing leaks back to A ===');
	h.check(hinges.every((n) => samePlace(at(r3.rA, n), place(n))), 'A keeps every hinge at its own place with B in the session (no pose crosses the wire)');
	h.check(restA.every((x, i) => !!x && samePlace(x, at(r3.rA, NAMES[i]))), 'A ends exactly where it started');

	h.check(h.pageErrors(A).length === 0, 'no page error on A | ' + h.pageErrors(A).join(' / ').slice(0, 300));
	h.check(h.pageErrors(B).length === 0, 'no page error on B | ' + h.pageErrors(B).join(' / ').slice(0, 300));
	await h.finish(browser);
});
