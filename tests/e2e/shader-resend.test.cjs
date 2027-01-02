// A late joiner draws a shared shader on the object, also after the object is sent again
// (card late-joiner-shader-not-compiled).
//
// A whole object counted as shader-driven by its uuid alone. When a peer sends the object again (an arrival heal,
// healObjectTo: the receiver replaces its copy in place), the new instance arrives with its plain material, the
// uuid still read "driven", and the reconcile skipped it: the joiner drew the plain material until something
// recompiled by hand. shaderGraph.js now ties a whole-object install to the instance it was seated on.
//
// Rows (the network rewrite must keep them green):
//  1. premise: the host draws its cube with the compiled shader.
//  2. a late joiner C draws the shader ON the cube (the material, not only the driven flag).
//  3. the host heals the cube to C: premise, C holds a NEW instance of it.
//  4. C draws the shader on the new instance, with no manual reconcile.
//  5. deleting the graph puts C's cube back on a plain material (the new instance's own base).
const h = require('./helpers.cjs');

const GRAPH = {
	nodes: [
		{ id: 'c1', type: 'color', data: { value: '#e62610' } },
		{ id: 's1', type: 'surface', data: {} }
	],
	edges: [{ id: 'e1', source: 'c1', sourceHandle: 'out', target: 's1', targetHandle: 'albedo' }]
};

/** the cube as drawn: is it there, is its material a compiled shader product, is it the instance we marked */
const drawn = (page, uuid) =>
	page.evaluate((u) => {
		const T = window.__tp.test.v1;
		let o;
		T.objectsGroup.subscribe((g) => (o = g?.getObjectByProperty('uuid', u)))();
		return {
			has: !!o,
			shaded: !!o?.material?.userData?.shaderTextureRefs,
			driven: T.shaderGraph.isShaderDriven(u),
			marked: !!o?.__shaderResendMark
		};
	}, uuid);

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A');

	const uuid = await A.page.evaluate(() => {
		const T = window.__tp.test.v1;
		T.commandsHandler.sceneCommand('/create box');
		let id;
		T.objectsGroup.subscribe((g) => (id = g.children[g.children.length - 1].uuid))();
		return id;
	});
	await A.page.evaluate(([u, g]) => window.__tp.test.v1.shaderGraph.setShaderGraphFor(u, g), [uuid, GRAPH]);
	await h.eventually(() => drawn(A.page, uuid), (d) => d.shaded, '1. premise: the host draws its cube with the shader', 10000);

	const C = await h.setupPage(browser, 'C');
	await h.connect(C, A);
	await h.eventually(() => drawn(C.page, uuid), (d) => d.has, '(premise) the late joiner has the cube', 30000);
	await h.eventually(() => drawn(C.page, uuid), (d) => d.shaded, '2. late joiner: the cube draws the shared shader', 20000);

	// mark the instance C holds now, then the host sends the cube again as an arrival heal
	await C.page.evaluate((u) => {
		let o;
		window.__tp.test.v1.objectsGroup.subscribe((g) => (o = g?.getObjectByProperty('uuid', u)))();
		o.__shaderResendMark = true;
	}, uuid);
	const sent = await A.page.evaluate(
		([u, cid]) => {
			const T = window.__tp.test.v1;
			let conn;
			T.peers.subscribe((p) => (conn = p?.connections?.[cid]))();
			return T.commandsHandler.healObjectTo(conn, u);
		},
		[uuid, C.id]
	);
	h.check(sent === true, '3. the host sends the cube to C again (arrival heal)');
	await h.eventually(() => drawn(C.page, uuid), (d) => d.has && !d.marked, '3. premise: C holds a NEW instance of the cube', 20000);
	await h.eventually(() => drawn(C.page, uuid), (d) => d.shaded, '4. C draws the shader on the new instance, with no manual reconcile', 5000);

	await A.page.evaluate((u) => window.__tp.test.v1.shaderGraph.setShaderGraphFor(u, null), uuid);
	await h.eventually(
		() => drawn(C.page, uuid),
		(d) => d.has && !d.shaded && !d.driven,
		'5. deleting the graph puts C\'s cube back on a plain material',
		10000
	);

	await h.finish(browser);
});
