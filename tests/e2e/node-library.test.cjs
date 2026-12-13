// LIB-01 (a) + (b): library node instances between two peers and across a save.
//   1  a scene with a library INSTANCE (data.use + data.hash, no code) and an own node({...}) code node
//      runs on the host: values by socket id, the code reads names
//   2  the save holds `nodeLibrary` (sorted, only the module in use, once); the instance holds no code
//   3  a joiner gets the map with the scene snapshot (the handshake carries libraryDigest): same digest,
//      same value on both pages
//   4  a peer that lost the map hears a differing digest and pulls it again
//   5  a hash mismatch: the node does not run and says why; it is never silently replaced
//   6  the save, reloaded into an empty scene, runs the pinned text again
//   7  native by hash: a pinned hash the app knows is evaluated natively, with the same value
// Run: e2e-slot --remote-only --dev <tree> <port> -- node tests/e2e/node-library.test.cjs
const crypto = require('crypto');
const h = require('./helpers.cjs');

const MODULE = [
	'export default node({',
	'\tlib: "std/scale",',
	'\tversion: "1.0.0",',
	'\tname: "Scale",',
	'\tinputs: {',
	'\t\tspeed: { id: "a", type: "number", value: 2 }',
	'\t},',
	'\toutputs: {',
	'\t\tresult: { id: "out", type: "number" }',
	'\t},',
	'\tparams: { gain: 3 },',
	'\teval(inputs, params) {',
	'\t\treturn { result: inputs.speed * params.gain };',
	'\t}',
	'});',
	''
].join('\n');
const HASH = 'sha256-' + crypto.createHash('sha256').update(MODULE, 'utf8').digest('base64url');
const USE = 'std/scale@1.0.0';
const LIB = { [USE]: { code: MODULE, hash: HASH } };
const OWN = 'export default node({\n\tinputs: { pace: { id: "a", type: "number", value: 0 } },\n\toutputs: { doubled: { id: "out", type: "number" } },\n\teval(inputs) {\n\t\treturn { doubled: inputs.pace * 2 + 1 };\n\t}\n});\n';

const N = (id, type, x, y, data = {}) => ({ id, type, position: { x, y }, data: { type, label: id, ...data }, class: 'w-[150px]' });
const E = (s, t, th, sh) => ({ id: 'e-' + s + '-' + t, source: s, target: t, ...(th ? { targetHandle: th } : {}), ...(sh ? { sourceHandle: sh } : {}) });
const DOC = {
	scene: {
		nodes: [
			N('n1', 'number', 0, 0, { value: 5 }),
			N('li', 'script', 280, 0, { use: USE, hash: HASH, params: {}, values: {}, sockets: { in: ['a'], out: ['out'] } }),
			N('om', 'script', 280, 200, { code: OWN }),
			N('kli', 'math', 560, 0, { op: 'add', a: 0, b: 0 }),
			N('kom', 'math', 560, 200, { op: 'add', a: 0, b: 0 })
		],
		edges: [E('n1', 'li', 'a'), E('n1', 'om', 'a'), E('li', 'kli', 'a', 'out'), E('om', 'kom', 'a', 'out')]
	}
};
const value = (page, id) =>
	page.evaluate((id) => {
		let v;
		window.__tp.test.v1.flowValues.subscribe((x) => (v = x))();
		const r = v[id];
		return r && typeof r === 'object' && r.__handles ? r.__default : r;
	}, id);
const both = async (A, B, id) => { const [a, b] = await Promise.all([value(A.page, id), value(B.page, id)]); return { a, b }; };
const digest = (page) => page.evaluate(() => window.__tp.test.v1.nodesHandler.myLibraryDigest());
const scriptError = (page, id) => page.evaluate((id) => { let v; window.__tp.test.v1.scriptErrors.subscribe((x) => (v = x))(); return v[id] ?? ''; }, id);
const setLib = (page, lib) => page.evaluate((lib) => window.__tp.test.v1.nodeLibrary.setNodeLibrary(lib), lib);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');

	console.log('\n=== 1. an instance and an own node({...}) node run on the host ===');
	await setLib(A.page, LIB);
	await A.page.evaluate((doc) => window.__tp.test.v1.restoreGraphs(JSON.parse(JSON.stringify(doc))), DOC);
	await h.eventually(() => value(A.page, 'li'), (v) => v === 15, '1. the instance runs its pinned module: 5 * 3 = 15 (the wire lands on socket id a, the code reads inputs.speed)', 30000);
	await h.eventually(() => value(A.page, 'kli'), (v) => v === 15, '1. its consumer reads 15 through the out handle');
	await h.eventually(() => value(A.page, 'om'), (v) => v === 11, '1. the own node({...}) node runs: 5 * 2 + 1 = 11');
	h.check((await scriptError(A.page, 'li')) === '' && (await scriptError(A.page, 'om')) === '', '1. neither node shows an error');

	console.log('\n=== 2. the save holds nodeLibrary; the instance holds no code ===');
	const payload = await A.page.evaluate(() => window.__tp.test.v1.sessions.buildSessionPayload('lib-shape', { thumbnail: false }));
	h.check(JSON.stringify(payload.nodeLibrary) === JSON.stringify(LIB), '2. save.nodeLibrary = { "std/scale@1.0.0": { code, hash } }, nothing else');
	const saved = payload.graphs.scene.nodes.find((n) => n.id === 'li');
	h.check(saved?.data?.use === USE && saved.data.hash === HASH && saved.data.code === undefined, '2. the saved instance has use + hash and no code');
	await setLib(A.page, { ...LIB, 'std/unused@1.0.0': { code: 'x\n', hash: 'sha256-x' } });
	const pruned = await A.page.evaluate(() => window.__tp.test.v1.sessions.buildSessionPayload('lib-shape', { thumbnail: false }).nodeLibrary);
	h.check(JSON.stringify(Object.keys(pruned)) === JSON.stringify([USE]), '2. a module no instance pins is not written');
	await setLib(A.page, LIB);

	console.log('\n=== 3. a joiner gets the map with the snapshot ===');
	const B = await h.setupPage(browser, 'B');
	h.check((await digest(B.page)) === '', '3. premise: the joiner has no library map before it joins');
	await h.connect(B, A);
	const dA = await digest(A.page);
	h.check(/^sha256-[\w-]{43}$/.test(dA), '3. the host has a libraryDigest: ' + dA.slice(0, 18));
	await h.eventually(() => digest(B.page), (d) => d === dA, '3. the joiner holds the same digest after the snapshot', 60000);
	await h.eventually(() => both(A, B, 'li'), (s) => s.a === 15 && s.b === 15, '3. the instance reads 15 on both pages', 30000);
	await h.eventually(() => both(A, B, 'kom'), (s) => s.a === 11 && s.b === 11, '3. the own code node\'s consumer reads 11 on both pages');
	const heard = await B.page.evaluate((id) => window.__tp.test.v1.nodesHandler.libraryDigestDebug().peers[id], A.id);
	h.check(heard === dA, '3. the joiner heard the host\'s digest in the handshake or a nodesync');

	console.log('\n=== 4. a peer that lost the map pulls it again ===');
	await setLib(B.page, {});
	await h.eventually(() => value(B.page, 'li'), (v) => v === undefined, '4. premise: without the map the instance has no value on B');
	h.check(/is not in this scene/.test(await scriptError(B.page, 'li')), '4. and its card says the library code is not in this scene');
	await h.eventually(() => digest(B.page), (d) => d === dA, '4. B hears a differing digest and holds the map again', 60000);
	await h.eventually(() => value(B.page, 'li'), (v) => v === 15, '4. the instance runs again on B: 15', 20000);
	await h.eventually(() => scriptError(B.page, 'li'), (e) => e === '', '4. its error is gone');

	console.log('\n=== 5. a hash mismatch does not run and is not replaced ===');
	await setLib(B.page, { [USE]: { code: MODULE.replace('params.gain', '1000'), hash: HASH } });
	await h.eventually(() => value(B.page, 'li'), (v) => v === undefined, '5. the changed text does not run on B (not 5000, not 15)');
	await h.eventually(() => scriptError(B.page, 'li'), (e) => /changed outside the app/.test(e), '5. the card says why');
	await B.page.waitForTimeout(12000);
	h.check((await value(B.page, 'li')) === undefined, '5. 12 s later it still does not run: nothing swapped another text in');
	h.check((await value(A.page, 'li')) === 15, '5. the host is untouched: 15');
	h.check((await value(B.page, 'om')) === 11, '5. the rest of B\'s graph runs: the own code node reads 11');
	await setLib(B.page, LIB);
	await h.eventually(() => value(B.page, 'li'), (v) => v === 15, '5. with the true text back it runs: 15');

	console.log('\n=== 6. the save reloads into an empty scene ===');
	const C = await h.setupPage(browser, 'C');
	h.check((await digest(C.page)) === '', '6. premise: a fresh page has no library map');
	await C.page.evaluate((p) => window.__tp.test.v1.sessions.applySession(p), payload);
	// CONV-01: the load converts the built-in math consumers to instances of std/math, so the
	// map on C holds the pinned module (same hash) beside the standard one, and the digest moves
	const libC = () => C.page.evaluate(() => window.__tp.test.v1.nodeLibrary.getNodeLibrary());
	await h.eventually(libC, (l) => l[USE]?.hash === HASH && !!l['std/math@1.0.0'], '6. the loaded scene holds the pinned module at its hash, beside std/math for the converted consumers', 30000);
	h.check(JSON.stringify(Object.keys(await libC()).sort()) === JSON.stringify([USE, 'std/math@1.0.0'].sort()) && (await digest(C.page)) !== dA && (await digest(C.page)) !== '', '6. two modules, and the digest says so');
	await h.eventually(() => value(C.page, 'li'), (v) => v === 15, '6. the reloaded instance runs its pinned text: 15', 30000);
	await h.eventually(() => value(C.page, 'om'), (v) => v === 11, '6. and the own code node: 11');

	console.log('\n=== 7. native by hash ===');
	const reg = await C.page.evaluate(({ use, code }) => {
		window.__nativeCalls = 0;
		return window.__tp.test.v1.nativeTable.registerNative(use, code, (inputs, params) => { window.__nativeCalls++; return { result: inputs.speed * params.gain }; });
	}, { use: USE, code: MODULE });
	h.check(reg === HASH, '7. the table hashes the text it is given to the pinned hash');
	h.check((await C.page.evaluate(() => window.__nativeCalls)) === 0, '7. premise: the guest ran it so far (0 native calls)');
	const fullC = await libC();
	await setLib(C.page, { 'std/math@1.0.0': fullC['std/math@1.0.0'] });
	await setLib(C.page, fullC);
	await h.eventually(() => C.page.evaluate(() => window.__nativeCalls), (n) => n > 3, '7. the instance is now evaluated natively (calls counted in the page)', 20000);
	h.check((await value(C.page, 'li')) === 15 && (await value(C.page, 'kli')) === 15, '7. with the same value: 15');
	const before = await C.page.evaluate(() => window.__nativeCalls);
	await C.page.evaluate(({ use, code }) => window.__tp.test.v1.nodeLibrary.setNodeLibrary({ [use]: { code, hash: 'sha256-' + 'A'.repeat(43) } }), { use: USE, code: MODULE });
	await C.page.waitForTimeout(1500);
	const after = await C.page.evaluate(() => window.__nativeCalls);
	h.check(after - before <= 1 && (await value(C.page, 'li')) === undefined, '7. an entry whose stamp is not its text is refused, never run natively');

	for (const [name, P] of [['A', A], ['B', B], ['C', C]]) h.check(h.pageErrors(P).length === 0, 'no page errors on ' + name + ': ' + h.pageErrors(P).slice(0, 2).join(' | '));
	await h.finish(browser);
});
