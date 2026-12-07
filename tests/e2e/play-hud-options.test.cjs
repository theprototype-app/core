// play-hud-options (owner, 6 Dec 2026): THE PLAY SCREEN ON A PHONE, three of the person's own choices.
//   1. "Show the centre dot": the dot (crosshair) can be hidden in Play.
//   2. "Show the exit button": the X is its own row. It used to live inside the touch controls, so Hidden
//      controls took the only on-screen way out with them. Esc and Back still end Play without it.
//   3. "Show touch controls" is Shown / Auto-hide / Hidden. Auto-hide fades them out 4 s after the last
//      finger lifts and a touch anywhere brings them back. The old values are READ, never rewritten:
//      the old on (Auto / Always) is Shown, the old off (Never) is Hidden.
//
// Every page starts from a device that chose the OLD "Never" before this change, so the migration, the
// Hidden choice and the X-on-its-own fix are all read on the same real stored value. Three phone viewports.
const h = require('./helpers.cjs');

const VIEWPORTS = [
	{ width: 412, height: 915 },
	{ width: 790, height: 900 },
	{ width: 360, height: 740 }
];
const OLD_NEVER = JSON.stringify({ visibility: 'never', showInEdit: false, haptics: true, scope: 'game' });
const OLD_ALWAYS = JSON.stringify({ visibility: 'always', showInEdit: false, haptics: true, scope: 'game' });
const AUTOHIDE_MS = 4000;

const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const lockedState = (page) =>
	page.evaluate(() => new Promise((r) => window.__tp.test.v1.isLocked.subscribe((v) => r(v))()));
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('touchControlsPrefs') || 'null'));

/** what the Play screen shows right now */
const screen = (page) =>
	page.evaluate(() => {
		const tp = document.querySelector('#touch-play');
		return {
			exit: !!document.querySelector('#play-exit'),
			dot: !!document.querySelector('#play-reticle'),
			reticleWrap: !!document.querySelector('.reticle-wrap'),
			controls: !!tp,
			faded: tp ? tp.getAttribute('data-faded') : null,
			opacity: tp ? Number(getComputedStyle(tp).opacity) : null
		};
	});

const openTouchSettings = async (page) => {
	await page.evaluate(() => {
		window.__tp.test.v1.settingsSection.set('touch');
		window.__tp.test.v1.settingsOpen.set(true);
	});
	await h.eventually(() => page.evaluate(() => !!document.querySelector('#touch-show-exit')), (v) => v, 'Settings opens on Touch controls', 8000);
};
const closeSettings = async (page) => {
	await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(false));
	await h.eventually(() => page.evaluate(() => !document.querySelector('#touch-show-exit')), (v) => v, 'Settings closes', 5000);
};
/** the row's state as the person sees it */
const rows = (page) =>
	page.evaluate(() => {
		const radio = (v) => document.querySelector('#touch-visibility-' + v)?.getAttribute('aria-checked');
		const toggle = (id) => document.querySelector(id)?.getAttribute('aria-pressed');
		return {
			labels: [...document.querySelectorAll('#touch-visibility [role="radio"]')].map((b) => b.textContent.trim()),
			shown: radio('auto'),
			autohide: radio('autohide'),
			hidden: radio('never'),
			exit: toggle('#touch-show-exit'),
			dot: toggle('#touch-show-dot'),
			desc: document.querySelector('#row-touch-exit')?.textContent ?? '',
			visDesc: document.querySelector('#row-touch-visibility')?.textContent ?? ''
		};
	});

/** the phone shell's Play below 640 px, the toolbar's above */
const enterPlay = async (page, what) => {
	const phone = await page.locator('#ps-play').isVisible().catch(() => false);
	await page.locator(phone ? '#ps-play' : '#play-button').click();
	await h.eventually(() => lockedState(page), (v) => v === true, what);
	await nap(300);
};
const settled = (page, what) => h.eventually(() => lockedState(page), (v) => v === null || v === false, what);

const tap = async (cdp, x, y) => {
	await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
	await nap(60);
	await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	await nap(150);
};

// exit-remark-device: the remark is device-aware. Chromium gets an Android UA (Back exists), WebKit is iPhone-like (no Back).
const WEBKIT = process.env.E2E_BROWSER === 'webkit';
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

h.run(async () => {
	const browser = await h.launch();

	for (const [i, viewport] of VIEWPORTS.entries()) {
		const tag = `${viewport.width}x${viewport.height}`;
		const A = await h.setupPage(browser, 'P' + i, {
			context: { hasTouch: true, isMobile: true, deviceScaleFactor: 2.6, viewport, userAgent: WEBKIT ? IPHONE_UA : ANDROID_UA },
			storage: { touchControlsPrefs: OLD_NEVER }
		});
		const page = A.page;
		const cdp = await page.context().newCDPSession(page);
		h.check((await page.evaluate(() => window.__tp.test.v1.inputDevice.coarsePointer())) === true, `${tag}: the phone context reports (pointer: coarse)`);

		// ---- migration: the old Never reads as Hidden; the new rows start shown -------
		await openTouchSettings(page);
		const r0 = await rows(page);
		h.check(r0.labels.join('/') === 'Shown/Auto-hide/Hidden', `${tag}: three choices (${r0.labels.join('/')})`);
		h.check(r0.hidden === 'true' && r0.shown === 'false', `${tag}: the old Never shows as Hidden (hidden=${r0.hidden}, shown=${r0.shown})`);
		h.check(r0.exit === 'true' && r0.dot === 'true', `${tag}: exit button and centre dot start on (exit=${r0.exit}, dot=${r0.dot})`);
		h.check(WEBKIT ? /Esc on a keyboard also ends Play\./.test(r0.desc) && !/Back/.test(r0.desc) : /Esc or Back also ends Play\./.test(r0.desc), `${tag}: the exit row says ${WEBKIT ? 'Esc on a keyboard (iPhone: no Back)' : 'Esc or Back (Android)'}: ${r0.desc}`);
		h.check(/4 s after your last touch/.test(r0.visDesc), `${tag}: the row says the Auto-hide delay (4 s)`);
		h.check((await stored(page))?.visibility === 'never', `${tag}: the stored value is untouched by the read`);
		await closeSettings(page);

		// ---- Hidden: no controls, but the X (its own row) and the dot are there ---------
		await enterPlay(page, `${tag}: enters Play with Hidden controls`);
		const s1 = await screen(page);
		h.check(!s1.controls, `${tag}: Hidden draws no touch controls`);
		h.check(s1.exit, `${tag}: the X still shows with the controls Hidden (it was hidden with them before)`);
		h.check(s1.dot, `${tag}: the centre dot shows by default`);
		// Android's Back: the hardware button is a history back
		await page.goBack().catch(() => {});
		await settled(page, `${tag}: Back ends Play`);
		h.check((await page.evaluate(() => !!document.querySelector('canvas'))), `${tag}: and the app is still there after Back`);
		await nap(400);

		// ---- the person turns the X and the dot off and picks Auto-hide ------------------
		await openTouchSettings(page);
		await page.locator('#touch-show-exit').click();
		await page.locator('#touch-show-dot').click();
		await page.locator('#touch-visibility-autohide').click();
		const r1 = await rows(page);
		h.check(r1.exit === 'false' && r1.dot === 'false' && r1.autohide === 'true', `${tag}: the rows take the choices (exit=${r1.exit}, dot=${r1.dot}, autohide=${r1.autohide})`);
		const p1 = await stored(page);
		h.check(p1?.showExit === false && p1?.showDot === false && p1?.visibility === 'autohide', `${tag}: saved on this device (${JSON.stringify(p1)})`);
		await closeSettings(page);

		// ---- Auto-hide: shown, faded after 4 s, back on a touch, faded again ------------
		await enterPlay(page, `${tag}: enters Play with Auto-hide`);
		const t0 = Date.now();
		const s2 = await screen(page);
		h.check(s2.controls && s2.faded === 'false', `${tag}: Auto-hide shows the controls when Play starts (faded=${s2.faded})`);
		h.check(!s2.exit, `${tag}: the X is gone when its row is off`);
		h.check(!s2.dot, `${tag}: the centre dot is gone when its row is off`);
		await nap(Math.max(0, 2000 - (Date.now() - t0)));
		h.check((await screen(page)).faded === 'false', `${tag}: still shown 2 s in`);
		await h.eventually(() => screen(page), (s) => s.faded === 'true' && s.opacity === 0, `${tag}: faded out after ${AUTOHIDE_MS / 1000} s without a touch`, 4000);
		h.check(Date.now() - t0 >= AUTOHIDE_MS - 100, `${tag}: and not before the delay (${Date.now() - t0} ms)`);
		// a touch anywhere: the right half (the look) is a place with no control on it
		await tap(cdp, Math.round(viewport.width * 0.75), Math.round(viewport.height * 0.4));
		const s3 = await screen(page);
		h.check(s3.faded === 'false', `${tag}: a touch anywhere brings them back (faded=${s3.faded})`);
		await h.eventually(() => screen(page), (s) => s.opacity === 1, `${tag}: fully back`, 2000);
		await h.eventually(() => screen(page), (s) => s.faded === 'true', `${tag}: and they fade again after the next quiet 4 s`, 6000);
		// Esc ends Play with no X on screen
		await page.keyboard.press('Escape');
		await settled(page, `${tag}: Esc ends Play with the X off`);
		await nap(400);

		// ---- Shown: never fades ---------------------------------------------------------
		await openTouchSettings(page);
		await page.locator('#touch-visibility-auto').click();
		h.check((await stored(page))?.visibility === 'auto', `${tag}: Shown is stored as the old Auto`);
		await closeSettings(page);
		await enterPlay(page, `${tag}: enters Play with Shown`);
		await nap(AUTOHIDE_MS + 1200);
		const s4 = await screen(page);
		h.check(s4.controls && s4.faded === 'false' && s4.opacity === 1, `${tag}: Shown stays shown past the delay (faded=${s4.faded}, opacity=${s4.opacity})`);
		await page.goBack().catch(() => {});
		await settled(page, `${tag}: Back ends Play again`);

		// ---- the old Always reads as Shown (one viewport is enough: the read is the same) --
		if (i === 0) {
			const B = await h.setupPage(browser, 'Q', {
				context: { hasTouch: true, isMobile: true, deviceScaleFactor: 2.6, viewport },
				storage: { touchControlsPrefs: OLD_ALWAYS }
			});
			await openTouchSettings(B.page);
			const rb = await rows(B.page);
			h.check(rb.shown === 'true' && rb.hidden === 'false', `${tag}: the old Always shows as Shown (shown=${rb.shown})`);
			h.check((await stored(B.page))?.visibility === 'always', `${tag}: and is still stored as Always`);
			await closeSettings(B.page);
			await enterPlay(B.page, `${tag}: old Always enters Play`);
			const sb = await screen(B.page);
			h.check(sb.controls && sb.exit && sb.dot, `${tag}: old Always: controls, X and dot all show`);
			await B.page.keyboard.press('Escape');
			await settled(B.page, `${tag}: Esc ends Play`);
			await B.page.context().close();
		}
		await page.context().close();
	}

	// ---- settings-scroll (7 Dec 2026): a Settings page opens at its top, and the first-use "share a moment" tip does not
	// sit over the top HUD on a touch screen (the n6 foldable, unfolded 884x1036 and folded 390x896) --------------------
	for (const [label, viewport] of [['unfolded', { width: 884, height: 1036 }], ['folded', { width: 390, height: 896 }]]) {
		const tag = `${label} ${viewport.width}x${viewport.height}`;
		const N = await h.setupPage(browser, 'S-' + label, {
			context: { hasTouch: true, isMobile: true, deviceScaleFactor: 2.6, viewport, userAgent: h.N6_UA },
			storage: { 'moment:lastSeconds': '1' }
		});
		const np = N.page;
		const mainTop = () => np.evaluate(() => document.getElementById('settings-main')?.scrollTop ?? -1);
		await openTouchSettings(np);
		await nap(1500);
		h.check((await mainTop()) === 0, `${tag}: Settings > Touch controls opens at its top (scrollTop=${await mainTop()})`);
		await np.evaluate(() => { document.getElementById('settings-main').scrollTop = 400; });
		h.check((await mainTop()) > 0, `${tag}: the page can scroll (it is longer than the screen)`);
		await closeSettings(np);
		await openTouchSettings(np);
		await nap(1500);
		h.check((await mainTop()) === 0, `${tag}: a reopen starts at the top again (scrollTop=${await mainTop()})`);
		await closeSettings(np);
		await np.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create sphere'));
		await enterPlay(np, `${tag}: enters Play`);
		await np.waitForSelector('#moment-share', { timeout: 60000 }).catch(() => {});
		await nap(1500);
		const tip = await np.evaluate(() => {
			const t = document.querySelector('#moment-hint');
			const b = t?.getBoundingClientRect();
			return { btn: !!document.querySelector('#moment-share'), pill: !!t && !!b && b.width > 0, pulse: document.querySelector('#moment-share')?.getAttribute('data-hint') };
		});
		h.check(tip.btn, `${tag}: the Share a moment button is on the Play bar`);
		h.check(!tip.pill, `${tag}: no tip pill hangs under the bar over the top HUD on a touch screen`);
		h.check(tip.pulse === '1', `${tag}: the button itself draws the eye the first time (data-hint=${tip.pulse})`);
		await np.context().close();
	}

	await h.finish(browser);
});
