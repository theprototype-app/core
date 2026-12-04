// Roadmap #9 fix: the Flow floating window (undocked) was persisted at 760px wide,
// so on a narrow (mobile) viewport its header buttons (Dock/X) ran off the right edge
// and couldn't be reached. It now clamps to the viewport on load + on resize.
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');

	// preset an over-wide undocked window, then open the flow on a narrow viewport
	await A.page.evaluate(() => {
		localStorage.setItem('flowWinW', '760');
		localStorage.setItem('flowWinH', '480');
		localStorage.setItem('flowDocked', 'false');
	});
	await A.page.setViewportSize({ width: 420, height: 780 });
	await A.page.reload({ waitUntil: 'domcontentloaded' });
	await A.page.waitForFunction(() => window.__tp?.test.v1 && !!window.__tp.test.v1.objectActions, { timeout: 30000 });
	await A.page.evaluate(() => window.__tp.test.v1.flowGraphClose.set(false));
	await A.page.waitForTimeout(600);

	// uir-polish G (32b1142e): HeadDockPop renders the Dock button only off the phone shell, and a
	// 420px viewport IS the phone shell, so #flow-dock is legitimately absent here. What this fix is
	// about is that the header's buttons stay reachable: every header button that IS offered (add
	// view, Dock when present, the window's own close) must be on-screen.
	const r = await A.page.evaluate(() => {
		const win = document.querySelector('#flow-window');
		if (!win) return { ok: false };
		const w = win.getBoundingClientRect();
		const vw = window.innerWidth;
		const btns = [...win.querySelectorAll('.move-handle button')].map((b) => {
			const d = b.getBoundingClientRect();
			return { id: b.id || b.getAttribute('title') || '?', left: Math.round(d.left), right: Math.round(d.right) };
		});
		return { ok: true, winW: w.width, vw, btns, hasClose: btns.some((b) => /^Close/.test(b.id)) };
	});
	h.check(r.ok, 'the floating flow window is present');
	h.check(r.winW <= r.vw, `window width clamped to the viewport (${Math.round(r.winW)} <= ${r.vw})`);
	h.check(r.hasClose, `the header offers its close button (${JSON.stringify(r.btns)})`);
	h.check(
		r.btns.length > 0 && r.btns.every((b) => b.right <= r.vw + 1 && b.left >= 0),
		`every header button is on-screen (vw=${r.vw}, ${JSON.stringify(r.btns)})`
	);

	// resizing the viewport smaller re-clamps
	await A.page.setViewportSize({ width: 340, height: 700 });
	await A.page.waitForTimeout(300);
	const r2 = await A.page.evaluate(() => {
		const w = document.querySelector('#flow-window').getBoundingClientRect();
		return { winW: w.width, vw: window.innerWidth };
	});
	h.check(r2.winW <= r2.vw, `window re-clamps on viewport resize (${Math.round(r2.winW)} <= ${r2.vw})`);

	await h.finish(browser);
});
