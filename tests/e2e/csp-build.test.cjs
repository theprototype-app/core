// 69 T3: a BUILD ships a Content-Security-Policy (csp.config.js → each page's <meta>, frame-ancestors
// in build/_headers). The claim is two-sided, so is the suite: the app's own engines still run under it
// (the QuickJS script sandbox and rapier are both wasm, which needs 'wasm-unsafe-eval' and nothing
// more), and the policy is really enforced (an injected inline <script> and eval are refused).
// Runs against a built app (scripts/serve-build.cjs); a dev server ships no policy, so it is RED (FIXTURE MISSING, rc 2) there.
const h = require('./helpers.cjs');
h.run(async () => {
	const browser = await h.launch({ args: h.AUDIO_ARGS });
	const collect = () => {
		window.__csp = [];
		document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
	};
	// #912 (moment-capture-controls): the moment buffer's "last 10 s" switch is OFF by default; the sound-tap rows below need that
	// buffer, so the page turns it on the way a person does in Settings (the same storage key moment-share sets)
	const A = await h.setupPage(browser, 'A', { init: collect, storage: { 'moment:lastSeconds': '1' } });
	const page = A.page;
	const meta = await page.evaluate(() => document.querySelector('meta[http-equiv="content-security-policy"]')?.getAttribute('content') ?? '');
	if (!meta) {
		h.fixtureMissing('policy on this page (a dev server — run against scripts/serve-build.cjs)');
	}
	h.check(/script-src 'self' 'wasm-unsafe-eval' blob:/.test(meta) && !/unsafe-eval'/.test(meta.replace("'wasm-unsafe-eval'", '')), 'the build carries the policy, no unsafe-eval (' + meta.slice(0, 80) + '…)');

	// a script node runs (the QuickJS engine is wasm)
	const uuid = await page.evaluate(() => {
		window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
		return new Promise((resolve) => window.__tp.test.v1.objectsGroup.subscribe((g) => resolve(g.children[g.children.length - 1].uuid))());
	});
	await page.evaluate((uuid) => {
		window.__tp.test.v1.flowNodes.set([
			{ id: 'sc1', type: 'script', position: { x: 0, y: 0 }, data: { type: 'script', code: 'object.position.x = base.pos[0] + Math.sin(time * 3);' } },
			{ id: 'sel1', type: 'objectselector', position: { x: 300, y: 0 }, data: { type: 'objectselector', selected: uuid } }
		]);
		window.__tp.test.v1.flowEdges.set([{ id: 'e1', source: 'sc1', target: 'sel1' }]);
	}, uuid);
	const xOf = () => page.evaluate((uuid) => { let g; window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))(); return g.getObjectByProperty('uuid', uuid)?.position.x; }, uuid);
	let moved = false;
	for (let i = 0; i < 60 && !moved; i++) {
		const a = await xOf();
		await page.waitForTimeout(250);
		moved = (await xOf()) !== a;
	}
	h.check(moved, 'a script node animates under the policy (QuickJS wasm loads)');

	// physics (rapier wasm)
	await page.evaluate(() => window.__tp.test.v1.physics.warmup().catch(() => {}));
	await page.evaluate(() => window.__tp.test.v1.physics.toggleSimulation());
	await page.waitForTimeout(1500);
	const bodies = await page.evaluate(() => window.__tp.test.v1.physics.physicsDebug().length);
	h.check(bodies > 0, 'the physics engine starts under the policy (' + bodies + ' bodies)');
	await page.evaluate(() => window.__tp.test.v1.physics.toggleSimulation());

	// KTX2 (ktx2-noeval): the basis transcoder is wasm too, but its embind glue used to build
	// functions with `new Function`, and KTX2Loader's blob: worker inherits this policy — every KTX2
	// texture died with an EvalError (1.43.1-1.44.0). Both encodings three supports, each in time.
	const { esm } = require('./gltfOptimizeFixture.cjs');
	const fx = await esm('tests/fixtures/gltfOptimizeFixtures.js');
	const size = 256;
	const data = new Uint8Array(size * size * 4).map((_, i) => (i % 4 === 3 ? 255 : (i * 7) & 255));
	const ktx2Files = [];
	for (const mode of ['etc1s', 'uastc']) ktx2Files.push(Buffer.from(await fx.nodeEnv().encodeKtx2({ data, width: size, height: size }, { mode, srgb: true, normal: false })).toString('base64'));
	const ktx2 = await page.evaluate(async (files) => {
		const loader = await window.__tp.test.v1.gltfLoader.getKtx2Loader();
		const out = [];
		for (const b64 of files) {
			const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
			try {
				const texture = await Promise.race([
					new Promise((resolve, reject) => loader.parse(bytes.buffer, resolve, reject)),
					new Promise((_, reject) => setTimeout(() => reject(new Error('no answer in 30 s')), 30000))
				]);
				out.push({ ok: true, width: texture.image?.width ?? texture.mipmaps?.[0]?.width, compressed: !!texture.isCompressedTexture });
				texture.dispose();
			} catch (error) {
				out.push({ ok: false, error: String(error?.message ?? error).slice(0, 200) });
			}
		}
		return out;
	}, ktx2Files);
	h.check(ktx2.every((r) => r.ok && r.width === size), 'the KTX2 transcoder starts and transcodes ETC1S + UASTC under the policy (' + JSON.stringify(ktx2) + ')');

	// the scene's sound tap (moment buffer) runs on its AudioWorklet under the policy. The build used to inline the small
	// worklet module as a data: URL, which script-src (self, wasm-unsafe-eval, blob:) refuses; the tap then fell back to
	// the ScriptProcessor path. It is loaded from a Blob URL of its ?raw source now (lane csp-worklet).
	const tap = await page.evaluate(async () => {
		const t = /** @type {any} */ (window).__tp.test.v1;
		const ctx = t.audioEngine.ensureAudioContext();
		const o = ctx.createOscillator();
		const g = ctx.createGain();
		g.gain.value = 0.1;
		o.connect(g).connect(t.audioEngine.bus('sfx'));
		o.start();
		/** @type {any} */ (window).__cspTone = o;
		t.isLocked.set(true);
		const until = performance.now() + 30000;
		while (performance.now() < until) {
			const a = t.momentBuffer?.state()?.audio;
			if (a?.listening && a.path !== 'none') break;
			await new Promise((r) => setTimeout(r, 250));
		}
		await new Promise((r) => setTimeout(r, 1500));
		const a = t.momentBuffer?.state()?.audio ?? null;
		o.stop();
		t.isLocked.set(false);
		return { ctx: ctx.state, audio: a && { listening: a.listening, path: a.path, blocks: a.blocks, lastError: a.lastError } };
	});
	h.check(tap.ctx === 'running' && !!tap.audio?.listening, 'premise: the scene sound ring listens (' + JSON.stringify(tap) + ')');
	h.check(tap.audio?.path === 'worklet' && !tap.audio.lastError && tap.audio.blocks > 0, 'the scene sound tap runs on its AudioWorklet under the policy, not the script fallback (' + JSON.stringify(tap.audio) + ')');

	const before = await page.evaluate(() => window.__csp.slice());
	h.check(before.length === 0, 'no policy violations while the app ran (' + JSON.stringify(before) + ')');

	// negative controls: the policy is enforced
	const inline = await page.evaluate(async () => {
		const s = document.createElement('script');
		s.textContent = 'window.__inlineRan = 1';
		document.head.appendChild(s);
		await new Promise((r) => setTimeout(r, 200));
		let evalBlocked = false;
		try {
			(0, eval)('1 + 1');
		} catch {
			evalBlocked = true;
		}
		return { ran: window.__inlineRan === 1, evalBlocked, violations: window.__csp.slice() };
	});
	h.check(!inline.ran, 'an injected inline <script> does not run');
	h.check(inline.evalBlocked, 'eval is refused');
	h.check(inline.violations.some((v) => /script-src/.test(v)), 'and both show up as script-src violations (' + JSON.stringify(inline.violations) + ')');
	await h.finish(browser);
});
