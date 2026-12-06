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
		const point = await h.projectPoint(peer.page, [BASE[0] + p.at[0], BASE[1] + p.at[1], BASE[2] + p.at[2]]);
		const clip = {
			x: Math.max(0, Math.min(view.width - 2 * HALF, Math.round(point.x - HALF))),
			y: Math.max(0, Math.min(view.height - 2 * HALF, Math.round(point.y - HALF))),
			width: 2 * HALF,
			height: 2 * HALF
		};
		out[p.name] = { clip, frame: await peer.page.screenshot({ clip }) };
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
			context: { viewport: view.viewport, deviceScaleFactor: DPR, hasTouch: true, isMobile: true, userAgent: h.N6_UA }
		});
		const ids = await build(P.page);
		h.check(!ids.error && Object.keys(ids).length === PARTS.length, `${T}: a cat of ${PARTS.length} separate small objects (premise) ${ids.error ?? ''}`);

		// the head is 7 css px across: every small part is under the OLD 8 css px rule, and all are plainly on screen
		const shot = await frameAt(P.page, 0.14, 7);
		await P.page.waitForTimeout(900);
		h.check(Math.abs(shot.ratio - DPR) < 0.05, `${T}: the renderer draws at the phone's pixel ratio (${shot.ratio})`);
		const px = (size) => (size * shot.height) / (2 * Math.tan((shot.fov * Math.PI) / 360) * shot.distance);
		h.check(
			SMALL.every((p) => px(p.size) < 8 && px(p.size) * DPR > 2),
			`${T}: every small part is under 8 css px and over 2 device px at ${shot.distance.toFixed(1)} m (${SMALL.map((p) => p.name + ' ' + px(p.size).toFixed(1)).join(', ')})`
		);

		// ---- 1. Edit: no dot, and each region shows its part ----------------------------------
		let s = await state(P.page);
		h.check(s.mode === 'edit' && s.locked !== true, `${T}: premise, the editor is in Edit`);
		h.check(s.dots === 0, `${T} Edit: no tiny-object dot over a visible part (${s.dots} dots)`);
		const edit = await regions(P, SMALL);
		const editCamera = s.camera;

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
		await P.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
		await P.page.waitForTimeout(900);
		s = await state(P.page);
		const sameView = s.camera.every((n, i) => Math.abs(n - editCamera[i]) < 0.01);
		if (sameView) {
			const play = await regions(P, SMALL);
			rows = await compare(P, edit, play);
			h.check(worst(rows) <= 40, `${T}: every named region is the same in Edit and Play (changed px ${JSON.stringify(rows)})`);
		} else {
			console.log(`note ${T}: Play moved the camera (${JSON.stringify(s.camera)} vs ${JSON.stringify(editCamera)}); the Interact rows carry the comparison`);
		}
		h.check(s.locked === true && s.dots === 0, `${T} Play: no dot either (${JSON.stringify({ locked: s.locked, dots: s.dots })})`);
		await P.page.evaluate(() => window.__tp.test.v1.isLocked.set(false));
		h.check(await h.leavePlay(P), `${T}: back out of Play`);
		await P.page.waitForTimeout(600);

		// ---- 4. each region really shows its PART (its own colour, not one flat fill) -----------
		// off-background pixels: more than a speck, far fewer than the old 36x36 device-px square
		const back = await regions(P, SMALL);
		const empty = await P.page.screenshot({ clip: { ...back.head.clip, y: Math.max(0, back.head.clip.y - 70) } });
		const filled = {};
		for (const p of SMALL) filled[p.name] = (await h.frameDelta(P.page, empty, back[p.name].frame, 30)).changed;
		const total = (2 * HALF * DPR) ** 2;
		h.check(
			SMALL.every((p) => filled[p.name] >= 4 && filled[p.name] < total * 0.6),
			`${T}: every region holds a small shape on the background, never a filled block (off-background px of ~${Math.round(total)}: ${JSON.stringify(filled)})`
		);

		// ---- 5. the dot still does its job: a part scaled to NOTHING gets one, and it is round ---
		const before = await regions(P, [PARTS.find((p) => p.name === 'paw-right')]);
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
		const after = await regions(P, [PARTS.find((p) => p.name === 'paw-right')]);
		const dot = await h.frameDelta(P.page, before['paw-right'].frame, after['paw-right'].frame, 24);
		// a 14 css px disc is ~1040 device px at DPR 2.6; the square was ~1325
		const disc = Math.PI * (7 * DPR) ** 2;
		const square = (14 * DPR) ** 2;
		h.check(dot.changed > disc * 0.6 && dot.changed < (disc + square) / 2, `${T}: the dot is drawn, and it is a disc, not a square (${dot.changed} px; disc ~${Math.round(disc)}, square ~${Math.round(square)})`);

		h.check(h.pageErrors(P).length === 0, `${T}: no page errors (${JSON.stringify(h.pageErrors(P))})`);
		await h.closePeer(P);
	}
	await h.finish(browser);
});
