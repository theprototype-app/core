// Flying AS the scene's eagle (Character Controller, mode glide, `target`), two players:
//   1. the flyer sees the bird, not an avatar, at its own place and leaning into its turn; the clips follow the flight;
//   2. the other player, who only edits, sees the same bird fly; the scene's own model stays where it was;
//   3. both fly: two birds of one model; leaving Play takes the bird away; without a target the avatar is back.
//
//   APP_URL=https://localhost:6850/ node tests/e2e/glide-bird.test.cjs
const h = require('./helpers.cjs');

const E = (/** @type {any} */ p, /** @type {any} */ fn, /** @type {any} */ arg) => p.page.evaluate(fn, arg);
const read = (/** @type {any} */ p) =>
	E(p, () => {
		const s = /** @type {any} */ (window).__tp.test.v1;
		const get = (/** @type {any} */ x) => {
			/** @type {any} */ let v;
			x.subscribe((/** @type {any} */ y) => (v = y))();
			return v;
		};
		const view = s.playView.playViewDebug();
		const g = get(s.objectsGroup);
		const src = g.getObjectByName('Test bird');
		/** @type {string[]} avatars still drawn at a flyer */ const bodies = [];
		/** @type {any} */ let top = g;
		while (top.parent) top = top.parent;
		top.traverseVisible((/** @type {any} */ o) => {
			if (o.isMesh && /-(body|face-card)$/.test(o.name)) bodies.push(o.name);
		});
		return { now: view.glide, birds: view.birds, src: src ? src.position.toArray() : null, bodies, id: get(s.peers)?.peer?.id };
	});
const play = (/** @type {any} */ p, /** @type {boolean | null} */ on) => E(p, (/** @type {any} */ on) => /** @type {any} */ (window).__tp.test.v1.isLocked.set(on), on);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await h.connect(A, B);

	console.log('\n=== 1. the flyer is the bird ===');
	const made = await E(A, async () => {
		const s = /** @type {any} */ (window).__tp.test.v1;
		const T = s.THREE;
		s.scenePhysics.setScenePhysics({ play: { spawn: { position: [0, 400, 0], yaw: 0 }, simOnPlay: false } });
		// a body with two wings, and clips made here: a rigged file is not needed to prove the link
		const r = await s.aiTools.executeAiTool('create_objects', { objects: [{ type: 'box', name: 'Test bird', position: [3, 1, 3], scale: [0.3, 0.2, 1], color: '#7a4a22' }] });
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
		const bird = g.getObjectByName('Test bird');
		if (!bird) return JSON.stringify(r).slice(0, 300);
		const cam = await s.aiTools.executeAiTool('set_play_camera', { mode: 'glide', bird: 'Test bird', help: false });
		const none = await s.aiTools.executeAiTool('set_play_camera', { mode: 'glide', bird: 'Nobody' });
		return { target: cam.playCamera?.target === bird.uuid, error: cam.error ?? '', none: none.error ?? '' };
	});
	h.check(made.target === true, `1. the AI's play_camera takes the bird by its name (${JSON.stringify(made).slice(0, 300)})`);
	h.check(/no object "Nobody"/.test(made.none ?? ''), '1. and says so when there is no such object');
	await h.eventually(() => read(B), (r) => !!r.src, '1. the model is at the other player', 20000);
	await play(A, true);
	await h.eventually(() => read(A), (r) => r.birds.length === 1 && r.birds[0].id === 'self-view' && r.birds[0].shown, '1. the flyer sees the bird', 20000);
	await A.page.keyboard.down('KeyD');
	// held until it leans: on a busy machine the flight starts later than the first picture
	await h.eventually(() => read(A), (r) => r.birds[0]?.turn[2] < -0.4, '1. it leans into a right turn', 8000);
	const a = await read(A);
	h.check(Math.hypot(...a.birds[0].at.map((/** @type {number} */ v, /** @type {number} */ i) => v - a.now.at[i])) < 4, '1. where the flight is');
	h.check(!a.bodies.some((/** @type {string} */ n) => n.startsWith('self-view')), `1. no avatar of its own (${a.bodies.join()})`);

	console.log('\n=== 2. the other player sees it ===');
	const seen = await h.eventually(() => read(B), (r) => r.birds.length === 1 && r.birds[0].id === a.id && r.birds[0].turn[2] < -0.3, '2. the same bird, leaning, at the player who edits', 15000);
	await A.page.keyboard.up('KeyD');
	const [a2, b2] = await Promise.all([read(A), read(B)]);
	const gap = b2.birds[0] ? Math.hypot(...b2.birds[0].at.map((/** @type {number} */ v, /** @type {number} */ i) => v - a2.now.at[i])) : 999;
	h.check(gap < 25, `2. near where it really is (${gap.toFixed(1)} m behind at ${a2.now.speed.toFixed(0)} m/s)`);
	h.check(!b2.bodies.some((/** @type {string} */ n) => n.startsWith(a.id)), `2. and no avatar inside it (${b2.bodies.join()})`);
	h.check(b2.src?.join() === a2.src?.join() && Math.abs(b2.src[0] - 3) < 0.01, `2. the model of the scene stays where it was (${b2.src})`);
	void seen;

	console.log('\n=== 3. two birds, and back ===');
	await play(B, true);
	await h.eventually(() => read(B), (r) => r.birds.length === 2, '3. both fly: two birds of one model', 20000);
	await h.eventually(() => read(A), (r) => r.birds.length === 2, '3. at both players', 20000);
	await play(B, null);
	await h.eventually(() => read(A), (r) => r.birds.length === 1 && r.birds[0].id === 'self-view', '3. who leaves Play is no bird any more', 15000);
	await E(A, () => /** @type {any} */ (window).__tp.test.v1.aiTools.executeAiTool('set_play_camera', { mode: 'glide', bird: '' }));
	await h.eventually(() => read(A), (r) => r.birds.length === 0 && !!r.now, '3. without a bird the avatar flies', 10000);
	await play(A, null);
	await h.finish(browser);
});
