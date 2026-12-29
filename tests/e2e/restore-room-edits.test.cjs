// What the answer to the restore offer does to edits the session made while this tab was away (ANSWER=dismiss
// runs the same rows with Dismiss).
// A and B share a scene; A saves its draft and goes away; B moves + renames the model, moves + renames a box,
// deletes a box and changes a key; A comes back, joins, answers Restore. Each row: A and B agree AND hold B's edit.
const h = require('./helpers.cjs');
const { mixamoGlb } = require('./characterFixtures.cjs');

const read = (page, ids) =>
	page.evaluate((ids) => {
		const s = window.__tp.test.v1;
		let g; s.objectsGroup.subscribe((v) => (g = v))();
		const o = (u) => g.getObjectByProperty('uuid', u);
		const pos = (u) => (o(u) ? o(u).position.toArray().map((v) => +v.toFixed(2)) : null);
		const set = s.animationPreview.getAnimSet(ids.keyed);
		const clip = set ? set.clips[set.active] ?? Object.values(set.clips)[0] : null;
		return { rigPos: pos(ids.rig), rigName: o(ids.rig)?.name ?? null, boxPos: pos(ids.keep), boxName: o(ids.keep)?.name ?? null, gone: !o(ids.gone), key: clip?.tracks[0]?.keys[0]?.v ?? null, made: !!o(ids.made) };
	}, ids);

h.run(async () => {
	const browser = await h.launch({ args: [...h.GPU_ARGS] });
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	const glb = await mixamoGlb(A.page, {});
	await A.page.evaluate(async ({ bytes }) => window.__tp.test.v1.fileHandler.importFile(new File([new Uint8Array(bytes)], 'Ana.glb'), 'Ana', undefined, [0, 0, 0]), { bytes: glb });
	await A.page.evaluate(() => window.__tp.test.v1.aiTools.executeAiTool('create_objects', { objects: ['Keep', 'Gone', 'Keyed'].map((name, i) => ({ kind: 'primitive', primitive: 'Box', name, position: [i * 2 - 2, 0.5, -3] })) }));
	const uuidOf = (page, name) => page.evaluate((n) => { let g; window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))(); return g.children.find((c) => c.name === n)?.uuid ?? null; }, name);
	await h.eventually(() => uuidOf(B.page, 'Ana'), (u) => !!u, 'B holds Ana', 60000);
	await h.eventually(() => uuidOf(B.page, 'Keyed'), (u) => !!u, 'B holds the boxes', 30000);
	const ids = { rig: await uuidOf(A.page, 'Ana'), keep: await uuidOf(A.page, 'Keep'), gone: await uuidOf(A.page, 'Gone'), keyed: await uuidOf(A.page, 'Keyed'), made: 'none' };
	await A.page.evaluate((u) => { const s = window.__tp.test.v1; let g; s.objectsGroup.subscribe((v) => (g = v))(); s.animationPreview.addTrack(u, 'pos.y', g.getObjectByProperty('uuid', u)); }, ids.keyed);
	await h.eventually(() => read(B.page, ids), (r) => r.key !== null, 'B holds the key', 30000);
	const before = await read(A.page, ids);
	console.log('BEFORE A ' + JSON.stringify(before));
	await A.page.evaluate(() => window.__tp.test.v1.autosave.saveNow());
	await h.eventually(() => A.page.evaluate(() => window.__tp.test.v1.autosave.isDirty()), (d) => d === false, 'A: the draft is written', 30000);

	// A goes away; B edits meanwhile
	const url = A.page.url();
	await A.page.goto('about:blank');
	await h.sleep(1500);
	const edited = await B.page.evaluate(async (ids) => {
		const s = window.__tp.test.v1;
		await s.aiTools.executeAiTool('update_objects', { updates: [{ uuid: ids.rig, position: [3, 0, 0] }, { uuid: ids.keep, position: [0, 0.5, 4] }] });
		s.objectActions.renameObject(ids.rig, 'Bea');
		s.objectActions.renameObject(ids.keep, 'Kept2');
		s.objectActions.deleteObjectsByUuid([ids.gone]);
		const set = s.animationPreview.getAnimSet(ids.keyed);
		const id = set.active ?? Object.keys(set.clips)[0];
		const t = set.clips[id].tracks[0];
		s.animationPreview.updateKey(ids.keyed, t.id, 0, { v: 2.5 }, id);
		await s.aiTools.executeAiTool('create_objects', { objects: [{ kind: 'primitive', primitive: 'Cone', name: 'MadeMeanwhile', position: [4, 0.5, 4] }] });
		let g; s.objectsGroup.subscribe((v) => (g = v))();
		return g.children.find((c) => c.name === 'MadeMeanwhile')?.uuid ?? null;
	}, ids);
	ids.made = edited;
	const want = await read(B.page, ids);
	console.log('WANT (B after its edits) ' + JSON.stringify(want));
	h.check(want.rigName === 'Bea' && want.rigPos?.[0] === 3 && want.boxName === 'Kept2' && want.boxPos?.[2] === 4 && want.gone && want.key === 2.5 && want.made, 'B made its six edits');

	// A comes back, joins and restores
	const since = Date.now();
	await A.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 });
	await h.waitForBoot(A.page, 'A back', { since });
	await h.eventually(() => read(A.page, ids), (r) => !!r.rigPos, 'A: the session brought the model', 60000).catch(() => {});
	console.log('A BEFORE RESTORE ' + JSON.stringify(await read(A.page, ids)));
	const ANSWER = process.env.ANSWER === 'dismiss' ? 'dismiss' : 'restore';
	console.log('ANSWER ' + ANSWER);
	await h.answerRestore(A, ANSWER, 20000);
	if (ANSWER === 'restore') await A.page.evaluate(() => window.__tp.test.v1.autosave.restoreSettled().then(() => true));
	await h.sleep(4000);
	const a = await read(A.page, ids);
	const b = await read(B.page, ids);
	console.log('A AFTER ' + JSON.stringify(a));
	console.log('B AFTER ' + JSON.stringify(b));
	const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
	for (const [k, label] of [['rigPos', 'the model stays where the session moved it'], ['rigName', 'the model keeps its new name'], ['boxPos', 'the box stays where the session moved it'], ['boxName', 'the box keeps its new name'], ['gone', 'the deleted box stays deleted'], ['key', 'the changed key stays changed'], ['made', 'what was made meanwhile is there']]) {
		h.check(same(a[k], want[k]), `A: ${label} (A ${JSON.stringify(a[k])}, wanted ${JSON.stringify(want[k])})`);
		h.check(same(b[k], want[k]), `B: ${label} (B ${JSON.stringify(b[k])}, wanted ${JSON.stringify(want[k])})`);
	}
	await h.finish(browser);
});
