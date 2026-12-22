// 2.0 TEMP-17: the eleven kept games through the convert step (CONV-01), each with a play-replay.
// Opening a game file runs the step at the door. Per game:
//   a  the 1.x file: how many graph nodes of the six library types it holds (jam-room 15, the others 0)
//   b  opened: none is left; the old ids are library instances, read natively; every wire, every
//      other node and the node count are as in the file; no script error
//   c  saved again: the save holds the instances and one copy of each module in use (bytes
//      reported apart); opened and saved a second time it is the same save (twice = once)
//   d  a scripted Play session is recorded on the converted scene and replayed: equal, and the
//      last frame is the same picture
//   e  only where the step changed nodes: the same inputs on the 1.x file with its OLD graph nodes
//      put back past the door play to the same trace and the same last frame, and a deliberate
//      change in one converted node is caught (so the session does read those nodes)
// "The 1.x file" is tests/fixtures/builtin-1.96 (the published files before 2.0); the file that is
// opened, saved and played is the scenes checkout's, which for jam-room is already saved in the new form.
// Skip-never-fail when the scenes or the modules checkout is missing.
//   PLAY_REPLAY_SCENES=<scenes checkout>  MODULES_REPO=<modules checkout with packed zips>
//   GAMES_CONVERT_PART=a|b|c (games-convert-b and -c set it)  GAMES_CONVERT_ONLY=slug,slug  GAMES_CONVERT_OUT=<dir> keeps traces and frames
const fs = require('fs');
const os = require('os');
const path = require('path');
const { unzipSync, strFromU8 } = require('fflate');
const h = require('./helpers.cjs');
const { record, replay, sceneFile } = require('../../scripts/play-replay/driver.cjs');
const { compareTraces, formatDiffs } = require('../../scripts/play-replay/compare.cjs');

// slug -> graph nodes of the six types in the 1.x file
const GAMES = { towers: 0, football: 0, 'jam-room': 15, 'dungeon-realms': 0, untangle: 0, waves: 0, 'marble-maze': 0, 'mini-golf': 0, 'sky-run': 0, 'target-toss': 0, race: 0 };
// one deliberate change per converted game: [node id, socket id, value]
const CHANGE = { 'jam-room': ['enough', 'b', 5] };
const ONLY = (process.env.GAMES_CONVERT_ONLY || '').split(',').filter(Boolean);
// three suites share this file, so that no one of them holds a battery round for twenty minutes; every game is in one
const PARTS = { a: ['towers', 'football', 'jam-room', 'untangle'], b: ['dungeon-realms', 'waves', 'marble-maze', 'mini-golf'], c: ['sky-run', 'target-toss', 'race'] };
const PART = /** @type {keyof typeof PARTS} */ (process.env.GAMES_CONVERT_PART || 'a');
const SLUGS = ONLY.length ? Object.keys(GAMES).filter((s) => ONLY.includes(s)) : PARTS[PART];
const listed = Object.values(PARTS).flat();
if (JSON.stringify([...listed].sort()) !== JSON.stringify(Object.keys(GAMES).sort())) throw new Error('games-convert: every game belongs to exactly one part');
const OUT = process.env.GAMES_CONVERT_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'games-convert-'));
const SIX = ['math', 'compare', 'gate', 'select', 'maprange', 'random'];
const LOOSE = { pos: 1e-3, rot: 1e-4, num: 1e-3, time: 50 };

const sessionJson = (/** @type {string} */ file) => JSON.parse(strFromU8(unzipSync(fs.readFileSync(file), { filter: (f) => f.name === 'session.json' })['session.json']));
const nodesOf = (/** @type {any} */ graphs) => Object.values(graphs ?? {}).flatMap((/** @type {any} */ d) => d?.nodes ?? []);
const sixOf = (/** @type {any} */ graphs) => nodesOf(graphs).filter((n) => SIX.includes(n.type));
const edgeKey = (/** @type {any} */ graphs) => JSON.stringify(Object.keys(graphs).sort().map((k) => [k, (graphs[k].edges ?? []).map((/** @type {any} */ e) => [e.source, e.sourceHandle ?? null, e.target, e.targetHandle ?? null].join('>')).sort()]));
const bytes = (/** @type {any} */ v) => Buffer.byteLength(JSON.stringify(v ?? null));

/** the page's graphs, its instances and which of them run natively @param {any} page */
const live = (page) =>
	page.evaluate(() => {
		const t = /** @type {any} */ (window).__tp.test.v1;
		let g, errs;
		t.flowGraphs.subscribe((/** @type {any} */ x) => (g = x))();
		t.scriptErrors.subscribe((/** @type {any} */ x) => (errs = x))();
		const all = Object.values(g).flatMap((/** @type {any} */ d) => d?.nodes ?? []).filter((/** @type {any} */ n) => n.type === 'script' && n.data?.use);
		return {
			graphs: JSON.parse(JSON.stringify(g)),
			ids: all.map((/** @type {any} */ n) => n.id).sort(),
			uses: [...new Set(all.map((/** @type {any} */ n) => n.data.use))].sort(),
			native: all.filter((/** @type {any} */ n) => t.nativeTable.resolveCodeNode(n.data).native).map((/** @type {any} */ n) => n.id).sort(),
			refused: all.filter((/** @type {any} */ n) => !t.nativeTable.resolveCodeNode(n.data).ok).map((/** @type {any} */ n) => n.id),
			errors: Object.fromEntries(Object.entries(errs ?? {}).filter(([k]) => all.some((/** @type {any} */ n) => n.id === k)))
		};
	});
const save = (/** @type {any} */ page) => page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.sessions.buildSessionPayload('games-convert', { thumbnail: false }));
/** put the file's own graphs back past the door: the scene with its old graph nodes */
const OLD_GRAPHS = { fn: '(graphs) => { const t = window.__tp.test.v1; t.restoreGraphs(JSON.parse(JSON.stringify(graphs))); let g; t.flowGraphs.subscribe((x) => (g = x))(); return Object.values(g).flatMap((d) => d?.nodes ?? []).filter((n) => ["math", "compare", "gate", "select", "maprange", "random"].includes(n.type)).length; }', settleMs: 1500 };
/** one value of one converted instance changed, through the same door */
const ONE_VALUE = { fn: '([id, key, value]) => { const t = window.__tp.test.v1; let g; t.flowGraphs.subscribe((x) => (g = x))(); const doc = JSON.parse(JSON.stringify(g)); let hit = 0; for (const d of Object.values(doc)) for (const n of d?.nodes ?? []) if (n.id === id && n.data?.use) { n.data.values = { ...(n.data.values ?? {}), [key]: value }; hit++; } t.restoreGraphs(doc); return hit; }', settleMs: 1500 };

h.run(async () => {
	const found = SLUGS.map((slug) => ({ slug, scene: sceneFile(slug), session: require(`../../scripts/play-replay/sessions/${slug}.cjs`) }));
	if (found.some((s) => !s.scene)) h.fixtureMissing(`the scenes checkout (PLAY_REPLAY_SCENES) with games/${found.filter((s) => !s.scene).map((s) => s.slug).join(', ')}`);
	const zips = [...new Set(found.flatMap((s) => s.session.modules ?? []))].filter((id) => !fs.existsSync(h.moduleZipPath(id)));
	if (zips.length) h.fixtureMissing(`the packed module zips (MODULES_REPO): ${zips.join(', ')}`);
	const browser = await h.launch({ args: h.GPU_ARGS });
	fs.mkdirSync(OUT, { recursive: true });
	const keep = (/** @type {string} */ name, /** @type {any} */ trace) => fs.writeFileSync(path.join(OUT, name), JSON.stringify(trace));
	const U = await h.setupPage(browser, 'U');
	/** two end frames as one number: the share of pixels that differ */
	const frames = async (/** @type {string} */ a, /** @type {string} */ b) => h.frameDelta(U.page, fs.readFileSync(path.join(OUT, a)), fs.readFileSync(path.join(OUT, b)));
	let total = 0;

	for (const { slug, scene, session } of found) {
		console.log(`\n=== ${slug} ===`);
		const file = /** @type {string} */ (scene);
		// the 1.x file (the fixture of the built-in content as 1.96 shipped it) is what the step is measured
		// against; the scenes checkout holds the file of today, which may already be saved in the new form
		const oldFile = path.join(__dirname, '..', 'fixtures', 'builtin-1.96', 'games', slug, 'scene.tpscene');
		const raw = sessionJson(oldFile);
		const today = sessionJson(file);
		const before = sixOf(raw.graphs);
		const beforeIds = new Set(before.map((n) => n.id));
		total += before.length;
		h.check(before.length === GAMES[/** @type {keyof typeof GAMES} */ (slug)], `${slug} a: the 1.x file holds ${before.length} graph nodes of the six types (${nodesOf(raw.graphs).length} graph nodes in all); today's file holds ${sixOf(today.graphs).length} and ${nodesOf(today.graphs).filter((n) => n.data?.use).length} library nodes`);

		// b: opened
		const G = await h.setupPage(browser, 'G-' + slug);
		for (const id of session.modules ?? []) await h.installModule(G, id);
		if (session.modules?.length) await G.page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.modulesOpen.set(false));
		await G.page.evaluate(async (/** @type {number[]} */ arr) => {
			const s = /** @type {any} */ (window).__tp.test.v1;
			await s.sessions.applySession(await s.sessions.readSessionZip(new Uint8Array(arr).buffer), { backup: false });
		}, Array.from(fs.readFileSync(file)));
		await h.eventually(() => live(G.page), (v) => nodesOf(v.graphs).length >= nodesOf(raw.graphs).length && sixOf(v.graphs).length === 0, `${slug} b: opened, no graph node of the six types is left`, 60000);
		await G.page.waitForTimeout(3000);
		const L = await live(G.page);
		h.check(JSON.stringify(L.ids.filter((id) => beforeIds.has(id))) === JSON.stringify([...beforeIds].sort()) && L.native.length === L.ids.length && L.refused.length === 0, `${slug} b: ${beforeIds.size} library instances under the old ids, ${L.ids.length} instances in all, every one read natively (${L.uses.join(', ') || 'no module in use'})`);
		// what OPENING changes is asked of the file that is opened: a game may have been edited since 1.x (towers' start
		// screen has more lines, sky-run reads its run through the module's own node). Of the 1.x file no wire is lost
		const sameKeys = Object.fromEntries(Object.keys(today.graphs).map((k) => [k, L.graphs[k] ?? { nodes: [], edges: [] }]));
		h.check(edgeKey(sameKeys) === edgeKey(today.graphs), `${slug} b: every wire of the opened file is still there, unchanged, and no other`);
		const wires = (/** @type {any} */ g) => JSON.parse(edgeKey(g)).flatMap((/** @type {any} */ [k, list]) => list.map((/** @type {string} */ w) => k + ' ' + w));
		const have = new Set(wires(sameKeys));
		const lost = wires(raw.graphs).filter((/** @type {string} */ w) => !have.has(w));
		h.check(lost.length === 0, `${slug} b: every wire of the 1.x file is among them (${wires(raw.graphs).length})${lost.length ? '; lost: ' + lost.slice(0, 4).join(', ') : ''}`);
		const was = new Map(nodesOf(today.graphs).map((n) => [n.id, n.type]));
		// the app adds one reference node per module the scene needs (main-mod-<id>, type coderef): not from the file
		const refs = nodesOf(sameKeys).filter((n) => !was.has(n.id) && n.type === 'coderef');
		const moved = nodesOf(sameKeys).filter((n) => !beforeIds.has(n.id) && !refs.includes(n) && was.get(n.id) !== n.type).map((n) => `${n.id} ${was.get(n.id) ?? 'new'} > ${n.type}`);
		const gone = nodesOf(raw.graphs).filter((n) => !was.has(n.id)).map((n) => n.id);
		h.check(moved.length === 0 && gone.length === 0 && nodesOf(sameKeys).length - refs.length === was.size, `${slug} b: every other node keeps its id and its type (${was.size} nodes, ${nodesOf(raw.graphs).length} of them from the 1.x file, ${refs.length} module reference nodes added by the app${moved.length ? '; changed: ' + moved.slice(0, 8).join(', ') : ''}${gone.length ? '; gone: ' + gone.slice(0, 8).join(', ') : ''})`);
		h.check(Object.keys(L.errors).length === 0, `${slug} b: no error on an instance after 3 s: ${JSON.stringify(L.errors).slice(0, 200)}`);

		// c: saved again, and twice = once
		const s1 = await save(G.page);
		const lib = Object.keys(s1.nodeLibrary ?? {}).sort();
		h.check(sixOf(s1.graphs).length === 0 && JSON.stringify(lib) === JSON.stringify(L.uses), `${slug} c: the save holds no graph node of the six types and one copy of each module in use (${lib.join(', ') || 'none'})`);
		const H = await h.setupPage(browser, 'H-' + slug);
		for (const id of session.modules ?? []) await h.installModule(H, id);
		if (session.modules?.length) await H.page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.modulesOpen.set(false));
		await H.page.evaluate((/** @type {any} */ p) => /** @type {any} */ (window).__tp.test.v1.sessions.applySession(p, { backup: false }), s1);
		await h.eventually(() => live(H.page), (v) => nodesOf(v.graphs).length >= nodesOf(s1.graphs).length, `${slug} c: the save opens again`, 60000);
		await H.page.waitForTimeout(1500);
		const s2 = await save(H.page);
		h.check(JSON.stringify(s2.graphs) === JSON.stringify(s1.graphs) && JSON.stringify(s2.nodeLibrary ?? null) === JSON.stringify(s1.nodeLibrary ?? null), `${slug} c: opened and saved a second time, the graphs and the library copy are the same bytes`);
		console.log(`   ${slug} sizes: 1.x session.json ${bytes(raw)} B, today's ${bytes(today)} B; saved again ${bytes(s1)} B, of which graphs ${bytes(s1.graphs)} B (1.x ${bytes(raw.graphs)} B) and embedded library ${s1.nodeLibrary ? bytes(s1.nodeLibrary) : 0} B`);
		for (const P of [G, H]) h.check(h.pageErrors(P).length === 0, `${slug} c: no page errors (${P.name ?? ''}): ${h.pageErrors(P).slice(0, 2).join(' | ')}`);
		await G.ctx?.close?.().catch(() => {});
		await H.ctx?.close?.().catch(() => {});

		// d: play-replay on the converted scene
		const rec = await record(browser, session, { scene: file, shot: path.join(OUT, `${slug}.recording.png`) });
		keep(`${slug}.recording.json`, rec);
		const states = rec.events.filter((/** @type {any} */ e) => e.ch === 'game').map((/** @type {any} */ e) => e.v);
		h.check(rec.inputs.length >= 3 && rec.samples.length >= 20 && rec.meta.notes.length === 0, `${slug} d: recorded ${rec.inputs.length} inputs, ${rec.samples.length} samples over ${rec.meta.durationMs} ms of game time (${rec.meta.notes.join('; ') || 'no notes'})`);
		h.check(states.includes('playing') && rec.events.length >= 3, `${slug} d: premise, the session really plays: reaches "playing" (${[...new Set(states)].join(' > ')}), ${rec.events.length} events, ${rec.end.substeps} physics steps`);
		const again = await replay(browser, rec, { scene: file, prepare: session.prepare, shot: path.join(OUT, `${slug}.replay.png`) });
		keep(`${slug}.replay.json`, again);
		const c = compareTraces(rec, again, { ignore: session.ignore ?? [] });
		h.check(c.equal, `${slug} d: the replay equals the recording (${c.counts.samples} samples, ${c.counts.objects} object rows, ${c.counts.events} events; largest gap ${c.max.pos.toExponential(1)} m)${c.equal ? '' : '\n' + formatDiffs(c)}`);
		const f = await frames(`${slug}.recording.png`, `${slug}.replay.png`);
		h.check(!f.error && f.fraction <= (session.frame ?? 0.002), `${slug} d: the last frame is the same picture (${(f.fraction * 100).toFixed(3)} % of pixels differ, mean ${f.mean?.toFixed?.(3)}, allowed ${((session.frame ?? 0.002) * 100).toFixed(1)} %)`);

		// e: against the old graph nodes, only where the step changed something
		if (before.length) {
			const old = await replay(browser, rec, { scene: oldFile, prepare: session.prepare, mutate: { ...OLD_GRAPHS, arg: raw.graphs }, shot: path.join(OUT, `${slug}.old.png`) });
			keep(`${slug}.old.json`, old);
			h.check(old.meta.mutated === before.length, `${slug} e: premise, the old run holds its ${before.length} graph nodes of the six types again (${old.meta.mutated})`);
			const strict = compareTraces(old, rec, { ignore: session.ignore ?? [] });
			const loose = compareTraces(old, rec, { ...LOOSE, ignore: session.ignore ?? [] });
			h.check(loose.equal, `${slug} e: today's file plays as the 1.x file with its old graph nodes did (${loose.counts.samples} samples, ${loose.counts.events} events; at the same-build tolerance ${strict.equal ? 'equal too' : strict.total + ' differences'})${loose.equal ? '' : '\n' + formatDiffs(loose)}`);
			const fo = await frames(`${slug}.old.png`, `${slug}.recording.png`);
			h.check(!fo.error && fo.fraction <= (session.frame ?? 0.002), `${slug} e: and ends on the same picture (${(fo.fraction * 100).toFixed(3)} % of pixels differ)`);
			const change = CHANGE[/** @type {keyof typeof CHANGE} */ (slug)];
			const changed = await replay(browser, rec, { scene: file, prepare: session.prepare, mutate: { ...ONE_VALUE, arg: change } });
			keep(`${slug}.changed.json`, changed);
			const cc = compareTraces(rec, changed, { ...LOOSE, ignore: session.ignore ?? [] });
			h.check(changed.meta.mutated === 1 && !cc.equal, `${slug} e: one changed value in a converted node (${change.join(' ')}) is caught: ${cc.total} differences, first: ${cc.diffs[0] ? `${cc.diffs[0].where} t=${cc.diffs[0].t} ${cc.diffs[0].key}` : 'none'}`);
		}
	}
	const owed = SLUGS.reduce((n, slug) => n + GAMES[/** @type {keyof typeof GAMES} */ (slug)], 0);
	h.check(found.length === SLUGS.length && total === owed, `part ${ONLY.length ? ONLY.join(',') : PART}: ${found.length} games, ${total} graph nodes of the six types between them (${owed} listed; jam-room's 15 are all there are)`);
	console.log(`   traces and frames: ${OUT}`);
	await h.finish(browser);
});
