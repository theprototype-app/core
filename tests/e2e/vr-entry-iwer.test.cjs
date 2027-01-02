// EVERY WAY INTO THE HEADSET, ON AN EMULATED QUEST 3 (iwer.cjs): the browser's own "Enter VR" offer, our button, passthrough, a session
// granted over a page change. The black first entry: an offer accepted while three was still taking the session was dropped by threlte
// (no frame loop, no input), and our own button read "Exit" until a reload.
//   O. TRIES times from a cold page: the offer is accepted, the start is slow (SLOW ms) and every first link of a program is slow:
//      a picture within 1 s of the session being ready, and it is not black
//   N. without a reload: after an accepted offer, a cancelled one, and one whose session is never taken, our own button enters
//   C. the first start in slow conditions: an empty cache, the question left open longer than our own 6 s watch, a slow VR chunk
//   L. what each way asks for: without a room, with a saved room, with only the wish to save one
//   M. lining up a room in a session that cannot remember it says so once and asks for anchors from the next entry on
// Run: APP_URL=https://localhost:7700/ node tests/e2e/vr-entry-iwer.test.cjs   (ONLY=O,N to pick rows, TRIES=10)
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

const ONLY = (process.env.ONLY || '').split(',').filter(Boolean);
const want = (row) => !ONLY.length || ONLY.includes(row);
const TRIES = Number(process.env.TRIES || 3);
const SLOW = 1500;
const PLAIN = ['local-floor', 'bounded-floor', 'hand-tracking', 'layers', 'depth-sorted-layers'];

/** what was asked for; a start that can be slowed or hung; drawing counted only INSIDE a headset frame */
const PROBE = `;(() => {
	const P = (window.__entry = { slow: 0, hang: 0, link: 0, ask: 0, ready: 0, first: 0, drawn: 0, lit: 0, inFrame: false, lists: [] });
	const xr = navigator.xr;
	const list = (way, mode, init) => P.lists.push({ way, mode, asked: [...(init?.optionalFeatures ?? [])] });
	// the person leaves the question open: the answer comes ask ms later
	const answered = async (s) => { if (P.ask) await new Promise((r) => setTimeout(r, P.ask)); return s; };
	const watch = (s) => {
		const raf = s.requestAnimationFrame.bind(s);
		s.requestAnimationFrame = (cb) => raf((t, f) => { P.inFrame = true; try { return cb(t, f); } finally { P.inFrame = false; } });
		return s;
	};
	const request = xr.requestSession;
	xr.requestSession = (mode, init) => { list('request', mode, init); return request(mode, init).then(answered).then(watch); };
	// a granted offer comes through requestSession in IWER, so it is noted, delayed and watched there
	const offer = xr.offerSession.bind(xr);
	xr.offerSession = (mode, init) => { list('offer', mode, init); return offer(mode, init); };
	const G = WebGL2RenderingContext.prototype;
	const compatible = G.makeXRCompatible;
	Object.defineProperty(G, 'makeXRCompatible', { configurable: true, value: async function () {
		if (P.hang) { P.hang--; await new Promise(() => {}); }
		if (P.slow) await new Promise((r) => setTimeout(r, P.slow));
		P.ready = performance.now();
		return compatible?.call(this);
	} });
	const link = G.linkProgram;
	G.linkProgram = function (p) { const until = performance.now() + P.link; while (performance.now() < until); return link.call(this, p); };
	for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
		const draw = G[name];
		G[name] = function (...a) {
			const out = draw.apply(this, a);
			if (P.inFrame && P.ready && !P.lit && !this.getParameter(this.FRAMEBUFFER_BINDING)) {
				P.drawn++;
				const px = new Uint8Array(4 * 64), w = this.drawingBufferWidth, hh = this.drawingBufferHeight;
				this.readPixels((w / 4) | 0, (hh / 2) | 0, 8, 8, this.RGBA, this.UNSIGNED_BYTE, px);
				let max = 0;
				for (let i = 0; i < px.length; i += 4) max = Math.max(max, px[i], px[i + 1], px[i + 2]);
				if (max > 12) { P.lit = max; P.first = performance.now(); }
			}
			return out;
		};
	}
})();`;

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { init: { content: iwer.initScript().content + PROBE }, context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;
	const g = (fn, arg) => page.evaluate(fn, arg);
	const entry = () => g(() => { const { ready, first, drawn, lit } = window.__entry; return { ready, first, drawn, lit }; });
	const stage = (o) => g((o) => Object.assign(window.__entry, { ready: 0, first: 0, drawn: 0, lit: 0, slow: 0, hang: 0, link: 0, ask: 0 }, o), o);
	const offered = () => h.eventually(() => g(() => window.__tp?.test.v1.xrOffer?.xrOfferDebug().mode ?? null), (m) => !!m, 'premise: the browser is offered a session', 20000);
	const accept = () => g(() => window.__iwer.device.grantOfferedSession());
	const fresh = async () => {
		await page.reload({ waitUntil: 'domcontentloaded' });
		await h.waitForBoot(page, 'A', { atLeast: 30000 });
		await h.answerRestore(A);
		await offered();
	};
	const lit = async (what) => {
		const until = Date.now() + 8000;
		let e = await entry();
		while (!e.lit && Date.now() < until) { await page.waitForTimeout(50); e = await entry(); }
		const ms = e.lit ? Math.round(e.first - e.ready) : null;
		h.check(!!e.lit && ms <= 1000, `${what}: a picture in the headset within 1 s (${e.lit ? ms + ' ms, brightest ' + e.lit : 'BLACK, the session was ' + (e.ready ? 'handed over' : 'NEVER handed over') + ', draws in a headset frame: ' + e.drawn})`);
		return ms;
	};
	const own = async (what) => {
		await stage({});
		let st = null;
		try { st = await iwer.enter(page, { timeout: 15000 }); } catch (e) { st = { error: String(e.message).slice(0, 200) }; }
		h.check(!!st.presenting && st.same && st.isVRMode, `${what} (${JSON.stringify(st)})`);
		return st;
	};
	const leave = async () => { await iwer.exit(page); await page.waitForTimeout(500); };

	h.check(await iwer.installed(page), 'premise: IWER owns navigator.xr');
	if (want('O')) {
		console.log(`\n=== O. the browser's offer, accepted, ${TRIES} times from a cold page, slow start ===`);
		const all = [];
		for (let i = 1; i <= TRIES; i++) {
			if (i > 1) await fresh(); else await offered();
			await stage({ slow: SLOW, link: 15 });
			await accept();
			all.push(await lit(`O${i}`));
			const st = await iwer.state(page);
			h.check(st.presenting && st.same && st.isVRMode && st.inputs.length === 2, `O${i}: the session is the app's: VR mode on, both controllers (${JSON.stringify(st)})`);
			await leave();
		}
		console.log('first picture, ms after the session was ready: ' + all.join(', '));
	}
	if (want('N')) {
		console.log('\n=== N. our own button afterwards, no reload ===');
		await fresh();
		await stage({ slow: SLOW });
		await accept();
		await page.waitForTimeout(SLOW + 1500);
		await leave();
		await own('N1: after an accepted offer our button enters');
		await leave();
		await fresh();
		await g(() => void navigator.xr.offerSession('immersive-vr', {}).catch(() => {})); // a second offer cancels the first
		await page.waitForTimeout(500);
		await own('N2: after a cancelled offer our button enters');
		await leave();
		await fresh();
		await stage({ hang: 1 });
		await accept();
		await h.eventually(() => g(() => window.__iwer.sessions.at(-1)?.ended), (v) => v === true, 'N3: a session nobody takes is ended', 15000);
		h.check(/VR did not start/.test(await g(() => document.body.innerText)), 'N3: ...and the page says so');
		await own('N3: ...and our button enters after it');
		await leave();
		await fresh();
		await stage({ hang: 1 });
		await page.click('#play-button');
		await h.eventually(() => g(() => window.__iwer.sessions.at(-1)?.ended), (v) => v === true, 'N4: our own button, a start that hangs: the session is ended too', 15000);
		await own('N4: ...and the next press enters');
		await leave();
	}
	if (want('C')) {
		console.log('\n=== C. slow conditions ===');
		const cdp = await A.ctx?.newCDPSession?.(page) ?? await page.context().newCDPSession(page);
		for (const way of ['offer', 'button']) {
			const go = async (what) => {
				if (way === 'offer') await accept(); else await page.click('#play-button');
				await lit(what);
				const st = await iwer.state(page);
				h.check(st.presenting && st.same && st.isVRMode && st.inputs.length === 2, `${what}: VR mode on, both controllers (${JSON.stringify(st)})`);
				await leave();
			};
			await cdp.send('Network.clearBrowserCache');
			await fresh();
			await stage({ slow: 300 });
			await go(`C ${way}: empty cache`);
			await fresh();
			await stage({ ask: 8000 });
			if (way === 'offer') await accept(); else await page.click('#play-button');
			await page.waitForTimeout(7000);
			h.check(!(await iwer.state(page)).presenting, `C ${way}: premise, the question is still open after 7 s`);
			await page.waitForTimeout(1500);
			await lit(`C ${way}: answered late`);
			const st = await iwer.state(page);
			h.check(st.presenting && st.same && st.isVRMode, `C ${way}: answered late, VR mode on (${JSON.stringify(st)})`);
			await leave();
			let held = 0;
			const slow = async (route) => { held++; await new Promise((r) => setTimeout(r, 4000)); await route.continue().catch(() => {}); };
			await page.route(/vrControls|\/vr\/modes/, slow);
			await fresh();
			await stage({});
			await go(`C ${way}: slow VR chunk`);
			h.check(held > 0, `C ${way}: premise, the VR chunk was held (${held})`);
			await page.unroute(/vrControls|\/vr\/modes/, slow);
		}
	}
	if (want('L')) {
		console.log('\n=== L. what each way asks for ===');
		const rooms = [
			['no room', {}, false],
			['a saved room', { 'colocation-anchors-v1': JSON.stringify({ 'room-x': { handle: 'h', alignment: { px: 0, py: 0, pz: 0, yaw: 0 }, at: 1 } }) }, true],
			['only the wish', { 'colocation-wants-anchor': '1' }, true],
			['a device that scans', { 'room-scan-wanted': '1' }, false, true]
		];
		const last = () => g(() => window.__entry.lists.at(-1));
		const passthrough = (on) => g((on) => window.__tp.test.v1.vrPassthrough.set(on), on);
		for (const [name, store, anchors, planes] of rooms) {
			await g((s) => { for (const k of ['colocation-anchors-v1', 'colocation-wants-anchor', 'room-scan-wanted']) localStorage.removeItem(k); for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); }, store);
			await fresh();
			const expected = JSON.stringify([...PLAIN, ...(anchors ? ['anchors'] : []), ...(planes ? ['plane-detection'] : [])]);
			const row = await last();
			h.check(row.way === 'offer' && row.mode === 'immersive-vr' && JSON.stringify(row.asked) === expected, `L ${name}: the browser's offer (${JSON.stringify(row)})`);
			await own(`L ${name}: premise, our button enters`);
			const mine = await last();
			h.check(mine.way === 'request' && mine.mode === 'immersive-vr' && JSON.stringify(mine.asked) === expected, `L ${name}: our button (${JSON.stringify(mine)})`);
			await leave();
			const before = await g(() => window.__entry.lists.length);
			await g(() => navigator.xr.dispatchEvent(new Event('sessiongranted')));
			await h.eventually(() => g(() => window.__entry.lists.length), (n) => n === before + 1, `L ${name}: a granted session is asked for once`, 10000);
			const granted = await last();
			h.check(granted.mode === 'immersive-vr' && JSON.stringify(granted.asked) === expected, `L ${name}: a granted session (${JSON.stringify(granted)})`);
			await page.waitForTimeout(1000);
			await leave();
		}
		await passthrough(true);
		await own('L passthrough: premise, our button enters');
		const ar = await last();
		h.check(ar.mode === 'immersive-ar' && ['anchors', 'plane-detection', 'hit-test', 'mesh-detection', ...PLAIN].every((f) => ar.asked.includes(f)), `L passthrough: keeps its whole list (${JSON.stringify(ar)})`);
		await leave();
		await passthrough(false);
	}
	if (want('M')) {
		console.log('\n=== M. a room lined up in a session that cannot remember it ===');
		await g(() => { localStorage.removeItem('colocation-anchors-v1'); localStorage.removeItem('colocation-wants-anchor'); });
		await fresh();
		await own('M: premise, in VR');
		const align = (room) => g((room) => {
			const s = window.__tp.test.v1, T = s.THREE, cal = s.colocationCalibrate;
			cal.stopColocation();
			cal.startCalibration({ roomKey: room });
			cal.samplePoint(new T.Vector3(0, 1, 0));
			return !!cal.sampleAim(new T.Vector3(0, 0, -1));
		}, room);
		const said = () => g(() => { let v; window.__tp.test.v1.toastStore.subscribe((x) => (v = x))(); return JSON.stringify(v).split('To remember this room').length - 1; });
		h.check(await align('room-m'), 'M: premise, the room is lined up');
		await h.eventually(said, (n) => n === 1, 'M: the person is told to enter again', 5000);
		const inHeadset = () => g(() => { let s; window.__tp.test.v1.globalScene.subscribe((v) => (s = v))(); return s.getObjectByName('headset-message')?.userData.text ?? null; });
		await h.eventually(inHeadset, (t) => /To remember this room/.test(t ?? ''), 'M: ...in the headset too', 5000);
		if (process.env.SHOT) { await iwer.frames(page, 20); await page.screenshot({ path: process.env.SHOT }); }
		h.check((await g(() => localStorage.getItem('colocation-wants-anchor'))) === '1', 'M: the next entry asks for anchors');
		await align('room-m');
		await page.waitForTimeout(500);
		h.check((await said()) === 1, 'M: said once');
		await leave();
		await own('M: premise, in again');
		h.check((await g(() => window.__entry.lists.at(-1).asked)).includes('anchors'), 'M: anchors are asked for now');
		await g(() => window.__tp.test.v1.colocationAnchors.forgetRoom('room-m'));
		h.check((await g(() => localStorage.getItem('colocation-wants-anchor'))) === null, 'M: Forget room, the last one: the wish is gone too');
		await leave();
	}
	h.check(h.pageErrors(A).length === 0, `no page error (${h.pageErrors(A).slice(0, 3).join(' | ')})`);
	await h.finish(browser);
});
