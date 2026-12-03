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
	await page.locator('#connect-claude-button').click();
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
	await h.finish(browser);
});
