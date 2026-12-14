// LIB-05: agents look in the library first, against the REAL standard library (the six std modules
// of LIB-02), through the agent package (`tools/agent/src/cli.js mcp <link>`); every result is read
// back on the HOST page. No test library is shipped: this is the app as people get it.
//   1  describe_node_types: the list names the six library ids and the rule; a search for each of the
//      six answers with its library node first and never with the old built-in beside it; a built-in
//      card names its library form
//   2  the library-value recipe, replayed as it is written (graph text, a library id as the type)
//   3  each of the six placed by its library id beside the built-in it stands for, same inputs: the
//      host reads the same value from both; a third Math input and a third Select slot join in (library only)
//   4  the scene embeds the six modules once each; the nodes hold a pin and no code
//   5  flat data (the built-in's way) is read; a wrong key and a wrong id are refused by name
//   6  library_update finds nothing to move (1.0.0 is the newest); history takes the last create back
// Not here (on paper, from the LIB-02 parity grid): -0 / NaN / an infinity never leave a number output of
// an instance, and sin / cos / pow may differ in the last digit between two builds.
// Run: e2e-slot --remote-only --dev <tree> <port> -- node tests/e2e/agent-std-library.test.cjs
const h = require('./helpers.cjs');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');

const BASE = h.URL.replace(/\/+$/, '');
const SIX = ['math', 'compare', 'gate', 'select', 'maprange', 'random'];
const short = (v) => JSON.stringify(v ?? null).slice(0, 320);
const said = (v) => [v?.error, ...(v?.errors ?? [])].filter(Boolean).join(' ');
const value = (page, id) =>
	page.evaluate((id) => {
		let v;
		window.__tp.test.v1.flowValues.subscribe((x) => (v = x))();
		const r = v[id];
		return r && typeof r === 'object' && r.__handles ? r.__default : r;
	}, id);
const nodes = (page, graph) =>
	page.evaluate((graph) => {
		let g;
		window.__tp.test.v1.flowGraphs.subscribe((x) => (g = x))();
		return (g[graph]?.nodes ?? []).map((n) => ({ id: n.id, type: n.type, use: n.data.use, hash: n.data.hash, params: n.data.params, values: n.data.values, hasCode: 'code' in n.data }));
	}, graph);
const library = (page) => page.evaluate(() => window.__tp.test.v1.nodeLibrary.getNodeLibrary());

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined && !st.loading, 'the agent joined the session');

		console.log('\n=== 1. describe_node_types: library first ===');
		const list = json(await call(B.client, 'describe_node_types', {}));
		// the shared game nodes (TEMP-24) are listed too: agent-shared-nodes.test.cjs holds them
		h.check(JSON.stringify((list.library ?? []).filter((x) => SIX.includes(x.replace('std/', ''))).sort()) === JSON.stringify(SIX.map((t) => 'std/' + t).sort()), '1. no arguments lists the six library ids: ' + short(list.library));
		h.check(/Library first/.test(list.library_rule ?? '') && /only when no result fits/.test(list.library_rule), '1. with the rule: search, place, write your own last');
		h.check((list.recipes ?? []).includes('library-value'), '1. and the library-value recipe');
		for (const t of SIX) {
			const r = json(await call(B.client, 'describe_node_types', { search: t === 'maprange' ? 'map range' : t })).results ?? [];
			h.check(r[0]?.type === 'std/' + t && r[0].library === 'std/' + t + '@1.0.0' && !r.some((x) => x.type === t), `1. search "${t}": std/${t} leads, the built-in ${t} is not offered: ` + short(r.map((x) => x.type)));
		}
		const words = { 'random number': 'std/random', remap: 'std/maprange', xor: 'std/gate', 'pick index': 'std/select', clamp: 'std/math' };
		for (const [q, want] of Object.entries(words)) {
			const r = json(await call(B.client, 'describe_node_types', { search: q })).results ?? [];
			h.check(r.some((x) => x.type === want) && !r.some((x) => SIX.includes(x.type)), `1. "${q}" finds ${want}: ` + short(r.map((x) => x.type)));
		}
		const mathCard = json(await call(B.client, 'describe_node_types', { search: 'math' })).results?.[0];
		h.check(mathCard?.inputs?.map((s) => s.name).join() === 'a,b,c,d,e,f,g,h' && mathCard.outputs?.[0]?.name === 'out' && mathCard.params?.some((p) => p.key === 'op' && p.default === 'add'), '1. the card has the sockets and params: ' + short(mathCard?.params));
		h.check(/create_flow_nodes/.test(mathCard?.create ?? '') && !mathCard.update, '1. it says how to place it and offers no update');
		const old = json(await call(B.client, 'describe_node_types', { types: ['math', 'latch'] }));
		h.check(old.types?.find((c) => c.type === 'math')?.library_form === 'std/math' && !('library_form' in (old.types?.find((c) => c.type === 'latch') ?? { library_form: 1 })), '1. the built-in Math card names std/math; Latch (built in) names none');
		const slider = json(await call(B.client, 'describe_node_types', { search: 'slider' }));
		h.check(slider.results?.[0]?.type === 'slider' && !slider.results[0].library, '1. a node the library does not hold answers as the built-in');

		console.log('\n=== 2. the library-value recipe, as written ===');
		const recipe = json(await call(B.client, 'describe_node_types', { recipe: 'library-value' }));
		const step = (recipe.steps ?? []).find((s) => /^create_flow_nodes <graph>: /.test(s)) ?? '';
		const text = step.replace(/^create_flow_nodes <graph>: /, '').replace(/ \(the library id is the type.*$/, '').split('; ').join('\n');
		h.check(/m = std\/maprange \{/.test(text) && /m\.out -> r\.speed/.test(text), '2. premise: the recipe gives graph lines with a library id: ' + short(text));
		const box = json(await call(B.client, 'create_objects', { objects: [{ type: 'box', name: 'Spinner', position: [0, 1, 0] }] }));
		const boxId = box.created?.[0]?.uuid ?? box.objects?.[0]?.uuid ?? box.uuids?.[0];
		h.check(typeof boxId === 'string', '2. premise: a box to spin: ' + short(box));
		const rec = json(await call(B.client, 'create_flow_nodes', { graph: boxId, text }));
		h.check(!rec.error && !rec.partial && rec.created?.length === 3 && rec.edges === 2, '2. the recipe text creates three nodes and two wires: ' + short(rec));
		const recM = rec.created?.find((c) => c.ref === 'm');
		h.check(recM?.library === 'std/maprange@1.0.0', '2. the answer names the library version it pinned');
		const hostM = (await nodes(A.page, boxId)).find((n) => n.id === recM?.id);
		h.check(hostM?.type === 'script' && hostM.use === 'std/maprange@1.0.0' && !hostM.hasCode && hostM.params.outMax === 3, '2. the host holds an instance with the recipe\'s params: ' + short(hostM));
		await h.eventually(() => value(A.page, recM?.id), (v) => typeof v === 'number' && v >= 0 && v <= 3, '2. it runs: a number inside 0..3', 30000);

		console.log('\n=== 3. the six by library id, beside their built-ins ===');
		const made = json(await call(B.client, 'create_flow_nodes', {
			graph: 'scene',
			nodes: [
				{ ref: 'n7', type: 'number', data: { value: 7 } },
				{ ref: 'n3', type: 'number', data: { value: 3 } },
				{ ref: 'i2', type: 'number', data: { value: 2 } },
				// library                                                              built-in
				{ ref: 'Lmul', type: 'std/math', data: { params: { op: 'mul' } } }, { ref: 'Bmul', type: 'math', data: { op: 'mul' } },
				{ ref: 'Ladd3', type: 'std/math' }, // (the built-in takes no third input from this tool)
				{ ref: 'Lcmp', type: 'std/compare', data: { params: { op: 'gte' }, values: { b: 7 } } }, { ref: 'Bcmp', type: 'compare', data: { op: 'gte', b: 7 } },
				{ ref: 'Lgate', type: 'std/gate', data: { params: { op: 'xor' } } }, { ref: 'Bgate', type: 'gate', data: { op: 'xor' } },
				{ ref: 'Lsel3', type: 'std/select', data: { values: { a: 10, b: 20, c: 30 } } },
				{ ref: 'i1', type: 'number', data: { value: 1 } },
				{ ref: 'Lsel', type: 'std/select', data: { values: { a: 10, b: 20 } } }, { ref: 'Bsel', type: 'select', data: { a: 10, b: 20 } },
				{ ref: 'Lmap', type: 'std/maprange', data: { params: { inMin: 0, inMax: 10, outMin: 0, outMax: 100 } } }, { ref: 'Bmap', type: 'maprange', data: { inMin: 0, inMax: 10, outMin: 0, outMax: 100 } },
				{ ref: 'Lrnd', type: 'std/random', data: { params: { min: 1, max: 6, integer: true } } }
			],
			edges: [
				{ from: 'n7', to: 'Lmul', toHandle: 'a' }, { from: 'n3', to: 'Lmul', toHandle: 'b' },
				{ from: 'n7', to: 'Bmul', toHandle: 'a' }, { from: 'n3', to: 'Bmul', toHandle: 'b' },
				{ from: 'n7', to: 'Ladd3', toHandle: 'a' }, { from: 'n3', to: 'Ladd3', toHandle: 'b' }, { from: 'n7', to: 'Ladd3', toHandle: 'c' },
				{ from: 'n7', to: 'Lcmp', toHandle: 'a' }, { from: 'n7', to: 'Bcmp', toHandle: 'a' },
				{ from: 'Lcmp', to: 'Lgate', fromHandle: 'out', toHandle: 'a' }, { from: 'Bcmp', to: 'Bgate', toHandle: 'a' },
				{ from: 'i2', to: 'Lsel3', toHandle: 'index' }, { from: 'i1', to: 'Lsel', toHandle: 'index' }, { from: 'i1', to: 'Bsel', toHandle: 'index' },
				{ from: 'n7', to: 'Lmap', toHandle: 'a' }, { from: 'n7', to: 'Bmap', toHandle: 'a' }
			]
		}));
		h.check(!made.error && !made.partial && made.created?.length === 17 && made.edges === 16, '3. seventeen nodes and sixteen wires created: ' + short({ error: made.error, errors: made.errors, n: made.created?.length, edges: made.edges }));
		const id = Object.fromEntries((made.created ?? []).map((c) => [c.ref, c.id]));
		const pinned = (made.created ?? []).filter((c) => c.library).map((c) => c.library).sort();
		h.check(JSON.stringify([...new Set(pinned)]) === JSON.stringify(SIX.map((t) => 'std/' + t + '@1.0.0').sort()), '3. the answer names all six pins: ' + short([...new Set(pinned)]));
		const pairs = [['mul', 21, '7 * 3'], ['cmp', true, '7 >= 7'], ['gate', true, 'true xor false'], ['sel', 20, 'slot b at index 1'], ['map', 70, '7 of 0..10 onto 0..100']];
		for (const [k, want, why] of pairs) {
			await h.eventually(() => value(A.page, id['L' + k]), (v) => v === want, `3. std ${k} reads ${want} on the host: ${why}`, 30000);
			await h.eventually(() => value(A.page, id['B' + k]), (v) => v === want, `3. the built-in beside it reads ${want} too`, 30000);
		}
		await h.eventually(() => value(A.page, id.Ladd3), (v) => v === 17, '3. std math with a third input reads 17: 7 + 3 + 7 (c joined in)', 30000);
		await h.eventually(() => value(A.page, id.Lsel3), (v) => v === 30, '3. std select with a third slot reads 30: slot c at index 2', 30000);
		let roll = null;
		await h.eventually(async () => (roll = await value(A.page, id.Lrnd)), (v) => Number.isInteger(v) && v >= 1 && v <= 6, '3. std random rolls a whole number in 1..6 on the host', 30000);
		await A.page.waitForTimeout(1500);
		h.check((await value(A.page, id.Lrnd)) === roll, '3. and keeps it (interval 0 = never rolls again): ' + roll);
		const scene = await nodes(A.page, 'scene');
		const add3 = scene.find((n) => n.id === id.Ladd3);
		const sel = scene.find((n) => n.id === id.Lsel3);
		h.check(JSON.stringify(add3?.params?.extras) === '["c"]' && sel?.params?.last === 2, '3. the tool marked the inputs in use: Math extras ["c"], Select last 2: ' + short({ add3: add3?.params, sel: sel?.params }));

		console.log('\n=== 4. the scene embeds the six, the nodes hold no code ===');
		const lib = await library(A.page);
		h.check(JSON.stringify(Object.keys(lib).sort()) === JSON.stringify(SIX.map((t) => 'std/' + t + '@1.0.0').sort()), '4. the scene holds six modules, once each: ' + short(Object.keys(lib).sort()));
		const inst = [...scene, ...(await nodes(A.page, boxId))].filter((n) => n.use);
		h.check(inst.length === 9 && inst.every((n) => n.type === 'script' && !n.hasCode && lib[n.use]?.hash === n.hash), '4. nine instances, each a pin on the scene\'s copy, none with code');
		h.check(Object.values(lib).every((e) => /^export default node\(\{/.test(e.code) && /^sha256-\S{40,}$/.test(e.hash)), '4. each entry is the module text and its SHA-256');

		console.log('\n=== 5. flat data is read; wrong keys and ids are refused by name ===');
		const flat = json(await call(B.client, 'create_flow_nodes', { graph: 'scene', text: `f = std/math {op: "sub", b: 2}\ng = std/compare@1.0.0 {op: "lt", a: 1, b: 2}\n${id.n7} -> f.a` }));
		const fid = Object.fromEntries((flat.created ?? []).map((c) => [c.ref, c.id]));
		h.check(!flat.error && !flat.partial && flat.created?.length === 2 && flat.edges === 1, '5. graph text with flat data and a pinned version is taken: ' + short(flat));
		await h.eventually(() => value(A.page, fid.f), (v) => v === 5, '5. op and b given the built-in\'s way: 7 - 2 = 5', 30000);
		await h.eventually(() => value(A.page, fid.g), (v) => v === true, '5. std/compare@1.0.0: 1 < 2', 30000);
		const bad = json(await call(B.client, 'create_flow_nodes', { graph: 'scene', nodes: [{ type: 'std/math', data: { gain: 2 } }] }));
		h.check(/std\/math has no param or input "gain" \(params: op, extras; inputs: a, b, c, d, e, f, g, h\)/.test(said(bad)), '5. a key that is neither is named with the real ones: ' + short(bad));
		const nope = json(await call(B.client, 'create_flow_nodes', { graph: 'scene', nodes: [{ type: 'std/clamp' }] }));
		h.check(/no library node "std\/clamp"/.test(said(nope)) && /search/.test(said(nope)), '5. an unknown library id is refused and points at search: ' + short(nope));
		const future = json(await call(B.client, 'create_flow_nodes', { graph: 'scene', nodes: [{ type: 'std/math@9.0.0' }] }));
		h.check(/no library node "std\/math@9\.0\.0"/.test(said(future)), '5. a version the app does not ship is refused: ' + short(future));
		h.check(Object.keys(await library(A.page)).length === 6, '5. the refusals embedded nothing');

		console.log('\n=== 6. library_update and history ===');
		const up = json(await call(B.client, 'update_flow_nodes', { graph: 'scene', library_update: {} }));
		h.check(up.library_update?.updated === 0 && /newest/.test(up.library_update.note ?? ''), '6. nothing to move: 1.0.0 is the newest this app has: ' + short(up));
		const before = (await nodes(A.page, 'scene')).length;
		const one = json(await call(B.client, 'create_flow_nodes', { graph: 'scene', nodes: [{ ref: 'u', type: 'std/gate' }] }));
		await h.eventually(async () => (await nodes(A.page, 'scene')).length, (n) => n === before + 1, '6. premise: one more library node on the host', 20000);
		const undone = json(await call(B.client, 'history', { action: 'undo' }));
		h.check(!undone.error, '6. history is accepted: ' + short(undone));
		await h.eventually(async () => (await nodes(A.page, 'scene')).some((n) => n.id === one.created?.[0]?.id), (there) => !there, '6. the node is gone on the host', 20000);
		await h.eventually(() => value(A.page, id.Lmul), (v) => v === 21, '6. the nodes placed before still run', 20000);
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	h.check(h.pageErrors(A).length === 0, 'no page errors on the host: ' + h.pageErrors(A).slice(0, 2).join(' | '));
	await bounded(h.finish(browser), 30000);
});
