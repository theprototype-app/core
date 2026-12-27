// One page load of the dev server before the first suite of a CI job. A cold dev server compiles the app on that first
// load, and on a slow runner it took longer than a suite's 90 s boot cap, so the suite failed before it checked anything.
// No debug hook = this step fails. Run: APP_URL=https://localhost:5173/ node scripts/ci/warm-dev.cjs
process.env.E2E_BOOT_CAP_MS ||= '240000';
const h = require('../../tests/e2e/helpers.cjs');

(async () => {
	const browser = await h.launch();
	try {
		await h.setupPage(browser, 'warm');
	} finally {
		await browser.close();
	}
})().catch((e) => {
	console.error('warm-dev: the app did not start:', e.message);
	process.exit(1);
});
