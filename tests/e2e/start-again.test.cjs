// The main view's WebGL context is lost in the moment it is given (a full graphics card), once and twice, in the editor
// and in Play:
//   1. once: the page is there all the same, on a new canvas, and draws; no card
//   2. twice: the card "This page did not load" with its Reload button, and no third try
//   3. lost a moment LATER, between the renderer and its composer (the renderer is made, the composer reads "alpha" of
//      null): the same second chance, once
//   4. lost there twice: the card, no third try, and Cinematic does not come on over it
//
// Counterfactual: on 2.9.0 one failure is the card; on 2.10.0 part 3 is the card (the renderer counted as the start).
//
// Run: APP_URL=https://localhost:5485/ node tests/e2e/start-again.test.cjs
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	/** @param {string} path @param {number} times @param {boolean} [late] lost when the composer asks, not when the context is given */
	const open = async (path, times, late = false) => {
		const ctx = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: 'block' });
		await ctx.addInitScript(([times, late]) => {
			for (const k of ['debugStores', 'hasSeenDisclaimer', 'hasSeenWelcome']) localStorage.setItem(k, 'true');
			const w = /** @type {any} */ (window);
			w.__starts = [];
			w.__late = 0;
			const real = HTMLCanvasElement.prototype.getContext;
			/** @this {HTMLCanvasElement} @param {string} kind @param {any[]} rest */
			HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
				const gl = /** @type {any} */ (real).call(this, kind, ...rest);
				if (gl && /webgl/.test(kind) && this.closest?.('#viewport') && !w.__starts.includes(this)) {
					w.__starts.push(this);
					if (w.__starts.length > times) return gl;
					if (!late) gl.getExtension('WEBGL_lose_context').loseContext();
					else {
						// the composer is the first to ask for the context's attributes after the renderer is made
						const attrs = gl.getContextAttributes.bind(gl);
						gl.getContextAttributes = () => {
							if (!/EffectComposer|addPass/.test(String(new Error().stack))) return attrs();
							w.__late++;
							gl.getExtension('WEBGL_lose_context')?.loseContext();
							return null;
						};
					}
				}
				return gl;
			};
		}, /** @type {[number, boolean]} */ ([times, late]));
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

		const c = await open(path, 1, true);
		const alive3 = await c.page.waitForFunction(() => {
			const w = /** @type {any} */ (window), all = w.__starts, r = w.__tp?.test?.v1?.renderSeam?.mainRenderer?.();
			return all.length === 2 && !all[0].isConnected && !!r && r.domElement === all[1] && r.info.render.frame > 2;
		}, null, { timeout: 60000 }).then(() => true, () => false);
		const late3 = await c.page.evaluate(() => /** @type {any} */ (window).__late);
		h.check(late3 >= 1, `3 ${name}: the context went when the composer asked for it (${late3})`);
		h.check(alive3, `3 ${name}: the view is there on a new canvas and draws`);
		h.check(!(await card(c.page).isVisible().catch(() => false)), `3 ${name}: no card`);
		await c.ctx.close();

		const d = await open(path, 99, true);
		const shown4 = await card(d.page).waitFor({ state: 'visible', timeout: 60000 }).then(() => true, () => false);
		h.check(shown4, `4 ${name}: lost there twice, the card says so`);
		await d.page.waitForTimeout(2500);
		h.check((await d.page.evaluate(() => /** @type {any} */ (window).__starts.length)) === 2, `4 ${name}: no third try`);
		const cine = await d.page.evaluate(async () => {
			const m = /** @type {any} */ (window).__tp?.test?.v1?.cinematicState;
			if (!m) return 'no hooks';
			const got = await Promise.race([m.setCinematic(true), new Promise((r) => setTimeout(() => r('waits'), 20000))]);
			let s;
			m.cinematicState.subscribe((/** @type {any} */ v) => (s = v))();
			return JSON.stringify([got, s.mode]);
		});
		// (a browser without WebGPU answers false before the view is asked: the same picture, nothing over the card)
		h.check(cine === 'no hooks' || /^\[(null|false),"off"\]$/.test(cine), `4 ${name}: Cinematic does not come on over the card (${cine})`);
		await d.ctx.close();
	}
	await h.finish(browser);
});
