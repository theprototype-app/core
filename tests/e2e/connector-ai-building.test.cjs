// ai-window-wording (owner decision 2 Dec, Option A; claude:9 STEP 0 ruling) — THE AI BUILDING SWITCH, two tabs.
// The connector keeps ONE tab per account (cloud worker-mcp: one Durable Object per account, measured in STEP 0 with
// `wrangler dev`); here the DO's half is the fake relay (connectorFake.cjs) and two pages are two tabs of one account.
//   1. B switches on while A holds it: B stays off, 'On in another tab. The AI builds there.' + [Use this tab], no
//      modal, no socket (the switch alone never moves it)
//   2. [Use this tab] is the confirm: B pairs and is on; A, closed 4002 by the DO, says 'Moved to another tab. This tab
//      is off now.' + [Use this tab] and does not pair again by itself
//   3. a blip of B's own link is never "another tab": B comes back on with no away words
//   4. the status line is a polite live region and hears every one of those changes (the modal is gone)
//   5. no AI tool reaches the switch: show {point} refuses its id and the fold's, ui_tree holds no connect-claude node, the
//      switch is still on after those calls (the calls go through the tab's connector dispatcher, the AI's own path)
//   6. after a first connection the steps fold to 'Set up another AI app'; pressing it opens them again
//   7. the OPPO Find N6 folded 353x681 + unfolded 718x587: no sideways scroll, the switch and [Use this tab] pressable with no scroll;
//      770x850: the welcome (steps open) fits without an inner scroll, the switch and
//      [Use this tab] are on screen and pressable; no emoji in the card
// Run: APP_URL='https://theprototype.app:6140/' npm run e2e -- connector-ai-building
const path = require('path');
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const OUT = process.env.E2E_OUT || 'test-results/ai-window-wording';
const txt = async (page, sel) => ((await page.locator(sel).first().textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
const pressed = (page) => page.locator('#connect-claude-switch').getAttribute('aria-pressed');
const pairs = (page) => page.evaluate(() => window.__connectorFake.pairs.length);
const OTHER = 'On in another tab. The AI builds there.';
const MOVED = 'Moved to another tab. This tab is off now.';
const ON = 'On in this tab · Claude is connected';

/** record every text the status line shows from now on (what a screen reader hears from a polite live region) */
const hear = (page) =>
	page.evaluate(() => {
		const w = /** @type {any} */ (window);
		const el = document.querySelector('#connect-claude-status');
		w.__heard = [];
		w.__heardObs?.disconnect();
		w.__heardObs = new MutationObserver(() => w.__heard.push((el?.textContent ?? '').replace(/\s+/g, ' ').trim()));
		if (el) w.__heardObs.observe(el, { subtree: true, childList: true, characterData: true });
	});
const heard = (page) => page.evaluate(() => /** @type {any} */ (window).__heard ?? []);

async function openWindow(page) {
	await page.evaluate(() => {
		window.__tp.test.v1.toastsInDrawerOnly?.set?.(true);
		window.__tp.test.v1.aiAssistantHidden.set('');
	});
	await page.locator('#connect-claude-switch').waitFor({ state: 'visible', timeout: 15000 });
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'tab-a');
	const B = await h.setupPage(browser, 'tab-b');
	const relayA = await fakeRelay(A.page);
	const relayB = await fakeRelay(B.page);
	await installProvider(A.page);
	await installProvider(B.page, undefined, true); // the DO answers B: another tab (A) holds the link
	await openWindow(A.page);
	await openWindow(B.page);

	// ---- A on --------------------------------------------------------------------------------------------
	await A.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'A connected', 15000);
	h.check((await txt(A.page, '#connect-claude-status')) === ON && (await pressed(A.page)) === 'true', `A: '${ON}', switch on (${await txt(A.page, '#connect-claude-status')})`);
	h.check((await txt(A.page, '#connect-claude-keep-open')).startsWith('Keep this tab open while it builds. It works with your access in this session.'), 'A: the keep-open line is exact');

	// ---- 1. B switches on while A holds it --------------------------------------------------------------
	await hear(B.page);
	await B.page.locator('#connect-claude-switch').click();
	await h.eventually(() => txt(B.page, '#connect-claude-status'), (t) => t === OTHER, 'B says another tab', 10000);
	h.check((await txt(B.page, '#connect-claude-status')) === OTHER, `1 B: '${OTHER}'`);
	h.check((await pressed(B.page)) === 'false' && (await txt(B.page, '#connect-claude .cc-sw-label')) === 'Off', '1 B: the switch is back to Off');
	h.check((await B.page.locator('#connect-claude-use-tab').textContent())?.trim() === 'Use this tab', '1 B: [Use this tab] offered');
	h.check((await B.page.locator('[role="dialog"], [role="alertdialog"]').count()) === 0, '1 B: no modal');
	h.check(relayB.sockets === 0 && (await connectorPhase(A)) === 'connected' && relayA.closed.length === 0, '1 B: no socket opened, A still holds it');

	// ---- 2. [Use this tab] = the confirm: newest wins, A is told --------------------------------------
	await hear(A.page);
	await B.page.locator('#connect-claude-use-tab').click();
	await h.eventually(() => connectorPhase(B), (p) => p === 'connected', 'B connected', 15000);
	h.check((await txt(B.page, '#connect-claude-status')) === ON && (await pressed(B.page)) === 'true' && relayB.sockets === 1, `2 B: taking over turns it on here (${await txt(B.page, '#connect-claude-status')})`);
	const pairsA = await pairs(A.page);
	relayA.drop(4002); // what the DO does to the tab that held it (STEP 0: 'the first tab closes with 4002')
	await h.eventually(() => txt(A.page, '#connect-claude-status'), (t) => t === MOVED, 'A says moved', 10000);
	h.check((await txt(A.page, '#connect-claude-status')) === MOVED && (await pressed(A.page)) === 'false', `2 A: '${MOVED}', switch Off`);
	h.check((await A.page.locator('#connect-claude-use-tab').textContent())?.trim() === 'Use this tab', '2 A: [Use this tab] offered');
	await A.page.waitForTimeout(3000);
	h.check((await pairs(A.page)) === pairsA && (await connectorPhase(A)) === 'closed', `2 A: no re-pair by itself (pairs ${pairsA} → ${await pairs(A.page)})`);

	// ---- 3. a blip of B's own link is not another tab ---------------------------------------------------
	const sockB = relayB.sockets;
	relayB.drop(4000);
	await h.eventually(() => connectorPhase(B), (p) => p === 'connected' && relayB.sockets > sockB, 'B back after a blip', 20000);
	h.check((await txt(B.page, '#connect-claude-status')) === ON && (await B.page.locator('#connect-claude-use-tab').count()) === 0, `3 B: a blip comes back on, no away words (${await txt(B.page, '#connect-claude-status')})`);

	// ---- 4. the live region --------------------------------------------------------------------------
	const live = await B.page.locator('#connect-claude-status').evaluate((el) => [el.getAttribute('role'), el.getAttribute('aria-live')].join('/'));
	const hb = await heard(B.page);
	const ha = await heard(A.page);
	h.check(live === 'status/polite' && hb.includes(OTHER) && hb.includes(ON) && ha.includes(MOVED), `4 the status is a polite live region and heard each change (B: ${[...new Set(hb)].join(' | ')}; A: ${[...new Set(ha)].join(' | ')})`);

	// ---- 5. no AI tool reaches the switch ------------------------------------------------------------
	const hello = relayB.frames.filter((x) => x.f.type === 'hello').pop()?.f;
	console.log('  tab tools: ' + ['ui_tree', 'show'].map((t) => t + '=' + !!hello?.tools?.includes(t)).join(' '));
	relayB.call('aw-p1', 'show', { action: 'point', point: { id: 'connect-claude-switch' } });
	relayB.call('aw-p2', 'show', { action: 'point', point: { id: 'connect-claude-setup-more' } });
	relayB.call('aw-t1', 'ui_tree', {});
	const p1 = await relayB.answer('aw-p1');
	const p2 = await relayB.answer('aw-p2');
	const t1 = await relayB.answer('aw-t1');
	const refused = (a) => !!a && (a.type === 'error' || a.result?.refused === true || a.result?.ok === false || /refus|not.*(found|allowed)|unknown/i.test(JSON.stringify(a)));
	h.check(refused(p1) && refused(p2), `5 show {point} refuses the switch and the fold (${JSON.stringify(p1).slice(0, 140)} / ${JSON.stringify(p2).slice(0, 100)})`);
	h.check(!!t1 && !/connect-claude/.test(JSON.stringify(t1)), `5 ui_tree holds no connect-claude node (${JSON.stringify(t1).slice(0, 120)})`);
	h.check((await pressed(B.page)) === 'true' && (await connectorPhase(B)) === 'connected', '5 the switch is still on after the AI calls');

	// ---- 6. the steps fold after a first connection ----------------------------------------------------
	await B.page.locator('#connect-claude-switch').click(); // off: the kill switch
	await h.eventually(() => connectorPhase(B), (p) => p === 'idle', 'B off', 10000);
	const more = B.page.locator('#ai-welcome #connect-claude-setup-more');
	await more.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
	h.check((await more.isVisible()) && (await more.textContent())?.trim() === 'Set up another AI app' && (await B.page.locator('#connect-claude-steps').count()) === 0, '6 the steps fold to Set up another AI app');
	h.check((await txt(B.page, '#connect-claude-status')) === '', '6 folded: no "First time?" line');
	await more.click();
	h.check(await B.page.locator('#connect-claude-steps').isVisible(), '6 pressing it opens the steps again');
	h.check(h.pageErrors(A).length === 0 && h.pageErrors(B).length === 0, `no page errors (${[...h.pageErrors(A), ...h.pageErrors(B)].slice(0, 2).join(' | ')})`);
	await h.closePeer(A);
	await h.closePeer(B);

	// ---- 7. the OPPO Find N6 -------------------------------------------------------------------------
	for (const [name, viewport] of [
		['folded', { width: 353, height: 681 }],
		['unfolded', { width: 718, height: 587 }],
		// claude:2 ruling 2 Dec: the no-inner-scroll check with the steps open runs at the N6's CSS size 770x850 (as connector-window);
		// at 718x587 the window caps at the viewport and the welcome scrolls inside on base too (sh 496 vs ch 240, base ~470)
		['unfolded-css', { width: 770, height: 850 }]
	]) {
		const full = name === 'unfolded-css';
		const P = await h.setupPage(browser, 'n6-' + name, { context: { viewport, deviceScaleFactor: 3, isMobile: true, hasTouch: true } });
		await installProvider(P.page, undefined, true);
		await fakeRelay(P.page);
		await openWindow(P.page);
		await P.page.waitForTimeout(600); // the sheet's height transition / the window's re-clamp
		const fits = async (sel) => {
			const box = await P.page.locator(sel).first().boundingBox();
			const hit = box ? await P.page.evaluate(([x, y, s]) => !!document.elementFromPoint(x, y)?.closest(s), [box.x + box.width / 2, box.y + box.height / 2, sel]) : false;
			return { ok: !!box && box.x >= 0 && box.x + box.width <= viewport.width && box.y >= 0 && box.y + box.height <= viewport.height && box.height >= 32 && hit, box, hit };
		};
		const fit = () =>
			P.page.evaluate(() => {
				const win = document.querySelector('#chat-window');
				const sc = document.querySelector('#ai-welcome')?.closest('.overflow-y-auto');
				const card = document.querySelector('#connect-claude');
				const r = card.getBoundingClientRect();
				return { docked: win?.getAttribute('data-pd-host') === 'shown', sh: sc?.scrollHeight, ch: sc?.clientHeight, cardB: Math.round(r.bottom), sw: card.scrollWidth, cw: card.clientWidth, vh: innerHeight };
			});
		const f1 = await fit();
		const sw = await fits('#connect-claude .cc-switch');
		if (full) h.check(f1.sh <= f1.ch + 1 && f1.sw <= f1.cw && f1.cardB <= f1.vh, `7 N6 ${name}: the welcome (steps open) fits with no inner scroll (${JSON.stringify(f1)})`);
		else h.check(f1.sw <= f1.cw, `7 N6 ${name}: the card has no sideways scroll (${JSON.stringify(f1)})`);
		h.check(sw.ok, `7 N6 ${name}: the switch is on screen and pressable without any scroll (${JSON.stringify(sw.box)}, hit ${sw.hit})`);
		await P.page.screenshot({ path: path.join(OUT, `n6-${name}-off.png`) }).catch(() => {});
		await P.page.locator('#connect-claude-switch').click();
		await P.page.locator('#connect-claude-use-tab').waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
		const ut = await fits('#connect-claude-use-tab');
		const f2 = await fit();
		h.check(ut.ok && f2.sw <= f2.cw, `7 N6 ${name}: 'On in another tab' + [Use this tab] on screen and pressable without any scroll (${JSON.stringify(ut.box)}, ${JSON.stringify(f2)})`);
		const emoji = await P.page.evaluate(() => /\p{Extended_Pictographic}/u.test(document.querySelector('#connect-claude')?.textContent ?? ''));
		h.check(!emoji, `7 N6 ${name}: no emoji in the card`);
		await P.page.screenshot({ path: path.join(OUT, `n6-${name}-other-tab.png`) }).catch(() => {});
		await h.closePeer(P);
	}

	await h.finish(browser);
});
