// M9b KNIFE: draw a line across the mesh on screen, every triangle it crosses is split.
//
// Two things can quietly go wrong and both are checked here:
//
// 1. WATERTIGHTNESS. The obvious construction — unproject the 2D crossing and intersect the
//    triangle's PLANE — gives two different 3D points for the two triangles sharing an edge
//    whenever they are not coplanar, i.e. a crack down every crease the cut touches. So
//    crossings are computed once per welded EDGE, and the check is the odd-edge count.
// 2. The screen parameter is NOT the 3D parameter under perspective. A cut that looks like it
//    passes through the middle of an edge must land in the middle in SPACE too; without the
//    correction it drifts toward the camera-near end. The check measures a cut aimed at a
//    known midpoint from an oblique camera.
const h = require('./helpers.cjs');

const editBox = (page, size = 2) =>
	page.evaluate((size) => {
		const s = window.__tp?.test.v1;
		s.commandsHandler.sceneCommand(`/create Box ${size} ${size} ${size}`);
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		window.__box = g.children[g.children.length - 1];
		s.faceEdit.exitFaceEdit?.();
		s.faceEdit.enterFaceEdit(window.__box.uuid);
		return window.__box.uuid;
	}, size);

const oddEdges = (page) =>
	page.evaluate(() => {
		const tris = window.__tp.test.v1.faceEdit.readTriangles(window.__box.geometry);
		const keyOf = (v) => [v.x, v.y, v.z].map((n) => Math.round(n * 1e4)).join(',');
		const counts = new Map();
		for (const t of tris) {
			const keys = t.map(keyOf);
			for (let e = 0; e < 3; e++) {
				const [a, b] = [keys[e], keys[(e + 1) % 3]].sort();
				counts.set(a + '|' + b, (counts.get(a + '|' + b) ?? 0) + 1);
			}
		}
		return [...counts.values()].filter((n) => n !== 2).length;
	});

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await editBox(A.page);
	const clean = await oddEdges(A.page);
	h.check(clean === 0, `the box starts watertight (${clean} odd edges)`);

	// --- a cut straight across the box splits what it crosses ---------------
	// aim the line through the middle of the box in SCREEN space, well past both sides
	const across = await A.page.evaluate(() => {
		const s = window.__tp?.test.v1;
		const fe = s.faceEdit;
		let camera;
		s.globalCamera.subscribe((c) => (camera = c))();
		const project = (x, y, z) => {
			const v = new s.THREE.Vector3(x, y, z).project(camera);
			return [((v.x + 1) / 2) * window.innerWidth, ((1 - v.y) / 2) * window.innerHeight];
		};
		const centre = project(0, 0, 0);
		const before = fe.readTriangles(window.__box.geometry).length;
		// horizontal line through the centre, 600px each way — crosses the whole silhouette
		const ok = fe.knifeCut([centre[0] - 600, centre[1]], [centre[0] + 600, centre[1]]);
		return { ok, before, after: fe.readTriangles(window.__box.geometry).length };
	});
	h.check(across.ok, 'the knife cut committed');
	h.check(
		across.after > across.before,
		`triangles were split (${across.before} -> ${across.after})`
	);
	const oddAcross = await oddEdges(A.page);
	h.check(
		oddAcross === 0,
		`STILL WATERTIGHT (${oddAcross} odd edges) — the crossings are shared per edge, not re-derived per triangle`
	);

	// --- ONE undo -----------------------------------------------------------
	const undo = await A.page.evaluate(() => {
		const s = window.__tp?.test.v1;
		const count = () => s.faceEdit.readTriangles(window.__box.geometry).length;
		const after = count();
		s.history.undo();
		const undone = count();
		s.history.redo();
		return { after, undone, redone: count() };
	});
	h.check(undo.undone === 12, `ONE undo restores the plain box (${undo.after} -> ${undo.undone})`);
	h.check(undo.redone === undo.after, 'redo puts the cut back');

	// --- the PERSPECTIVE correction -----------------------------------------
	// Aim the cut at the exact screen position of a known edge MIDPOINT, from an oblique
	// camera, and demand the new vertex land at that midpoint in SPACE. Interpolating with
	// the screen parameter instead lands short, toward the camera.
	const perspective = await A.page.evaluate(() => {
		const s = window.__tp?.test.v1;
		const fe = s.faceEdit;
		const THREE = s.THREE;
		s.commandsHandler.sceneCommand('/create Box 2 2 2');
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		window.__box = g.children[g.children.length - 1];
		fe.exitFaceEdit();
		fe.enterFaceEdit(window.__box.uuid);
		let camera;
		s.globalCamera.subscribe((c) => (camera = c))();
		// a strongly oblique view, so the near end of the top edge is much closer than the far
		camera.position.set(3.5, 3, 4.5);
		camera.lookAt(0, 0, 0);
		camera.updateMatrixWorld(true);
		const project = (v) => {
			const p = v.clone().project(camera);
			return [((p.x + 1) / 2) * window.innerWidth, ((1 - p.y) / 2) * window.innerHeight];
		};
		// the top-front edge runs (-1,1,1) -> (1,1,1); its true midpoint is (0,1,1)
		const a = new THREE.Vector3(-1, 1, 1);
		const b = new THREE.Vector3(1, 1, 1);
		const midpoint = a.clone().lerp(b, 0.5);
		const screenMid = project(midpoint);
		// a cut running "down" the screen through that point crosses the top-front edge there
		const ok = fe.knifeCut([screenMid[0], screenMid[1] - 400], [screenMid[0], screenMid[1] + 400]);
		const tris = fe.readTriangles(window.__box.geometry);
		// the closest new vertex ON that edge to the true midpoint
		let best = 1e9;
		for (const t of tris)
			for (const v of t) {
				if (Math.abs(v.y - 1) > 1e-4 || Math.abs(v.z - 1) > 1e-4) continue; // on the edge
				if (Math.abs(Math.abs(v.x) - 1) < 1e-4) continue; // skip the two corners
				best = Math.min(best, Math.abs(v.x));
			}
		return { ok, offset: best };
	});
	h.check(perspective.ok, 'the oblique cut committed (premise)');
	h.check(
		perspective.offset < 0.02,
		`the new vertex landed on the edge MIDPOINT in space, not where the screen parameter alone would put it (off by ${perspective.offset.toFixed(4)})`
	);

	// --- the rubber band: a REAL two-click gesture in the viewport ------------
	// The band is DOM (the cut is a screen line, so there is no 3D line to draw), and it has to
	// appear on the first click, follow the pointer, and never eat the second click.
	const band = await A.page.evaluate(() => {
		const s = window.__tp?.test.v1;
		s.commandsHandler.sceneCommand('/create Box 2 2 2');
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		window.__box = g.children[g.children.length - 1];
		s.faceEdit.exitFaceEdit?.();
		s.faceEdit.enterFaceEdit(window.__box.uuid);
		s.faceEdit.setFaceOp('knife');
		let armed;
		s.faceEdit.faceEditOp.subscribe((v) => (armed = v))();
		return { armed, tris: s.faceEdit.readTriangles(window.__box.geometry).length };
	});
	h.check(band.armed === 'knife', 'Knife arms as a tool (premise)');
	const centre = await h.projectPoint(A.page, [0, 0, 0]);
	await A.page.mouse.click(Math.round(centre.x - 250), Math.round(centre.y));
	await A.page.waitForTimeout(150);
	const afterFirst = await A.page.evaluate(() => {
		const line = document.querySelector('.knife-overlay line');
		let preview;
		window.__tp.test.v1.faceEdit.knifePreview.subscribe((v) => (preview = v))();
		return {
			drawn: !!line,
			preview: !!preview,
			pointerEvents: line ? getComputedStyle(line.parentElement).pointerEvents : null,
			tris: window.__tp.test.v1.faceEdit.readTriangles(window.__box.geometry).length
		};
	});
	h.check(afterFirst.preview && afterFirst.drawn, 'the first click draws the rubber band');
	h.check(afterFirst.pointerEvents === 'none', '...which cannot eat the second click');
	h.check(afterFirst.tris === 12, '...and cuts nothing yet');
	await A.page.mouse.move(Math.round(centre.x + 100), Math.round(centre.y + 30));
	await A.page.waitForTimeout(120);
	const moved = await A.page.evaluate(() => {
		const line = document.querySelector('.knife-overlay line');
		return line ? Number(line.getAttribute('x2')) : null;
	});
	h.check(
		moved !== null && Math.abs(moved - (centre.x + 100)) < 2,
		`the band follows the pointer (x2 ${moved === null ? 'missing' : moved.toFixed(0)})`
	);
	await A.page.mouse.click(Math.round(centre.x + 250), Math.round(centre.y));
	await A.page.waitForTimeout(250);
	const afterSecond = await A.page.evaluate(() => {
		let preview;
		window.__tp.test.v1.faceEdit.knifePreview.subscribe((v) => (preview = v))();
		let op;
		window.__tp.test.v1.faceEdit.faceEditOp.subscribe((v) => (op = v))();
		return {
			preview: !!preview,
			drawn: !!document.querySelector('.knife-overlay line'),
			op,
			tris: window.__tp.test.v1.faceEdit.readTriangles(window.__box.geometry).length
		};
	});
	h.check(afterSecond.tris > 12, `the second click CUT the mesh (12 -> ${afterSecond.tris})`);
	h.check(!afterSecond.preview && !afterSecond.drawn, '...and the band disappeared');
	h.check(afterSecond.op === 'move', 'Knife is a one-shot: it disarms after a cut');
	// Escape drops a PENDING cut without leaving the session — the notes-follow Escape order
	await A.page.evaluate(() => window.__tp.test.v1.faceEdit.setFaceOp('knife'));
	await A.page.mouse.click(Math.round(centre.x - 250), Math.round(centre.y + 60));
	await A.page.waitForTimeout(120);
	await A.page.keyboard.press('Escape');
	await A.page.waitForTimeout(150);
	const afterEscape = await A.page.evaluate(() => {
		const s = window.__tp?.test.v1;
		let preview;
		s.faceEdit.knifePreview.subscribe((v) => (preview = v))();
		let session;
		s.faceEdit.faceEditObject.subscribe((v) => (session = v))();
		return { preview: !!preview, session: !!session };
	});
	h.check(!afterEscape.preview, 'Escape drops a pending cut');
	h.check(afterEscape.session, '...and does NOT leave the edit session (that is the second Escape)');

	// --- 37 R11: a POLYLINE cut, all real input ------------------------------
	// Shift+click places corners, Backspace takes one back, Enter ends at the last corner.
	// The cut is watertight, every corner on the mesh is a VERTEX, and it is ONE undo step.
	const poly0 = await A.page.evaluate(() => {
		const s = window.__tp?.test.v1;
		s.commandsHandler.sceneCommand('/create Box 2 2 2');
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		window.__box = g.children[g.children.length - 1];
		s.faceEdit.exitFaceEdit?.();
		s.faceEdit.enterFaceEdit(window.__box.uuid);
		s.faceEdit.setFaceOp('knife');
		return s.faceEdit.readTriangles(window.__box.geometry).length;
	});
	h.check(poly0 === 12, `a fresh box to cut (premise, ${poly0} triangles)`);
	const mid = await h.projectPoint(A.page, [0, 0, 0]);
	const P = (dx, dy) => [Math.round(mid.x + dx), Math.round(mid.y + dy)];
	const c1 = P(-260, -20);
	const c2 = P(-20, -25); // inside the front face: becomes a vertex
	const c3 = P(15, 60); // inside too
	const stray = P(150, 120);
	const c4 = P(260, 70);
	await A.page.mouse.click(c1[0], c1[1]);
	await A.page.keyboard.down('Shift');
	await A.page.mouse.click(c2[0], c2[1]);
	await A.page.mouse.click(c3[0], c3[1]);
	await A.page.mouse.click(stray[0], stray[1]);
	await A.page.keyboard.up('Shift');
	await A.page.waitForTimeout(120);
	const placed = await A.page.evaluate(() => {
		let preview;
		window.__tp.test.v1.faceEdit.knifePreview.subscribe((v) => (preview = v))();
		return {
			points: preview?.points.length ?? 0,
			polyline: !!document.querySelector('.knife-overlay polyline'),
			corners: document.querySelectorAll('.knife-overlay circle').length,
			tris: window.__tp.test.v1.faceEdit.readTriangles(window.__box.geometry).length
		};
	});
	const underStray = await A.page.evaluate(([x, y]) => {
		const el = document.elementFromPoint(x, y);
		return el ? el.tagName + '#' + (el.id || '') + '.' + String(el.className || '').slice(0, 40) : 'nothing';
	}, stray);
	h.check(placed.points === 4, `Shift+click placed corners (${placed.points} points pending; the stray click landed on ${underStray})`);
	h.check(placed.polyline && placed.corners >= 4, '...drawn as a polyline with a dot per corner');
	h.check(placed.tris === 12, '...and nothing is cut yet');
	await A.page.keyboard.press('Backspace');
	await A.page.waitForTimeout(100);
	const dropped = await A.page.evaluate(() => {
		let preview;
		window.__tp.test.v1.faceEdit.knifePreview.subscribe((v) => (preview = v))();
		let session;
		window.__tp.test.v1.faceEdit.faceEditObject.subscribe((v) => (session = v))();
		return { points: preview?.points.length ?? 0, session: !!session };
	});
	h.check(dropped.points === 3 && dropped.session, `Backspace took the stray corner back (${dropped.points} left), session intact`);
	// the last corner by plain click ENDS the cut
	await A.page.mouse.click(c4[0], c4[1]);
	await A.page.waitForTimeout(250);
	const polyCut = await A.page.evaluate(
		({ c2, c3 }) => {
			const s = window.__tp?.test.v1;
			const fe = s.faceEdit;
			const tris = fe.readTriangles(window.__box.geometry);
			let camera;
			s.globalCamera.subscribe((c) => (camera = c))();
			let renderer;
			s.globalRenderer.subscribe((r) => (renderer = r))();
			const rect = renderer.domElement.getBoundingClientRect();
			// a vertex on the FRONT face (z = 1) whose projection is the clicked corner
			const nearestPx = (target) => {
				let best = 1e9;
				for (const t of tris)
					for (const v of t) {
						if (Math.abs(v.z - 1) > 1e-4) continue;
						const p = v.clone().applyMatrix4(window.__box.matrixWorld).project(camera);
						const x = rect.left + ((p.x + 1) / 2) * rect.width;
						const y = rect.top + ((1 - p.y) / 2) * rect.height;
						best = Math.min(best, Math.hypot(x - target[0], y - target[1]));
					}
				return best;
			};
			let op;
			fe.faceEditOp.subscribe((v) => (op = v))();
			return { tris: tris.length, at2: nearestPx(c2), at3: nearestPx(c3), op };
		},
		{ c2, c3 }
	);
	h.check(polyCut.tris > 12, `the polyline cut the mesh (12 -> ${polyCut.tris})`);
	h.check(polyCut.at2 < 1.5 && polyCut.at3 < 1.5, `both inner corners are real VERTICES where they were clicked (${polyCut.at2.toFixed(2)} / ${polyCut.at3.toFixed(2)} px)`);
	h.check(polyCut.op === 'move', '...and the knife disarmed after the cut');
	const polyOdd = await oddEdges(A.page);
	h.check(polyOdd === 0, `WATERTIGHT after a polyline cut (${polyOdd} odd edges)`);
	const polyUndo = await A.page.evaluate(() => {
		const s = window.__tp?.test.v1;
		const count = () => s.faceEdit.readTriangles(window.__box.geometry).length;
		const after = count();
		s.history.undo();
		const undone = count();
		s.history.redo();
		return { after, undone, redone: count() };
	});
	h.check(polyUndo.undone === 12 && polyUndo.redone === polyUndo.after, `ONE undo takes the whole polyline back (${polyUndo.after} -> ${polyUndo.undone} -> ${polyUndo.redone})`);
	// Enter ends at the last corner; the toolbox Cut button is the same action for touch
	const viaEnter = await A.page.evaluate(() => {
		window.__tp.test.v1.faceEdit.setFaceOp('knife');
		return window.__tp.test.v1.faceEdit.readTriangles(window.__box.geometry).length;
	});
	// points projected FROM the box's front face (the toolbox can sit over a fixed pixel offset)
	const facePx = (pts) =>
		A.page.evaluate((pts) => {
			const s = window.__tp?.test.v1;
			let camera;
			s.globalCamera.subscribe((c) => (camera = c))();
			let renderer;
			s.globalRenderer.subscribe((r) => (renderer = r))();
			const rect = renderer.domElement.getBoundingClientRect();
			return pts.map(([x, y]) => {
				const p = new s.THREE.Vector3(x, y, 1).applyMatrix4(window.__box.matrixWorld).project(camera);
				const px = [Math.round(rect.left + ((p.x + 1) / 2) * rect.width), Math.round(rect.top + ((1 - p.y) / 2) * rect.height)];
				const el = document.elementFromPoint(px[0], px[1]);
				return { px, canvas: el === renderer.domElement, under: el ? el.tagName + '#' + (el.id || '') : 'nothing' };
			});
		}, pts);
	const enterPts = await facePx([[-1.6, 0.6], [0, 0.65], [1.6, 0.7]]);
	h.check(enterPts.every((p) => p.canvas), `the Enter-section points are on the canvas (${enterPts.map((p) => p.under).join(', ')})`);
	await A.page.mouse.click(...enterPts[0].px);
	await A.page.keyboard.down('Shift');
	await A.page.mouse.click(...enterPts[1].px);
	await A.page.mouse.click(...enterPts[2].px);
	await A.page.keyboard.up('Shift');
	await A.page.keyboard.press('Enter');
	await A.page.waitForTimeout(250);
	const enterCut = await A.page.evaluate(() => {
		let preview;
		window.__tp.test.v1.faceEdit.knifePreview.subscribe((v) => (preview = v))();
		return {
			tris: window.__tp.test.v1.faceEdit.readTriangles(window.__box.geometry).length,
			pending: preview ? preview.points.length : 0,
			focus: document.activeElement?.tagName + '#' + (document.activeElement?.id || '')
		};
	});
	h.check(
		enterCut.tris > viaEnter && !enterCut.pending,
		`Enter ends the cut at the last corner (${viaEnter} -> ${enterCut.tris}, ${enterCut.pending} still pending, focus ${enterCut.focus})`
	);
	const buttonCut0 = await A.page.evaluate(() => {
		window.__tp.test.v1.faceEdit.setFaceOp('knife');
		window.__tp.test.v1.meshToolParams.focusTool('knife');
		return window.__tp.test.v1.faceEdit.readTriangles(window.__box.geometry).length;
	});
	const cutPts = await facePx([[-1.2, 0.25], [0.15, 0.3]]); // the toolbox floats over the right
	h.check(cutPts.every((p) => p.canvas), `the Cut-section points are on the canvas (${cutPts.map((p) => p.under).join(', ')})`);
	await A.page.mouse.click(...cutPts[0].px);
	await A.page.keyboard.down('Shift');
	await A.page.mouse.click(...cutPts[1].px);
	await A.page.keyboard.up('Shift');
	await A.page.waitForTimeout(150);
	const cutButton = A.page.locator('#knife-finish');
	const buttonShown = (await cutButton.count()) > 0;
	h.check(buttonShown, 'the Tool options pane offers a Cut button while a cut is pending (the touch path)');
	const where = await A.page.evaluate(() => {
		const b = document.querySelector('#knife-finish');
		const r = b?.getBoundingClientRect();
		const hidden = [];
		for (let el = b; el; el = el.parentElement) {
			const cs = getComputedStyle(el);
			if (cs.display === 'none' || cs.visibility === 'hidden') hidden.push(el.tagName + '#' + el.id + '.' + String(el.className).slice(0, 30));
		}
		return { rect: r ? [r.x, r.y, r.width, r.height].map(Math.round) : null, hidden, disabled: b?.disabled, vw: innerWidth, vh: innerHeight };
	});
	if (buttonShown) {
		await cutButton.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
		await cutButton.click({ timeout: 5000 }).catch(async () => {
			h.check(false, `the Cut button could not be clicked (${JSON.stringify(where)})`);
			await A.page.evaluate(() => window.__tp.test.v1.faceEdit.knifeFinish());
		});
		await A.page.waitForTimeout(250);
		const buttonCut = await A.page.evaluate(() => window.__tp.test.v1.faceEdit.readTriangles(window.__box.geometry).length);
		h.check(buttonCut > buttonCut0, `...and pressing it cuts (${buttonCut0} -> ${buttonCut})`);
	}
	await A.page.evaluate(() => window.__tp.test.v1.faceEdit.cancelKnife());
	const finalOdd = await oddEdges(A.page);
	h.check(finalOdd === 0, `still watertight after three polyline cuts (${finalOdd} odd edges)`);

	// --- the refusals -------------------------------------------------------
	const refusals = await A.page.evaluate(() => {
		const s = window.__tp?.test.v1;
		const fe = s.faceEdit;
		const count = () => fe.readTriangles(window.__box.geometry).length;
		const before = count();
		// a line that misses the mesh entirely
		const missed = fe.knifeCut([2, 2], [2, 400]) === false;
		const afterMiss = count();
		// a zero-length "cut"
		const tiny = fe.knifeCut([300, 300], [301, 300]) === false;
		return { missed, tiny, untouched: afterMiss === before && count() === before };
	});
	h.check(refusals.missed, 'a line that misses the mesh is refused, with a reason');
	h.check(refusals.tiny, 'a too-short cut is refused');
	h.check(refusals.untouched, '...and neither touched the geometry');

	// --- a TEXTURED mesh keeps a complete mapping ---------------------------
	const textured = await A.page.evaluate(() => {
		const s = window.__tp?.test.v1;
		const fe = s.faceEdit;
		s.commandsHandler.sceneCommand('/create Box 2 2 2');
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		window.__box = g.children[g.children.length - 1];
		fe.exitFaceEdit();
		fe.enterFaceEdit(window.__box.uuid);
		let camera;
		s.globalCamera.subscribe((c) => (camera = c))();
		const p = new s.THREE.Vector3(0, 0, 0).project(camera);
		const centre = [((p.x + 1) / 2) * window.innerWidth, ((1 - p.y) / 2) * window.innerHeight];
		fe.knifeCut([centre[0] - 600, centre[1] + 40], [centre[0] + 600, centre[1] - 40]);
		const geometry = window.__box.geometry;
		const uv = geometry.attributes.uv;
		let nonZero = 0;
		if (uv) for (let i = 0; i < uv.count; i++) if (uv.getX(i) !== 0 || uv.getY(i) !== 0) nonZero++;
		return {
			has: !!uv,
			covers: uv ? uv.count === geometry.attributes.position.count : false,
			nonZero
		};
	});
	h.check(textured.has && textured.covers, 'the cut kept a COMPLETE uv attribute');
	h.check(textured.nonZero > 0, '...with real coordinates (the cut points are interpolated barycentrically)');

	// --- fw-mesh-kernel B6: a cut ALONG a quad's hidden diagonal splits it ---
	// The top face's two triangles share a triangulation diagonal the editor hides. A knife drawn exactly along it
	// crosses no edge; it must still split the quad in two, and the split must survive the commit (stored faces,
	// ids.triFace) — checked by leaving the edit session and entering it again, which re-reads the stored faces.
	await editBox(A.page);
	const diagonal = await A.page.evaluate(() => {
		const s = window.__tp?.test.v1;
		const fe = s.faceEdit;
		let camera;
		s.globalCamera.subscribe((c) => (camera = c))();
		// the knife projects against the CANVAS rect; corners must land on the vertices to its 0.05 px tolerance
		const r = document.querySelector('canvas[data-engine]').getBoundingClientRect();
		const project = (v) => {
			const p = v.clone().project(camera);
			return [r.left + ((p.x + 1) / 2) * r.width, r.top + ((1 - p.y) / 2) * r.height];
		};
		const key = (v) => [v.x, v.y, v.z].map((n) => Math.round(n * 1e4)).join(',');
		const top = fe.readTriangles(window.__box.geometry).filter((t) => t.every((v) => v.y > 0.999));
		const [k0, k1] = [top[0].map(key), top[1].map(key)];
		const shared = top[0].filter((v, i) => k1.includes(k0[i]));
		// the STORED partition (faceCount() is the coplanar Face grouping, which never splits a flat top); the knife cuts
		// through everything under the line (hidden back faces too), so count the TOP faces only
		const topFaces = () => {
			const tris = fe.readTriangles(window.__box.geometry);
			// a mesh nobody has edited stores nothing: then the derived quads are its faces
			const stored = s.meshTopology.readStoredFaces(window.__box.geometry) ??
				[...new Set(tris.map((_, t) => fe.quadOfTriangle(t).sort((x, y) => x - y).join(',')))].map((k) => k.split(',').map(Number));
			return stored.filter((f) => f.every((t) => tris[t].every((v) => v.y > 0.999))).length;
		};
		const faces0 = topFaces();
		const ok = shared.length === 2 && fe.knifeCut(project(shared[0]), project(shared[1]));
		const faces1 = topFaces();
		fe.exitFaceEdit();
		fe.enterFaceEdit(window.__box.uuid);
		const faces2 = topFaces();
		const tris = fe.readTriangles(window.__box.geometry).filter((t) => t.every((v) => v.y > 0.999)).length;
		s.history.undo();
		const facesUndone = topFaces();
		const allUndone = fe.readTriangles(window.__box.geometry).length;
		return { top: top.length, shared: shared.length, faces0, ok, faces1, faces2, tris, facesUndone, allUndone };
	});
	h.check(diagonal.top === 2 && diagonal.shared === 2, `the top quad is two triangles on one diagonal (premise, ${diagonal.top} / ${diagonal.shared})`);
	h.check(diagonal.faces0 === 1, `the top is ONE face (premise, ${diagonal.faces0})`);
	h.check(diagonal.ok, 'a knife along the hidden diagonal COMMITS (it used to say the line crossed nothing)');
	h.check(diagonal.faces1 === 2, `...and splits the top quad in two (${diagonal.faces0} -> ${diagonal.faces1} top faces)`);
	h.check(diagonal.faces2 === 2 && diagonal.tris === 2, `the split SURVIVES leaving and re-entering edit (${diagonal.faces2} top faces, ${diagonal.tris} top triangles: nothing new on the top)`);
	h.check(diagonal.facesUndone === 1 && diagonal.allUndone === 12, `ONE undo joins it back (${diagonal.facesUndone} top face, ${diagonal.allUndone} triangles)`);
	const diagonalOdd = await oddEdges(A.page);
	h.check(diagonalOdd === 0, `watertight after the diagonal cut and undo (${diagonalOdd} odd edges)`);

	// --- and a peer gets it -------------------------------------------------
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	const netUuid = await editBox(A.page);
	const triCountOn = (page, uuid) =>
		page.evaluate((uuid) => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
			const object = g.getObjectByProperty('uuid', uuid);
			return object?.geometry ? window.__tp.test.v1.meshTopology.triangleCountOf(object.geometry) : null;
		}, uuid);
	await h.eventually(
		() => triCountOn(B.page, netUuid),
		(n) => n === 12,
		'B received the box (premise)',
		20000
	);
	await A.page.evaluate(() => {
		const s = window.__tp?.test.v1;
		let camera;
		s.globalCamera.subscribe((c) => (camera = c))();
		const p = new s.THREE.Vector3(0, 0, 0).project(camera);
		const centre = [((p.x + 1) / 2) * window.innerWidth, ((1 - p.y) / 2) * window.innerHeight];
		s.faceEdit.knifeCut([centre[0] - 600, centre[1]], [centre[0] + 600, centre[1]]);
	});
	await h.eventually(
		() => triCountOn(B.page, netUuid),
		(n) => n !== null && n > 12,
		'B receives the cut geometry',
		20000
	);

	// --- mesh-knife-picked: "only picked faces" (Knife options) --------------------
	// The same pick (the top) and the same line on two boxes: with the option on only the top is cut (and its
	// neighbours take the new vertices, so it stays watertight); with it off the line cuts all it crosses.
	const pickedCut = async (/** @type {boolean} */ on) => {
		await A.page.evaluate(() => window.__tp.test.v1.faceEdit.exitFaceEdit?.());
		await editBox(A.page);
		await A.page.evaluate(() => {
			const s = window.__tp.test.v1;
			const tris = s.faceEdit.readTriangles(window.__box.geometry);
			const top = tris.map((t, i) => (t.every((c) => Math.abs(c.y - 1) < 1e-6) ? i : -1)).filter((i) => i >= 0);
			s.faceEdit.faceEditSelectedTris.set(top);
			s.faceEdit.setFaceOp('knife');
			s.meshToolParams.focusTool('knife');
		});
		const box = A.page.locator('#knife-only-picked');
		await box.waitFor({ state: 'visible', timeout: 10000 });
		if ((await box.isChecked()) !== on) await box.click();
		return A.page.evaluate(() => {
			const s = window.__tp.test.v1;
			const fe = s.faceEdit;
			let camera;
			s.globalCamera.subscribe((c) => (camera = c))();
			const v = window.__box.localToWorld(new s.THREE.Vector3(0, 1, 0)).project(camera);
			const mid = [((v.x + 1) / 2) * window.innerWidth, ((1 - v.y) / 2) * window.innerHeight];
			const ok = fe.knifeCut([mid[0] - 600, mid[1]], [mid[0] + 600, mid[1]]);
			const tris = fe.readTriangles(window.__box.geometry);
			const flat = (y) => tris.filter((t) => t.every((c) => Math.abs(c.y - y) < 1e-6)).length;
			return { ok, total: tris.length, top: flat(1), bottom: flat(-1), option: s.meshToolParams.toolParams().knifeOnlyPicked };
		});
	};
	const limited = await pickedCut(true);
	const oddLimited = await oddEdges(A.page);
	const through = await pickedCut(false);
	h.check(limited.option === true && through.option === false, 'the Knife options checkbox "only picked faces" sets the option (on ' + limited.option + ', off ' + through.option + ')');
	h.check(limited.ok && limited.top > 2, `only picked faces: the picked top is cut (${limited.top} triangles on it, ${limited.total} in all)`);
	h.check(oddLimited === 0, `...and the mesh stays watertight (${oddLimited} odd edges): the neighbours take the new vertices`);
	h.check(through.ok && through.total > limited.total, `counterfactual: with the option off the same line cuts more (${through.total} triangles against ${limited.total})`);
	await A.page.evaluate(() => window.__tp.test.v1.meshToolParams.resetToolParams());

	await A.page.evaluate(() => window.__tp.test.v1.faceEdit.exitFaceEdit?.());
	await h.finish(browser);
});
