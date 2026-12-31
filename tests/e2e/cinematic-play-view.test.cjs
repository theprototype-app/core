// @ts-nocheck
// PLAY FROM BEHIND WITH THE CINEMATIC VIEW ON: the view draws from the play camera's own place (behind the player), and the
// player's own body stands where the player is. The view drew from the eye, and the body stayed where it was.
//   APP_URL=https://theprototype.app:7231/ e2e-slot --dev $PWD 7231 -- env E2E_GPU=1 node tests/e2e/cinematic-play-view.test.cjs
const h = require('./helpers.cjs');
const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];

/** where the last picture was drawn from, where the eye and the own body are */
const read = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		let cam, scene;
		s.playerCam.subscribe((c) => (cam = c))();
		s.globalScene.subscribe((g) => (scene = g))();
		if (!window.__drawn) {
			window.__drawn = {};
			const before = scene.onBeforeRender;
			scene.onBeforeRender = function (...a) {
				before?.apply(this, a);
				if (a[2] === cam) window.__drawn.pos = cam.getWorldPosition(new s.THREE.Vector3()).toArray();
			};
		}
		const at = (o) => (o ? o.getWorldPosition(new s.THREE.Vector3()).toArray() : null);
		return { eye: at(cam), drawn: window.__drawn.pos ?? null, body: at(scene.getObjectByName('self-view')), mode: s.playView.playViewDebug().kind };
	});
/** the editor's camera while nobody plays: its place and turn */
const editor = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		let c;
		s.globalCamera.subscribe((x) => (c = x))();
		if (!c) return null;
		return [...c.getWorldPosition(new s.THREE.Vector3()).toArray(), ...c.getWorldQuaternion(new s.THREE.Quaternion()).toArray()];
	});
const flat = (a, b) => (a && b ? Math.hypot(a[0] - b[0], a[2] - b[2]) : -1);

h.run(async () => {
	const browser = await h.launch({ args: ARGS });
	const A = await h.setupPage(browser, 'A', { storage: { debugCinematicSoftware: '1' } });
	const { page } = A;
	const offered = await page.evaluate(() => !!navigator.gpu && window.__tp.test.v1.cinematicState.probeCinematic());
	if (!offered) h.fixtureMissing('the Cinematic view in this browser: a desk.gpu suite, run it on a slot with a real GPU');
	const home = await editor(page);
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.cinematicState.setCinematicQuality('basic');
		s.setActiveGraph(s.SCENE_GRAPH);
		s.flowNodes.set([{ id: 'cc', type: 'charcontroller', position: { x: 0, y: 0 }, data: { type: 'charcontroller', mode: 'walk', speed: 0.1, jumpHeight: 1.2, eyeHeight: 1.7, gravity: true, camera: 'third' } }]);
		s.isLocked.set(true);
	});
	await h.eventually(() => read(page), (r) => r.mode === 'third' && flat(r.drawn, r.eye) > 1, 'premise: the standard view draws from behind', 20000);
	await page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(true));
	await h.eventually(() => page.evaluate(() => { let s; window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))(); return s.mode; }), (m) => m === 'on', 'premise: the Cinematic view is on', 60000);
	await page.evaluate(() => { window.__drawn.pos = null; });
	await h.eventually(() => read(page), (r) => flat(r.drawn, r.eye) > 1, '1. the Cinematic view draws from behind the player too', 10000);
	const from = await read(page);
	await page.keyboard.down('w');
	await page.waitForTimeout(1500);
	await page.keyboard.up('w');
	await page.waitForTimeout(500);
	const to = await read(page);
	h.check(flat(from.eye, to.eye) > 0.5, `premise: the player walked (${flat(from.eye, to.eye).toFixed(2)} m)`);
	h.check(!!to.body && flat(to.body, to.eye) < 0.6, `2. the own body stands where the player is (${flat(to.body, to.eye).toFixed(2)} m off)`);

	// a Camera Shake moves the camera of the picture, not the player's own
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		window.__spread = [];
		let cam, scene;
		s.playerCam.subscribe((c) => (cam = c))();
		s.globalScene.subscribe((g) => (scene = g))();
		s.flowNodes.set([]); // first person again: the picture is drawn from the eye but for the shake
		const before = scene.onBeforeRender;
		scene.onBeforeRender = function (...a) {
			before?.apply(this, a);
			if (a[2] === cam) window.__spread.push(cam.position.toArray());
		};
	});
	await h.eventually(() => read(page), (q) => q.mode === 'first' && flat(q.drawn, q.eye) < 0.01, 'premise: first person again', 10000);
	const spread = () => page.evaluate(() => { const p = window.__spread; return p.length < 2 ? -1 : Math.max(...[0, 1, 2].map((i) => Math.max(...p.map((v) => v[i])) - Math.min(...p.map((v) => v[i])))); });
	await page.evaluate(() => { window.__spread = []; });
	await page.waitForTimeout(500);
	const still = await spread();
	await page.evaluate(() => { window.__spread = []; window.__tp.test.v1.gameKit.gameFeelFx.cameraShake({ strength: 0.5, seconds: 1 }); });
	await page.waitForTimeout(700);
	const shaken = await spread();
	h.check(still >= 0 && still < 0.005 && shaken > 0.01, `3. a Camera Shake moves the drawn camera (${still.toFixed(4)} m without, ${shaken.toFixed(4)} m with)`);
	await page.waitForTimeout(500);

	await page.evaluate(() => window.__tp.test.v1.isLocked.set(false));
	await h.eventually(() => editor(page), (e) => !!e && Math.max(...e.map((v, i) => Math.abs(v - home[i]))) < 0.01, '4. after Stop the editor camera stands where it was before Play', 10000);
	h.check(h.pageErrors(A).length === 0, `5. no page error (${h.pageErrors(A).length})`);
	await h.finish(browser);
});
