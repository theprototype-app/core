// 107b-int-3 (claude:9's row): PLAY HERE FROM ABOVE WHERE THE WALKABLE FLOOR IS NOT THE GROUND PLANE, in a grounded
// scene (no flying). Two worlds, two walks, a fresh page each; every number is v1.88.1's, measured A/B on 1 Dec 2026:
//   (a) a slab floor (top 2 m) under a roof (top 6 m)      (b) a terrain hill (top 3 m)
//   BUILT-IN WALK (the grounded pin): the eye is at the scene's eye height (1.70) from the first frame, in both
//     worlds: x, z and the facing come from the view, the height is the scene's. That is UNDER the slab and INSIDE
//     the hill, as it always was: the built-in walk knows no floor but y 0 until a world runs. (Roof or under it is
//     an owner question; this row only keeps a release from moving the start by accident, as walls-load-hold did.)
//   WALK CHARACTER CONTROLLER: it owns its height, so Play here keeps the surface rule: the start is the first
//     surface under the eye (roof 7.70, hill 4.70). What happens next is the walker's own (a world, or the plane)
//     and is reported, not judged, except that nobody leaves the world.
//   BUILT-IN WALK WITH A SIMULATION ALREADY RUNNING at the press (slab world, static slabs): 1.70 too, on v1.88.1 and now.
// Section 1c of play-here.test.cjs (called from there; PH_CASES / PH_MODES narrow it).
const h = require('../helpers.cjs');
const store = (name) => `(() => { let v; window.__tp.test.v1.${name}.subscribe((x) => (v = x))(); return v; })()`;
const state = (page) =>
	page.evaluate(() => {
		const s = window.__tp?.test.v1;
		const get = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		const pc = get(s.playerCam);
		const w = s.charController?.walkerState ? get(s.charController.walkerState) : null;
		const rt = s.physics?.physicsRuntime?.();
		return { y: pc.getWorldPosition(new s.THREE.Vector3()).y, x: pc.getWorldPosition(new s.THREE.Vector3()).x, src: w?.source ?? null, world: !!rt, locked: get(s.isLocked) };
	});
const aim = (page, pos, target) =>
	page.evaluate(({ pos, target }) => {
		const s = window.__tp?.test.v1;
		const get = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		const cam = get(s.editorCam), oc = get(s.orbitControls);
		oc.target.set(...target); cam.position.set(...pos); cam.lookAt(...target); oc.update(); cam.updateMatrixWorld(true);
	}, { pos, target });
const near = (a, b, tol = 0.05) => Math.abs(a - b) <= tol;
const waitLocked = async (page, want) => { for (let i = 0; i < 60; i++) { if ((await page.evaluate(store('isLocked'))) === want) return true; await page.waitForTimeout(100); } return false; };

/** @param {any} browser the suite's browser: every row opens (and closes) a page of its own */
module.exports = async function playHereFloors(browser) {
	for (const kase of (process.env.PH_CASES || 'slab,hill').split(',')) for (const pageMode of (process.env.PH_MODES || (kase === 'slab' ? 'pin,walk,pinsim' : 'pin,walk')).split(',')) {
		const A = await h.setupPage(browser, 'A-' + kase + '-' + pageMode, { context: { viewport: { width: 1440, height: 900 } } });
		const P = A.page;
		const info = await P.evaluate(async (kase) => {
			const s = window.__tp?.test.v1;
			const get = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
			const cmd = (c) => s.commandsHandler.sceneCommand(c);
			const last = () => get(s.objectsGroup).children.at(-1);
			const slab = (x, z, top, size, name) => { cmd('/create box'); const b = last(); b.name = name; b.scale.set(size, 0.4, size); b.position.set(x, 0, z); b.updateMatrixWorld(true); const bb = new s.THREE.Box3().setFromObject(b); b.position.y += top - bb.max.y; b.updateMatrixWorld(true); return new s.THREE.Box3().setFromObject(b).max.y; };
			let out;
			if (kase === 'slab') {
				const floor = slab(40, -32, 2, 12, 'Floor');
				const roof = slab(40, -32, 6, 12, 'Roof');
				out = { at: [40, -32], walkable: floor, roof };
			} else {
				cmd('/create Terrain 24 48');
				await new Promise((r) => setTimeout(r, 500));
				const t = last(); t.updateMatrixWorld(true);
				const g = t.geometry, p = g.attributes.position, v = new s.THREE.Vector3();
				const cx = 4, cz = -4, R = 5, H = 3;
				for (let i = 0; i < p.count; i++) {
					v.fromBufferAttribute(p, i); t.localToWorld(v);
					const d = Math.hypot(v.x - cx, v.z - cz);
					if (d < R) { v.y += H * 0.5 * (1 + Math.cos((Math.PI * d) / R)); t.worldToLocal(v); p.setXYZ(i, v.x, v.y, v.z); }
				}
				p.needsUpdate = true; g.computeVertexNormals(); g.computeBoundingBox(); g.computeBoundingSphere();
				if (g.boundsTree) { g.disposeBoundsTree?.(); g.boundsTree = undefined; }
				t.updateMatrixWorld(true);
				const top = new s.THREE.Box3().setFromObject(t).max.y;
				out = { at: [cx, cz], walkable: top, roof: null, type: t.type + '/' + (t.userData?.kind ?? t.userData?.type ?? '') };
			}
			// the dynamic body of the simulation row, far away (dynamic only there)
			cmd('/create box'); const d = last(); d.name = 'Crate'; d.position.set(-30, 0.5, 30); d.updateMatrixWorld(true); out.crate = d.uuid;
			return out;
		}, kase);
		console.log(`\n--- ${kase} / ${pageMode} ${JSON.stringify({ walkable: info.walkable, roof: info.roof })}`);
		const [x, z] = info.at;
		for (const mode of [pageMode === 'pinsim' ? 'pin' : pageMode]) for (const sim of [pageMode === 'pinsim' ? 'sim' : 'nosim']) {
			await P.evaluate(({ mode, sim, crate }) => {
				const s = window.__tp.test.v1;
				s.scenePhysics.setScenePhysics({ play: { locomotion: { fly: false } } });
				s.setActiveGraph(s.SCENE_GRAPH);
				s.flowNodes.set(mode === 'walk' ? [{ id: 'cc', type: 'charcontroller', position: { x: 0, y: 0 }, data: { type: 'charcontroller', mode: 'walk', speed: 0.05, jumpHeight: 1, eyeHeight: 1.7, gravity: true }, class: 'w-[150px]' }] : []);
				s.flowEdges.set([]);
				let g; s.objectsGroup.subscribe((v) => (g = v))();
				const c = g.children.find((o) => o.uuid === crate);
				if (sim === 'sim') {
					c.userData.physics = { mode: 'dynamic', mass: 1 };
					// the slabs stay where they are while the world runs (a default box would fall with it)
					for (const o of g.children) if (o.name === 'Floor' || o.name === 'Roof') o.userData.physics = { mode: 'static' };
				}
			}, { mode, sim, crate: info.crate });
			await P.waitForTimeout(600);
			let simRan = false;
			if (sim === 'sim') {
				await P.evaluate(() => window.__tp.test.v1.physics.toggleSimulation());
				for (let i = 0; i < 300 && !simRan; i++) {
					simRan = await P.evaluate(() => !!window.__tp.test.v1.physics.physicsRuntime?.());
					if (!simRan) await P.waitForTimeout(100);
				}
				await P.waitForTimeout(1500); // the world has stepped
				h.check(simRan, `1c premise: a simulation runs before the press`);
			}
			await aim(P, [x, 14, z], [x - 10, 0, z - 10]);
			const resolved = await P.evaluate(() => window.__tp.test.v1.playHere.resolvePlayHere());
			await P.mouse.move(700, 450);
			await P.keyboard.press('Control+Shift+Enter');
			const ok = await waitLocked(P, true);
			const t0 = Date.now(); const samples = []; const ys = []; const xs = [];
			for (const at of [0, 400, 1500, 3000, 6000]) { await P.waitForTimeout(Math.max(0, at - (Date.now() - t0))); const st = await state(P); ys.push(st.y); xs.push(st.x); samples.push(`${(at / 1000).toFixed(1)}s y=${st.y.toFixed(2)}${Math.abs(st.x - x) > 0.5 ? ' x=' + st.x.toFixed(1) : ''} ${st.src ?? '-'}${st.world ? ' W' : ''}`); }
			console.log(`   REPORT ${kase} ${mode} | resolved ${resolved?.source} feet ${resolved?.position?.[1]?.toFixed(2)} | ${samples.join(' | ')} | walkable ${info.walkable.toFixed(2)}`);
			const label = `1c ${kase === 'slab' ? 'a slab floor under a roof' : 'a terrain hill'}, ${mode === 'pin' ? 'the built-in walk' : 'a walk Character Controller'}${sim === 'sim' ? ', a simulation already running' : ''}`;
			const surface = kase === 'slab' ? info.roof : info.walkable;
			h.check(ok, `${label}: Play here enters Play`);
			if (mode === 'pin') {
				h.check(resolved?.source === 'ground' && near(resolved.position[1], 0), `${label}: the resolver starts on the scene floor (${resolved?.source} ${resolved?.position?.[1]?.toFixed(2)})`);
				h.check(ys.every((y) => near(y, 1.7)), `${label}: the eye is at the scene's eye height from the first frame, as on v1.88.1 (${ys.map((y) => y.toFixed(2)).join(' ')})`);
			} else {
				h.check(resolved?.source === 'surface' && near(resolved.position[1], surface), `${label}: the resolver starts on the surface under the eye (${resolved?.source} ${resolved?.position?.[1]?.toFixed(2)} vs ${surface.toFixed(2)})`);
				// the first reading after the lock, not a fixed time: with no world coming the walker's wait ends within a
				// frame on a fast machine and it falls on the plane tier (0.4 s later it is 0.8 m down, measured on the pc slot)
				h.check(ys[0] <= surface + 1.75 && ys[0] >= surface + 1.7 - 0.3, `${label}: the walker starts there, as on v1.88.1 (first reading ${ys[0].toFixed(2)} vs ${(surface + 1.7).toFixed(2)})`);
				h.check(ys.every((y) => y > 1.6), `${label}: nobody falls out of the world (${ys.map((y) => y.toFixed(2)).join(' ')})`);
			}
			h.check(xs.every((v) => Math.abs(v - x) < 0.5), `${label}: the player stays under the camera (x ${xs.map((v) => v.toFixed(1)).join(' ')})`);
			await h.leavePlay(A);
			await P.waitForTimeout(800);
			// a simulation left running would change the next row
			await P.evaluate(() => { const s = window.__tp.test.v1; try { s.physics?.stopSimulation?.(); } catch {} }).catch(() => {});
			await P.waitForTimeout(400);
		}
		await A.ctx.close().catch(() => {});
	}
};
