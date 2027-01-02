// Roadmap 107 part 2 N1 (lane 107b-nodes) — THE NODE EDITORS' HAND ACTIONS BY TOOL through a real connector tab (fake
// relay), with a second tab connected as a peer. The row's proof: a wire deleted by tool is gone in the second tab,
// and one undo step puts it back. Then the rest of the row the same way (A writes, B reads its replicated copy, one
// history restores both):
//   1. flow: disconnect · move · tidy · mute / collapse · group / ungroup · a note · refusals (a wire that is not
//      there, a move with no place)
//   2. shader: disconnect · move · tidy · get_material {positions}
//   3. the Debugger: breakpoints and watches stay in A's tab (B has none), step refused outside Play
//   4. HUD: list_hud styles · edit_hud arrange (align left on screen, whatever the anchors) · duplicate · select_hud
//      (A's HUD Editor opens on the screen with the elements picked; B's selection is untouched)
// Nothing here asserts on a frame: both pages stop drawing once B has the scene (the 206b94a5 pattern).
// Run: APP_URL='https://localhost:7365/' npm run e2e -- connector-nodes-107b
// (two headless pages on the Mac need E2E_CHROMIUM_EXTRA_ARGS=--disable-features=WebRtcHideLocalIpsWithMdns, and
// PEER_CONFIG for a worktree served from localhost; see helpers.cjs)
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await A.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(A.page);
	await installProvider(A.page);
	await A.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'A connected', 15000);
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);

	let seq = 0;
	const call = async (tool, args = {}, scope = 'edit') => {
		const id = 'n' + ++seq;
		relay.call(id, tool, args, scope);
		const a = await relay.answer(id, 60000);
		return a?.result ?? a;
	};
	const short = (x) => JSON.stringify(x).slice(0, 300);
	/** a graph as one tab holds it: node ids, data flags, positions and wires @param {any} peer @param {string} gid */
	const graphOn = (peer, gid) =>
		peer.page.evaluate((gid) => {
			const g = window.__tp.test.v1.graphOf(gid) ?? { nodes: [], edges: [] };
			return {
				nodes: g.nodes.map((n) => ({ id: n.id, type: n.type, x: Math.round(n.position?.x ?? 0), y: Math.round(n.position?.y ?? 0), muted: !!n.data?.muted, collapsed: !!n.data?.collapsed, children: n.data?.children ?? null, text: n.data?.text ?? null, frame: n.data?.frame ?? null })),
				edges: g.edges.map((e) => e.source + (e.sourceHandle ? '.' + e.sourceHandle : '') + '>' + e.target + (e.targetHandle ? '.' + e.targetHandle : '')).sort()
			};
		}, gid);
	const undo = async (what) => {
		const u = await call('history', { action: 'undo' });
		h.check(u?.undone?.length === 1, `${what}: history takes back that one call (${short(u)})`);
		return u;
	};
	const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

	// ---- the scene: a lamp with a flow ------------------------------------------------------------------------------
	const made = await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Lamp', position: [0, 0.5, 0] }] });
	const lamp = made?.created?.[0]?.uuid;
	h.check(!!lamp, `a lamp (${short(made)})`);
	const flow = await call('create_flow_nodes', { graph: lamp, text: 'c = onclick "Lamp clicked"\nl = latch\ns = spin {speed: 0.5}\nc -> l.toggle\nc -> l.set' });
	const id = Object.fromEntries((flow?.created ?? []).map((n) => [n.ref, n.id]));
	h.check(!!id.c && !!id.l && !!id.s && flow?.edges === 2, `the flow: click, latch, spin and two wires (${short(flow)})`);
	await h.eventually(() => graphOn(B, lamp), (g) => g.edges.length === 2 && g.nodes.length === 3, 'B has the lamp flow', 20000);
	for (const p of [A, B]) await p.page.evaluate(() => window.__tp.test.v1.overloadGuard.pauseRendering('e2e: a data-only suite'));
	const start = await graphOn(A, lamp);

	// ---- 1. flow ----------------------------------------------------------------------------------------------------
	// THE ROW'S PROOF: a wire deleted by tool is gone in the second tab; one undo step
	const dc = await call('update_flow_nodes', { graph: lamp, disconnect: [id.c + ' -> ' + id.l + '.set'] });
	h.check(dc?.disconnected?.length === 1 && dc.disconnected[0] === id.c + ' -> ' + id.l + '.set' && !dc.errors, `disconnect names the wire it deleted (${short(dc)})`);
	const gA = await graphOn(A, lamp);
	h.check(gA.edges.length === 1 && gA.nodes.length === 3, `A: the wire is gone, both nodes stay (${short(gA.edges)})`);
	await h.eventually(() => graphOn(B, lamp), (g) => same(g.edges, gA.edges), 'B: the wire is gone in the second tab', 15000);
	await undo('disconnect');
	await h.eventually(() => graphOn(B, lamp), (g) => same(g.edges, start.edges), 'B: one undo step puts the wire back', 15000);
	h.check(same((await graphOn(A, lamp)).edges, start.edges), 'A: the wire is back');
	// "a -> b" with no handle takes every wire between the two
	const both = await call('update_flow_nodes', { graph: lamp, disconnect: [id.c + ' -> ' + id.l] });
	h.check(both?.disconnected?.length === 2, `"a -> b" takes both wires (${short(both)})`);
	await undo('disconnect both');
	// refusals: nothing changes
	const nope = await call('update_flow_nodes', { graph: lamp, disconnect: [id.l + ' -> ' + id.c] });
	h.check(!!nope?.error && /no wire/.test(short(nope)), `a wire that is not there is refused, never guessed (${short(nope)})`);
	const noPlace = await call('update_flow_nodes', { graph: lamp, move: [{ id: id.s }] });
	h.check(!!noPlace?.error, `a move with no place is refused (${short(noPlace)})`);
	h.check(same((await graphOn(A, lamp)).edges, start.edges), 'after the refusals the graph is as it was');

	// move: absolute, then reads back through list_scene {flow, positions}
	const mv = await call('update_flow_nodes', { graph: lamp, move: [{ id: id.s, x: 640, y: 320 }] });
	h.check(same(mv?.positions?.[id.s], [640, 320]), `move answers where the card went (${short(mv)})`);
	await h.eventually(() => graphOn(B, lamp), (g) => g.nodes.some((n) => n.id === id.s && n.x === 640 && n.y === 320), 'B: the card moved', 15000);
	const pos = await call('list_scene', { flow: lamp, positions: true }, 'read');
	h.check(same(pos?.positions?.[id.s], [640, 320]) && Object.keys(pos?.positions ?? {}).length === 3, `list_scene {flow, positions} reads every card (${short(pos?.positions)})`);
	const near = await call('update_flow_nodes', { graph: lamp, move: [{ id: id.c, near: id.s }] });
	h.check((near?.positions?.[id.c]?.[0] ?? 0) > 640 && near?.positions?.[id.c]?.[1] === 320, `near: just right of the other card, top edges level (${short(near)})`);
	await undo('move near');
	await undo('move');
	await h.eventually(() => graphOn(B, lamp), (g) => same(g.nodes.map((n) => [n.x, n.y]), start.nodes.map((n) => [n.x, n.y])), 'B: undo puts the cards back', 15000);

	// tidy: one call, one step, the same places on both tabs
	const td = await call('update_flow_nodes', { graph: lamp, tidy: true });
	h.check(td?.tidy?.tidy === true && td.tidy.moved >= 1, `tidy lays the graph out with nothing overlapping (${short(td)})`);
	const tA = await graphOn(A, lamp);
	const xOf = (g, nid) => g.nodes.find((n) => n.id === nid)?.x ?? NaN;
	h.check(xOf(tA, id.c) < xOf(tA, id.l), 'tidy: the click sits left of the latch it drives');
	await h.eventually(() => graphOn(B, lamp), (g) => same(g.nodes.map((n) => [n.x, n.y]), tA.nodes.map((n) => [n.x, n.y])), 'B: the same tidy layout', 15000);
	await undo('tidy');
	await h.eventually(() => graphOn(B, lamp), (g) => same(g.nodes.map((n) => [n.x, n.y]), start.nodes.map((n) => [n.x, n.y])), 'B: one undo step undoes the whole tidy', 15000);

	// mute and collapse on any node (they used to be dropped unless already set)
	const mu = await call('update_flow_nodes', { graph: lamp, updates: [{ id: id.s, data: { muted: true } }, { id: id.l, data: { collapsed: true } }] });
	h.check(mu?.updated?.length === 2 && !mu.errors, `muted / collapsed are taken on any node (${short(mu)})`);
	await h.eventually(() => graphOn(B, lamp), (g) => g.nodes.some((n) => n.id === id.s && n.muted) && g.nodes.some((n) => n.id === id.l && n.collapsed), 'B: the spin is muted and the latch collapsed', 15000);
	const badFlag = await call('update_flow_nodes', { graph: lamp, updates: [{ id: id.s, data: { muted: 'yes' } }] });
	h.check(!!badFlag?.error, `muted takes true or false only (${short(badFlag)})`);
	await undo('mute');
	await h.eventually(() => graphOn(B, lamp), (g) => !g.nodes.some((n) => n.muted || n.collapsed), 'B: undo unmutes and expands', 15000);

	// group and ungroup
	const gr = await call('update_flow_nodes', { graph: lamp, group: { ids: [id.c, id.l], label: 'Switch logic' } });
	const gid = gr?.grouped?.id;
	h.check(!!gid && gr.grouped.members === 2 && gr.grouped.label === 'Switch logic', `group makes one card around the two (${short(gr)})`);
	await h.eventually(() => graphOn(B, lamp), (g) => g.nodes.some((n) => n.id === gid && n.type === 'group' && same([...(n.children ?? [])].sort(), [id.c, id.l].sort())), 'B: the group card holds both nodes', 15000);
	const ug = await call('update_flow_nodes', { graph: lamp, ungroup: [gid] });
	h.check(ug?.ungrouped?.[0] === gid, `ungroup dissolves it (${short(ug)})`);
	await h.eventually(() => graphOn(B, lamp), (g) => !g.nodes.some((n) => n.id === gid) && g.nodes.length === 3 && same(g.edges, start.edges), 'B: the group is gone, the nodes and wires stay', 15000);
	await undo('ungroup');
	await h.eventually(() => graphOn(B, lamp), (g) => g.nodes.some((n) => n.id === gid), 'B: undo brings the group back', 15000);
	await undo('group');
	await h.eventually(() => graphOn(B, lamp), (g) => !g.nodes.some((n) => n.type === 'group'), 'B: and undo of the group takes it away', 15000);

	// a note framing the spin
	const nt = await call('create_flow_nodes', { graph: lamp, text: `n1 = note {title: "TODO", text: "a hum when it spins", frame: ${JSON.stringify([id.s])}}` });
	const noteId = nt?.created?.[0]?.id;
	h.check(nt?.created?.[0]?.type === 'note' && !nt.partial, `a note is made (${short(nt)})`);
	await h.eventually(() => graphOn(B, lamp), (g) => g.nodes.some((n) => n.id === noteId && n.type === 'note' && n.text === 'a hum when it spins' && same(n.frame, [id.s])), 'B: the note frames the spin', 15000);
	await undo('note');

	// ---- 2. shader --------------------------------------------------------------------------------------------------
	const sh = await call('create_shader', { objects: [lamp], text: 'c = color {value: "#ff8800"}\nout = surface\nc -> out.albedo\nc -> out.emissive' });
	h.check(sh?.created?.length === 1, `a shader on the lamp (${short(sh)})`);
	const shaderOn = (peer) => peer.page.evaluate((u) => { const d = window.__tp.test.v1.shaderGraph.shaderGraphOf(u); return d ? { edges: d.edges.map((e) => e.source + '>' + e.target + '.' + (e.targetHandle ?? '')).sort(), pos: d.nodes.map((n) => [n.id, Math.round(n.position?.x ?? 0), Math.round(n.position?.y ?? 0)]) } : null; }, lamp);
	await h.eventually(() => shaderOn(B), (s) => s?.edges?.length === 2, 'B has the shader', 15000);
	const sdc = await call('edit_shader', { shader: lamp, disconnect: ['c -> out.emissive'] });
	h.check(sdc?.disconnected?.[0] === 'c -> out.emissive' && sdc?.updated?.[0]?.ok === true, `edit_shader disconnect (${short(sdc)})`);
	await h.eventually(() => shaderOn(B), (s) => same(s?.edges, ['c>out.albedo']), 'B: the shader wire is gone', 15000);
	await undo('shader disconnect');
	await h.eventually(() => shaderOn(B), (s) => s?.edges?.length === 2, 'B: one undo step puts the shader wire back', 15000);
	const smv = await call('edit_shader', { shader: lamp, move: [{ id: 'c', x: 40, y: 400 }] });
	h.check(same(smv?.positions?.c, [40, 400]), `edit_shader move (${short(smv)})`);
	const gm = await call('get_material', { object: lamp, positions: true }, 'read');
	h.check(same(gm?.shader?.positions?.c, [40, 400]), `get_material {positions} reads the cards (${short(gm?.shader?.positions)})`);
	await h.eventually(() => shaderOn(B), (s) => s?.pos?.some((p) => p[0] === 'c' && p[1] === 40 && p[2] === 400), 'B: the shader card moved', 15000);
	const stdy = await call('edit_shader', { shader: lamp, tidy: true });
	h.check(stdy?.tidy?.tidy === true, `edit_shader tidy (${short(stdy?.tidy)})`);
	const sBad = await call('edit_shader', { shader: lamp, disconnect: ['out -> c'] });
	h.check(!!sBad?.error, `a shader wire that is not there is refused (${short(sBad)})`);

	// ---- 3. the Debugger (this tab's own) ---------------------------------------------------------------------------
	const dbgOn = (peer) => peer.page.evaluate(() => window.__tp.test.v1.flowDebug.flowDebugState().breakpoints);
	const br = await call('flow_debug', { do: 'break', nodes: [id.l] });
	h.check(br?.breakpoints?.some((b) => b.id === id.l) && br.mode, `a breakpoint on the latch (${short(br)})`);
	h.check((await dbgOn(A)).includes(id.l), 'A holds the breakpoint');
	h.check((await dbgOn(B)).length === 0, 'B has none: breakpoints are the tab\'s own, never sent');
	const st = await call('flow_debug', { do: 'status' }, 'read');
	h.check(st?.breakpoints?.length === 1 && !st.error, `status is a read (a read-scoped connector may call it) (${short(st)})`);
	const step = await call('flow_debug', { do: 'step' });
	h.check(/not playing/.test(String(step?.error?.message ?? step?.error ?? '')), `step is refused outside the person's Play, and never starts it (${short(step)})`);
	h.check((await A.page.evaluate(() => { let v; window.__tp.test.v1.isLocked.subscribe((x) => (v = x))(); return v; })) !== true, 'A is still in Edit');
	const wt = await call('flow_debug', { do: 'watch', watch: ['score', 'player:health'] });
	h.check(!wt?.error && !wt?.errors, `watches are taken (${short(wt)})`);
	const watchesA = await A.page.evaluate(() => window.__tp.test.v1.flowDebug.flowDebugState().watches.map((w) => w.kind + ':' + w.key));
	h.check(watchesA.includes('var:score') && watchesA.includes('player:health'), `A's watch list (${watchesA})`);
	const badNode = await call('flow_debug', { do: 'break', nodes: ['no-such-node'] });
	h.check(badNode?.errors?.length === 1, `a breakpoint on a node that is not there is refused (${short(badNode)})`);
	await call('flow_debug', { do: 'unwatch', watch: ['score', 'player:health'] });
	const cl = await call('flow_debug', { do: 'clear' });
	h.check(cl?.breakpoints?.length === 0 && (await dbgOn(A)).length === 0, `clear takes every breakpoint off (${short(cl)})`);

	// ---- 4. HUD -----------------------------------------------------------------------------------------------------
	const hud = await call('create_hud', {
		screens: [
			{
				name: 'Menu',
				elements: [
					{ kind: 'button', text: 'Start', anchor: 'top-left', x: 100, y: 100, w: 200, h: 40, style: { bg: '#2a6df4' } },
					{ kind: 'button', text: 'Options', anchor: 'top-right', x: 300, y: 160, w: 180, h: 40 },
					{ kind: 'button', text: 'Quit', anchor: 'center', x: 30, y: 60, w: 160, h: 40 }
				]
			}
		]
	});
	const [bStart, bOpt, bQuit] = (hud?.elements ?? []).map((e) => e.id);
	h.check(!!bStart && !!bOpt && !!bQuit, `a menu with three buttons (${short(hud)})`);
	const lh = await call('list_hud', {}, 'read');
	const startRow = lh?.huds?.[0]?.screens?.[0]?.elements?.find((e) => e.id === bStart);
	h.check(startRow?.style?.bg === '#2a6df4', `list_hud says each element's style (${short(startRow)})`);
	/** each element's LEFT edge on the 1280 x 720 stage, as one tab holds it */
	const leftsOn = (peer) =>
		peer.page.evaluate((ids) => {
			const t = window.__tp.test.v1.hudDocs;
			const doc = t.hudDocOf('scene');
			const els = doc.screens.flatMap((s) => s.elements);
			return ids.map((i) => { const el = els.find((e) => e.id === i); return el ? Math.round(t.rectInFrame(el, 1280, 720).left) : null; });
		}, [bStart, bOpt, bQuit]);
	await h.eventually(() => leftsOn(B), (l) => l.every((x) => x !== null), 'B has the menu', 15000);
	const lefts0 = await leftsOn(A);
	const ar = await call('edit_hud', { arrange: { ids: [bStart, bOpt, bQuit], op: 'align-left' } });
	h.check(ar?.arranged?.moved?.length === 2, `arrange align-left moved the two that were not there (${short(ar)})`);
	await h.eventually(() => leftsOn(B), (l) => l.every((x) => x === Math.min(...lefts0)), 'B: all three left edges meet the leftmost, across three anchors', 15000);
	await undo('arrange');
	await h.eventually(() => leftsOn(B), (l) => same(l, lefts0), 'B: one undo step puts them back', 15000);
	const du = await call('edit_hud', { duplicate: [{ id: bQuit, count: 2 }] });
	h.check(du?.duplicated?.[0]?.ids?.length === 2, `duplicate makes two copies (${short(du)})`);
	const countOn = (peer) => peer.page.evaluate(() => window.__tp.test.v1.hudDocs.hudDocOf('scene').screens[0].elements.length);
	await h.eventually(() => countOn(B), (n) => n === 5, 'B: five elements', 15000);
	await undo('duplicate');
	await h.eventually(() => countOn(B), (n) => n === 3, 'B: undo takes both copies away', 15000);

	// select_hud: A's HUD Editor on the screen with the elements picked; nothing changes in the HUD or on B
	await A.page.evaluate(() => { const s = window.__tp.test.v1; s.showGrants.setAlways('panel', true, 'Claude'); s.showTool.showToolResetForTest(); });
	const docBefore = await B.page.evaluate(() => JSON.stringify(window.__tp.test.v1.hudDocs.hudDocOf('scene')));
	const sel = await call('select_hud', { elements: [bStart, bOpt] });
	h.check(/opened|brought forward/.test(sel?.hudEditor ?? '') && same(sel?.selected, [bStart, bOpt]), `select_hud opens the HUD Editor on the screen (${short(sel)})`);
	const picked = (peer) => peer.page.evaluate(() => { let v; window.__tp.test.v1.hudDocs.hudSelection.subscribe((x) => (v = x))(); return v?.scene ?? []; });
	await h.eventually(() => picked(A), (ids) => same(ids, [bStart, bOpt]), 'A: the two are selected in the HUD Editor', 15000);
	h.check((await picked(B)).length === 0, 'B: nothing selected there (the person\'s own screen only)');
	h.check((await B.page.evaluate(() => JSON.stringify(window.__tp.test.v1.hudDocs.hudDocOf('scene')))) === docBefore, 'the HUD itself did not change');
	const selBad = await call('select_hud', { elements: ['no-such-element'] });
	h.check(!!selBad?.error, `an element that is not there is refused (${short(selBad)})`);

	await h.finish(browser);
});
