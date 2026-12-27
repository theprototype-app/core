// The main view's WebGL context is lost in the moment it is given (a full graphics card), once and twice, in the editor
// and in Play:
//   1. once: the page is there all the same, on a new canvas, and draws; no card
//   2. twice: the card "This page did not load" with its Reload button, and no third try
//
// Counterfactual: on 2.9.0 one failure is the card.
//
// Run: APP_URL=https://localhost:5485/ node tests/e2e/start-again.test.cjs
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	/** @param {string} path @param {number} times */
	const open = async (path, times) => {
		const ctx = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: 'block' });
		await ctx.addInitScript((times) => {
			for (const k of ['debugStores', 'hasSeenDisclaimer', 'hasSeenWelcome']) localStorage.setItem(k, 'true');
			const w = /** @type {any} */ (window);
			w.__starts = [];
			const real = HTMLCanvasElement.prototype.getContext;
			/** @this {HTMLCanvasElement} @param {string} kind @param {any[]} rest */
			HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
				const gl = /** @type {any} */ (real).call(this, kind, ...rest);
				if (gl && /webgl/.test(kind) && this.closest?.('#viewport') && !w.__starts.includes(this)) {
					w.__starts.push(this);
					if (w.__starts.length <= times) gl.getExtension('WEBGL_lose_context').loseContext();
				}
				return gl;
			};
		}, times);
		const page = await ctx.newPage();
		await page.goto(new URL(path, h.URL).href, { waitUntil: 'domcontentloaded', timeout: 120000 });
		return { ctx, page };
	};
	const card = (/** @type {any} */ page) => page.getByText('This page did not load').first();
	for (const [name, path] of [['editor', '/'], ['Play', '/play']]) {
		const a = await open(path, 1);
		const alive = await a.page.waitForFunction(() => {
			const all = /** @type {any} */ (window).__starts, c = document.querySelector('#viewport canvas');
			return all.length === 2 && c === all[1] && !all[0].isConnected && /** @type {any} */ (c).getContext('webgl2')?.isContextLost() === false;
		}, null, { timeout: 60000 }).then(() => true, () => false);
		h.check(alive, `1 ${name}: lost once, the view is there on a new canvas`);
		const drawn = await a.page.waitForFunction(() => {
			const r = /** @type {any} */ (window).__tp?.test?.v1?.renderSeam?.mainRenderer?.();
			return !!r && r.domElement === /** @type {any} */ (window).__starts[1] && r.info.render.frame > 2;
		}, null, { timeout: 60000 }).then(() => true, () => false);
		h.check(drawn, `1 ${name}: and it draws`);
		h.check(!(await card(a.page).isVisible().catch(() => false)), `1 ${name}: no card`);
		await a.ctx.close();

		const b = await open(path, 99);
		const shown = await card(b.page).waitFor({ state: 'visible', timeout: 60000 }).then(() => true, () => false);
		h.check(shown, `2 ${name}: lost twice, the card says so`);
		h.check((await b.page.getByRole('button', { name: 'Reload' }).count()) > 0, `2 ${name}: with a Reload button`);
		await b.page.waitForTimeout(2500);
		h.check((await b.page.evaluate(() => /** @type {any} */ (window).__starts.length)) === 2, `2 ${name}: no third try`);
		await b.ctx.close();
	}
	await h.finish(browser);
});
