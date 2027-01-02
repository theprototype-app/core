// 92-menus — THE SAVE FILE STAYS COMPATIBLE (GC5 is a save-touching lane: the int's rule).
//
//   A. an OLD scene loads unchanged: an official scene saved by an earlier release, loaded and saved again,
//      has the same physics block and NO `play.menus` appears.
//   C. this lane writes a scene WITH menus (title, saves, auto-admit) to MENUS_OUT (default
//      test-results/92-menus/menus-92.tpscene) and reads it back.
//   B. a file SAVED BY THIS LANE opens in the newest release: run this suite against the release's dev
//      server with MENUS_FILE=<the zip C wrote>; the scene loads and `play.menus` rides a re-save untouched
//      (the older normalizer keeps unknown play keys verbatim).
// Scenes: SHELL_SCENES_DIR=<dir with <slug>/scene.tpscene>, else the sibling scenes checkout (games/<slug>).
const h = require('./helpers.cjs');
const fs = require('fs');
const path = require('path');

const { check } = h;
const SUITE_LIMIT_MS = Number(process.env.SUITE_LIMIT_MS || 240000);
setTimeout(() => {
	console.error(`SUITE TIMEOUT after ${SUITE_LIMIT_MS / 1000} s`);
	process.kill(process.pid, 'SIGKILL');
}, SUITE_LIMIT_MS).unref();
process.on('exit', (c) => c && process.kill(process.pid, 'SIGKILL'));
const SCENES_REPO = [path.resolve(__dirname, '../../../theprototype.app-scenes'), path.resolve(__dirname, '../../../scenes')].find((p) => fs.existsSync(p));
const SLUG = process.env.PLAY_SLUG || 'stars-room';
const oldScene = (() => {
	// the published 1.96 file first: the scenes checkout holds the 2.0 re-save, which is not an old scene any more
	const kept = path.join(__dirname, '..', 'fixtures', 'builtin-1.96', 'games', SLUG, 'scene.tpscene');
	if (!process.env.PLAY_SLUG && fs.existsSync(kept)) return kept;
	const dir = process.env.SHELL_SCENES_DIR;
	const p = dir ? path.join(dir, SLUG, 'scene.tpscene') : SCENES_REPO && path.join(SCENES_REPO, 'games', SLUG, 'scene.tpscene');
	return p && fs.existsSync(p) ? p : null;
})();
const OUT = process.env.MENUS_OUT || path.resolve(__dirname, '../../test-results/92-menus/menus-92.tpscene');
const MENUS = { title: { title: 'Compat Title', subtitle: 'saved by 92-menus', background: 'color', color: '#203040' }, saves: { on: true }, autoAdmit: true };

/** load zip bytes in the editor and save again; returns the file's and the re-saved blocks */
async function roundTrip(page, bytes) {
	return page.evaluate(async (arr) => {
		const S = window.__tp.test.v1.sessions;
		const within = (p, ms, what) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(what + ' did not finish in ' + ms / 1000 + ' s; dialog: ' + (document.querySelector('[role=dialog],[role=alertdialog]')?.textContent?.trim().slice(0, 120) ?? 'none'))), ms))]);
		const before = await within(S.importSessionZip(new Uint8Array(arr).buffer), 30000, 'import');
		if (!before) throw new Error('import was cancelled');
		await within(S.applySession(before), 60000, 'apply');
		await new Promise((r) => setTimeout(r, 2500));
		const after = S.buildSessionPayload('again', { thumbnail: false });
		const strip = (o) => JSON.parse(JSON.stringify(o ?? null, (k, v) => (k === 'changedAt' || k === 'ts' ? undefined : v)));
		let live;
		window.__tp.test.v1.scenePhysics.scenePhysicsState_.subscribe((x) => (live = x))();
		// every flow node by graph, with its data: a node an older build does not know (Dialogue) must ride verbatim
		const nodesOf = (p) => {
			const g = p?.graphs ?? p?.nodes?.graphs ?? {};
			const out = [];
			for (const [, doc] of Object.entries(g)) for (const n of doc?.nodes ?? []) out.push({ type: n.type, data: strip(n.data) });
			return out.sort((a, b) => (a.type + JSON.stringify(a.data) < b.type + JSON.stringify(b.data) ? -1 : 1));
		};
		return { count: after.count, physicsBefore: strip(before.physics), physicsAfter: strip(after.physics), liveMenus: strip(live?.play?.menus ?? null), nodesBefore: nodesOf(before), nodesAfter: nodesOf(after) };
	}, Array.from(bytes));
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	A.page.on('crash', () => console.error('page crashed'));

	if (process.env.MENUS_FILE) {
		// B — this lane's file in whichever build serves the page (the newest release for the proof)
		const r = await roundTrip(A.page, fs.readFileSync(process.env.MENUS_FILE));
		console.log('B', JSON.stringify({ count: r.count, menus: r.physicsAfter?.play?.menus ?? null }));
		check(r.count >= 1, `B: the lane's scene loads (${r.count} objects)`);
		// MENUS_FILE_ANY=1: any union-saved file (92-int: the Starter game template) — its own menus, not the fixture's
		if (process.env.MENUS_FILE_ANY === '1') check(!!r.physicsBefore?.play?.menus, 'B: the file carries menus');
		else check(JSON.stringify(r.physicsBefore?.play?.menus) === JSON.stringify(MENUS_NORMALIZED()), 'B: the file carries the lane\'s menus');
		const types = r.nodesBefore.map((n) => n.type);
		console.log('B nodes', JSON.stringify(types));
		if (process.env.EXPECT_NODE) check(types.includes(process.env.EXPECT_NODE), `B: the file has a ${process.env.EXPECT_NODE} node`);
		// every node the file has rides a re-save with its data; loading may ADD only the main graph's Object flow
		// containers for objects that carry their own flow (1.75.0 does the same with this file: A/B in 92-int ss2)
		const seen = r.nodesBefore.map((n) => JSON.stringify(n));
		const extra = r.nodesAfter.filter((n) => { const k = JSON.stringify(n); const i = seen.indexOf(k); if (i < 0) return true; seen.splice(i, 1); return false; });
		if (extra.length || seen.length) console.log('B node diff', JSON.stringify({ added: extra, lost: seen.map((x) => JSON.parse(x)) }).slice(0, 1500));
		check(seen.length === 0, `B: every flow node rides a re-save with its data (${r.nodesBefore.length} -> ${r.nodesAfter.length}, lost ${seen.length})`);
		check(extra.every((n) => n.type === 'objectflow'), `B: a re-save adds nothing but Object flow containers (${extra.map((n) => n.type).join(', ') || 'none'})`);
		check(JSON.stringify(r.physicsAfter?.play?.menus) === JSON.stringify(r.physicsBefore?.play?.menus), 'B: play.menus rides through a re-save untouched');
		const rest = (p) => JSON.stringify({ ...(p ?? {}), play: { ...(p?.play ?? {}), menus: undefined } });
		check(rest(r.physicsAfter) === rest(r.physicsBefore), 'B: the rest of the physics block re-saves unchanged');
		return h.finish(browser);
	}

	// A — an old official scene
	if (!oldScene) check(false, `the ${SLUG} scene is available to the suite`);
	else {
		const r = await roundTrip(A.page, fs.readFileSync(oldScene));
		check(r.count >= 1, `A: the old scene loads (${r.count} objects)`);
		// 197-int (owner ruling, read old, write new): the re-save adds play.feet 'capsule' (the old eye height, now written out) and nothing else
		const lessFeet = (/** @type {any} */ p) => JSON.stringify(p && p.play ? { ...p, play: Object.fromEntries(Object.entries(p.play).filter(([k]) => k !== 'feet')) } : p);
		check(r.physicsAfter?.play?.feet === 'capsule', `A: the re-save writes the old eye height out (play.feet ${r.physicsAfter?.play?.feet})`);
		check(lessFeet(r.physicsAfter) === lessFeet(r.physicsBefore), `A: the rest of its physics block re-saves unchanged (${JSON.stringify(r.physicsAfter?.play ?? null).slice(0, 160)})`);
		check(!('menus' in (r.physicsAfter?.play ?? {})), 'A: no play.menus appears');
		check(r.liveMenus === null, 'A: no menus at run time (the 1.74 pause menu)');
	}

	// C — the lane writes a scene with menus
	const bytes = await A.page.evaluate(async (menus) => {
		const s = window.__tp.test.v1;
		await s.commandsHandler.sceneCommand('/create box');
		await new Promise((r) => setTimeout(r, 400));
		s.scenePhysics.setScenePhysics({ play: { menus } });
		const zip = await s.sessions.exportSessionZip(s.sessions.buildSessionPayload('menus 92', { thumbnail: false }));
		const back = await s.sessions.importSessionZip(zip.buffer);
		window.__e2eBack = back.physics?.play?.menus ?? null;
		return Array.from(zip);
	}, MENUS);
	const back = await A.page.evaluate(() => window.__e2eBack);
	fs.mkdirSync(path.dirname(OUT), { recursive: true });
	fs.writeFileSync(OUT, Buffer.from(bytes));
	check(JSON.stringify(back) === JSON.stringify(MENUS_NORMALIZED()), 'C: the menus survive the .tpscene round trip (' + JSON.stringify(back) + ')');
	console.log('C wrote ' + OUT + ' (' + bytes.length + ' bytes)');
	await h.finish(browser);
});

/** what normalizeGameMenus makes of MENUS (v1) */
function MENUS_NORMALIZED() {
	return { v: 1, title: { on: true, title: 'Compat Title', subtitle: 'saved by 92-menus', background: 'color', color: '#203040', editor: true }, saves: { on: true }, autoAdmit: true };
}
