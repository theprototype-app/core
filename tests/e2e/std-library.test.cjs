// LIB-02: the standard library v1 in the running app. Six instances (std/math, std/compare,
// std/gate, std/select, std/maprange, std/random at 1.0.0) beside the built-in node each stands
// for, fed by the same wires.
//   1  the app ships the six modules; an instance without its entry in the scene does not run
//   2  with the entries in the scene every instance reads what its built-in reads, natively
//   3  the save embeds exactly the modules in use; the instances hold no code
//   4  a joiner gets the map; a peer whose app does NOT know the hashes runs the same text in the
//      sandbox guest and reads the same values (two builds, one scene)
//   5  the save reloads into an empty scene and runs natively again
const h = require('./helpers.cjs');

const TYPES = ['math', 'compare', 'gate', 'select', 'maprange', 'random'];
/** TEMP-24: the shared game nodes ship beside the six; no built-in stands behind them */
const GAME = ['timer', 'pickup', 'tally', 'whentrue', 'objectives'];

/** one pair per row: the built-in `b-<key>` and the instance `i-<key>`, the same data and the same wires */
const PAIRS = [
	{ key: 'mul', type: 'math', data: { op: 'mul', a: 0, b: 0 }, wires: { a: 'n5', b: 'n2' }, want: 10 },
	{ key: 'fold', type: 'math', data: { op: 'add', a: 0, b: 0, sockets: 4 }, wires: { a: 'n5', b: 'n2', c: 'n5' }, want: 12 },
	{ key: 'sin', type: 'math', data: { op: 'sin', a: 0, b: 0 }, wires: { a: 'clock' }, want: null },
	{ key: 'pow', type: 'math', data: { op: 'pow', a: 0, b: 0.5 }, wires: { a: 'n2' }, want: Math.SQRT2 },
	{ key: 'gt', type: 'compare', data: { op: 'gt', a: 0, b: 0 }, wires: { a: 'n5', b: 'n2' }, want: true },
	{ key: 'xor', type: 'gate', data: { op: 'xor', a: false, b: false }, wires: { a: 'b-gt' }, want: true },
	{ key: 'pick', type: 'select', data: { index: 0, a: 11, b: 22, c: 33 }, wires: { index: 'n2' }, want: 33 },
	{ key: 'map', type: 'maprange', data: { inMin: 0, inMax: 10, outMin: 100, outMax: 200, clamp: true, a: 0 }, wires: { a: 'n5' }, want: 150 }
];
const IDS = [...PAIRS.flatMap((p) => ['b-' + p.key, 'i-' + p.key]), 'i-rnd'];

/** every value in ONE read of the store, so a pair is compared at the same tick */
const values = (page) =>
	page.evaluate((ids) => {
		let v;
		window.__tp.test.v1.flowValues.subscribe((x) => (v = x))();
		const out = {};
		for (const id of ids) {
			const r = v[id];
			out[id] = r && typeof r === 'object' && r.__handles ? r.__default : r;
		}
		return out;
	}, IDS);
const scriptError = (page, id) => page.evaluate((id) => { let v; window.__tp.test.v1.scriptErrors.subscribe((x) => (v = x))(); return v[id] ?? ''; }, id);
const digest = (page) => page.evaluate(() => window.__tp.test.v1.nodesHandler.myLibraryDigest());
/** which of the instances the page evaluates natively (resolved the way the runtime resolves them) */
const nativeIds = (page) =>
	page.evaluate(() => {
		const t = window.__tp.test.v1;
		let graphs;
		t.flowGraphs.subscribe((g) => (graphs = g))();
		return (graphs.scene?.nodes ?? []).filter((n) => n.type === 'script' && t.nativeTable.resolveCodeNode(n.data).native).map((n) => n.id).sort();
	});
const INSTANCES = [...PAIRS.map((p) => 'i-' + p.key), 'i-rnd'].sort();

/** a pair agrees: the same value; sin and pow may differ in the last digit when one side is the guest */
const agree = (v, loose) =>
	PAIRS.every((p) => {
		const b = v['b-' + p.key];
		const i = v['i-' + p.key];
		if (b === undefined || i === undefined) return false;
		if (p.want !== null && b !== p.want && !(p.key === 'pow' && Math.abs(b - p.want) < 1e-12)) return false;
		return b === i || (loose && (p.key === 'sin' || p.key === 'pow') && Math.abs(b - i) <= 1e-12);
	});
const show = (v) => PAIRS.map((p) => `${p.key} ${v['b-' + p.key]}/${v['i-' + p.key]}`).join(', ');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');

	console.log('\n=== 1. the app ships six modules; an instance needs its entry in the scene ===');
	const shipped = await A.page.evaluate(() => {
		const t = window.__tp.test.v1.nativeTable;
		const lib = t.stdLibrary();
		return { version: t.STD_VERSION, types: [...t.STD_TYPES], uses: Object.keys(lib), hashes: Object.values(lib).map((e) => e.hash), native: t.nativeEntries().map((e) => e.hash) };
	});
	h.check(shipped.version === '1.0.0' && JSON.stringify(shipped.types) === JSON.stringify(TYPES), '1. STD_VERSION 1.0.0 and the six types: ' + shipped.types.join(' '));
	h.check(JSON.stringify(shipped.uses) === JSON.stringify([...TYPES, ...GAME].map((t) => `std/${t}@1.0.0`)), '1. named std/<old type name>@1.0.0, then the five game nodes: ' + shipped.uses.slice(6).join(' '));
	h.check(shipped.hashes.length === 11 && shipped.hashes.every((x) => /^sha256-[\w-]{43}$/.test(x) && shipped.native.includes(x)), '1. each hash is in the native table');

	const doc = await A.page.evaluate(
		({ PAIRS }) => {
			const t = window.__tp.test.v1.nativeTable;
			const node = (id, type, x, y, data = {}) => ({ id, type, position: { x, y }, data: { type, label: id, ...data }, class: 'w-[150px]' });
			const edge = (s, tgt, th) => ({ id: 'e-' + s + '-' + tgt + '-' + th, source: s, target: tgt, targetHandle: th });
			const nodes = [node('n5', 'number', 0, 0, { value: 5 }), node('n2', 'number', 0, 120, { value: 2 }), node('clock', 'time', 0, 240, {})];
			const edges = [];
			PAIRS.forEach((p, k) => {
				const wired = new Set(Object.keys(p.wires));
				nodes.push(node('b-' + p.key, p.type, 300, k * 140, p.data));
				nodes.push(node('i-' + p.key, 'script', 600, k * 140, t.stdInstance(p.type, p.data, wired)));
				for (const [handle, source] of Object.entries(p.wires)) edges.push(edge(source, 'b-' + p.key, handle), edge(source, 'i-' + p.key, handle));
			});
			nodes.push(node('i-rnd', 'script', 600, PAIRS.length * 140, t.stdInstance('random', { min: 1, max: 1000, integer: true, seed: 0 }, new Set(['seed']))));
			edges.push(edge('n5', 'i-rnd', 'seed'));
			// a consumer, so the instance is pulled (and can say why it does not run) before its entry is in the scene
			nodes.push(node('k-mul', 'math', 900, 0, { op: 'add', a: 0, b: 0 }));
			edges.push(edge('i-mul', 'k-mul', 'a'));
			return { scene: { nodes, edges } };
		},
		{ PAIRS }
	);
	h.check(doc.scene.nodes.filter((n) => n.type === 'script').every((n) => n.data.use && n.data.hash && n.data.code === undefined), '1. nine instances built by stdInstance: use + hash, no code');
	await A.page.evaluate((doc) => window.__tp.test.v1.restoreGraphs(JSON.parse(JSON.stringify(doc))), doc);
	await h.eventually(() => values(A.page), (v) => v['b-mul'] === 10 && v['b-map'] === 150, '1. the built-ins run: mul 10, map 150', 30000);
	await h.eventually(() => scriptError(A.page, 'i-mul'), (e) => /is not in this scene/.test(e), '1. premise: without its entry in the scene an instance does not run, and its card says so', 20000);
	h.check((await values(A.page))['i-mul'] === undefined, '1. it has no value (the app did not swap its own copy in)');

	console.log('\n=== 2. with the entries in the scene every instance reads what its built-in reads ===');
	// only the six this scene uses: a save and a snapshot carry the entries in use, so an unused one
	// (a game node) on A alone would make the two digests differ
	await A.page.evaluate((uses) => {
		const lib = window.__tp.test.v1.nativeTable.stdLibrary();
		window.__tp.test.v1.nodeLibrary.addToNodeLibrary(Object.fromEntries(uses.map((u) => [u, lib[u]])));
	}, TYPES.map((t) => `std/${t}@1.0.0`));
	await h.eventually(() => values(A.page), (v) => agree(v, false), '2. eight pairs agree exactly (mul 10, fold 12, sin(time), pow, gt, xor, pick 33, map 150)', 30000);
	let sinMoves = [];
	for (let k = 0; k < 6; k++) {
		const v = await values(A.page);
		h.check(agree(v, false), `2. read ${k + 1}: built-in / instance: ${show(v)}`);
		sinMoves.push(v['i-sin']);
		await A.page.waitForTimeout(300);
	}
	h.check(new Set(sinMoves).size >= 3, '2. the sin pair follows the clock (' + new Set(sinMoves).size + ' values in 6 reads)');
	const rndA = (await values(A.page))['i-rnd'];
	h.check(Number.isInteger(rndA) && rndA >= 1 && rndA < 1000, '2. std/random rolls a whole number in range: ' + rndA);
	h.check(JSON.stringify(await nativeIds(A.page)) === JSON.stringify(INSTANCES), '2. all nine instances are evaluated natively');
	for (const id of INSTANCES) h.check((await scriptError(A.page, id)) === '', '2. no error on ' + id);

	console.log('\n=== 3. the save embeds the modules in use ===');
	const payload = await A.page.evaluate(() => window.__tp.test.v1.sessions.buildSessionPayload('std-library', { thumbnail: false }));
	h.check(JSON.stringify(Object.keys(payload.nodeLibrary)) === JSON.stringify(TYPES.map((t) => `std/${t}@1.0.0`).sort()), '3. save.nodeLibrary holds the six, sorted: ' + Object.keys(payload.nodeLibrary).join(' '));
	h.check(Object.values(payload.nodeLibrary).every((e) => shipped.hashes.includes(e.hash) && /^export default node\(\{\n\tlib: "std\//.test(e.code)), '3. each with its text and the shipped hash');
	const size = JSON.stringify(payload.nodeLibrary).length;
	h.check(size < 9000, '3. the whole library in a save: ' + size + ' bytes');
	h.check(payload.graphs.scene.nodes.filter((n) => n.type === 'script').every((n) => n.data.code === undefined && n.data.use), '3. the saved instances hold no code');

	console.log('\n=== 4. a joiner; then a peer whose app does not know the hashes ===');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	const dA = await digest(A.page);
	await h.eventually(() => digest(B.page), (d) => d === dA && d !== '', '4. the joiner holds the same libraryDigest after the snapshot', 60000);
	await h.eventually(() => values(B.page), (v) => agree(v, false), '4. the joiner: eight pairs agree exactly', 30000);
	h.check(JSON.stringify(await nativeIds(B.page)) === JSON.stringify(INSTANCES), '4. premise: the joiner evaluates them natively too');
	h.check((await values(B.page))['i-rnd'] === rndA, '4. std/random reads the same number on the joiner: ' + rndA);
	// B becomes "another build": its table forgets the six hashes; a new map revision resolves the nodes again
	await B.page.evaluate(() => {
		const t = window.__tp.test.v1;
		for (const e of t.nativeTable.nativeEntries()) t.nativeTable.forgetNative(e.hash);
		const lib = t.nodeLibrary.getNodeLibrary();
		t.nodeLibrary.setNodeLibrary({});
		t.nodeLibrary.setNodeLibrary(lib);
	});
	await h.eventually(() => nativeIds(B.page), (ids) => ids.length === 0, '4. B evaluates none of them natively now (the sandbox guest runs the scene\'s text)', 20000);
	await h.eventually(() => values(B.page), (v) => agree(v, true), '4. on B the guest reads what the built-ins read (sin, pow to the last digit or one off)', 30000);
	for (let k = 0; k < 4; k++) {
		const v = await values(B.page);
		h.check(agree(v, true), `4. guest read ${k + 1}: ${show(v)}`);
		await B.page.waitForTimeout(300);
	}
	const exact = PAIRS.filter((p) => p.key !== 'sin' && p.key !== 'pow');
	const vB = await values(B.page);
	const vA = await values(A.page);
	h.check(exact.every((p) => vA['i-' + p.key] === vB['i-' + p.key]) && vA['i-rnd'] === vB['i-rnd'], '4. native on A and guest on B read the same: mul, fold, gt, xor, pick, map and the random number ' + vB['i-rnd']);
	h.check((await digest(B.page)) === dA, '4. the digest is unchanged: both run the same text');
	for (const id of INSTANCES) h.check((await scriptError(B.page, id)) === '', '4. no error on B for ' + id);

	console.log('\n=== 5. the save reloads into an empty scene ===');
	const C = await h.setupPage(browser, 'C');
	h.check((await digest(C.page)) === '', '5. premise: a fresh page has no library map');
	await C.page.evaluate((p) => window.__tp.test.v1.sessions.applySession(p), payload);
	await h.eventually(() => digest(C.page), (d) => d === dA, '5. the loaded scene has the same digest', 30000);
	await h.eventually(() => values(C.page), (v) => agree(v, false), '5. eight pairs agree exactly after the reload', 30000);
	h.check((await values(C.page))['i-rnd'] === rndA, '5. std/random reads the same number after the reload: ' + rndA);
	// CONV-01: the load made the eight built-ins instances too, so every pair is native on C
	const allNative = [...INSTANCES, ...PAIRS.map((p) => 'b-' + p.key), 'k-mul'].sort(); // k-mul: the consumer Math is in the save and converts too
	// the native table fills as each instance is first evaluated: wait for it, and say what is missing when it does not
	await h.eventually(() => nativeIds(C.page), (ids) => JSON.stringify(ids) === JSON.stringify(allNative), '5. evaluated natively again, the converted built-ins and the consumer as well (' + allNative.length + ')', 20000);
	{ const got = await nativeIds(C.page); if (JSON.stringify(got) !== JSON.stringify(allNative)) console.log('   not native on C: ' + allNative.filter((id) => !got.includes(id)).join(', ')); }

	for (const [name, P] of [['A', A], ['B', B], ['C', C]]) h.check(h.pageErrors(P).length === 0, 'no page errors on ' + name + ': ' + h.pageErrors(P).slice(0, 2).join(' | '));
	await h.finish(browser);
});
