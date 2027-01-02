// Two players on one computer: two windows in one session, each with its own gamepad.
// Both pages get the SAME two fake pads (as two windows of one browser do), so what is tested is who listens.
//   1. Settings, Input lists both pads by number and sets this window's one
//   2. pad 1 moves only window A, pad 2 only window B, both in Play at once
//   3. such a window never asks for the mouse (a click in the other window would pause it); a window on
//      "First" still does
//   4. a pad that drops out leaves its window still, never on the other player's pad
//   5. the choice is this window's own, and back to First reads the first pad again
//   6. a pad that came back under another name: Settings offers the one in this window's place
//   7. both windows in ONE browser profile (shared storage), as on a real computer: each pad its own window, and a
//      reload of one keeps its number while the other plays on
// Not testable here: real pads, and a browser that stops reporting pads to a window without focus.
// Run: APP_URL=https://localhost:5922/ npm run e2e -- two-pads
const h = require('./helpers.cjs');

/** @param {any} page */
const stub = (page) =>
	page.evaluate(() => {
		const w = /** @type {any} */ (window);
		const pad = (/** @type {number} */ index, /** @type {string} */ id) => ({ id, index, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) });
		w.__pads = [
			pad(0, 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)'),
			pad(1, 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)'),
			null,
			null
		];
		Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => w.__pads });
		w.__locks = 0;
		const real = Element.prototype.requestPointerLock;
		Element.prototype.requestPointerLock = function (...a) {
			w.__locks++;
			return real.apply(this, a);
		};
	});
/** where the player stands @param {any} page @returns {Promise<number[]>} */
const at = (page) =>
	page.evaluate(() => {
		const s = /** @type {any} */ (window).__tp.test.v1;
		/** @type {any} */ let cam;
		s.playerCam.subscribe((/** @type {any} */ c) => (cam = c))();
		const p = cam.getWorldPosition(new s.THREE.Vector3());
		return [p.x, p.z];
	});
const play = (/** @type {any} */ page, /** @type {boolean} */ on) => page.evaluate((v) => /** @type {any} */ (window).__tp.test.v1.isLocked.set(v), on);
const dist = (/** @type {number[]} */ a, /** @type {number[]} */ b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

const openInput = (/** @type {any} */ page) =>
	page.evaluate(() => {
		const s = /** @type {any} */ (window).__tp.test.v1;
		s.settingsSection.set('input');
		s.settingsOpen.set(true);
	});

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	const pages = [A.page, B.page];
	for (const p of pages) {
		await stub(p);
		await p.evaluate(() => {
			const s = /** @type {any} */ (window).__tp.test.v1;
			s.objectActions.deselectObject();
		});
	}
	/** both windows see both pads @param {number} i @param {number} ly */
	const stick = (i, ly) => Promise.all(pages.map((p) => p.evaluate(([i, ly]) => (/** @type {any} */ (window).__pads[i].axes = [0, ly, 0, 0]), [i, ly])));
	/** push pad i forward for a second @param {number} i @returns {Promise<number[]>} how far A and B went */
	const push = async (i) => {
		const before = await Promise.all(pages.map(at));
		await stick(i, -1);
		await pages[0].waitForTimeout(1500);
		await stick(i, 0);
		await pages[0].waitForTimeout(400);
		const after = await Promise.all(pages.map(at));
		return before.map((b, k) => dist(b, after[k]));
	};
	const say = (/** @type {number[]} */ d) => `A ${d[0].toFixed(2)} m, B ${d[1].toFixed(2)} m`;

	console.log('\n=== 1. Settings ===');
	await openInput(B.page);
	const row = B.page.locator('#row-pad-slot');
	await row.waitFor({ state: 'visible', timeout: 15000 });
	await h.eventually(() => B.page.locator('#gamepad-names').textContent(), (t) => /1 Xbox Wireless Controller\s+2 DualSense Wireless Controller\s/.test(t ?? ''), '1.1 both pads are listed with their number', 8000);
	await B.page.locator('#gamepad-slot').getByText('2', { exact: true }).click();
	h.check((await B.page.evaluate(() => JSON.parse(sessionStorage.getItem('tp:padSlot') ?? '{}').slot)) === 2, '1.2 window B took controller 2');
	h.check((await A.page.evaluate(() => JSON.parse(sessionStorage.getItem('tp:padSlot') ?? '{}').slot)) !== 2, '1.3 window A did not change');
	await B.page.evaluate(() => Object.assign(/** @type {any} */ (window).__pads[0].buttons[3], { pressed: true, value: 1 }));
	await h.eventually(() => B.page.locator('#gamepad-names .pressed').allTextContents(), (t) => t.length === 1 && t[0].startsWith('1 Xbox'), '1.4 the pressed pad lights up', 4000);
	await B.page.evaluate(() => Object.assign(/** @type {any} */ (window).__pads[0].buttons[3], { pressed: false, value: 0 }));
	await B.page.keyboard.press('Escape');
	await A.page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.gamepadPrefs.setPadSlot(1));
	await row.waitFor({ state: 'hidden', timeout: 8000 });

	console.log('\n=== 2. each pad moves its own player ===');
	for (const p of pages) await play(p, true);
	await A.page.waitForTimeout(1200);
	const one = await push(0);
	h.check(one[0] > 0.2 && one[1] < 0.02, `2.1 controller 1 moves only window A (${say(one)})`);
	const two = await push(1);
	h.check(two[1] > 0.2 && two[0] < 0.02, `2.2 controller 2 moves only window B (${say(two)})`);

	console.log('\n=== 3. the mouse stays free ===');
	const locks = await Promise.all(pages.map((p) => p.evaluate(() => /** @type {any} */ (window).__locks)));
	h.check(locks[0] === 0 && locks[1] === 0, `3.1 neither window asked for the mouse (${locks.join(', ')})`);

	console.log('\n=== 4. a pad drops out ===');
	for (const p of pages) await p.evaluate(() => (/** @type {any} */ (window).__pads[0] = null));
	const gone = await push(1);
	h.check(gone[0] < 0.02 && gone[1] > 0.2, `4.1 window A stands still, it does not take controller 2 (${say(gone)})`);

	// both replugged the other way round: the Xbox pad sits in place 2 now and still belongs to window A
	for (const p of pages)
		await p.evaluate(() => {
			const w = /** @type {any} */ (window);
			const sony = w.__pads[1];
			w.__pads = [{ ...sony, index: 0 }, { ...sony, index: 1, id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)' }, null, null];
		});
	const back = await push(1);
	h.check(back[0] > 0.2 && back[1] < 0.02, `4.2 replugged in another order, the Xbox pad moves window A again (${say(back)})`);
	// only the DualSense again, back in place 2
	for (const p of pages)
		await p.evaluate(() => {
			const w = /** @type {any} */ (window);
			w.__pads = [null, { ...w.__pads[0], index: 1 }, null, null];
		});

	console.log('\n=== 5. back to First ===');
	await A.page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.gamepadPrefs.setPadSlot(0));
	const first = await push(1);
	h.check(first[0] > 0.2 && first[1] > 0.2, `5.1 on First, window A reads the first connected pad (${say(first)})`);
	await play(A.page, false);
	await A.page.waitForTimeout(600);
	await play(A.page, true);
	await h.eventually(() => A.page.evaluate(() => /** @type {any} */ (window).__locks), (n) => n > 0, '5.2 on First, Play takes the mouse as before', 6000);

	console.log('\n=== 6. the pad came back under another name ===');
	await play(A.page, false);
	await play(B.page, false);
	// window B's DualSense, by cable now: another name in the same place
	for (const p of pages)
		await p.evaluate(() => {
			const w = /** @type {any} */ (window);
			w.__pads = [null, { ...w.__pads[1], id: 'Wireless Controller (Vendor: 054c Product: 0ce6)' }, null, null];
		});
	await openInput(B.page);
	const take = B.page.locator('#gamepad-take-place');
	await take.waitFor({ state: 'visible', timeout: 8000 });
	h.check(/Controller 2 \(DualSense Wireless Controller\) is not connected/.test((await B.page.locator('#gamepad-names').textContent()) ?? ''), '6.1 it says which controller is missing');
	await take.click();
	await take.waitFor({ state: 'hidden', timeout: 8000 });
	h.check(/2 Wireless Controller, this window/.test((await B.page.locator('#gamepad-names').textContent()) ?? ''), '6.2 one press takes the controller in place 2');
	const errs = h.pageErrors(A).concat(h.pageErrors(B));
	await A.ctx.close();
	await B.ctx.close();

	console.log('\n=== 7. two windows of one browser ===');
	const C = await h.setupPage(browser, 'C');
	const since = Date.now();
	const pageD = await C.ctx.newPage();
	/** @type {string[]} */ const errsD = [];
	pageD.on('pageerror', (e) => errsD.push(String(e.message)));
	await pageD.goto(h.URL, { waitUntil: 'domcontentloaded', timeout: Math.max(60000, h.BOOT_CAP_MS) });
	await h.waitForBoot(pageD, 'D setup', { since, atLeast: 90000 });
	const D = { ...C, name: 'D', page: pageD, id: '' }; // connect() reads the live id
	await h.connect(D, C);
	pages[0] = C.page;
	pages[1] = pageD;
	for (const p of pages) await stub(p);
	await C.page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.gamepadPrefs.setPadSlot(1));
	await pageD.evaluate(() => /** @type {any} */ (window).__tp.test.v1.gamepadPrefs.setPadSlot(2));
	// a name the person typed is shared by both windows (one browser), a made-up one is each window's own
	const names = await Promise.all(pages.map((p) => p.evaluate(() => {
		/** @type {any} */ let n;
		/** @type {any} */ (window).__tp.test.v1.username?.subscribe((/** @type {any} */ v) => (n = v))();
		return [n ?? null, localStorage.getItem('username')];
	})));
	console.log('NOTE names of the two windows [shown, kept]: ' + JSON.stringify(names));
	for (const p of pages) await play(p, true);
	await pageD.waitForTimeout(1200);
	const c1 = await push(0);
	h.check(c1[0] > 0.2 && c1[1] < 0.02, `7.1 controller 1 moves only the first window (${say(c1)})`);
	const c2 = await push(1);
	h.check(c2[1] > 0.2 && c2[0] < 0.02, `7.2 controller 2 moves only the second (${say(c2)})`);
	await pageD.reload({ waitUntil: 'domcontentloaded', timeout: Math.max(60000, h.BOOT_CAP_MS) });
	await h.waitForBoot(pageD, 'D reload', { since: Date.now(), atLeast: 90000 });
	const inPlay = await C.page.evaluate(() => {
		/** @type {any} */ let on;
		/** @type {any} */ (window).__tp.test.v1.isLocked.subscribe((/** @type {any} */ v) => (on = v))();
		return on === true;
	});
	h.check(inPlay, '7.3 the first window plays on while the second reloads');
	await h.eventually(() => pageD.evaluate(() => {
		/** @type {any} */ let pr;
		/** @type {any} */ (window).__tp.test.v1.peers.subscribe((/** @type {any} */ v) => (pr = v))();
		return [...(pr?.openedPeers ?? [])].length;
	}), (n) => n > 0, '7.4 the second window is back in the session', 45000);
	await stub(pageD);
	await play(pageD, true);
	await pageD.waitForTimeout(1200);
	const c3 = await push(0);
	h.check(c3[0] > 0.2 && c3[1] < 0.02, `7.5 after the reload controller 1 still moves only the first (${say(c3)})`);
	const c4 = await push(1);
	h.check(c4[1] > 0.2 && c4[0] < 0.02, `7.6 and the second kept its number (${say(c4)})`);
	errs.push(...h.pageErrors(C), ...errsD);
	h.check(errs.length === 0, `no page errors (${errs.slice(0, 2).join(' | ')})`);
	await h.finish(browser);
});
