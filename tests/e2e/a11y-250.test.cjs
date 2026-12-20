// a11y-250: ACCESSIBILITY PASS over the UI new since v2.3.0, one page, dark AND light theme, then the OPPO Find N6
// folded (390x896) and unfolded (770x850) with touch.
//   1. Settings > AI > Permissions (trust levels): no serious/critical axe violation (contrast included), every
//      control named; Tab walks forward and Shift+Tab back through its controls
//   2. the "Bypass on" badge: axe clean, named, reachable by Tab
//   3. the AI's question toast (the same card the Play check and the save-project card use): axe clean; the polite
//      live region reads the question AND its choices; its buttons are reachable by Tab and answer by Enter
//   4. Scene panels: the list and a new panel window: axe clean; Escape closes the list and focus goes back to the
//      app menu button that opened it
//   5. phone (folded + unfolded, touch): the question toast's answers, the badge and the Scene panels list's buttons
//      are at least 44 px tall (WCAG 2.5.5 / owner rule) and the toast stays inside the screen
// Run: APP_URL=https://localhost:<port>/ node tests/e2e/a11y-250.test.cjs
const h = require('./helpers.cjs');
const { AxeBuilder } = require('@axe-core/playwright');

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
const GATED = new Set(['serious', 'critical']);
const FOLDED = { width: 390, height: 896 };
const UNFOLDED = { width: 770, height: 850 };

/** @param {any} page @param {string} surface @param {string} include */
async function gate(page, surface, include) {
	const shown = await page
		.locator(include)
		.first()
		.isVisible()
		.catch(() => false);
	h.check(shown, `${surface}: premise, ${include} is on screen`);
	if (!shown) return;
	const res = await new AxeBuilder({ page }).withTags(TAGS).include(include).analyze();
	const bad = res.violations.filter((v) => GATED.has(v.impact));
	for (const v of res.violations) {
		console.log(`  [${surface}] ${v.impact} ${v.id} (${v.nodes.length}) ${v.help}`);
		for (const n of v.nodes.slice(0, 5)) console.log(`      ${n.target}  ${String(n.failureSummary).split('\n').slice(0, 2).join(' | ').slice(0, 220)}`);
	}
	h.check(bad.length === 0, `${surface}: no serious/critical axe violations (${bad.map((v) => `${v.id}x${v.nodes.length}`).join(', ') || 'none'})`);
}

/** every visible button under `sel`: does a press 21 px above, below, left and right of its centre still land on it (a
 * 44 px target, an enlarged invisible hit area included)? @param {any} page @param {string} sel */
const minTarget = (page, sel) =>
	page.evaluate((s) => {
		const out = [];
		for (const el of document.querySelectorAll(s)) {
			const r = el.getBoundingClientRect();
			if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
			const cx = r.left + r.width / 2;
			const cy = r.top + r.height / 2;
			const pts = [
				[cx, cy - 21],
				[cx, cy + 21],
				[cx - 21, cy],
				[cx + 21, cy]
			];
			const miss = [];
			for (const [x, y] of pts) {
				const hit = document.elementFromPoint(Math.min(Math.max(x, 0), innerWidth - 1), Math.min(Math.max(y, 0), innerHeight - 1));
				if (!hit || !(hit === el || el.contains(hit))) miss.push(hit ? hit.id || hit.className?.toString().slice(0, 30) || hit.tagName : 'none');
			}
			out.push({ t: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24), h: Math.round(r.height), w: Math.round(r.width), ok: !miss.length, ...(miss.length ? { miss } : {}) });
		}
		return out;
	}, sel);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1440, height: 900 }, hasTouch: true }, storage: { toursSeen: '{"editor":true,"editor-touch":true}' } });
	const page = A.page;
	await page.locator('#restore-session-dismiss').click({ timeout: 3000 }).catch(() => {});
	await page.waitForFunction(() => !!window.__tp?.test.v1?.scenePanels && !!window.__tp?.test.v1?.trustLevel, null, { timeout: 60000 });
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.aiAssistantHidden.set('');
		s.showGrants.revokeAllGrants();
		s.showGrants.sessionAnswers.clear();
		s.trustLevel.trustLevelResetForTest();
		s.trustLevel.setTrustBadgeShown(true);
		s.scenePanels.forgetScenePanelsMine();
		localStorage.removeItem('controlsLayout');
	});
	const askToast = () => page.locator('.tp-toast[data-holds]').last();
	const ask = async () => {
		await page.evaluate(() => window.__tp.test.v1.showGrants.sessionAnswers.clear());
		// the in-app Assistant's own play_mode call: at Ask it raises the real question toast
		page.evaluate(() => window.__tp.test.v1.aiTools.executeAiTool('play_mode', { do: 'start' }, { person: true })).catch(() => {});
		await askToast().waitFor({ state: 'visible', timeout: 15000 });
		await page.waitForTimeout(300);
	};
	const answerNo = async () => {
		await askToast().getByRole('button', { name: 'No', exact: true }).click().catch(() => {});
		await page.waitForTimeout(400);
		await page.evaluate(() => window.__tp.test.v1.toastStore?.set?.([]));
		await page.locator('.tp-toast .tp-toast-x').evaluateAll((xs) => xs.forEach((x) => /** @type {any} */ (x).click()));
		await page.waitForTimeout(300);
	};

	for (const theme of ['dark', 'light']) {
		await page.evaluate((t) => window.__tp.test.v1.themes.theme.set(t), theme);
		await page.waitForTimeout(400);
		const T = `[${theme}]`;

		// ---- 1. Settings > AI > Permissions --------------------------------------------------------------------
		await page.evaluate(() => {
			const s = window.__tp.test.v1;
			s.trustLevel.setPerApp(false);
			s.settingsSection.set('ai');
			s.settingsOpen.set(true);
		});
		await page.waitForSelector('#ai-permissions', { timeout: 15000 }).catch(() => {});
		await page.waitForTimeout(500);
		await gate(page, `${T} 1. Settings > AI > Permissions`, '#ai-permissions');
		if (theme === 'dark') {
			// a Tab walk inside the section: forward reaches its controls in order, Shift+Tab comes back
			const first = page.locator('#ai-permissions').locator('button, input, select, summary, [tabindex="0"]').first();
			await first.focus().catch(() => {});
			const where = () => page.evaluate(() => (document.activeElement?.closest('#ai-permissions') ? document.activeElement.id || document.activeElement.tagName : 'OUT'));
			const ids = [];
			for (let i = 0; i < 12; i++) {
				const w = await where();
				ids.push(w);
				if (w === 'OUT') break;
				await page.keyboard.press('Tab');
			}
			await page.keyboard.press('Shift+Tab');
			const back = await where();
			const last = ids[ids.length - 2];
			h.check(ids.length >= 4 && ids.at(-1) === 'OUT' && !ids.slice(0, -1).includes('OUT') && back === last, `1. Tab walks the Permissions controls in order and leaves the section, Shift+Tab steps back onto its last control (${ids.join(' > ')}; back ${back})`);
		}
		await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(false));
		await page.waitForTimeout(400);

		// ---- 2. the Bypass badge ---------------------------------------------------------------------------------
		await page.evaluate(() => window.__tp.test.v1.trustLevel.setGlobalLevel('bypass', 'hour'));
		await page.waitForTimeout(400);
		await gate(page, `${T} 2. Bypass badge`, '#ai-bypass-badge');
		const badgeName = await page.locator('#ai-bypass-badge').getAttribute('aria-label').catch(() => '');
		h.check(!!badgeName && /bypass/i.test(badgeName), `${T} 2. the badge is named (${badgeName})`);
		await page.evaluate(() => window.__tp.test.v1.trustLevel.setGlobalLevel('ask', 'hour'));
		await page.waitForTimeout(300);

		// ---- 3. the AI's question toast ------------------------------------------------------------------------
		await ask();
		await gate(page, `${T} 3. question toast`, '.tp-toast[data-holds]');
		if (theme === 'dark') {
			const said = await page.evaluate(() => document.querySelector('#a11y-live-polite')?.textContent ?? '');
			const labels = await askToast().locator('.tp-toast-actions button').allInnerTexts();
			h.check(/test Play|Play/.test(said) && labels.length > 1 && labels.every((l) => said.includes(l.trim())), `3. the live region reads the question and its choices (${said.slice(0, 200)} | ${labels.join('/')})`);
			// keyboard: the toast's answers are buttons in the Tab order; Enter on "No" answers
			const no = askToast().getByRole('button', { name: 'No', exact: true });
			await no.focus();
			const focused = await page.evaluate(() => document.activeElement?.textContent?.trim());
			await page.keyboard.press('Enter');
			await h.eventually(() => page.locator('.tp-toast[data-holds]').count(), (n) => n === 0, `3. Enter on a focused "No" answers the question (focus was on "${focused}")`, 8000);
		}
		await answerNo();

		// ---- 4. Scene panels -----------------------------------------------------------------------------------
		await page.evaluate(() => window.__tp.test.v1.closeMenu.set(false));
		await page.waitForTimeout(400);
		await page.locator('#open-scene-panels').focus();
		await page.keyboard.press('Enter');
		await page.locator('[data-scene-panels-list]').waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
		await page.waitForTimeout(400);
		await gate(page, `${T} 4. Scene panels list`, '[data-scene-panels-list]');
		if (theme === 'dark') {
			const inList = await page.evaluate(() => !!document.activeElement?.closest('[data-scene-panels-list]'));
			h.check(inList, '4. opening the Scene panels list by keyboard moves focus into it');
			await page.keyboard.press('Escape');
			await page.waitForTimeout(400);
			const after = await page.evaluate(() => ({ open: !!document.querySelector('[data-scene-panels-list]'), on: document.activeElement?.id || document.activeElement?.tagName }));
			h.check(!after.open && after.on !== 'BODY', `4. Escape closes the list and focus goes back to the app, not the page body (${JSON.stringify(after)})`);
			await page.evaluate(() => window.__tp.test.v1.closeMenu.set(false));
			await page.waitForTimeout(300);
			await page.click('#open-scene-panels');
			await page.locator('[data-scene-panels-list]').waitFor({ state: 'visible', timeout: 15000 });
			await page.getByRole('button', { name: 'New panel' }).click();
			await page.locator('[data-scene-panel]').first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
			await page.waitForTimeout(500);
		}
		await gate(page, `${T} 4. Scene panel window`, '[data-scene-panel]');
		await page.keyboard.press('Escape').catch(() => {});
		await page.waitForTimeout(300);
	}
	await page.evaluate(() => window.__tp.test.v1.themes.theme.set('dark'));

	// ---- 5. phone: touch targets ---------------------------------------------------------------------------------
	for (const [name, vp] of [
		['folded', FOLDED],
		['unfolded', UNFOLDED]
	]) {
		await page.setViewportSize(vp);
		await page.waitForTimeout(1200);
		await ask();
		const btns = await minTarget(page, '.tp-toast[data-holds] .tp-toast-actions button, .tp-toast[data-holds] .tp-toast-x');
		h.check(btns.length > 1 && btns.every((b) => b.ok), `5. ${name}: the question toast's buttons take a 44 px press (${JSON.stringify(btns)})`);
		const box = await askToast().boundingBox();
		h.check(!!box && box.x >= 0 && box.x + box.width <= vp.width + 1, `5. ${name}: the question toast fits the screen (${JSON.stringify(box)})`);
		await answerNo();
		await page.evaluate(() => window.__tp.test.v1.trustLevel.setGlobalLevel('bypass', 'hour'));
		await page.waitForTimeout(400);
		const badge = await minTarget(page, '#ai-bypass-badge');
		h.check(badge.length === 1 && badge[0].ok, `5. ${name}: the Bypass badge takes a 44 px press (${JSON.stringify(badge)})`);
		await page.evaluate(() => window.__tp.test.v1.trustLevel.setGlobalLevel('ask', 'hour'));
		await page.evaluate(() => window.__tp.test.v1.scenePanels.scenePanelsListOpen.set(true));
		await page.locator('[data-scene-panels-list]').waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
		await page.waitForTimeout(400);
		// the phone sheet's grab bar (ui/SheetGrip, every sheet's) is a drag strip, not this lane's: left out
		const lb = await minTarget(page, '#scene-panels-list button:not(.tbx-sheet-resize button)');
		h.check(lb.length > 3 && lb.every((b) => b.ok), `5. ${name}: the Scene panels list's buttons (header included) take a 44 px press (${JSON.stringify(lb)})`);
		// open the first panel (it may still be open from section 4: a press on an open one closes it)
		const row = page.locator('#scene-panels-list .sp-open').first();
		if ((await row.getAttribute('aria-pressed')) !== 'true') await row.click();
		await page.evaluate(() => window.__tp.test.v1.scenePanels.scenePanelsListOpen.set(false));
		await page.locator('[id^="ap-scene-"]').first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
		await page.waitForTimeout(400);
		const wb = await minTarget(page, '[id^="ap-scene-"] .toolbox-header button');
		h.check(wb.length > 0 && wb.every((b) => b.ok), `5. ${name}: a Scene panel window's header buttons take a 44 px press (${JSON.stringify(wb)})`);
		await page.locator('[id^="ap-scene-"] .sp-close').first().click().catch(() => {});
		await page.evaluate(() => window.__tp.test.v1.scenePanels.scenePanelsListOpen.set(false));
		await page.waitForTimeout(300);
	}
	await h.finish(browser);
});
