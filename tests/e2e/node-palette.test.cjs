// LIB-03: the node editor's palette lists the standard library beside the built-in nodes, with one
// ranked search; adding a library node embeds its module in the scene and pins it; a newer version
// in the app is OFFERED ("1.0.0 here, 1.1.0 available"), never applied on its own.
//   1  the palette lists a shipped library node in its family, with its doc and sockets
//   2  search: by name, by a word of the description, by a socket; a built-in still ranks first on its name
//   3  import = embed + pin: the node holds no code, the scene's library holds the module once, it runs
//   4  a second person: sees it run with the same value; a module imported while they are here arrives too
//   5  a newer version in the app is offered, and nothing changes until Update is pressed
//   6  Update: every instance is re-pinned, the module's upgrade step renames the param, both people agree
//   7  it is ONE undo step, and redo
//   8  offline: the library still lists and imports (it ships with the app)
// Run: e2e-slot --remote-only --dev <tree> <port> -- node tests/e2e/node-palette.test.cjs
const h = require('./helpers.cjs');

const mod = ({ lib = 'std/scale', name = 'Scale', version, param, extra = '', expr }) =>
	`export default node({\n\tlib: "${lib}",\n\tversion: "${version}",\n\tname: "${name}",\n\tdoc: "Multiplies a speed by a gain.",\n\tfamily: "Math",\n\tinputs: {\n\t\tspeed: { id: "a", type: "number", value: 2 }\n\t},\n\toutputs: {\n\t\tresult: { id: "out", type: "number" }\n\t},\n\tparams: { ${param}: 3 },${extra}\n\teval(inputs, params) {\n\t\treturn { result: ${expr} };\n\t}\n});\n`;
const V1 = mod({ version: '1.0.0', param: 'gain', expr: 'inputs.speed * params.gain' });
const V2 = mod({ version: '1.1.0', param: 'factor', extra: '\n\tupgrade: { "1.0.0": { rename: { gain: "factor" } } },', expr: 'inputs.speed * params.factor + 1' });
const HALF = mod({ lib: 'std/half', name: 'Half', version: '1.0.0', param: 'gain', expr: 'inputs.speed / 2' });

/** make the app "ship" a module: its text + its native side (what the standard library's chunk does) */
const ship = (page, use, code, kind) =>
	page.evaluate(({ use, code, kind }) => {
		const fns = { v1: (i, p) => ({ result: i.speed * p.gain }), v2: (i, p) => ({ result: i.speed * p.factor + 1 }), half: (i) => ({ result: i.speed / 2 }) };
		return window.__tp.test.v1.nativeTable.registerNative(use, code, fns[kind]);
	}, { use, code, kind });
const value = (page, id) =>
	page.evaluate((id) => {
		let v;
		window.__tp.test.v1.flowValues.subscribe((x) => (v = x))();
		const r = v[id];
		return r && typeof r === 'object' && r.__handles ? (r.__handles.out ?? r.__default) : r;
	}, id);
const instances = (page) =>
	page.evaluate(() => {
		let g;
		window.__tp.test.v1.flowGraphs.subscribe((x) => (g = x))();
		return g.scene.nodes.filter((n) => n.data?.use).map((n) => ({ id: n.id, type: n.type, use: n.data.use, hash: n.data.hash, params: n.data.params, values: n.data.values, sockets: n.data.sockets, hasCode: 'code' in n.data }));
	});
const library = (page) => page.evaluate(() => window.__tp.test.v1.nodeLibrary.getNodeLibrary());
const digest = (page) => page.evaluate(() => window.__tp.test.v1.nodesHandler.myLibraryDigest());
const palette = (page) => page.evaluate(() => [...document.querySelectorAll('aside [data-palette]')].map((el) => ({ type: el.getAttribute('data-palette'), text: el.textContent.trim().replace(/\s+/g, ' '), title: el.getAttribute('title') ?? '' })));
const search = async (page, q) => {
	await page.locator('#palette-filter').fill(q);
	await page.waitForTimeout(300);
	return palette(page);
};
const updateRows = (page) => page.evaluate(() => [...document.querySelectorAll('aside .library-update')].map((el) => el.textContent.trim().replace(/\s+/g, ' ')));
const scriptError = (page, id) => page.evaluate((id) => { let v; window.__tp.test.v1.scriptErrors.subscribe((x) => (v = x))(); return v[id] ?? ''; }, id);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await A.page.locator('p[title="Node editor (N)"]').click();
	await A.page.locator('#palette-filter').waitFor({ timeout: 30000 });

	console.log('\n=== 1. the palette lists a shipped library node ===');
	// LIB-05 (the LIB-02 + LIB-03 seam): the app ships the six std modules, so they are listed from the start; the
	// test's own module is not, until it is shipped below
	const first = (await palette(A.page)).filter((p) => p.type.startsWith('library:')).map((p) => p.type).sort();
	// the std modules this build ships, read from the page (the list grows with the standard library)
	const shipped = await A.page.evaluate(() => [...new Set(window.__tp.test.v1.nativeTable.nativeEntries().map((e) => e.use.replace(/@.*$/, '')))].filter((l) => l.startsWith('std/')).sort().map((l) => 'library:' + l));
	h.check(shipped.length >= 11 && JSON.stringify(first) === JSON.stringify(shipped), '1. premise: the standard library nodes the app ships are listed, and nothing else from a library: ' + JSON.stringify(first));
	await ship(A.page, 'std/scale@1.0.0', V1, 'v1');
	await h.eventually(() => palette(A.page), (p) => p.some((x) => x.type === 'library:std/scale'), '1. Scale is listed once the module is shipped', 30000);
	const entry = (await palette(A.page)).find((x) => x.type === 'library:std/scale');
	h.check(/^Scale\b/.test(entry.text) && entry.text.includes('std/scale@1.0.0'), '1. its row shows the name and the library id: ' + entry.text);
	h.check(/Multiplies a speed by a gain\./.test(entry.title) && /In: speed/.test(entry.title) && /Out: result/.test(entry.title), '1. its tooltip has the description and the sockets: ' + entry.title.replace(/\n/g, ' | '));
	const inFamily = await A.page.evaluate(() => {
		const el = document.querySelector('aside [data-palette="library:std/scale"]');
		let p = el.previousElementSibling;
		while (p && p.tagName !== 'P') p = p.previousElementSibling;
		return p?.textContent.trim();
	});
	h.check(/^math$/i.test(inFamily ?? ''), '1. it sits under its family heading: ' + inFamily);

	console.log('\n=== 2. one ranked search ===');
	h.check((await search(A.page, 'scale'))[0]?.type === 'library:std/scale', '2. by name: Scale is the first result');
	const byDoc = await search(A.page, 'multiplies gain');
	h.check(byDoc.some((x) => x.type === 'library:std/scale'), '2. by two words of its description: ' + byDoc.map((x) => x.type).join(','));
	h.check((await search(A.page, 'std/scale')).length === 1, '2. by library id: exactly one result');
	h.check((await search(A.page, 'slider'))[0]?.type === 'slider', '2. a built-in ranks first on its own name');
	h.check((await search(A.page, 'zzqx')).length === 0 && (await A.page.locator('aside .palette-empty').isVisible()), '2. no match says so');
	await search(A.page, '');
	h.check((await palette(A.page)).length > 20, '2. clearing the search brings the whole list back');

	console.log('\n=== 3. import = embed + pin ===');
	h.check(Object.keys(await library(A.page)).length === 0, '3. premise: the scene holds no library module yet');
	await A.page.locator('aside [data-palette="library:std/scale"]').click();
	await h.eventually(() => instances(A.page), (n) => n.length === 1, '3. one library node is in the scene graph', 20000);
	const [n1] = await instances(A.page);
	const lib1 = await library(A.page);
	h.check(n1.type === 'script' && n1.use === 'std/scale@1.0.0' && !n1.hasCode, '3. it is an instance: it names std/scale@1.0.0 and holds no code');
	h.check(Object.keys(lib1).join() === 'std/scale@1.0.0' && lib1['std/scale@1.0.0'].code === V1 && lib1['std/scale@1.0.0'].hash === n1.hash, '3. the scene embeds the module text once and the node pins its hash');
	h.check(JSON.stringify(n1.sockets) === JSON.stringify({ in: ['a'], out: ['out'] }), '3. its sockets are the module\'s, by id');
	await A.page.evaluate((id) => window.__tp.test.v1.nodesHandler.setNodeData(id, { values: { a: 5 }, params: { gain: 4 } }, 'scene'), n1.id);
	await h.eventually(() => value(A.page, n1.id), (v) => v === 20, '3. it runs: 5 * 4 = 20', 30000);
	await A.page.locator('aside [data-palette="library:std/scale"]').click();
	await h.eventually(() => instances(A.page), (n) => n.length === 2, '3. a second node from the same module');
	h.check(Object.keys(await library(A.page)).length === 1, '3. the module is still embedded once');

	console.log('\n=== 4. a second person ===');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	const dA = await digest(A.page);
	await h.eventually(() => digest(B.page), (d) => d === dA && d !== '', '4. the joiner holds the same library digest', 60000);
	await h.eventually(() => value(B.page, n1.id), (v) => v === 20, '4. and reads the same value: 20', 30000);
	await ship(A.page, 'std/half@1.0.0', HALF, 'half');
	await h.eventually(() => palette(A.page), (p) => p.some((x) => x.type === 'library:std/half'), '4. a module shipped later joins the palette');
	await A.page.locator('aside [data-palette="library:std/half"]').click();
	await h.eventually(() => instances(B.page), (n) => n.some((x) => x.use === 'std/half@1.0.0'), '4. a node imported while B is here arrives on B', 20000);
	const half = (await instances(A.page)).find((x) => x.use === 'std/half@1.0.0');
	await h.eventually(() => library(B.page), (l) => !!l['std/half@1.0.0'], '4. with its module text', 30000);
	await h.eventually(async () => [await value(A.page, half.id), await value(B.page, half.id), await scriptError(B.page, half.id)], (r) => r[0] === 1 && r[1] === 1 && r[2] === '', '4. and runs on both (2 / 2 = 1), B from the scene\'s text', 30000);

	console.log('\n=== 5. a newer version is offered, never applied on its own ===');
	h.check((await updateRows(A.page)).length === 0, '5. premise: nothing to update');
	await ship(A.page, 'std/scale@1.1.0', V2, 'v2');
	await h.eventually(() => updateRows(A.page), (r) => r.length === 1, '5. one update row appears', 20000);
	const row = (await updateRows(A.page))[0];
	h.check(/Scale: 1\.0\.0 here, 1\.1\.0 available/.test(row) && /Update/.test(row), '5. it reads "Scale: 1.0.0 here, 1.1.0 available" with an Update button: ' + row);
	await A.page.waitForTimeout(1500);
	const still = await instances(A.page);
	h.check(still.filter((x) => x.use === 'std/scale@1.0.0').length === 2 && (await value(A.page, n1.id)) === 20, '5. both nodes still pin 1.0.0 and the value is still 20');
	h.check((await palette(A.page)).find((x) => x.type === 'library:std/scale').text.includes('1.1.0'), '5. the palette entry is the new version (a new node would get 1.1.0)');

	console.log('\n=== 6. Update ===');
	const undoBefore = await A.page.evaluate(() => { let s; window.__tp.test.v1.history.undoStack.subscribe((x) => (s = x))(); return s.length; });
	await A.page.locator('aside .library-update button').click();
	await h.eventually(() => instances(A.page), (n) => n.filter((x) => x.use === 'std/scale@1.1.0').length === 2, '6. both instances pin 1.1.0', 20000);
	const up = (await instances(A.page)).find((x) => x.id === n1.id);
	h.check(JSON.stringify(up.params) === JSON.stringify({ factor: 4 }) && up.values.a === 5, '6. the upgrade step renamed the param (gain 4 is factor 4), the value by socket id is kept: ' + JSON.stringify(up.params));
	await h.eventually(() => value(A.page, n1.id), (v) => v === 21, '6. the new code runs here: 5 * 4 + 1 = 21', 20000);
	await h.eventually(() => value(B.page, n1.id), (v) => v === 21, '6. and on B, whose app does not ship 1.1.0 (it runs the scene\'s text): 21', 30000);
	h.check((await scriptError(B.page, n1.id)) === '', '6. B shows no error on the node');
	h.check((await updateRows(A.page)).length === 0, '6. the update row is gone');
	const libA = await library(A.page);
	h.check(!!libA['std/scale@1.0.0'] && !!libA['std/scale@1.1.0'], '6. the old module text stays in the scene\'s library while undo can need it');
	const undoAfter = await A.page.evaluate(() => { let s; window.__tp.test.v1.history.undoStack.subscribe((x) => (s = x))(); return s.length; });
	h.check(undoAfter === undoBefore + 1, '6. it is ONE undo entry for both nodes (' + undoBefore + ' -> ' + undoAfter + ')');

	console.log('\n=== 7. undo and redo ===');
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => instances(A.page), (n) => n.filter((x) => x.use === 'std/scale@1.0.0').length === 2, '7. undo: both pin 1.0.0 again');
	h.check(JSON.stringify((await instances(A.page)).find((x) => x.id === n1.id).params) === JSON.stringify({ gain: 4 }), '7. with the old param name');
	await h.eventually(async () => [await value(A.page, n1.id), await value(B.page, n1.id)], (r) => r[0] === 20 && r[1] === 20, '7. 20 again on both', 30000);
	await h.eventually(() => updateRows(A.page), (r) => r.length === 1, '7. the update is offered again');
	await A.page.evaluate(() => window.__tp.test.v1.history.redo());
	await h.eventually(async () => [await value(A.page, n1.id), await value(B.page, n1.id)], (r) => r[0] === 21 && r[1] === 21, '7. redo: 21 on both', 30000);

	console.log('\n=== 8. offline ===');
	await A.page.context().setOffline(true);
	const offline = await search(A.page, 'half');
	h.check(offline[0]?.type === 'library:std/half', '8. the library still lists and searches with the network off');
	const count = (await instances(A.page)).length;
	await A.page.locator('aside [data-palette="library:std/half"]').click();
	await h.eventually(() => instances(A.page), (n) => n.length === count + 1, '8. and a library node can still be added');
	await A.page.context().setOffline(false);

	for (const [name, P] of [['A', A], ['B', B]]) h.check(h.pageErrors(P).length === 0, 'no page errors on ' + name + ': ' + h.pageErrors(P).slice(0, 2).join(' | '));
	await h.finish(browser);
});
