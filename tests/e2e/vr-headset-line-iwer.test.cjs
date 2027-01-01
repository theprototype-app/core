// The page's messages in the headset (emulated Quest 3, IWER): one line under the view says what a toast, a Play notice,
// a dialog and a scene load say on the page; a question says it waits until it is answered; nothing presses a button.
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { init: iwer.initScript() });
	const P = A.page;
	const line = () => P.evaluate(() => { let s; window.__tp.test.v1.globalScene.subscribe((v) => (s = v))(); return s.getObjectByName('headset-message')?.userData.text ?? ''; });
	/** wait until the line satisfies `want` (a substring, or '' for none); the line then, or null */
	const until = async (want, ms = 12000) => {
		const end = Date.now() + ms;
		for (;;) {
			const l = await line();
			if (want === '' ? l === '' : l.includes(want)) return l;
			if (Date.now() > end) return null;
			await P.waitForTimeout(60);
		}
	};
	const run = (fn, arg) => P.evaluate(fn, arg);
	await run(() => window.__tp.test.v1.showToast('said before the headset'));
	await iwer.enter(P);
	await P.waitForTimeout(800);
	h.check(!(await line()).includes('before the headset'), 'a line from before the session is not said again');

	console.log('1. editing');
	await run(() => window.__tp.test.v1.showToast('That object is locked by another peer'));
	h.check(!!(await until('locked by another peer')), 'a toast is read in the headset');
	const seen = await run(() => {
		let s, r;
		window.__tp.test.v1.globalScene.subscribe((v) => (s = v))();
		window.__tp.test.v1.globalRenderer.subscribe((v) => (r = v))();
		const m = s.getObjectByName('headset-message');
		const cam = r.xr.getCamera();
		const v = m.getWorldPosition(m.position.clone()).applyMatrix4(cam.matrixWorldInverse);
		const g = m.material.map.image.getContext('2d').getImageData(0, 0, 1024, m.material.map.image.height).data;
		let bright = 0;
		for (let i = 0; i < g.length; i += 4) if (g[i] > 200) bright++;
		return { z: v.z, x: v.x, y: v.y, bright };
	});
	h.check(seen.z < -0.7 && Math.abs(seen.x) < 0.1 && seen.y < 0 && seen.y > -0.4, 'it hangs in front of the eyes, a little low ' + JSON.stringify(seen));
	h.check(seen.bright > 500, 'the card has letters on it');
	h.check((await until('')) === '', 'it goes away by itself');

	console.log('2. questions');
	await run(() => { window.__ans = 'open'; window.__tp.test.v1.confirmDialog.showConfirm({ title: 'This scene is large', message: 'm' }).then((v) => (window.__ans = v)); });
	h.check(!!(await until('Waiting for your answer on the page: This scene is large')), 'a dialog that waits is announced');
	h.check((await run(() => window.__ans)) === 'open', 'announcing it does not answer it');
	await run(() => window.__tp.test.v1.confirmDialog.resolveConfirm(false));
	h.check((await until('', 1500)) === '', 'the line goes with the answer');
	await run(() => { window.__kept = window.__tp.test.v1.showToast('Probe wants to clear the scene', [{ label: 'Allow', action: () => (window.__ans = 'pressed') }], { keep: true }); });
	h.check(!!(await until('Waiting for your answer on the page: Probe wants to clear the scene')), 'a card that waits for a press is announced');
	h.check((await run(() => window.__ans)) === false, 'and not pressed');
	await run(() => window.__tp.test.v1.notificationActions.set({}));
	h.check((await until('', 1500)) === '', 'answered on the page: gone');

	console.log('3. in a game');
	await run(() => window.__tp.test.v1.editorMode.set('interact'));
	await P.waitForTimeout(300);
	await until('');
	await run(() => { window.__tp.test.v1.showToast('an editor hint'); window.__tp.test.v1.showToast('The host is reloading', undefined, { play: 'wifi-off' }); });
	const first = await until('The host is reloading');
	h.check(!!first, 'a line a player must see is read');
	h.check((await until('')) === '', 'premise: that line has gone');
	await P.waitForTimeout(700);
	h.check((await line()) === '', 'an editor hint stays out of the game');
	await run(() => window.__tp.test.v1.colocationCalibrate.startCalibration({ roomKey: 'r1' }));
	h.check(!!(await until('touch the shared point')), 'the shared-room steps are read, in a game too');
	await run(() => window.__tp.test.v1.editorMode.set('edit'));

	console.log('4. a scene load');
	await until('');
	await run(() => { const l = window.__tp.test.v1.sceneLoader; window.__job = l.beginLoad('Harbour', 200); l.progress(window.__job, 50); });
	h.check(!!(await until('Loading Harbour: 25 %', 4000)), 'a long load shows how far it is');
	await run(() => window.__tp.test.v1.sceneLoader.endLoad(window.__job));
	h.check((await until('', 1500)) === '', 'and goes when it is done');

	await run(() => window.__tp.test.v1.showToast('last words'));
	await until('last words');
	await iwer.exit(P);
	await P.waitForTimeout(300);
	h.check((await line()) === '', 'leaving VR takes the line away');
	await h.finish(browser);
});
