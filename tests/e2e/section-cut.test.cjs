// section-cut (scout-102 #3): Add > Section cut, end to end.
// A cut is a replicated marker mesh carrying userData.sectionCut {on, flip, visitors}; the runtime
// (sectionCuts.js) gives every scene material ONE shared clipping-plane array. Checks:
//   1. a person adds one: defaults, the box is clipped, the marker is not, the peer sees it and clips too; while
//      the person holds it (selected = locked) the AI is refused;
//      the frame changes where the box was cut (pixels), and goes back when the cut is Off (counterfactual)
//   2. the AI moves and turns it (update_objects, the agent package): the plane follows on both peers
//   3. Flip on the host reaches the peer; one undo puts it back on both
//   4. the AI field: update_objects set sectionCut.on false / true; create_objects kind section_cut
//   5. the saved scene carries the cut's record and NO runtime planes
//   6. a viewer cannot change it (local guard, a forged objectparams is refused by the host, a viewer's add
//      stays on the viewer's machine)
//   7. Play: the marker hides, the slider slides the cut on this screen only (the peer's plane stays), the
//      slide ends with Play; visitors: false takes the slider away
//   8. the play page (a shared link) loads the cut from the scene file and a visitor slides it
//   9. reload keeps it (autosave restore)
const fs = require('fs');
const h = require('./helpers.cjs');
const { startBridge, call, bounded } = require('./lib/agentBridge.cjs');

const BASE = h.URL.replace(/\/+$/, '');
const texts = (r) => (r?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
const json = (r) => {
	try {
		return JSON.parse((r.content || []).find((c) => c.type === 'text').text);
	} catch {
		return { raw: texts(r) };
	}
};
const short = (v) => JSON.stringify(v ?? null).slice(0, 260);
const idOf = (r) => r?.uuid ?? r?.created?.[0]?.uuid ?? r?.uuids?.[0];
const near = (a, b, eps = 0.02) => Math.abs(a - b) <= eps;

const CAP_MS = 15 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: section-cut passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

/** what a page holds: the cut's record, the live planes, how the box and the marker are clipped */
const state = (page, uuid) =>
	page.evaluate((u) => {
		const s = window.__tp.test.v1;
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const cut = u ? g?.getObjectByProperty('uuid', u) : null;
		const box = g?.getObjectByName('ClipBox');
		const stats = s.sectionCuts.sectionCutStats();
		return {
			spec: cut?.userData?.sectionCut ?? null,
			planes: stats.planes.map((p) => p.map((n) => Math.round(n * 1000) / 1000)),
			materials: stats.materials,
			boxShared: box?.material?.clippingPlanes?.sectionCut === true,
			boxCount: box?.material?.clippingPlanes?.length ?? 0,
			boxClipShadows: box?.material?.clipShadows ?? null,
			markerClipped: !!cut?.material?.clippingPlanes?.length,
			markerOnLayer0: cut ? cut.layers.isEnabled(0) : null,
			localClipping: (() => {
				/** @type {any} */ let r;
				s.globalRenderer.subscribe((x) => (r = x))();
				return !!r?.localClippingEnabled;
			})()
		};
	}, uuid ?? null);

/** the uuids of every section cut on a page */
const cutsOn = (page) =>
	page.evaluate(() => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const out = [];
		g?.traverse((n) => n.userData?.sectionCut && out.push(n.uuid));
		return out;
	});

/** set the Play slider of one cut the way a hand does (input event on the range) */
const slide = (page, uuid, metres) =>
	page.evaluate(
		({ u, m }) => {
			const el = document.querySelector(`[data-testid="section-cut-slider"] input[data-uuid="${u}"]`);
			if (!el) return false;
			el.value = String(m);
			el.dispatchEvent(new Event('input', { bubbles: true }));
			return true;
		},
		{ u: uuid, m: metres }
	);
const sliderShown = (page) => page.evaluate(() => !!document.querySelector('[data-testid="section-cut-slider"]'));

/** one section: a throw is one FAIL row, the rest still run @param {string} name @param {() => Promise<void>} fn */
async function section(name, fn) {
	console.log('\n=== ' + name + ' ===');
	try {
		await fn();
	} catch (e) {
		h.check(false, name + ' threw: ' + String(e?.message ?? e).slice(0, 200));
	}
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const B = await h.setupPage(browser, 'peer');
	await h.connect(B, A);
	let changed = 0;
	const C = await startBridge([BASE + '/#' + A.id], () => changed++);
	let cut = '';
	let zip = null;
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'premise: the host tools arrived (tools/list_changed)', 60000);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(C.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');
		if (st?.joined !== true) throw new Error('the agent never joined: ' + short(st));
		// a 2 m box straddling z = 0 in front of the editor camera: the default cut (through the origin, +Z kept) halves it
		// the box is the host person's (Add > Box, renamed): an object the agent makes as its FIRST edit reached the
		// host but not the second person in runs 1-3 (seen 19 Dec; logged below, not this lane's subject)
		const probe = idOf(json(await call(C.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Sphere', name: 'AgentFirst', position: [6, 0.5, 6] }] })));
		const box = await A.page.evaluate(async () => {
			const s = window.__tp.test.v1;
			/** @type {any} */ let g;
			s.objectsGroup.subscribe((x) => (g = x))();
			const before = new Set(g.children.map((c) => c.uuid));
			s.commandsHandler.sceneCommand('/create Box 2 2 2');
			for (let i = 0; i < 50; i++) {
				const made = g.children.find((c) => !before.has(c.uuid));
				if (made) {
					s.objectActions.renameObject(made.uuid, 'ClipBox');
					made.position.set(0, 1, 0);
					s.objectActions.deselectObject();
					return made.uuid;
				}
				await new Promise((r) => setTimeout(r, 100));
			}
			return null;
		});
		h.check(!!box, 'premise: ClipBox made');
		await h.eventually(() => B.page.evaluate(() => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return !!g?.getObjectByName('ClipBox'); }), (v) => v, 'premise: the peer has the ClipBox', 20000);
		const agentFirstOnPeer = await B.page.evaluate((u) => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return !!g?.getObjectByProperty('uuid', u); }, probe);
		console.log('observation: the agent\'s first object on the second person: ' + agentFirstOnPeer);
		await h.eventually(() => state(B.page), (s) => s.planes.length === 0, 'premise: no cut, no planes on the peer', 20000);
		const before0 = await state(A.page);
		h.check(before0.boxCount === 0 && before0.materials === 0, 'premise: the box has no clipping planes before a cut (' + short(before0) + ')');

		await section('1. a person adds a section cut', async () => {
			await A.page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create SectionCut'));
			await h.eventually(() => cutsOn(A.page), (l) => l.length === 1, '1. the host has one cut', 10000);
			cut = (await cutsOn(A.page))[0];
			await h.eventually(() => state(A.page, cut), (x) => x.planes.length === 1, '1. one live plane on the host', 10000);
			const s = await state(A.page, cut);
			h.check(JSON.stringify(s.spec) === JSON.stringify({ on: true, flip: false, visitors: true }), '1. defaults: on, +Z kept, players may slide (' + short(s.spec) + ')');
			h.check(near(s.planes[0][2], 1) && near(s.planes[0][3], 0), '1. the plane runs through the origin keeping +Z (' + short(s.planes) + ')');
			h.check(s.boxShared && s.boxCount === 1 && s.boxClipShadows === true, '1. the box holds the shared plane array, shadows clipped too');
			h.check(!s.markerClipped, '1. the marker itself is not cut (it would cut itself in half)');
			h.check(s.localClipping, '1. the renderer has local clipping on');
			await h.eventually(() => state(B.page, cut), (x) => x.planes.length === 1 && x.boxShared, '1. the peer has the cut and clips its box', 20000);
			const p = await state(B.page, cut);
			console.log('peer state', short(p));
			console.log('peer objects', JSON.stringify(await B.page.evaluate(() => {
				/** @type {any} */ let g;
				window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
				const out = [];
				g?.traverse((n) => n !== g && out.push([n.name, n.type, !!n.material, n.parent === g]));
				return out;
			})).slice(0, 600));
			h.check(JSON.stringify(p.spec) === JSON.stringify(s.spec), '1. the record rode the create message');
			await A.page.waitForTimeout(400);
			const frameOn = await h.grabFrame(A);
			// counterfactual: Off puts the whole box back; the marker is drawn in both frames, so what changes is the cut
			await A.page.evaluate((u) => window.__tp.test.v1.sectionCuts.setSectionCutFor(u, { on: false }), cut);
			await h.eventually(() => state(A.page, cut), (x) => x.planes.length === 0 && x.boxCount === 0, '1. Off: no plane, the box material released', 10000);
			const off = await state(A.page, cut);
			h.check(off.boxClipShadows === false, '1. Off: the box clipShadows is the author\'s again');
			await A.page.waitForTimeout(400);
			const frameOff = await h.grabFrame(A);
			const d = await h.frameDelta(A.page, frameOn, frameOff);
			console.log('frame delta on -> off', short(d));
			h.check(d.changed > 200, '1. the picture differs where the box is cut (' + d.changed + ' px changed, cut vs whole)');
			await h.eventually(() => state(B.page, cut), (x) => x.spec?.on === false && x.planes.length === 0, '1. Off reached the peer', 20000);
			await A.page.evaluate((u) => window.__tp.test.v1.sectionCuts.setSectionCutFor(u, { on: true }), cut);
			await h.eventually(() => state(B.page, cut), (x) => x.planes.length === 1, '1. On again on the peer', 20000);
			// the Add menu selected the new cut, which locks it for everyone else: the AI is refused while it is held
			const held = json(await call(C.client, 'update_objects', { updates: [{ uuid: cut, set: { 'sectionCut.flip': true } }] }));
			h.check(/locked/.test(JSON.stringify(held)), '1. locks: the AI cannot change a cut the person is holding (' + short(held).slice(0, 140) + ')');
			h.check((await state(A.page, cut)).spec?.flip === false, '1. locks: ...and nothing changed');
			await A.page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject());
			await A.page.waitForTimeout(800);
		});

		await section('2. the AI moves and turns it (agent package)', async () => {
			const r = json(await call(C.client, 'update_objects', { updates: [{ uuid: cut, position: [0, 1.5, 0], rotation: [-Math.PI / 2, 0, 0] }] }));
			h.check(!r.error && !/skipped/.test(JSON.stringify(r)), '2. update_objects position + rotation: ' + short(r));
			// local +Z turned to +Y: a level cut at y = 1.5 keeping what is above
			const ok = (x) => x.planes.length === 1 && near(x.planes[0][1], 1) && near(x.planes[0][3], -1.5);
			await h.eventually(() => state(A.page, cut), ok, '2. the host plane is level at y = 1.5, +Y kept', 20000);
			await h.eventually(() => state(B.page, cut), ok, '2. the peer plane followed', 20000);
		});

		await section('3. Flip, and undo', async () => {
			await A.page.evaluate((u) => window.__tp.test.v1.sectionCuts.setSectionCutFor(u, { flip: true }), cut);
			const flipped = (x) => x.spec?.flip === true && x.planes.length === 1 && near(x.planes[0][1], -1) && near(x.planes[0][3], 1.5);
			await h.eventually(() => state(A.page, cut), flipped, '3. flipped on the host: -Y kept', 10000);
			await h.eventually(() => state(B.page, cut), flipped, '3. flipped on the peer', 20000);
			await A.page.evaluate(() => window.__tp.test.v1.history.undo());
			const back = (x) => x.spec?.flip === false && near(x.planes[0]?.[1] ?? 0, 1);
			await h.eventually(() => state(A.page, cut), back, '3. one undo: not flipped on the host', 10000);
			await h.eventually(() => state(B.page, cut), back, '3. ...and on the peer', 20000);
		});

		await section('4. the AI field and kind', async () => {
			const d = json(await call(C.client, 'list_scene', { describe: cut, paths: ['sectionCut'] }));
			h.check(/sectionCut\.flip/.test(JSON.stringify(d)), '4. describe lists sectionCut.* (' + short(d).slice(0, 160) + ')');
			const off = json(await call(C.client, 'update_objects', { updates: [{ uuid: cut, set: { 'sectionCut.on': false } }] }));
			h.check(!off.error && !/skipped/.test(JSON.stringify(off)), '4. update_objects set sectionCut.on false: ' + short(off));
			await h.eventually(() => state(A.page, cut), (x) => x.spec?.on === false && x.planes.length === 0, '4. the host cut is Off', 20000);
			await h.eventually(() => state(B.page, cut), (x) => x.spec?.on === false, '4. the peer cut is Off', 20000);
			const bad = json(await call(C.client, 'update_objects', { updates: [{ uuid: cut, set: { 'sectionCut.on': 'yes' } }] }));
			h.check(/sectionCut\.on/.test(JSON.stringify(bad)), '4. a non-boolean is refused by name: ' + short(bad));
			json(await call(C.client, 'update_objects', { updates: [{ uuid: cut, set: { 'sectionCut.on': true } }] }));
			await h.eventually(() => state(A.page, cut), (x) => x.planes.length === 1, '4. On again', 20000);
			const made = json(await call(C.client, 'create_objects', { objects: [{ kind: 'section_cut', name: 'Side cut', position: [0.5, 1, 0], rotation: [0, Math.PI / 2, 0] }] }));
			const two = idOf(made);
			h.check(!!two, '4. create_objects kind section_cut: ' + short(made));
			await h.eventually(() => state(A.page, two), (x) => x.spec?.on === true && x.planes.length === 2, '4. two planes on the host', 20000);
			await h.eventually(() => state(B.page, two), (x) => x.planes.length === 2, '4. two planes on the peer', 20000);
			json(await call(C.client, 'update_objects', { updates: [{ uuid: two, set: { 'sectionCut.on': false } }] }));
			await h.eventually(() => state(A.page, two), (x) => x.planes.length === 1, '4. the second cut Off: one plane again', 20000);
		});

		await section('5. the saved scene: the record, no runtime planes', async () => {
			const saved = await A.page.evaluate((u) => {
				const s = window.__tp.test.v1;
				const payload = s.sessions.buildSessionPayload('section-cut');
				const text = JSON.stringify(payload);
				return { planes: (text.match(/clippingPlanes/g) ?? []).length, clipShadowsOn: (text.match(/"clipShadows":true/g) ?? []).length, record: text.includes('"sectionCut"'), hasCut: text.includes(u) };
			}, cut);
			h.check(saved.hasCut && saved.record, '5. the cut and its record are in the save (' + short(saved) + ')');
			h.check(saved.planes === 0 && saved.clipShadowsOn === 0, '5. no clippingPlanes and no clipShadows the runtime set (' + short(saved) + ')');
			const live = await state(A.page, cut);
			console.log('right after the save', short(live));
			await h.eventually(() => state(A.page, cut), (x) => x.planes.length === 1 && x.boxShared, '5. the cut still clips after the save read the scene', 3000);
			zip = await A.page.evaluate(async () => {
				const s = window.__tp.test.v1;
				return Array.from(await s.sessions.exportSessionZip(s.sessions.buildSessionPayload('section-cut'), { assets: true, packs: false, flow: true }));
			});
			h.check(zip.length > 500, '5. the scene file was written (' + zip.length + ' bytes)');
		});

		await section('6. a viewer cannot change it', async () => {
			const bId = B.id;
			// the host's receive gate is the roles plugin's (cloudHooks.canApply: a viewer's mutation TYPES are dropped,
			// objectparams among them); open core has no plugin, so install the same gate through its test seam
			await A.page.evaluate((id) => {
				const c = window.__tp.test.v1.cloudHooks;
				c.rolesInfo.set({ myId: 'host', myRole: 'admin', amAdmin: true, order: [], roleOf: (p) => (p === id ? 'viewer' : 'admin'), setRole() {} });
				c.setTestPlayersGate((peer, type) => !(peer === id && ['objectparams', 'object', 'transform', 'delete'].includes(type)));
			}, bId);
			await B.page.evaluate(() => window.__tp.test.v1.cloudHooks.rolesInfo.set({ myId: 'x', myRole: 'viewer', amAdmin: false, order: [], roleOf: () => 'viewer', setRole() {} }));
			const local = await B.page.evaluate((u) => window.__tp.test.v1.sectionCuts.setSectionCutFor(u, { flip: true }), cut);
			h.check(local === null, '6. the viewer\'s own write is refused at the source');
			h.check((await state(B.page, cut)).spec?.flip === false, '6. ...and changed nothing on the viewer');
			await B.page.evaluate((u) => {
				/** @type {any} */ let pc;
				window.__tp.test.v1.peers.subscribe((v) => (pc = v))();
				pc.send({ type: 'objectparams', parameter: 'sectionCut', uuid: u, sectionCut: { on: false, flip: true, visitors: false } });
			}, cut);
			await A.page.waitForTimeout(2500);
			const host = await state(A.page, cut);
			h.check(host.spec?.on === true && host.spec?.flip === false && host.planes.length === 1, '6. a forged objectparams from the viewer changed nothing on the host (' + short(host.spec) + ')');
			const count = (await cutsOn(A.page)).length;
			await B.page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create SectionCut'));
			await B.page.waitForTimeout(2500);
			h.check((await cutsOn(A.page)).length === count, '6. a viewer\'s Add > Section cut does not reach the host');
			await A.page.evaluate(() => {
				window.__tp.test.v1.cloudHooks.rolesInfo.set(null);
				window.__tp.test.v1.cloudHooks.setTestPlayersGate(null);
			});
			await B.page.evaluate(() => window.__tp.test.v1.cloudHooks.rolesInfo.set(null));
		});

		await section('7. Play: the marker hides, the slider slides this screen only', async () => {
			await A.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
			await h.eventually(() => sliderShown(A.page), (v) => v, '7. the slider shows in Play', 20000);
			const s0 = await state(A.page, cut);
			h.check(s0.markerOnLayer0 === false, '7. the marker is hidden in Play');
			h.check(await slide(A.page, cut, 0.5), '7. the slider has a range for the cut');
			await h.eventually(() => state(A.page, cut), (x) => near(x.planes[0]?.[3] ?? 0, -2), '7. a 0.5 m slide moves the plane along its arrow (y = 2)', 10000);
			const moved = await state(A.page, cut);
			h.check(near(moved.planes[0][1], 1), '7. the plane keeps its direction');
			await B.page.waitForTimeout(800);
			h.check(near((await state(B.page, cut)).planes[0]?.[3] ?? 0, -1.5), '7. the peer\'s cut did not move (a slide is never sent)');
			h.check((await state(A.page, cut)).spec?.on === true, '7. the record is untouched by the slide');
			await h.leavePlay(A);
			await h.eventually(() => state(A.page, cut), (x) => near(x.planes[0]?.[3] ?? 0, -1.5) && x.markerOnLayer0 === true, '7. leaving Play ends the slide and shows the marker', 10000);
			await A.page.evaluate((u) => window.__tp.test.v1.sectionCuts.setSectionCutFor(u, { visitors: false }), cut);
			await A.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
			await A.page.waitForTimeout(1500);
			h.check(!(await sliderShown(A.page)), '7. players may not slide it: no slider (counterfactual)');
			await h.leavePlay(A);
			await A.page.evaluate((u) => window.__tp.test.v1.sectionCuts.setSectionCutFor(u, { visitors: true }), cut);
		});

		await section('9a. autosave before the reload', async () => {
			await A.page.evaluate(() => window.__tp.test.v1.autosave.saveNow());
		});
	} finally {
		await bounded(C.client.close().catch(() => {}), 10000);
		try {
			if (C.transport.pid) process.kill(C.transport.pid);
		} catch {}
	}

	await section('8. the play page: a visitor slides the cut', async () => {
		if (!zip) throw new Error('no scene file from section 5');
		const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1000, height: 640 } });
		await ctx.addInitScript(() => {
			localStorage.setItem('debugStores', 'true');
			localStorage.setItem('hasSeenDisclaimer', 'true');
			localStorage.setItem('hasSeenWelcome', 'true');
		});
		const body = Buffer.from(zip);
		await ctx.route('**/e2e-scenes/section-cut.tpscene', (route) => route.fulfill({ status: 200, contentType: 'application/octet-stream', body }));
		const page = await ctx.newPage();
		page.on('pageerror', (e) => console.log('[play pageerror] ' + e.message));
		await page.goto(h.URL + 'play?scene=' + encodeURIComponent('/e2e-scenes/section-cut.tpscene'), { waitUntil: 'domcontentloaded', timeout: 90000 });
		await page.waitForFunction(() => !!window.tpPlay, null, { timeout: 90000 });
		const loaded = await page.evaluate(() => Promise.race([window.tpPlay.loaded, new Promise((r) => setTimeout(() => r('timeout'), 120000))]));
		h.check(loaded === true, '8. the play page loaded the scene (' + loaded + ')');
		await page.waitForFunction(() => !!window.__tp?.test.v1?.sectionCuts, null, { timeout: 60000 });
		await h.eventually(() => state(page, cut), (x) => x.planes.length === 1 && x.boxShared, '8. the cut came with the scene file and clips the box', 30000);
		const s = await state(page, cut);
		h.check(near(s.planes[0][1], 1) && near(s.planes[0][3], -1.5), '8. where the author left it (' + short(s.planes) + ')');
		await page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
		await h.eventually(() => sliderShown(page), (v) => v, '8. the visitor has the slider', 20000);
		h.check(await slide(page, cut, -0.5), '8. the visitor slides it');
		await h.eventually(() => state(page, cut), (x) => near(x.planes[0]?.[3] ?? 0, -1), '8. the plane moved for the visitor (y = 1)', 10000);
		await ctx.close();
	});

	await section('9. reload keeps it', async () => {
		await h.freshReload(A, { atLeast: 180000 });
		await h.answerRestore(A, 'restore');
		await h.eventually(() => state(A.page, cut), (x) => x.spec?.on === true && x.planes.length === 1 && x.boxShared, '9. after a reload the cut is back and clips', 60000);
		const s = await state(A.page, cut);
		h.check(near(s.planes[0][1], 1) && near(s.planes[0][3], -1.5), '9. same place and side (' + short(s.planes) + ')');
	});

	await h.finish(browser);
});
