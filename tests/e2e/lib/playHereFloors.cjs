// play-start-choice (owner design, 2 Dec 2026; closes card play-here-knows-the-floor): THE START FROM THE EDITOR VIEW, in a
// walk (a grounded scene's built-in walk, or a walk Character Controller), by this device's "Play starts from":
//   WHERE I AM   (here) the feet on the first surface straight under the camera: above a roof = the roof;
//   WHERE I LOOK (look) the surface under the centre of the view: the roof you look at, the floor seen through a door,
//                a steep wall's foot on the camera's side (never inside it), never a ceiling; no hit = where I am.
// Then the walk HOLDS that floor (no world: the round follows the mesh floor under the player; with a world the world
// does). "here" rows press an ORDINARY Play (Ctrl+Enter) with the preference set and no start point in the scene;
// "look" rows press Play here (Ctrl+Shift+Enter = the non-pawn choice last picked).
// This section was REWRITTEN on purpose: until 1.89.1 it pinned v1.88.1's numbers (a release pin: the built-in walk
// started on the scene floor under a slab and inside a hill). Worlds, a fresh page each:
//   slab  here: a slab (top 2 m) under the camera            roof   here: a floor slab (2 m) under a roof (6 m): the roof
//   hill  here: a terrain hill (top ~3 m) under the camera   rooflook look: the same roof, seen from the side
//   door  look: a room (floor 0.5 m, roof 4 m, a door) seen from outside through the door: the floor
//   wall  look: a wall 6 m high seen side on (the foot, outside it)
//   room  look: inside a room (floor 0.5 m, ceiling 3.4 m): looking down, then up at the ceiling (never the ceiling)
// Section 1c of play-here.test.cjs (called from there; PH_CASES / PH_MODES narrow it).
const h = require('../helpers.cjs');
const store = (name) => `(() => { let v; window.__tp.test.v1.${name}.subscribe((x) => (v = x))(); return v; })()`;
const state = (page) =>
	page.evaluate(() => {
		const s = window.__tp?.test.v1;
		const get = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		const pc = get(s.playerCam);
		const w = s.charController?.walkerState ? get(s.charController.walkerState) : null;
		const p = pc.getWorldPosition(new s.THREE.Vector3());
		return { y: p.y, x: p.x, z: p.z, src: w?.source ?? null, world: !!s.physics?.physicsRuntime?.(), locked: get(s.isLocked) };
	});
const aim = (page, pos, target) =>
	page.evaluate(({ pos, target }) => {
		const s = window.__tp?.test.v1;
		const get = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		const cam = get(s.editorCam), oc = get(s.orbitControls);
		oc.target.set(...target); cam.position.set(...pos); cam.lookAt(...target); oc.update(); cam.updateMatrixWorld(true);
	}, { pos, target });
const near = (a, b, tol = 0.06) => Math.abs(a - b) <= tol;
const waitLocked = async (page, want) => { for (let i = 0; i < 60; i++) { if ((await page.evaluate(store('isLocked'))) === want) return true; await page.waitForTimeout(100); } return false; };
const MODES = { slab: 'pin,walk,pinsim', roof: 'pin,walk', rooflook: 'pin,walk', door: 'pin,walk', hill: 'pin,walk', wall: 'pin,walk', room: 'pin,walk' };
const CHOICE = { slab: 'here', roof: 'here', hill: 'here', rooflook: 'look', door: 'look', wall: 'look', room: 'look' };

/** each world: what to build, where the camera looks, and what the start must be */
async function build(P, kase) {
	return P.evaluate(async (kase) => {
		const s = window.__tp?.test.v1;
		const get = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		const cmd = (c) => s.commandsHandler.sceneCommand(c);
		const last = () => get(s.objectsGroup).children.at(-1);
		/** a box with its world bounds at [x0..x1, y0..y1, z0..z1] */
		const block = (name, x0, x1, y0, y1, z0, z1) => {
			cmd('/create box'); const b = last(); b.name = name;
			b.position.set(0, 0, 0); b.scale.set(1, 1, 1); b.updateMatrixWorld(true);
			const bb = new s.THREE.Box3().setFromObject(b), size = bb.getSize(new s.THREE.Vector3());
			b.scale.set((x1 - x0) / size.x, (y1 - y0) / size.y, (z1 - z0) / size.z); b.updateMatrixWorld(true);
			const c = new s.THREE.Box3().setFromObject(b).getCenter(new s.THREE.Vector3());
			b.position.set((x0 + x1) / 2 - c.x, (y0 + y1) / 2 - c.y, (z0 + z1) / 2 - c.z); b.updateMatrixWorld(true);
			return b;
		};
		const slab = (name, top, thick = 0.4) => block(name, 34, 46, top - thick, top, -38, -26);
		let out;
		if (kase === 'slab') {
			slab('Floor', 2);
			out = { eye: [40, 14, -32], look: [40, 2, -33], feet: 2, at: [40, -32] };
		} else if (kase === 'roof') {
			slab('Floor', 2); slab('Roof', 6);
			out = { eye: [40, 14, -32], look: [40, 6, -33], feet: 6, at: [40, -32], not: 2 };
		} else if (kase === 'rooflook') {
			slab('Floor', 2); slab('Roof', 6);
			out = { eye: [40, 14, -20], look: [40, 6, -32], feet: 6, at: [40, -32], not: 2 };
		} else if (kase === 'door') {
			slab('Floor', 0.5); slab('Roof', 4);
			block('Wall L', 34, 38.5, 0.5, 3.6, -26.4, -26); block('Wall R', 41.5, 46, 0.5, 3.6, -26.4, -26);
			out = { eye: [40, 2.2, -14], look: [40, 0.5, -32], feet: 0.5, at: [40, -32], not: 4 };
		} else if (kase === 'wall') {
			block('Wall', 39.75, 40.25, 0, 6, -36, -28);
			out = { eye: [30, 2, -32], look: [40, 2, -32], feet: 0, foot: { maxX: 39.75 - 0.3, z: -32 } };
		} else if (kase === 'room') {
			slab('Floor', 0.5); slab('Ceiling', 3.4);
			out = { eye: [40, 2.5, -28], look: [40, 0.5, -34], feet: 0.5, at: [40, -34], up: [40, 3, -34], not: 3.4 };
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
			out = { eye: [cx, 14, cz], look: [cx, H, cz - 1], feet: null, hillTop: top, at: [cx, cz], tolAt: 0.3 };
		}
		// the dynamic body of the simulation row, far away (dynamic only there)
		cmd('/create box'); const d = last(); d.name = 'Crate'; d.position.set(-30, 0.5, 30); d.updateMatrixWorld(true); out.crate = d.uuid;
		return out;
	}, kase);
}

/** @param {any} browser the suite's browser: every row opens (and closes) a page of its own */
module.exports = async function playHereFloors(browser) {
	for (const kase of (process.env.PH_CASES || 'slab,roof,rooflook,door,hill,wall,room').split(',')) for (const pageMode of (process.env.PH_MODES || MODES[kase]).split(',')) {
		const A = await h.setupPage(browser, 'A-' + kase + '-' + pageMode, { context: { viewport: { width: 1440, height: 900 } } });
		const P = A.page;
		const info = await build(P, kase);
		console.log(`\n--- ${kase} / ${pageMode} ${JSON.stringify({ feet: info.feet, hillTop: info.hillTop })}`);
		const mode = pageMode === 'pinsim' ? 'pin' : pageMode;
		const sim = pageMode === 'pinsim' ? 'sim' : 'nosim';
		await P.evaluate(({ mode, sim, crate }) => {
			const s = window.__tp.test.v1;
			s.scenePhysics.setScenePhysics({ play: { locomotion: { fly: false } } });
			s.setActiveGraph(s.SCENE_GRAPH);
			s.flowNodes.set(mode === 'walk' ? [{ id: 'cc', type: 'charcontroller', position: { x: 0, y: 0 }, data: { type: 'charcontroller', mode: 'walk', speed: 0.05, jumpHeight: 1, eyeHeight: 1.7, gravity: true }, class: 'w-[150px]' }] : []);
			s.flowEdges.set([]);
			let g; s.objectsGroup.subscribe((v) => (g = v))();
			if (sim === 'sim') {
				g.children.find((o) => o.uuid === crate).userData.physics = { mode: 'dynamic', mass: 1 };
				for (const o of g.children) if (o.uuid !== crate) o.userData.physics = { mode: 'static' };
			}
		}, { mode, sim, crate: info.crate });
		await P.waitForTimeout(600);
		if (sim === 'sim') {
			await P.evaluate(() => window.__tp.test.v1.physics.toggleSimulation());
			let simRan = false;
			for (let i = 0; i < 300 && !simRan; i++) {
				simRan = await P.evaluate(() => !!window.__tp.test.v1.physics.physicsRuntime?.());
				if (!simRan) await P.waitForTimeout(100);
			}
			await P.waitForTimeout(1500); // the world has stepped
			h.check(simRan, `1c premise: a simulation runs before the press`);
		}
		const choice = CHOICE[kase];
		await P.evaluate((c) => window.__tp.test.v1.playStart.setPlayStartFrom(c), choice);
		const label = `1c ${kase} (${choice === 'here' ? 'where I am' : 'where I look'}), ${mode === 'pin' ? 'the built-in walk' : 'a walk Character Controller'}${sim === 'sim' ? ', a simulation already running' : ''}`;
		// the room's second look: up at the ceiling (resolver only: the start must still be the floor)
		if (info.up) {
			await aim(P, info.eye, info.up);
			const up = await P.evaluate((c) => window.__tp.test.v1.playHere.resolvePlayHere(c), choice);
			h.check(up && near(up.position[1], info.feet) && !near(up.position[1], info.not, 0.3), `${label}: looking up at the ceiling starts on the floor, never on the ceiling (${up?.source} ${up?.position?.map((v) => v.toFixed(2))})`);
		}
		await aim(P, info.eye, info.look);
		const resolved = await P.evaluate((c) => window.__tp.test.v1.playHere.resolvePlayHere(c), choice);
		const feet = info.feet ?? resolved?.position?.[1];
		if (info.hillTop != null) h.check(feet > info.hillTop - 0.6 && feet <= info.hillTop + 0.01, `${label}: premise: the surface under the camera is the hill near its top (${feet?.toFixed(2)} vs top ${info.hillTop.toFixed(2)})`);
		const wantSrc = choice === 'here' ? 'surface' : 'view';
		h.check(resolved?.source === wantSrc && near(resolved.position[1], feet) && (info.not == null || !near(resolved.position[1], info.not, 0.3)), `${label}: the resolver starts on ${choice === 'here' ? 'the surface under the camera' : "the surface at the view's centre"} (${resolved?.source} feet ${resolved?.position?.[1]?.toFixed(2)} vs ${feet?.toFixed(2)})`);
		if (info.at) h.check(near(resolved?.position?.[0], info.at[0], info.tolAt ?? 0.15) && near(resolved?.position?.[2], info.at[1], info.tolAt ?? 0.15), `${label}: x/z from the hit point (${resolved?.position?.map((v) => v.toFixed(2))} vs ${info.at})`);
		if (info.foot) h.check(resolved?.position?.[0] <= info.foot.maxX && resolved.position[0] > info.foot.maxX - 1 && near(resolved.position[2], info.foot.z, 0.15), `${label}: the wall's foot on the camera's side, never inside it (x ${resolved?.position?.[0]?.toFixed(2)} <= ${info.foot.maxX.toFixed(2)})`);
		await P.mouse.move(700, 450);
		// here: an ORDINARY Play (no start point in this scene + the preference); look: Play here (the last non-pawn pick)
		const hasSpawn = await P.evaluate(() => window.__tp.test.v1.playHere.hasStartPoint());
		h.check(!hasSpawn, `${label}: premise: the scene has no start point`);
		await P.keyboard.press(choice === 'here' ? 'ControlOrMeta+Enter' : 'ControlOrMeta+Shift+Enter');
		const ok = await waitLocked(P, true);
		const t0 = Date.now(); const samples = []; const ys = []; const xz = [];
		for (const at of [0, 400, 1500, 3000, 6000]) { await P.waitForTimeout(Math.max(0, at - (Date.now() - t0))); const st = await state(P); ys.push(st.y); xz.push([st.x, st.z]); samples.push(`${(at / 1000).toFixed(1)}s y=${st.y.toFixed(2)} ${st.src ?? '-'}${st.world ? ' W' : ''}`); }
		console.log(`   REPORT ${kase} ${pageMode} | resolved ${resolved?.source} feet ${resolved?.position?.[1]?.toFixed(2)} | ${samples.join(' | ')}`);
		h.check(ok, `${label}: ${choice === 'here' ? 'an ordinary Play' : 'Play here'} enters Play`);
		h.check(ys.every((y) => near(y, feet + 1.7, 0.12)), `${label}: the eye stands 1.7 m over that surface from the first frame and stays (${ys.map((y) => y.toFixed(2)).join(' ')} vs ${(feet + 1.7).toFixed(2)})`);
		if (resolved?.position) h.check(xz.every(([x, z]) => Math.hypot(x - resolved.position[0], z - resolved.position[2]) < 0.5), `${label}: the player stays where it started (${xz.map(([x, z]) => x.toFixed(1) + ',' + z.toFixed(1)).join(' ')})`);
		await h.leavePlay(A);
		await P.waitForTimeout(800);
		await P.evaluate(() => { const s = window.__tp.test.v1; try { s.physics?.stopSimulation?.(); } catch {} }).catch(() => {});
		await P.waitForTimeout(400);
		await A.ctx.close().catch(() => {});
	}
};
