// agent-tool-gaps END TO END THROUGH THE AGENT PACKAGE: a REAL MCP stdio client spawns `tools/agent/src/cli.js mcp <link>`,
// the host approves, and the two holes the tool-map tier 2 sequences found answer with the fix (toolmap-sequences, 7 Dec):
//   1  update_objects with physics fields (nested `physics`, dotted `physics.mass`, bare `mass`) used to answer ok:true and
//      change nothing: each is refused by name, pointing at set_physics; the body keeps its mass; a move in the same row
//      still applies; set {"physics.mass"} (the path the refusal names) does change it
//   2  create_flow_nodes: a trigger wired from the scene graph into a behaviour made ON an object names the object's graph
//      and the fix; the object's NAME given as the graph answers its uuid; the named fix (same text, that graph) wires it
//   3  card-maker-2: update_objects with a field it does not know used to answer ok:true and do nothing with it: the row
//      names it in `ignored` (a close spelling named) and stays ok for the known fields; a row of only unknown fields is an
//      error and changes nothing
// Run: e2e-slot --dev <tree> 7262 -- node tests/e2e/agent-tool-gaps.test.cjs
const path = require('path');
const h = require('./helpers.cjs');

const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');
const BASE = h.URL.replace(/\/+$/, '');

const short = (v) => JSON.stringify(v ?? null).slice(0, 400);

const CAP_MS = 8 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-tool-gaps passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
const near = (a, b, eps = 0.002) => typeof a === 'number' && Math.abs(a - b) <= eps;

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let listChanged = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => listChanged++);
	const ask = async (name, args) => json(await call(B.client, name, args));
	/** the host's own reading of an object @param {string} u */
	const onHost = (u) =>
		A.page.evaluate((id) => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
			const o = g?.getObjectByProperty('uuid', id);
			return o ? { mass: o.userData?.physics?.mass ?? null, mode: o.userData?.physics?.mode ?? null, x: o.position.x } : null;
		}, u);
	/** the row's errors, flat @param {any} r */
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

		console.log('\n=== 1. update_objects refuses physics fields by name ===');
		const made = await ask('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'CrateATG', position: [2, 0.5, 0] }] });
		const crate = made.created?.[0]?.uuid;
		h.check(!!crate, 'premise: a crate to tune: ' + short(made));
		const sp = await ask('set_physics', { updates: [{ uuid: crate, mode: 'dynamic', mass: 5 }] });
		await h.eventually(() => onHost(crate), (o) => !!o && o.mass === 5 && o.mode === 'dynamic', 'premise: set_physics made it a 5 kg dynamic body: ' + short(sp), 20000);

		const nested = await ask('update_objects', { updates: [{ uuid: crate, physics: { mass: 2 } }] });
		h.check(nested.updated?.[0]?.ok === false && /^physics: not applied.*set_physics/.test(rowErrors(nested)), '1. nested physics: {mass} is refused by name, pointing at set_physics: ' + short(nested));
		const dotted = await ask('update_objects', { updates: [{ uuid: crate, 'physics.mass': 3 }] });
		h.check(dotted.updated?.[0]?.ok === false && /^physics\.mass: not applied/.test(rowErrors(dotted)), '1. dotted "physics.mass" is refused by name: ' + short(dotted));
		const mixed = await ask('update_objects', { updates: [{ uuid: crate, mass: 4, restitution: 0, position: [3, 0.5, 0] }] });
		h.check(mixed.updated?.[0]?.ok === false && /^mass, restitution: not applied/.test(rowErrors(mixed)), '1. bare mass / restitution are refused by name: ' + short(mixed));
		await h.eventually(() => onHost(crate), (o) => !!o && near(o.x, 3), '1. ... while the move in the same row applied', 20000);
		await new Promise((r) => setTimeout(r, 1000));
		const still = await onHost(crate);
		h.check(still?.mass === 5 && still?.mode === 'dynamic', '1. the host body kept its 5 kg (nothing was half-applied): ' + short(still));
		const viaSet = await ask('update_objects', { updates: [{ uuid: crate, set: { 'physics.mass': 2 } }] });
		await h.eventually(() => onHost(crate), (o) => !!o && o.mass === 2, '1. set {"physics.mass": 2}, the path the refusal names, does change it: ' + short(viaSet), 20000);

		console.log('\n=== 2. create_flow_nodes names the graph and the fix ===');
		const btn = (await ask('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [1, 0.5, 1], name: 'ButtonATG', position: [-2, 0.25, 0] }] })).created?.[0]?.uuid;
		h.check(!!btn, 'premise: a button');
		const src = "export default behaviour({ name: 'counter-atg', state: {hits: 0}, inputs: ['hit'], outputs: ['hits'], on: { hit() { this.state.hits++; this.emit('hits', this.state.hits); } } });";
		const beh = await ask('create_behaviour', { name: 'counter-atg', target: btn, source: src });
		const bid = beh.created?.[0]?.id;
		h.check(!!bid, 'premise: a behaviour on the button: ' + short(beh));
		const text = 'e = onenter {who: "player"}\ne -> ' + bid + '.hit';

		const cross = await ask('create_flow_nodes', { graph: 'scene', text });
		const crossText = JSON.stringify(cross);
		h.check(crossText.includes('is in the flow of \\"ButtonATG\\" (graph \\"' + btn + '\\")') && crossText.includes('Put the trigger in graph \\"' + btn + '\\"') && crossText.includes('or the behaviour on the object'), '2. a cross-graph edge names the button\'s graph and the fix: ' + short(cross.errors ?? cross));
		h.check(crossText.includes('touch-behaviour'), '2. ... and points at the touch-behaviour recipe');
		const recipe = await ask('what_can_you_do', { recipe: 'touch-behaviour' });
		h.check(Array.isArray(recipe.steps) && recipe.steps.some((s) => s?.call === 'create_flow_nodes' && /onenter/.test(s.args?.text ?? '') && /<behaviour>\.hit/.test(s.args.text)), '2. what_can_you_do {recipe: "touch-behaviour"} answers the steps: ' + short(recipe.steps));

		const byName = await ask('create_flow_nodes', { graph: 'ButtonATG', text });
		// AGEN-05: an object field takes the object's uuid or its exact name, so the button's name is its graph
		h.check(!byName.error && (byName.errors ?? []).length === 0, '2. the name given as the graph is read as the button\'s uuid and accepted: ' + short(byName));
		const wired = () =>
			A.page.evaluate(
				([g, b]) => {
					// the test facade, not a /src import: a built site has no /src path (1.98.0 production check)
					let all = null;
					window.__tp.test.v1.flowGraphs.subscribe((v) => (all = v))();
					const graph = all?.[g] ?? null;
					return (graph?.edges ?? []).some((e) => e.target === b && (e.targetHandle ?? '') === 'hit');
				},
				[btn, bid]
			);
		await h.eventually(wired, (v) => v === true, '2. ... the host has On Enter wired into the behaviour\'s hit in the button\'s graph', 20000);

		console.log('\n=== 3. update_objects names the fields it does not know ===');
		const unknownMix = await ask('update_objects', { updates: [{ uuid: crate, position: [3, 0.5, 0], wobble: 2, Visible: true }] });
		const row = unknownMix.updated?.[0] ?? {};
		h.check(row.ok === true && /wobble/.test(row.ignored ?? '') && /Visible \(did you mean visible\?\)/.test(row.ignored ?? '') && /nothing was done with them/.test(row.ignored ?? ''), '3. known fields apply, the unknown ones are named in ignored: ' + short(unknownMix));
		await h.eventually(() => onHost(crate), (o) => !!o && near(o.x, 3), '3. ... the position in the same row still applied on the host', 15000);
		const only = await ask('update_objects', { updates: [{ uuid: crate, wobble: 2 }] });
		h.check(only.updated?.[0]?.ok === false && /^wobble: not a field of update_objects/.test(rowErrors(only)) && /^nothing was updated/.test(only.error ?? ''), '3. a row of only unknown fields is an error: ' + short(only));
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	await bounded(h.finish(browser), 30000);
});
