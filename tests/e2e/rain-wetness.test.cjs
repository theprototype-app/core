// RAIN AND WETNESS (Configure Scene): the scene's rain is one record on the environment state, and every screen works
// out how wet things are from it and the session clock.
//   1. a dry scene loads none of it; the pixels of a scene that dried again are the dry ones
//   2. rain set with 0 s is there at once; it darkens a rough floor, the shader compiles, and ground under a roof stays dry
//   3. a peer who was there and one who joins later draw the same wetness
//   4. Stop rain dries over time on both, and the runtime lets go of the materials
//   APP_URL=https://theprototype.app:7204/ e2e-slot --remote-only --dev $PWD 7204 -- node tests/e2e/rain-wetness.test.cjs
const h = require('./helpers.cjs');

const wet = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		let env;
		s.environment.environment.subscribe((x) => (env = x))();
		return { ...(s.wetRuntime?.wetDebug?.() ?? { running: false }), rain: env.rain ?? null }; // the record, not the runtime's number of that name
	});
const setRain = (page, patch, seconds) =>
	page.evaluate(([p, t]) => window.__tp.test.v1.wetActions.setSceneRain(p, t), [patch, seconds]);

/** keeps what the runtime says in the first picture with wet materials and the shelter map: read from outside it is already later */
const watchFirstWet = (page) =>
	page.evaluate(() => {
		window.__firstWet = null;
		const look = () => {
			const w = window.__tp.test.v1.wetRuntime?.wetDebug?.();
			if (w?.materials > 0 && w.shelter) window.__firstWet = w;
			else requestAnimationFrame(look);
		};
		look();
	});
const firstWet = (page) => page.evaluate(() => window.__firstWet);

/** mean brightness of a small patch of the picture round a world point, from two fresh renders */
const lumaAt = (page, point) =>
	page.evaluate((p) => {
		const s = window.__tp.test.v1;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		const r = read(s.globalRenderer);
		const scene = read(s.globalScene);
		const THREE = s.THREE;
		const cam = new THREE.PerspectiveCamera(20, 1, 0.1, 100); // 2.1 m of ground: well inside the 4 m roof's shade
		cam.position.set(p[0], p[1] + 6, p[2] + 0.01);
		cam.lookAt(p[0], p[1], p[2]);
		cam.updateMatrixWorld(true);
		const roof = scene.getObjectByName('test-roof');
		const was = roof?.visible;
		if (roof) roof.visible = false; // look through the roof: what is UNDER it is the question
		const t = new THREE.WebGLRenderTarget(32, 32);
		const old = r.getRenderTarget();
		r.setRenderTarget(t);
		r.render(scene, cam);
		r.render(scene, cam);
		const px = new Uint8Array(32 * 32 * 4);
		r.readRenderTargetPixels(t, 0, 0, 32, 32, px);
		r.setRenderTarget(old);
		t.dispose();
		if (roof) roof.visible = was;
		let sum = 0;
		for (let i = 0; i < px.length; i += 4) sum += px[i] + px[i + 1] + px[i + 2];
		return sum / (32 * 32 * 3);
	}, point);

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	/** @type {string[]} */
	const shaderErrors = [];
	for (const p of [A.page, B.page]) p.on('console', (m) => /THREE.*(Shader|Program)|shader error/i.test(m.text()) && shaderErrors.push(m.text().slice(0, 400)));

	const premise = await A.page.evaluate(() => !!window.__tp.test.v1.THREE);
	h.check(premise, 'premise: the page hands the test three');
	await A.page.evaluate(() => {
		const s = window.__tp.test.v1;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		const make = (name, scale, at) => {
			s.commandsHandler.sceneCommand('/create box');
			const o = read(s.selectedObject);
			o.name = name;
			o.scale.set(...scale);
			o.position.set(...at);
			o.material.color.set('#b08050');
			o.material.roughness = 0.9;
			o.updateMatrixWorld(true);
		};
		make('test-floor', [16, 0.2, 16], [0, -0.1, 0]);
		make('test-roof', [4, 0.2, 4], [5, 3, 0]);
		s.selectedObjects?.set?.([]);
	});
	const OPEN = [-4, 0, 0];
	const UNDER = [5, 0, 0];

	// ---- 1
	const dry = await wet(A.page);
	h.check(dry.rain === null && !dry.running, '1. a fresh scene has no rain and draws none');
	const openDry = await lumaAt(A.page, OPEN);
	const underDry = await lumaAt(A.page, UNDER);

	// ---- 2
	await watchFirstWet(A.page);
	await setRain(A.page, { level: 1, puddles: 0 }, 0);
	await h.eventually(() => wet(A.page), (w) => w.shelter === true, '2. the shelter map is drawn', 15000);
	// 0 seconds = at once: the very first moment the ground is wet it is wet all the way (2.11.1: a soft start meant for opened scenes caught this too).
	// What gets wet waits for its programs first, so wait for that, not for the map
	const on = await h.eventually(() => firstWet(A.page), (w) => w?.materials > 0, '2. the ground has its wet programs', 15000).then(() => firstWet(A.page));
	h.check(on.film === 1, `2. rain set with 0 seconds is there at once (film ${on.film} in the first wet picture)`);
	h.check(on.film === 1 && on.materials > 0 && on.shelter, `2. rain is on (film ${on.film}, ${on.materials} materials, shelter ${on.shelter})`);
	h.check(on.fall?.drops > 0 && on.fall?.splashes > 0, `2. rain falls (${JSON.stringify(on.fall)})`);
	// the ground is what is measured: no streaks in front of it
	await setRain(A.page, { fall: false }, 0);
	await h.eventually(() => wet(A.page), (w) => w.fall === null, '2. Show falling rain off takes the drops away', 8000);
	const openWet = await lumaAt(A.page, OPEN);
	const underWet = await lumaAt(A.page, UNDER);
	h.check(openWet < openDry * 0.92, `2. open ground turns darker (${openDry.toFixed(1)} to ${openWet.toFixed(1)})`);
	h.check(Math.abs(underWet - underDry) < underDry * 0.03, `2. ground under the roof stays dry (${underDry.toFixed(1)} to ${underWet.toFixed(1)})`);
	await setRain(A.page, { shelter: false }, 0);
	await A.page.waitForTimeout(800);
	const underOpen = await lumaAt(A.page, UNDER);
	h.check(underOpen < underDry * 0.92, `2. with the roof rule off it gets wet too (${underOpen.toFixed(1)})`);
	await setRain(A.page, { shelter: true, puddles: 1 }, 0);

	// ---- who stands in the rain: asked on top of itself (hair, fur and hanging parts go by this)
	const heads = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1, { THREE } = s;
		const read = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		await s.wetActions.setSceneRain({ level: 1, puddles: 0, fall: false, shelter: true, soak: 2, dry: 3 }, 0);
		const all = read(s.objectsGroup);
		const ball = (r, at) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), new THREE.MeshStandardMaterial()); m.position.set(...at); return m; };
		const open = ball(0.5, [-5, 1, 4]), under = ball(0.5, [5, 1, 0]), face = ball(0.12, [0, 1.7, 0]), figure = new THREE.Group();
		const hat = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.2, 0.6), new THREE.MeshStandardMaterial()), body = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.5, 0.3), new THREE.MeshStandardMaterial());
		hat.position.set(0, 2.1, 0); body.position.set(0, 0.8, 0); figure.add(face, hat, body); figure.position.set(-2, 0, 5);
		all.add(open, under, figure); all.updateMatrixWorld(true);
		const wet = (o) => +(s.wetRuntime.soaked(o, { gravity: 0, damping: 0, stiffness: 1, maxOffset: 1, windFollow: 1 }).gravity / 0.6).toFixed(3);
		const ask = async (ms) => { const t0 = performance.now(), seen = []; while (performance.now() - t0 < ms) { seen.push([Math.round(performance.now() - t0), wet(open), wet(under), wet(face)]); await new Promise((f) => setTimeout(f, 50)); } return seen; };
		await new Promise((f) => setTimeout(f, 1500)); // the map is drawn with them in it
		const still = (await ask(2500)).pop();
		under.position.set(-5, 1, -4); all.updateMatrixWorld(true); const out = (await ask(6000)).map((x) => [x[0], x[2]]);
		under.position.set(5, 1, 0); all.updateMatrixWorld(true); const back = (await ask(7000)).map((x) => [x[0], x[2]]);
		all.remove(open, under, figure);
		const between = (l) => { const m = l.filter((x) => x[1] > 0.05 && x[1] < 0.95); return m.length ? m[m.length - 1][0] - m[0][0] : 0; };
		return { still, out: { end: out[out.length - 1][1], ms: between(out) }, back: { end: back[back.length - 1][1], ms: between(back) } };
	});
	h.check(heads.still[1] === 1, `2. a big head in the open gets wet, it is not its own roof (${heads.still[1]})`);
	h.check(heads.still[2] === 0, `2. the same head under a roof stays dry (${heads.still[2]})`);
	h.check(heads.still[3] === 1, `2. the head of a figure with a body and a tall hat gets wet (${heads.still[3]})`);
	h.check(heads.out.end === 1 && heads.out.ms > 1000, `2. out from under the roof it soaks over the rain's 2 s, not at once (${JSON.stringify(heads.out)})`);
	h.check(heads.back.end === 0 && heads.back.ms > 1700, `2. back under it, it dries over the rain's 3 s (${JSON.stringify(heads.back)})`);
	await setRain(A.page, { shelter: true, puddles: 1, soak: 8, dry: 30 }, 0);

	// ---- what a puddle shows: a glowing box is seen in the water in front of it, for the camera on screen only
	const glow = (lit, px = 512, aside = 0) =>
		A.page.evaluate(([lit, px, aside]) => {
			const s = window.__tp.test.v1;
			const read = (st) => {
				let v;
				st.subscribe((x) => (v = x))();
				return v;
			};
			const r = read(s.globalRenderer);
			const scene = read(s.globalScene);
			const THREE = s.THREE;
			// the box itself is above the picture: only its reflection can light it
			const lamp = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 0.2), new THREE.MeshStandardMaterial({ color: 0, emissive: '#ff2020', emissiveIntensity: 6 }));
			lamp.position.set(-4, 1.5, -3);
			lamp.updateMatrixWorld(true);
			if (lit) scene.add(lamp);
			const cam = new THREE.PerspectiveCamera(16, 1, 0.1, 100);
			cam.position.set(-4 + aside, 1.5, 5);
			cam.lookAt(-4 + aside, 0, 1);
			cam.updateMatrixWorld(true);
			const t = new THREE.WebGLRenderTarget(px, px);
			const old = r.getRenderTarget();
			r.setRenderTarget(t);
			r.render(scene, cam);
			r.render(scene, cam);
			const out = new Uint8Array(px * px * 4);
			r.readRenderTargetPixels(t, 0, 0, px, px, out);
			r.setRenderTarget(old);
			t.dispose();
			scene.remove(lamp);
			let red = 0;
			for (let i = 0; i < out.length; i += 4) red += out[i] - out[i + 2];
			return red / (px * px);
		}, [lit, px, aside]);
	await h.eventually(() => wet(A.page), (w) => w.pool === 1 && !!w.mirror?.ground, '2. the ground for the mirror is known', 8000);
	const plain = await glow(false);
	await A.page.waitForTimeout(300); // one mirror per camera and frame: the next picture belongs to a new frame
	const shown = await glow(true);
	await A.page.waitForTimeout(300);
	const small = await glow(true, 256, 0.3);
	const m = (await wet(A.page)).mirror;
	h.check(Math.abs(m.ground.y) < 0.01, `2. the mirror lies on the floor (${JSON.stringify(m)})`);
	h.check(shown > plain + 8, `2. the puddle shows the glowing box (red over blue ${shown.toFixed(1)}, ${plain.toFixed(1)} without the box)`);
	h.check(Math.abs(small - plain) < 6, `2. a small picture from another place keeps the sky reflection (${small.toFixed(1)})`);

	// ---- 3
	await h.connect(A, B);
	await h.eventually(() => wet(B.page), (w) => w.running === true && w.film === 1, '3. the joiner draws the rain', 30000);
	const late = await wet(B.page);
	h.check(late.film === 1 && late.pool === 1, `3. a late joiner is in the same rain (film ${late.film}, pool ${late.pool})`);
	await setRain(A.page, { level: 0, dry: 12 });
	await h.eventually(() => wet(B.page), (w) => w.rain?.level === 0, '3. Stop rain reaches the peer', 10000);
	const [a, b] = await Promise.all([wet(A.page), wet(B.page)]);
	h.check(Math.abs(a.film - b.film) < 0.1, `3. both dry in step (${a.film.toFixed(3)} and ${b.film.toFixed(3)})`);
	h.check(b.film > 0, '3. it dries over time, not at once');

	// ---- an object of its own, and a zone
	await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const o = g.getObjectByName('test-floor');
		const m = s.wetActions;
		m.setObjectWet(o.uuid, { amount: 0.8 });
	});
	await h.eventually(() => wet(B.page), (w) => w.own === 1, "3. an object's own wetness reaches the peer", 10000);
	await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		s.wetActions.setObjectWet(g.getObjectByName('test-floor').uuid, { amount: 0 });
	});

	// ---- 4
	await h.eventually(async () => [await wet(A.page), await wet(B.page)], ([x, y]) => !x.running && !y.running, '4. both stop once dry', 60000);
	const [ea, eb] = await Promise.all([wet(A.page), wet(B.page)]);
	h.check(!ea.running && !eb.running && ea.materials === 0, '4. dry again: the runtime stopped on both and let go of the materials');
	const openAgain = await lumaAt(A.page, OPEN);
	h.check(Math.abs(openAgain - openDry) < 0.5, `4. the dried ground draws as before (${openDry.toFixed(1)} and ${openAgain.toFixed(1)})`);
	h.check(shaderErrors.length === 0, `no shader error (${shaderErrors[0] ?? 'none'})`);
	await h.finish(browser);
});
