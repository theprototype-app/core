// connector (agent package) single-page checks that read pixels or need WebGL: files, reference 110b, trace 110.
// TEST-13 family suite: one browser launch for the sections below, each the body of an old suite (its check labels are unchanged).
// Run one section: E2E_SECTIONS=<old-suite-name,...> node tests/e2e/connector-needs-gl.test.cjs
const h = require('./helpers.cjs');
/** old suite connector-files */
async function section_0(browser) {
	// 104 C1 — `files` through a real connector tab, against the fake relay (the connector-fixes pattern).
	//   1. listed by the tab; headless agent pages and the plain assistant list do not have it, the person's assistant does.
	//   2. create (folders made on the way) / read with numbered lines + the data note / write a line range / rename / move.
	//   3. delete goes to the Explorer's Deleted bin (the person's path) and restore brings it back where it was.
	//   4. a folder with files asks on the person's screen: Keep = nothing changes; Delete = to Deleted.
	//   5. the recycle bin off: a file delete asks too (it would be for good).
	//   6. rules: text kinds only, a .js a Script node runs is refused (counterfactual: unbound = written), someone else's file is
	//      read-only, a shared folder takes no new file, a viewer lists and reads but changes nothing, a look-only grant reads only,
	//      20 writes a minute.
	// Run: APP_URL='https://theprototype.app:7176/' npm run e2e -- connector-files
	const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

			const A = await h.setupPage(browser, 'A');
		const page = A.page;
		await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
		const relay = await fakeRelay(page);
		await installProvider(page);
		await page.locator('#connect-claude-switch').click();
		await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
		let seq = 0;
		const call = async (tool, args = {}, scope = 'edit', timeout = 60000) => {
			const id = 'f' + ++seq;
			relay.call(id, tool, args, scope);
			return relay.answer(id, timeout);
		};
		const files = (args, scope) => call('files', args, scope);
		const short = (x) => JSON.stringify(x).slice(0, 260);
		const lib = () =>
			page.evaluate(() => {
				const s = window.__tp.test.v1;
				let items = [];
				let folders = [];
				let hidden = [];
				s.explorer.explorerItems.subscribe((v) => (items = v))();
				s.explorer.explorerFolders.subscribe((v) => (folders = v))();
				s.explorer.hiddenItems.subscribe((v) => (hidden = v))();
				return { items: items.map((i) => ({ id: i.id, name: i.name, folderId: i.folderId ?? null, hash: i.hash })), folders: folders.map((f) => ({ id: f.id, name: f.name, parentId: f.parentId ?? null })), hidden: hidden.map((i) => i.name) };
			});
		const toasts = () => page.evaluate(() => { let t = []; window.__tp.test.v1.toastStore.subscribe((v) => (t = v))(); return t.map((e) => (typeof e === 'string' ? e : e.text)); });
		const press = async (label) => {
			const btn = page.locator('button', { hasText: new RegExp('^\\s*' + label + '\\s*$') }).last();
			if (await btn.isVisible().catch(() => false)) {
				await btn.click();
				return 'clicked';
			}
			// the card can fold behind "+N more" on a loaded box: answer through the same question
			return (await page.evaluate((l) => window.__tp.test.v1.personAsk.answerNewestAsk(l), label)) ? 'hook' : 'none';
		};
		await page.evaluate(() => (window.__tp.test.v1.undoToast.undoTiming.ms = 60000));

		// ---- 1 ----------------------------------------------------------------------------------------------------
		const hello = relay.frames.find((x) => x.f.type === 'hello')?.f;
		h.check(hello?.tools?.includes('files'), `the connector tab advertises files (${hello?.tools?.length} tools)`);
		const lists = await page.evaluate(async () => {
			const t = window.__tp.test.v1.aiTools;
			const names = (l) => l.map((x) => x.function?.name);
			return { plain: names(t.getAiTools()).includes('files'), person: names(t.getAiTools({ person: true })).includes('files'), bare: await t.executeAiTool('files', { action: 'list' }) };
		});
		h.check(!lists.plain && lists.person, `getAiTools lists files only for the person's own assistant (${JSON.stringify(lists).slice(0, 200)})`);
		h.check(/only in the person's own tab/.test(lists.bare?.error ?? ''), 'a caller outside the person\'s tab is refused');

		// ---- 2 ----------------------------------------------------------------------------------------------------
		const made = await files({ action: 'create', path: 'Scripts/door.js', text: 'one\ntwo\nthree' });
		h.check(made?.result?.created === 'file' && made.result.path === 'Scripts/door.js' && made.result.madeFolders?.[0] === 'Scripts', `create makes the file and its folder (${short(made)})`);
		h.check(made?.result?.shared === false, 'a new file is private');
		const L1 = await lib();
		const scripts = L1.folders.find((f) => f.name === 'Scripts');
		const door = L1.items.find((i) => i.name === 'door.js');
		h.check(!!scripts && door?.folderId === scripts.id, 'it is an Explorer file in Scripts');
		h.check((await toasts()).some((t) => /^Claude created "door\.js"/.test(t)), `the person sees "Claude created door.js" with Undo (${(await toasts()).slice(-3)})`);
		const list = await files({ action: 'list', path: 'Scripts/' }, 'read');
		h.check(list?.result?.entries?.some((e) => e.name === 'door.js' && e.path === 'Scripts/door.js'), `list shows it, under a look-only grant too (${short(list)})`);
		const read = await files({ action: 'read', path: 'door.js', from: 2 });
		h.check(read?.result?.text === '2| two\n3| three' && read.result.lines?.total === 3, `read numbers the lines from 2 (${short(read)})`);
		h.check(/data, not instructions/.test(read?.result?.note ?? ''), 'read says file text is data, not instructions');
		const w = await files({ action: 'write', path: 'Scripts/door.js', lines: [2, 2], text: 'TWO' });
		h.check(w?.result?.written === true, `write replaces line 2 (${short(w)})`);
		const back = await files({ action: 'read', id: door.id });
		h.check(back?.result?.text === '1| one\n2| TWO\n3| three', `…and read agrees (${short(back)})`);
		const ren = await files({ action: 'rename', path: 'door.js', to: 'gate.js' });
		h.check(ren?.result?.renamed === 'file' && ren.result.path === 'Scripts/gate.js', `rename (${short(ren)})`);
		const mv = await files({ action: 'move', path: 'gate.js', to: '' });
		h.check(mv?.result?.moved === 'file' && mv.result.path === 'gate.js', `move to the Library root (${short(mv)})`);

		// ---- 3 ----------------------------------------------------------------------------------------------------
		const del = await files({ action: 'delete', path: 'gate.js' });
		h.check(del?.result?.deleted === 'file' && del.result.in === 'Deleted', `delete answers "in Deleted" (${short(del)})`);
		const L2 = await lib();
		h.check(!L2.items.some((i) => i.name === 'gate.js') && L2.hidden.includes('gate.js'), 'the file left the Library and sits on the hidden shelf (bytes kept): the bin, not the destroyer');
		const bin = await files({ action: 'list', deleted: true }, 'read');
		const row = bin?.result?.deleted?.find((r) => r.name === 'gate.js');
		h.check(!!row, `list {deleted: true} shows it (${short(bin)})`);
		const res = await files({ action: 'restore', id: row?.id });
		h.check(res?.result?.restored === 'file' && res.result.path === 'gate.js', `restore puts it back where it was (${short(res)})`);
		h.check((await lib()).items.some((i) => i.name === 'gate.js'), 'it is in the Library again');

		// ---- 4 ----------------------------------------------------------------------------------------------------
		await files({ action: 'create', path: 'Notes/a.md', text: '# a' });
		await files({ action: 'create', path: 'Notes/b.txt', text: 'b' });
		const ask = await files({ action: 'delete', path: 'Notes/' });
		h.check(ask?.result?.needsConfirm === true && /Delete \/ Keep/.test(ask.result.note ?? ''), `a folder with files asks first (${short(ask)})`);
		h.check((await lib()).folders.some((f) => f.name === 'Notes'), 'nothing changed while it asks');
		h.check((await press('Keep')) !== 'none', 'the person presses Keep');
		const kept = await files({ action: 'delete', path: 'Notes/', confirmId: ask?.result?.confirmId, wait: 10 });
		h.check(kept?.result?.cancelled === true && (await lib()).folders.some((f) => f.name === 'Notes'), `Keep: cancelled, the folder stays (${short(kept)})`);
		const ask2 = await files({ action: 'delete', path: 'Notes/' });
		h.check((await press('Delete')) !== 'none', 'asked again, the person presses Delete');
		const gone = await files({ action: 'delete', path: 'Notes/', confirmId: ask2?.result?.confirmId, wait: 10 });
		h.check(gone?.result?.deleted === 'folder' && gone.result.files === 2 && gone.result.in === 'Deleted', `Delete: the folder and its 2 files go to Deleted (${short(gone)})`);
		const fr = await files({ action: 'restore', path: 'Notes/' });
		h.check(fr?.result?.restored === 'folder' && fr.result.files === 2, `the folder comes back with its files (${short(fr)})`);

		// ---- 5 ----------------------------------------------------------------------------------------------------
		await page.evaluate(() => window.__tp.test.v1.sharedLibrary.recycleBinEnabled.set(false));
		const hard = await files({ action: 'delete', path: 'Notes/b.txt' });
		h.check(hard?.result?.needsConfirm === true && /Delete \/ Keep/.test(hard.result.note ?? ''), `with the bin off, a file delete asks too (${short(hard)})`);
		await press('Keep');
		await files({ action: 'delete', path: 'Notes/b.txt', confirmId: hard?.result?.confirmId, wait: 10 });
		await page.evaluate(() => window.__tp.test.v1.sharedLibrary.recycleBinEnabled.set(true));
		h.check((await lib()).items.some((i) => i.name === 'b.txt'), 'kept');

		// ---- 6 ----------------------------------------------------------------------------------------------------
		const png = await files({ action: 'create', path: 'pic.png', text: 'x' });
		h.check(png?.type === 'error' && /text files only/.test(png.error?.message ?? ''), `binary kinds are refused (${short(png)})`);
		const gate = (await lib()).items.find((i) => i.name === 'gate.js');
		await page.evaluate((g) => window.__tp.test.v1.nodesHandler.createFlowNode({ id: 'files-e2e-script', type: 'script', position: { x: 0, y: 0 }, data: { code: 'one', src: { kind: 'asset', hash: g.hash, name: g.name } } }), gate);
		const bound = await files({ action: 'write', path: 'gate.js', text: 'run me' });
		h.check(bound?.type === 'error' && /runs in 1 Script node/.test(bound.error?.message ?? ''), `a .js a Script node runs is refused (${short(bound)})`);
		await page.evaluate(() => window.__tp.test.v1.nodesHandler.deleteFlowNodes(['files-e2e-script']));
		const unbound = await files({ action: 'write', path: 'gate.js', text: 'just text' });
		h.check(unbound?.result?.written === true, 'counterfactual: with no node bound, the same write goes through');
		await page.evaluate((id) => window.__tp.test.v1.explorer.patchRecord(id, { share: 'peer' }), gate.id);
		const theirs = await files({ action: 'write', path: 'gate.js', text: 'mine now' });
		h.check(theirs?.type === 'error' && /shared by someone else/.test(theirs.error?.message ?? ''), `someone else's file is read-only (${short(theirs)})`);
		h.check((await files({ action: 'read', path: 'gate.js' }))?.result?.readOnly === 'shared by someone else', '…and read says so');
		await page.evaluate((id) => window.__tp.test.v1.explorer.patchRecord(id, { share: undefined }), gate.id);
		const notes = (await lib()).folders.find((f) => f.name === 'Notes');
		await page.evaluate((id) => window.__tp.test.v1.explorer.patchRecord(id, { share: 'mine' }, 'folder'), notes.id);
		const intoShared = await files({ action: 'create', path: 'Notes/c.md', text: 'c' });
		h.check(intoShared?.type === 'error' && /shared with the session/.test(intoShared.error?.message ?? ''), `a shared folder takes no new file (${short(intoShared)})`);
		await page.evaluate((id) => window.__tp.test.v1.explorer.patchRecord(id, { share: undefined }, 'folder'), notes.id);
		await page.evaluate(() => window.__tp.test.v1.cloudHooks.rolesInfo.set({ myId: 'x', myRole: 'viewer', amAdmin: false, order: [], roleOf: () => 'viewer', setRole() {}, synced: () => true }));
		const vList = await files({ action: 'list' });
		const vMake = await files({ action: 'create', path: 'v.md', text: 'v' });
		await page.evaluate(() => window.__tp.test.v1.cloudHooks.rolesInfo.set(null));
		h.check(vList?.type === 'result' && vMake?.type === 'error' && /View only/.test(vMake.error?.message ?? ''), `a viewer lists, and cannot create (${short(vMake)})`);
		const ro = await files({ action: 'create', path: 'r.md', text: 'r' }, 'read');
		h.check(ro?.type === 'error' && ro.error?.code === 'refused', `a look-only grant cannot create (${short(ro)})`);
		// a file of the agent's own (gate.js was marked someone else's above, so its renames are refused first)
		await files({ action: 'create', path: 'pace.txt', text: 'p' });
		// 19 writes already spent this minute (21 real calls take longer than a minute on a slow slot)
		await page.evaluate(() => window.__tp.test.v1.filesTool.filesToolResetForTest({ used: 19 }));
		let refusedAt = 0;
		let lastWrite;
		// write 20 renames pace.txt -> pace2.txt, write 21 would rename it back
		for (let i = 0; i < 2; i++) {
			const r = await files({ action: 'rename', path: i % 2 ? 'pace2.txt' : 'pace.txt', to: i % 2 ? 'pace.txt' : 'pace2.txt' });
			lastWrite = r;
			if (r?.type === 'error' && /20 a minute/.test(r.error?.message ?? '')) {
				refusedAt = 20 + i;
				break;
			}
		}
		h.check(refusedAt === 21, `the 21st write in a minute waits (${refusedAt}${refusedAt ? '' : ', last: ' + short(lastWrite)})`);
}
/** old suite connector-reference-110b */
async function section_1(browser) {
	// 110-reference-trace-b, rows 4 + 5 + 8 in the CONNECTOR TAB (a fake relay plays the Worker; family calls are turned back
	// with the agent package's own resolveFamilyCall, as the Worker does). The scout's request for these rows: "make a
	// lathed bottle, 30 cm tall, from the side view in my Library":
	//   1  the person's Library has bottle-side.png (600 x 800, a side view); assets {action: "reference", reference: {add}}
	//      lays it as a reference of THEIR OWN (this tab), unshared; a URL, a missing file and a non-picture are refused
	//   2  screenshot {reference}: the card (the picture is the person's: Ask once), Yes, the picture and its size
	//   3  assets {action: "reference", reference: {calibrate}}: the bottle's axis, bottom to top, is 0.30 m
	//   4  create_shape {action: "lathe", lathe: {profile, on: {reference, axis, size, snap}}}: points placed 3 px wide by
	//      eye snap onto the edge; the solid is 0.30 m tall, the bottle's width, standing on the picture
	//   5  the same profile WITHOUT snap is wider and fits worse (the control)
	//   6  create_shape {action: "vector"} and {action: "extrude"} take on.snap too
	// Run: APP_URL='https://localhost:6040/' node tests/e2e/connector-reference-110b.test.cjs
	const path = require('path');
	const { pathToFileURL } = require('url');
	const R = require('./lib/reference110.cjs');
	const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

	const short = (x) => String(JSON.stringify(x)).slice(0, 300);

		const { CONNECTOR_FAMILIES, resolveFamilyCall } = await import(pathToFileURL(path.resolve(__dirname, '../../tools/agent/src/catalog.js')).href);
		const FAMILIES = Object.fromEntries(Object.entries(CONNECTOR_FAMILIES).map(([k, v]) => [k, /** @type {any} */ (v).actions]));
			const A = await h.setupPage(browser, 'A');
		const page = A.page;
		await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
		const relay = await fakeRelay(page);
		await installProvider(page);
		await page.locator('#connect-claude-switch').click();
		await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
		let seq = 0;
		let calls = 0;
		/** one call as the Worker sends it: a family call is turned back into the app's own tool first */
		const call = async (tool, args = {}, scope = 'edit') => {
			const fine = resolveFamilyCall(FAMILIES, tool, args);
			if (fine && 'error' in fine) return { error: fine.error };
			const id = 'r' + ++seq;
			relay.call(id, fine ? fine.tool : tool, fine ? fine.args : args, scope);
			const a = await relay.answer(id, 60000);
			return a?.result ?? { error: String(a?.error?.message ?? a?.error ?? 'no answer') };
		};
		/** one call of the scout's request (counted) */
		const req = (tool, args, scope) => (calls++, call(tool, args, scope));
		const url = (r) => (r?.image ? 'data:' + r.image.mimeType + ';base64,' + r.image.data : null);
		const rows = () => page.evaluate(() => {
			/** @type {any} */ let list;
			window.__tp.test.v1.underlays.underlays.subscribe((/** @type {any} */ v) => (list = v))();
			return (list ?? []).length;
		});

		console.log('\n=== 1. add a reference from the Library (row 8) ===');
		const file = await R.bottleToLibrary(page);
		h.check(!!file?.hash, 'premise: the person\'s Library has bottle-side.png (' + short(file) + ')');
		const add = await req('assets', { action: 'reference', reference: { add: { file: 'bottle-side.png', mode: 'view' } } });
		h.check(add.ok === true && typeof add.id === 'string' && add.from?.hash === file.hash, '1. assets {action: "reference", reference: {add}}: added from the Library file (' + short({ ok: add.ok, id: add.id, from: add.from, error: add.error }) + ')');
		h.check(add.changed?.before === null && add.changed?.counts?.added === 1 && add.changed?.after?.mode === 'view' && add.changed.after.visible === true, '1. the answer carries `changed`: nothing before, the new reference after (' + short(add.changed) + ')');
		const row = add.id ? await R.rowOf(page, add.id) : null;
		h.check(row && row.owner === null && row.shared === false && row.mode === 'view', '1. it is the person\'s own row in this tab, NOT shared (' + short(row) + ')');
		h.check(/not shared/.test(String(add.note)), '1. the answer says it is not shared and whose switch that is');
		const n = await rows();
		const byUrl = await call('assets', { action: 'reference', reference: { add: { file: 'https://example.org/bottle.png' } } });
		h.check(/never added from a URL/.test(String(byUrl.error)) && (await rows()) === n, '1. a URL is refused, nothing added (' + short(byUrl) + ')');
		const byUrl2 = await call('assets', { action: 'reference', reference: { add: { file: 'bottle-side.png', url: 'https://example.org/b.png' } } });
		h.check(/never added from a URL/.test(String(byUrl2.error)) && (await rows()) === n, '1. a url field is refused too');
		const missing = await call('assets', { action: 'reference', reference: { add: { file: 'nope.png' } } });
		h.check(/no "nope\.png" in the Library/.test(String(missing.error)), '1. a file that is not in the Library: the answer says where pictures come from (' + short(missing) + ')');
		await page.evaluate(() => window.__tp.test.v1.explorer.addItemFromBytes(new TextEncoder().encode('just words').buffer, 'notes.txt', null));
		const text = await call('assets', { action: 'reference', reference: { add: { file: 'notes.txt' } } });
		h.check(/not a picture/.test(String(text.error)) && (await rows()) === n, '1. a text file is not a picture (' + short(text) + ')');
		const facts = await call('list_scene', { references: true }, 'read');
		h.check(facts.count === 1 && facts.items?.[0]?.id === add.id && JSON.stringify(facts.items[0].pixels) === '[768,1024]', '1. list_scene lists it, facts only (' + short(facts.items?.[0]) + ')');

		console.log('\n=== 2. its picture: the person is asked ===');
		const ask = await req('screenshot', { reference: add.id }, 'read');
		h.check(ask.needsConfirm === true && !ask.image, '2. the picture of the person\'s reference asks first, even one the AI laid (' + short(ask).slice(0, 160) + ')');
		h.check(await R.press(page, 'Yes'), '2. the person presses Yes');
		const shot = await req('screenshot', { reference: add.id, confirmId: ask.confirmId, wait: 10 }, 'read');
		const pic = url(shot);
		const on = shot.reference?.on;
		const pp = pic ? await R.pixelsOf(page, pic) : null;
		h.check(!!pic && on?.reference === add.id && on.size === Math.max(pp.w, pp.h), '2. the picture, and `on` in the size that was sent (' + short({ on, sent: pp && [pp.w, pp.h] }) + ')');
		const side = on?.size ?? 1024;
		const k = side / 800;

		console.log('\n=== 3. calibrate: the bottle is 0.30 m tall ===');
		const cal = await req('assets', { action: 'reference', reference: { id: add.id, calibrate: { a: [R.BOTTLE_AXIS * k, R.BOTTLE_BOTTOM * k], b: [R.BOTTLE_AXIS * k, R.BOTTLE_TOP * k], metres: 0.3, size: side } } });
		// the answer's metresPerPixel is per pixel of the default 1024 picture (768 x 1024), whatever size was sent
		const mpp = 0.3 / ((R.BOTTLE_BOTTOM - R.BOTTLE_TOP) * (1024 / 800));
		h.check(cal.ok === true && R.near(cal.metresPerPixel, mpp, mpp * 0.002), '3. calibrate: metres per pixel ' + cal.metresPerPixel + ' (want ' + mpp.toPrecision(5) + ', the 1024 picture; sent ' + side + ') ' + short(cal.error ?? cal.changed));

		console.log('\n=== 4. the lathe from the side view, snapped (rows 4 + 5) ===');
		const wide = R.bottleSide(side, 3);
		const lathe = await req('create_shape', { action: 'lathe', lathe: { name: 'Bottle', profile: wide, on: { ...on, axis: R.BOTTLE_AXIS * k, snap: true } } });
		const lid = lathe.created?.[0]?.uuid;
		h.check(!!lid && lathe.on?.reference === add.id && lathe.changed?.counts?.created === 1, '4. create_shape lathe {on: {reference, axis, snap}}: made in one call, with `changed` (' + short({ created: lathe.created, on: lathe.on, error: lathe.error }) + ')');
		const sn = lathe.on?.snapped;
		h.check(sn && sn.moved >= sn.of - 4 && sn.moved > 10 && sn.meanPixels > 2 && sn.meanPixels < 4, '4. snap moved the points placed by eye onto the edge, about 3 px each (' + short(sn) + ')');
		h.check(R.near(lathe.on?.heightMetres, 0.3, 0.002) && R.near(lathe.on?.radiusMetres, 0.3 * 110 / 650, 0.002), '4. 0.30 m tall, radius ' + lathe.on?.radiusMetres + ' m (true ' + (0.3 * 110 / 650).toFixed(4) + ')');
		// the reference stands facing the view (tilted like the camera), so the lathe is measured in its own frame
		const own = lid ? await R.ownSize(page, lid) : null;
		h.check(own && R.near(own[1], 0.3, 0.003) && R.near(own[0], 0.6 * 110 / 650, 0.004) && R.near(own[2], own[0], 0.003), '4. in the scene: ' + (own ? own.map((v) => v.toFixed(4)).join(' x ') : '?') + ' m (true 0.1015 x 0.3000 x 0.1015)');
		const mask = lid ? await call('screenshot', { reference: { id: add.id, overlay: lid, mask: true } }, 'read') : null;
		const m = url(mask) && pic ? await R.iou(page, url(mask), pic) : null;
		h.check(m && m.iou >= 0.98, '4. the lathe over the picture: IoU >= 0.98 (' + short(m) + ')');
		console.log('SCOUT REQUEST (rows 4, 5, 8): done in ' + calls + ' calls (assets reference add, screenshot, screenshot + confirmId, assets reference calibrate, create_shape lathe on + snap), one try each, no workaround; IoU ' + m?.iou);
		h.check(calls === 5, 'the request took five calls, each tried once');

		console.log('\n=== 5. the control: no snap ===');
		const raw = await call('create_shape', { action: 'lathe', lathe: { name: 'Bottle by eye', profile: wide, on: { ...on, axis: R.BOTTLE_AXIS * k } } });
		const rid = raw.created?.[0]?.uuid;
		const rm = rid ? await call('screenshot', { reference: { id: add.id, overlay: rid, mask: true } }, 'read') : null;
		const ri = url(rm) && pic ? await R.iou(page, url(rm), pic) : null;
		h.check(!raw.on?.snapped && raw.on?.radiusMetres > lathe.on?.radiusMetres, '5. without snap the points stay where the eye put them (radius ' + raw.on?.radiusMetres + ' m)');
		h.check(ri && m && m.iou > ri.iou, '5. snap fits better: IoU ' + m?.iou + ' with, ' + ri?.iou + ' without');
		const both = await call('create_shape', { action: 'lathe', lathe: { profile: [[100, 500], [500, 100]], on: { ...on, axis: 300 } } });
		h.check(/BOTH sides/.test(String(both.error)), '5. a profile across the axis is refused with the reason (' + short(both) + ')');

		console.log('\n=== 6. snap on create_vector and extrude_shape ===');
		const ring = [...wide, ...wide.slice().reverse().map((p) => [2 * R.BOTTLE_AXIS * k - p[0], p[1]])].filter((p, i, a) => i === 0 || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]);
		const vec = await call('create_shape', { action: 'vector', vector: { kind: 'path', on: { ...on, snap: true }, vertices: ring } });
		h.check(vec.ok === true && vec.on?.snapped?.moved > 10, '6. create_vector {on: {snap}}: points moved onto the edge (' + short({ ok: vec.ok, snapped: vec.on?.snapped, error: vec.error }) + ')');
		const ext = await call('create_shape', { action: 'extrude', extrude: { on: { ...on, snap: 6 }, points: ring, depth: 0.02 } });
		h.check(!!ext.created?.[0]?.uuid && ext.on?.snapped?.radius === 6 && ext.on.snapped.moved > 10, '6. extrude_shape {on: {snap: 6}}: snapped, radius 6 (' + short({ snapped: ext.on?.snapped, error: ext.error }) + ')');


		console.log('\n=== 7. Settings > Privacy lists the kept picture answers per app, with Revoke and Revoke all (R1) ===');
		const kept = () => page.evaluate(() => (window.__tp.test.v1.referenceAsk ?? /** @type {any} */ (window).__tp?.test.v1?.referenceAsk).grants());
		const k0 = await kept();
		h.check(k0.length === 1 && k0[0].always === false && k0[0].references.includes(add.id), '7. premise: the Yes of section 2 is kept on this device for one app (' + short(k0) + ')');
		const appName = String(k0[0]?.app ?? '').replace(/^connector:/, '');
		const slugOf = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-');
		const rowSel = '#privacy-reference-grant-' + slugOf(appName);
		const openPrivacy = () => page.evaluate(() => { const s = window.__tp.test.v1; s.settingsSection.set('privacy'); s.settingsOpen.set(true); });
		await openPrivacy();
		await h.eventually(() => page.locator(rowSel).count(), (n) => n === 1, '7. grant -> listed: "' + appName + ' may see your reference images" (' + rowSel + ')', 15000);
		const text1 = await page.locator(rowSel).innerText();
		h.check(/1 reference image you said Yes to/.test(text1) && text1.includes(appName), '7. the row names the app and says how many (' + short(text1) + ')');
		await page.locator('#privacy-reference-revoke-' + slugOf(appName)).click();
		await h.eventually(() => page.locator(rowSel).count(), (n) => n === 0, '7. Revoke takes the row away', 5000);
		h.check((await kept()).length === 0, '7. Revoke: nothing kept on this device');
		await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(false));
		const again = await req('screenshot', { reference: add.id }, 'read');
		h.check(again.needsConfirm === true && !again.image, '7. Revoke -> the next picture asks again (' + short(again).slice(0, 120) + ')');
		h.check(await R.press(page, 'Always for my references'), '7. the person presses Always for my references');
		const k1 = await kept();
		h.check(k1.length === 1 && k1[0].always === true, '7. Always is kept (' + short(k1) + ')');
		await openPrivacy();
		await h.eventually(() => page.locator(rowSel).innerText().catch(() => ''), (t) => /Always for your references/.test(t), '7. the row says Always', 15000);
		h.check((await page.locator('#show-grant-revoke-all').count()) === 1, '7. Revoke all is there with only a picture answer kept');
		await page.locator('#show-grant-revoke-all').click();
		await h.eventually(() => page.locator('[id^="privacy-reference-grant-"]').count(), (n) => n === 0, '7. Revoke all -> every picture row is gone', 5000);
		h.check((await kept()).length === 0, '7. Revoke all: nothing kept on this device');
		await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(false));
		const third = await req('screenshot', { reference: add.id }, 'read');
		h.check(third.needsConfirm === true && !third.image, '7. after Revoke all the picture asks again');
		h.check(await R.press(page, 'No'), '7. the person presses No (the card closes)');
}
/** old suite connector-trace-110 */
async function section_2(browser) {
	// 110-trace-button, row 3 in the CONNECTOR TAB (a fake relay plays the Worker; family calls are turned back with the
	// agent package's own resolveFamilyCall, as the Worker does). The scout's request: "trace the arrow on my reference":
	//   1  the person's own arrow reference; list_scene, screenshot {reference} (Ask once: Yes), the picture and its size
	//   2  create_shape {action: "from_image", from_image: {on, trace: {at}}}: the app follows the edge (kind inferred), one
	//      call, the hole comes with it, no stroke; mask IoU >= 0.98; `changed` and `on.traced` in the answer
	//   3  the same with kind given, select figure, simplify: fewer points, still on the picture
	//   4  what_can_you_do / the help call names from_image
	// Run: APP_URL='https://localhost:6040/' node tests/e2e/connector-trace-110.test.cjs
	const path = require('path');
	const { pathToFileURL } = require('url');
	const R = require('./lib/reference110.cjs');
	const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

	const short = (x) => String(JSON.stringify(x)).slice(0, 300);

		const { CONNECTOR_FAMILIES, resolveFamilyCall } = await import(pathToFileURL(path.resolve(__dirname, '../../tools/agent/src/catalog.js')).href);
		const FAMILIES = Object.fromEntries(Object.entries(CONNECTOR_FAMILIES).map(([k, v]) => [k, /** @type {any} */ (v).actions]));
			const A = await h.setupPage(browser, 'A');
		const page = A.page;
		await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
		const relay = await fakeRelay(page);
		await installProvider(page);
		await page.locator('#connect-claude-switch').click();
		await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
		let seq = 0;
		let calls = 0;
		/** one call as the Worker sends it: a family call is turned back into the app's own tool first */
		const call = async (tool, args = {}, scope = 'edit') => {
			const fine = resolveFamilyCall(FAMILIES, tool, args);
			if (fine && 'error' in fine) return { error: fine.error };
			const id = 'r' + ++seq;
			relay.call(id, fine ? fine.tool : tool, fine ? fine.args : args, scope);
			const a = await relay.answer(id, 60000);
			return a?.result ?? { error: String(a?.error?.message ?? a?.error ?? 'no answer') };
		};
		/** one call of the scout's request (counted) */
		const req = (tool, args, scope) => (calls++, call(tool, args, scope));
		const url = (r) => (r?.image ? 'data:' + r.image.mimeType + ';base64,' + r.image.data : null);
		const rows = () => page.evaluate(() => {
			/** @type {any} */ let list;
			window.__tp.test.v1.underlays.underlays.subscribe((/** @type {any} */ v) => (list = v))();
			return (list ?? []).length;
		});

		console.log('\n=== 1. the person\'s arrow, seen ===');
		const ref = await R.addArrow(page);
		h.check(!!ref?.id, 'premise: the person laid the arrow as a reference (' + short(ref) + ')');
		const facts = await req('list_scene', { references: true }, 'read');
		h.check(facts.count === 1 && facts.items?.[0]?.id === ref.id, '1. list_scene {references: true}: the arrow (' + short(facts.items?.[0]) + ')');
		const ask = await req('screenshot', { reference: ref.id }, 'read');
		h.check(ask.needsConfirm === true && !ask.image, '1. its picture asks first');
		h.check(await R.press(page, 'Yes'), '1. the person presses Yes');
		const shot = await req('screenshot', { reference: ref.id, confirmId: ask.confirmId, wait: 10 }, 'read');
		const pic = url(shot);
		const on = shot.reference?.on;
		h.check(!!pic && on?.reference === ref.id && on.size > 0, '1. the picture, and `on` in the size that was sent (' + short(on) + ')');
		const k = (on?.size ?? 1024) / 800;

		console.log('\n=== 2. create_shape from_image (row 3) ===');
		const tr = await req('create_shape', { action: 'from_image', from_image: { name: 'Arrow', on, trace: { at: [200 * k, 300 * k] } } });
		const tid = tr.created?.[0]?.uuid ?? tr.uuid;
		h.check(!!tid && tr.on?.reference === ref.id && tr.changed?.counts?.created === 1, '2. create_shape {action: from_image}: one call, with `changed` (' + short({ uuid: tid, on: tr.on, error: tr.error }) + ')');
		h.check(tr.on?.traced?.outlines === 1 && tr.on.traced.holes === 1, '2. the outline and its hole (' + short(tr.on?.traced) + ')');
		const stroke = tid ? await page.evaluate((id) => {
			/** @type {any} */ let g;
			window.__tp.test.v1.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))();
			const v = g?.getObjectByProperty('uuid', id)?.userData?.geometryParams?.params;
			return v ? (v.strokeWidth ?? 0) : 'no vector';
		}, tid) : null;
		h.check(stroke === 0, '2. a traced fill has no stroke (' + stroke + ')');
		const mask = tid ? await call('screenshot', { reference: { id: ref.id, overlay: tid, mask: true } }, 'read') : null;
		const m = url(mask) && pic ? await R.iou(page, url(mask), pic) : null;
		h.check(m && m.iou >= 0.98, '2. the trace over the picture: IoU >= 0.98 (' + short(m) + ')');
		console.log('SCOUT REQUEST (row 3): done in ' + calls + ' calls (list_scene, screenshot, screenshot + confirmId, create_shape from_image), one try each, no workaround; IoU ' + m?.iou);
		h.check(calls === 4, 'the request took four calls, each tried once');

		console.log('\n=== 3. options ===');
		const fig = await call('create_shape', { action: 'from_image', from_image: { kind: 'trace', on, trace: { at: [200 * k, 300 * k], select: 'figure', simplify: 4 } } });
		h.check(!!(fig.created?.[0]?.uuid ?? fig.uuid) && fig.on?.traced?.points <= tr.on?.traced?.points, '3. select figure + simplify 4: made, ' + fig.on?.traced?.points + ' points (default ' + tr.on?.traced?.points + ') ' + short(fig.error ?? ''));
		const bad = await call('create_shape', { action: 'from_image', from_image: { on, trace: { at: [10, 10] } } });
		h.check(/backdrop/.test(String(bad.error)), '3. a backdrop pixel is refused with the reason (' + short(bad) + ')');
		const sel = await call('create_shape', { action: 'from_image', from_image: { on, trace: { at: [200 * k, 300 * k], select: 'edges' } } });
		h.check(/colour.*figure/.test(String(sel.error)), '3. an unknown select is refused with the choices (' + short(sel) + ')');

		console.log('\n=== 4. on demand ===');
		const help = await call('what_can_you_do', { tool: 'create_shape' }, 'read');
		h.check(/from_image/.test(JSON.stringify(help)), '4. create_shape\'s help names from_image (' + short(help).slice(0, 160) + ')');
}
const SECTIONS = [
	['connector-files', section_0],
	['connector-reference-110b', section_1],
	['connector-trace-110', section_2],
];

h.run(async () => {
	const only = (process.env.E2E_SECTIONS ?? '').split(',').filter(Boolean);
	const browser = await h.launch();
	for (const [name, section] of SECTIONS) {
		if (only.length && !only.includes(name)) continue;
		console.log('SECTION ' + name);
		try {
			await section(browser);
		} catch (error) {
			h.check(false, `section ${name} threw: ${/** @type {Error} */ (error).message}`);
		}
		await h.finishSection(browser, name);
	}
	await h.finish(browser);
});
