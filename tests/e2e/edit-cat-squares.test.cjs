// edit-cat-squares — the owner's 1.93.0 report (OPPO Find N6, EDIT mode): solid cream SQUARES drawn where a
// cat's small parts are (head, ears, eyes, paws); zooming in turned them back into the objects; Play was fine.
//
// Cause: the tiny-object marker (src/lib/tinyMarkers.js), an Edit-only dot meant for an object scaled or
// animated down to NOTHING, fired for every top-level object under 8 css px. On a phone at DPR 2.6 that is a
// 21-device-pixel part in plain view, covered by a flat 14 css px point.
//
// This suite builds that cat from small spheres and boxes, puts the camera where the parts are a few css px,
// and compares the named regions in Edit against Interact and Play (which never drew the dot): same pixels.
// Then the counterfactual: a part really scaled to nothing still gets its dot, and the dot is round.
const h = require('./helpers.cjs');

const VIEWS = [
	{ tag: 'folded 412x915', viewport: { width: 412, height: 915 } },
	{ tag: 'unfolded 790x900', viewport: { width: 790, height: 900 } }
];
const DPR = 2.6;
/** half-side of a region clip, css px: the old square was 14 css px across */
const HALF = 12;

// the cat stands ABOVE the horizon line of a camera that looks slightly up, so the editor grid (drawn in Edit,
// not in Interact/Play) is never behind a compared region
const BASE = [0, 6, 0];
const PARTS = [
	{ name: 'body', kind: 'sphere', size: 0.4, at: [0, 0.2, 0], colour: 0xb5651d },
	{ name: 'head', kind: 'sphere', size: 0.14, at: [0, 0.5, 0.05], colour: 0xf5ead0 },
	{ name: 'ear-left', kind: 'box', size: 0.06, at: [-0.13, 0.66, 0.05], colour: 0xf5ead0 },
	{ name: 'ear-right', kind: 'box', size: 0.06, at: [0.13, 0.66, 0.05], colour: 0xf5ead0 },
	{ name: 'eye-left', kind: 'sphere', size: 0.03, at: [-0.3, 0.5, 0.05], colour: 0x3355ff },
	{ name: 'eye-right', kind: 'sphere', size: 0.03, at: [0.3, 0.5, 0.05], colour: 0x3355ff },
	{ name: 'paw-left', kind: 'sphere', size: 0.07, at: [-0.4, 0.04, 0.1], colour: 0xf5ead0 },
	{ name: 'paw-right', kind: 'sphere', size: 0.07, at: [0.4, 0.04, 0.1], colour: 0xf5ead0 }
];
const SMALL = PARTS.filter((p) => p.name !== 'body');

const build = (page) =>
	page.evaluate(
		async ([parts, base]) => {
			const s = window.__tp.test.v1;
			const get = (store) => { let v; store.subscribe((x) => (v = x))(); return v; };
			const before = new Set(get(s.objectsGroup).children);
			for (const p of parts) s.commandsHandler.sceneCommand(p.kind === 'box' ? '/create box 1 1 1' : '/create sphere');
			await new Promise((r) => setTimeout(r, 1200));
			const made = get(s.objectsGroup).children.filter((c) => !before.has(c));
			const boxes = made.filter((c) => /box/i.test(c.name));
			const spheres = made.filter((c) => !/box/i.test(c.name));
			const THREE = s.THREE;
			const out = {};
			for (const p of parts) {
				const object = (p.kind === 'box' ? boxes : spheres).shift();
				if (!object) return { error: 'no object for ' + p.name };
				object.name = 'cat-' + p.name;
				object.scale.set(1, 1, 1);
				object.position.set(0, 0, 0);
				object.updateMatrixWorld(true);
				const natural = new THREE.Box3().setFromObject(object).getSize(new THREE.Vector3());
				object.scale.setScalar(p.size / Math.max(natural.x, natural.y, natural.z));
				object.position.set(base[0] + p.at[0], base[1] + p.at[1], base[2] + p.at[2]);
				object.traverse((n) => {
					if (!n.isMesh) return;
					n.material = n.material.clone();
					n.material.color?.setHex(p.colour);
				});
				object.updateMatrixWorld(true);
				out[p.name] = object.uuid;
			}
			s.objectActions.deselectObject();
			s.objectsGroup.update((g) => g);
			return out;
		},
		[PARTS, BASE]
	);

/** camera on the +Z side, below the cat, at the distance where `size` world units project to `px` css px */
const frameAt = (page, size, px) =>
	page.evaluate(
		([size, px, base]) => {
			const s = window.__tp.test.v1;
			const get = (store) => { let v; store.subscribe((x) => (v = x))(); return v; };
			const cam = get(s.editorCam) || get(s.globalCamera);
			const orbit = get(s.orbitControls);
			const height = get(s.globalRenderer).domElement.clientHeight;
			const distance = (size * height) / (2 * Math.tan((cam.fov * Math.PI) / 360) * px);
			const target = [base[0], base[1] + 0.35, base[2]];
			cam.position.set(target[0], target[1] - distance * 0.25, target[2] + distance * 0.968);
			if (orbit?.target) { orbit.target.set(...target); orbit.update?.(); }
			cam.lookAt(...target);
			cam.updateMatrixWorld(true);
			return { distance, fov: cam.fov, height, ratio: get(s.globalRenderer).getPixelRatio() };
		},
		[size, px, BASE]
	);

const state = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		const get = (store) => { let v; store.subscribe((x) => (v = x))(); return v; };
		const layer = get(s.globalScene).getObjectByName('tiny-object-markers');
		const cam = get(s.globalCamera);
		return {
			mode: get(s.editorMode),
			locked: get(s.isLocked),
			dots: layer?.visible ? layer.geometry.getAttribute('position').count : 0,
			camera: cam.getWorldPosition(new s.THREE.Vector3()).toArray().map((n) => +n.toFixed(3))
		};
	});

/** one screenshot per named region, centred on the part */
async function regions(peer, parts) {
	const view = peer.page.viewportSize();
	const out = {};
	for (const p of parts) {
		const point = await h.projectPoint(peer.page, p.world ?? [BASE[0] + p.at[0], BASE[1] + p.at[1], BASE[2] + p.at[2]]);
		const clip = {
			x: Math.max(0, Math.min(view.width - 2 * HALF, Math.round(point.x - HALF))),
			y: Math.max(0, Math.min(view.height - 2 * HALF, Math.round(point.y - HALF))),
			width: 2 * HALF,
			height: 2 * HALF
		};
		// `empty`: the same-size piece of screen 130 css px to one side, shot at the same moment (same sky row, no cat)
		const side = clip.x > view.width / 2 ? -1 : 1;
		out[p.name] = { clip, frame: await peer.page.screenshot({ clip }), empty: await peer.page.screenshot({ clip: { ...clip, x: clip.x + side * 130 } }) };
	}
	return out;
}

/** changed-pixel count per region between two region sets */
async function compare(peer, a, b) {
	const rows = {};
	for (const name of Object.keys(a)) rows[name] = (await h.frameDelta(peer.page, a[name].frame, b[name].frame, 24)).changed;
	return rows;
}
const worst = (rows) => Math.max(...Object.values(rows));

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	for (const view of VIEWS) {
		const T = view.tag;
		const P = await h.setupPage(browser, 'phone-' + view.viewport.width, {
			context: { viewport: view.viewport, deviceScaleFactor: DPR, hasTouch: true, isMobile: true, userAgent: h.N6_UA },
			// the device Quality preset High PINS the governor's level: every comparison below is two frames of the SAME
			// drawing buffer. Left on Auto, a slower engine (Playwright WebKit) stepped "Resolution 85%" between them
			// (1.87 -> 1.59 between Edit and Interact), which changes every region's pixels with no dot anywhere
			storage: { 'quality:preset': 'high' }
		});
		const ids = await build(P.page);
		h.check(!ids.error && Object.keys(ids).length === PARTS.length, `${T}: a cat of ${PARTS.length} separate small objects (premise) ${ids.error ?? ''}`);

		const evidence = async (tag) => {
			if (!process.env.CAT_SHOT_DIR) return;
			await P.page.screenshot({ path: `${process.env.CAT_SHOT_DIR}/cat-${tag}-${view.viewport.width}.png` });
		};
		// the head is 7 css px across: every small part is under the OLD 8 css px rule, and all are plainly on screen
		const shot = await frameAt(P.page, 0.14, 7);
		await P.page.waitForTimeout(900);
		// the SCREEN's pixel ratio as this context really has it (2.6 here; 3 when a host runs the suite at an iPhone's)
		const dpr = await P.page.evaluate(() => devicePixelRatio);
		// the mobile quality tier caps the drawing buffer below the screen's 2.6: the rule counts DRAWN pixels
		h.check(shot.ratio > 1 && shot.ratio <= dpr + 0.01, `${T}: the renderer draws at a phone pixel ratio (${shot.ratio.toFixed(2)} of the screen's ${dpr})`);
		const ratioNow = () => P.page.evaluate(() => { let r; window.__tp.test.v1.globalRenderer.subscribe((v) => (r = v))(); return r.getPixelRatio(); });
		const px = (size) => (size * shot.height) / (2 * Math.tan((shot.fov * Math.PI) / 360) * shot.distance);
		h.check(
			SMALL.every((p) => px(p.size) < 8 && px(p.size) * shot.ratio > 2),
			`${T}: every small part is under 8 css px and over 2 drawn px at ${shot.distance.toFixed(1)} m (${SMALL.map((p) => p.name + ' ' + px(p.size).toFixed(1)).join(', ')})`
		);

		// ---- 1. Edit: no dot, and each region shows its part ----------------------------------
		let s = await state(P.page);
		h.check(s.mode === 'edit' && s.locked !== true, `${T}: premise, the editor is in Edit`);
		h.check(s.dots === 0, `${T} Edit: no tiny-object dot over a visible part (${s.dots} dots)`);
		const edit = await regions(P, SMALL);
		await evidence('edit');

		// ---- 2. Interact (same camera, never drew the dot): the regions match Edit --------------
		await P.page.evaluate(() => window.__tp.test.v1.objectActions.setEditorMode('interact'));
		await P.page.waitForTimeout(700);
		const interact = await regions(P, SMALL);
		let rows = await compare(P, edit, interact);
		// the old square changed ~1300 of a region's pixels; anti-aliasing noise is a handful
		h.check(worst(rows) <= 40, `${T}: every named region is the same in Edit and Interact (changed px ${JSON.stringify(rows)})`);
		await P.page.evaluate(() => window.__tp.test.v1.objectActions.setEditorMode('edit'));
		await P.page.waitForTimeout(500);

		// ---- 3. Play: the regions match Edit ---------------------------------------------------
		// Play has its own camera (the player's eyes). Read where it stands, leave, put the cat in front of that
		// spot (above the horizon: sky behind every part, no ground, no grid), give the editor camera the same pose
		// and lens, shoot Edit, then enter Play and shoot the same regions.
		const pose = () =>
			P.page.evaluate(() => {
				const s = window.__tp.test.v1;
				let cam;
				s.globalCamera.subscribe((v) => (cam = v))();
				cam.updateMatrixWorld(true);
				return { position: cam.getWorldPosition(new s.THREE.Vector3()).toArray(), quaternion: cam.getWorldQuaternion(new s.THREE.Quaternion()).toArray(), fov: cam.fov };
			});
		const samePose = (a, b) => a.position.every((n, i) => Math.abs(n - b.position[i]) < 1e-3) && a.quaternion.every((n, i) => Math.abs(n - b.quaternion[i]) < 1e-4) && Math.abs(a.fov - b.fov) < 1e-3;
		await P.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
		await P.page.waitForTimeout(1500);
		const eye = await pose();
		await P.page.evaluate(() => window.__tp.test.v1.isLocked.set(false));
		h.check(await h.leavePlay(P), `${T}: Play read for its camera, and left again`);
		await P.page.waitForTimeout(500);
		const placed = await P.page.evaluate(
			([ids, parts, eye, headPx]) => {
				const s = window.__tp.test.v1;
				const get = (store) => { let v; store.subscribe((x) => (v = x))(); return v; };
				const THREE = s.THREE;
				const cam = get(s.editorCam) || get(s.globalCamera);
				const orbit = get(s.orbitControls);
				const position = new THREE.Vector3().fromArray(eye.position);
				const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion().fromArray(eye.quaternion));
				const up = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion().fromArray(eye.quaternion));
				const right = new THREE.Vector3().crossVectors(forward, up).normalize();
				const height = get(s.globalRenderer).domElement.clientHeight;
				const distance = (0.14 * height) / (2 * Math.tan((eye.fov * Math.PI) / 360) * headPx);
				// a tenth of the view height above the centre line of the player's view
				const origin = position.clone().addScaledVector(forward, distance).addScaledVector(up, distance * Math.tan((eye.fov * Math.PI) / 360) * 0.2);
				const group = get(s.objectsGroup);
				const at = {};
				for (const p of parts) {
					const object = group.getObjectByProperty('uuid', ids[p.name]);
					object.position.copy(origin).addScaledVector(right, p.at[0]).addScaledVector(up, p.at[1] - 0.35).addScaledVector(forward, -p.at[2]);
					object.updateMatrixWorld(true);
					at[p.name] = object.position.toArray();
				}
				s.objectsGroup.update((g) => g);
				const target = position.clone().addScaledVector(forward, distance);
				cam.position.copy(position);
				cam.fov = eye.fov;
				cam.updateProjectionMatrix();
				if (orbit?.target) { orbit.target.copy(target); orbit.update?.(); }
				cam.lookAt(target);
				cam.updateMatrixWorld(true);
				return { at, distance, aboveHorizon: origin.y - 0.5 > position.y };
			},
			[ids, PARTS, eye, 7]
		);
		await P.page.waitForTimeout(900);
		const editPose = await pose();
		h.check(samePose(editPose, eye), `${T}: the editor camera takes the player's exact view (${JSON.stringify(editPose.position.map((n) => +n.toFixed(3)))}, fov ${editPose.fov})`);
		s = await state(P.page);
		h.check(s.mode === 'edit' && s.locked !== true && s.dots === 0, `${T} Edit from the player's view: no dot (${JSON.stringify({ mode: s.mode, dots: s.dots })})`);
		const where = (list) => list.map((p) => ({ ...p, world: placed.at[p.name] }));
		const editAgain = await regions(P, where(SMALL));
		await evidence('edit-playview');

		await P.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
		await P.page.waitForTimeout(1500);
		s = await state(P.page);
		h.check(s.locked === true && s.dots === 0, `${T} Play: no dot (${JSON.stringify({ locked: s.locked, dots: s.dots })})`);
		h.check(samePose(await pose(), eye), `${T} Play: the player camera stands where it was read`);
		const play = await regions(P, where(SMALL));
		await evidence('play');
		rows = await compare(P, editAgain, play);
		h.check(worst(rows) <= 40, `${T}: every named region is the same in Edit and Play (changed px ${JSON.stringify(rows)})`);
		await P.page.evaluate(() => window.__tp.test.v1.isLocked.set(false));
		h.check(await h.leavePlay(P), `${T}: back out of Play`);
		await P.page.waitForTimeout(600);

		// ---- 4. each region really shows its PART, in Play and in Edit ---------------------------
		// pixels that differ from an empty piece of sky on the same screen row (shot with the region): the part is there (a region also
		// catches its neighbours: the head's holds the ears), and the region is not one filled block
		const total = (2 * HALF * dpr) ** 2;
		for (const [label, set] of [['Play', play], ['Edit', editAgain]]) {
			const filled = {};
			for (const p of SMALL) filled[p.name] = (await h.frameDelta(P.page, set[p.name].empty, set[p.name].frame, 30)).changed;
			h.check(
				SMALL.every((p) => filled[p.name] >= 6 && filled[p.name] < total * 0.5),
				`${T} ${label}: every region holds its small part on the sky, never a filled block (px off the sky, of ${Math.round(total)}: ${JSON.stringify(filled)})`
			);
		}

		// ---- 5. the dot still does its job: a part scaled to NOTHING gets one, and it is round ---
		const before = await regions(P, where([PARTS.find((p) => p.name === 'paw-right')]));
		await P.page.evaluate((uuid) => {
			const s = window.__tp.test.v1;
			let g;
			s.objectsGroup.subscribe((v) => (g = v))();
			g.getObjectByProperty('uuid', uuid).scale.setScalar(0);
			s.objectsGroup.update((v) => v);
		}, ids['paw-right']);
		await P.page.waitForTimeout(700);
		s = await state(P.page);
		h.check(s.dots === 1, `${T}: a part scaled to nothing gets exactly one dot (${s.dots})`);
		const after = await regions(P, where([PARTS.find((p) => p.name === 'paw-right')]));
		const dot = await h.frameDelta(P.page, before['paw-right'].frame, after['paw-right'].frame, 24);
		// a 14 css px disc is ~1040 device px at DPR 2.6 (~1385 at 3); the square was ~1325 (~1764)
		const disc = Math.PI * (7 * dpr) ** 2;
		const square = (14 * dpr) ** 2;
		h.check(dot.changed > disc * 0.6 && dot.changed < (disc + square) / 2, `${T}: the dot is drawn, and it is a disc, not a square (${dot.changed} px; disc ~${Math.round(disc)}, square ~${Math.round(square)})`);

		const ratioEnd = await ratioNow();
		h.check(Math.abs(ratioEnd - shot.ratio) < 0.01, `${T}: the drawing buffer held its ratio through every comparison (${shot.ratio.toFixed(2)} -> ${ratioEnd.toFixed(2)})`);
		h.check(h.pageErrors(P).length === 0, `${T}: no page errors (${JSON.stringify(h.pageErrors(P))})`);
		await h.closePeer(P);
	}
	await h.finish(browser);
});
