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
	await h.finish(browser);
});
