// The 1.93 consent / ask cards on phone screens (lane consent-cards-phones).
// Each card is raised the way the app raises it (showAskToast for the sentence-and-buttons asks, the allow-all and
// prepare cards through their own stores) with the frozen words read from the app's own word tables, and is checked on
// the OPPO Find N6 folded (412x915) and unfolded (790x900) and a small 360x740 phone, portrait and landscape:
// the card is fully on screen, every button is >= 44 px tall and wide, no text is cut, the top hit at each button's
// centre is the button (nothing over it). Screenshots: test-results/consent-cards-phones/.
// Run: APP_URL='https://localhost:5990/' npm run e2e -- consent-cards-phones
const fs = require('fs');
const path = require('path');
const h = require('./helpers.cjs');

const SHOTS = path.resolve(__dirname, '../../test-results/consent-cards-phones');
const SIZES = [
	['small', 360, 740],
	['folded', 412, 915],
	['unfolded', 790, 900]
];
const LONG = 'Claude Code (a long agent name for a narrow phone)';

/** every card: id, how to raise it, the buttons it must show (labels) */
const CARDS = [
	{ key: 'chat', kind: 'ask', buttons: ['Allow', 'No'] },
	{ key: 'discard', kind: 'ask', buttons: ['Always', 'This time', 'No'] },
	{ key: 'undo', kind: 'ask', buttons: ['Undo', 'Cancel'] },
	{ key: 'lock', kind: 'ask', buttons: ['Allow', 'This session', 'Always', 'No'] },
	{ key: 'allowall', kind: 'allowall', buttons: ['This session', 'Always', 'No'] },
	{ key: 'prepare', kind: 'prepare', buttons: ['Not now', 'Apply'] }
];

const raise = (p, key) =>
	p.page.evaluate(
		async ([k, who, file]) => {
			const v = window.__tp.test.v1;
			const t3 = await import('/src/lib/ai/together3.js');
			const sc = await import('/src/lib/ai/showCore.js');
			const pc = await import('/src/lib/ai/prefsCore.js');
			const none = () => {};
			const ask = (id, text, labels) => v.showAskToast(id, text, labels.map((label) => ({ label, action: none })));
			if (k === 'chat') ask('cc-chat', 'Let ' + who + ' ' + t3.TOGETHER3_WORDS.chat + '?' + t3.TOGETHER3_WORDS.chatTail(who), ['Allow', 'No']);
			if (k === 'discard') ask('cc-discard', t3.TOGETHER3_WORDS.discardPrompt(who, file), ['Always', 'This time', 'No']);
			if (k === 'undo') ask('cc-undo', t3.TOGETHER3_WORDS.undoConfirm(who, 12, 3), ['Undo', 'Cancel']);
			if (k === 'lock') ask('cc-lock', 'Let ' + who + ' ' + t3.TOGETHER3_WORDS.lock + '?' + t3.TOGETHER3_WORDS.lockTail, ['Allow', 'This session', 'Always', 'No']);
			if (k === 'allowall') v.allowAllCard.set({ id: 'cc-aa', prompt: sc.ALLOW_ALL_WORDS.question(who, ['Speak replies', 'Gizmo style', 'Quality', 'Layout']), choices: ['This session', 'Always', 'No'].map((label) => ({ label, press: none })) });
			if (k === 'prepare') v.preparedCard.set({ id: 'cc-pr', text: pc.prepareText(who, 'Speak replies', false, true), apply: pc.PREPARE_WORDS.apply, notNow: pc.PREPARE_WORDS.notNow, press: none });
		},
		[key, LONG, 'a-very-long-scene-file-name-for-a-narrow-phone-screen.scene']
	);

const clear = (p) =>
	p.page.evaluate(() => {
		const v = window.__tp.test.v1;
		v.toastStore.set([]);
		v.allowAllCard.set(null);
		v.preparedCard.set(null);
	});

/** measure the open card: the rects of the card and each button, text overflow, the top hit at each button's centre */
const measure = (p, kind) =>
	p.page.evaluate((kd) => {
		const vis = (e) => e && e.offsetParent !== null || (e && getComputedStyle(e).position === 'fixed');
		const card = kd === 'allowall' ? document.querySelector('#allow-all-card') : kd === 'prepare' ? document.querySelector('#prepare-card') : [...document.querySelectorAll('.tp-toast')].filter(vis).pop();
		if (!card) return { missing: true };
		const r = card.getBoundingClientRect();
		const cut = [...card.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible').length +
			(card.scrollHeight > card.clientHeight + 1 && getComputedStyle(card).overflowY !== 'visible' ? 1 : 0);
		// by rect, not scrollWidth: scrollWidth rounds up by a sub-pixel on a fractional-width card and reads as overflow with nothing past the edge
		const wide = [...card.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().width > 0 && (e.getBoundingClientRect().right > r.right + 1 || e.getBoundingClientRect().left < r.left - 1)).map((e) => (e.className?.baseVal ?? e.className) + '|' + e.tagName).slice(0, 4);
		const overflowX = wide.length > 0;
		const buttons = [...card.querySelectorAll('button')].filter((b) => !b.classList.contains('tp-toast-x') && b.offsetParent !== null).map((b) => {
			const br = b.getBoundingClientRect();
			const hit = document.elementFromPoint(br.left + br.width / 2, br.top + br.height / 2);
			return { label: (b.textContent || '').trim(), w: Math.round(br.width), h: Math.round(br.height), l: Math.round(br.left), t: Math.round(br.top), r: Math.round(br.right), b: Math.round(br.bottom), onTop: !!hit && (hit === b || b.contains(hit)) };
		});
		const vv = window.visualViewport;
		return { rect: [r.left, r.top, r.right, r.bottom].map(Math.round), vw: innerWidth, vh: vv ? Math.round(vv.height) : innerHeight, cut, overflowX, wide, buttons };
	}, kind);

h.run(async () => {
	fs.mkdirSync(SHOTS, { recursive: true });
	const browser = await h.launch();
	for (const [name, w, hh] of SIZES) {
		for (const land of [false, true]) {
			const vp = land ? { width: hh, height: w } : { width: w, height: hh };
			const tag = `${name}-${land ? 'land' : 'port'}`;
			const P = await h.setupPage(browser, 'P-' + tag, { context: { viewport: vp, deviceScaleFactor: 2, hasTouch: true, isMobile: true } });
			await P.page.waitForFunction(() => !!window.__tp?.test.v1?.showAskToast && !!window.__tp?.test.v1?.allowAllCard, null, { timeout: 60000 });
			for (const c of CARDS) {
				await clear(P);
				await raise(P, c.key);
				await P.page.waitForTimeout(500);
				const m = await measure(P, c.kind);
				const where = `${tag} ${c.key}`;
				if (m.missing) { h.check(false, `${where}: the card is up`); continue; }
				const [l, t, r, b] = m.rect;
				await P.page.screenshot({ path: path.join(SHOTS, `${tag}-${c.key}.png`) });
				const labels = m.buttons.map((x) => x.label);
				h.check(c.buttons.every((x) => labels.includes(x)), `${where}: buttons ${JSON.stringify(c.buttons)} shown (got ${JSON.stringify(labels)})`);
				h.check(l >= 0 && t >= 0 && r <= m.vw + 0.5 && b <= m.vh + 0.5, `${where}: card fully on screen rect=${m.rect} viewport=${m.vw}x${m.vh}`);
				h.check(m.buttons.every((x) => x.h >= 44 && x.w >= 44), `${where}: every button >= 44 px ${JSON.stringify(m.buttons.map((x) => `${x.label}:${x.w}x${x.h}`))}`);
				h.check(m.buttons.every((x) => x.l >= 0 && x.t >= 0 && x.r <= m.vw + 0.5 && x.b <= m.vh + 0.5), `${where}: every button on screen`);
				h.check(m.buttons.every((x) => x.onTop), `${where}: nothing over any button`);
				h.check(m.cut === 0 && !m.overflowX, `${where}: no text cut (cut=${m.cut} overflowX=${m.overflowX} wide=${JSON.stringify(m.wide)} sw=${m.sw})`);
			}
			await P.page.context().close();
		}
	}
	await browser.close();
});
