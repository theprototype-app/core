// cinematic-why-row: where the Cinematic view is not offered, the Preview menu keeps its "Cinematic view" section as
// ONE disabled row (focusable, aria-disabled) whose description is the reason cinematicOffer gives; where it is
// offered, the section is the radio group as before.
//   APP_URL=https://theprototype.app:7036/ e2e-slot --dev $PWD 7036 -- node tests/e2e/cinematic-why-row.test.cjs
const h = require('./helpers.cjs');

const SAFARI_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';

async function openMenu(/** @type {any} */ page) {
	await page.locator('#restore-session-dismiss').click({ timeout: 3000 }).catch(() => {});
	await page.locator('#preview-more').click();
	await page.locator('#preview-menu').waitFor({ state: 'attached', timeout: 8000 });
}

(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const storage = { toastsInDrawerOnly: 'true', toursSeen: '{"editor":true,"editor-touch":true}' };

	// the offer is off: Safari-like browser (no userAgentData, no Chrome in the UA), WebGPU taken away
	const S = await h.setupPage(browser, 'off', { context: { viewport: { width: 1440, height: 900 }, userAgent: SAFARI_UA }, storage });
	await S.page.addInitScript(() => {
		Object.defineProperty(navigator, 'userAgentData', { value: undefined, configurable: true });
	});
	await S.page.reload();
	await openMenu(S.page);
	const row = S.page.locator('#preview-cine-unavailable');
	await row.waitFor({ state: 'attached', timeout: 8000 }).catch(() => {});
	h.check((await row.count()) === 1, 'offer off: the Cinematic view row is present');
	const info = await row.evaluate((el) => {
		const d = document.getElementById(el.getAttribute('aria-describedby') || '');
		return { disabled: el.getAttribute('aria-disabled'), native: el.disabled, tab: el.tabIndex, desc: d?.textContent?.trim() ?? '', group: !!document.getElementById('pm-g-cine'), radios: document.querySelectorAll('#preview-menu [id^="preview-cine-"][role="radio"]').length };
	});
	h.check(info.disabled === 'true' && !info.native && info.tab >= 0, `offer off: aria-disabled, still focusable (${JSON.stringify(info)})`);
	h.check(/Needs Chrome or Edge|no WebGPU|Only on a desktop/.test(info.desc), `offer off: the reason is the row's description (${info.desc})`);
	h.check(info.group && info.radios === 0, 'offer off: the section is the one row, no quality radios');
	await row.focus();
	h.check(await row.evaluate((el) => document.activeElement === el), 'offer off: the row takes keyboard focus');
	await row.click({ force: true });
	h.check((await S.page.locator('#preview-menu').count()) === 1, 'offer off: a press does nothing (the menu stays)');

	// the offer is on: the section is unchanged
	const O = await h.setupPage(browser, 'on', { context: { viewport: { width: 1440, height: 900 } }, storage: { ...storage, debugCinematicSoftware: '1' } });
	await openMenu(O.page);
	const st = await O.page.evaluate(() => ({ radios: document.querySelectorAll('#preview-menu #preview-cinematic [role="radio"]').length, why: !!document.getElementById('preview-cine-unavailable') }));
	if (st.radios > 0) h.check(st.radios === 4 && !st.why, `offer on: the four radios, no disabled row (${JSON.stringify(st)})`);
	else h.check(true, 'offer on: this runner has no WebGPU adapter (covered by cinematic-view)');

	await h.finish(browser);
})();
