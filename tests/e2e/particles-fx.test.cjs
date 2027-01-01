// 37-fx (R12): how particles are DRAWN — velocity-stretched sparks, per-particle trails, a
// ribbon through the emitter's path — and inherit velocity. Every mode is the same analytic
// simulation (particleShader.js simPos) sampled at a few ages, so the checks are: the right
// geometry per mode, no shader compile error, real pixels on screen, the emitter-velocity
// stamp, the burst-ribbon fallback and the VR cap. Screenshots land in FX_SHOTS (evidence).
//
// Counterfactuals (run by hand, recorded in the lane handover): uInherit forced to 0 →
// check 5 (inherit moves the cloud) fails; the ribbon seam test (older >= younger) removed →
// check 6 (no band across the emitter) fails.
const fs = require('fs');
const path = require('path');
const h = require('./helpers.cjs');

const SHOTS = process.env.FX_SHOTS || '';

const entriesOn = (page) => page.evaluate(() => window.__tp.test.v1.particleRuntime.particleEntries());

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	const glErrors = [];
	page.on('console', (msg) => {
		if (/WebGLProgram|THREE\.WebGLShader|ERROR: 0:/i.test(msg.text())) glErrors.push(msg.text());
	});

	// a box 4 m in front of the camera, at the camera's height
	const place = async () =>
		page.evaluate(() => {
			const s = window.__tp?.test.v1;
			let cam;
			s.globalCamera.subscribe((c) => (cam = c))();
			s.commandsHandler.sceneCommand('/create box');
			let group;
			s.objectsGroup.subscribe((g) => (group = g))();
			const box = group.children[group.children.length - 1];
			const fwd = cam.getWorldDirection(cam.position.clone());
			box.position.copy(cam.position).addScaledVector(fwd, 4);
			box.scale.setScalar(0.3);
			// grey, so the coloured-pixel metric sees particles and not the palette colour
			box.material?.color?.set?.('#7a7a7a');
			delete box.userData.physics;
			window.__fx = box;
			window.__fxUuid = box.uuid;
			window.__fxHome = box.position.clone();
			window.__fxRight = fwd.clone().cross(cam.up).normalize();
			return box.uuid;
		});
	const shot = async (name) => {
		if (!SHOTS) return;
		fs.mkdirSync(SHOTS, { recursive: true });
		await page.screenshot({ path: path.join(SHOTS, name) });
	};
	// sweep the box side to side (local only — the runtime reads the object's pose)
	const sweep = (on, speed = 2.5) =>
		page.evaluate(
			({ on, speed }) => {
				cancelAnimationFrame(window.__fxRaf);
				if (!on) {
					let group;
					window.__tp.test.v1.objectsGroup.subscribe((g) => (group = g))();
					(group?.getObjectByProperty('uuid', window.__fxUuid) ?? window.__fx).position.copy(window.__fxHome);
					return;
				}
				const t0 = performance.now();
				// by uuid every frame: the live object, whatever replaced the cached reference
				const live = () => {
					let group;
					window.__tp.test.v1.objectsGroup.subscribe((g) => (group = g))();
					return group?.getObjectByProperty('uuid', window.__fxUuid) ?? window.__fx;
				};
				const loop = () => {
					const t = (performance.now() - t0) / 1000;
					const box = live();
					box.position.copy(window.__fxHome).addScaledVector(window.__fxRight, Math.sin(t * speed) * 1.4);
					box.position.y = window.__fxHome.y + Math.sin(t * speed * 2) * 0.35;
					window.__fxRaf = requestAnimationFrame(loop);
				};
				loop();
			},
			{ on, speed }
		);
	// COLOURED pixels on the canvas: max channel - min channel > 60 and max > 110. The editor
	// background, grid and an unselected box are greys; the ribbon/trail presets are saturated
	// cyan-to-blue. (A brightness threshold missed a blue band and counted the selection outline.)
	const litPixels = () =>
		page.evaluate(async () => {
			const s = window.__tp?.test.v1;
			let renderer;
			s.globalRenderer.subscribe((r) => (renderer = r))();
			await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
			const c = document.createElement('canvas');
			c.width = 320;
			c.height = 180;
			const g = c.getContext('2d');
			g.drawImage(renderer.domElement, 0, 0, 320, 180);
			const d = g.getImageData(0, 0, 320, 180).data;
			let lit = 0;
			for (let i = 0; i < d.length; i += 4) {
				const hi = Math.max(d[i], d[i + 1], d[i + 2]);
				const lo = Math.min(d[i], d[i + 1], d[i + 2]);
				if (hi - lo > 60 && hi > 110) lit++;
			}
			return lit;
		});
	// no gizmo, no outline: both are coloured and would read as particles
	const deselect = () => page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject());

	const uuid = await place();
	const set = (cfg) =>
		page.evaluate(([u, c]) => window.__tp.test.v1.particleActions.updateObjectParticles(u, c), [uuid, cfg]);
	const preset = (key) => page.evaluate(([u, k]) => window.__tp.test.v1.particleActions.addParticlesPreset(u, k), [uuid, key]);

	// 1) Sparks is stretched along its motion now
	await preset('sparks');
	const sparks = await page.evaluate(() => window.__fx.userData.particles);
	h.check(sparks.render === 'stretch' && sparks.stretch > 0, `Sparks preset draws stretched quads (${sparks.render}, ${sparks.stretch} s)`);
	await h.eventually(() => entriesOn(page), (e) => e[0]?.render === 'stretch', 'runtime builds a stretch entry');
	const st = (await entriesOn(page))[0];
	h.check(st.verts === st.count * 4, `stretch = one quad per slot (${st.verts} verts / ${st.count})`);
	for (let i = 0; i < 6; i++) {
		await page.evaluate((u) => window.__tp.test.v1.particleActions.burstObjectParticles(u), uuid);
		await page.waitForTimeout(250);
		if (i === 1) await shot('01-sparks-stretched.png');
	}

	// 2) every mode builds its geometry and compiles
	const modes = [
		['points', (n) => n],
		['stretch', (n) => n * 4],
		['trails', (n) => n * 9 * 2],
		['ribbon', (n) => n * 4]
	];
	for (const [render, verts] of modes) {
		await set({ mode: 'continuous', render, trailSegments: 8, count: 60, space: 'world' });
		await h.eventually(
			() => entriesOn(page),
			(e) => e[0]?.render === render && e[0]?.verts === verts(60),
			`${render}: ${verts(60)} vertices for 60 particles`
		);
	}

	// 3) a ribbon on a burst emitter is drawn as trails (a burst has no birth order)
	await set({ mode: 'burst', render: 'ribbon' });
	await h.eventually(() => entriesOn(page), (e) => e[0]?.render === 'trails', 'burst + ribbon falls back to trails');

	// 4) the ribbon trail preset behind a moving object — pixels on screen
	await preset('trail');
	await deselect();
	await sweep(true);
	// wait on the band, not a timer: it GROWS after the sweep (2 px at 300 ms, 132-148 px at
	// 1.2 s on a loaded box), so one read at a fixed moment was a coin against the 150 bar
	let ribbonLit = 0;
	for (const t0 = Date.now(); Date.now() - t0 < 5000 && ribbonLit <= 150; ) {
		await page.waitForTimeout(250);
		ribbonLit = Math.max(ribbonLit, await litPixels());
	}
	h.check(ribbonLit > 150, `ribbon trail draws a band behind the moving box (${ribbonLit} lit px of 57600)`);
	await shot('02-ribbon-trail.png');
	const same = await page.evaluate(() => {
		let group;
		window.__tp.test.v1.objectsGroup.subscribe((g) => (group = g))();
		return group?.getObjectByProperty('uuid', window.__fxUuid) === window.__fx;
	});
	console.log(`(premise) the cached box is still the scene's object: ${same}`);
	const ent = (await entriesOn(page))[0];
	h.check(ent.render === 'ribbon' && Math.hypot(...ent.vel) > 0.3, `the emitter's velocity is tracked while it moves (|v| = ${Math.hypot(...ent.vel).toFixed(2)} m/s)`);

	// 5) inherit velocity: a still cloud vs one that keeps the box's motion. Same seed, same
	// clock — only uInherit differs, so the particles' screen spread is the measurement.
	const spread = () =>
		page.evaluate(async () => {
			const s = window.__tp?.test.v1;
			let renderer;
			s.globalRenderer.subscribe((r) => (renderer = r))();
			await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
			const c = document.createElement('canvas');
			c.width = 320;
			c.height = 180;
			const g = c.getContext('2d');
			g.drawImage(renderer.domElement, 0, 0, 320, 180);
			const d = g.getImageData(0, 0, 320, 180).data;
			let minX = 1e9;
			let maxX = -1;
			for (let y = 0; y < 180; y++)
				for (let x = 0; x < 320; x++) {
					const i = (y * 320 + x) * 4;
					if (d[i] + d[i + 1] + d[i + 2] > 600) {
						minX = Math.min(minX, x);
						maxX = Math.max(maxX, x);
					}
				}
			return maxX < 0 ? 0 : maxX - minX;
		});
	await preset('wisps');
	await set({ render: 'points', inherit: 0, count: 200, lifetime: 2.5, speed: 0.1, drag: 0, turbulence: 0, gravity: 0, sizeStart: 0.06, sizeEnd: 0.06, colorStart: '#ffffff', colorEnd: '#ffffff' });
	// the box sweeps with a ~2.5 s period, so ONE read lands on whatever phase the clock
	// gives it (201 vs 158 px under load). Take the WIDEST spread over a whole period for
	// each setting: both runs then see the sweep at its full width, and only inherit differs.
	const widest = async () => {
		const reads = [];
		for (const t0 = Date.now(); Date.now() - t0 < 2800; ) {
			reads.push(await spread());
			await page.waitForTimeout(200);
		}
		console.log(`(premise) ${reads.length} spread reads: ${reads.join(' ')}`);
		return Math.max(...reads);
	};
	await page.waitForTimeout(2600);
	const still = await widest();
	await set({ inherit: 1 });
	await page.waitForTimeout(2600);
	const carried = await widest();
	await shot('03-inherit-velocity.png');
	h.check(carried > still * 1.15, `inherit 1 carries the particles on past the sweep (x-spread ${still} → ${carried} px)`);
	await set({ render: 'trails', inherit: 0.3, trail: 0.6, colorStart: '#e9d7ff', colorEnd: '#8a5cff', count: 40, speed: 0.6, turbulence: 0.9 });
	await page.waitForTimeout(1500);
	await shot('04-wisps-trails.png');

	// 6) the ribbon never draws a band across the seam (where a slot is reborn at the head):
	// a STILL emitter with speed 0 has every slot at one point — a ribbon of zero area
	await sweep(false);
	await preset('trail');
	await deselect();
	await page.waitForTimeout(1500); // every slot reborn at the still position
	const stillRibbon = await litPixels();
	h.check(stillRibbon < 60, `a still ribbon collapses to nothing (${stillRibbon} lit px)`);

	// 7) the VR cap trims the strip modes by whole particles
	await set({ render: 'trails', mode: 'continuous', count: 400, trailSegments: 8 });
	await page.evaluate(() => window.__tp.test.v1.isVRMode.set(true));
	await h.eventually(
		() => entriesOn(page),
		(e) => e[0]?.drawRange === 200 * 8 * 6,
		'VR caps a trail emitter at 200 particles (drawRange in indices)'
	);
	await page.evaluate(() => window.__tp.test.v1.isVRMode.set(false));

	// 8) inherit/stretch/trail ride the replicated config like every other field
	const sent = await page.evaluate((u) => {
		const captured = [];
		let peer;
		window.__tp.test.v1.peers.subscribe((p) => (peer = p))();
		peer.send = (m) => captured.push(m);
		window.__tp.test.v1.particleActions.updateObjectParticles(u, { inherit: 0.7, render: 'stretch', stretch: 0.08 });
		delete peer.send;
		return captured.find((m) => m.parameter === 'particles')?.particles ?? null;
	}, uuid);
	h.check(sent?.inherit === 0.7 && sent?.render === 'stretch' && sent?.stretch === 0.08, 'render / stretch / inherit replicate with the config');

	// 9) the Inspector rows (38 kit: PropRow + Segmented) drive the same config, real clicks
	await set({ render: 'points', space: 'world', mode: 'continuous' });
	await page.evaluate((u) => window.__tp.test.v1.objectActions.applySelectionSet([u], true), uuid);
	const seg = page.locator('#particles-render');
	await seg.waitFor({ state: 'visible', timeout: 10000 });
	await seg.scrollIntoViewIfNeeded();
	h.check((await seg.locator('[role="radio"]').count()) === 4, 'Inspector: "Draw as" is a 4-way Segmented (kit)');
	const clipped = await seg.evaluate((el) => [...el.querySelectorAll('[role="radio"]')]
		.filter((b) => b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().right > el.getBoundingClientRect().right + 1)
		.map((b) => b.textContent.trim()));
	h.check(clipped.length === 0, `every "Draw as" label fits its button (clipped: ${clipped.join(', ') || 'none'})`);
	await seg.getByRole('radio', { name: 'Trails' }).click();
	await h.eventually(
		() => page.evaluate(() => window.__fx.userData.particles?.render),
		(r) => r === 'trails',
		'clicking Trails sets render: trails (replicated config path)'
	);
	h.check(await page.locator('text=Trail length').first().isVisible(), 'Trails shows its Trail length row');
	h.check(await page.locator('text=Inherit velocity').first().isVisible(), 'World space shows the Inherit velocity row');
	for (const theme of ['dark', 'light']) {
		await page.evaluate((t) => window.__tp.test.v1.themes.theme.set(t), theme);
		await page.waitForTimeout(400);
		if (SHOTS) await seg.locator('xpath=ancestor::*[contains(concat(" ",@class," ")," pm ")][1]').screenshot({ path: path.join(SHOTS, `05-inspector-${theme}.png`) });
	}
	await page.evaluate(() => window.__tp.test.v1.themes.theme.set('dark'));

	// 2.11.1) rain at the lens: 0.35 m in front of the eye a 2.5 cm drop was a white bar across the picture
	const atLens = async (ground, away) => {
		await page.evaluate(
			({ away }) => {
				const s = window.__tp.test.v1;
				let cam;
				s.globalCamera.subscribe((c) => (cam = c))();
				let group;
				s.objectsGroup.subscribe((g) => (group = g))();
				const box = group.getObjectByProperty('uuid', window.__fxUuid);
				const fwd = cam.getWorldDirection(cam.position.clone());
				box.position.copy(cam.position).addScaledVector(fwd, away);
				box.position.y += away + 0.6; // the emitter itself is out of the picture
				box.updateMatrixWorld(true);
			},
			{ away }
		);
		await set({ ...(await page.evaluate(() => window.__tp.test.v1.particlePresets.particlePreset('rain'))), count: 300, area: [0.02, 0.02], angle: 0, wind: [0, 0, 0], windFollow: 0, colorStart: '#ff2020', colorEnd: '#ff2020', opacity: 1, ground, fall: 30 });
		await page.waitForTimeout(1600);
		let most = 0;
		for (let i = 0; i < 6; i++) most = Math.max(most, await litPixels());
		return most;
	};
	await deselect();
	const sparksAtLens = await atLens('none', 0.35);
	h.check(sparksAtLens > 300, `premise: the same drops with no ground to land on are drawn at 0.35 m (${sparksAtLens} lit px)`);
	const rainAtLens = await atLens('splash', 0.35);
	h.check(rainAtLens === 0, `rain 0.35 m from the eye is not drawn (${rainAtLens} lit px)`);
	const rainAway = await atLens('splash', 3);
	h.check(rainAway > 20, `rain 3 m from the eye is drawn (${rainAway} lit px)`);

	h.check(glErrors.length === 0, `no shader compile errors (${glErrors.slice(0, 2).join(' | ')})`);
	await h.finish(browser, [A]);
});
