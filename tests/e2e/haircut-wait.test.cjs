// A CLICK ON ANOTHER HAIRCUT IS ANSWERED WITHIN 200 MS (haircut-wait). The new cut may need shaders that take a second or two;
// until then the old one stays on the head, so "Preparing hair" has to stand on the screen before that work begins.
// Real presses on the Inspector's "Long hair" chips; every picture after the press is timed:
//   sign = the first picture that has the line | hair = the first picture with the new strands and none of the old
//   1. normal view   2. Cinematic (a real WebGPU adapter; else the part says SECTION NOT RUN)   3. a phone's page
// Counterfactual: without the line (hairRuntime.js grow) the first press of each part is red: 1.4 s and more with nothing to see.
//   APP_URL=https://theprototype.app:7241/ e2e-slot --dev $PWD 7241 -- env E2E_GPU=1 node tests/e2e/haircut-wait.test.cjs
const h = require('./helpers.cjs');
const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];
const ANSWER_MS = 200;

/** a head with a bob, chosen, the Inspector open @param {any} page */
async function head(page) {
	await page.evaluate(() => {
		const s = window.__tp.test.v1, read = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		s.commandsHandler.sceneCommand('/create sphere');
		const o = read(s.selectedObject);
		o.position.set(0, 1.5, 0);
		o.material.color.set('#c99a78');
		o.updateMatrixWorld(true);
		s.hairActions.setObjectHair(o.uuid, { style: 'bob' });
		s.objectActions.selectObject(o.uuid);
		s.inspectorClose.set(false);
		window.__head = o.uuid;
	});
	await h.eventually(() => page.evaluate(() => (window.__tp.test.v1.hairRuntime?.strandsDebug?.() ?? []).length), (n) => n === 1, 'premise: the head has strands', 30000);
	const row = page.locator('[aria-label="Long hair"]');
	h.check(await row.waitFor({ state: 'attached', timeout: 15000 }).then(() => true, () => false), 'premise: the haircuts are in the Inspector');
	await h.eventually(() => page.evaluate(() => { let s; window.__tp.test.v1.globalScene.subscribe((v) => (s = v))(); return s.children.some((c) => c.name === 'hair-strands' && c.visible); }), (v) => v, 'premise: they are drawn', 20000);
	await page.waitForTimeout(3000);
}

/** Press a haircut and time what the pictures show from then on. @param {any} page @param {string} label */
const press = (page, label) =>
	page.evaluate(async (label) => {
		let scene;
		window.__tp.test.v1.globalScene.subscribe((v) => (scene = v))();
		const strands = () => scene.children.filter((c) => c.name === 'hair-strands' && c.visible);
		const old = new Set(scene.children.filter((c) => c.name === 'hair-strands'));
		const chip = [...document.querySelectorAll('[aria-label="Long hair"] button')].find((b) => b.textContent.trim() === label);
		const out = { sign: null, hair: null, gone: null, freeze: 0, pictures: 0, had: old.size };
		const painted = () => new Promise((r) => requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => r(performance.now()); c.port2.postMessage(0); }));
		await painted();
		const t0 = performance.now();
		let last = t0;
		chip.click();
		while (last - t0 < 12000) {
			// (what stands when a picture's own work begins is not in that picture for sure: looked at after it)
			const at = await painted();
			out.pictures++;
			out.freeze = Math.max(out.freeze, Math.round(at - last));
			last = at;
			const ms = Math.round(at - t0);
			const sign = [...document.querySelectorAll('[role="status"]')].some((e) => /Preparing.*hair/.test(e.textContent) && e.getClientRects().length);
			const now = strands();
			if (sign) out.sign ??= ms;
			if (out.hair === null && now.length && now.every((s) => !old.has(s))) out.hair = ms;
			if (out.hair !== null && !sign) out.gone ??= ms;
			if (out.gone !== null && ms > out.gone + 600) break;
			if (label === 'None' && ms > 1000) break;
		}
		return out;
	}, label);

/** @param {any} page @param {string} part @param {string[]} cuts */
async function presses(page, part, cuts) {
	for (const cut of cuts) {
		const r = await press(page, cut);
		if (cut === 'None') continue; // (its hair goes at once; the next press is the first hair on a bare head)
		const first = Math.min(r.sign ?? Infinity, r.hair ?? Infinity);
		const said = `sign ${r.sign}, hair ${r.hair}, sign gone ${r.gone}, longest stop ${r.freeze} ms, ${r.pictures} pictures`;
		h.check(first <= ANSWER_MS, `${part} ${cut}: answered within ${ANSWER_MS} ms (${said})`);
		h.check(r.hair !== null && r.gone !== null && r.gone - r.hair < 500, `${part} ${cut}: the new hair came and the line went with it (${said})`);
		if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${part[0]}-${cut}.png` });
		await page.waitForTimeout(1500);
	}
}

h.run(async () => {
	const browser = await h.launch({ args: ARGS });
	const only = process.env.PARTS ?? '123';
	const storage = { debugCinematicSoftware: '1', autoQuality: 'false' };
	if (/[12]/.test(only)) {
		const { page, ctx } = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 720 } }, storage });
		await head(page);
		// ---- 1. (Curly has the bob's programs, Short its own)
		if (only.includes('1')) await presses(page, '1. normal,', ['Short', 'Curly', 'Short', 'None', 'Bob']);

		// ---- 2.
		if (only.includes('2')) {
			const offered = await page.evaluate(() => !!navigator.gpu && window.__tp.test.v1.cinematicState.probeCinematic());
			if (!offered) console.log('SECTION NOT RUN: 2, the Cinematic view needs a real WebGPU adapter');
			else {
				await page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(true));
				await h.eventually(() => page.evaluate(() => { let s; window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))(); return s.mode; }), (m) => m === 'on', 'premise: the Cinematic view is on', 90000);
				await page.waitForTimeout(4000);
				await presses(page, '2. cinematic,', ['Spiky', 'Long', 'Short', 'None', 'Bob']);
			}
		}
		await ctx.close();
	}
	// ---- 3.
	if (only.includes('3')) {
		const { page } = await h.setupPage(browser, 'P', { context: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, storage });
		await head(page);
		await presses(page, '3. phone,', ['Short', 'Curly', 'Short']);
	}
	await h.finish(browser);
});
