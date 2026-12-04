// Gizmo orientations (owner feedback, 1 Dec 2026): "Local and world in edit mesh does not correctly
// recognize selected face."
//
// SECTION A: Edit Mesh, Local / World. THE RULE this suite states and measures:
//
//   LOCAL = the picked element's own frame
//     faces     Z = the pick's normal; X / Y lie in the face, lined up with its LONGEST BORDER EDGE
//               (starting from the object's own axes, so the frame turns with the object and with the
//               face, and never depends on the camera or on where the object stands in the world)
//     edges     X = along the edge (the longest one of a multi-pick); Z = the mean normal of the faces
//               that share the picked edges, squared up against X
//     vertices  Z = the mean normal around the picked vertices (corner-angle weighted, so the
//               triangulation of a flat face cannot tilt it); X / Y = the object's own axes laid into
//               that plane. A pick whose normals cancel (every corner of a box) = the object's frame.
//   WORLD = the world axes, in all three tools. three's Resize handles always draw in the gizmo
//           object's own frame, so World has to seat the proxy unturned, not only flip `space`.
//
// What was wrong before (measured on the int-3 union, a 2x1x1 box turned 0.5 / 0.6 / 0.3 rad):
//   - face, Local: Z was the normal, but X / Y were seeded from the WORLD axis least aligned with it,
//     so on a turned object they sat 35 degrees off the face's edges
//   - face / edge, World + Resize: the handles kept the face basis (the proxy stayed turned)
//   - vertex, Local: the proxy was always unturned, so Local and World were the same frame
//
// The frame the handles draw in is read the way three (and the drawn faces) decide it:
//   Move / Rotate: space 'local' -> the gizmo object's quaternion, 'world' -> identity
//   Resize: always the gizmo object's quaternion
//
// SECTION B: object mode, the 'Gizmo orientation' control (World / Local / Face / Custom).
//   - per person, for the session: nothing in storage, nothing in a saved scene, nothing sent
//   - World and Local on one plain object are three's own space; Face / Custom seat the selection pivot
//     TURNED to the frame, and every drag is measured on the object: a move along the frame's axis, a turn
//     about it, one undo step
//   - Face is picked with a real click, on ANOTHER object, and follows that object afterwards
//   - Custom's "turn the gizmo" moves nothing, records nothing, sends nothing
//   - typed values keep their meaning: a pivot seated in a frame still reads 0 rotation, and a turn typed
//     into Rotation Y is about WORLD Y
//   - the resize rule: per-axis resize handles only when the frame is on the object's own axes; otherwise
//     the even resize only and the row says 'Scale along this direction needs Deform or Edit Mesh'
const h = require('./helpers.cjs');

const SCALE_NOTE = 'Scale along this direction needs Deform or Edit Mesh';

/** set the gizmo style and wait until the gizmo wears it */
async function setStyle(page, style) {
	await page.evaluate(async (v) => (await window.__tp.test.v1.gizmoPrefs).gizmoStyle.set(v), style);
	await page.waitForFunction(
		(w) => {
			let tc;
			window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
			return w === 'A' ? !tc?._face : tc?._face?.style === w;
		},
		style,
		{ timeout: 15000 }
	);
	await page.waitForTimeout(200);
}

/** a drawn handle's screen point (the faces' own test seam) */
const handleAt = (page, kind, axis, along) =>
	page.evaluate(
		async ([k, a, al]) => {
			let tc;
			window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
			return (await window.__tp.test.v1.gizmoFaces).handlePoint(tc, k, a || undefined, al ?? 0.7);
		},
		[kind, axis ?? '', along ?? null]
	);

/** press on a point, travel, release (a mouse) */
async function drag(page, from, dx, dy) {
	await page.mouse.move(from.x, from.y);
	await page.waitForTimeout(80);
	await page.mouse.down();
	await page.mouse.move(from.x + dx * 0.3, from.y + dy * 0.3, { steps: 4 });
	await page.mouse.move(from.x + dx, from.y + dy, { steps: 8 });
	await page.waitForTimeout(100);
	await page.mouse.up();
	await page.waitForTimeout(300);
}

/** drag an arrow along its own screen direction by `px` */
async function dragArrow(page, axis, px = 70) {
	const a = await handleAt(page, 'arrows', axis, 0.4);
	const b = await handleAt(page, 'arrows', axis, 0.9);
	if (!a || !b) return false;
	const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
	await drag(page, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, ((b.x - a.x) / len) * px, ((b.y - a.y) / len) * px);
	return true;
}

/** the object's pose, world side */
const poseOf = (page, ref) =>
	page.evaluate((r) => {
		const o = window[r];
		o.updateMatrixWorld(true);
		const T = window.__tp.test.v1.THREE;
		return { pos: o.getWorldPosition(new T.Vector3()).toArray(), quat: o.getWorldQuaternion(new T.Quaternion()).toArray(), scale: o.scale.toArray() };
	}, ref);

/** undo the last entry unless it is a create */
const undoDrag = (page) =>
	page.evaluate(() => {
		const hist = window.__tp.test.v1.history;
		let stack;
		hist.undoStack.subscribe((v) => (stack = v))();
		const top = stack?.at(-1);
		if (!top || top.kind === 'create') return 'skipped';
		hist.undo();
		return top.kind;
	});

/** the orientation state as the suite reads it */
const orient = (page) =>
	page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const T = s.THREE;
		const go = await s.gizmoOrientation;
		const mt = await s.multiTransform;
		const read = (store) => {
			let v;
			store.subscribe((x) => (v = x))();
			return v;
		};
		let tc;
		s.TControls.subscribe((v) => (tc = v))();
		const o = tc?.object;
		const q = o ? o.getWorldQuaternion(new T.Quaternion()) : new T.Quaternion();
		const ax = (v) => new T.Vector3(...v).applyQuaternion(q).toArray();
		return {
			mode: read(go.gizmoOrientation),
			face: read(go.gizmoFace),
			custom: read(go.gizmoCustom),
			picking: read(go.gizmoFacePicking),
			turning: read(go.gizmoFrameTurning),
			note: read(go.gizmoScaleNote),
			chip: read(go.gizmoChipAt),
			pose: read(mt.pivotPose),
			space: tc?.space,
			target: o ? (o.userData?.isMultiPivot ? 'pivot' : o.uuid) : null,
			quat: q.toArray(),
			x: ax([1, 0, 0]),
			y: ax([0, 1, 0]),
			z: ax([0, 0, 1]),
			selected: read(s.selectedObjects)
		};
	});

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
/** degrees between two lines */
const lineDeg = (a, b) => (Math.acos(Math.min(1, Math.abs(dot(a, b) / (len(a) * len(b) || 1)))) * 180) / Math.PI;
/** degrees between two directions */
const dirDeg = (a, b) => (Math.acos(Math.max(-1, Math.min(1, dot(a, b) / (len(a) * len(b) || 1)))) * 180) / Math.PI;
/** the rotation from quaternion a to b as {axis, degrees} (world side: b * a^-1) */
function turnBetween(a, b) {
	const inv = [-a[0], -a[1], -a[2], a[3]];
	const q = [
		b[3] * inv[0] + b[0] * inv[3] + b[1] * inv[2] - b[2] * inv[1],
		b[3] * inv[1] - b[0] * inv[2] + b[1] * inv[3] + b[2] * inv[0],
		b[3] * inv[2] + b[0] * inv[1] - b[1] * inv[0] + b[2] * inv[3],
		b[3] * inv[3] - b[0] * inv[0] - b[1] * inv[1] - b[2] * inv[2]
	];
	const sgn = q[3] < 0 ? -1 : 1;
	const s = Math.hypot(q[0], q[1], q[2]);
	return { axis: s > 1e-9 ? [(q[0] / s) * sgn, (q[1] / s) * sgn, (q[2] / s) * sgn] : [0, 0, 0], degrees: (2 * Math.atan2(s, Math.abs(q[3])) * 180) / Math.PI };
}

/** make the turned 2x1x1 box and keep it on window.__box */
const makeBox = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create Box 2 1 1');
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const box = g.children[g.children.length - 1];
		box.rotation.set(0.5, 0.6, 0.3);
		box.position.set(0, 1.5, 0);
		box.updateMatrixWorld(true);
		window.__box = box;
		// helpers the sections share
		const T = s.THREE;
		window.__gz = {
			controls() {
				let c;
				s.TControls.subscribe((v) => (c = v))();
				return c;
			},
			/** the frame the handles of `tool` draw in, as three decides it */
			frame(tool) {
				const c = this.controls();
				const turned = tool === 'scale' || c.space === 'local';
				const q = turned && c.object ? c.object.quaternion.clone() : new T.Quaternion();
				return { x: new T.Vector3(1, 0, 0).applyQuaternion(q), y: new T.Vector3(0, 1, 0).applyQuaternion(q), z: new T.Vector3(0, 0, 1).applyQuaternion(q), q };
			},
			/** a direction given in the box's own axes, in the world */
			world(x, y, z) {
				return new T.Vector3(x, y, z).applyQuaternion(window.__box.getWorldQuaternion(new T.Quaternion())).normalize();
			},
			/** degrees between two lines (sign of either direction ignored) */
			lineAngle(a, b) {
				return (Math.acos(Math.min(1, Math.abs(a.clone().normalize().dot(b.clone().normalize())))) * 180) / Math.PI;
			},
			/** degrees between two directions */
			angle(a, b) {
				return (Math.acos(Math.max(-1, Math.min(1, a.clone().normalize().dot(b.clone().normalize())))) * 180) / Math.PI;
			},
			/** how far (degrees) a frame is from the world axes */
			offWorld(f) {
				return Math.max(this.angle(f.x, new T.Vector3(1, 0, 0)), this.angle(f.y, new T.Vector3(0, 1, 0)), this.angle(f.z, new T.Vector3(0, 0, 1)));
			},
			/** local positions of the box's top corners (unique) */
			top() {
				const p = window.__box.geometry.attributes.position;
				const seen = new Map();
				for (let i = 0; i < p.count; i++) if (p.getY(i) > 0.49) seen.set([p.getX(i), p.getY(i), p.getZ(i)].map((v) => v.toFixed(4)).join(','), [p.getX(i), p.getY(i), p.getZ(i)]);
				return [...seen.values()];
			}
		};
		return box.uuid;
	});

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');

	// ---------------------------------------------------------------- B0: the chip loads at first need
	// boot-diet-190 (claude:9's row): the chip and the orientation actions are not in the editor boot; they
	// load with the first selection. A press on the chip right after it shows works, in this order:
	// selected -> chip shown -> the press's choice lands. No timing is asserted, only the order.
	// 1.92 C7: styles with axis handles show no chips by default (addendum 3); these rows use the compact pill's chip
	await A.page.evaluate(async () => {
		const p = await window.__tp.test.v1.gizmoPrefs;
		for (const s of ['A', 'B', 'C', 'D']) p.setGizmoChips('compact', s);
	});
	const b0 = await A.page.evaluate(() => {
		const s = window.__tp.test.v1;
		const chipAtBoot = !!document.querySelector('#gizmo-orient-chip');
		window.__b0 = [];
		new MutationObserver((_, obs) => {
			if (!document.querySelector('#gizmo-orient-chip')) return;
			window.__b0.push('chip');
			obs.disconnect();
		}).observe(document.body, { childList: true, subtree: true });
		s.commandsHandler.sceneCommand('/create Box 1 1 1');
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const b = g.children[g.children.length - 1];
		// in view (the chip sits beside the gizmo on screen); deleted again before section A
		window.__b0box = b.uuid;
		s.objectActions.selectObject(b.uuid, true);
		window.__b0.push('selected');
		return { chipAtBoot };
	});
	h.check(!b0.chipAtBoot, 'B0 premise: no orientation chip in the page before anything is selected (it is not in the boot)');
	const b0chip = A.page.locator('#gizmo-orient-chip');
	await b0chip.click(); // waits only for the chip to be there: the first press, right after it shows
	await A.page.evaluate(async () => {
		const go = await window.__tp.test.v1.gizmoOrientation;
		go.gizmoOrientation.subscribe((m) => m === 'local' && !window.__b0.includes('local') && window.__b0.push('local'));
	});
	await A.page.getByRole('menuitemcheckbox', { name: /^Local/ }).or(A.page.getByRole('menuitem', { name: /^Local/ })).first().click();
	await A.page.waitForFunction(() => window.__b0.includes('local'), null, { timeout: 10000 }).catch(() => {});
	const b0order = await A.page.evaluate(() => window.__b0.join(' > '));
	h.check(b0order === 'selected > chip > local', `B0 the first press on the chip right after the first selection chooses the frame, in order (${b0order})`);
	// Escape leaves a face pick armed through the lazily loaded actions
	await A.page.evaluate(async () => (await window.__tp.test.v1.orientationActions).startGizmoFacePick());
	await A.page.keyboard.press('Escape');
	const b0esc = await A.page.evaluate(async () => {
		const go = await window.__tp.test.v1.gizmoOrientation;
		let v;
		go.gizmoFacePicking.subscribe((x) => (v = x))();
		return v;
	});
	h.check(b0esc === false, `B0 Escape leaves a face pick armed through the lazily loaded actions (picking ${b0esc})`);
	await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		(await s.orientationActions).chooseOrientation('world');
		s.objectActions.deleteObjectsByUuid([window.__b0box]);
		s.objectActions.deselectObject();
	});
	await A.page.waitForTimeout(250);

	await makeBox(A.page);

	// ---------------------------------------------------------------- A1: faces
	const face = await A.page.evaluate(() => {
		const s = window.__tp.test.v1;
		const T = s.THREE;
		const fe = s.faceEdit;
		const gz = window.__gz;
		const box = window.__box;
		fe.faceGizmoSpace.set('local');
		fe.enterFaceEdit(box.uuid);
		const faces = fe.currentFaces();
		const top = faces.findIndex((f) => f.normal.y > 0.9);
		fe.pickFaceUnit(faces[top].triIndices[0]);
		fe.attachFaceGizmo();
		const c = gz.controls();
		const out = { seated: c.object?.userData?.isFaceProxy === true };
		let f = gz.frame('translate');
		out.zOffNormal = gz.angle(f.z, gz.world(0, 1, 0));
		// the top face is 2 x 1: its long edges run along the box's own X, its short ones along its Z
		out.xOffLongEdge = Math.min(gz.lineAngle(f.x, gz.world(1, 0, 0)), gz.lineAngle(f.y, gz.world(1, 0, 0)));
		out.localFrameInObject = box.getWorldQuaternion(new T.Quaternion()).invert().multiply(f.q).toArray();
		// World: every tool draws on the world axes (Resize included)
		fe.faceGizmoSpace.set('world');
		out.worldMove = gz.offWorld(gz.frame('translate'));
		out.worldResize = gz.offWorld(gz.frame('scale'));
		// ... and a World Resize drag along the gizmo's X stretches along WORLD X
		// (the cap's corners are followed by attribute index: a world stretch lifts them out of the box's top plane)
		fe.onFaceGizmoDragChanged(true);
		const capIndices = [];
		{
			const p = box.geometry.attributes.position;
			for (let i = 0; i < p.count; i++) if (p.getY(i) > 0.49) capIndices.push(i);
		}
		const extentAlong = (dir) => {
			const p = box.geometry.attributes.position;
			const pts = capIndices.map((i) => box.localToWorld(new T.Vector3().fromBufferAttribute(p, i)).dot(dir));
			return Math.max(...pts) - Math.min(...pts);
		};
		const wx = new T.Vector3(1, 0, 0);
		const wy = new T.Vector3(0, 1, 0);
		const before = { x: extentAlong(wx), y: extentAlong(wy) };
		c.object.scale.set(2, 1, 1);
		fe.onFaceGizmoMoved();
		out.worldResizeX = extentAlong(wx) / before.x;
		out.worldResizeY = extentAlong(wy) / before.y;
		fe.cancelFaceGrab();
		fe.faceGizmoSpace.set('local');
		fe.attachFaceGizmo();

		// the frame turns WITH the object: same face, object turned elsewhere, same frame in the object's axes
		box.rotation.set(-0.8, 0.1, 1.1);
		box.updateMatrixWorld(true);
		fe.attachFaceGizmo();
		f = gz.frame('translate');
		const again = box.getWorldQuaternion(new T.Quaternion()).invert().multiply(f.q);
		out.followsObject = (2 * Math.acos(Math.min(1, Math.abs(again.dot(new T.Quaternion(...out.localFrameInObject)))))) * (180 / Math.PI);
		box.rotation.set(0.5, 0.6, 0.3);
		box.updateMatrixWorld(true);
		fe.attachFaceGizmo();

		// the frame turns WITH the face: twist the cap 25 degrees about its own normal, commit, read again
		fe.onFaceGizmoDragChanged(true);
		c.object.quaternion.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), (25 * Math.PI) / 180));
		fe.onFaceGizmoMoved();
		fe.onFaceGizmoDragChanged(false);
		const cap = gz.top();
		// the cap's long edge, in the world: the pair of top corners 2 apart
		let long = null;
		for (let i = 0; i < cap.length; i++)
			for (let j = i + 1; j < cap.length; j++) {
				const d = new T.Vector3(...cap[i]).sub(new T.Vector3(...cap[j]));
				if (Math.abs(d.length() - 2) < 1e-3) long = d;
			}
		out.capCorners = cap.length;
		out.twistSeated = c.object?.userData?.isFaceProxy === true;
		f = gz.frame('translate');
		const longWorld = long ? long.clone().transformDirection(box.matrixWorld) : null;
		out.twistOffEdge = longWorld ? Math.min(gz.lineAngle(f.x, longWorld), gz.lineAngle(f.y, longWorld)) : 999;
		out.twistOffObject = Math.min(gz.lineAngle(f.x, gz.world(1, 0, 0)), gz.lineAngle(f.y, gz.world(1, 0, 0)));
		out.twistZ = gz.angle(f.z, gz.world(0, 1, 0));
		s.history.undo();
		fe.exitFaceEdit();
		out.spaceAfterExit = c.space;
		return out;
	});
	h.check(face.seated, 'A1 a picked face seats the gizmo');
	h.check(face.zOffNormal < 0.1, `A1 Local, face: the gizmo's Z is the face normal (${face.zOffNormal.toFixed(2)} deg off)`);
	h.check(face.xOffLongEdge < 0.1, `A1 Local, face on a turned object: X / Y run along the face's own edges (${face.xOffLongEdge.toFixed(2)} deg off the long edge)`);
	h.check(face.worldMove < 0.1, `A1 World, face: Move / Rotate draw on the world axes (${face.worldMove.toFixed(2)} deg off)`);
	h.check(face.worldResize < 0.1, `A1 World, face: Resize draws on the world axes too (${face.worldResize.toFixed(2)} deg off)`);
	h.check(Math.abs(face.worldResizeX - 2) < 1e-3 && Math.abs(face.worldResizeY - 1) < 1e-3, `A1 World, face: a Resize drag on the gizmo's X stretches along world X only (x ${face.worldResizeX.toFixed(3)}, y ${face.worldResizeY.toFixed(3)})`);
	h.check(face.followsObject < 0.1, `A1 Local, face: the frame turns with the object (${face.followsObject.toFixed(2)} deg apart in the object's own axes after the object turned)`);
	h.check(face.capCorners === 4 && face.twistSeated && face.twistZ < 0.1 && face.twistOffEdge < 0.1, `A1 Local, face twisted 25 deg in its plane: X / Y follow the face's edges (${face.twistOffEdge.toFixed(2)} deg off them, ${face.twistOffObject.toFixed(2)} deg off the object's axes)`);
	h.check(face.spaceAfterExit === 'world', 'A1 leaving Edit Mesh hands the shared gizmo back in world space');

	// ---------------------------------------------------------------- A2: edges
	const edge = await A.page.evaluate(() => {
		const s = window.__tp.test.v1;
		const T = s.THREE;
		const fe = s.faceEdit;
		const gz = window.__gz;
		const box = window.__box;
		fe.faceGizmoSpace.set('local');
		fe.enterFaceEdit(box.uuid);
		fe.setFaceSubmode('edges');
		// the top face's edge at x = -1 (it runs along the box's own Z; its faces are top and -X)
		const tris = fe.readTriangles(box.geometry);
		let key = null;
		for (let ti = 0; ti < tris.length && !key; ti++) {
			const t = tris[ti];
			if (!t.every((v) => v.y > 0.49)) continue;
			const centre = t[0].clone().add(t[1]).add(t[2]).multiplyScalar(1 / 3);
			for (let e = 0; e < 3 && !key; e++) {
				const a = t[e];
				const b = t[(e + 1) % 3];
				if (a.x > -0.99 || b.x > -0.99) continue;
				const k = fe.pickEdgeAt(ti, centre.clone().lerp(a.clone().add(b).multiplyScalar(0.5), 0.95));
				if (k) key = k;
			}
		}
		if (!key) return { picked: false };
		fe.pickEdge(key, false);
		fe.attachFaceGizmo();
		const c = gz.controls();
		const out = { picked: fe.edgeSelectionSize() === 1, seated: c.object?.userData?.isFaceProxy === true };
		const f = gz.frame('translate');
		out.xOffEdge = gz.lineAngle(f.x, gz.world(0, 0, 1));
		out.zOffNormal = gz.angle(f.z, gz.world(-1, 1, 0));
		fe.faceGizmoSpace.set('world');
		out.worldMove = gz.offWorld(gz.frame('translate'));
		out.worldResize = gz.offWorld(gz.frame('scale'));
		fe.faceGizmoSpace.set('local');
		out.backLocal = gz.lineAngle(gz.frame('scale').x, gz.world(0, 0, 1));
		fe.exitFaceEdit();
		return out;
	});
	h.check(edge.picked && edge.seated, 'A2 a picked edge seats the gizmo');
	h.check(edge.xOffEdge < 0.1, `A2 Local, edge: X runs along the edge (${edge.xOffEdge?.toFixed(2)} deg off)`);
	h.check(edge.zOffNormal < 0.1, `A2 Local, edge: Z is the mean normal of the two faces that share it (${edge.zOffNormal?.toFixed(2)} deg off)`);
	h.check(edge.worldMove < 0.1 && edge.worldResize < 0.1, `A2 World, edge: every tool draws on the world axes (Move ${edge.worldMove?.toFixed(2)}, Resize ${edge.worldResize?.toFixed(2)} deg off)`);
	h.check(edge.backLocal < 0.1, `A2 back to Local re-seats the edge frame (${edge.backLocal?.toFixed(2)} deg off)`);

	// ---------------------------------------------------------------- A3: vertices
	const vert = await A.page.evaluate(() => {
		const s = window.__tp.test.v1;
		const T = s.THREE;
		const me = s.meshEdit;
		const fe = s.faceEdit;
		const gz = window.__gz;
		const box = window.__box;
		fe.faceGizmoSpace.set('local');
		me.enterEditMode(box.uuid);
		// index -> local position of every handle
		const rows = [];
		for (let i = 0; i < 64; i++) {
			me.selectHandle(i);
			const p = me.vertexSelectionWorldPoint();
			if (!p) break;
			rows.push([i, box.worldToLocal(p.clone())]);
		}
		me.clearVertexSelection();
		const at = (x, y, z) => rows.reduce((best, cur) => (cur[1].distanceTo(new T.Vector3(x, y, z)) < best[1].distanceTo(new T.Vector3(x, y, z)) ? cur : best))[0];
		const c = gz.controls();
		const out = { handles: rows.length };
		// one corner: Z = the corner's normal (three faces meet there: +X, +Y, +Z)
		me.selectHandle(at(1, 0.5, 0.5));
		out.seated = c.object?.userData?.isVertexProxy === true;
		let f = gz.frame('translate');
		out.cornerZ = gz.angle(f.z, gz.world(1, 1, 1));
		out.localOffWorld = gz.offWorld(f);
		fe.faceGizmoSpace.set('world');
		out.worldMove = gz.offWorld(gz.frame('translate'));
		out.worldResize = gz.offWorld(gz.frame('scale'));
		fe.faceGizmoSpace.set('local');
		// the four top corners: Z = the top face's normal, and a turn about it keeps the cap in its plane
		const four = [at(-1, 0.5, -0.5), at(1, 0.5, -0.5), at(1, 0.5, 0.5), at(-1, 0.5, 0.5)];
		me.selectHandle(four[0]);
		for (const i of four.slice(1)) me.toggleVertexSelection(i);
		f = gz.frame('translate');
		out.topZ = gz.angle(f.z, gz.world(0, 1, 0));
		s.objectActions.setTransformMode('rotate');
		me.onProxyDragChanged(true);
		c.object.quaternion.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), Math.PI / 2));
		me.onProxyMoved();
		me.onProxyDragChanged(false);
		const cap = gz.top();
		out.capCorners = cap.length;
		const span = (k) => Math.max(...cap.map((p) => p[k])) - Math.min(...cap.map((p) => p[k]));
		out.capX = span(0);
		out.capZ = span(2);
		s.history.undo();
		s.objectActions.setTransformMode('translate');
		// every corner: the normals cancel, Local falls back to the object's own frame
		me.selectAllVerts();
		f = gz.frame('translate');
		out.allOffObject = Math.max(gz.angle(f.x, gz.world(1, 0, 0)), gz.angle(f.y, gz.world(0, 1, 0)), gz.angle(f.z, gz.world(0, 0, 1)));
		me.exitEditMode();
		return out;
	});
	h.check(vert.handles === 8 && vert.seated, `A3 a picked vertex seats the gizmo (${vert.handles} handles)`);
	h.check(vert.cornerZ < 0.1, `A3 Local, one corner: Z is the corner's normal (${vert.cornerZ.toFixed(2)} deg off)`);
	h.check(vert.localOffWorld > 5, `A3 Local and World are different frames on a turned object (${vert.localOffWorld.toFixed(2)} deg apart)`);
	h.check(vert.worldMove < 0.1 && vert.worldResize < 0.1, `A3 World, vertex: every tool draws on the world axes (Move ${vert.worldMove.toFixed(2)}, Resize ${vert.worldResize.toFixed(2)} deg off)`);
	h.check(vert.topZ < 0.1, `A3 Local, the four top corners: Z is the top face's normal (${vert.topZ.toFixed(2)} deg off)`);
	h.check(vert.capCorners === 4 && Math.abs(vert.capX - 1) < 1e-3 && Math.abs(vert.capZ - 2) < 1e-3, `A3 Local, a quarter turn about the gizmo's Z keeps the cap in its plane (${vert.capCorners} top corners, now ${vert.capX.toFixed(3)} x ${vert.capZ.toFixed(3)})`);
	h.check(vert.allOffObject < 0.1, `A3 Local, every corner picked (normals cancel): the object's own frame (${vert.allOffObject.toFixed(2)} deg off)`);

	// ================================================================ SECTION B: object mode
	// two boxes: P (the turned 2x1x1 of section A, selected) and Q (another object, turned another way)
	const ids = await A.page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create Box 1 1 1');
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const q = g.children[g.children.length - 1];
		q.position.set(2.6, 1.2, 0.4);
		q.rotation.set(0.25, -0.45, 0.7);
		q.updateMatrixWorld(true);
		window.__q = q;
		window.__p = window.__box;
		// capture everything this page would send from here on
		window.__sent = [];
		let original;
		s.peers.subscribe((v) => (original = v))();
		s.peers.set({ ...(original ?? {}), peer: { id: 'me' }, send: (m) => window.__sent.push(m) });
		s.objectActions.selectObject(window.__p.uuid, true);
		return { p: window.__p.uuid, q: q.uuid };
	});
	await A.page.waitForTimeout(400);
	await setStyle(A.page, 'B');

	// ---- B1: the default, and where the choice lives
	let o = await orient(A.page);
	h.check(o.mode === 'world' && o.target === ids.p && o.space === 'world', `B1 the default is World, on three's own world space (${o.mode}, ${o.space})`);
	const stored = await A.page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((k) => /orient|gizmoFace|gizmoCustom/i.test(k)));

	// ---- B2: Local on one object = three's own local space; a drag on X moves along the object's own X
	await A.page.evaluate(async () => (await window.__tp.test.v1.orientationActions).chooseOrientation('local'));
	await A.page.waitForTimeout(250);
	o = await orient(A.page);
	h.check(o.mode === 'local' && o.target === ids.p && o.space === 'local', `B2 Local on one plain object: the gizmo stays on the object, in its local space (${o.target === ids.p ? 'object' : o.target}, ${o.space})`);
	let before = await poseOf(A.page, '__p');
	const ownX = await A.page.evaluate(() => window.__gz.world(1, 0, 0).toArray());
	await dragArrow(A.page, 'X');
	let after = await poseOf(A.page, '__p');
	let moved = sub(after.pos, before.pos);
	h.check(len(moved) > 0.05 && lineDeg(moved, ownX) < 0.5, `B2 Local: the X arrow moves the object along its own X (${len(moved).toFixed(3)} m, ${lineDeg(moved, ownX).toFixed(2)} deg off)`);
	await undoDrag(A.page);
	after = await poseOf(A.page, '__p');
	h.check(len(sub(after.pos, before.pos)) < 1e-6, 'B2 one undo puts it back');

	// ---- B3: Face, picked with a real click on ANOTHER object
	// premise for "sends nothing": after an undo, Scene's change handler re-states the restored pose once, at the
	// gizmo's next change event (an idempotent move of the pose the object already has, older than this lane;
	// measured here: it left on the space flip that follows Local). Let it leave first, so what is counted
	// below is the orientation choice and the pick alone.
	await A.page.evaluate(() => {
		let tc;
		window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
		tc.dispatchEvent({ type: 'change' });
	});
	await A.page.waitForTimeout(300);
	const sentBeforePick = await A.page.evaluate(() => window.__sent.length);
	await A.page.evaluate(async () => (await window.__tp.test.v1.orientationActions).chooseOrientation('face'));
	await A.page.waitForTimeout(200);
	o = await orient(A.page);
	h.check(o.mode === 'face' && o.picking && !o.face && o.target === ids.p && o.space === 'world', `B3 Face with nothing picked yet arms the pick and stays on the world axes (picking ${o.picking}, ${o.space})`);
	// a face of Q the camera can see: its centre, and its normal in Q's own axes
	const aim = await A.page.evaluate(() => {
		const s = window.__tp.test.v1;
		const T = s.THREE;
		let cam;
		s.globalCamera.subscribe((v) => (cam = v))();
		const q = window.__q;
		q.updateMatrixWorld(true);
		const eye = cam.getWorldPosition(new T.Vector3());
		for (const n of [[0, 1, 0], [1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1], [0, -1, 0]]) {
			const centre = q.localToWorld(new T.Vector3(n[0] * 0.5, n[1] * 0.5, n[2] * 0.5));
			const out = new T.Vector3(...n).applyQuaternion(q.getWorldQuaternion(new T.Quaternion()));
			if (out.dot(eye.clone().sub(centre).normalize()) < 0.35) continue;
			const ray = new T.Raycaster(eye, centre.clone().sub(eye).normalize());
			const hit = ray.intersectObjects([q, window.__p], true)[0];
			if (!hit || hit.object !== q || hit.point.distanceTo(centre) > 0.02) continue;
			return { world: centre.toArray(), normal: out.toArray(), local: n };
		}
		return null;
	});
	h.check(!!aim, `B3 premise: a face of the other object faces the camera (${aim ? aim.local : 'none'})`);
	if (aim) {
		const px = await h.projectPoint(A.page, aim.world);
		await A.page.mouse.click(px.x, px.y);
		await A.page.waitForTimeout(400);
	}
	o = await orient(A.page);
	h.check(o.face?.uuid === ids.q && !o.picking && o.mode === 'face', `B3 a click on the other object's face takes it (${o.face?.name ?? 'nothing'})`);
	h.check(o.selected.length === 1 && o.selected[0] === ids.p, 'B3 the pick click selects nothing: the selection is still the first object');
	h.check(o.target === 'pivot' && o.space === 'local', `B3 the gizmo is seated on the selection pivot, turned (${o.target}, ${o.space})`);
	const qAxes = await A.page.evaluate(() => {
		const T = window.__tp.test.v1.THREE;
		const q = window.__q.getWorldQuaternion(new T.Quaternion());
		return [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((v) => new T.Vector3(...v).applyQuaternion(q).toArray());
	});
	const edgeOff = aim ? Math.min(...qAxes.map((a) => lineDeg(o.x, a))) : 999;
	h.check(!!aim && dirDeg(o.z, aim.normal) < 0.1 && edgeOff < 0.1, `B3 the gizmo's Z is that face's normal and X runs along its edge (${aim ? dirDeg(o.z, aim.normal).toFixed(2) : '-'} / ${edgeOff.toFixed(2)} deg off)`);
	h.check(o.pose && o.pose.rot.every((r) => Math.abs(r) < 1e-9), `B3 typed values: the turned pivot still reads 0 rotation (${o.pose?.rot.map((r) => r.toFixed(3))})`);
	h.check(o.note === SCALE_NOTE, `B3 the resize rule: this frame is not on the object's own axes, the row says so ("${o.note}")`);
	const kindsB = await A.page.evaluate(async () => {
		let tc;
		window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
		tc.getHelper().updateMatrixWorld(true);
		return (await window.__tp.test.v1.gizmoFaces).describeFace(tc._face).filter((x) => x.visible && x.mode === 'scale').map((x) => x.kind + ':' + x.axis);
	});
	h.check(kindsB.length === 1 && kindsB[0] === 'knob:XYZ', `B3 the resize rule, all in one: only the even resize knob is offered (${kindsB})`);
	const pickSent = await A.page.evaluate((n) => window.__sent.slice(n).map((m) => m.type), sentBeforePick);
	if (pickSent.length) console.log('  sent during the pick:', JSON.stringify(await A.page.evaluate((n) => window.__sent.slice(n, n + 3), sentBeforePick)).slice(0, 600));
	h.check(pickSent.length === 0, `B3 choosing Face and picking it sends nothing (${pickSent})`);
	// a drag on Z moves the object along the picked face's normal; a ring turns it about that normal
	before = await poseOf(A.page, '__p');
	await dragArrow(A.page, 'Z');
	after = await poseOf(A.page, '__p');
	moved = sub(after.pos, before.pos);
	h.check(!!aim && len(moved) > 0.05 && lineDeg(moved, aim.normal) < 0.5 && turnBetween(before.quat, after.quat).degrees < 1e-3, `B3 the Z arrow moves the object along the other object's face normal (${len(moved).toFixed(3)} m, ${aim ? lineDeg(moved, aim.normal).toFixed(2) : '-'} deg off), no turn`);
	const moveMsgs = await A.page.evaluate((uuid) => window.__sent.filter((m) => m.type === 'move' && m.uuid === uuid).length, ids.p);
	h.check(moveMsgs >= 1, `B3 the drag is the ordinary move message (${moveMsgs})`);
	h.check((await undoDrag(A.page)) !== 'skipped' && len(sub((await poseOf(A.page, '__p')).pos, before.pos)) < 1e-6, 'B3 one undo puts it back');
	before = await poseOf(A.page, '__p');
	const ringAt = await handleAt(A.page, 'rings', 'Z', 0.5);
	if (ringAt) await drag(A.page, ringAt, 50, 30);
	after = await poseOf(A.page, '__p');
	let turn = turnBetween(before.quat, after.quat);
	h.check(!!aim && !!ringAt && turn.degrees > 2 && lineDeg(turn.axis, aim.normal) < 0.5 && len(sub(after.pos, before.pos)) < 1e-6, `B3 the Z ring turns the object about that normal, in place (${turn.degrees.toFixed(1)} deg, axis ${aim ? lineDeg(turn.axis, aim.normal).toFixed(2) : '-'} deg off)`);
	await undoDrag(A.page);
	// the frame follows the object the face is on
	const followed = await A.page.evaluate(async (n) => {
		const s = window.__tp.test.v1;
		const T = s.THREE;
		window.__q.rotation.z += 0.6;
		window.__q.updateMatrixWorld(true);
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
		let tc;
		s.TControls.subscribe((v) => (tc = v))();
		const z = new T.Vector3(0, 0, 1).applyQuaternion(tc.object.getWorldQuaternion(new T.Quaternion()));
		const now = new T.Vector3(...n).applyQuaternion(window.__q.getWorldQuaternion(new T.Quaternion()));
		return (Math.acos(Math.min(1, z.dot(now))) * 180) / Math.PI;
	}, aim?.local ?? [0, 1, 0]);
	h.check(followed < 0.1, `B3 the frame follows the object the face is on (${followed.toFixed(2)} deg off after it turned)`);
	// three's own gizmo (style A): only the even resize handle is drawn and hit
	await setStyle(A.page, 'A');
	const stock = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		s.objectActions.setTransformMode('scale');
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		let tc;
		s.TControls.subscribe((v) => (tc = v))();
		tc.getHelper().updateMatrixWorld(true);
		const names = (set) => [...new Set(set.children.filter((c) => c.visible).map((c) => c.name))].sort();
		const out = { drawn: names(tc._gizmo.gizmo.scale), hit: names(tc._gizmo.picker.scale), only: tc.uniformScaleOnly };
		s.objectActions.setTransformMode('translate');
		return out;
	});
	h.check(stock.only && stock.drawn.join() === 'XYZ' && stock.hit.join() === 'XYZ', `B3 the resize rule, three's own gizmo: only the even handle is drawn and hit (drawn ${stock.drawn}, hit ${stock.hit})`);
	await setStyle(A.page, 'B');
	// a face of the object ITSELF is on its own axes: the per-axis resize handles are back
	const own = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const T = s.THREE;
		const go = await s.gizmoOrientation;
		const p = window.__p;
		p.updateMatrixWorld(true);
		const ray = new T.Raycaster(p.localToWorld(new T.Vector3(3, 0.1, 0.2)), new T.Vector3(-1, 0, 0).applyQuaternion(p.getWorldQuaternion(new T.Quaternion())));
		const hit = ray.intersectObject(p, true)[0];
		const ok = !!hit && go.pickGizmoFace(hit, 'itself');
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		let tc;
		s.TControls.subscribe((v) => (tc = v))();
		tc.getHelper().updateMatrixWorld(true);
		let note;
		go.gizmoScaleNote.subscribe((v) => (note = v))();
		const cubes = (await s.gizmoFaces).describeFace(tc._face).filter((x) => x.visible && x.kind === 'cubes').length;
		const z = new T.Vector3(0, 0, 1).applyQuaternion(tc.object.getWorldQuaternion(new T.Quaternion()));
		return { ok, note, cubes, zOff: (Math.acos(Math.min(1, z.dot(window.__gz.world(1, 0, 0)))) * 180) / Math.PI };
	});
	h.check(own.ok && own.zOff < 0.1 && own.note === '' && own.cubes === 3, `B3 a face of the object itself lines up with its own axes: the three resize cubes are offered, no note (${own.cubes} cubes, "${own.note}")`);

	// ---- B4: Custom
	const faceFrame = (await orient(A.page)).quat;
	await A.page.evaluate(async () => (await window.__tp.test.v1.orientationActions).chooseOrientation('custom'));
	await A.page.waitForTimeout(250);
	o = await orient(A.page);
	const startsFromFace = turnBetween(faceFrame, o.custom).degrees < 0.01 && Math.abs(o.custom[3]) < 1 - 1e-6;
	h.check(o.mode === 'custom' && startsFromFace && o.target === 'pivot', `B4 Custom, still unturned, starts from the frame the handles were in (${o.custom.map((v) => v.toFixed(3))})`);
	await A.page.evaluate(async () => (await window.__tp.test.v1.orientationActions).resetCustomFrame());
	await A.page.waitForTimeout(200);
	o = await orient(A.page);
	h.check(Math.abs(o.custom[3]) > 1 - 1e-9 && dirDeg(o.x, [1, 0, 0]) < 0.1 && dirDeg(o.z, [0, 0, 1]) < 0.1, 'B4 Reset puts the custom frame back on the world axes');
	await A.page.evaluate(async () => (await window.__tp.test.v1.orientationActions).setCustomEuler([0, 0, Math.PI / 4]));
	await A.page.waitForTimeout(200);
	o = await orient(A.page);
	h.check(dirDeg(o.x, [Math.SQRT1_2, Math.SQRT1_2, 0]) < 0.1 && dirDeg(o.z, [0, 0, 1]) < 0.1, `B4 typed frame angles turn the handles (Z 45 deg: X at ${o.x.map((v) => v.toFixed(3))})`);
	// turn the gizmo only: nothing moves, nothing is recorded, nothing is sent
	const quiet = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		let stack;
		s.history.undoStack.subscribe((v) => (stack = v))();
		(await s.orientationActions).toggleFrameTurning();
		return { undo: stack.length, sent: window.__sent.length };
	});
	await A.page.waitForTimeout(200);
	before = await poseOf(A.page, '__p');
	const customBefore = (await orient(A.page)).custom;
	const ringY = await handleAt(A.page, 'rings', 'Y', 0.5);
	if (ringY) await drag(A.page, ringY, 60, 25);
	after = await poseOf(A.page, '__p');
	o = await orient(A.page);
	const afterQuiet = await A.page.evaluate(() => {
		let stack;
		window.__tp.test.v1.history.undoStack.subscribe((v) => (stack = v))();
		return { undo: stack.length, sent: window.__sent.length };
	});
	const frameTurn = turnBetween(customBefore, o.custom).degrees;
	h.check(!!ringY && o.turning && frameTurn > 2, `B4 "turn the gizmo": a ring drag turns the custom frame (${frameTurn.toFixed(1)} deg)`);
	h.check(len(sub(after.pos, before.pos)) === 0 && before.quat.every((v, i) => v === after.quat[i]) && len(sub(after.scale, before.scale)) === 0, 'B4 ...and the object does not move, turn or resize (its pose is bit for bit the same)');
	h.check(afterQuiet.undo === quiet.undo && afterQuiet.sent === quiet.sent, `B4 ...nothing is recorded and nothing is sent (undo ${quiet.undo} -> ${afterQuiet.undo}, sent ${quiet.sent} -> ${afterQuiet.sent})`);
	await A.page.evaluate(async () => (await window.__tp.test.v1.orientationActions).toggleFrameTurning());
	await A.page.waitForTimeout(200);
	o = await orient(A.page);
	before = await poseOf(A.page, '__p');
	const customX = o.x;
	await dragArrow(A.page, 'X');
	after = await poseOf(A.page, '__p');
	moved = sub(after.pos, before.pos);
	h.check(!o.turning && len(moved) > 0.05 && lineDeg(moved, customX) < 0.5, `B4 Done: the X arrow now moves the object along the turned frame's X (${len(moved).toFixed(3)} m, ${lineDeg(moved, customX).toFixed(2)} deg off)`);
	await undoDrag(A.page);

	// ---- B5: per person, for the session: not stored, not in a saved scene
	const kept = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const keys = [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((k) => /orient|gizmoFace|gizmoCustom/i.test(k));
		let text = '';
		try {
			const sessions = await s.sessions;
			const payload = await sessions.buildSessionPayload?.();
			text = JSON.stringify(payload ?? {});
		} catch (e) {
			text = 'ERR ' + e;
		}
		return { keys, built: text.length > 100 && !text.startsWith('ERR'), inScene: /gizmoOrientation|gizmoFace|gizmoCustom|"orientation"/.test(text), err: text.startsWith('ERR') ? text.slice(0, 120) : '' };
	});
	h.check(stored.length === 0 && kept.keys.length === 0, `B5 nothing about the orientation is in storage (${[...stored, ...kept.keys]})`);
	h.check(kept.built && !kept.inScene, `B5 nothing about it is in a saved scene (${kept.err || 'payload built, no orientation field'})`);

	// ---- B6: a set. Local = the axes of the object selected last; typed values keep their meaning
	await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		(await s.orientationActions).chooseOrientation('local');
		s.objectActions.applySelectionSet([window.__p.uuid, window.__q.uuid]);
	});
	await A.page.waitForTimeout(300);
	o = await orient(A.page);
	const qNow = await A.page.evaluate(() => {
		const T = window.__tp.test.v1.THREE;
		return new T.Vector3(1, 0, 0).applyQuaternion(window.__q.getWorldQuaternion(new T.Quaternion())).toArray();
	});
	h.check(o.target === 'pivot' && o.space === 'local' && dirDeg(o.x, qNow) < 0.1, `B6 Local on a set: the handles take the axes of the object selected last (${dirDeg(o.x, qNow).toFixed(2)} deg off)`);
	h.check(o.pose.rot.every((r) => Math.abs(r) < 1e-9) && o.note === SCALE_NOTE, `B6 the set's rows read 0 rotation, and the resize rule holds for a set whose members are turned differently ("${o.note}")`);
	before = await poseOf(A.page, '__p');
	const typed = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const mt = await s.multiTransform;
		const ok = mt.applyPivotTransform((pivot) => {
			pivot.rotation.y = 0.5;
		});
		let pose;
		mt.pivotPose.subscribe((v) => (pose = v))();
		return { ok, rot: pose.rot };
	});
	after = await poseOf(A.page, '__p');
	turn = turnBetween(before.quat, after.quat);
	h.check(typed.ok && Math.abs(turn.degrees - (0.5 * 180) / Math.PI) < 0.01 && lineDeg(turn.axis, [0, 1, 0]) < 0.01, `B6 a turn typed into the set's Rotation Y is about WORLD Y, whatever the handles' frame (${turn.degrees.toFixed(2)} deg, axis ${lineDeg(turn.axis, [0, 1, 0]).toFixed(3)} deg off)`);
	h.check(Math.abs(typed.rot[1] - 0.5) < 1e-6 && Math.abs(typed.rot[0]) < 1e-6 && Math.abs(typed.rot[2]) < 1e-6, `B6 ...and the row reads back what was typed (${typed.rot.map((r) => r.toFixed(3))})`);
	await A.page.evaluate(() => {
		const s = window.__tp.test.v1;
		const p = window.__p;
		// put P back where the typed turn found it (the panel seals its own undo step; here the pose is restored by hand)
		s.objectActions.selectObject(p.uuid, true);
	});
	await A.page.waitForTimeout(250);

	// ---- B7: the control on the gizmo itself (the chip) and in the Inspector's Transform block
	await A.page.evaluate(async () => (await window.__tp.test.v1.orientationActions).chooseOrientation('world'));
	await A.page.waitForTimeout(300);
	const chip = A.page.locator('#gizmo-orient-chip');
	const chipBox = await chip.boundingBox().catch(() => null);
	const chipState = await chip.getAttribute('data-orientation').catch(() => null);
	h.check(!!chipBox && chipState === 'world', `B7 the chip sits on the gizmo and names the frame (${chipState})`);
	// it covers no handle: every drawn handle's aim point lies outside it
	const handles = [];
	for (const [kind, axis] of [['arrows', 'X'], ['arrows', 'Y'], ['arrows', 'Z'], ['rings', 'X'], ['rings', 'Y'], ['rings', 'Z'], ['cubes', 'X'], ['cubes', 'Y'], ['cubes', 'Z'], ['planes', 'XY'], ['planes', 'YZ'], ['planes', 'XZ'], ['knob', '']]) {
		const at = await handleAt(A.page, kind, axis, 0.7);
		if (at) handles.push({ kind, axis, ...at });
	}
	const covered = chipBox ? handles.filter((p) => p.x >= chipBox.x && p.x <= chipBox.x + chipBox.width && p.y >= chipBox.y && p.y <= chipBox.y + chipBox.height) : handles;
	h.check(handles.length >= 10 && covered.length === 0, `B7 the chip covers none of the ${handles.length} handles (${covered.map((c) => c.kind + c.axis)})`);
	await chip.click();
	await A.page.waitForTimeout(250);
	const localRow = A.page.getByRole('menuitemcheckbox', { name: /^Local/ }).or(A.page.getByRole('menuitem', { name: /^Local/ })).first();
	const rowShown = await localRow.isVisible().catch(() => false);
	if (rowShown) await localRow.click();
	await A.page.waitForTimeout(250);
	o = await orient(A.page);
	h.check(rowShown && o.mode === 'local' && (await chip.getAttribute('data-orientation')) === 'local', `B7 the chip's menu chooses the frame (${o.mode})`);
	const block = A.page.locator('#gizmo-orientation');
	const blockShown = await block.isVisible().catch(() => false);
	h.check(blockShown, "B7 the Inspector's Transform block has the Gizmo orientation control");
	if (blockShown) {
		await A.page.locator('#gizmo-orient-custom').click();
		await A.page.waitForTimeout(250);
		o = await orient(A.page);
		const angles = await A.page.locator('#gizmo-custom-angles').isVisible().catch(() => false);
		h.check(o.mode === 'custom' && angles, `B7 the Inspector chooses Custom and shows its three angles, Turn the gizmo and Reset (${o.mode})`);
		await A.page.locator('#gizmo-orient-world').click();
		await A.page.waitForTimeout(250);
	}
	o = await orient(A.page);
	h.check(o.mode === 'world' && o.target === ids.p && o.space === 'world' && o.note === '', `B7 back on World the gizmo is on the object again, in world space (${o.target === ids.p ? 'object' : o.target}, ${o.space})`);

	// ---- B8: the resize rule is the PIVOT's. Edit Mesh has no such limit (vertices move), and must not inherit it
	const limit = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const T = s.THREE;
		const go = await s.gizmoOrientation;
		const fe = s.faceEdit;
		const frames = (n) => new Promise((r) => {
			const step = () => (n-- > 0 ? requestAnimationFrame(step) : r());
			step();
		});
		let tc;
		s.TControls.subscribe((v) => (tc = v))();
		const scaleHandles = async () => {
			tc.getHelper().updateMatrixWorld(true);
			return (await s.gizmoFaces).describeFace(tc._face).filter((x) => x.visible && x.mode === 'scale').map((x) => x.kind).sort().join();
		};
		// a face of the OTHER object: not this object's axes, so only the even resize is offered
		const q = window.__q;
		q.updateMatrixWorld(true);
		const ray = new T.Raycaster(q.localToWorld(new T.Vector3(0.1, 3, 0.2)), new T.Vector3(0, -1, 0).applyQuaternion(q.getWorldQuaternion(new T.Quaternion())));
		go.pickGizmoFace(ray.intersectObject(q, true)[0], 'the other box');
		await frames(3);
		const out = { before: { flag: !!tc.uniformScaleOnly, handles: await scaleHandles(), pivot: !!tc.object?.userData?.isMultiPivot } };
		// Edit Mesh on the selected object: the gizmo goes to the face proxy
		fe.faceGizmoSpace.set('local');
		fe.enterFaceEdit(window.__p.uuid);
		fe.setFaceSubmode('faces'); // Edit Mesh remembers the element mode: section A2 left it on edges
		const faces = fe.currentFaces();
		fe.pickFaceUnit(faces[faces.findIndex((f) => f.normal.y > 0.9)].triIndices[0]);
		fe.attachFaceGizmo();
		await frames(3);
		out.editing = { flag: !!tc.uniformScaleOnly, handles: await scaleHandles(), proxy: !!tc.object?.userData?.isFaceProxy };
		fe.exitFaceEdit();
		s.objectActions.selectObject(window.__p.uuid, true);
		await frames(4);
		out.after = { flag: !!tc.uniformScaleOnly, handles: await scaleHandles(), pivot: !!tc.object?.userData?.isMultiPivot };
		return out;
	});
	h.check(limit.before.pivot && limit.before.flag && limit.before.handles === 'knob', `B8 premise: on the pivot in another object's face frame only the even resize is offered (${JSON.stringify(limit.before)})`);
	h.check(limit.editing.proxy && !limit.editing.flag && limit.editing.handles === 'cubes,cubes,cubes,knob', `B8 in Edit Mesh the three resize cubes are there: the limit is the pivot's, not the gizmo's (${JSON.stringify(limit.editing)})`);
	h.check(limit.after.pivot && limit.after.flag && limit.after.handles === 'knob', `B8 back in object mode the pivot has its rule again (${JSON.stringify(limit.after)})`);
	await A.page.evaluate(async () => (await window.__tp.test.v1.orientationActions).chooseOrientation('world'));

	await h.finish(browser);
});
