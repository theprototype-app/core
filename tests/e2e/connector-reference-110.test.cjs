// 110 reference-trace, rows 1 + 2 + 6 in the CONNECTOR TAB (a fake relay plays the Worker; the family calls are turned
// back with the agent package's own resolveFamilyCall, as the Worker does). The reference images are the person's own.
//   1  list_scene {references: true}: none, then the facts; no picture, nobody asked
//   2  screenshot {reference}: the card (Yes / Always for my references / No); No is kept for the page
//   3  Yes: the picture; the grant is stored at the PRESS; the answer names the size that was SENT
//   4  per reference: a second one asks again; Always covers the rest; Revoke asks again
//   5  screenshot {references: true}: the frame with the allowed references, and which ones
//   6  create_shape {action: "vector" | "extrude", ..., on}: in the pixels that were sent; IoU against the picture
//   7  assets {action: "reference"}: set (degrees), calibrate, level, lock; what it refuses
// Run: APP_URL='https://localhost:8065/' node tests/e2e/connector-reference-110.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');
const R = require('./lib/reference110.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const short = (x) => String(JSON.stringify(x)).slice(0, 300);

h.run(async () => {
	const { CONNECTOR_FAMILIES, resolveFamilyCall } = await import(pathToFileURL(path.resolve(__dirname, '../../tools/agent/src/catalog.js')).href);
	const FAMILIES = Object.fromEntries(Object.entries(CONNECTOR_FAMILIES).map(([k, v]) => [k, /** @type {any} */ (v).actions]));
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page);
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	/** one call as the Worker sends it: a family call is turned back into the app's own tool first */
	const call = async (tool, args = {}, scope = 'edit') => {
		const fine = resolveFamilyCall(FAMILIES, tool, args);
		if (fine && 'error' in fine) return { error: fine.error };
		const id = 'r' + ++seq;
		relay.call(id, fine ? fine.tool : tool, fine ? fine.args : args, scope);
		const a = await relay.answer(id, 60000);
		return a?.result ?? { error: String(a?.error?.message ?? a?.error ?? 'no answer') };
	};
	const url = (r) => (r?.image ? 'data:' + r.image.mimeType + ';base64,' + r.image.data : null);
	const state = (o) => R.askState(page, o);

	console.log('\n=== 1. the facts ===');
	const hello = relay.frames.find((x) => x.f.type === 'hello')?.f;
	h.check(hello?.tools?.includes('edit_reference') && hello.tools.includes('screenshot') && hello.tools.includes('list_scene'), '1. the connector tab answers edit_reference (listed as assets {action: "reference"})');
	const none = await call('list_scene', { references: true }, 'read');
	h.check(none.count === 0 && /No reference image here/.test(String(none.summary)) && Array.isArray(none.items), '1. no reference yet: the answer says how one comes to be (' + short(none) + ')');
	h.check(/there is no reference image here/.test(String((await call('screenshot', { reference: 'nope' }, 'read')).error)), '1. a picture of nothing is an error, not a question');
	const r1 = await R.addArrow(page);
	const list = await call('list_scene', { references: true }, 'read');
	const it = list.items?.[0] ?? {};
	h.check(list.count === 1 && it.id === r1.id && it.mine === true && it.shared === false && R.near(it.width, 4, 1e-3) && R.near(it.height, 3, 1e-3) && JSON.stringify(it.pixels) === '[1024,768]' && it.mode === 'ground', '1. the facts of the person\'s own, unshared reference (' + short(it) + ')');
	h.check(!JSON.stringify(list).includes('data:image') && (await state())?.asked === 0, '1. no picture in the facts, nobody asked');

	console.log('\n=== 2. the card; No ===');
	const ask = await call('screenshot', { reference: r1.id }, 'read');
	h.check(ask.needsConfirm === true && !ask.image && typeof ask.confirmId === 'string', '2. the first picture asks and sends nothing (' + short(ask) + ')');
	h.check(JSON.stringify((ask.choices ?? []).map((c) => c.label ?? c)) === '["Yes","Always for my references","No"]', '2. Yes / Always for my references / No (' + short(ask.choices) + ')');
	const card = (await R.toasts(page)).find((t) => /see your reference image/.test(t)) ?? '';
	h.check(card === 'Let Claude see your reference image "arrow"? The picture leaves this device.', '2. the card says what leaves the device (' + card + ')');
	h.check(await R.press(page, 'No'), '2. the person presses No');
	const no = await call('screenshot', { reference: r1.id, confirmId: ask.confirmId, wait: 10 }, 'read');
	h.check(!no.image && /^the person said no to showing Claude the reference image "arrow"/.test(String(no.error)), '2. No: no picture, and the answer says who said no to what (' + short(no) + ')');
	const denied = await call('screenshot', { reference: r1.id }, 'read');
	h.check(!denied.image && /said no .* in this session/.test(String(denied.error)) && (await state()).asked === 1, '2. the No is kept for the page: refused, no second card (' + short(denied) + ')');
	h.check(((await state()).kept ?? []).length === 0, '2. nothing was stored');

	console.log('\n=== 3. Yes: the picture and its size ===');
	await state({ reset: true });
	const ask2 = await call('screenshot', { reference: r1.id }, 'read');
	h.check(ask2.needsConfirm === true, '3. asked again after the page forgot the No');
	h.check(await R.press(page, 'Yes'), '3. the person presses Yes');
	await h.eventually(async () => JSON.stringify((await state()).kept), (k) => k.includes(r1.id), '3. the grant is stored at the press, before the app comes back', 5000);
	const shot = await call('screenshot', { reference: r1.id, confirmId: ask2.confirmId, wait: 10 }, 'read');
	const px = url(shot) ? await R.pixelsOf(page, url(shot)) : null;
	h.check(px && shot.width === px.w && shot.height === px.h && JSON.stringify(shot.reference?.picture) === JSON.stringify([px.w, px.h]) && shot.reference.on?.size === Math.max(px.w, px.h) && shot.reference.on.reference === r1.id, '3. the picture, and the answer names the size that was SENT (' + short({ w: shot.width, h: shot.height, picture: shot.reference?.picture, on: shot.reference?.on, sent: px && [px.w, px.h] }) + ')');
	h.check(px && px.dark > px.total * 0.1 && px.dark < px.total * 0.2 && !shot.camera, '3. it is the arrow, alone (no camera)');
	const again = await call('screenshot', { reference: { id: r1.id, size: 512, grid: true } }, 'read');
	const gp = url(again) ? await R.pixelsOf(page, url(again)) : null;
	h.check(gp && gp.w === 512 && gp.h === 384 && again.reference?.on?.size === 512 && /every \d+ pixels/.test(String(again.reference.grid)) && (await state()).asked === 1, '3. again at size 512 with the grid: no second question (' + short({ sent: gp && [gp.w, gp.h], on: again.reference?.on, grid: again.reference?.grid }) + ')');

	console.log('\n=== 4. per reference; Always; Revoke ===');
	const r2 = await R.addArrow(page, { name: 'wall.png', position: [4, 1.5, -3], quaternion: [0, 0, 0, 1], mode: 'view' });
	const ask3 = await call('screenshot', { reference: r2.id }, 'read');
	h.check(ask3.needsConfirm === true && /"wall"/.test(String(ask3.summary)), '4. a second reference is a second question (' + short(ask3.summary) + ')');
	h.check(await R.press(page, 'Always for my references'), '4. the person presses Always for my references');
	const shot2 = await call('screenshot', { reference: r2.id, confirmId: ask3.confirmId, wait: 10 }, 'read');
	h.check(!!shot2.image && shot2.reference?.mode === 'view', '4. the picture of the standing one');
	const r3 = await R.addArrow(page, { name: 'third.png', position: [0, 0.004, 6] });
	const shot3 = await call('screenshot', { reference: r3.id }, 'read');
	h.check(!!shot3.image && (await state()).asked === 2, '4. Always: a third reference is shown with no question');
	const kept = (await state()).kept ?? [];
	const app = kept[0]?.app;
	h.check(kept.length === 1 && typeof app === 'string' && kept[0].always === true && kept[0].references.includes(r1.id), '4. the kept answer: one app, always (' + short(kept) + ')');
	await page.evaluate((app) => (window.__tp.test.v1.referenceAsk ?? /** @type {any} */ (window).__tp.test.v1.referenceAsk).revoke(app), app);
	await state({ reset: true });
	const ask4 = await call('screenshot', { reference: r3.id }, 'read');
	h.check(ask4.needsConfirm === true && !ask4.image, '4. after Revoke the picture asks again');
	h.check(await R.press(page, 'Always for my references'), '4. (Always again, for the rows below)');
	h.check(!!(await call('screenshot', { reference: r3.id, confirmId: ask4.confirmId, wait: 10 }, 'read')).image, '4. ... and is shown');

	console.log('\n=== 5. the frame with the references ===');
	const view = { camera: { position: [-4, 9, 0.01], target: [-4, 0, 0] } };
	const plain = await call('screenshot', view, 'read');
	const frame = await call('screenshot', { ...view, references: true }, 'read');
	h.check(Array.isArray(frame.references?.shown) && [r1.id, r2.id, r3.id].every((id) => frame.references.shown.includes(id)) && !plain.references, '5. references: true names the ones in the frame; a plain shot names none (' + short(frame.references) + ')');
	const d = url(plain) && url(frame) ? await R.diff(page, url(plain), url(frame)) : null;
	h.check(d !== null && d > 0.02 && d < 1, '5. the reference is drawn in that frame (' + d + ' of the pixels differ from the plain one)');
	const plain2 = await call('screenshot', view, 'read');
	const d2 = url(plain) && url(plain2) ? await R.diff(page, url(plain), url(plain2)) : null;
	h.check(d2 !== null && d2 < 0.01, '5. ... and has left the next plain frame (' + d2 + ')');

	console.log('\n=== 6. draw on it, in the pixels that were sent ===');
	const on = shot.reference?.on ?? { reference: r1.id, size: 1024 };
	const made = await call('create_shape', { action: 'vector', vector: { kind: 'path', on, vertices: R.outline(on.size), holes: [R.holeRing(on.size)] } });
	const box = made.uuid ? await R.worldBox(page, made.uuid) : null;
	h.check(made.ok === true && made.changed?.counts?.holes === 1 && box && R.near(box.min[0], -5.5) && R.near(box.max[0], -2.5) && R.near(box.min[2], -0.75) && R.near(box.max[2], 0.75) && box.max[1] - box.min[1] < 0.02, '6. create_shape {action: "vector", on}: flat on the arrow (' + short({ error: made.error, box }) + ')');
	const mask = await call('screenshot', { reference: { id: r1.id, size: on.size, overlay: made.uuid, mask: true } }, 'read');
	const m = url(mask) && url(shot) ? await R.iou(page, url(mask), url(shot)) : null;
	h.check(m && m.iou >= 0.95, '6. the trace over the picture as sent: IoU >= 0.95 (' + short(m) + ')');
	const slab = await call('create_shape', { action: 'extrude', extrude: { on, points: R.outline(on.size), holes: [R.holeRing(on.size)], depth: 0.5 } });
	const sid = slab.created?.[0]?.uuid;
	const sb = sid ? await R.worldBox(page, sid) : null;
	h.check(sb && R.near(sb.min[0], -5.5) && R.near(sb.max[0], -2.5) && R.near(sb.max[1] - sb.min[1], 0.5, 0.01) && sb.min[1] > -0.005 && sb.min[1] < 0.02 && slab.changed?.counts?.created === 1, '6. create_shape {action: "extrude", on}: a 0.5 m slab, its back on the plane (' + short({ error: slab.error, sb }) + ')');
	const wall = await call('create_shape', { action: 'vector', vector: { kind: 'path', on: { reference: r2.id, size: 1024 }, vertices: R.outline(1024) } });
	const wb = wall.uuid ? await R.worldBox(page, wall.uuid) : null;
	// standing at [4, 1.5, -3] facing +Z: x 2.5 .. 5.5, y picture-up: 1.5 +- 0.75
	h.check(wb && R.near(wb.min[0], 2.5) && R.near(wb.max[0], 5.5) && R.near(wb.min[1], 0.75) && R.near(wb.max[1], 2.25) && wb.max[2] - wb.min[2] < 0.02, '6. on a STANDING reference the same pixels stand up with it (' + short({ error: wall.error, wb }) + ')');
	h.check(/outside the picture/.test(String((await call('create_shape', { action: 'vector', vector: { kind: 'path', on: { reference: r1.id, size: 512 }, vertices: R.outline(1024) } })).on?.note)), '6. pixels of another size than on.size: the answer says they lie outside');
	h.check((await state()).asked === 1, '6. drawing asked nobody');

	console.log('\n=== 7. assets {action: "reference"} ===');
	const edit = (reference) => call('assets', { action: 'reference', reference });
	const wide = await edit({ id: r1.id, set: { width: 8, opacity: 0.8 } });
	const row1 = await R.rowOf(page, r1.id);
	h.check(wide.ok === true && wide.changed?.before?.width === 4 && wide.changed.after.width === 8 && wide.changed.after.height === 6 && wide.changed.counts?.references === 1 && row1.width === 8 && R.near(row1.opacity, 0.8), '7. set width and opacity: `changed` before and after, and the row moved (' + short(wide.changed) + ')');
	const cal = await edit({ id: r1.id, calibrate: { a: [128, 384], b: [896, 384], metres: 3 } });
	h.check(cal.ok === true && R.near((await R.rowOf(page, r1.id)).width, 4, 1e-3) && /width 4 m \(it is 8 m\)/.test(String(cal.say)), '7. calibrate: 768 pixels are 3 m, so the picture is 4 m wide again (' + short({ say: cal.say, after: cal.changed?.after }) + ')');
	const turned = await edit({ id: r1.id, set: { rotation: [-90, 0, 30] } });
	const skew = await page.evaluate((q) => new window.__tp.test.v1.THREE.Vector3(1, 0, 0).applyQuaternion(new window.__tp.test.v1.THREE.Quaternion().fromArray(q)).toArray(), (await R.rowOf(page, r1.id)).quaternion);
	const lev = await edit({ id: r1.id, level: { a: [128, 384], b: [896, 384] } });
	const q = (await R.rowOf(page, r1.id)).quaternion;
	const dir = await page.evaluate((q) => new window.__tp.test.v1.THREE.Vector3(1, 0, 0).applyQuaternion(new window.__tp.test.v1.THREE.Quaternion().fromArray(q)).toArray(), q);
	h.check(turned.ok === true && R.near(Math.abs(skew[2]), 0.5, 0.01) && lev.ok === true && Math.abs(dir[2]) < 1e-3 && Math.abs(dir[1]) < 1e-3 && /degrees/.test(String(lev.say)), '7. rotation in DEGREES, then level: the picture\'s horizontal line runs along world X again (' + short({ dir, say: lev.say }) + ')');
	const locked = await edit({ id: r1.id, set: { locked: true } });
	const moved = await edit({ id: r1.id, set: { width: 5 } });
	const dim = await edit({ id: r1.id, set: { opacity: 0.4 } });
	const unlock = await edit({ id: r1.id, set: { locked: false } });
	h.check(locked.ok === true && /is locked/.test(String(moved.error)) && dim.ok === true && /only the person unlocks/.test(String(unlock.error)) && (await R.rowOf(page, r1.id)).locked === true && R.near((await R.rowOf(page, r1.id)).width, 4, 1e-3), '7. locked: place and size stay, the look may change, and only the person unlocks (' + short({ moved: moved.error, unlock: unlock.error }) + ')');
	h.check(/Sharing it with the session is the person's own switch/.test(String((await edit({ id: r3.id, set: { shared: true } })).error)) && (await R.rowOf(page, r3.id)).shared === false, '7. sharing is not a field: the person\'s own switch');
	h.check(/nothing to change/.test(String((await edit({ id: r3.id })).error)) && /assets needs an action/.test(String((await call('assets', { action: 'calibrate' })).error)), '7. no change named, or an action that is not one: said in words');
	const hide = await edit({ id: r2.id, set: { visible: false } });
	const frame2 = await call('screenshot', { ...view, references: true }, 'read');
	h.check(hide.ok === true && !(frame2.references?.shown ?? []).includes(r2.id), '7. a reference switched off is not in the frame (' + short(frame2.references) + ')');
	await h.finish(browser);
});
