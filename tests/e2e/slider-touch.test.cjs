// Slider touch rule (owner pick 19 Dec, option E), on real CDP touch at phone size:
// a vertical swipe over a slider scrolls the panel and changes NOTHING; a sideways drag moves
// it; a tap sets the value on RELEASE at the tap point (unchanged while the finger is down);
// mouse click / drag are unchanged. Settings (kit Slider) and the Inspector (PropRow range).
const h = require('./helpers.cjs');

const PHONE = {
	context: { viewport: { width: 390, height: 896 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2.9 },
	storage: { theme: 'dark', toastsInDrawerOnly: 'true', toursSeen: '{"editor-touch":true,"editor":true}' }
};

async function touchKit(P) {
	const cdp = await P.context().newCDPSession(P);
	const send = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
	return {
		/** press, move through the points (each a step), keep the finger down when hold */
		async swipe(from, to, { steps = 10, hold = false } = {}) {
			await send('touchStart', from.x, from.y);
			for (let i = 1; i <= steps; i++) {
				await send('touchMove', from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
				await P.waitForTimeout(16);
			}
			if (!hold) await send('touchEnd');
		},
		down: (p) => send('touchStart', p.x, p.y),
		up: () => send('touchEnd')
	};
}

/** centre + value of the range matching sel, plus its nearest scrollable ancestor's scrollTop */
const probe = (P, sel) =>
	P.evaluate((s) => {
		const el = document.querySelector(s);
		if (!el) return null;
		let sc = el.parentElement;
		while (sc && !(sc.scrollHeight > sc.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
		const r = el.getBoundingClientRect();
		return { x: r.left + r.width / 2, left: r.left, width: r.width, y: r.top + r.height / 2, v: Number(el.value), min: Number(el.min), max: Number(el.max), top: sc ? sc.scrollTop : -1, room: sc ? sc.scrollHeight - sc.clientHeight - sc.scrollTop : 0 };
	}, sel);

/** mark the first range inside `scope` that is really reachable at its centre; returns its selector */
async function pickRange(P, scope) {
	const found = await P.evaluate(async (sc) => {
		const all = [...document.querySelectorAll(sc + ' input[type="range"]')];
		const out = [];
		for (const el of all) {
			el.scrollIntoView({ block: 'center' });
			await new Promise((r) => setTimeout(r, 120));
			const r = el.getBoundingClientRect();
			const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			out.push((el.id || el.className) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) + ' hit=' + (hit === el));
			if (hit === el && r.width > 60 && !el.disabled) {
				el.setAttribute('data-st', '1');
				return { ok: true, out };
			}
		}
		return { ok: false, out };
	}, scope);
	console.log('ranges in ' + scope + ': ' + found.out.join(' | '));
	return found.ok ? scope + ' input[type="range"][data-st="1"]' : null;
}

/** run the whole rule against one range */
async function rule(P, kit, sel, label, canScroll) {
	await P.evaluate((s) => document.querySelector(s).scrollIntoView({ block: 'center' }), sel);
	await P.waitForTimeout(300);
	let p = await probe(P, sel);
	h.check(!!p, label + ': range found');
	if (!p) return;
	const events = () => P.evaluate(() => window.__sliderLog.length);
	await P.evaluate((s) => {
		window.__sliderLog = [];
		const el = document.querySelector(s);
		for (const t of ['input', 'change']) el.addEventListener(t, () => window.__sliderLog.push(t + ':' + el.value));
	}, sel);

	// 2. vertical swipe: panel scrolls (when it can), value and events untouched
	const v0 = p.v;
	const dy = p.room > 60 ? -120 : 120;
	await kit.swipe({ x: p.x + 30, y: p.y }, { x: p.x + 33, y: p.y + dy }, { steps: 12 });
	await P.waitForTimeout(500);
	let q = await probe(P, sel);
	h.check(q.v === v0, label + ': vertical swipe changes no value (' + v0 + ' -> ' + q.v + ')');
	h.check((await events()) === 0, label + ': vertical swipe fires no input/change');
	if (canScroll) h.check(q.top !== p.top, label + ': vertical swipe scrolled the panel (' + p.top + ' -> ' + q.top + ')');

	// 3. tap: unchanged while the finger is down, set at the tap point on release
	await P.evaluate((s) => document.querySelector(s).scrollIntoView({ block: 'center' }), sel);
	await P.waitForTimeout(300);
	p = await probe(P, sel);
	const target = p.v < (p.min + p.max) / 2 ? 0.85 : 0.15;
	const tapX = p.left + 8 + (p.width - 16) * target;
	await kit.down({ x: tapX, y: p.y });
	await P.waitForTimeout(250);
	q = await probe(P, sel);
	h.check(q.v === p.v && (await events()) === 0, label + ': value unchanged while the finger is down');
	await kit.up();
	await P.waitForTimeout(400);
	q = await probe(P, sel);
	const want = p.min + (p.max - p.min) * target;
	h.check(Math.abs(q.v - want) <= (p.max - p.min) * 0.06, label + ': tap set the value at the tap point on release (' + q.v + ' ~ ' + want.toFixed(2) + ')');
	h.check((await events()) >= 1, label + ': tap fired input/change');

	// 1. sideways drag moves it
	p = await probe(P, sel);
	await P.evaluate(() => (window.__sliderLog.length = 0));
	const from = p.v < (p.min + p.max) / 2 ? 0.3 : 0.7;
	const to = from < 0.5 ? 0.8 : 0.2;
	await kit.swipe({ x: p.left + 8 + (p.width - 16) * from, y: p.y }, { x: p.left + 8 + (p.width - 16) * to, y: p.y + 2 }, { steps: 12 });
	await P.waitForTimeout(300);
	q = await probe(P, sel);
	h.check(from < 0.5 ? q.v > p.v : q.v < p.v, label + ': sideways drag moved it (' + p.v + ' -> ' + q.v + ')');
	h.check(Math.abs(q.top - p.top) < 2, label + ': sideways drag did not scroll');

	// mouse: a click still sets it at the click point
	p = await probe(P, sel);
	await P.mouse.click(p.left + 8 + (p.width - 16) * 0.5, p.y);
	await P.waitForTimeout(200);
	q = await probe(P, sel);
	h.check(Math.abs(q.v - (p.min + (p.max - p.min) * 0.5)) <= (p.max - p.min) * 0.06, label + ': mouse click unchanged (sets at the click)');
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', PHONE);
	const P = A.page;
	const kit = await touchKit(P);
	if (process.env.SLIDER_DEBUG) {
		await P.exposeFunction('__dbg', (m) => console.log('DBG', m));
		await P.evaluate(() => {
			for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'touchstart', 'touchend', 'input', 'change']) window.addEventListener(t, (e) => { if (t !== 'pointermove') window.__dbg(t + ' ' + (e.pointerType || '') + ' ' + e.pointerId + ' ' + (e.target.tagName || '') + '.' + (e.target.className?.baseVal ?? e.target.className)); }, true);
		});
	}

	// ---- Settings: kit Slider on a long panel ----
	await P.evaluate(() => {
		const s = window.__tp.test.v1;
		s.settingsSection.set('interface');
		s.settingsOpen.set(true);
	});
	await P.waitForSelector('dialog.settings-dialog .ss-page', { timeout: 15000 });
	await P.waitForTimeout(800);
	const sel = await pickRange(P, '.settings-dialog');
	h.check(!!sel, 'settings has a reachable slider');
	if (sel) await rule(P, kit, sel, 'settings kit slider', true);
	await P.evaluate(() => window.__tp.test.v1.settingsOpen.set(false));
	await P.waitForTimeout(400);

	// ---- Inspector: PropRow range ----
	await P.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create box'));
	await P.evaluate(async () => {
		const g = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
		const box = g.children.find((c) => c.name === 'Box');
		window.__tp.test.v1.objectActions.selectObject(box.uuid, true);
	});
	await P.waitForTimeout(800);
	const insp = await pickRange(P, '.tp-ui.pr');
	h.check(!!insp, 'inspector has a reachable PropRow range');
	if (insp) await rule(P, kit, insp, 'inspector PropRow range', false);
	await h.finish(browser);
});
