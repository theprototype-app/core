// Roadmap #13 H1 follow-up — object flows must survive the autosave restore.
// The autosave scene round-trips through GLTF (exporter -> loader), and
// GLTFLoader assigns NEW uuids on parse; graphs are keyed by object uuid, so a
// restored object must come back with its ORIGINAL uuid or its flow orphans
// (the user-reported bug). Annotations share the same uuid-keying.
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');

	// --- author: box + object flow with one node, then snapshot ----------------
	const uuid = await A.page.evaluate(async () => {
		window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
		const g = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
		const box = g.children[g.children.length - 1];
		box.name = 'FlowBox';
		window.__tp.test.v1.flowGraphsCtl.createObjectGraph(box.uuid);
		window.__tp.test.v1.nodesHandler.createFlowNode(
			{ id: 'spin-saved', type: 'spin', position: { x: 0, y: 0 }, data: { type: 'spin', axis: 'y', speed: 2 } },
			box.uuid
		);
		await window.__tp.test.v1.autosave.saveNow();
		return box.uuid;
	});
	h.check(!!uuid, 'authored a box with an object flow and saved a snapshot');

	// --- a clip's shown frame stays on screen while the scene is written, and is not what is written ---------------
	const motion = await A.page.evaluate(async (id) => {
		const T = window.__tp.test.v1;
		const AP = await T.animationPreview;
		const g = await new Promise((r) => T.objectsGroup.subscribe(r)());
		const box = g.getObjectByProperty('uuid', id);
		const authored = box.position.y;
		AP.animations.set({ [id]: { active: 'default', clips: { default: AP.normalizeClip({ duration: 4, loop: 'loop', tracks: [{ id: 'y', channel: 'pos.y', keys: [{ t: 0, v: 0 }, { t: 4, v: 8 }] }] }) } } });
		AP.scrub(id, 2);
		const shown = box.position.y;
		const saving = T.autosave.saveNow();
		let done = false;
		saving.finally(() => (done = true));
		let furthest = 0;
		let writing = 0;
		while (!done) {
			if (T.autosave.isSaving()) writing++;
			furthest = Math.max(furthest, Math.abs(box.position.y - shown));
			await new Promise((r) => setTimeout(r, 0));
		}
		return { authored, shown, furthest, writing };
	}, uuid);
	h.check(motion.shown - motion.authored > 1 && motion.writing > 0, `the clip shows a frame away from the authored place, sampled while a save ran: ${JSON.stringify(motion)}`);
	h.check(motion.furthest < 1e-4, `the object stays on that frame for the whole save (moved ${motion.furthest})`);

	// --- reload + restore -------------------------------------------------------
	await h.freshReload(A);
	await h.eventually(
		() => A.page.evaluate(() => new Promise((r) => window.__tp.test.v1.autosave.restoreAvailable.subscribe((v) => r(!!v))())),
		(v) => v === true,
		'the restore offer appears after reload'
	);
	await A.page.evaluate(() => window.__tp.test.v1.autosave.restoreSnapshot());
	await A.page.waitForTimeout(1500);

	const state = await A.page.evaluate(async () => {
		const g = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
		const box = g.children.find((c) => c.name === 'FlowBox');
		let graphs; window.__tp.test.v1.flowGraphs.subscribe((v) => (graphs = v))();
		return {
			y: box?.position.y ?? null,
			boxUuid: box?.uuid ?? null,
			graphKeys: Object.keys(graphs).filter((k) => k !== 'scene'),
			nodesUnderBox: box ? (graphs[box.uuid]?.nodes?.length ?? -1) : -1
		};
	});
	h.check(!!state.boxUuid, 'the box came back from the snapshot');
	h.check(state.boxUuid === uuid, 'the restored box keeps its ORIGINAL uuid (GLTF round-trip)');
	h.check(Math.abs(state.y - motion.authored) < 1e-4, `the box came back at its authored height (${state.y}, authored ${motion.authored})`);
	h.check(state.nodesUnderBox === 1, 'the restored box still owns its flow (1 node)');

	// selecting it scopes the editor to a real graph, not the empty state
	await A.page.evaluate(async (id) => {
		window.__tp.test.v1.flowGraphClose.set(false);
		window.__tp.test.v1.objectActions.selectObject(id);
	}, state.boxUuid);
	await A.page.waitForTimeout(500);
	h.check((await A.page.locator('#flow-empty-state').count()) === 0, 'no empty state — the flow is attached');

	await h.finish(browser);
});
