// mac-shadow-cubes — A SHADOW MAP IS DRAWN ONLY WHEN IT MUST BE, read off the renderer: every count here is what
// three DREW (the shadow render targets it bound inside renderer.shadowMap.render: one per cube face, one per 2D
// map), measured per display frame, beside the app's own counter (shadowUpdates.shadowUpdateStats).
//   1. a static scene draws no shadow map after it settles (point light + rig sun); switched off (the A/B) the same
//      scene redraws every map every frame, as v1.88.0 did
//   2. a transform edit near the point light redraws it, then it is quiet again
//   3. a peer's edit (a `move` from A) redraws B's map, then quiet
//   4. a physics body waking (a dynamic box falling under the light) redraws while it moves, quiet once it rests
//   5. Play start and Play stop each redraw every shadowed light
//   6. a level hop (a scene load) redraws every shadowed light
//   7. a quality change (Shadow detail) redraws every shadowed light
//   8. the moving case under Shadow detail Low: at most 1 cube light a frame, every light refreshed within the
//      round-robin period (3 frames for 3 lights); Medium = 2, High = all
//   9. Statistics: "Shadow maps drawn this frame" reads 0 in the static scene (A alone, before B joins: a joined
//      peer's avatar is a moving skinned caster, so the rig sun's map, whose range is the scene, redraws while it moves)
//
//   APP_URL=https://localhost:7640/ e2e-slot --dev $PWD 7640 -- node tests/e2e/shadow-updates.test.cjs
const h = require('./helpers.cjs');

/** page side: a per-frame counter of what three draws in its shadow pass, by light uuid */
const COUNTER = () => {
	const s = window.__tp.test.v1;
	let r;
	s.globalRenderer.subscribe((v) => (r = v))();
	if (window.__suc) return;
	const sm = r.shadowMap;
	const st = { frames: 0, cur: {}, log: [], on: false };
	let lights = null;
	const setTarget = r.setRenderTarget;
	r.setRenderTarget = function (target, ...rest) {
		if (lights && target && st.on) {
			const l = lights.find((x) => x.shadow?.map === target);
			if (l) st.cur[l.uuid] = (st.cur[l.uuid] || 0) + 1;
		}
		return setTarget.call(this, target, ...rest);
	};
	const inner = sm.render;
	sm.render = function (ls, ...rest) {
		lights = ls;
		try {
			return inner.call(this, ls, ...rest);
		} finally {
			lights = null;
		}
	};
	const tick = () => {
		if (st.on) {
			st.frames++;
			st.log.push(st.cur);
			st.cur = {};
		}
		requestAnimationFrame(tick);
	};
	requestAnimationFrame(tick);
	window.__suc = {
		start() {
			st.on = true;
			st.frames = 0;
			st.log = [];
			st.cur = {};
		},
		/** frames, and per light: frames it was drawn in / binds (cube faces) */
		stop() {
			st.on = false;
			const per = {};
			for (const f of st.log) for (const [k, v] of Object.entries(f)) {
				per[k] = per[k] || { frames: 0, binds: 0 };
				per[k].frames++;
				per[k].binds += v;
			}
			return { frames: st.frames, per, log: st.log };
		}
	};
};

/** count what three draws over `ms`, optionally doing `act` right after the window opens */
async function measure(page, ms, act) {
	await page.evaluate(COUNTER);
	await page.evaluate(() => {
		window.__tp.test.v1.shadowUpdates.shadowUpdateWhy(true);
		window.__suc.start();
	});
	if (act) await act();
	await page.waitForTimeout(ms);
	return page.evaluate(() => ({ ...window.__suc.stop(), why: window.__tp.test.v1.shadowUpdates.shadowUpdateWhy(false) }));
}

/** what redrew, in words (printed beside a red) */
const whyOf = (m) => JSON.stringify(m.why);

const totalFrames = (m) => Object.values(m.per).reduce((a, p) => a + p.frames, 0);
/** the last 20 frames of a window drew nothing for this light */
const quietLamp = (m, uuid) => m.log.slice(-20).every((f) => !f[uuid]);
const framesOf = (m, uuid) => m.per[uuid]?.frames ?? 0;

/** page side: the lamp (a shadowed point light) and a box under it, made through the scene commands */
async function buildScene(page) {
	return page.evaluate(async () => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/clear all');
		await new Promise((r) => setTimeout(r, 300));
		s.commandsHandler.sceneCommand('/light point');
		s.commandsHandler.sceneCommand('/create box');
		await new Promise((r) => setTimeout(r, 600));
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const lamp = g.children.find((o) => o.isPointLight);
		const box = g.children.find((o) => o.isMesh);
		return { lamp: lamp?.uuid, box: box?.uuid };
	});
}

/** both peers: the lamp casts (point lights are opt-in, V-1) at 3 m, range 10, the box at its foot */
async function placeLamp(page, ids) {
	await page.evaluate((ids) => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const lamp = g.getObjectByProperty('uuid', ids.lamp);
		const box = g.getObjectByProperty('uuid', ids.box);
		lamp.castShadow = true;
		lamp.distance = 5;
		lamp.position.set(0, 3, 0);
		box.position.set(0.5, 0.5, 0);
		lamp.updateMatrixWorld(true);
		box.updateMatrixWorld(true);
	}, ids);
}

const stats = (page) => page.evaluate(() => window.__tp.test.v1.shadowUpdates.shadowUpdateStats());
const rigSun = (page) => page.evaluate(() => {
	let sc;
	window.__tp.test.v1.globalScene.subscribe((v) => (sc = v))();
	return sc.getObjectByName('env-rig-sun')?.uuid ?? null;
});

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { storage: { shadowQuality: 'high' } });
	const B = await h.setupPage(browser, 'B', { storage: { shadowQuality: 'high' } });
	// A alone first: once a peer is connected its AVATAR is a skinned caster that moves (an idle clip, the presence
	// stream), which rightly redraws every light whose range it is in — the rig sun's is the whole scene
	const ids = await buildScene(A.page);
	h.check(!!ids.lamp && !!ids.box, 'premise: a point light and a box on A');
	await placeLamp(A.page, ids);
	await A.page.waitForTimeout(1500);
	const sun = await rigSun(A.page);

	// ---- 1. static -----------------------------------------------------------------------------------------------
	let m = await measure(A.page, 2000);
	h.check(m.frames > 30, `premise: the page drew frames (${m.frames} in 2 s)`);
	h.check(totalFrames(m) === 0, `1. static scene: no shadow map drawn in ${m.frames} frames (drawn: ${JSON.stringify(m.per)}${totalFrames(m) ? '; why ' + whyOf(m) : ''})`);
	const st1 = await stats(A.page);
	h.check(st1.drawnLastFrame === 0, '1. the app counter agrees: 0 drawn last frame');
	// the counterfactual: v1.88.0's every-frame redraw
	await A.page.evaluate(() => window.__tp.test.v1.shadowUpdates.setShadowUpdatesEnabled(false));
	m = await measure(A.page, 1500);
	const lampOff = framesOf(m, ids.lamp);
	h.check(lampOff >= m.frames * 0.9 && (m.per[ids.lamp]?.binds ?? 0) >= lampOff * 6, `1. A/B switched off: the lamp redraws every frame, 6 faces each (${lampOff}/${m.frames} frames, ${m.per[ids.lamp]?.binds} faces)`);
	if (sun) h.check(framesOf(m, sun) >= m.frames * 0.9, `1. A/B switched off: the rig sun redraws every frame (${framesOf(m, sun)}/${m.frames})`);
	await A.page.evaluate(() => window.__tp.test.v1.shadowUpdates.setShadowUpdatesEnabled(true));
	await A.page.waitForTimeout(500);

	// ---- 9. Statistics -------------------------------------------------------------------------------------------
	await A.page.evaluate(() => window.__tp.test.v1.sceneBudget?.statsOpen?.set(true));
	const line = await h.eventually(
		() => A.page.locator('#stats-shadow-maps').textContent({ timeout: 1000 }).catch(() => null),
		(t) => t !== null && t.trim() === '0',
		'9. Statistics: "Shadow maps drawn this frame" reads 0 once nothing moves',
		6000
	);
	const label = await A.page.locator('#stats-frame').textContent().catch(() => '');
	h.check(/Shadow maps drawn this frame/.test(label || ''), '9. the line is labelled "Shadow maps drawn this frame"');
	void line;
	await A.page.evaluate(() => window.__tp.test.v1.sceneBudget?.statsOpen?.set(false));


	// ---- the peer joins ------------------------------------------------------------------------------------------
	await h.connect(A, B);
	await h.eventually(
		() => B.page.evaluate((u) => { let g; window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))(); return !!g.getObjectByProperty('uuid', u); }, ids.box),
		(v) => v,
		'premise: the box reached B'
	);
	await placeLamp(B.page, ids);
	await B.page.waitForTimeout(1500);
	const mB = await measure(B.page, 1500);
	h.check(framesOf(mB, ids.lamp) === 0, `1. B, connected: its lamp draws nothing while nothing moves in its range (${framesOf(mB, ids.lamp)} of ${mB.frames}${framesOf(mB, ids.lamp) ? '; why ' + whyOf(mB) : ''})`);
	const mA = await measure(A.page, 1500);
	console.log(`  NOTE connected, A: the rig sun drew in ${framesOf(mA, sun)} of ${mA.frames} frames (${whyOf(mA)}): the other peer's avatar is a moving skinned caster inside the sun's range`);

	// ---- 2. a transform edit -------------------------------------------------------------------------------------
	const moveBox = (page, x) => page.evaluate(({ u, x }) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', u);
		o.position.x = x;
		o.updateMatrixWorld(true);
	}, { u: ids.box, x });
	m = await measure(A.page, 1200, () => moveBox(A.page, 1.0));
	h.check(framesOf(m, ids.lamp) >= 1 && framesOf(m, ids.lamp) <= 3, `2. a transform edit redraws the lamp once (${framesOf(m, ids.lamp)} frames of ${m.frames})`);
	h.check(quietLamp(m, ids.lamp), `2. then the lamp is quiet again${quietLamp(m, ids.lamp) ? '' : ' (why ' + whyOf(m) + ')'}`);

	// ---- 3. a peer's edit ----------------------------------------------------------------------------------------
	m = await measure(B.page, 2000, () =>
		A.page.evaluate((u) => {
			const s = window.__tp.test.v1;
			let g, p;
			s.objectsGroup.subscribe((v) => (g = v))();
			s.peers.subscribe((v) => (p = v))();
			const o = g.getObjectByProperty('uuid', u);
			o.position.set(-0.6, 0.5, 0.3);
			o.updateMatrixWorld(true);
			p.send({ type: 'move', uuid: u, pos: [-0.6, 0.5, 0.3], rot: [0, 0, 0], scale: [1, 1, 1] });
		}, ids.box)
	);
	const bx = await B.page.evaluate((u) => { let g; window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))(); return g.getObjectByProperty('uuid', u).position.x; }, ids.box);
	h.check(Math.abs(bx + 0.6) < 0.01, `3. premise: B received the move (x ${bx.toFixed(2)})`);
	h.check(framesOf(m, ids.lamp) >= 1, `3. a peer's edit redraws B's lamp (${framesOf(m, ids.lamp)} frames; the eased arrival may take a few)`);
	h.check(quietLamp(m, ids.lamp), `3. then B's lamp is quiet again${quietLamp(m, ids.lamp) ? '' : ' (why ' + whyOf(m) + ')'}`);

	// ---- 4. a physics body waking --------------------------------------------------------------------------------
	await A.page.evaluate((u) => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', u);
		o.position.set(0.4, 2.0, 0);
		o.updateMatrixWorld(true);
		s.physics.setPhysicsFor(u, { mode: 'dynamic', mass: 1 });
	}, ids.box);
	await A.page.waitForTimeout(400);
	m = await measure(A.page, 4000, () => A.page.evaluate(() => window.__tp.test.v1.physics.toggleSimulation()));
	const fallFrames = framesOf(m, ids.lamp);
	const tail = m.log.slice(-30);
	const tailDrawn = tail.filter((f) => f[ids.lamp]).length;
	h.check(fallFrames >= 5, `4. the falling body redraws the lamp while it moves (${fallFrames} frames)`);
	h.check(tailDrawn === 0, `4. at rest (sleep is off, it still jitters) the lamp is quiet: ${tailDrawn} of the last ${tail.length} frames`);
	await A.page.evaluate(() => window.__tp.test.v1.physics.stopSimulation?.());
	await A.page.waitForTimeout(800);

	// ---- 5. Play start / stop ------------------------------------------------------------------------------------
	m = await measure(A.page, 1500, () => A.page.locator('#play-button').click({ timeout: 10000 }).catch(() => A.page.evaluate(() => window.__tp.test.v1.isLocked.set(true))));
	h.check(framesOf(m, ids.lamp) >= 1, `5. Play start redraws the lamp (${framesOf(m, ids.lamp)})`);
	if (sun) h.check(framesOf(m, sun) >= 1, `5. Play start redraws the rig sun (${framesOf(m, sun)})`);
	h.check((await stats(A.page)).lastReason !== '', `5. the whole-world mark says why: "${(await stats(A.page)).lastReason}"`);
	m = await measure(A.page, 1500, () => h.leavePlay(A));
	h.check(framesOf(m, ids.lamp) >= 1, `5. Play stop redraws the lamp (${framesOf(m, ids.lamp)})`);

	// ---- 6. a level hop ------------------------------------------------------------------------------------------
	m = await measure(A.page, 3000, () =>
		A.page.evaluate(async () => {
			const s = window.__tp.test.v1;
			const payload = s.sessions.buildSessionPayload('shadow-updates hop');
			await s.sessions.requestLoadPayload(payload);
		})
	);
	const lamp2 = await A.page.evaluate(() => { let g; window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))(); return g.children.find((o) => o.isPointLight)?.uuid ?? null; });
	const hop = Object.values(m.per).reduce((a, p) => a + p.frames, 0);
	h.check(hop >= 1, `6. a level hop redraws the shadowed lights (${JSON.stringify(m.per)})`);
	h.check(lamp2 ? quietLamp(m, lamp2) : false, `6. then the lamp is quiet again${lamp2 && quietLamp(m, lamp2) ? '' : ' (why ' + whyOf(m) + ')'}`);
	await placeLamp(A.page, { lamp: lamp2 ?? ids.lamp, box: await A.page.evaluate(() => { let g; window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))(); return g.children.find((o) => o.isMesh)?.uuid; }) });
	const lampNow = lamp2 ?? ids.lamp;
	await A.page.waitForTimeout(600);

	// ---- 7. a quality change -------------------------------------------------------------------------------------
	m = await measure(A.page, 1200, () => A.page.evaluate(() => window.__tp.test.v1.lightParams.shadowQuality.set('medium')));
	h.check(framesOf(m, lampNow) >= 1, `7. Shadow detail High -> Medium redraws the lamp (${framesOf(m, lampNow)})`);
	h.check((await stats(A.page)).cubeBudget === 2, '7. Medium refreshes at most 2 cube lights a frame');

	// ---- 8. the moving case, round robin -------------------------------------------------------------------------
	const three = await A.page.evaluate(() => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const T = s.THREE;
		const out = [];
		for (let i = 0; i < 3; i++) {
			const l = new T.PointLight(0xffffff, 4, 10);
			l.castShadow = true;
			l.shadow.mapSize.set(256, 256);
			l.position.set(-1 + i, 3, 1);
			l.name = 'su-rr-' + i;
			g.add(l);
			out.push(l.uuid);
		}
		const box = g.children.find((o) => o.isMesh);
		window.__suMove = { on: true, box };
		const t0 = performance.now();
		const step = () => {
			if (!window.__suMove.on) return;
			box.position.x = Math.sin((performance.now() - t0) / 300);
			requestAnimationFrame(step);
		};
		requestAnimationFrame(step);
		return out;
	});
	await A.page.evaluate(() => window.__tp.test.v1.lightParams.shadowQuality.set('low'));
	await A.page.waitForTimeout(800);
	m = await measure(A.page, 3000);
	const cubes = [...three, lampNow];
	const perFrameMax = Math.max(...m.log.map((f) => cubes.filter((u) => f[u]).length));
	h.check(perFrameMax === 1, `8. Low: at most 1 cube light a frame while the box moves (max ${perFrameMax})`);
	// the longest gap between two refreshes of any one light, in frames
	let worstGap = 0;
	for (const u of cubes) {
		let last = -1;
		m.log.forEach((f, i) => {
			if (!f[u]) return;
			if (last >= 0) worstGap = Math.max(worstGap, i - last);
			last = i;
		});
		if (last < 0) worstGap = Infinity;
	}
	h.check(worstGap <= cubes.length + 1, `8. Low: every one of ${cubes.length} cube lights refreshes at least every ${cubes.length} frames (worst gap ${worstGap}; +1 for a frame boundary)`);
	await A.page.evaluate(() => window.__tp.test.v1.lightParams.shadowQuality.set('high'));
	await A.page.waitForTimeout(500);
	m = await measure(A.page, 1500);
	const allMoving = Math.min(...cubes.map((u) => framesOf(m, u)));
	h.check(allMoving >= m.frames * 0.8, `8. High (the top level): every cube light in range refreshes every frame (${allMoving}/${m.frames})`);
	await A.page.evaluate(() => (window.__suMove.on = false));
	await A.page.waitForTimeout(500);

	await h.finish(browser);
});
