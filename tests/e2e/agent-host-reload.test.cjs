// THE HOST RELOADS WITH ONLY AN AI AGENT'S PAGE CONNECTED. The agent's page still holds the session's scene;
// the host's page comes back empty (its tab was put away and no copy is restored). The scene must come back
// to the host from the agent's page, and a save the AI asks for must never write an empty file as a success.
// A = the host (a person), B = an agent's page (agentApi, joins A).
//   1  the agent joins and builds; both pages hold the scene
//   2  the host reloads, with nothing to restore: it is linked again and holds the whole scene again
//   3  the AI saves: the answer counts the objects, and the host's file holds them
//   4  the guard alone: the host's page holds nothing while the agent's page does (staged), a save is refused
// Run: APP_URL=... node tests/e2e/agent-host-reload.test.cjs
const h = require('./helpers.cjs');

const inPage = (/** @type {any} */ p, /** @type {string} */ body, /** @type {any} */ arg) =>
	p.page.evaluate(
		(/** @type {[string, any]} */ [src, a]) => {
			const S = window.__tp.test.v1;
			/** @type {any} */ let pc;
			S.peers.subscribe((/** @type {any} */ v) => (pc = v))();
			/** @type {any} */ let g;
			S.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
			return Object.getPrototypeOf(async function () {}).constructor('S', 'pc', 'g', 'arg', src)(S, pc, g, a);
		},
		[body, arg ?? null]
	);
const status = (/** @type {any} */ p) => p.page.evaluate(() => window.tpAgent.status());
const exec = (/** @type {any} */ p, /** @type {string} */ name, /** @type {any} */ args) =>
	p.page.evaluate((/** @type {[string, any]} */ [n, a]) => window.tpAgent.exec(n, a), [name, args]);
const uuids = (/** @type {any} */ p) => inPage(p, 'return (g?.children ?? []).map((o) => o.uuid).sort();').catch(() => []);
const open = (/** @type {any} */ p) => inPage(p, 'return [...(pc?.openedPeers ?? [])];').catch(() => []);
const same = (/** @type {string[]} */ a, /** @type {string[]} */ b) => a.length === b.length && a.every((u, i) => u === b[i]);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A-host');
	await inPage(A, "S.commandsHandler.sceneCommand('/create box'); S.commandsHandler.sceneCommand('/create sphere'); S.objectActions.deselectObject();");
	const B = await h.setupPageQuiet(browser, 'B-agent', [A], { storage: { agentApi: '1' } });
	await B.page.waitForFunction(() => !!window.tpAgent, null, { timeout: 30000 });

	console.log('\n=== 1. the agent joins and builds ===');
	await h.connect(B, A);
	const cloud = await inPage(A, 'let r; S.cloudHooks.rolesInfo.subscribe((x) => (r = x))(); if (r) r.setRole(arg, "editor"); return !!r;', B.id);
	console.log('build: ' + (cloud ? 'CLOUD' : 'OSS'));
	await h.eventually(() => status(B), (st) => st?.joined === true && st.canEdit && st.host === A.id, '1.1 the agent joined the host', 30000);
	const made = await exec(B, 'create_objects', { objects: [1, 2, 3].map((i) => ({ kind: 'primitive', primitive: 'Box', name: 'Built' + i, position: [i * 1.5, 0.5, 2] })) });
	h.check((made?.created ?? []).filter((/** @type {any} */ c) => c.uuid).length === 3, `1.2 the agent built three objects (${JSON.stringify(made).slice(0, 160)})`);
	await h.eventually(() => uuids(A), (u) => u.length === 5, '1.3 the host holds the five objects', 20000);
	const scene = await uuids(A);
	h.check(same(scene, await uuids(B)), "1.4 premise: the agent's page holds the same five");

	console.log('\n=== 2. the host reloads with nothing to restore ===');
	// a tab the system put away: no copy on disk, and none written on the way out
	await inPage(A, 'S.autosave.autosaveEnabled.set(false); await S.autosave.clearSavedSession();');
	await h.freshReload(A, { atLeast: 180000, label: 'host reload' });
	await h.answerRestore(A, 'dismiss').catch(() => false);
	await h.eventually(async () => (await open(A)).includes(B.id) && (await open(B)).includes(A.id), (v) => v, '2.1 host and agent are linked again', 120000);
	const st = await status(B);
	h.check(st?.host === A.id && st.joined === true, `2.2 the agent is in the host's session (${JSON.stringify({ host: st?.host, joined: st?.joined })})`);
	h.check(same(await uuids(B), scene), "2.3 premise: the agent's page still holds the five objects");
	await h.eventually(() => uuids(A), (u) => same(u, scene), '2.4 the host holds the five objects again', 30000);

	console.log('\n=== 3. the AI saves ===');
	// the host says it offers saving a moment after the link is back: asked again until it does
	const save = async (/** @type {RegExp} */ notYet) => {
		/** @type {any} */ let answer;
		for (const t = Date.now(); Date.now() - t < 40000; await B.page.waitForTimeout(1500)) {
			answer = await exec(B, 'scene', { action: 'save', name: 'Agent host reload' });
			if (!notYet.test(String(answer?.error ?? ''))) break;
		}
		return answer;
	};
	const saved = await save(/does not offer saving|wait a few seconds/);
	console.log('  save answer: ' + JSON.stringify(saved).slice(0, 300));
	h.check(saved?.saved === true && saved.objectCount === 5, `3.1 the save answer counts five objects (${saved?.objectCount}, ${saved?.error ?? 'no error'})`);
	const hostCount = (await uuids(A)).length;
	h.check(hostCount === 5, `3.2 and the host's page, where the file was written, holds five (${hostCount})`);

	console.log('\n=== 4. the guard alone: an empty host page beside a full agent page ===');
	// staged: the host's objects leave its page with no message (the state a reload used to leave)
	await inPage(A, 'for (const o of [...g.children]) g.remove(o); S.objectsGroup.update((v) => v);');
	await A.page.waitForTimeout(4000); // past the gap between two saves
	h.check((await uuids(A)).length === 0 && (await uuids(B)).length === 5, '4.1 premise: the host page holds nothing, the agent page five');
	const refused = await save(/wait a few seconds/);
	console.log('  save answer: ' + JSON.stringify(refused).slice(0, 300));
	h.check(refused?.saved !== true && /none of the 5 objects/.test(String(refused?.error)), `4.2 the save is refused with the reason (${refused?.error})`);
	h.check((await uuids(B)).length === 5, "4.3 and the agent's page still holds its five objects");

	for (const p of [A, B]) {
		const errs = h.pageErrors(p);
		h.check(errs.length === 0, 'no page errors: ' + JSON.stringify(errs.slice(0, 3)));
	}
	await h.finish(browser);
});
