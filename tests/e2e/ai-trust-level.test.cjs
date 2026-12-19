// ai-trust-toast: THE AI TRUST LEVEL per connected AI app, through a real connector tab (the fake relay), one page.
//   1. Ask (as before): the question toast carries This time / Always / Allow everything / No; each button does its job;
//      COUNTERFACTUAL: after This time the next change asks again
//   2. Allow everything: one press, no second question, the open change is done; then a suggestion toast (Settings ▸ AI,
//      Bypass, 1 hour or permanently); the next changes ask nothing; no badge
//   3. under Allow everything a removal still asks (clear_scene); No keeps the scene
//   4. Bypass (set by the person in Settings ▸ AI, 1 hour): clear_scene asks nothing; the "Claude: bypass" badge shows,
//      is no ui_tree node, and a press opens Settings ▸ AI on the card
//   5. undo per AI turn under Bypass: a plan turn of two calls is taken back by one history undo
//   6. the AI cannot set or raise its level: preference names for it are refused with no question; no listing names it
//   7. the badge hides by the Settings switch (Bypass still listed), and by Customize toolbar / Edit positions
//   8. reload: Permanent survives; a badge hidden in Edit positions never shows, from the first frame (COUNTERFACTUAL: shown,
//      the same probe sees it); a badge hidden by the switch is not drawn after a reload
//   9. expiry: a 1 hour level that runs out goes back to Ask (live, and on a reload past its end; the stale entry is dropped)
// Run: APP_URL='https://theprototype.app:7262/' node tests/e2e/ai-trust-level.test.cjs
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
		await askToast().getByRole('button', { name: word, exact: true }).click({ timeout: 20000 });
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
	await press('This time');
	const r1 = await call('show', pref('gizmo_style', 'box', { confirmId: q1.confirmId, wait: 10 }));
	h.check(r1.value === 'box' && !r1.needsConfirm, '1. This time: done: ' + short(r1));
	const q2 = await call('show', { action: 'panel', panel: { name: 'Explorer', state: 'open' } });
	h.check(q2.needsConfirm === true, '1. opening a panel asks: ' + short(q2));
	await press('No');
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
	await call('history', { action: 'undo', person: true, confirmId: q3b.confirmId, wait: 10 });
	const q3c = await call('history', { action: 'undo', person: true });
	h.check(!q3c.needsConfirm && q3c.count === 1, '1. Always: kept, the next Undo asks nothing: ' + short(q3c));
	await page.evaluate(() => {
		window.__tp.test.v1.showGrants.revokeAllGrants();
		window.__tp.test.v1.showGrants.sessionAnswers.clear();
	});
	h.check((await dbg()).trust.rows.length === 0, '1. no button so far set a level');

	console.log('\n=== 2. Allow everything: no second question, a suggestion after ===');
	const asked2 = (await dbg()).asked;
	const q4 = await call('show', pref('gizmo_style', 'separate'));
	h.check(q4.needsConfirm === true, '2. premise: the change asks: ' + short(q4));
	await press('Allow everything');
	const r4 = await call('show', pref('gizmo_style', 'separate', { confirmId: q4.confirmId, wait: 10 }));
	h.check(r4.value === 'separate' && !r4.needsConfirm, '2. the open change is done: ' + short(r4));
	const d2 = await dbg();
	h.check(d2.open.length === 0 && d2.asked - asked2 === 1, `2. no second question (open ${d2.open.length}, asked ${d2.asked - asked2})`);
	h.check(d2.trust.rows.length === 1 && d2.trust.rows[0].app === 'Claude' && d2.trust.rows[0].level === 'all' && d2.trust.rows[0].session === true, '2. Claude: Allow everything, this session: ' + short(d2.trust.rows));
	const sug = page.locator('.tp-toast[data-toast-id="ai-trust-suggest"]');
	await sug.waitFor({ timeout: 10000 });
	const sugText = (await sug.innerText()).replace(/\s+/g, ' ');
	h.check(/Bypass in Settings ▸ AI/.test(sugText) && /1 hour or permanently/.test(sugText) && /removing or replacing work too/.test(sugText), '2. the suggestion names Bypass, the time limit and permanent: ' + sugText.slice(0, 220));
	h.check((await sug.getByRole('button', { name: 'Settings', exact: true }).count()) === 1, '2. …with a Settings button');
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
	h.check(bd.text === 'Claude: bypass' && bd.skip, '4. "Claude: bypass", no ui_tree node: ' + short(bd));
	const asked4 = (await dbg()).asked;
	const c2 = await call('clear_scene', { confirm: true });
	h.check(!c2.needsConfirm && (await names()).length === 0 && (await dbg()).asked === asked4, '4. Bypass: clear_scene asks nothing and clears: ' + short(c2));
	await page.locator('#ai-bypass-badge').click();
	await page.waitForSelector('dialog.settings-dialog .ss-page', { timeout: 15000 });
	await h.eventually(() => page.locator('#row-ai-trust-claude').count(), (n) => n === 1, '4. a press on the badge opens Settings ▸ AI on the card', 10000);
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
	h.check((await page.locator('#row-ai-trust-claude').innerText()).includes('Asks nothing, removing or replacing work too'), '7. …Bypass is still listed in Settings ▸ AI');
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

	console.log('\n=== 9. expiry back to Ask ===');
	await page.evaluate(() => localStorage.setItem('ai:trust-levels', JSON.stringify({ Claude: { level: 'bypass', until: Date.now() + 25000 } })));
	await reload({ label: 'one hour almost out' });
	const d9 = await dbg();
	h.check(d9.trust.rows[0]?.level === 'bypass' && d9.trust.rows[0].until > 0, '9. premise: Bypass with a time left: ' + short(d9.trust.rows));
	await h.eventually(() => dbg(), (d) => d.trust.rows.length === 0, '9. it runs out live: back to Ask', 40000);
	h.check((await badge()) === null && (await page.evaluate(() => window.__tp.test.v1.trustLevel.trustLevelOf('Claude'))) === 'ask', '9. …no badge, Claude asks');
	await page.evaluate(() => localStorage.setItem('ai:trust-levels', JSON.stringify({ Claude: { level: 'bypass', until: Date.now() - 1000 } })));
	await reload({ label: 'one hour out' });
	const d9b = await dbg();
	const left = await page.evaluate(() => localStorage.getItem('ai:trust-levels'));
	h.check(d9b.trust.rows.length === 0 && !/Claude/.test(left ?? ''), '9. a reload past its end: Ask, the stale entry dropped: ' + short(left));

	await page.evaluate(() => {
		localStorage.removeItem('controlsLayout');
		window.__tp.test.v1.trustLevel.trustLevelResetForTest();
	});
	await h.finish(browser);
});
