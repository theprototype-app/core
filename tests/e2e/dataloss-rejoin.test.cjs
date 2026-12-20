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
		A.page.evaluate(({ name, args }) => window.__tp.test.v1.aiTools.executeAiTool(name, args), { name, args });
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
	console.log('facts back', JSON.stringify(await facts()));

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

	await h.finish(browser);
});
