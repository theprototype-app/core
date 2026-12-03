// 110 reference-trace — ANOTHER PERSON'S REFERENCE IMAGE (two peers). A has the connector; B holds the references and
// shares them with the session. The picture of B's reference leaves B's device, so B is asked, on B's own screen.
//   1  A's list_scene {references: true}: B's shared reference with its holder in words; an unshared one is not there
//   2  screenshot {reference}: pending; NO card on A's screen, the card is on B's (the asker and the app by name)
//   3  B says No: no picture, and the next ask is refused at once with no second card
//   4  B says Yes: the picture; again with no question
//   5  B's "All my shared references (this session)": the next reference is shown inside the first call
//   6  screenshot {references: true}: B's allowed reference is in the frame, a not yet asked one is left out with the why
//   7  create_shape {action: "vector", on}: free on B's reference; B sees the shape
//   8  assets {action: "reference"} on B's row: nothing changes, nothing on the wire; the answer says the values
//   9  1.92 int (device-lab-192 r1920-02): the card on a PHONE (touch, 353x681 folded and 390x844): every answer is a
//      44x44 target, the page does not scroll sideways while it shows, and a tap on No answers as in section 3
// Run: APP_URL='https://localhost:8066/' node tests/e2e/connector-reference-peer-110.test.cjs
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
	const B = await h.setupPage(browser, 'B');
	await A.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	await h.connect(B, A);
	const relay = await fakeRelay(A.page);
	await installProvider(A.page);
	await A.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}, scope = 'edit') => {
		const fine = resolveFamilyCall(FAMILIES, tool, args);
		if (fine && 'error' in fine) return { error: fine.error };
		const id = 'p' + ++seq;
		relay.call(id, fine ? fine.tool : tool, fine ? fine.args : args, scope);
		const a = await relay.answer(id, 60000);
		return a?.result ?? { error: String(a?.error?.message ?? a?.error ?? 'no answer') };
	};
	const url = (r) => (r?.image ? 'data:' + r.image.mimeType + ';base64,' + r.image.data : null);
	const listed = async (n) => {
		let l = null;
		for (let i = 0; i < 30; i++) {
			l = await call('list_scene', { references: true }, 'read');
			if (l?.count === n) break;
			await new Promise((r) => setTimeout(r, 700));
		}
		return l;
	};
	const cardOn = async (page, re) => (await R.toasts(page)).filter((t) => re.test(t));

	console.log('\n=== 1. the facts of another person\'s reference ===');
	const b1 = await R.addArrow(B.page, { share: true });
	const hidden = await R.addArrow(B.page, { name: 'private.png', position: [0, 0.004, 8] });
	const list = await listed(1);
	const it = list?.items?.[0] ?? {};
	h.check(list?.count === 1 && it.id === b1.id && it.mine === false && it.shared === true && typeof it.owner === 'string' && it.owner.length > 0 && R.near(it.width, 4, 1e-3), '1. A lists B\'s shared reference, its holder in words (' + short({ count: list?.count, owner: it.owner, mine: it.mine }) + ')');
	h.check(!JSON.stringify(list).includes(hidden.id) && /no reference/.test(String((await call('screenshot', { reference: hidden.id }, 'read')).error)), '1. B\'s unshared reference is not there at all');

	console.log('\n=== 2. the picture asks B ===');
	const ask = await call('screenshot', { reference: b1.id }, 'read');
	h.check(!ask.image && ask.needsConfirm === true && ask.status === 'pending' && /^r[0-9a-f]{32}$/.test(String(ask.confirmId)) && /asked on their own screen/.test(String(ask.note)), '2. pending: no picture, and the answer says B was asked (' + short(ask) + ')');
	let card = [];
	await h.eventually(async () => (card = await cardOn(B.page, /wants to see your reference image/)), (c) => c.length === 1, '2. B sees one card', 15000);
	h.check(/'s Claude wants to see your reference image "arrow"\. The picture goes from here to that AI app\.$/.test(card[0] ?? ''), '2. it names the asker, the app and the picture (' + card[0] + ')');
	h.check((await cardOn(A.page, /reference image/)).length === 0, '2. A\'s own screen shows no card: the answer is B\'s to give');
	const open = await call('screenshot', { reference: b1.id }, 'read');
	h.check(open.confirmId === ask.confirmId && open.reused === true && (await cardOn(B.page, /wants to see your reference image/)).length === 1, '2. asking again while it is open reuses the question: no second card');

	console.log('\n=== 3. No ===');
	h.check(await R.press(B.page, 'No'), '3. B presses No');
	const no = await call('screenshot', { reference: b1.id, confirmId: ask.confirmId, wait: 20 }, 'read');
	h.check(!no.image && /did not allow it: they said no — no picture was sent/.test(String(no.error)), '3. No: no picture (' + short(no) + ')');
	const asked = (await R.askState(B.page)).ownerAsked;
	const again = await call('screenshot', { reference: b1.id }, 'read');
	h.check(!again.image && /said no/.test(String(again.error)) && (await R.askState(B.page)).ownerAsked === asked, '3. asked again: refused inside the call, no second card on B (' + short(again) + ')');

	console.log('\n=== 4. Yes ===');
	await R.askState(B.page, { reset: true });
	const ask2 = await call('screenshot', { reference: b1.id }, 'read');
	h.check(ask2.needsConfirm === true, '4. asked again after B\'s page forgot the No');
	await h.eventually(async () => (await R.askState(B.page)).ownerAsked, (n) => n === 1, '4. B sees the card', 15000);
	h.check(await R.press(B.page, 'Yes'), '4. B presses Yes');
	const shot = await call('screenshot', { reference: b1.id, confirmId: ask2.confirmId, wait: 20 }, 'read');
	const px = url(shot) ? await R.pixelsOf(A.page, url(shot)) : null;
	h.check(px && px.dark > px.total * 0.1 && shot.reference?.id === b1.id && shot.reference.on?.size === Math.max(px.w, px.h), '4. Yes: the picture reaches A\'s app, with the size as sent (' + short({ on: shot.reference?.on, sent: px && [px.w, px.h], error: shot.error }) + ')');
	const twice = await call('screenshot', { reference: b1.id }, 'read');
	h.check(!!twice.image && (await R.askState(B.page)).ownerAsked === 1, '4. again: no second question');

	console.log('\n=== 5. All my shared references ===');
	const b2 = await R.addArrow(B.page, { name: 'second.png', position: [4, 0.004, 0], share: true });
	const b3 = await R.addArrow(B.page, { name: 'third.png', position: [4, 0.004, 6], share: true });
	h.check((await listed(3))?.count === 3, '5. premise: A lists three shared references');

	console.log('\n=== 6. the frame: allowed ones in, not yet asked ones out ===');
	const view = { camera: { position: [0, 14, 0.01], target: [0, 0, 0] } };
	const frame = await call('screenshot', { ...view, references: true }, 'read');
	const out = frame.references?.notShown ?? [];
	h.check(!!frame.image && (frame.references?.shown ?? []).includes(b1.id) && out.some((n) => n.id === b2.id && /asks them/.test(n.why)) && out.some((n) => n.id === b3.id), '6. references: true draws the allowed one and names the others with the why (' + short(frame.references) + ')');
	h.check((await R.askState(B.page)).ownerAsked === 1, '6. the frame asked B nothing');

	const ask3 = await call('screenshot', { reference: b2.id }, 'read');
	h.check(ask3.needsConfirm === true, '5. the second reference is a second question');
	await h.eventually(async () => (await R.askState(B.page)).ownerAsked, (n) => n === 2, '5. B sees the card', 15000);
	h.check(await R.press(B.page, 'All my shared references (this session)'), '5. B presses All my shared references (this session)');
	h.check(!!(await call('screenshot', { reference: b2.id, confirmId: ask3.confirmId, wait: 20 }, 'read')).image, '5. the second picture');
	const third = await call('screenshot', { reference: b3.id }, 'read');
	h.check(!!third.image && !third.needsConfirm && (await R.askState(B.page)).ownerAsked === 2, '5. the third is shown inside the first call, with no card (' + short({ needsConfirm: third.needsConfirm, error: third.error }) + ')');

	console.log('\n=== 7. drawing on B\'s reference is free ===');
	const on = shot.reference?.on ?? { reference: b1.id, size: 1024 };
	const made = await call('create_shape', { action: 'vector', vector: { kind: 'path', on, vertices: R.outline(on.size), holes: [R.holeRing(on.size)] } });
	h.check(made.ok === true && made.on?.reference === b1.id, '7. create_shape {action: "vector", on}: made (' + short({ error: made.error, on: made.on }) + ')');
	let bb = null;
	await h.eventually(async () => (bb = await R.worldBox(B.page, made.uuid)), (b) => !!b, '7. B sees the shape', 15000);
	h.check(bb && R.near(bb.min[0], -5.5) && R.near(bb.max[0], -2.5) && R.near(bb.min[2], -0.75) && R.near(bb.max[2], 0.75), '7. on B\'s screen it lies on B\'s arrow (' + short(bb) + ')');

	console.log('\n=== 8. only its holder changes a reference ===');
	const before = await R.rowOf(B.page, b1.id);
	const set = await call('assets', { action: 'reference', reference: { id: b1.id, set: { width: 12 } } });
	h.check(/only their own tab changes it\. Nothing changed\. Tell them \(Reference images window\): width 12/.test(String(set.error)), '8. set on B\'s row: refused, and the answer says the value to tell them (' + short(set) + ')');
	const cal = await call('assets', { action: 'reference', reference: { id: b1.id, calibrate: { a: [128, 384], b: [896, 384], metres: 6 } } });
	h.check(/width 8 m \(it is 4 m\)/.test(String(cal.error)), '8. calibrate on B\'s row: the width it would have, in words (' + short(cal.error) + ')');
	await new Promise((r) => setTimeout(r, 1500));
	const after = await R.rowOf(B.page, b1.id);
	h.check(JSON.stringify(after) === JSON.stringify(before) && after.width === 4, '8. B\'s row did not change (' + short({ width: after?.width }) + ')');
	const mine = await call('assets', { action: 'reference', reference: { id: b1.id, set: { width: 6 } } });
	h.check(/Nothing changed\. Tell them .*width 6/.test(String(mine.error)), '8. (another value is refused the same way)');
	await B.page.evaluate((id) => window.__tp.test.v1.underlays.setUnderlayShared(id, false), b1.id);
	await h.eventually(async () => (await call('list_scene', { references: true }, 'read')).count, (n) => n === 2, '8. B unshares it: gone from A\'s list', 15000);
	h.check(/no reference/.test(String((await call('screenshot', { reference: b1.id }, 'read')).error)), '8. ... and its picture is no longer handed over');

	console.log('\n=== 9. the card on a phone: 44x44 answers, no sideways scroll, No still answers ===');
	for (const viewport of [{ width: 353, height: 681 }, { width: 390, height: 844 }]) {
		const tag = viewport.width + 'x' + viewport.height;
		const P = await h.setupPage(browser, 'phone-' + tag, { context: { viewport, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: h.N6_UA } });
		// the phone dials A through the app's own dial (peerApproval.requestConnect: what the pill's Connect calls; the
		// helper's pill-filling path does not reach the field on the folded layout) and A approves the card as usual
		const liveId = (pg) => pg.waitForFunction(() => {
			/** @type {any} */ let v;
			window.__tp.test.v1.peers.subscribe((x) => (v = x))();
			return v?.peer?.open && v.peer.id ? v.peer.id : false;
		}, null, { timeout: 30000 }).then((r) => r.jsonValue());
		const aId = await liveId(A.page);
		await liveId(P.page);
		await P.page.evaluate(async (id) => (await import('/src/lib/peerApproval.js')).requestConnect(id), aId);
		await h.approveButton(A.page).click({ timeout: 60000 });
		await h.eventually(() => P.page.evaluate(() => {
			/** @type {any} */ let v;
			window.__tp.test.v1.peers.subscribe((x) => (v = x))();
			const o = v?.openedPeers;
			return o ? (o.length ?? o.size ?? Object.keys(o).length) : 0;
		}), (n) => n > 0, '9. ' + tag + ' premise: the phone joined A', 30000);
		await P.page.waitForTimeout(3000);
		const p1 = await R.addArrow(P.page, { share: true, name: 'phone.png' });
		await h.eventually(async () => JSON.stringify(await call('list_scene', { references: true }, 'read')), (t) => t.includes(p1.id), '9. ' + tag + ' premise: A lists the phone\'s shared reference', 20000);
		const askP = await call('screenshot', { reference: p1.id }, 'read');
		h.check(askP.needsConfirm === true && askP.status === 'pending', '9. ' + tag + ' pending: the phone is asked (' + short(askP) + ')');
		await h.eventually(async () => (await cardOn(P.page, /wants to see your reference image/)).length, (n) => n === 1, '9. ' + tag + ' the phone sees one card', 15000);
		await P.page.waitForTimeout(600); // the card's fly-in
		const m = await P.page.evaluate(() => {
			const card = [...document.querySelectorAll('.tp-toast')].find((c) => /wants to see your reference image/.test(c.textContent ?? ''));
			const btns = card ? [...card.querySelectorAll('.tp-toast-action')].map((b) => {
				const r = b.getBoundingClientRect();
				return { label: (b.textContent ?? '').trim(), w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 };
			}) : [];
			const se = /** @type {HTMLElement} */ (document.scrollingElement);
			const iw = window.innerWidth;
			// what reaches past the right edge (or the left), outermost first: the cause of a sideways scroll
			const past = [];
			for (const el of document.querySelectorAll('body *')) {
				const r = el.getBoundingClientRect();
				if (!r.width || !r.height || (r.right <= iw + 0.01 && r.left >= -0.01)) continue;
				const cs = getComputedStyle(el);
				if (cs.visibility === 'hidden' || cs.display === 'none') continue;
				past.push((el.id ? '#' + el.id : el.tagName.toLowerCase() + '.' + [...el.classList].slice(0, 2).join('.')) + ' ' + Math.round(r.left) + '..' + Math.round(r.right * 10) / 10);
				if (past.length >= 6) break;
			}
			return { btns, sw: se.scrollWidth, cw: se.clientWidth, bw: document.body.scrollWidth, iw, past, coarse: matchMedia('(pointer: coarse)').matches };
		});
		h.check(m.coarse === true, '9. ' + tag + ' premise: a coarse pointer (touch emulation)');
		h.check(m.btns.length === 3 && m.btns.every((b) => b.w >= 44 && b.h >= 44), '9. ' + tag + ' every answer on the card is at least 44x44 (' + short(m.btns) + ')');
		h.check(m.sw <= m.cw && m.bw <= m.iw, '9. ' + tag + ' no sideways scroll while the card shows (scrollWidth ' + m.sw + ' / clientWidth ' + m.cw + ', body ' + m.bw + ' / ' + m.iw + '; past the edge: ' + short(m.past) + ')');
		const no = P.page.locator('.tp-toast', { hasText: /wants to see your reference image/ }).locator('.tp-toast-action', { hasText: /^\s*No\s*$/ });
		h.check(await no.tap({ timeout: 15000 }).then(() => true, (e) => (console.log('tap: ' + String(e).split('\n')[0]), false)), '9. ' + tag + ' a tap on No');
		const noP = await call('screenshot', { reference: p1.id, confirmId: askP.confirmId, wait: 20 }, 'read');
		h.check(!noP.image && /did not allow it: they said no — no picture was sent/.test(String(noP.error)), '9. ' + tag + ' No: no picture, the same answer as section 3 (' + short(noP) + ')');
		h.check((await cardOn(P.page, /wants to see your reference image/)).length === 0, '9. ' + tag + ' the card is gone after the answer');
		await h.closePeer(P);
	}
	await h.finish(browser);
});
