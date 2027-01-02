// TEMP-01: the authoring builders write LIBRARY nodes. A def places a standard-library node with
// L() (a library id, params, input values), the scene's own code node with C(), a built-in core
// node with N(). The runner (scripts/author-templates.cjs) imports each module through the app,
// so the authored file embeds the text once and every instance pins its hash.
//   1  a def with L, C, N and one old value node authors; the runner reports what it placed
//   2  the file's nodeLibrary holds exactly the modules in use; instances hold no code
//   3  no old value node is left: the one in the def became an instance (CONV-01)
//   4  loaded back, every node reads its value; the instances run natively
//   5  a wrong param, an unknown library id and a wire to a socket the module does not have
//      stop the authoring with a line that names the node
//
// Run: APP_URL=https://theprototype.app:8601/ npm run e2e -- author-library
const h = require('./helpers.cjs');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { graphBuilder } = require('../../scripts/templates/_builders.cjs');

const SLUG = 'author-library-test';
const OWN = `export default node({
	name: "Double",
	doc: "Twice x.",
	inputs: {
		x: { id: "x", type: "number", value: 0 }
	},
	outputs: {
		out: { id: "out", type: "number" }
	},
	eval(inputs) {
		return { out: inputs.x * 2 };
	}
});
`;

/** @param {(g: ReturnType<typeof graphBuilder>) => void} [more] */
function def(more) {
	const g = graphBuilder({ legacyValueNodes: true }); // row 3 needs one old value node in the def
	g.N('n5', 'number', 'Five', 0, 0, { value: 5 });
	g.N('n2', 'number', 'Two', 0, 140, { value: 2 });
	g.L('mul', 'std/math', 'Five times two', 300, 0, { params: { op: 'mul' } });
	g.E('n5', 'mul', 'a');
	g.E('n2', 'mul', 'b');
	g.L('sum', 'std/math', 'Forty plus two', 300, 140, { values: { a: 40, b: 2 } });
	g.L('gt', 'std/compare@1.0.0', 'Five above two', 300, 280, { params: { op: 'gt' } });
	g.E('n5', 'gt', 'a');
	g.E('n2', 'gt', 'b');
	g.L('map', 'std/maprange', 'To 100..200', 300, 420, { params: { inMin: 0, inMax: 10, outMin: 100, outMax: 200 } });
	g.E('n5', 'map', 'a');
	g.N('old', 'math', 'Five minus two', 300, 560, { op: 'sub', a: 0, b: 0 });
	g.E('n5', 'old', 'a');
	g.E('n2', 'old', 'b');
	g.C('own', OWN, 300, 700);
	g.E('n5', 'own', 'x');
	more?.(g);
	return {
		kind: 'template',
		slug: SLUG,
		title: 'Author library test',
		description: 'library nodes from the builders',
		license: 'CC0-1.0',
		author: 'theprototype',
		objects: [{ type: 'box', name: 'Floor', color: 0x808890, size: [6, 0.2, 6], pos: [0, -0.1, 0] }],
		graphs: { scene: g.done() }
	};
}

/** Author `d` through the real script. @param {any} d @param {string} tag */
function author(d, tag) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'author-library-' + tag + '-'));
	const file = path.join(dir, 'def.json');
	fs.writeFileSync(file, JSON.stringify(d));
	const out = path.join(dir, 'out');
	const run = spawnSync('node', [path.join(__dirname, '../../scripts/author-templates.cjs'), '--def', file, '--only', SLUG, '--out', out], {
		env: { ...process.env, APP_URL: h.URL },
		encoding: 'utf8',
		timeout: 240000
	});
	const log = (run.stdout ?? '') + (run.stderr ?? '');
	const scene = ['templates', 'examples', 'games'].map((s) => path.join(out, s, SLUG, 'scene.tpscene')).find((f) => fs.existsSync(f));
	return { rc: run.status, log, scene: scene ? fs.readFileSync(scene) : null };
}
/** the lines of a run worth showing @param {string} log */
const said = (log) => log.split('\n').filter((l) => /\[library\]|Error|FATAL|PAGEERROR/.test(l)).map((l) => l.trim().slice(0, 260));

h.run(async () => {
	console.log('\n=== 1. a def with L, C, N and one old value node authors ===');
	const made = author(def(), 'ok');
	console.log(said(made.log).join('\n'));
	h.check(made.rc === 0 && !!made.scene && made.scene.length > 1000, '1. the def authored a .tpscene (rc ' + made.rc + ', ' + (made.scene?.length ?? 0) + ' B)');
	const report = /\[library\] author-library-test: (\{.*\})/.exec(made.log);
	const told = report ? JSON.parse(report[1]) : null;
	const MODULES = ['std/compare@1.0.0', 'std/maprange@1.0.0', 'std/math@1.0.0'];
	h.check(told?.placed === 4 && told?.converted === 1 && JSON.stringify(told?.modules) === JSON.stringify(MODULES), '1. the runner says what it did: 4 placed, 1 converted, 3 modules (' + (report?.[1] ?? 'no line') + ')');
	if (!made.scene) throw new Error('nothing authored: ' + said(made.log).join(' | '));

	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await page.waitForFunction(() => !!window.__tp?.test.v1?.sessions && !!window.__tp?.test.v1?.nodeLibrary, null, { timeout: 30000 });
	const file = await page.evaluate(async (b64) => {
		const s = window.__tp.test.v1;
		const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
		const payload = await s.sessions.readSessionZip(bin.buffer);
		if (!payload) return null;
		const nodes = Object.values(payload.graphs ?? {}).flatMap((g) => /** @type {any} */ (g).nodes ?? []);
		const lib = payload.nodeLibrary ?? {};
		const out = { keys: Object.keys(lib), hashes: Object.fromEntries(Object.entries(lib).map(([k, v]) => [k, /** @type {any} */ (v).hash])), nodes: JSON.parse(JSON.stringify(nodes)) };
		await s.sessions.applySession(payload, { backup: false, replicate: false });
		return out;
	}, made.scene.toString('base64'));
	h.check(!!file, '1. the authored file loads through readSessionZip + applySession');
	if (!file) throw new Error('the authored file did not read');

	console.log('\n=== 2. the file embeds the modules in use, once; instances hold no code ===');
	const byId = Object.fromEntries(file.nodes.map((n) => [n.id, n]));
	h.check(JSON.stringify(file.keys) === JSON.stringify(MODULES), '2. nodeLibrary holds exactly the three modules in use, sorted: ' + file.keys.join(' '));
	const instances = ['mul', 'sum', 'gt', 'map', 'old'];
	h.check(instances.every((id) => byId[id]?.type === 'script' && /@1\.0\.0$/.test(byId[id].data.use) && byId[id].data.hash === file.hashes[byId[id].data.use] && byId[id].data.code === undefined), '2. five instances: a versioned `use`, the hash of the embedded text, no code');
	h.check(byId.mul.data.params.op === 'mul' && byId.sum.data.values.a === 40 && byId.sum.data.values.b === 2 && byId.map.data.params.outMax === 200, '2. params by name and values by socket id are in the instances');
	h.check(JSON.stringify(byId.gt.data.sockets) === JSON.stringify({ in: ['a', 'b'], out: ['out'] }) && byId.mul.data.label === 'Five times two', '2. the live sockets are the module\'s, the label is the def\'s');
	h.check(byId.own?.type === 'script' && !byId.own.data.use && /^export default node\(/.test(byId.own.data.code), '2. the own code node keeps its module text and pins nothing');

	console.log('\n=== 3. no old value node is left ===');
	const OLD = ['math', 'compare', 'gate', 'select', 'maprange', 'random'];
	h.check(file.nodes.every((n) => !OLD.includes(n.type)), '3. zero nodes of the six old value types in the file');
	h.check(byId.old.data.use === 'std/math@1.0.0' && byId.old.data.convertedFrom?.type === 'math' && byId.old.data.params.op === 'sub', '3. the old Math node of the def is a std/math instance that says what it was');

	console.log('\n=== 4. loaded back, every node reads its value ===');
	const IDS = [...instances, 'own'];
	const values = () =>
		page.evaluate((ids) => {
			let v;
			window.__tp.test.v1.flowValues.subscribe((x) => (v = x))();
			/** @type {Record<string, any>} */ const out = {};
			for (const id of ids) {
				const r = v[id];
				out[id] = r && typeof r === 'object' && r.__handles ? r.__default : r;
			}
			return out;
		}, IDS);
	await h.eventually(values, (v) => v.mul === 10 && v.sum === 42 && v.gt === true && v.map === 150 && v.old === 3, '4. mul 10, sum 42, gt true, map 150, the converted node 3', 30000);
	await h.eventually(values, (v) => v.own === 10, '4. the own code node doubles five: 10', 30000);
	const native = await page.evaluate(() => {
		const t = window.__tp.test.v1;
		let graphs;
		t.flowGraphs.subscribe((g) => (graphs = g))();
		return (graphs.scene?.nodes ?? []).filter((n) => n.type === 'script' && t.nativeTable.resolveCodeNode(n.data).native).map((n) => n.id).sort();
	});
	h.check(JSON.stringify(native) === JSON.stringify([...instances].sort()), '4. the five instances run natively (their hashes are the app\'s): ' + native.join(' '));
	await h.finish(browser);

	console.log('\n=== 5. a wrong def stops the authoring and names the node ===');
	const BAD = [
		{ tag: 'param', more: (g) => g.L('bad', 'std/math', 'Bad', 600, 0, { params: { operation: 'mul' } }), want: /node bad \(std\/math\): no param "operation" \(params: op, extras\)/ },
		{ tag: 'id', more: (g) => g.L('bad', 'std/nothing', 'Bad', 600, 0), want: /node bad \(std\/nothing\): there is no such library node/ },
		{ tag: 'wire', more: (g) => (g.L('bad', 'std/compare', 'Bad', 600, 0), g.E('n5', 'bad', 'value')), want: /std\/compare has no live input "value" \(a, b\)/ }
	];
	for (const bad of BAD) {
		const run = author(def(/** @type {any} */ (bad.more)), bad.tag);
		const line = said(run.log).find((l) => bad.want.test(l)) ?? '';
		h.check(run.rc !== 0 && !run.scene && !!line, '5. ' + bad.tag + ': no file, and the run says: ' + (line || said(run.log).join(' | ') || 'nothing').slice(0, 200));
	}
});
