// sound-nodes-a, the AI line: the connected AI places and wires the beat and pattern nodes with the existing flow
// tools (create_flow_nodes text, update_flow_nodes), through a real connector tab against the fake relay. No new tool.
//   1. the system prompt's node vocabulary names the five new types under Music
//   2. create_flow_nodes builds On Beat -> Note Trigger (snap) with Random in Key on the note, wired by name
//   3. update_flow_nodes tunes a Euclidean Rhythm and an Arpeggio; the store holds the data
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page);
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}, scope = 'edit', timeout = 60000) => {
		const id = 'q' + ++seq;
		relay.call(id, tool, args, scope);
		return relay.answer(id, timeout);
	};
	const short = (x) => JSON.stringify(x).slice(0, 300);
	const graphOf = (g) =>
		page.evaluate((gg) => {
			let all;
			window.__tp.test.v1.flowGraphs.subscribe((v) => (all = v))();
			const d = all?.[gg];
			return d ? { nodes: (d.nodes ?? []).map((n) => ({ id: n.id, type: n.type, data: n.data })), edges: (d.edges ?? []).map((e) => e.source + '>' + e.target + '.' + (e.targetHandle ?? '')) } : null;
		}, g);

	console.log('\n=== 1. the AI is told the new types ===');
	const vocab = await page.evaluate(() => window.__tp.test.v1.aiFlowTools?.aiNodeVocabulary?.(false) ?? null);
	const music = (vocab ?? []).find((g) => g.group === 'Music')?.types ?? [];
	h.check(['onbeat', 'euclid', 'scalenote', 'arpeggio', 'randomkey', 'notetrigger'].every((t) => music.includes(t)), '1.1 the Music group of the node vocabulary lists them (' + music.join(', ') + ')');

	console.log('\n=== 2. create_flow_nodes builds and wires the chain ===');
	const made = await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Beat Box', position: [0, 1, 0] }] });
	const box = made?.result?.created?.[0]?.uuid;
	h.check(!!box, '2.0 (premise) create_objects made a box (' + short(made) + ')');
	const text = ['b = onbeat {every: 2, unit: "beats", offset: 1}', 'r = randomkey {seed: 9, scale: "dorian"}', 'n = notetrigger {snap: "beat"}', 'b.out -> n.trigger', 'r.out -> n.note'].join('\n');
	const fn = await call('create_flow_nodes', { graph: box, text });
	h.check(!fn?.error && fn?.type !== 'error', '2.1 create_flow_nodes accepted the beat chain (' + short(fn) + ')');
	const g = await graphOf(box);
	const ob = g?.nodes.find((x) => x.type === 'onbeat');
	const rk = g?.nodes.find((x) => x.type === 'randomkey');
	const nt = g?.nodes.find((x) => x.type === 'notetrigger');
	h.check(!!ob && !!rk && !!nt, '2.2 the graph holds On Beat, Random in Key and Note Trigger (' + short(g) + ')');
	h.check(ob?.data?.every === 2 && ob?.data?.offset === 1 && rk?.data?.seed === 9 && rk?.data?.scale === 'dorian' && nt?.data?.snap === 'beat', '2.3 with the params the AI gave');
	h.check(!!g && g.edges.includes(ob?.id + '>' + nt?.id + '.trigger') && g.edges.includes(rk?.id + '>' + nt?.id + '.note'), '2.4 and the two wires land on trigger and note (' + (g?.edges ?? []).join(' ') + ')');

	console.log('\n=== 3. update_flow_nodes tunes pattern nodes ===');
	const more = await call('create_flow_nodes', { graph: box, text: 'e = euclid\na = arpeggio' });
	h.check(!more?.error && more?.type !== 'error', '3.0 (premise) Euclidean Rhythm and Arpeggio placed (' + short(more) + ')');
	const g2 = await graphOf(box);
	const eu = g2?.nodes.find((x) => x.type === 'euclid');
	const ar = g2?.nodes.find((x) => x.type === 'arpeggio');
	const up = await call('update_flow_nodes', { graph: box, updates: [{ id: eu?.id, data: { hits: 5, steps: 8, rotation: 2 } }, { id: ar?.id, data: { chord: 'min7', order: 'updown' } }] });
	h.check(!up?.error && up?.type !== 'error', '3.1 update_flow_nodes accepted (' + short(up) + ')');
	const g3 = await graphOf(box);
	const eu3 = g3?.nodes.find((x) => x.id === eu?.id)?.data;
	const ar3 = g3?.nodes.find((x) => x.id === ar?.id)?.data;
	h.check(eu3?.hits === 5 && eu3?.steps === 8 && eu3?.rotation === 2 && ar3?.chord === 'min7' && ar3?.order === 'updown', '3.2 the store holds the tuned data (' + short({ eu3, ar3 }) + ')');

	await h.finish(browser);
});
