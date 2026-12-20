// RECONNECT KEEPS THE NEWEST COPY. Two peers hold the same objects; the link between them goes away for a
// few seconds and each goes on working. When the link is back each object must end, on BOTH pages, as the
// copy that was changed last, and an object removed while apart must stay removed.
//   1  a hard drop (net-drop's shim: the network is gone and the peer connection is closed, so nothing sent
//      meanwhile arrives). During it: A moves an existing box, B moves an existing sphere, A removes the cylinder,
//      both move the cone (B last). After the heal both pages agree, and nothing rolls back.
//   2  the host's page comes back from a reload and restores an OLDER autosave (a tab the system put away:
//      nothing was written after the copy). What the guest changed and removed since then stands on both pages.
// Run: APP_URL=... node tests/e2e/reconnect-newest.test.cjs
const h = require('./helpers.cjs');
const { dropShim } = require('./dropShim.cjs');

const DROP_MS = Number(process.env.NETDROP_MS || 5000);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { init: dropShim });
	const B = await h.setupPage(browser, 'B', { init: dropShim });

	const inPage = (/** @type {any} */ p, /** @type {string} */ body, /** @type {any} */ arg) =>
		p.page.evaluate(
			(/** @type {[string, any]} */ [src, a]) => {
				const S = window.__tp.test.v1;
				/** @type {any} */ let pc;
				S.peers.subscribe((/** @type {any} */ v) => (pc = v))();
				/** @type {any} */ let g;
				S.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
				return new Function('S', 'pc', 'g', 'arg', src)(S, pc, g, a);
			},
			[body, arg ?? null]
		);
	const create = (/** @type {any} */ p, /** @type {string} */ shape) =>
		inPage(p, "S.commandsHandler.sceneCommand('/create ' + arg); return g.children[g.children.length - 1].uuid;", shape);
	/** x of an object on a page, null when the page does not hold it */
	const xOf = (/** @type {any} */ p, /** @type {string} */ uuid) =>
		inPage(p, "const o = g?.getObjectByProperty('uuid', arg); return o ? Math.round(o.position.x * 100) / 100 : null;", uuid);
	/** a move as the gizmo's release sends it: applied here, then sent */
	const move = (/** @type {any} */ p, /** @type {string} */ uuid, /** @type {number} */ x) =>
		inPage(
			p,
			"const o = g.getObjectByProperty('uuid', arg[0]); o.position.x = arg[1]; o.updateMatrix(); pc.send({ type: 'move', uuid: o.uuid, pos: o.position.toArray(), rot: o.rotation.toArray(), scale: o.scale.toArray() });",
			[uuid, x]
		);
	const remove = (/** @type {any} */ p, /** @type {string} */ uuid) => inPage(p, "S.commandsHandler.sceneCommand('/clear ' + arg);", uuid);
	const deselect = (/** @type {any} */ p) => inPage(p, 'S.objectActions.deselectObject();');
	const openTo = (/** @type {any} */ p, /** @type {string} */ id) => inPage(p, 'return !!pc.connections[arg]?.open && pc.openedPeers.has(arg);', id);
	const signalingUp = (/** @type {any} */ p) => inPage(p, 'return !!pc.peer && !pc.peer.disconnected && pc.peer.open !== false;');
	const both = async (/** @type {string} */ uuid) => [await xOf(A, uuid), await xOf(B, uuid)];
	/** both pages hold `uuid` at `x` (null = neither holds it), and still do a little later */
	const settles = async (/** @type {string} */ uuid, /** @type {number | null} */ x, /** @type {string} */ label) => {
		await h.eventually(() => both(uuid), (v) => v[0] === x && v[1] === x, label, 20000);
		await A.page.waitForTimeout(2500);
		const later = await both(uuid);
		h.check(later[0] === x && later[1] === x, `${label}, and it stays (${JSON.stringify(later)})`);
	};

	const box = await create(A, 'box');
	const sphere = await create(A, 'sphere');
	const cylinder = await create(A, 'cylinder');
	const cone = await create(A, 'cone');
	const kept = await create(A, 'torus');
	await deselect(A);
	await h.connect(B, A);
	for (const u of [box, sphere, cylinder, cone, kept])
		await h.eventually(() => xOf(B, u), (v) => v !== null, 'premise: B holds the object ' + u.slice(0, 6), 30000);
	await h.eventually(() => openTo(A, B.id), (v) => v, 'premise: A holds an open conn to B');
	await h.eventually(() => openTo(B, A.id), (v) => v, 'premise: B holds an open conn to A');
	await move(A, kept, 2);
	await h.eventually(() => xOf(B, kept), (v) => v === 2, 'premise: a move replicates before any drop');

	console.log('\n=== 1. a hard drop: each side changes objects both hold ===');
	const t0 = Date.now();
	for (const p of [A, B]) await p.page.context().setOffline(true);
	for (const p of [A, B])
		await inPage(
			p,
			`window.__drop.holding = true; window.__drop.sigHolding = true; window.__drop.ice('disconnected');
			try { const ws = pc.peer._socket._socket; ws?.close(); ws?.onclose?.(new CloseEvent('close', { code: 1006, reason: 'net-drop' })); } catch {}`
		);
	let cut = false;
	for (const t = Date.now(); !cut && Date.now() - t < 3000; await A.page.waitForTimeout(150)) cut = !(await signalingUp(A)) && !(await signalingUp(B));
	h.check(cut, '1.0 premise: the signaling link is down on both pages');
	await inPage(A, 'pc.connections[arg]?.peerConnection?.close();', B.id);
	await A.page.waitForTimeout(800);
	await move(A, box, 7);
	await move(B, sphere, -7);
	await remove(A, cylinder);
	await move(A, cone, 3);
	await A.page.waitForTimeout(1200);
	await move(B, cone, -3); // the later change of the two
	const made = await create(B, 'sphere');
	await deselect(B);
	h.check((await xOf(B, box)) !== 7 && (await xOf(A, sphere)) !== -7 && (await xOf(B, cylinder)) !== null, '1.0 premise: nothing crossed during the drop');
	h.check((await xOf(A, cylinder)) === null, '1.0 premise: the cylinder is gone on the page that removed it');
	while (Date.now() - t0 < DROP_MS) await A.page.waitForTimeout(250);
	for (const p of [A, B]) await inPage(p, 'window.__drop.ice(null); window.__drop.release(); window.__drop.sigHolding = false;');
	for (const p of [A, B]) await p.page.context().setOffline(false);
	await h.eventually(async () => (await openTo(A, B.id)) && (await openTo(B, A.id)), (v) => v, '1.1 the conn is open both ways again', 60000);
	await h.eventually(() => xOf(A, made), (v) => v !== null, '1.2 an object made during the drop reaches the other page', 20000);
	await settles(box, 7, "1.3 A's move of the box stands on both pages");
	await settles(sphere, -7, "1.4 B's move of the sphere stands on both pages");
	await settles(cylinder, null, '1.5 the cylinder A removed is gone on both pages');
	await settles(cone, -3, '1.6 the cone both moved ends as the later move on both pages');
	await settles(kept, 2, '1.7 an object nobody touched is unchanged');
	await move(B, kept, 4);
	await h.eventually(() => xOf(A, kept), (v) => v === 4, '1.8 an edit after the heal replicates', 15000);

	console.log('\n=== 2. the host comes back from a reload with an older autosave ===');
	// the copy on disk is written now; nothing after it is (a page the system put away writes nothing more)
	await inPage(A, 'return S.autosave.saveNow();');
	await A.page.waitForTimeout(1500);
	await inPage(A, 'S.autosave.autosaveEnabled.set(false);');
	await move(B, box, 9);
	await remove(B, sphere);
	const late = await create(B, 'box');
	await deselect(B);
	await h.eventually(async () => [await xOf(A, box), await xOf(A, sphere), await xOf(A, late)], (v) => v[0] === 9 && v[1] === null && v[2] !== null, "2.0 premise: the guest's changes reached the host before its reload", 15000);
	await h.freshReload(A, { atLeast: 180000, label: 'A reload' });
	const asked = await A.page
		.waitForFunction(() => {
			/** @type {any} */ let v;
			window.__tp?.test.v1?.autosave?.restoreAvailable?.subscribe((/** @type {any} */ x) => (v = x))();
			return !!v;
		}, null, { timeout: 30000, polling: 250 })
		.then(() => true)
		.catch(() => false);
	h.check(asked, '2.1 premise: the host is offered its autosave');
	for (const until = Date.now() + 120000; asked && Date.now() < until; ) {
		const open = await A.page.evaluate(() => {
			/** @type {any} */ let v;
			window.__tp.test.v1.autosave.restoreAvailable.subscribe((/** @type {any} */ x) => (v = x))();
			return !!v || !!document.querySelector('#restore-session-modal[open]');
		});
		if (!open) break;
		await A.page.evaluate(() => /** @type {HTMLElement | null} */ (document.querySelector('#restore-session-restore'))?.click()).catch(() => {});
		await A.page.waitForTimeout(2000);
	}
	await inPage(A, 'S.autosave.autosaveEnabled.set(true);');
	await h.eventually(async () => (await openTo(A, B.id)) && (await openTo(B, A.id)), (v) => v, '2.2 host and guest are linked again', 90000);
	await settles(box, 9, "2.3 the guest's move stands on both pages");
	await settles(sphere, null, '2.4 the object the guest removed is gone on both pages');
	await h.eventually(() => both(late), (v) => v[0] !== null && v[1] !== null, '2.5 the object the guest made is on both pages', 20000);
	await settles(cone, -3, '2.6 an object unchanged since the autosave is unchanged');
	const counts = [await inPage(A, 'return g.children.length;'), await inPage(B, 'return g.children.length;')];
	h.check(counts[0] === counts[1], `2.7 both pages hold the same number of objects (${JSON.stringify(counts)})`);

	for (const p of [A, B]) {
		// a part of the UI first opened while the suite held the page offline could not be fetched: the drop's doing
		const errs = h.pageErrors(p).filter((/** @type {string} */ e) => !/Failed to fetch dynamically imported module/.test(String(e)));
		h.check(errs.length === 0, 'no page errors: ' + JSON.stringify(errs.slice(0, 3)));
	}
	await h.finish(browser);
});
