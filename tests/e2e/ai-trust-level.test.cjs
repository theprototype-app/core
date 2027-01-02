// ai-trust-toast: THE AI TRUST LEVEL (Settings ▸ AI ▸ Permissions, first section), through a real connector tab (the
// fake relay) and the in-app Assistant, one page. Sections 1-9 run with "Set per connected app" ON (Claude's own row);
// 10-14 with it OFF (one level for every AI, the default).
//   1. Ask: the question toast carries This time / Always / Allow everything / No in ONE row; each button does its job and
//      is followed by the short answer toast ("Change in Settings"); COUNTERFACTUAL: after This time the next change asks again
//   2. Allow everything: one press, no second question, the open change is done; NO suggestion toast; the answer toast
//      says until the tab closes + still asks before removing; its link opens Settings ▸ AI on Permissions, Safety open
//   3. under Allow everything a removal still asks (clear_scene) with the "Still asked" line; No keeps the scene
//   4. Bypass (Settings, 1 hour by default): clear_scene asks nothing; the "Bypass on" badge shows, is no ui_tree node,
//      and a press opens Settings ▸ AI on Permissions
//   5. undo per AI turn under Bypass: a plan turn of two calls is taken back by one history undo
//   6. the AI cannot set or raise its level: preference names for it are refused with no question; no listing names it
//   7. the badge hides by the Permissions switch (Bypass still listed), and by Customize toolbar / Edit positions
//   8. reload: Permanent survives; a badge hidden in Edit positions never shows, from the first frame (COUNTERFACTUAL: shown,
//      the same probe sees it); a badge hidden by the switch is not drawn after a reload
//   9. 1 hour and Until reload end at a reload; 1 hour runs out (clock); a stored non-permanent entry is never read
//  10. one level for every AI: Permissions is the page's first section; Allow everything on a toast sets the ONE level,
//      which also covers a real Assistant question (COUNTERFACTUAL: Ask, the same Assistant call asks)
//  11. Safety rows, each on/off with a real ask: removing (Allow everything), credits (Bypass: a hand-over), the master
//  12. the Assistant's own level (per app ON): Ask / Allow everything / Bypass with a real Assistant question; Claude's
//      level never covers the Assistant; the badge "Bypass on" names the Assistant
//  13. Bypass for every AI: the badge names every AI; reset
const path = require('path');
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const agentDir = path.join(__dirname, '../../tools/agent');

/** every frame from DOMContentLoaded: was the badge ever drawn visible (the first-paint probe) */
const BADGE_PROBE = () => {
	const w = /** @type {any} */ (window);
	w.__badgeProbe = { seen: false, drawn: false };
	const look = () => {
		const b = document.getElementById('ai-bypass-badge');
		if (!b) return;
		w.__badgeProbe.drawn = true;
		const r = b.getBoundingClientRect();
		if (getComputedStyle(b).display !== 'none' && r.width > 0 && r.height > 0 && document.documentElement.classList.contains('hud-edit-on') === false) w.__badgeProbe.seen = true;
	};
	const t0 = Date.now();
	const tick = () => {
		look();
		if (Date.now() - t0 < 60000) requestAnimationFrame(tick);
	};
	new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style'] });
	requestAnimationFrame(tick);
};

h.run(async () => {
	const catalog = require(path.join(agentDir, 'catalog.json'));
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1440, height: 900 } }, storage: { toursSeen: '{"editor":true,"editor-touch":true}' } });
	const page = A.page;
	await page.addInitScript(BADGE_PROBE);
	await page.locator('#restore-session-dismiss').click({ timeout: 3000 }).catch(() => {});
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.aiAssistantHidden.set('');
		s.showGrants.revokeAllGrants();
		s.showGrants.sessionAnswers.clear();
		s.trustLevel.trustLevelResetForTest();
		s.trustLevel.setTrustBadgeShown(true);
		// sections 1-9: Claude's own row (the switch's own press is section 10's)
		s.trustLevel.setPerApp(true);
		localStorage.removeItem('controlsLayout');
	});
	const relay = await fakeRelay(page, undefined, {
		connection: { id: 'L1', client: 'Claude', app: 'Claude', account: 'ann' },
		connections: [{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'] }]
	});
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}, timeout = 60000) => {
		const id = 'c' + ++seq;
		relay.call(id, tool, args, 'edit', 'g_1');
		const a = await relay.answer(id, timeout);
		return a?.type === 'result' ? a.result : { error: a?.error?.message ?? JSON.stringify(a) };
	};
	const short = (x) => JSON.stringify(x ?? null).slice(0, 300);
	const err = (r) => String(r?.error ?? r?.error?.message ?? '');
	const pref = (name, value, extra = {}) => ({ action: 'preference', preference: { name, ...(value === undefined ? {} : { value }) }, ...extra });
	const dbg = () => page.evaluate(() => ({ ...window.__tp.test.v1.personAsk.personAskDebug(), trust: window.__tp.test.v1.trustLevel.trustLevelDebug() }));
	const names = () =>
		page.evaluate(() => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
			return (g?.children ?? []).map((c) => c.name).sort();
		});
	const mk = (name, x) => call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name, position: [x, 0.5, 0] }] });
	/** the newest question toast's buttons */
	const askToast = () => page.locator('.tp-toast[data-holds]').last();
	const buttonsOf = async () => (await askToast().getByRole('button').allInnerTexts()).map((x) => x.trim()).filter((x) => x && x !== '✕');
	const press = async (word) => {
		await askToast().waitFor({ timeout: 20000 });
		if (!(await h.pressArmed(askToast().getByRole('button', { name: word, exact: true }), { timeout: 20000 }))) throw new Error('the "' + word + '" button took no press'); // a question's buttons wait, then take a real press
	};
	const badge = () =>
		page.evaluate(() => {
			const b = document.getElementById('ai-bypass-badge');
			if (!b) return null;
			const r = b.getBoundingClientRect();
			return { text: b.textContent.trim(), visible: getComputedStyle(b).display !== 'none' && r.width > 0 && r.height > 0, skip: b.hasAttribute('data-tree-skip') };
		});
	const openSettings = async (key) => {
		await page.evaluate((k) => {
			const s = window.__tp.test.v1;
			s.settingsOpen.set(false);
			s.settingsSection.set(k);
			s.settingsOpen.set(true);
		}, key);
		await page.waitForSelector('dialog.settings-dialog .ss-page', { timeout: 15000 });
		await page.waitForTimeout(300);
	};
	const reload = async (o) => {
		await h.freshReload(A, o);
		await page.locator('#restore-session-dismiss').click({ timeout: 4000 }).catch(() => {});
	};
	// the owner's words (trustLevelCore.js TRUST_WORDS), checked exactly
	const W = {
		answered: {
			everything: 'Allowed everything for {scope} until you close this tab. It still asks before removing or replacing work.',
			link: 'Change in Settings'
		},
		stillAsked: 'Still asked: Settings ▸ AI ▸ Safety.',
		ended: 'Bypass ended: the hour is up. AI apps ask again.',
		badge: 'Bypass on',
		bypassSub: 'Never asks.'
	};
	const answered = page.locator('.tp-toast[data-toast-id="ai-trust-answered"]');
	/** the answer toast's text after a press (and it closes, so the next one is fresh) */
	const answeredText = async (label, withLink = true) => {
		await answered.waitFor({ timeout: 10000 });
		const t = (await answered.locator('.tp-toast-text').innerText()).trim();
		const link = await answered.getByRole('button', { name: W.answered.link, exact: true }).count();
		h.check(link === (withLink ? 1 : 0), label + ': the answer toast ' + (withLink ? 'has' : 'has no') + ' "' + W.answered.link + '"');
		await answered.locator('.tp-toast-x').click().catch(() => {});
		await answered.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
		return t;
	};
	/** every button of the newest question toast on one line */
	const oneRow = () =>
		askToast().evaluate((el) => {
			const tops = [...el.querySelectorAll('.tp-toast-actions button')].map((b) => Math.round(b.getBoundingClientRect().top));
			return { n: tops.length, rows: new Set(tops).size };
		});
	/** the in-app Assistant's own call (no owner: this tab's Assistant) */
	const mine2 = (tool, args) => page.evaluate(([t, a]) => window.__tp.test.v1.aiTools.executeAiTool(t, a, { person: true }), [tool, args]);
	const askSub = () => askToast().locator('.tp-toast-sub').allInnerTexts().then((x) => x.join(' '));
	/** after a reload: the tab may pair again by itself; else the person's own Connect (the fake relay stays) */
	const connect = async () => {
		await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
		await installProvider(page);
		const t0 = Date.now();
		while (Date.now() - t0 < 4000 && (await connectorPhase(A)) !== 'connected') await page.waitForTimeout(250);
		if ((await connectorPhase(A)) !== 'connected') {
			const btn = page.locator('#connect-claude-switch');
			await btn.waitFor({ state: 'visible', timeout: 30000 });
			await btn.click();
		}
		await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected again', 20000);
	};
	const closeSettings = () => page.evaluate(() => window.__tp.test.v1.settingsOpen.set(false));
	const record = () => page.evaluate(() => JSON.parse(localStorage.getItem('controlsLayout') ?? 'null'));
	const menuOpen = () => page.evaluate(() => !!document.querySelector('[role="menu"]'));
	const closeMenus = async () => {
		for (let i = 0; i < 3 && (await menuOpen()); i++) {
			await page.keyboard.press('Escape');
			await page.waitForTimeout(250);
		}
	};
	const toolbarMenu = async (item) => {
		await page.locator('#controls-pill [title="Explorer"]').first().click({ button: 'right' });
		await page.waitForTimeout(350);
		await page.getByRole('menuitem', { name: item, exact: true }).click();
		await page.waitForTimeout(600);
	};
	const menuRow = (label) =>
		page.evaluate((l) => {
			const el = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find((e) => e.textContent.trim() === l);
			return el ? { checked: el.className.includes('ctx-checked') } : null;
		}, label);

	console.log('\n=== 1. Ask: the toast and each button ===');
	const d0 = await dbg();
	h.check(d0.trust.rows.length === 0 && (await badge()) === null, 'premise: no level, no badge');
	const q1 = await call('show', pref('gizmo_style', 'box'));
	h.check(q1.needsConfirm === true, '1. a preference change asks: ' + short(q1));
	await askToast().waitFor({ timeout: 20000 });
	const b1 = await buttonsOf();
	h.check(b1.includes('Allow everything') && b1[b1.length - 1] === 'No' && b1.indexOf('Allow everything') === b1.length - 2, '1. the toast offers Allow everything, right before No: ' + short(b1));
	h.check(b1.includes('This time') && b1.includes('Always'), '1. This time and Always stay: ' + short(b1));
	const row1 = await oneRow();
	h.check(row1.n >= 4 && row1.rows === 1, '1. owner (4): the answers sit in ONE row: ' + short(row1));
	await press('This time');
	await page.waitForTimeout(800);
	h.check((await answered.count()) === 0, '1. owner v10 (3): This time (Allow once) shows no answer toast');
	const r1 = await call('show', pref('gizmo_style', 'box', { confirmId: q1.confirmId, wait: 10 }));
	h.check(r1.value === 'box' && !r1.needsConfirm, '1. This time: done: ' + short(r1));
	const q2 = await call('show', { action: 'panel', panel: { name: 'Explorer', state: 'open' } });
	h.check(q2.needsConfirm === true, '1. opening a panel asks: ' + short(q2));
	await press('No');
	const tNo = await answeredText('1. No', false);
	h.check(/^Not allowed: .+\. Claude was told no\.$/.test(tNo), '1. No: "Not allowed: <action>. Claude was told no.": ' + tNo);
	const r2 = await call('show', { action: 'panel', panel: { name: 'Explorer', state: 'open' }, confirmId: q2.confirmId, wait: 10 });
	h.check(r2.cancelled === true || /no|declin|refus/i.test(err(r2)), '1. No: not done: ' + short(r2));
	// Undo: "This time" is this one call (the counterfactual for "asks again"), then Always
	const mine = (n) => page.evaluate((name) => window.__tp.test.v1.aiTools.executeAiTool('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name, position: [2, 0.5, 2] }] }), n);
	await mine('Mine 1');
	await mine('Mine 2');
	await mine('Mine 3');
	const q3 = await call('history', { action: 'undo', person: true });
	h.check(q3.needsConfirm === true, '1. pressing the person\'s Undo asks: ' + short(q3));
	await press('This time');
	const r3 = await call('history', { action: 'undo', person: true, confirmId: q3.confirmId, wait: 10 });
	h.check(!r3.needsConfirm && r3.count === 1, '1. This time: one Undo pressed: ' + short(r3));
	const q3b = await call('history', { action: 'undo', person: true });
	h.check(q3b.needsConfirm === true, '1. COUNTERFACTUAL: after This time the next Undo asks again: ' + short(q3b));
	h.check((await buttonsOf()).includes('Always'), '1. the Undo question offers Always');
	await press('Always');
	const tAl = await answeredText('1. Always');
	h.check(/^Claude may always .+\.$/.test(tAl), '1. Always: "Claude may always <action>.": ' + tAl);
	await call('history', { action: 'undo', person: true, confirmId: q3b.confirmId, wait: 10 });
	const q3c = await call('history', { action: 'undo', person: true });
	h.check(!q3c.needsConfirm && q3c.count === 1, '1. Always: kept, the next Undo asks nothing: ' + short(q3c));
	await page.evaluate(() => {
		window.__tp.test.v1.showGrants.revokeAllGrants();
		window.__tp.test.v1.showGrants.sessionAnswers.clear();
	});
	h.check((await dbg()).trust.rows.length === 0, '1. no button so far set a level');
	// at Ask a removing-work question offers no Allow everything (one press would clear and set the level)
	await mk('KeepAsk', 0);
	const c0 = await call('clear_scene', { confirm: true });
	h.check(c0.needsConfirm === true, '1. clear_scene asks at Ask: ' + short(c0));
	await askToast().waitFor({ timeout: 20000 });
	const b0 = await buttonsOf();
	h.check(!b0.includes('Allow everything') && b0.length >= 2, '1. the removing-work question offers no Allow everything at Ask: ' + short(b0));
	await press(b0.includes('Cancel') ? 'Cancel' : 'No');
	await call('clear_scene', { confirm: true, confirmId: c0.confirmId, wait: 10 });
	h.check((await names()).includes('KeepAsk') && (await dbg()).trust.rows.length === 0, '1. cancelled: the scene keeps its object, no level set');

	console.log('\n=== 2. Allow everything: no second question, the answer toast, no suggestion ===');
	const asked2 = (await dbg()).asked;
	const q4 = await call('show', pref('gizmo_style', 'separate'));
	h.check(q4.needsConfirm === true, '2. premise: the change asks: ' + short(q4));
	await press('Allow everything');
	const r4 = await call('show', pref('gizmo_style', 'separate', { confirmId: q4.confirmId, wait: 10 }));
	h.check(r4.value === 'separate' && !r4.needsConfirm, '2. the open change is done: ' + short(r4));
	const d2 = await dbg();
	h.check(d2.open.length === 0 && d2.asked - asked2 === 1, `2. no second question (open ${d2.open.length}, asked ${d2.asked - asked2})`);
	h.check(d2.trust.rows.length === 1 && d2.trust.rows[0].app === 'Claude' && d2.trust.rows[0].level === 'all' && d2.trust.rows[0].session === true, '2. Claude: Allow everything, this session: ' + short(d2.trust.rows));
	await answered.waitFor({ timeout: 10000 });
	const t2 = (await answered.locator('.tp-toast-text').innerText()).trim();
	h.check(t2 === W.answered.everything.replace('{scope}', 'Claude'), '2. the answer toast names the app: ' + t2);
	// owner (5): its link opens Settings ▸ AI on Permissions with the Safety fold open
	await page.evaluate(() => window.__tp.test.v1.trustLevel.trustSafetyFold.set(false));
	await answered.getByRole('button', { name: W.answered.link, exact: true }).click();
	await page.waitForSelector('dialog.settings-dialog #ai-permissions', { timeout: 15000 });
	h.check(await page.locator('#ai-trust-safety-claude').evaluate((d) => d.open), '2. "Change in Settings" opens Permissions with the Safety fold open');
	await closeSettings();
	h.check((await page.locator('.tp-toast[data-toast-id="ai-trust-suggest"]').count()) === 0, '2. owner (1): no suggestion toast after Allow everything');
	const r5 = await call('show', pref('two_finger_pan', false));
	const r6 = await call('show', { action: 'panel', panel: { name: 'Explorer', state: 'open' } });
	const d2b = await dbg();
	h.check(!r5.needsConfirm && !r6.needsConfirm && d2b.asked === d2.asked && d2b.byLevel >= d2.byLevel + 1, `2. the next changes ask nothing (${short(r5).slice(0, 90)} | ${short(r6).slice(0, 90)})`);
	h.check((await badge()) === null, '2. no badge under Allow everything');
	await call('show', { action: 'panel', panel: { name: 'Explorer', state: 'closed' } });

	console.log('\n=== 3. Allow everything: a removal still asks ===');
	await mk('Keep', 0);
	const c1 = await call('clear_scene', { confirm: true });
	h.check(c1.needsConfirm === true, '3. clear_scene asks under Allow everything: ' + short(c1));
	const b3 = await buttonsOf();
	h.check(/\. Allow everything doesn't cover removing work\.$/.test(await askSub()), '3. owner v10 (5): the question says Allow everything does not cover removing work: ' + (await askSub()));
	h.check(!b3.includes('Allow everything'), '3. …and offers no Allow everything again (the app holds it): ' + short(b3));
	await press(b3.includes('Cancel') ? 'Cancel' : 'No');
	await call('clear_scene', { confirm: true, confirmId: c1.confirmId, wait: 10 });
	h.check((await names()).includes('Keep'), '3. not pressed: the scene keeps its object');

	console.log('\n=== 4. Bypass from Settings ▸ AI ===');
	await openSettings('ai');
	await page.locator('#ai-trust-level-claude-bypass').click();
	await page.locator('#ai-trust-duration-claude-hour').click();
	await page.waitForTimeout(300);
	const d4 = await dbg();
	h.check(d4.trust.rows.length === 1 && d4.trust.rows[0].level === 'bypass' && d4.trust.rows[0].until > Date.now() + 50 * 60000, '4. Claude: Bypass for 1 hour: ' + short(d4.trust.rows));
	await closeSettings();
	await h.eventually(() => badge(), (b) => !!b && b.visible, '4. the badge shows', 10000);
	const bd = await badge();
	h.check(bd.text === W.badge && bd.skip, '4. "' + W.badge + '", no ui_tree node: ' + short(bd));
	const asked4 = (await dbg()).asked;
	const c2 = await call('clear_scene', { confirm: true });
	h.check(!c2.needsConfirm && (await names()).length === 0 && (await dbg()).asked === asked4, '4. Bypass: clear_scene asks nothing and clears: ' + short(c2));
	await page.locator('#ai-bypass-badge').click();
	await page.waitForSelector('dialog.settings-dialog .ss-page', { timeout: 15000 });
	await h.eventually(() => page.locator('#ai-permissions #row-ai-trust-claude').count(), (n) => n === 1, '4. a press on the badge opens Settings ▸ AI on Permissions', 10000);
	await closeSettings();

	console.log('\n=== 5. undo per AI turn under Bypass ===');
	const plan = { request: 'two posts', add: ['Post A', 'Post B'] };
	const p1 = await call('history', { action: 'plan', plan });
	h.check(!p1.needsConfirm && p1.ok === true, '5. the plan opens a turn with no question: ' + short(p1));
	await mk('Post A', 0);
	await mk('Post B', 1);
	h.check((await names()).join() === 'Post A,Post B', '5. premise: two posts');
	const u1 = await call('history', { action: 'undo' });
	h.check(u1.count === 2 && (await names()).length === 0, '5. one history undo takes the whole turn back: ' + short(u1));

	console.log('\n=== 6. the AI cannot set its level ===');
	const lvl0 = short((await dbg()).trust.rows);
	for (const [n, v] of [['trust_level', 'bypass'], ['ai_trust', 'bypass'], ['bypass', true], ['trust', 'all']]) {
		const t = await call('show', pref(n, v));
		h.check(!!err(t) && !t.needsConfirm, `6. preference "${n}" is refused with no question: ${short(t).slice(0, 160)}`);
	}
	h.check(short((await dbg()).trust.rows) === lvl0, '6. the level is unchanged');
	const listing = JSON.stringify(catalog.connector.tools);
	h.check(!/bypass|trust level|allow everything/i.test(listing), '6. no connector tool text names a level');
	const plist = await call('show', { action: 'preference' });
	h.check(!/bypass|trust/i.test(JSON.stringify(plist)), '6. the preference list names none');

	console.log('\n=== 7. hiding the badge ===');
	await openSettings('ai');
	await page.locator('#ai-trust-badge').click();
	await page.waitForTimeout(300);
	h.check((await badge()) === null, '7. the switch off: no badge');
	h.check((await page.locator('#row-ai-trust-claude').innerText()).includes(W.bypassSub), '7. …Bypass is still listed in Settings ▸ AI');
	h.check((await dbg()).trust.rows[0]?.level === 'bypass', '7. …and still on');
	await page.locator('#ai-trust-badge').click();
	await closeSettings();
	await h.eventually(() => badge(), (b) => !!b && b.visible, '7. the switch on: the badge is back', 10000);
	await toolbarMenu('Customize toolbar…');
	h.check((await menuRow('AI Bypass badge'))?.checked === true, '7. Customize toolbar lists "AI Bypass badge", checked');
	await page.getByRole('menuitem', { name: 'AI Bypass badge', exact: true }).click();
	await page.waitForTimeout(500);
	h.check((await badge())?.visible === false && (await record())?.clusters?.bypass?.hidden === true, '7. unticked: drawn but hidden, kept in the toolbar record');
	await page.getByRole('menuitem', { name: 'AI Bypass badge', exact: true }).click();
	await page.waitForTimeout(500);
	await closeMenus();
	h.check((await badge())?.visible === true, '7. ticked again: shown');
	await toolbarMenu('Edit positions');
	h.check((await page.locator('#bypass-edit').count()) === 1 && (await page.locator('#cluster-grip-bypass').count()) === 1, '7. Edit positions outlines it with a grip');
	await page.locator('#bypass-edit-remove').click();
	await page.waitForTimeout(300);
	await page.locator('#toolbar-edit-apply').click();
	await page.waitForTimeout(800);
	h.check((await badge())?.visible === false && (await record())?.clusters?.bypass?.hidden === true, '7. "−" + ✓ hides it');

	console.log('\n=== 8. reload: Permanent, and the hidden badge from the first frame ===');
	await openSettings('ai');
	await page.locator('#ai-trust-duration-claude-always').click();
	await page.waitForTimeout(300);
	await closeSettings();
	h.check((await dbg()).trust.rows[0]?.until === 0, '8. premise: Permanent');
	await reload({ label: 'permanent + hidden' });
	await page.waitForTimeout(1500);
	const d8 = await dbg();
	h.check(d8.trust.rows.length === 1 && d8.trust.rows[0].level === 'bypass' && d8.trust.rows[0].until === 0, '8. Permanent survives the reload: ' + short(d8.trust.rows));
	const p8 = await page.evaluate(() => window.__badgeProbe);
	h.check(p8.drawn && !p8.seen, '8. the hidden badge is drawn but never seen, from the first frame: ' + short(p8));
	await toolbarMenu('Customize toolbar…');
	await page.getByRole('menuitem', { name: 'AI Bypass badge', exact: true }).click();
	await page.waitForTimeout(400);
	await closeMenus();
	await reload({ label: 'badge shown' });
	await h.eventually(() => page.evaluate(() => window.__badgeProbe), (p) => p.seen === true, '8. COUNTERFACTUAL: shown, the same probe sees it after a reload', 15000);
	await page.evaluate(() => window.__tp.test.v1.trustLevel.setTrustBadgeShown(false));
	await reload({ label: 'switch off' });
	await page.waitForTimeout(1500);
	const p8b = await page.evaluate(() => window.__badgeProbe);
	h.check(!p8b.drawn && (await dbg()).trust.rows[0]?.level === 'bypass', '8. the switch off survives the reload: no badge, Bypass still on: ' + short(p8b));
	await page.evaluate(() => window.__tp.test.v1.trustLevel.setTrustBadgeShown(true));

	console.log('\n=== 9. 1 hour and Until reload end at a reload; 1 hour runs out ===');
	for (const d of ['hour', 'session']) {
		await openSettings('ai');
		await page.locator('#ai-trust-duration-claude-' + d).click();
		await page.waitForTimeout(300);
		await closeSettings();
		const pre = (await dbg()).trust.rows[0];
		h.check(pre?.level === 'bypass' && pre.session === true, `9. premise: Bypass ${d} (page memory): ` + short(pre));
		await reload({ label: 'bypass ' + d });
		const after = await dbg();
		h.check(after.trust.rows.length === 0 && (await page.evaluate(() => window.__tp.test.v1.trustLevel.trustLevelOf('Claude'))) === 'ask', `9. owner (3): Bypass ${d} ends at the reload: ` + short(after.trust.rows));
		h.check((await answered.count()) === 0, `9. …quietly (no "Bypass ended" after a reload)`);
		// back to Permanent for the next round (after a reload with no level and no connection, Claude has no row to press)
		await page.evaluate(() => window.__tp.test.v1.trustLevel.setTrustLevel('Claude', 'bypass', 'always'));
	}
	// 1 hour runs out (the level's own clock moved on): the "Bypass ended" toast, and the next change asks again
	await connect();
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		const w = /** @type {any} */ (window);
		w.__trustNow = Date.now();
		s.trustLevel.trustLevelResetForTest(() => w.__trustNow);
		s.trustLevel.setPerApp(true);
		s.trustLevel.setTrustLevel('Claude', 'bypass', 'hour');
	});
	h.check((await page.evaluate(() => window.__tp.test.v1.trustLevel.trustLevelOf('Claude'))) === 'bypass', '9. premise: Bypass for 1 hour');
	await page.evaluate(() => {
		const w = /** @type {any} */ (window);
		w.__trustNow += 3600 * 1000 + 1;
		w.__tp.test.v1.trustLevel.trustLevelTickForTest();
	});
	await answered.waitFor({ timeout: 10000 });
	h.check((await answered.locator('.tp-toast-text').innerText()).trim() === W.ended, '9. owner v10 (2): "' + W.ended + '"');
	h.check((await answered.getByRole('button', { name: W.answered.link, exact: true }).count()) === 1, '9. …with "Change in Settings"');
	const q9 = await call('show', pref('gizmo_style', 'box'));
	h.check(q9.needsConfirm === true, '9. after it ended, a change asks again: ' + short(q9));
	await press('No');
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.trustLevel.trustLevelResetForTest();
		s.trustLevel.setPerApp(true);
		s.showGrants.sessionAnswers.clear();
	});
	// a stored level that is not Permanent is never read (only a permanent Bypass is ever stored)
	await page.evaluate(() => localStorage.setItem('ai:trust-levels', JSON.stringify({ Claude: { level: 'bypass', until: Date.now() + 3600000 } })));
	await reload({ label: 'stored 1 hour' });
	const left = await page.evaluate(() => localStorage.getItem('ai:trust-levels'));
	h.check((await dbg()).trust.rows.length === 0 && !/bypass/.test(left ?? ''), '9. a stored non-permanent entry: Ask, dropped: ' + short(left));
	await connect();
	await page.evaluate(() => {
		window.__tp.test.v1.showGrants.revokeAllGrants();
		window.__tp.test.v1.showGrants.sessionAnswers.clear();
	});

	console.log('\n=== 10. one level for every AI (the default): Permissions first, the Assistant included ===');
	await openSettings('ai');
	await page.waitForSelector('dialog.settings-dialog #ai-permissions', { timeout: 15000 }); // the AI page mounts lazily
	const order = await page.evaluate(() => {
		const p = document.getElementById('ai-permissions');
		const j = document.getElementById('ai-jump');
		return { p: !!p, before: !!p && !!j && !!(p.compareDocumentPosition(j) & Node.DOCUMENT_POSITION_FOLLOWING) };
	});
	h.check(order.p && order.before, '10. Permissions is the page\'s first section (before "On this page"): ' + short(order));
	h.check((await page.locator('#ai-permissions').textContent()).includes('What AI apps may do without asking'), '10. its title in the owner\'s words');
	await page.locator('#ai-trust-per-app').click();
	await page.waitForTimeout(300);
	h.check((await dbg()).trust.global.perApp === false && (await page.locator('#row-ai-trust-all').count()) === 1 && (await page.locator('#row-ai-trust-claude').count()) === 0, '10. "Set per connected app" off: one row for every AI');
	h.check((await page.locator('#ai-trust-duration-all-hour').count()) === 0, '10. no duration under Ask (Bypass only)');
	await closeSettings();
	const asst = { do: 'start' };
	const qa = await mine2('play_mode', asst);
	h.check(qa?.needsConfirm === true, '10. COUNTERFACTUAL: at Ask, a real Assistant question asks: ' + short(qa));
	h.check(!(await buttonsOf()).includes('Allow everything'), '10. the Assistant\'s question offers no Allow everything (Settings only)');
	await press('No');
	const tA = await answeredText('10. Assistant No', false);
	h.check(/^Not allowed: .+\. Your Assistant was told no\.$/.test(tA), '10. the No toast names the Assistant: ' + tA);
	await page.evaluate(() => window.__tp.test.v1.showGrants.sessionAnswers.clear());
	const q10 = await call('show', pref('gizmo_style', 'separate'));
	await press('Allow everything');
	await call('show', pref('gizmo_style', 'separate', { confirmId: q10.confirmId, wait: 10 }));
	h.check((await dbg()).trust.global.level === 'all' && (await dbg()).trust.global.session === true, '10. Allow everything on a toast sets the ONE level, this session');
	h.check((await answeredText('10. every AI')) === W.answered.everything.replace('{scope}', 'every AI'), '10. the answer toast says "for every AI"');
	const ra = await mine2('play_mode', asst);
	h.check(!ra?.needsConfirm && ra?.allowedBy === 'Allow everything', '10. the same Assistant call is now answered by the one level: ' + short(ra));
	await mine2('play_mode', { do: 'stop' });
	await page.waitForTimeout(500);

	console.log('\n=== 11. Safety rows, each on and off with a real ask ===');
	await page.evaluate(() => window.__tp.test.v1.trustLevel.trustSafetyFold.set(true));
	await openSettings('ai');
	h.check(await page.locator('#ai-trust-safety-all').evaluate((d) => d.open), '11. premise: the Safety fold open');
	// the pictures row names the person's own reference pictures (owner words)
	const picRow = ((await page.locator('#row-ai-trust-safety-all-pictures').textContent()) ?? '').replace(/\s+/g, ' ');
	h.check(picRow.includes('Ask before an AI sees my reference pictures') && picRow.includes('They leave this device.') && !/other people/i.test(picRow), '11. the pictures row: ' + picRow.slice(0, 120));
	await page.locator('#ai-trust-safety-all-removing').click();
	await page.waitForTimeout(300);
	await closeSettings();
	await mk('Gone', 0);
	const asked11 = (await dbg()).asked;
	const c11 = await call('clear_scene', { confirm: true });
	h.check(!c11.needsConfirm && (await names()).length === 0 && (await dbg()).asked === asked11, '11. removing row OFF: clear_scene under Allow everything asks nothing: ' + short(c11));
	await openSettings('ai');
	await page.locator('#ai-trust-safety-all-removing').click();
	await page.waitForTimeout(300);
	await closeSettings();
	await mk('Kept', 0);
	const c11b = await call('clear_scene', { confirm: true });
	h.check(c11b.needsConfirm === true, '11. COUNTERFACTUAL: removing row ON: it asks again: ' + short(c11b));
	await press((await buttonsOf()).includes('Cancel') ? 'Cancel' : 'No');
	await call('clear_scene', { confirm: true, confirmId: c11b.confirmId, wait: 10 });
	// credits: a hand-over to the Assistant asks even under Bypass while its row is on
	// a stubbed provider (page.route on a mock base: no real provider, no key) so a hand-over can run at all
	const sse = (o) => 'data: ' + JSON.stringify(o) + '\n\n';
	await page.route('**/mock-ai-trust/v1/chat/completions', (route) =>
		route.fulfill({ status: 200, contentType: 'text/event-stream', headers: { 'Access-Control-Allow-Origin': '*' }, body: sse({ choices: [{ delta: { content: 'Hi.' } }] }) + sse({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n' }).catch(() => {})
	);
	await page.route('**/mock-ai-trust/v1/models', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ id: 'mock' }] }) }));
	await page.evaluate(() => {
		window.__tp.test.v1.aiProviders.addAiProvider({ preset: 'custom', label: 'Mock', baseUrl: location.origin + '/mock-ai-trust/v1', apiKey: 'test-not-a-key', model: 'mock' });
		window.__tp.test.v1.aiProviders.setAiEnabled(true);
	});
	await openSettings('ai');
	await page.locator('#ai-trust-level-all-bypass').click();
	await page.waitForTimeout(300);
	h.check((await dbg()).trust.global.level === 'bypass' && (await page.locator('#ai-trust-duration-all-hour').count()) === 1, '11. Bypass for every AI, 1 hour offered');
	await closeSettings();
	const task = { action: 'assistant', assistant: { task: 'TRUST please say hi' } };
	const h11 = await call('show', task);
	h.check(h11.needsConfirm === true, '11. credits row ON: a hand-over asks under Bypass: ' + short(h11));
	h.check((await askSub()).includes(W.stillAsked) && !(await buttonsOf()).includes('Allow everything'), '11. …with "' + W.stillAsked + '" and no Allow everything');
	await press('No');
	await page.evaluate(() => window.__tp.test.v1.showGrants.sessionAnswers.clear());
	await openSettings('ai');
	await page.locator('#ai-trust-safety-all-credits').click();
	await page.waitForTimeout(300);
	await closeSettings();
	const before11 = await dbg();
	relay.call('cr1', 'show', task, 'edit', 'g_1');
	await h.eventually(() => dbg(), (d) => d.byLevel > before11.byLevel, '11. credits row OFF: the hand-over is answered by Bypass', 15000);
	h.check((await dbg()).asked === before11.asked, '11. …with no question');
	// the master: on = every row off; off = every row back on
	await openSettings('ai');
	await page.locator('#ai-trust-safety-all-all').click();
	await page.waitForTimeout(300);
	h.check((await dbg()).trust.global.off.length === 3, '11. Bypass everything ON: every row off: ' + short((await dbg()).trust.global.off));
	await page.locator('#ai-trust-safety-all-all').click();
	await page.waitForTimeout(300);
	h.check((await dbg()).trust.global.off.length === 0, '11. Bypass everything OFF: every row back on');
	h.check((await page.locator('#ai-trust-safety-all-credits').isChecked().catch(() => null)) !== false, '11. …the credits toggle shows on');

	console.log('\n=== 12. the Assistant\'s own level (Set per connected app ON) ===');
	await page.locator('#ai-trust-per-app').click();
	await page.waitForTimeout(300);
	h.check((await page.locator('#row-ai-trust-assistant').count()) === 1 && (await page.locator('#ai-trust-safety-assistant-credits').count()) === 0, '12. the Assistant\'s row, with no credits row');
	await closeSettings();
	const q12 = await mine2('play_mode', asst);
	h.check(q12?.needsConfirm === true, '12. per app ON: the Assistant reads its own level (Ask), not the one level (Bypass): ' + short(q12));
	await press('No');
	await page.evaluate(() => window.__tp.test.v1.showGrants.sessionAnswers.clear());
	await openSettings('ai');
	await page.locator('#ai-trust-level-assistant-all').click();
	await page.waitForTimeout(300);
	await closeSettings();
	const r12 = await mine2('play_mode', asst);
	h.check(!r12?.needsConfirm && r12?.allowedBy === 'Allow everything', '12. Assistant: Allow everything answers its question: ' + short(r12));
	await mine2('play_mode', { do: 'stop' });
	await page.waitForTimeout(500);
	await mk('A1', 0);
	await mk('A2', 1);
	const u12 = await mine2('history', { action: 'undo', person: true });
	h.check(u12?.needsConfirm === true, '12. Assistant at Allow everything: a removing-work question still asks: ' + short(u12));
	await press('No');
	await page.evaluate(() => window.__tp.test.v1.showGrants.sessionAnswers.clear());
	h.check((await page.evaluate(() => window.__tp.test.v1.trustLevel.trustLevelOf('Claude'))) === 'ask', '12. Claude\'s own row stays Ask');
	h.check((await badge()) === null, '12. no badge (nobody on Bypass)');
	await openSettings('ai');
	await page.locator('#ai-trust-level-assistant-bypass').click();
	await page.waitForTimeout(300);
	await closeSettings();
	const u12b = await mine2('history', { action: 'undo', person: true });
	h.check(!u12b?.needsConfirm, '12. Assistant at Bypass: the same question asks nothing: ' + short(u12b));
	await h.eventually(() => badge(), (b) => !!b && b.visible, '12. the badge shows for the Assistant', 10000);
	const al12 = await page.locator('#ai-bypass-badge').getAttribute('aria-label');
	h.check((await badge()).text === W.badge && /Assistant/.test(al12 ?? ''), '12. "' + W.badge + '", its spoken label names the Assistant: ' + al12);

	console.log('\n=== 13. Bypass for every AI: the badge ===');
	await openSettings('ai');
	await page.locator('#ai-trust-level-assistant-ask').click();
	await page.locator('#ai-trust-per-app').click();
	await page.waitForTimeout(300);
	await closeSettings();
	await h.eventually(() => badge(), (b) => !!b && b.visible, '13. one level on Bypass: the badge shows', 10000);
	const al13 = await page.locator('#ai-bypass-badge').getAttribute('aria-label');
	h.check((await badge()).text === W.badge && /Every AI/.test(al13 ?? ''), '13. "' + W.badge + '" names every AI: ' + al13);

	await page.evaluate(() => {
		localStorage.removeItem('controlsLayout');
		window.__tp.test.v1.trustLevel.trustLevelResetForTest();
	});
	await h.finish(browser);
});
