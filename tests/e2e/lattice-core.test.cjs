// 111 deform-core: the lattice deformer as product code, one page. Each section is one row of the lane:
//   wire     the Wireframe view draws the DEFORMED mesh (an override pass)
//   outline  the selection outline's mask is the DEFORMED silhouette
//   bounds   culling and framing follow a stretched object; the shared geometry's bounds stay untouched
//   load     a loaded / restored object is deformed on the FIRST frame it is drawn
//   apply    Apply is ONE undo step on a built shape, a group and an imported model; refused in words on an animated one
//   refuse   an instanced object is refused with a sentence; array copies and material slots deform
//   newer    a block made with a newer version is kept as it is, not drawn, not editable, and the app says so
//   copy     a duplicate of a deformed object deforms by its own block
//
// THE CORE CHECK is parity against the CPU: the GPU's frame (or mask, or box) beside the same shape computed by
// latticeCore on the CPU. Every parity row carries its counterfactual, so "equal" is never "nothing happened".
// ONLY=wire,outline,... runs some sections.
const fs = require('fs');
const path = require('path');
const { h, watchConsole, tool, primitive, frames, lat, lookFrom, installPage } = require('./lib/lattice.cjs');

const only = (process.env.ONLY || '').split(',').filter(Boolean);
const want = (s) => !only.length || only.includes(s);
const NEWER_BLOCK = { v: 2, n: [2, 2, 2], mode: 'nurbs', box: { min: [-0.5, -0.5, -0.5], size: [1, 1, 1] }, p: new Array(24).fill(0.25), knots: [0, 0, 1, 1] };

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;
	const bad = [];
	watchConsole(page, bad);
	// frames are compared pixel for pixel: a toast that comes and goes is not the scene
	await page.addStyleTag({ content: '.tp-toast, #cinematic-hint, [id^="toast"] { visibility: hidden !important; }' });
	await installPage(page);

	const ev = (fn, arg) => page.evaluate(fn, arg);
	const deselect = () => ev(() => window.__tp.test.v1.objectActions.applySelectionSet([]));
	const select = (uuid) => ev((u) => window.__tp.test.v1.objectActions.applySelectionSet([u]), uuid);
	const grab = async () => {
		await frames(page, 6);
		return h.grabFrame(A);
	};
	const delta = async (a, b) => (await h.frameDelta(page, a, b, 12)).changed;
	/** a red frame comparison leaves its two frames beside the logs (DUMP=1), named by the row */
	const keep = (row, a, b) => {
		if (!process.env.DUMP || !process.env.OUT_DIR) return;
		const dir = path.join(process.env.OUT_DIR, 'frames');
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(path.join(dir, row + '-a.png'), a);
		fs.writeFileSync(path.join(dir, row + '-b.png'), b);
	};
	const viewMode = (mode) => ev((mode) => window.__tp.test.v1.viewMode.set(mode), mode);
	// the view this device starts in (Shaded + AO where the device can): a frame is compared in the view it was taken in
	const litView = (await ev(() => window.__lx.read(window.__tp.test.v1.viewMode))) || 'shaded';
	const stats = () => ev(() => ({ ...window.__tp.test.v1.latticeRuntime.latticeStats(), ...window.__tp.test.v1.latticeRuntime.latticeRuntimeForTest }));
	const clearScene = async () => {
		await ev(async () => {
			const s = window.__tp.test.v1;
			window.__lx.dropTwins();
			s.objectActions.applySelectionSet([]);
			const uuids = window.__lx.read(s.objectsGroup).children.map((c) => c.uuid);
			if (uuids.length) s.objectActions.deleteObjectsByUuid(uuids);
		});
		await frames(page, 4);
	};
	const undo = () => ev(() => window.__tp.test.v1.history.undo());
	const redo = () => ev(() => window.__tp.test.v1.history.redo());
	const near = (a, b, tol) => Math.abs(a - b) <= tol;
	/** the canvas on the page (the view is not the whole window) */
	const canvasRect = () =>
		ev(() => {
			const r = window.__lx.read(window.__tp.test.v1.globalRenderer).domElement.getBoundingClientRect();
			return { x: r.x, y: r.y, w: r.width, h: r.height };
		});

	// =============================================================================================================
	if (want('wire')) {
		console.log('== wire: the Wireframe view draws the deformed mesh');
		const ball = await primitive(page, { primitive: 'Sphere', name: 'Ball', position: [0, 1, 0] });
		const crate = await primitive(page, { primitive: 'Box', name: 'Crate', position: [-3, 0.5, 0] });
		const cone = await primitive(page, { primitive: 'Cone', name: 'Plain cone', position: [3, 0.5, 0] });
		await deselect();
		for (const u of [ball, crate, cone]) await ev((u) => window.__lx.basic(u, 0xd08040), u);
		await lookFrom(page, [0, 3.5, 9], [0, 1, 0]);
		// two lattices of different shape and mode in one frame, and a plain object between the draws
		await lat(page, 'latticeActions', 'addLattice', ball, { n: [3, 3, 3] });
		await lat(page, 'latticeActions', 'setLatticePoints', ball, await ev(() => window.__lx.irregular(27, 0.4, 3)));
		await lat(page, 'latticeActions', 'addLattice', crate, { n: [4, 2, 2], mode: 'bez' });
		await lat(page, 'latticeActions', 'presetLattice', crate, 'twist', 0.9, 'x');
		const shadedBefore = await grab();
		const before = await stats();
		await viewMode('wireframe');
		const gpu = await grab();
		const after = await stats();
		h.check(after.overrideDraws > before.overrideDraws && after.overrideArmed >= 1, `wire.1 the deformed meshes hand the override material their lattice (${after.overrideDraws - before.overrideDraws} draws, ${after.overrideArmed} material armed)`);
		// the same wires from the CPU's positions (no lattice on the twins)
		await ev(({ ball, crate }) => (window.__lx.twin(ball, 0xffffff), window.__lx.twin(crate, 0xffffff)), { ball, crate });
		const cpu = await grab();
		await ev(() => window.__lx.dropTwins());
		// the counterfactual: the wires of the untouched geometry, which is what this view drew before
		await ev(({ ball, crate }) => (window.__lx.twin(ball, 0xffffff, true), window.__lx.twin(crate, 0xffffff, true)), { ball, crate });
		const plain = await grab();
		await ev(() => window.__lx.dropTwins());
		const moved = await delta(plain, gpu);
		const par = await delta(cpu, gpu);
		h.check(moved > 2500, `wire.2 the wireframe of the deformed objects is not the plain mesh's (${moved} px differ)`);
		h.check(par < Math.max(60, moved * 0.01), `wire.3 PARITY: the override pass draws the CPU's deformed wires (${par} px differ, against ${moved} px of deformation)`);
		// the plain cone, drawn by the same material right after a deformed mesh, is drawn plain
		const coneBox = await ev((u) => window.__lx.screenBox(u, true), cone);
		const canvas = await canvasRect();
		const coneClip = {
			x: canvas.x + Math.floor(coneBox.left * canvas.w) - 4, y: canvas.y + Math.floor((1 - coneBox.top) * canvas.h) - 4,
			width: Math.ceil((coneBox.right - coneBox.left) * canvas.w) + 8, height: Math.ceil((coneBox.top - coneBox.bottom) * canvas.h) + 8
		};
		const coneNow = await h.grabFrame(A, coneClip);
		await lat(page, 'latticeActions', 'removeLattice', ball);
		await lat(page, 'latticeActions', 'removeLattice', crate);
		await frames(page, 4);
		const coneAlone = await h.grabFrame(A, coneClip);
		const leak = (await h.frameDelta(page, coneAlone, coneNow, 12)).changed;
		h.check(leak === 0, `wire.4 an object with no lattice, drawn after a deformed one with the same material, is drawn plain (${leak} px differ)`);
		await undo();
		await undo();
		await frames(page, 4);
		// back in the shaded view the lit pass is what it was (the holders went back to "no lattice")
		await viewMode(litView);
		const shadedAfter = await grab();
		const lit = await delta(shadedBefore, shadedAfter);
		if (lit >= 60) keep('wire5', shadedBefore, shadedAfter);
		h.check(lit < 60, `wire.5 after the Wireframe view the shaded frame is the one from before (${lit} px differ)`);
		await clearScene();
	}

	// =============================================================================================================
	if (want('outline')) {
		console.log('== outline: the selection outline follows the deformed silhouette');
		const ball = await primitive(page, { primitive: 'Sphere', name: 'Ball', position: [0, 1, 0] });
		await lookFrom(page, [0, 2.5, 9], [0, 2, 0]);
		await lat(page, 'latticeActions', 'addLattice', ball, { n: [2, 2, 2] });
		// the top four points go up and out: taller and wider at the top than the plain ball
		await lat(page, 'latticeActions', 'setLatticePoints', ball, { 2: [-0.6, 2, 0], 3: [0.6, 2, 0], 6: [-0.6, 2, 0], 7: [0.6, 2, 0] });
		await select(ball);
		await frames(page, 12);
		const mask = await ev(() => window.__outlineMask?.() ?? null);
		const drawn = await ev((u) => window.__lx.screenBox(u), ball);
		const plain = await ev((u) => window.__lx.screenBox(u, true), ball);
		h.check(!!mask && mask.count > 0.002, 'outline.0 premise: the selection pass drew a mask (' + JSON.stringify(mask && { w: mask.w, h: mask.h, count: +mask.count.toFixed(4) }) + ')');
		if (mask) {
			const tol = 0.012;
			h.check(drawn.top - plain.top > 0.15, `outline.1 premise: the deformed silhouette is far taller than the plain one (top ${drawn.top.toFixed(3)} against ${plain.top.toFixed(3)} of the view)`);
			h.check(
				near(mask.top, drawn.top, tol) && near(mask.bottom, drawn.bottom, tol) && near(mask.left, drawn.left, tol) && near(mask.right, drawn.right, tol),
				`outline.2 the mask's box is the DEFORMED silhouette's (mask t ${mask.top.toFixed(3)} b ${mask.bottom.toFixed(3)} l ${mask.left.toFixed(3)} r ${mask.right.toFixed(3)}; CPU t ${drawn.top.toFixed(3)} b ${drawn.bottom.toFixed(3)} l ${drawn.left.toFixed(3)} r ${drawn.right.toFixed(3)})`
			);
			h.check(!near(mask.top, plain.top, 0.1), `outline.3 and not the plain mesh's (its top would be ${plain.top.toFixed(3)})`);
			// the same object baked: the mask of real geometry is the mask the lattice drew
			const applied = await lat(page, 'latticeActions', 'applyLattice', ball, { quiet: true });
			await frames(page, 12);
			const baked = await ev(() => window.__outlineMask?.() ?? null);
			h.check(applied?.ok && !!baked && near(baked.count, mask.count, mask.count * 0.02) && near(baked.top, mask.top, 0.006) && near(baked.left, mask.left, 0.006) && near(baked.right, mask.right, 0.006),
				`outline.4 PARITY: the mask of the lattice equals the mask of the baked mesh (${(mask.count * 100).toFixed(3)} % against ${((baked?.count ?? 0) * 100).toFixed(3)} % of the mask)`);
			await undo();
			await frames(page, 6);
		}
		await deselect();
		await clearScene();
	}

	// =============================================================================================================
	if (want('bounds')) {
		console.log('== bounds: culling and framing follow a stretched object');
		const ball = await primitive(page, { primitive: 'Sphere', name: 'Ball', position: [0, 1, 0] });
		await deselect();
		await ev((u) => window.__lx.basic(u, 0xd08040), ball);
		await lat(page, 'latticeActions', 'addLattice', ball, { n: [2, 2, 2] });
		const geoBefore = await ev((u) => {
			const g = window.__lx.obj(u).geometry;
			if (!g.boundingBox) g.computeBoundingBox();
			if (!g.boundingSphere) g.computeBoundingSphere();
			return { max: g.boundingBox.max.toArray(), r: g.boundingSphere.radius };
		}, ball);
		// the write and the read in ONE task: the box must already hold the shape when the block is stored
		const now = await ev((u) => {
			const s = window.__tp.test.v1;
			s.latticeActions.setLatticePoints(u, { 2: [0, 6, 0], 3: [0, 6, 0], 6: [0, 6, 0], 7: [0, 6, 0] });
			s.latticeRuntime.tickLattices(window.__lx.read(s.objectsGroup));
			const mesh = window.__lx.obj(u);
			const own = Object.prototype.hasOwnProperty.call(mesh, 'boundingBox') && Object.prototype.hasOwnProperty.call(mesh, 'boundingSphere');
			const drawn = window.__lx.drawnBox(u);
			const box = new s.THREE.Box3().setFromObject(mesh);
			return { own, drawn, box: { min: box.min.toArray(), max: box.max.toArray() } };
		}, ball);
		const contains = (box, inner, eps = 1e-4) => [0, 1, 2].every((c) => box.min[c] <= inner.min[c] + eps && box.max[c] >= inner.max[c] - eps);
		h.check(now.own && contains(now.box, now.drawn), `bounds.1 on the frame of the write the mesh's own box holds the whole drawn shape (box top ${now.box.max[1].toFixed(2)}, shape top ${now.drawn.max[1].toFixed(2)})`);
		h.check(now.drawn.max[1] > 6.5, `bounds.2 premise: the shape reaches ${now.drawn.max[1].toFixed(2)} m (the plain ball ends at ${(1 + geoBefore.max[1]).toFixed(2)} m)`);
		await frames(page, 30);
		const rested = await ev((u) => {
			const s = window.__tp.test.v1;
			const mesh = window.__lx.obj(u);
			const drawn = window.__lx.drawnBox(u);
			const box = new s.THREE.Box3().setFromObject(mesh);
			const precise = new s.THREE.Box3().setFromObject(mesh, true);
			const g = mesh.geometry;
			return { drawn, box: { min: box.min.toArray(), max: box.max.toArray() }, precise: { min: precise.min.toArray(), max: precise.max.toArray() }, geoMax: g.boundingBox.max.toArray(), geoR: g.boundingSphere.radius, exact: s.latticeRuntime.latticeRuntimeForTest.exactBounds };
		}, ball);
		const same = (a, b, eps) => [0, 1, 2].every((c) => Math.abs(a.min[c] - b.min[c]) < eps && Math.abs(a.max[c] - b.max[c]) < eps);
		h.check(rested.exact >= 1 && same(rested.box, rested.drawn, 1e-3), `bounds.3 once the pose rests the box is exact (box ${rested.box.max.map((v) => v.toFixed(3))}, shape ${rested.drawn.max.map((v) => v.toFixed(3))})`);
		h.check(same(rested.precise, rested.drawn, 1e-3), 'bounds.4 a precise box (setFromObject(o, true), the AI screenshot framing) is the drawn shape too');
		h.check(JSON.stringify(rested.geoMax) === JSON.stringify(geoBefore.max) && rested.geoR === geoBefore.r, 'bounds.5 the shared geometry keeps its own box and sphere (other users of it are not affected)');

		// culling: a camera that sees only the stretched part; the plain ball is outside its view
		await lookFrom(page, [0, 6, 4], [0, 6, 0]);
		const plainSeen = await ev((u) => window.__lx.screenBox(u, true), ball);
		h.check(plainSeen.outside === plainSeen.n, `bounds.6 premise: every vertex of the plain mesh is outside this view (${plainSeen.outside} of ${plainSeen.n})`);
		const seen = await grab();
		// the counterfactual: the bounds the mesh would be culled by without this lane (its geometry's)
		await ev((u) => {
			const mesh = window.__lx.obj(u);
			window.__lx.kept = { box: mesh.boundingBox, sphere: mesh.boundingSphere };
			mesh.boundingBox = mesh.geometry.boundingBox.clone();
			mesh.boundingSphere = mesh.geometry.boundingSphere.clone();
		}, ball);
		const culled = await grab();
		await ev((u) => {
			const mesh = window.__lx.obj(u);
			mesh.boundingBox = window.__lx.kept.box;
			mesh.boundingSphere = window.__lx.kept.sphere;
		}, ball);
		const lost = await delta(seen, culled);
		h.check(lost > 20000, `bounds.7 the stretched object is DRAWN where the plain mesh's bounds would cull it (${lost} px of it vanish with the old bounds)`);

		// framing: F on the object puts the whole stretched shape in view
		await ev((u) => window.__tp.test.v1.objectActions.focusObject(u), ball);
		await page.waitForTimeout(1500);
		await frames(page, 4);
		const framed = await ev((u) => window.__lx.screenBox(u), ball);
		h.check(framed.outside === 0 && framed.top - framed.bottom > 0.3, `bounds.8 Frame (F) shows the whole stretched object (0 of ${framed.n} vertices outside the view: ${framed.outside}; it fills ${(100 * (framed.top - framed.bottom)).toFixed(0)} % of the height)`);

		// picking still meets the drawn shape (a ray through the stretched top, far above the plain ball)
		const hit = await ev((u) => {
			const s = window.__tp.test.v1;
			const rc = new s.THREE.Raycaster(new s.THREE.Vector3(0, 6, 10), new s.THREE.Vector3(0, 0, -1));
			return rc.intersectObject(window.__lx.obj(u), true).length;
		}, ball);
		h.check(hit > 0, 'bounds.9 a ray through the stretched part hits the object (' + hit + ' hits)');

		await lat(page, 'latticeActions', 'removeLattice', ball);
		await frames(page, 4);
		const left = await ev((u) => window.__lx.ownKeys(u), ball);
		h.check(left.length === 0, 'bounds.10 with the lattice removed the mesh carries none of its instance properties (' + JSON.stringify(left) + ')');
		await clearScene();
	}

	// =============================================================================================================
	if (want('load')) {
		console.log('== load: deformed on the first frame it is drawn');
		const ball = await primitive(page, { primitive: 'Sphere', name: 'Ball', position: [0, 1, 0] });
		const a = await primitive(page, { primitive: 'Box', name: 'Part A', position: [-3, 0.5, 0] });
		const b = await primitive(page, { primitive: 'Cylinder', name: 'Part B', position: [-4.5, 0.5, 0] });
		const grouped = await tool(page, 'group_objects', { memberUuids: [a, b], name: 'Pair' });
		const pair = grouped?.groupUuid ?? (await ev(() => window.__lx.byName('Pair')));
		h.check(!!pair, 'load.0 premise: a group of two shapes (' + JSON.stringify(grouped).slice(0, 120) + ')');
		await deselect();
		await lookFrom(page, [0, 3.5, 10], [-1, 1, 0]);
		await lat(page, 'latticeActions', 'addLattice', ball, { n: [3, 3, 3], mode: 'bez' });
		await lat(page, 'latticeActions', 'presetLattice', ball, 'squash', 0.5, 'y');
		await lat(page, 'latticeActions', 'addLattice', pair, { n: [4, 2, 2] });
		await lat(page, 'latticeActions', 'presetLattice', pair, 'bend', 0.8, 'x');
		await frames(page, 4);
		await ev(async () => {
			const s = window.__tp.test.v1;
			window.__saved = JSON.parse(JSON.stringify(await s.sessions.buildSessionPayload('lattice-load')));
		});
		const savedBlocks = await ev(() => JSON.stringify(window.__saved.objects).split('"lattice"').length - 1);
		h.check(savedBlocks >= 2, `load.1 the saved scene holds both lattice blocks (${savedBlocks})`);
		await ev(() => window.__lx.watchPlainDraws());
		const load = async () => {
			await ev(async () => {
				const s = window.__tp.test.v1;
				window.__lx.plainDraws = 0;
				await s.sessions.applySession(window.__saved, { backup: false, replicate: false });
			});
			await frames(page, 45);
			return ev(() => ({ plain: window.__lx.plainDraws, ...window.__tp.test.v1.latticeRuntime.latticeStats() }));
		};
		const first = await load();
		h.check(first.owners === 2 && first.meshes === 3, `load.2 after the load both lattices are live (${first.owners} owners, ${first.meshes} meshes)`);
		h.check(first.plain === 0, `load.3 no frame drew a mesh of theirs undeformed (${first.plain} plain draws in 45 frames)`);
		// the counterfactual: without the marks the runtime finds them on its 30-frame scan, and the check sees that
		await ev(() => (window.__tp.test.v1.latticeRuntime.latticeRuntimeForTest.lazy = true));
		const lazy = await load();
		await ev(() => (window.__tp.test.v1.latticeRuntime.latticeRuntimeForTest.lazy = false));
		h.check(lazy.plain > 0, `load.4 counterfactual: found only by the periodic scan, the same load draws them plain first (${lazy.plain} plain draws)`);

		// a deleted deformed object comes back deformed
		const ballNow = await ev(() => window.__lx.byName('Ball'));
		await ev((u) => window.__tp.test.v1.objectActions.deleteObjectsByUuid([u]), ballNow);
		await frames(page, 4);
		await ev(() => (window.__lx.plainDraws = 0));
		await undo();
		await frames(page, 45);
		const restored = await ev(() => ({ plain: window.__lx.plainDraws, has: !!window.__lx.obj(window.__lx.byName('Ball'))?.userData.lattice, ...window.__tp.test.v1.latticeRuntime.latticeStats() }));
		h.check(restored.has && restored.owners === 2 && restored.plain === 0, `load.5 an undone delete brings the object back deformed on its first frame (${restored.plain} plain draws, ${restored.owners} owners)`);

		// a member deleted from a deformed group and brought back (a nested restore: the root's children do not change)
		const partA = await ev(() => window.__lx.read(window.__tp.test.v1.objectsGroup).getObjectByName('Part A')?.uuid ?? null);
		await ev((u) => window.__tp.test.v1.objectActions.deleteObjectsByUuid([u]), partA);
		await frames(page, 4);
		const without = await stats();
		await ev(() => (window.__lx.plainDraws = 0));
		await undo();
		await frames(page, 45);
		const back = await ev(() => ({ plain: window.__lx.plainDraws, ...window.__tp.test.v1.latticeRuntime.latticeStats() }));
		h.check(without.meshes === 2 && back.meshes === 3 && back.plain === 0, `load.6 a member restored inside a deformed group is bent on its first frame (${without.meshes} -> ${back.meshes} meshes, ${back.plain} plain draws)`);
		await clearScene();
	}

	// =============================================================================================================
	if (want('apply')) {
		console.log('== apply: one undo step everywhere');
		// --- a built shape, lit: the baked ball looks like the lattice drew it, and one undo brings the lattice back
		const ball = await primitive(page, { primitive: 'Sphere', name: 'Ball', position: [0, 1, 0] });
		await deselect();
		await lookFrom(page, [4, 3.5, 7], [0, 1, 0]);
		const plain = await grab();
		await lat(page, 'latticeActions', 'addLattice', ball, { n: [3, 3, 3], mode: 'bez' });
		await lat(page, 'latticeActions', 'presetLattice', ball, 'stretch', 0.6, 'y');
		const gpu = await grab();
		const moved = await delta(plain, gpu);
		const block = await ev((u) => JSON.stringify(window.__lx.obj(u).userData.lattice), ball);
		await ev(() => window.__lx.undoMark());
		const applied = await lat(page, 'latticeActions', 'applyLattice', ball);
		const steps = await ev(() => window.__lx.undoSince());
		const gone = await ev((u) => !window.__lx.obj(u).userData.lattice, ball);
		h.check(applied?.ok && applied.meshes === 1 && gone, 'apply.1 Apply on a built shape: the mesh holds the shape, the block is gone ' + JSON.stringify(applied));
		h.check(steps === 1, `apply.2 it is ONE undo step (${steps} recorded since the step before it)`);
		const baked = await grab();
		const par = await delta(gpu, baked);
		h.check(par < Math.max(400, moved * 0.03), `apply.3 the baked ball LOOKS as the lattice drew it, lit and shadowed (${par} px differ, against ${moved} px of deformation; it stays smooth)`);
		await undo();
		await frames(page, 6);
		const backBlock = await ev((u) => JSON.stringify(window.__lx.obj(u).userData.lattice ?? null), ball);
		const afterUndo = await grab();
		const undone = await delta(gpu, afterUndo);
		h.check(backBlock === block, 'apply.4 one undo brings the lattice block back, byte for byte');
		h.check(undone < Math.max(400, moved * 0.03), `apply.5 and the frame the lattice drew (${undone} px differ)`);
		await redo();
		await frames(page, 6);
		const redone = await ev((u) => !window.__lx.obj(u).userData.lattice, ball);
		const afterRedo = await grab();
		h.check(redone && (await delta(baked, afterRedo)) < 60, 'apply.6 one redo applies it again (the baked frame, no block)');
		await undo();
		await lat(page, 'latticeActions', 'removeLattice', ball);
		await frames(page, 6);
		const clean = await grab();
		const residue = await delta(plain, clean);
		h.check(residue < Math.max(400, moved * 0.03), `apply.7 with the lattice then removed the ball is the plain ball again (${residue} px differ)`);
		await clearScene();

		// --- a group of three shapes in one lattice
		const ids = [];
		for (const [name, kind, x] of [['G box', 'Box', -1.5], ['G ball', 'Sphere', 0], ['G cone', 'Cone', 1.5]]) ids.push(await primitive(page, { primitive: kind, name, position: [x, 0.5, 0] }));
		await tool(page, 'group_objects', { memberUuids: ids, name: 'Trio' });
		const trio = await ev(() => window.__lx.byName('Trio'));
		await deselect();
		for (const u of ids) await ev((u) => window.__lx.basic(u, 0x4488cc), u);
		await lookFrom(page, [0, 4, 8], [0, 1, 0]);
		await lat(page, 'latticeActions', 'addLattice', trio, { n: [4, 2, 2], mode: 'bez' });
		await lat(page, 'latticeActions', 'presetLattice', trio, 'bend', 0.9, 'x');
		const gGpu = await grab();
		await ev(() => window.__lx.undoMark());
		const gApplied = await lat(page, 'latticeActions', 'applyLattice', trio);
		const gSteps = await ev(() => window.__lx.undoSince());
		for (const u of ids) await ev((u) => window.__lx.basic(u, 0x4488cc), u);
		const gBaked = await grab();
		const gPar = await delta(gGpu, gBaked);
		h.check(gApplied?.ok && gApplied.meshes === 3 && gSteps === 1, `apply.8 Apply on a group bakes its three members as ONE undo step (${JSON.stringify(gApplied)}, ${gSteps} recorded)`);
		h.check(gPar < 150, `apply.9 PARITY: the baked group is the frame the lattice drew (${gPar} px differ)`);
		await undo();
		await frames(page, 6);
		const gBack = await ev((u) => !!window.__lx.obj(u).userData.lattice, trio);
		for (const u of ids) await ev((u) => window.__lx.basic(u, 0x4488cc), u);
		const gUndone = await grab();
		h.check(gBack && (await delta(gGpu, gUndone)) < 150, 'apply.10 one undo: the three meshes are as they were and the lattice bends them again');
		await clearScene();

		// --- an imported model (three meshes, authored normals and indices)
		const bytes = await ev(
			() =>
				new Promise((resolve) => {
					const s = window.__tp.test.v1;
					const THREE = s.THREE;
					const { GLTFExporter } = s.GLTFExporterModule;
					const root = new THREE.Group();
					const post = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.25, 2.4, 24, 24), new THREE.MeshStandardMaterial({ color: 0x4477aa, roughness: 0.6 }));
					post.position.y = 1.2;
					post.name = 'Post';
					const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.45, 32, 20), new THREE.MeshStandardMaterial({ color: 0xeecc66, roughness: 0.4 }));
					lamp.position.y = 2.7;
					lamp.name = 'Lamp';
					root.add(post, lamp);
					new GLTFExporter().parse(root, (buf) => resolve(Array.from(new Uint8Array(buf))), () => resolve(null), { binary: true });
				})
		);
		await ev(async (b) => {
			await window.__tp.test.v1.fileHandler.importFile(new File([new Uint8Array(b)], 'lamp.glb'), 'Lamp post', undefined, [0, 0, 0]);
		}, bytes);
		await h.eventually(() => ev(() => window.__lx.byName('Lamp post')), (u) => !!u, 'apply.11 premise: the GLB is placed', 30000);
		const lamp = await ev(() => window.__lx.byName('Lamp post'));
		await deselect();
		await ev((u) => window.__lx.basic(u, 0xcc8844), lamp);
		await lookFrom(page, [0, 3, 8], [0, 1.6, 0]);
		await lat(page, 'latticeActions', 'addLattice', lamp, { n: [2, 4, 2], mode: 'bez' });
		await lat(page, 'latticeActions', 'presetLattice', lamp, 'bend', 0.8, 'y');
		const mGpu = await grab();
		await ev(() => window.__lx.undoMark());
		const mApplied = await lat(page, 'latticeActions', 'applyLattice', lamp);
		const mSteps = await ev(() => window.__lx.undoSince());
		await ev((u) => window.__lx.basic(u, 0xcc8844), lamp);
		const mBaked = await grab();
		h.check(mApplied?.ok && mApplied.meshes === 2 && mSteps === 1, `apply.12 Apply on an imported model: every mesh, ONE undo step (${JSON.stringify(mApplied)}, ${mSteps} recorded)`);
		h.check((await delta(mGpu, mBaked)) < 150, 'apply.13 PARITY: the baked model is the frame the lattice drew');
		await undo();
		await frames(page, 6);
		await ev((u) => window.__lx.basic(u, 0xcc8844), lamp);
		const mUndone = await grab();
		h.check((await ev((u) => !!window.__lx.obj(u).userData.lattice, lamp)) && (await delta(mGpu, mUndone)) < 150, 'apply.14 one undo: the model and its lattice are back');
		await clearScene();

		// --- an animated model: refused in words, nothing changes
		const rig = await ev(
			() =>
				new Promise((resolve) => {
					const s = window.__tp.test.v1;
					const THREE = s.THREE;
					const { GLTFExporter } = s.GLTFExporterModule;
					const geo = new THREE.CylinderGeometry(0.25, 0.25, 2, 12, 8);
					geo.translate(0, 1, 0);
					const pos = geo.attributes.position;
					const si = [], sw = [];
					for (let i = 0; i < pos.count; i++) {
						const t = Math.min(1, Math.max(0, pos.getY(i) / 2));
						si.push(0, 1, 0, 0);
						sw.push(1 - t, t, 0, 0);
					}
					geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
					geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
					const b0 = new THREE.Bone(), b1 = new THREE.Bone();
					b0.name = 'Root';
					b1.name = 'Mid';
					b1.position.y = 1;
					b0.add(b1);
					const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial({ color: 0x66aa66 }));
					const root = new THREE.Group();
					root.add(b0, mesh);
					root.updateMatrixWorld(true);
					mesh.bind(new THREE.Skeleton([b0, b1]));
					const q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -0.9);
					const clip = new THREE.AnimationClip('Bend', 2, [new THREE.QuaternionKeyframeTrack('Mid.quaternion', [0, 1, 2], [...q0.toArray(), ...q1.toArray(), ...q0.toArray()])]);
					new GLTFExporter().parse(root, (buf) => resolve(Array.from(new Uint8Array(buf))), () => resolve(null), { binary: true, animations: [clip] });
				})
		);
		await ev(async (b) => {
			await window.__tp.test.v1.fileHandler.importFile(new File([new Uint8Array(b)], 'worm.glb'), 'Worm rig', undefined, [0, 0, 0]);
		}, rig);
		await h.eventually(() => ev(() => window.__lx.byName('Worm rig')), (u) => !!u, 'apply.15 premise: the animated model is placed', 30000);
		const worm = await ev(() => window.__lx.byName('Worm rig'));
		await deselect();
		const made = await lat(page, 'latticeActions', 'addLattice', worm, { n: [2, 3, 2], order: 'pre' });
		await lat(page, 'latticeActions', 'presetLattice', worm, 'taper', 0.6, 'y');
		await frames(page, 6);
		const wormStats = await stats();
		const w0 = await ev(() => window.__lx.undoCount());
		const refused = await lat(page, 'latticeActions', 'applyLattice', worm, { quiet: true });
		const w1 = await ev(() => window.__lx.undoCount());
		const why = await lat(page, 'latticeActions', 'latticeRefusal', worm);
		h.check(!!made && wormStats.meshes >= 1, `apply.16 premise: the animated model carries a live lattice (${wormStats.meshes} mesh)`);
		h.check(refused?.ok === false && /animated model/.test(refused.why ?? '') && why === refused.why, 'apply.17 Apply on an animated model is refused with the reason: "' + (refused?.why ?? '') + '"');
		h.check(w1 === w0 && (await ev((u) => !!window.__lx.obj(u).userData.lattice, worm)), 'apply.18 and nothing changed: no undo step, the lattice still bends it');
		const viaTool = await tool(page, 'deform_shape', { object: worm, apply: true });
		h.check(/animated model/.test(viaTool?.error ?? ''), 'apply.19 the AI hears the same sentence (deform_shape {apply}): ' + JSON.stringify(viaTool).slice(0, 160));
		await clearScene();
	}

	// =============================================================================================================
	if (want('refuse')) {
		console.log('== refuse: instanced objects say why; array copies and material slots deform');
		// --- an instanced mesh (the app makes none a person can select today; a file or a module can bring one)
		const inst = await ev(() => {
			const s = window.__tp.test.v1;
			const THREE = s.THREE;
			const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), new THREE.MeshBasicMaterial({ color: 0x88cc44 }), 4);
			for (let i = 0; i < 4; i++) mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(i - 1.5, 0.5, 2));
			mesh.name = 'Many boxes';
			window.__lx.read(s.objectsGroup).add(mesh);
			return mesh.uuid;
		});
		const r1 = await lat(page, 'latticeActions', 'addLattice', inst, { quiet: true });
		const why1 = await lat(page, 'latticeActions', 'latticeRefusal', inst);
		h.check(r1 === null && /instanced/.test(why1) && /separate objects/.test(why1), 'refuse.1 a lattice on an instanced object is refused with a sentence: "' + why1 + '"');
		h.check(await ev((u) => !window.__lx.obj(u).userData.lattice, inst), 'refuse.2 and nothing was stored on it');
		const t1 = await tool(page, 'deform_shape', { object: inst, preset: 'squash' });
		h.check(/instanced/.test(t1?.error ?? ''), 'refuse.3 the AI hears the same sentence: ' + JSON.stringify(t1).slice(0, 200));
		// --- a group holding one plain mesh and one instanced mesh: the plain one bends, the sentence names the other
		const solo = await primitive(page, { primitive: 'Box', name: 'Solo box', position: [-3, 0.5, 2] });
		const mixed = await ev(({ solo, inst }) => {
			const s = window.__tp.test.v1;
			const g = new s.THREE.Group();
			g.name = 'Mixed';
			const root = window.__lx.read(s.objectsGroup);
			root.add(g);
			g.add(window.__lx.obj(solo), window.__lx.obj(inst));
			return g.uuid;
		}, { solo, inst });
		const t2 = await tool(page, 'deform_shape', { object: mixed, preset: 'taper', amount: 0.5 });
		await frames(page, 4);
		const st2 = await stats();
		h.check(!t2?.error && /instanced/.test(t2?.leftOut ?? '') && /Many boxes/.test(t2?.leftOut ?? ''), 'refuse.4 a group with an instanced part: the rest bends and the result names what is left out: ' + JSON.stringify(t2?.leftOut ?? t2).slice(0, 220));
		h.check(st2.owners === 1 && st2.meshes === 1, `refuse.5 exactly the plain mesh is bent (${st2.meshes} mesh of ${st2.owners} owner)`);
		h.check(bad.length === 0, 'refuse.6 no shader error from the instanced part (' + bad.length + ')');
		await clearScene();
		await ev(() => window.__lx.read(window.__tp.test.v1.objectsGroup).children.slice().forEach((c) => c.removeFromParent()));

		// --- an ARRAY object: the copies are drawn deformed with the object, shadows and wireframe included
		const post = await primitive(page, { primitive: 'Box', name: 'Post', position: [-3, 1, 0], scale: [0.5, 2, 0.5] });
		await deselect();
		await ev((u) => window.__lx.basic(u, 0xd08040), post);
		await lookFrom(page, [0, 4, 11], [0, 1, 0]);
		const arrayOn = await ev((u) => window.__tp.test.v1.arrayActions.setArray(u, { mode: 'line', count: 4, step: [2, 0, 0] }), post);
		await h.eventually(() => ev((u) => window.__lx.read(window.__tp.test.v1.globalScene).getObjectsByProperty('isInstancedMesh', true).filter((m) => m.userData.arrayVisual === u).length, post), (n) => n >= 1, 'refuse.7 premise: the array draws its copies (' + arrayOn + ')', 20000);
		const plainRow = await grab();
		await lat(page, 'latticeActions', 'addLattice', post, { n: [2, 4, 2], mode: 'bez' });
		await lat(page, 'latticeActions', 'presetLattice', post, 'bend', 0.9, 'y');
		await frames(page, 8);
		const bentRow = await grab();
		const copies = await ev((u) => {
			const s = window.__tp.test.v1;
			const src = window.__lx.obj(u);
			const insts = window.__lx.read(s.globalScene).getObjectsByProperty('isInstancedMesh', true).filter((m) => m.userData.arrayVisual === u);
			return { n: insts.length, material: insts.every((m) => m.material === src.material), shadow: insts.every((m) => m.customDepthMaterial === src.customDepthMaterial && !!m.customDepthMaterial), hooks: insts.every((m) => m.onBeforeRender === src.onBeforeRender), culled: insts.some((m) => m.frustumCulled) };
		}, post);
		h.check(copies.n >= 1 && copies.material && copies.shadow && copies.hooks && !copies.culled, 'refuse.8 the copies draw with the object\'s lattice: its material, its shadow material, its per-draw hooks, never culled by the plain bounds ' + JSON.stringify(copies));
		// the copies' part of the frame (right of the object) changes as much as a bent post does
		const srcBox = await ev((u) => window.__lx.screenBox(u), post);
		const canvasAt = await canvasRect();
		const half = Math.ceil(Math.min(0.9, Math.max(srcBox.right, 0.3)) * canvasAt.w) + 10;
		const right = { x: canvasAt.x + half, y: canvasAt.y, width: Math.max(10, Math.floor(canvasAt.w - half)), height: Math.floor(canvasAt.h) };
		const copiesMoved = (await h.frameDelta(page, plainRow, bentRow, 12)).changed;
		h.check(copiesMoved > 6000, `refuse.9 the whole row is bent, not only the first post (${copiesMoved} px of the frame differ from the plain row)`);
		// wireframe: the copies' wires are bent too (the same clip, plain against bent)
		await viewMode('wireframe');
		await frames(page, 6);
		const wireBent = await h.grabFrame(A, right);
		await lat(page, 'latticeActions', 'removeLattice', post);
		await frames(page, 8);
		const wirePlain = await h.grabFrame(A, right);
		await viewMode(litView);
		const wireMoved = (await h.frameDelta(page, wirePlain, wireBent, 12)).changed;
		h.check(wireMoved > 1500, `refuse.10 in the Wireframe view the copies are bent too (${wireMoved} px of the copies' part differ from plain wires)`);
		const copiesOff = await ev((u) => {
			const s = window.__tp.test.v1;
			const insts = window.__lx.read(s.globalScene).getObjectsByProperty('isInstancedMesh', true).filter((m) => m.userData.arrayVisual === u);
			return insts.every((m) => !m.customDepthMaterial && m.frustumCulled && !Object.prototype.hasOwnProperty.call(m, 'onBeforeRender'));
		}, post);
		h.check(copiesOff, 'refuse.11 with the lattice removed the copies are plain copies again (no shadow material, no hook, culled as before)');
		await clearScene();

		// --- a mesh with several material slots deforms (it was skipped)
		const crate = await primitive(page, { primitive: 'Box', name: 'Slots', position: [0, 1, 0], scale: [1, 2, 1] });
		await deselect();
		await ev((u) => {
			const s = window.__tp.test.v1;
			const mesh = window.__lx.obj(u);
			// two slots over the box's six groups, one lit and one unlit (each needs its own code)
			const lit = new s.THREE.MeshStandardMaterial({ color: 0xcc4444 }), unlit = new s.THREE.MeshBasicMaterial({ color: 0x4444cc });
			mesh.material = mesh.geometry.groups.map((_, i) => (i % 2 ? lit : unlit));
		}, crate);
		await lookFrom(page, [3, 3.5, 6], [0, 1, 0]);
		const slotsPlain = await grab();
		const sMade = await lat(page, 'latticeActions', 'addLattice', crate, { n: [2, 3, 2] });
		await lat(page, 'latticeActions', 'presetLattice', crate, 'twist', 1, 'y');
		const slotsBent = await grab();
		const sStats = await stats();
		const slotsMoved = await delta(slotsPlain, slotsBent);
		h.check(!!sMade && sStats.meshes === 1 && slotsMoved > 3000, `refuse.12 a mesh with material slots is bent (${sStats.meshes} mesh, ${slotsMoved} px differ from the plain box)`);
		// the silhouette is the CPU's (unlit twin against the object made unlit: positions only)
		await ev((u) => window.__lx.basic(u, 0x999999), crate);
		const slotsFlat = await grab();
		await ev((u) => window.__lx.twin(u, 0x999999), crate);
		const slotsCpu = await grab();
		await ev(() => window.__lx.dropTwins());
		const slotsPar = await delta(slotsFlat, slotsCpu);
		if (slotsPar >= 60) keep('refuse13', slotsFlat, slotsCpu);
		h.check(slotsPar < 60, `refuse.13 PARITY: every slot is bent as the CPU bends it (${slotsPar} px differ)`);
		h.check(bad.length === 0, 'refuse.14 a lit and an unlit slot compile side by side (' + bad.length + ' shader errors' + (bad[0] ? ': ' + bad[0].slice(0, 200) : '') + ')');
		await clearScene();
	}

	// =============================================================================================================
	if (want('newer')) {
		console.log('== newer: a block made with a newer version');
		const box = await primitive(page, { primitive: 'Box', name: 'From the future', position: [0, 0.5, 0] });
		await deselect();
		await lookFrom(page, [3, 3, 6], [0, 0.5, 0]);
		// the scene's part of the view: the notice this row raises also counts on the bell in the top bar
		const view = await canvasRect();
		const scenePart = { x: Math.round(view.x + view.w * 0.15), y: Math.round(view.y + view.h * 0.14), width: Math.round(view.w * 0.7), height: Math.round(view.h * 0.72) };
		await frames(page, 6);
		const plain = await h.grabFrame(A, scenePart);
		// as a peer on a newer build would send it
		await ev(({ u, block }) => {
			const s = window.__tp.test.v1;
			s.latticeActions.applyLatticeMessage(window.__lx.obj(u), { type: 'objectParameters', parameter: 'lattice', uuid: u, lattice: block });
		}, { u: box, block: NEWER_BLOCK });
		await frames(page, 6);
		const kept = await ev((u) => window.__lx.obj(u).userData.lattice, box);
		h.check(JSON.stringify(kept) === JSON.stringify(NEWER_BLOCK), 'newer.1 the block is stored as it came, unknown fields and all');
		const st = await stats();
		h.check(st.newer === 1 && st.owners === 0, `newer.2 the runtime knows it and bends nothing with it (${st.newer} newer, ${st.owners} live)`);
		const newerFrame = await h.grabFrame(A, scenePart);
		const newerMoved = await delta(plain, newerFrame);
		if (newerMoved) keep('newer3', plain, newerFrame);
		h.check(newerMoved === 0, `newer.3 the object is drawn as the plain mesh (${newerMoved} px differ)`);
		const toast = await ev(() => [...document.querySelectorAll('.tp-toast')].map((n) => n.textContent ?? '').filter((t) => /newer version/.test(t)));
		h.check(toast.length === 1 && /kept and shared/.test(toast[0]), 'newer.4 the app says so, once: "' + (toast[0] ?? '').trim().slice(0, 160) + '"');
		// no writer touches it
		const w1 = await lat(page, 'latticeActions', 'setLatticePoints', box, { 0: [0, 1, 0] }, { quiet: true });
		const w2 = await lat(page, 'latticeActions', 'addLattice', box, { n: [3, 3, 3], quiet: true });
		const w3 = await lat(page, 'latticeActions', 'setLattice', box, null, { quiet: true });
		const w4 = await lat(page, 'latticeActions', 'applyLattice', box, { quiet: true });
		const why = await lat(page, 'latticeActions', 'latticeRefusal', box);
		const still = await ev((u) => window.__lx.obj(u).userData.lattice, box);
		h.check(w1 === null && w2 === null && w3 === null && w4?.ok === false && /newer version/.test(why), 'newer.5 points, counts, remove and Apply are refused with the sentence: "' + why + '"');
		h.check(JSON.stringify(still) === JSON.stringify(NEWER_BLOCK), 'newer.6 and the block is untouched');
		const t = await tool(page, 'deform_shape', { object: box, preset: 'squash' });
		const list = await tool(page, 'shape_form', { object: box, op: 'list' });
		h.check(/newer version/.test(t?.error ?? '') && list?.lattice === 'newer', 'newer.7 the AI is told the same, and can still read that it is there: ' + JSON.stringify(t).slice(0, 140) + ' / list: ' + JSON.stringify(list).slice(0, 160));
		// a save and a load carry it
		const round = await ev(async (u) => {
			const s = window.__tp.test.v1;
			const payload = JSON.parse(JSON.stringify(await s.sessions.buildSessionPayload('newer')));
			await s.sessions.applySession(payload, { backup: false, replicate: false });
			return window.__lx.read(s.objectsGroup).children.find((c) => c.name === 'From the future')?.userData.lattice ?? null;
		}, box);
		h.check(JSON.stringify(round) === JSON.stringify(NEWER_BLOCK), 'newer.8 a save and a load of this build keep it byte for byte');
		// a block this build CAN read arriving later replaces it and bends the object
		const again = await ev(() => window.__lx.byName('From the future'));
		await ev((u) => {
			const s = window.__tp.test.v1;
			s.latticeActions.applyLatticeMessage(window.__lx.obj(u), { parameter: 'lattice', uuid: u, lattice: { n: [2, 2, 2], mode: 'tri', box: { min: [-0.5, -0.5, -0.5], size: [1, 1, 1] }, p: [0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0] } });
		}, again);
		await frames(page, 6);
		const st2 = await stats();
		// the counterfactual of newer.3: the same part of the view does change once the block is one this build draws
		const shown = await delta(plain, await h.grabFrame(A, scenePart));
		h.check(st2.newer === 0 && st2.owners === 1 && shown > 2000, `newer.9 a readable block that arrives later is drawn (${st2.owners} live, ${st2.newer} newer, ${shown} px differ from the plain box)`);
		await clearScene();
	}

	// =============================================================================================================
	if (want('copy')) {
		console.log('== copy: a duplicate deforms by its own block');
		const ball = await primitive(page, { primitive: 'Sphere', name: 'Ball', position: [-1.5, 1, 0] });
		await deselect();
		await lookFrom(page, [0, 3.5, 8], [0, 1, 0]);
		await lat(page, 'latticeActions', 'addLattice', ball, { n: [2, 2, 2] });
		await lat(page, 'latticeActions', 'presetLattice', ball, 'squash', 0.5, 'y');
		await frames(page, 4);
		const dupe = await ev((u) => {
			const s = window.__tp.test.v1;
			const made = s.objectActions.duplicateObject(u, { at: [1.5, 1, 0] });
			return typeof made === 'string' ? made : (made?.uuid ?? null);
		}, ball);
		// a duplicate arrives selected: its outline and gizmo are not part of the shape
		await deselect();
		await frames(page, 8);
		const copy = dupe ?? (await ev((u) => window.__lx.read(window.__tp.test.v1.objectsGroup).children.find((c) => c.uuid !== u && c.userData?.lattice)?.uuid ?? null, ball));
		h.check(!!copy, 'copy.0 premise: the duplicate exists and carries a block');
		if (copy) {
			const st = await stats();
			const own = await ev(({ a, b }) => {
				const A = window.__lx.obj(a), B = window.__lx.obj(b);
				return { materials: A.material !== B.material, blocks: A.userData.lattice !== B.userData.lattice && JSON.stringify(A.userData.lattice.p) === JSON.stringify(B.userData.lattice.p) };
			}, { a: ball, b: copy });
			h.check(st.owners === 2 && own.materials && own.blocks, `copy.1 both are live with their own material clone and their own block (${st.owners} owners) ${JSON.stringify(own)}`);
			// the original goes back to rest: the copy keeps its squash
			const copyBox = await ev((u) => window.__lx.drawnBox(u), copy);
			await lat(page, 'latticeActions', 'removeLattice', ball);
			await frames(page, 6);
			const after = await ev((u) => {
				const s = window.__tp.test.v1;
				const mesh = window.__lx.obj(u);
				return { box: window.__lx.drawnBox(u), deformed: s.latticeRuntime.latticeStats().owners, hasBlock: !!mesh.userData.lattice };
			}, copy);
			h.check(after.hasBlock && after.deformed === 1 && Math.abs(after.box.max[1] - copyBox.max[1]) < 1e-6, 'copy.2 removing the original\'s lattice leaves the copy squashed (top ' + after.box.max[1].toFixed(3) + ' m)');
			// and the copy's drawn frame is the CPU's (it compiled its own block, not the original's on top)
			await ev((u) => window.__lx.basic(u, 0x999999), copy);
			const flat = await grab();
			await ev((u) => window.__lx.twin(u, 0x999999), copy);
			const cpu = await grab();
			await ev(() => window.__lx.dropTwins());
			const copyPar = await delta(flat, cpu);
			if (copyPar >= 60) keep('copy3', flat, cpu);
			h.check(copyPar < 60, `copy.3 PARITY: the copy is bent once, by its own block (${copyPar} px differ)`);
		}
		await clearScene();
	}

	h.check(bad.length === 0, 'console: no shader or program error in the whole run (' + bad.length + (bad[0] ? ': ' + bad[0].slice(0, 300) : '') + ')');
	await h.finish(browser);
});
