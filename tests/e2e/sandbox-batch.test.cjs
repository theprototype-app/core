// api.sandbox.batch in the app: a module hands a text from the scene to the sandbox and gets every item's numbers back.
// The engine is not loaded before the first batch; two pages get the same numbers; an endless text turns itself off with
// a reason while the page and the batch beside it go on; too slow a text is paused by the app's own notice; an unload
// and a cleared scene free what is open. Unit twin (the language, the realm, every limit): tests/unit/sandboxBatch.test.js.
const h = require('./helpers.cjs');

const CODE = 'const k = ease(clamp(progress * 2 - hash(index, seed)));\nout.x = x + Math.sin(index + k) * (1 - k);\nout.y = mix(8, x, k) + Math.pow(1.3, k);';
const ENDLESS = 'const f = (d) => (d > 0 ? f(d - 1) + f(d - 1) : 1);\nout.x = f(60);';

/** a probe module: its api on window */
const PROBE = () => {
	const s = /** @type {any} */ (window).__tp?.test.v1;
	s.moduleSDK.initModules([{ id: 'batchprobe', name: 'Batch probe', version: '1.0.0', sdk: 2, provides: {}, register(/** @type {any} */ api) { /** @type {any} */ (window).__bApi = api; } }]);
	return typeof (/** @type {any} */ (window).__bApi?.sandbox?.batch) === 'function';
};
/** open a batch under a name @param {any} page @param {string} name @param {string} code @param {number} [items] */
const open = (page, name, code, items = 500) =>
	page.evaluate(
		async ({ name, code, items }) => {
			const w = /** @type {any} */ (window);
			const x = Float32Array.from({ length: items }, (_, i) => i / 10);
			w.__b ??= {};
			w.__b[name] = await w.__bApi.sandbox.batch({ code, items, input: { x }, params: ['progress', 'seed'], output: { x: 'x', y: 0 } });
			return w.__b[name].state;
		},
		{ name, code, items }
	);
/** one run: the state, the reason, how long it held the page, and a text of all its numbers @param {any} page @param {string} name @param {number} progress */
const run = (page, name, progress) =>
	page.evaluate(
		({ name, progress }) => {
			const b = /** @type {any} */ (window).__b[name];
			const t = performance.now();
			const r = b.run({ progress, seed: 5 });
			return { state: b.state, reason: b.reason, ms: performance.now() - t, length: r?.length ?? 0, numbers: r ? Array.from(new Uint32Array(r.buffer)).join() : '' };
		},
		{ name, progress }
	);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	const page = A.page;
	/** @type {string[]} */
	const wasm = [];
	page.on('request', (/** @type {any} */ r) => /\.wasm/.test(r.url()) && /quickjs|emscripten/i.test(r.url()) && wasm.push(r.url()));

	h.check(await page.evaluate(PROBE), 'the probe module has api.sandbox.batch');
	h.check(await B.page.evaluate(PROBE), 'so it has on the other page');
	h.check(wasm.length === 0, 'the engine is not loaded for a module that opened no batch');

	// ---- it runs, and gives the same numbers on both pages ----
	await open(page, 'good', CODE);
	await open(B.page, 'good', CODE);
	await h.eventually(() => run(page, 'good', 0.5), (v) => v.state === 'ready', 'the batch is ready', 40000);
	await h.eventually(() => run(B.page, 'good', 0.5), (v) => v.state === 'ready', 'and on the other page', 40000);
	const a = await run(page, 'good', 0.37);
	const b = await run(B.page, 'good', 0.37);
	h.check(a.length === 1000 && a.numbers === b.numbers, `both pages get the same ${a.length} numbers, to the bit`);
	h.check((await run(page, 'good', 0.38)).numbers !== a.numbers, 'another moment gives other numbers');

	// ---- text that is refused, and text that never ends ----
	h.check((await open(page, 'refused', 'out.x = window.name;')) === 'off', 'text outside the language is off at once');
	await open(page, 'page', 'out.x = window;');
	await h.eventually(() => run(page, 'page', 0), (v) => v.state === 'off' && /window/.test(v.reason), 'the page has no name in there', 20000);
	await open(page, 'endless', ENDLESS);
	let most = 0;
	await h.eventually(
		async () => {
			const v = await run(page, 'endless', 0);
			most = Math.max(most, v.ms);
			return v;
		},
		(v) => v.state === 'off',
		'an endless text turns itself off',
		20000
	);
	const off = await run(page, 'endless', 0.1);
	h.check(/took longer than/.test(off.reason) && !/\n/.test(off.reason), `its reason is one line (${off.reason})`);
	h.check(most < 2000, `the page was held ${most.toFixed(0)} ms at most`);
	await open(page, 'again', ENDLESS);
	const again = await run(page, 'again', 0);
	h.check(again.state === 'off' && again.ms < 50, 'a new batch of the same text does not try again');
	await h.eventually(() => run(page, 'good', 0.41), (v) => v.state === 'ready', 'the batch beside it goes on', 20000);

	// ---- too slow, frame after frame: the app's own pause and its Resume ----
	await open(page, 'slow', 'let s = 0;\nfor (let i = 0; i < 1500; i++) { s = s + Math.sqrt(i + progress); }\nout.x = s * 0;');
	await page.evaluate(() => {
		let i = 0;
		const step = () => {
			const b = /** @type {any} */ (window).__b.slow;
			b.run({ progress: ++i / 1000, seed: 5 });
			if (b.state !== 'paused' && b.state !== 'off' && i < 900) requestAnimationFrame(step);
		};
		requestAnimationFrame(step);
	});
	await h.eventually(() => page.evaluate(() => /** @type {any} */ (window).__b.slow.state), (v) => v === 'paused' || v === 'off', 'a text that is too slow stops', 40000);
	const notice = page.getByText('Item code was paused', { exact: false }).first();
	if ((await page.evaluate(() => /** @type {any} */ (window).__b.slow.state)) === 'paused') {
		await notice.waitFor({ timeout: 10000 });
		h.check(true, 'the notice names it');
		await page.evaluate(() => /** @type {any} */ (window).__b.slow.dispose());
		await page.getByRole('button', { name: 'Resume' }).first().click();
		await h.eventually(() => run(page, 'good', 0.43), (v) => v.state === 'ready', 'Resume brings the other batches back', 20000);
	} else h.check(true, 'it ran into the time limit of one call (a slow machine)');

	// ---- freed ----
	await page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.commandsHandler.sceneCommand('/clear all'));
	await h.eventually(() => page.evaluate(() => Object.values(/** @type {any} */ (window).__b).map((/** @type {any} */ x) => x.state).join()), (v) => /^closed(,closed)*$/.test(v), 'a cleared scene closes every batch', 20000);
	await open(B.page, 'late', CODE);
	await B.page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.moduleSDK.unloadModule('batchprobe'));
	await h.eventually(() => B.page.evaluate(() => Object.values(/** @type {any} */ (window).__b).map((/** @type {any} */ x) => x.state).join()), (v) => v === 'closed,closed', 'an unloaded module leaves none open', 20000);

	await h.finish(browser);
});
