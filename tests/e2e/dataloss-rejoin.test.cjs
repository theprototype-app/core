// dataloss-rejoin: a scene built before AND after a signalling drop is still the scene the AI reads and the
// file a save writes. N objects, the signalling link dies and comes back (and the page goes hidden and
// visible again), M more objects: list_scene gives N+M, the save answer counts N+M, the reopened file holds N+M.
const h = require('./helpers.cjs');

const N = 6;
const M = 4;
const DROP_MS = Number(process.env.DATALOSS_DROP_MS || 12000);
const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const tool = (/** @type {string} */ name, /** @type {any} */ args) =>
		A.page.evaluate(({ name, args }) => window.__tp.test.v1.aiTools.executeAiTool(name, args, { person: true }), { name, args });
	const facts = () =>
		A.page.evaluate(() => {
			/** @type {any} */ let g;
			window.__tp.test.v1.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
			/** @type {any} */ let scene;
			window.__tp.test.v1.globalScene.subscribe((/** @type {any} */ v) => (scene = v))();
			let meshes = 0;
			scene?.traverse((/** @type {any} */ o) => {
				if (o.isMesh && /^Drop/.test(o.name)) meshes++;
			});
			/** @type {any} */ let pc;
			window.__tp.test.v1.peers.subscribe((/** @type {any} */ v) => (pc = v))();
			return {
				children: g?.children?.length ?? -1,
				drafts: (g?.children ?? []).filter((/** @type {any} */ c) => c.userData?.__localOnly).length,
				meshes,
				group: g?.uuid,
				inScene: !!g && !!scene?.getObjectByProperty('uuid', g.uuid),
				id: pc?.peer?.id,
				open: pc?.peer?.open
			};
		});
	const make = async (/** @type {number} */ from, /** @type {number} */ count) => {
		const objects = [];
		for (let i = 0; i < count; i++) objects.push({ kind: 'primitive', primitive: 'Box', name: 'Drop' + (from + i), position: [(from + i) * 1.5 - 6, 0.5, 0] });
		return tool('create_objects', { objects });
	};
	const listed = async (/** @type {any} */ args = {}) => {
		const r = await tool('list_scene', args);
		return { n: (r?.objects ?? []).filter((/** @type {any} */ o) => /^Drop/.test(o.name ?? '')).length, r };
	};

	const made = await make(0, N);
	h.check((made?.created ?? []).filter((/** @type {any} */ c) => c.uuid).length === N, `${N} objects made`);
	const l0 = await listed();
	h.check(l0.n === N, `before the drop list_scene gives ${N} (${l0.n})`);
	console.log('facts before', JSON.stringify(await facts()));

	// ---- the signalling link dies; the page goes hidden
	await A.page.context().setOffline(true);
	await A.page.evaluate(() => {
		/** @type {any} */ let pc;
		window.__tp.test.v1.peers.subscribe((/** @type {any} */ v) => (pc = v))();
		try {
			const ws = pc.peer._socket._socket;
			ws?.close();
			ws?.onclose?.(new CloseEvent('close', { code: 1006, reason: 'dataloss-rejoin' }));
		} catch {}
		Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
		Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
		document.dispatchEvent(new Event('visibilitychange'));
	});
	await wait(DROP_MS);
	console.log('facts down', JSON.stringify(await facts()));
	await A.page.context().setOffline(false);
	await A.page.evaluate(() => {
		Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
		Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
		document.dispatchEvent(new Event('visibilitychange'));
		window.dispatchEvent(new Event('online'));
	});
	await h.eventually(facts, (f) => f.open === true, 'the signalling link is back', 60000).catch(() => {});
	const back = await facts();
	console.log('facts back', JSON.stringify(back));
	h.check(back.open === true, `the signalling link dropped and came back (open ${back.open})`);

	const more = await make(N, M);
	h.check((more?.created ?? []).filter((/** @type {any} */ c) => c.uuid).length === M, `${M} more objects made after the rejoin (${JSON.stringify(more).slice(0, 200)})`);
	const f1 = await facts();
	console.log('facts after', JSON.stringify(f1));
	const l1 = await listed();
	h.check(l1.n === N + M, `after the rejoin list_scene gives ${N + M} (${l1.n}; ${JSON.stringify(l1.r).slice(0, 200)})`);
	const lb = await listed({ brief: true });
	h.check(lb.n === N + M, `and the brief read too (${lb.n})`);
	h.check(f1.meshes === N + M, `${N + M} are drawn (${f1.meshes})`);

	const saved = await tool('scene', { action: 'save', name: 'dataloss-rejoin' });
	h.check(saved?.saved === true, `the save saves (${JSON.stringify(saved).slice(0, 300)})`);
	h.check(saved?.objectCount === N + M, `the save answer counts ${N + M} objects (${saved?.objectCount})`);
	h.check(Number(saved?.bytes) > 0, `and says its bytes (${saved?.bytes})`);

	// the stores hold a root the renderer does not draw (what a remount leaves behind): the list and the save
	// follow the drawn root instead of answering an empty scene
	await A.page.evaluate(() => {
		const og = window.__tp.test.v1.objectsGroup;
		let g = null;
		og.subscribe((/** @type {any} */ v) => (g = v))();
		const stale = new g.constructor();
		stale.name = 'sceneObjects';
		window.__staleRoot = stale;
		og.set(stale);
	});
	const l2 = await listed({ brief: true });
	h.check(l2.n === N + M, `with a stale root in the stores list_scene still gives ${N + M} (${l2.n}; ${JSON.stringify(l2.r).slice(0, 160)})`);
	h.check(typeof l2.r?.note === 'string' && /put right/.test(l2.r.note), `and says the scene data was put right (${l2.r?.note})`);
	await A.page.evaluate(() => {
		const og = window.__tp.test.v1.objectsGroup;
		og.set(window.__staleRoot);
	});
	await A.page.waitForTimeout(5200);
	const saved2 = await tool('scene', { action: 'save', name: 'dataloss-rejoin' });
	h.check(saved2?.saved === true && saved2?.objectCount === N + M, `a save from a stale root writes the drawn ${N + M} objects (${JSON.stringify(saved2).slice(0, 200)})`);
	h.check(Number(saved2?.bytes) > Number(saved?.bytes) * 0.5, `at a whole file's size (${saved2?.bytes} vs ${saved?.bytes})`);

	// the file itself: another scene, then this one opened again from the Library holds every object
	const away = await tool('scene', { action: 'new', name: 'dataloss-rejoin-other', unsaved: 'discard' });
	const l5 = await listed({ brief: true });
	h.check(l5.n === 0, `a new scene is open and holds none of them (${l5.n}; ${JSON.stringify(away).slice(0, 200)})`);
	const again = await tool('scene', { action: 'open', name: 'dataloss-rejoin', unsaved: 'discard' });
	await h.eventually(() => listed({ brief: true }), (l) => l.n === N + M, 'the reopened scene lists its objects', 30000).catch(() => {});
	const l6 = await listed({ brief: true });
	h.check(l6.n === N + M, `the reopened file holds ${N + M} (${l6.n}; ${JSON.stringify(again).slice(0, 200)})`);

	// every object a draft: drafts stay out of a file by design, so the rest of the scene saves, and the answer
	// says the file holds no objects and why (never a bare "saved")
	await A.page.evaluate(() => {
		let g = null;
		window.__tp.test.v1.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
		for (const c of g.children) c.userData.__localOnly = true;
	});
	await A.page.waitForTimeout(5200);
	const saved3 = await tool('scene', { action: 'save', name: 'dataloss-rejoin' });
	h.check(
		saved3?.saved === true && saved3?.objectCount === 0 && saved3?.leftOut?.drafts === N + M && /0 of the/.test(String(saved3?.warning)),
		`a save of only drafts answers objectCount 0, leftOut and a warning (${JSON.stringify(saved3).slice(0, 300)})`
	);
	const l3 = await listed({ brief: true });
	h.check(l3.r?.notSaved?.drafts === N + M, `and list_scene says ${N + M} drafts are not saved (${JSON.stringify(l3.r?.notSaved)})`);
	// one draft among shared objects: saved, with the count and a warning
	await A.page.evaluate(() => {
		let g = null;
		window.__tp.test.v1.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
		g.children.forEach((/** @type {any} */ c, /** @type {number} */ i) => {
			if (i) delete c.userData.__localOnly;
		});
	});
	await A.page.waitForTimeout(5200);
	const saved4 = await tool('scene', { action: 'save', name: 'dataloss-rejoin' });
	h.check(saved4?.saved === true && saved4?.objectCount === N + M - 1 && saved4?.leftOut?.drafts === 1 && typeof saved4?.warning === 'string', `one draft left out: saved with objectCount ${N + M - 1}, leftOut and a warning (${JSON.stringify(saved4).slice(0, 260)})`);


	await h.finish(browser);
});
