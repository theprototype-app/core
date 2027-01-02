#!/usr/bin/env node
// mac-shadow-cubes — THE SHADOW PROBE: what a scene's shadow maps cost per display frame, read the way the 98-int
// Tavern card read it (every render() pass of a frame summed, time inside renderer.render() as the CPU number).
//
//   APP_URL=https://localhost:7640/ node scripts/perf-shadows.cjs --scene <file.tpscene> \
//        [--seconds 5] [--modes edit,play,walk] [--out <dir>] [--label run] [--shot] [--move] [--walk <m/s>]
//        [--level <basic|soft|far>]
//
// Per mode, on a FRESH page: load the .tpscene through the Templates path (importSessionZip + requestLoadSession),
// wait for kit pieces to refill, optionally press Play, settle, then record SECONDS of frames:
//   renders  render() calls per frame            calls      draw calls per frame (the shadow passes included)
//   shadowCalls  draw calls inside shadowMap.render  maps / faces  shadow maps / cube faces + cascades three drew
//   cpuMs    time inside renderer.render() per frame (mean, median, p95)
// It counts what three draws, not what the app says it draws, so a v1.88.0 tree and a branch read the same way.
// --move swings one shadow-casting mesh near the first shadowed point light for the whole window (the moving case).
// Mode `walk` (mac-sun-creep) is Play holding W for the whole window at --walk m/s (default 0.5, a slow walk; set
// through Move speed, which the controls read per 60 Hz frame). --level sets the scene's Shadow quality first.
// Every row says how far the camera moved in the window (camMoved, m) and how much of that was height (camDy, m).
// --shot writes <out>/<label>-<slug>-<mode>.png (the canvas) after the window, for a static-frame pixel diff.
const path = require('path');
const fs = require('fs');
// the helpers of the tree it is run FROM (cwd), so the same script measures a v1.88.0 tree and a branch alike
const h = require(fs.existsSync(path.resolve('tests/e2e/helpers.cjs')) ? path.resolve('tests/e2e/helpers.cjs') : '../tests/e2e/helpers.cjs');

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
	const i = argv.indexOf('--' + name);
	return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const SCENE = arg('scene', null);
const SECONDS = Number(arg('seconds', '5'));
const MODES = arg('modes', 'edit,play').split(',').filter(Boolean);
const OUT = arg('out', path.resolve('test-results/perf-shadows'));
const LABEL = arg('label', 'run');
const SHOT = argv.includes('--shot');
const MOVE = argv.includes('--move');
const WALK = Number(arg('walk', '0.5')) || 0.5;
const LEVEL = arg('level', null);

function startRecorder() {
	const s = window.__tp?.test.v1;
	let r;
	s.globalRenderer.subscribe((v) => (r = v))();
	const sm = r.shadowMap;
	const rec = { frames: 0, renders: 0, calls: 0, shadowCalls: 0, maps: 0, faces: 0, curMs: 0, ms: [], on: true };
	const camAt = () => {
		let cam;
		s.globalCamera.subscribe((v) => (cam = v))();
		cam.updateWorldMatrix(true, false);
		const e = cam.matrixWorld.elements;
		return [e[12], e[13], e[14]];
	};
	const cam0 = camAt();
	const inner = r.render;
	const smInner = sm.render;
	// what three DRAWS, read from the render targets it binds inside the shadow pass (a cube face each, one 2D
	// target per spot / directional / sun light): independent of who decided which lights draw
	const setTarget = r.setRenderTarget;
	let current = null;
	r.setRenderTarget = function (target, face, mip) {
		if (current && target) {
			const l = current.find((x) => x.shadow?.map === target);
			if (l) {
				if (!current.drawnSet.has(l)) {
					current.drawnSet.add(l);
					rec.maps++;
					if (!l.isPointLight) rec.faces += l.shadow.getViewportCount ? l.shadow.getViewportCount() : 1;
				}
				if (l.isPointLight) rec.faces++;
			}
		}
		return setTarget.call(this, target, face, mip);
	};
	sm.render = function (lights, scene, camera) {
		const i = r.info.render;
		const before = i.calls;
		current = rec.on ? Object.assign([...lights], { drawnSet: new Set() }) : null;
		try {
			return smInner.call(this, lights, scene, camera);
		} finally {
			current = null;
			if (rec.on) rec.shadowCalls += Math.max(0, i.calls - before);
		}
	};
	r.render = function (...a) {
		const t0 = performance.now();
		const out = inner.apply(this, a);
		if (rec.on) {
			rec.curMs += performance.now() - t0;
			rec.renders++;
			rec.calls += this.info?.render?.calls ?? 0;
		}
		return out;
	};
	const tick = () => {
		if (!rec.on) return;
		rec.frames++;
		rec.ms.push(rec.curMs);
		rec.curMs = 0;
		requestAnimationFrame(tick);
	};
	requestAnimationFrame(tick);
	rec.stop = () => {
		rec.on = false;
		r.render = inner;
		sm.render = smInner;
		r.setRenderTarget = setTarget;
		const n = rec.frames || 1;
		const ms = rec.ms.slice(1).sort((x, y) => x - y);
		const q = (p) => (ms.length ? +ms[Math.min(ms.length - 1, Math.floor(p * ms.length))].toFixed(3) : null);
		const per = (v) => Math.round((v / n) * 10) / 10;
		const cam1 = camAt();
		return {
			camMoved: +Math.hypot(cam1[0] - cam0[0], cam1[1] - cam0[1], cam1[2] - cam0[2]).toFixed(4),
			camDy: +(cam1[1] - cam0[1]).toFixed(5),
			frames: rec.frames,
			renders: per(rec.renders),
			calls: per(rec.calls),
			shadowCalls: per(rec.shadowCalls),
			maps: per(rec.maps),
			faces: per(rec.faces),
			cpuMean: ms.length ? +(ms.reduce((x, y) => x + y, 0) / ms.length).toFixed(3) : null,
			cpuMedian: q(0.5),
			cpuP95: q(0.95),
			appShadowMaps: s.shadowUpdates?.shadowUpdateStats?.().drawnLastFrame ?? null
		};
	};
	window.__shadowRec = rec;
}

/** the shadowed lights in the scene, by type @returns {any} */
function lightInventory() {
	const s = window.__tp?.test.v1;
	let scene;
	s.globalScene.subscribe((v) => (scene = v))();
	const out = { point: 0, spot: 0, directional: 0, sun: 0, unshadowed: 0, casters: 0, skinned: 0 };
	scene.traverse((o) => {
		if (o.isLight && !o.isAmbientLight && !o.isHemisphereLight) {
			if (!o.castShadow || !o.shadow) out.unshadowed++;
			else if (o.isSunLight) out.sun++;
			else if (o.isPointLight) out.point++;
			else if (o.isSpotLight) out.spot++;
			else if (o.isDirectionalLight) out.directional++;
		}
		if ((o.isMesh || o.isLine || o.isPoints) && o.castShadow) out.casters++;
		if (o.isSkinnedMesh) out.skinned++;
	});
	return out;
}

/** swing one caster near the first shadowed point light (the moving case) */
function startMover() {
	const s = window.__tp?.test.v1;
	let scene;
	s.globalScene.subscribe((v) => (scene = v))();
	const THREE = s.THREE;
	let light = null;
	scene.traverse((o) => {
		if (!light && o.isPointLight && o.castShadow) light = o;
	});
	// no shadowed point light (the Tavern of the scenes pin has none): swing it under the first shadowed light
	if (!light)
		scene.traverse((o) => {
			if (!light && o.isLight && o.castShadow) light = o;
		});
	if (!light) return 'no shadowed light';
	const p = light.isPointLight || light.isSpotLight ? new THREE.Vector3().setFromMatrixPosition(light.matrixWorld) : new THREE.Vector3(0, 1.8, 0);
	const m = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), new THREE.MeshStandardMaterial({ color: 0xff00ff }));
	m.name = 'perf-shadows-mover';
	m.castShadow = true;
	scene.add(m);
	const t0 = performance.now();
	const step = () => {
		if (!m.parent) return;
		const t = (performance.now() - t0) / 1000;
		m.position.set(p.x + Math.cos(t * 2) * 1.2, p.y - 0.8, p.z + Math.sin(t * 2) * 1.2);
		requestAnimationFrame(step);
	};
	requestAnimationFrame(step);
	window.__shadowMover = m;
	return 'moving near ' + (light.name || light.uuid);
}

async function probe(browser, bytes, slug, mode) {
	const peer = await h.setupPage(browser, LABEL + '-' + mode, { context: { viewport: { width: 1280, height: 720 } } });
	const page = peer.page;
	const out = { slug, mode };
	try {
		await page.evaluate(async (arr) => {
			const s = window.__tp?.test.v1;
			const payload = await s.sessions.importSessionZip(new Uint8Array(arr).buffer);
			if (payload) await s.sessions.requestLoadSession(payload.id);
		}, Array.from(bytes));
		await page.waitForTimeout(1500);
		await page.evaluate(() => window.__tp.test.v1.packRefs?.packRefsSettled?.());
		await page.waitForTimeout(2500);
		if (mode === 'play' || mode === 'walk') {
			await page.locator('#play-button').click({ timeout: 10000 }).catch(() => page.evaluate(() => window.__tp.test.v1.isLocked.set(true)));
			await page.waitForTimeout(2500);
		}
		out.adapter = await page.evaluate(() => {
			let r;
			window.__tp.test.v1.globalRenderer.subscribe((v) => (r = v))();
			const gl = r.getContext();
			const ext = gl.getExtension('WEBGL_debug_renderer_info');
			return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
		});
		if (LEVEL) {
			await page.evaluate((l) => window.__tp.test.v1.environment.setSceneShadowLevel(l), LEVEL);
			await page.waitForTimeout(1500);
			out.level = LEVEL;
		}
		out.lights = await page.evaluate(lightInventory);
		if (MOVE) out.mover = await page.evaluate(startMover);
		if (mode === 'walk') {
			out.walk = WALK;
			await page.evaluate((v) => window.__tp.test.v1.charController.setPlayMoveSpeed(v / 60), WALK);
			await page.keyboard.down('KeyW');
		}
		await page.waitForTimeout(800);
		await page.evaluate(startRecorder);
		await page.waitForTimeout(SECONDS * 1000);
		Object.assign(out, await page.evaluate(() => window.__shadowRec.stop()));
		if (mode === 'walk') await page.keyboard.up('KeyW');
		if (SHOT) {
			fs.mkdirSync(OUT, { recursive: true });
			const file = path.join(OUT, `${LABEL}-${slug}-${mode}${MOVE ? '-move' : ''}.png`);
			fs.writeFileSync(file, await h.grabFrame(peer));
			out.shot = file;
		}
		out.pageErrors = h.pageErrors ? h.pageErrors(peer).length : 0;
	} catch (e) {
		out.error = String(e?.message ?? e).split('\n')[0];
	} finally {
		await page.context().close().catch(() => {});
	}
	return out;
}

h.run(async () => {
	if (!SCENE) throw new Error('--scene <file.tpscene> is required');
	const bytes = fs.readFileSync(SCENE);
	const slug = path.basename(path.dirname(path.resolve(SCENE)));
	const browser = await h.launch({ args: h.GPU_ARGS });
	const rows = [];
	for (const mode of MODES) {
		const row = await probe(browser, bytes, slug, mode);
		rows.push(row);
		console.log('PERF-SHADOWS ' + JSON.stringify({ label: LABEL, ...row }));
	}
	fs.mkdirSync(OUT, { recursive: true });
	fs.writeFileSync(path.join(OUT, `${LABEL}-${slug}${MOVE ? '-move' : ''}${LEVEL ? '-' + LEVEL : ''}.json`), JSON.stringify(rows, null, 2));
	await h.finish(browser);
});
