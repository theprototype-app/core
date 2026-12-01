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
const h = require('./helpers.cjs');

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

	await h.finish(browser);
});
