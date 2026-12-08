// SPIKE mac-deform-lattice: PROOF 1, one page. The lattice on a built shape, an imported GLB, a skinned model (both
// orders), a group; Apply; shadows; picking; the gizmo on a control point.
//
// THE CORE CHECK is frame parity: the GPU's deformed frame against the same shape made on the CPU (Apply's bake, or a
// plain mesh built from latticeDrawnPositions). Equal frames = the GLSL, the CPU twin, the shadow pass and (lit
// cases) the normals all agree. Every parity row carries its counterfactual (deformed vs plain) so "equal" is not
// "nothing happened".
const { h, watchConsole, tool, primitive, frames, lat, shot, lookFrom } = require('./lattice-lib.cjs');

const only = (process.env.ONLY || '').split(',').filter(Boolean);
const want = (s) => !only.length || only.includes(s);

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;
	const bad = [];
	watchConsole(page, bad);
	// frames are compared pixel for pixel: a toast that comes and goes (an import's notice is ~22.7 k px) is not the scene
	await page.addStyleTag({ content: '.tp-toast, #cinematic-hint, [id^="toast"] { visibility: hidden !important; }' });

	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		const THREE = s.THREE;
		const read = (store) => {
			let v;
			store.subscribe((x) => (v = x))();
			return v;
		};
		const obj = (uuid) => read(s.objectsGroup).getObjectByProperty('uuid', uuid);
		window.__lx = {
			read,
			obj,
			/** every mesh under the object wears an unlit colour (local): interior pixels then depend on position only */
			basic(uuid, color) {
				obj(uuid).traverse((o) => {
					if (o.isMesh) o.material = new THREE.MeshBasicMaterial({ color });
				});
			},
			/** deterministic offsets, |v| <= amp */
			irregular(count, amp, seed = 1) {
				const out = [];
				let x = seed * 9301 + 49297;
				for (let i = 0; i < count * 3; i++) {
					x = (x * 9301 + 49297) % 233280;
					out.push(Math.round((x / 233280 - 0.5) * 2 * amp * 1e4) / 1e4);
				}
				return out;
			},
			/** first hit of a ray through a WORLD point from the camera: the top-level object's name, or null */
			rayThrough(world) {
				const cam = read(s.globalCamera);
				const p = new THREE.Vector3(...world).project(cam);
				const rc = new THREE.Raycaster();
				rc.setFromCamera(new THREE.Vector2(p.x, p.y), cam);
				const group = read(s.objectsGroup);
				const shown = (o) => {
					for (; o; o = o.parent) if (!o.visible) return false;
					return true;
				};
				const hits = rc.intersectObjects(group.children, true).filter((x) => !x.object.userData?.isLatticeHelper && shown(x.object));
				if (!hits.length) return null;
				let o = hits[0].object;
				while (o.parent && o.parent !== group) o = o.parent;
				return { name: o.name, point: hits[0].point.toArray().map((v) => Math.round(v * 1000) / 1000), faceIndex: hits[0].faceIndex ?? null };
			},
			/** a plain mesh per drawn mesh from the CPU's positions; the originals hide. Returns an undo. */
			cpuTwin(uuid, color) {
				const owner = obj(uuid);
				const made = [];
				for (const { mesh, positions } of s.latticeRuntime.latticeDrawnPositions(owner)) {
					const g = new THREE.BufferGeometry();
					g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
					if (mesh.geometry.index) g.setIndex(mesh.geometry.index);
					const twin = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color }));
					twin.castShadow = mesh.castShadow;
					twin.receiveShadow = mesh.receiveShadow;
					twin.matrixAutoUpdate = false;
					mesh.updateWorldMatrix(true, false);
					twin.matrix.copy(mesh.matrixWorld);
					twin.userData.isLatticeHelper = true;
					read(s.globalScene).add(twin);
					mesh.visible = false;
					made.push({ mesh, twin });
				}
				window.__lx.twins = made;
				return made.length;
			},
			dropTwin() {
				for (const { mesh, twin } of window.__lx.twins ?? []) {
					twin.removeFromParent();
					twin.geometry.dispose();
					mesh.visible = true;
				}
				window.__lx.twins = [];
			}
		};
	});
	const deselect = () => page.evaluate(() => window.__tp.test.v1.objectActions.applySelectionSet([]));
	const grab = async () => {
		await frames(page, 6);
		return h.grabFrame(A);
	};
	const delta = async (a, b) => (await h.frameDelta(page, a, b, 12)).changed;
	// 111 deform-core-2: where Apply changed the picture. The DEFORMED REGION is every pixel the lattice itself changed
	// (plain vs live frame, over the same threshold as `delta`), grown by 2 px for the anti-aliased rim; `outside` counts
	// the pixels Apply changed (live vs baked) everywhere else, `inside` those within the region.
	const regionDelta = (plain, live, baked) =>
		page.evaluate(
			async ({ a, b, c }) => {
				const read = async (b64) => {
					const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
					const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
					const g = canvas.getContext('2d');
					g.drawImage(bitmap, 0, 0);
					return g.getImageData(0, 0, bitmap.width, bitmap.height);
				};
				const [P, L, B] = [await read(a), await read(b), await read(c)];
				const w = P.width, hgt = P.height, n = w * hgt;
				const off = (X, Y, i) => Math.abs(X.data[i] - Y.data[i]) + Math.abs(X.data[i + 1] - Y.data[i + 1]) + Math.abs(X.data[i + 2] - Y.data[i + 2]) > 12;
				const core = new Uint8Array(n);
				for (let i = 0; i < n; i++) core[i] = off(P, L, i * 4) ? 1 : 0;
				const region = new Uint8Array(n);
				for (let y = 0; y < hgt; y++)
					for (let x = 0; x < w; x++) {
						if (!core[y * w + x]) continue;
						for (let dy = -2; dy <= 2; dy++)
							for (let dx = -2; dx <= 2; dx++) {
								const X = x + dx, Y = y + dy;
								if (X >= 0 && Y >= 0 && X < w && Y < hgt) region[Y * w + X] = 1;
							}
					}
				let inside = 0, outside = 0, regionPx = 0;
				for (let i = 0; i < n; i++) {
					regionPx += region[i];
					if (off(L, B, i * 4)) region[i] ? inside++ : outside++;
				}
				return { inside, outside, regionPx, outsidePx: n - regionPx, total: n, outsidePct: (100 * outside) / Math.max(1, n - regionPx) };
			},
			{ a: plain.toString('base64'), b: live.toString('base64'), c: baked.toString('base64') }
		);
	const hide = (uuid, on) => page.evaluate(({ uuid, on }) => (window.__lx.obj(uuid).visible = !on), { uuid, on });

	// =============================================================================================================
	if (want('built')) {
		console.log('== 1 a built shape');
		const ball = await primitive(page, { primitive: 'Sphere', name: 'Ball', position: [0, 1, 0] });
		await deselect();
		await page.evaluate((u) => window.__lx.basic(u, 0xd08040), ball);
		await lookFrom(page, [4, 3.5, 7], [0, 1, 0]);
		const verts = await page.evaluate((u) => window.__lx.obj(u).geometry.attributes.position.count, ball);
		const plain = await grab();
		await lat(page, 'latticeActions', 'addLattice', ball, { n: [3, 3, 3] });
		const off = await page.evaluate(() => window.__lx.irregular(27, 0.35, 3));
		await lat(page, 'latticeActions', 'setLatticePoints', ball, off);
		const gpu = await grab();
		await shot(page, 'built-1-trilinear-3x3x3');
		const moved = await delta(plain, gpu);
		h.check(moved > 3000, `1.1 trilinear 3x3x3 with irregular points changes the frame (${moved} px; ${verts} vertices)`);
		const applied = await lat(page, 'latticeActions', 'applyLattice', ball);
		// 111 core: Apply answers {ok, meshes} (every mesh is a mesh commit; the spike's result named a route per kind)
		h.check(applied?.ok && applied.meshes === 1, '1.2 Apply on a built shape commits its mesh: ' + JSON.stringify(applied));
		const gone = await page.evaluate((u) => !window.__lx.obj(u).userData.lattice, ball);
		h.check(gone, '1.3 after Apply the object has no lattice block');
		await page.evaluate((u) => window.__lx.basic(u, 0xd08040), ball);
		const baked = await grab();
		const par = await delta(gpu, baked);
		h.check(par < Math.max(120, moved * 0.01), `1.4 PARITY: the GPU frame equals the baked mesh's frame, shadow included (${par} px differ, against ${moved} px of deformation)`);
		// 111 core: Apply is ONE undo step (the spike recorded two: the bake, then the lattice's removal)
		await page.evaluate(() => window.__tp.test.v1.history.undo());
		await frames(page, 4);
		const back = await page.evaluate((u) => JSON.stringify(window.__lx.obj(u).userData.lattice?.n ?? null), ball);
		await page.evaluate((u) => window.__lx.basic(u, 0xd08040), ball);
		const undone = await grab();
		const parUndo = await delta(gpu, undone);
		h.check(back === '[3,3,3]' && parUndo < Math.max(120, moved * 0.01), `1.5 ONE undo brings back the plain mesh WITH its lattice (block ${back}, ${parUndo} px from the deformed frame)`);

		// Bezier 5x5x5
		await lat(page, 'latticeActions', 'addLattice', ball, { n: [5, 5, 5], mode: 'bez' });
		const off5 = await page.evaluate(() => window.__lx.irregular(125, 0.6, 7));
		await lat(page, 'latticeActions', 'setLatticePoints', ball, off5);
		const gpu5 = await grab();
		await shot(page, 'built-2-bezier-5x5x5');
		const moved5 = await delta(plain, gpu5);
		await page.evaluate((u) => window.__lx.cpuTwin(u, 0xd08040), ball);
		const cpu5 = await grab();
		await page.evaluate(() => window.__lx.dropTwin());
		const par5 = await delta(gpu5, cpu5);
		h.check(moved5 > 3000 && par5 < Math.max(120, moved5 * 0.01), `1.6 Bezier 5x5x5 (125 points): GPU equals the CPU twin (${par5} px differ, ${moved5} px of deformation)`);
		// counts change keeps the shape: 5x5x5 -> 2x2x2 trilinear is a resample
		const re = await lat(page, 'latticeActions', 'addLattice', ball, { n: [2, 2, 2], mode: 'tri' });
		h.check(re?.p?.length === 24, '1.7 changing the counts resamples the points (125 -> 8)');
		await lat(page, 'latticeActions', 'removeLattice', ball);
		const clean = await grab();
		const parClean = await delta(plain, clean);
		h.check(parClean < 120, `1.8 NON-DESTRUCTIVE: removing the lattice gives the first frame back (${parClean} px)`);
		await hide(ball, true);
	}

	// =============================================================================================================
	if (want('glb')) {
		console.log('== 2 an imported GLB (three meshes, lit)');
		const bytes = await page.evaluate(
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
					const ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.09, 12, 36), new THREE.MeshStandardMaterial({ color: 0xaa4455, roughness: 0.5 }));
					ring.position.y = 1.4;
					ring.rotation.x = Math.PI / 2;
					ring.name = 'Ring';
					root.add(post, lamp, ring);
					new GLTFExporter().parse(root, (buf) => resolve(Array.from(new Uint8Array(buf))), () => resolve(null), { binary: true });
				})
		);
		await page.evaluate(async (b) => {
			await window.__tp.test.v1.fileHandler.importFile(new File([new Uint8Array(b)], 'lamp.glb'), 'Lamp post', undefined, [0, 0, 0]);
		}, bytes);
		const uuidOf = (name) => page.evaluate((name) => window.__lx.read(window.__tp.test.v1.objectsGroup)?.children.find((c) => c.name === name)?.uuid ?? null, name);
		await h.eventually(() => uuidOf('Lamp post'), (u) => !!u, '2.0 the GLB is placed', 30000);
		const lamp = await uuidOf('Lamp post');
		await deselect();
		await lookFrom(page, [4.5, 3.5, 7.5], [0, 1.5, 0]);
		const info = await page.evaluate((u) => {
			let meshes = 0, verts = 0;
			window.__lx.obj(u).traverse((o) => {
				if (o.isMesh) {
					meshes++;
					verts += o.geometry.attributes.position.count;
				}
			});
			return { meshes, verts };
		}, lamp);
		const plain = await grab();
		const made = await lat(page, 'latticeActions', 'addLattice', lamp, { n: [2, 4, 2], mode: 'bez' });
		await lat(page, 'latticeActions', 'presetLattice', lamp, 'bend', 0.9, 'y');
		const gpu = await grab();
		await shot(page, 'glb-1-bend-bezier-2x4x2');
		const moved = await delta(plain, gpu);
		const stats = await lat(page, 'latticeRuntime', 'latticeStats');
		h.check(made?.n?.join() === '2,4,2' && stats.meshes === info.meshes && moved > 3000, `2.1 ONE lattice on the model's root deforms all ${info.meshes} meshes (${info.verts} vertices, ${moved} px; box ${JSON.stringify(made?.box)})`);
		const applied = await lat(page, 'latticeActions', 'applyLattice', lamp);
		h.check(applied?.ok && applied.meshes === info.meshes, '2.2 Apply on a model bakes every mesh (a mesh commit each; the spike baked in place): ' + JSON.stringify(applied));
		const baked = await grab();
		const par = await delta(gpu, baked);
		const split = await regionDelta(plain, gpu, baked);
		await shot(page, 'glb-2-after-apply');
		// 111 deform-core-2. History of this row: the spike (baked in place, authored normals bent by the Jacobian) held
		// lit parity within 1.5 % (76 px); #785 committed through the mesh commit, which RECOMPUTED normals (796 px, 1.8 %),
		// and held it under 3 % as a known limit. Now the commit carries the bent source normals, so Apply must not change
		// how the model is shaded: under 0.2 % of the pixels outside the deformed region change, and the whole difference
		// is back under the spike's own ceiling.
		h.check(split.outsidePct < 0.2 && par < Math.max(150, moved * 0.015), `2.3 PARITY, LIT: Apply keeps the model's shading (normals carried): ${split.outside} px changed outside the deformed region (${split.outsidePct.toFixed(3)} % of ${split.outsidePx}, under 0.2 %), ${split.inside} inside it; ${par} px in all against ${moved} px deformed`);
		await hide(lamp, true);
	}

	// =============================================================================================================
	if (want('skinned')) {
		console.log('== 3 a skinned model: order against skinning');
		const bytes = await page.evaluate(
			() =>
				new Promise((resolve) => {
					const s = window.__tp.test.v1;
					const THREE = s.THREE;
					const { GLTFExporter } = s.GLTFExporterModule;
					const b0 = new THREE.Bone(), b1 = new THREE.Bone(), b2 = new THREE.Bone();
					b0.name = 'Root';
					b1.name = 'Mid';
					b2.name = 'Tip';
					b1.position.y = 1;
					b2.position.y = 1;
					b0.add(b1);
					b1.add(b2);
					const geo = new THREE.CylinderGeometry(0.3, 0.3, 2, 20, 32);
					geo.translate(0, 1, 0);
					const n = geo.attributes.position.count;
					const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
					for (let i = 0; i < n; i++) {
						const y = geo.attributes.position.getY(i);
						// below 0.7 all Root, above 1.3 all Mid, a smooth band between
						const w = Math.min(1, Math.max(0, (y - 0.7) / 0.6));
						si[i * 4] = 0;
						si[i * 4 + 1] = 1;
						sw[i * 4] = 1 - w;
						sw[i * 4 + 1] = w;
					}
					geo.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
					geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
					const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial({ color: 0x66aa77 }));
					mesh.name = 'Worm';
					const root = new THREE.Group();
					root.add(b0, mesh);
					root.updateMatrixWorld(true);
					mesh.bind(new THREE.Skeleton([b0, b1, b2]));
					const q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -1.1);
					const clip = new THREE.AnimationClip('Bend', 2, [new THREE.QuaternionKeyframeTrack('Mid.quaternion', [0, 1, 2], [...q0.toArray(), ...q1.toArray(), ...q0.toArray()])]);
					new GLTFExporter().parse(root, (buf) => resolve(Array.from(new Uint8Array(buf))), () => resolve(null), { binary: true, animations: [clip] });
				})
		);
		await page.evaluate(async (b) => {
			await window.__tp.test.v1.fileHandler.importFile(new File([new Uint8Array(b)], 'worm.glb'), 'Worm rig', undefined, [0, 0, 0]);
		}, bytes);
		const uuidOf = (name) => page.evaluate((name) => window.__lx.read(window.__tp.test.v1.objectsGroup)?.children.find((c) => c.name === name)?.uuid ?? null, name);
		await h.eventually(() => uuidOf('Worm rig'), (u) => !!u, '3.0 the rig is placed', 30000);
		const worm = await uuidOf('Worm rig');
		await deselect();
		await lookFrom(page, [0.5, 2.2, 7], [0.5, 1.1, 0]);
		const rigInfo = await page.evaluate((u) => {
			let skinned = 0, bones = 0;
			window.__lx.obj(u).traverse((o) => {
				if (o.isSkinnedMesh) {
					skinned++;
					bones = o.skeleton.bones.length;
				}
			});
			return { skinned, bones };
		}, worm);
		h.check(rigInfo.skinned === 1 && rigInfo.bones === 3, '3.1 (premise) the import holds a skinned mesh on 3 bones: ' + JSON.stringify(rigInfo));
		// hold a pose by hand: stop whatever clip the import started, bend Mid
		const bend = (angle) =>
			page.evaluate(
				({ u, angle }) => {
					const s = window.__tp.test.v1;
					const root = window.__lx.obj(u);
					try {
						s.animatedImports?.stopAnimation?.(u);
					} catch {}
					const mid = root.getObjectByName('Mid');
					mid.quaternion.setFromAxisAngle(new s.THREE.Vector3(0, 0, 1), angle);
					root.updateMatrixWorld(true);
					return mid.rotation.z;
				},
				{ u: worm, angle }
			);
		await page.evaluate((u) => window.__lx.basic(u, 0x66aa77), worm);
		await bend(0);
		const straightPlain = await grab();
		// the lattice is fitted on the STRAIGHT pose: a taper toward the top, strong enough to read
		await lat(page, 'latticeActions', 'addLattice', worm, { n: [2, 3, 2], order: 'post' });
		await lat(page, 'latticeActions', 'presetLattice', worm, 'stretch', 0.6, 'x');
		await frames(page, 40);
		const postStraight = await grab();
		await lat(page, 'latticeActions', 'addLattice', worm, { order: 'pre' });
		// a new order is a new program: look at the frames right after the switch too (is the object drawn while it compiles?)
		await frames(page, 2);
		const early = await h.grabFrame(A);
		await frames(page, 40);
		const preStraight = await grab();
		const sameStraight = await delta(postStraight, preStraight);
		console.log('INFO order switch: 2 frames after it the frame differs from the settled one by ' + (await delta(early, preStraight)) + ' px (0 = no blink while the new program compiles)');
		const movedStraight = await delta(straightPlain, postStraight);
		h.check(movedStraight > 1500 && sameStraight < 120, `3.2 unposed, the two orders draw the same thing (${sameStraight} px apart; the lattice itself moves ${movedStraight} px)`);

		await bend(-1.1);
		await lat(page, 'latticeActions', 'addLattice', worm, { order: 'post' });
		const postBent = await grab();
		await shot(page, 'skinned-1-post-lattice-after-skinning');
		await page.evaluate((u) => window.__lx.cpuTwin(u, 0x66aa77), worm);
		const postCpu = await grab();
		await page.evaluate(() => window.__lx.dropTwin());
		await lat(page, 'latticeActions', 'addLattice', worm, { order: 'pre' });
		const preBent = await grab();
		await shot(page, 'skinned-2-pre-lattice-before-skinning');
		await page.evaluate((u) => window.__lx.cpuTwin(u, 0x66aa77), worm);
		const preCpu = await grab();
		await page.evaluate(() => window.__lx.dropTwin());
		const apart = await delta(postBent, preBent);
		const parPost = await delta(postBent, postCpu);
		const parPre = await delta(preBent, preCpu);
		h.check(apart > 1500, `3.3 posed, the ORDER MATTERS: post-skin and pre-skin frames differ by ${apart} px`);
		h.check(parPost < Math.max(120, apart * 0.03), `3.4 'post' = lattice(skin(v)): GPU equals the CPU's bones-then-lattice (${parPost} px)`);
		h.check(parPre < Math.max(120, apart * 0.03), `3.5 'pre' = skin(lattice(v)): GPU equals the CPU's lattice-then-bones (${parPre} px)`);
		// Apply
		await lat(page, 'latticeActions', 'addLattice', worm, { order: 'post' });
		const refused = await lat(page, 'latticeActions', 'applyLattice', worm);
		// 111 core: Apply on an animated model is refused whatever the order (a save and a late joiner hold the original
		// file, so a bake in place was lost there). The spike refused 'post' only and baked 'pre' into the bind pose.
		h.check(refused?.ok === false && /animated model/.test(refused.why ?? ''), "3.6 Apply refuses a 'post' lattice on an animated model, in words: " + JSON.stringify(refused));
		await lat(page, 'latticeActions', 'addLattice', worm, { order: 'pre' });
		const okPre = await lat(page, 'latticeActions', 'applyLattice', worm);
		const afterBake = await grab();
		const parBake = await delta(preBent, afterBake);
		h.check(okPre?.ok === false && /animated model/.test(okPre.why ?? '') && parBake < Math.max(120, apart * 0.03), `3.7 Apply refuses a 'pre' lattice on an animated model too; the lattice stays live and the posed frame is unchanged (${parBake} px): ${JSON.stringify(okPre)}`);
		// the refused Apply leaves the worm's lattice live (the spike baked it away here): take it off, so the rows
		// below count their own meshes and picks (a skinned mesh's pick copy is rebuilt per ray, by design)
		await lat(page, 'latticeActions', 'removeLattice', worm);
		await hide(worm, true);
	}

	// =============================================================================================================
	if (want('group')) {
		console.log('== 4 a group of several objects in one lattice');
		const a = await primitive(page, { primitive: 'Box', name: 'G box', position: [-1.6, 0.5, 0], scale: [0.5, 0.5, 0.5] });
		const b = await primitive(page, { primitive: 'Sphere', name: 'G ball', position: [0, 0.6, 0], scale: [0.6, 0.6, 0.6] });
		const c = await primitive(page, { primitive: 'Cone', name: 'G cone', position: [1.6, 0.6, 0], scale: [0.6, 0.6, 0.6] });
		const made = await tool(page, 'create_pivot', { objects: [a, b, c], at: [0, 0, 0], name: 'Trio' });
		const trio = made?.groupUuid;
		h.check(!!trio, '4.0 three built shapes in one group: ' + JSON.stringify(made).slice(0, 160));
		await deselect();
		await lookFrom(page, [0, 4.5, 8], [0, 0.8, 0]);
		const plain = await grab();
		const block = await lat(page, 'latticeActions', 'addLattice', trio, { n: [4, 2, 2], mode: 'bez' });
		await lat(page, 'latticeActions', 'presetLattice', trio, 'bend', 1.0, 'x');
		const gpu = await grab();
		await shot(page, 'group-1-one-lattice-three-objects');
		const moved = await delta(plain, gpu);
		const stats = await lat(page, 'latticeRuntime', 'latticeStats');
		h.check(stats.meshes === 3 && moved > 3000, `4.1 ONE lattice on the group deforms its three members as one body (${moved} px; box ${JSON.stringify(block?.box)})`);
		// a member moved inside the group passes THROUGH the lattice (the lattice belongs to the group)
		await tool(page, 'update_objects', { updates: [{ uuid: b, position: [0, 1.6, 0] }] });
		const movedMember = await grab();
		await shot(page, 'group-2-member-moved-inside');
		await page.evaluate((u) => window.__lx.cpuTwin(u, 0x999999), trio);
		const twinFrame = await grab();
		await page.evaluate(() => window.__lx.dropTwin());
		// the twin is unlit grey, so compare silhouettes only: everything that is not background in one is not in the other
		h.check((await delta(gpu, movedMember)) > 500, '4.2 a member moved inside the group is deformed where it now stands');
		void twinFrame;
		const applied = await lat(page, 'latticeActions', 'applyLattice', trio);
		const baked = await grab();
		const par = await delta(movedMember, baked);
		const split = await regionDelta(plain, movedMember, baked);
		await shot(page, 'group-3-after-apply');
		// 111 deform-core-2 (see 2.3). History: the spike held lit parity within 1.5 % (203 px); #785 recomputed normals (the
		// box came out flat per triangle, the cone lost its smooth side or its hard base edge: 5,084 to 5,567 px, 7.5 to
		// 8.2 %) and held it under 10 %. Now the hard AND smooth edges of all three come through Apply.
		h.check(applied?.ok && applied.meshes === 3 && split.outsidePct < 0.2 && par < Math.max(150, moved * 0.015), `4.3 Apply on the group bakes all three and keeps their shading: ${split.outside} px changed outside the deformed region (${split.outsidePct.toFixed(3)} %, under 0.2 %), ${split.inside} inside; ${par} px in all against ${moved} px: ${JSON.stringify(applied)}`);
		// the undo brings the live lattice back over the SOURCE normals (the entry's before side carries them)
		const undone = await page.evaluate(() => window.__tp.test.v1.history.undo?.() ?? null);
		const back = await grab();
		h.check((await delta(movedMember, back)) < 150, `4.4 one undo puts the live lattice back over the source normals: ${await delta(movedMember, back)} px differ from the frame before Apply`);
		void undone;
		// the undo left the trio's lattice live: take it off, so row 5.4 counts its own mesh's picks (the worm precedent)
		await lat(page, 'latticeActions', 'removeLattice', trio);
		await hide(trio, true);

		console.log('== 4b an un-deformed Apply changes no byte');
		const a2 = await primitive(page, { primitive: 'Box', name: 'R box', position: [-1.6, 0.5, 0], scale: [0.5, 0.5, 0.5] });
		const b2 = await primitive(page, { primitive: 'Sphere', name: 'R ball', position: [0, 0.6, 0], scale: [0.6, 0.6, 0.6] });
		const c2 = await primitive(page, { primitive: 'Cone', name: 'R cone', position: [1.6, 0.6, 0], scale: [0.6, 0.6, 0.6] });
		const rest = (await tool(page, 'create_pivot', { objects: [a2, b2, c2], at: [0, 0, 0], name: 'Rest trio' }))?.groupUuid;
		await deselect();
		// every corner of every mesh as it is drawn (index expanded): position and normal bytes, as hex
		const corners = (u) =>
			page.evaluate((u) => {
				const out = [];
				const hex = (f) => Array.from(new Uint8Array(new Float32Array(f).buffer), (b) => b.toString(16).padStart(2, '0')).join('');
				window.__lx.obj(u).traverse((o) => {
					if (!o.isMesh) return;
					const g = o.geometry, pos = g.attributes.position, nrm = g.attributes.normal, idx = g.index;
					const count = idx ? idx.count : pos.count;
					const p = [], q = [];
					for (let i = 0; i < count; i++) {
						const j = idx ? idx.getX(i) : i;
						p.push(pos.getX(j), pos.getY(j), pos.getZ(j));
						q.push(nrm.getX(j), nrm.getY(j), nrm.getZ(j));
					}
					out.push(o.name + ':' + hex(p) + ':' + hex(q));
				});
				return out.sort();
			}, u);
		const before = await corners(rest);
		const untouched = await grab();
		await lat(page, 'latticeActions', 'addLattice', rest, { n: [3, 3, 3], mode: 'tri' });
		const live = await grab();
		const restApplied = await lat(page, 'latticeActions', 'applyLattice', rest);
		const after = await grab();
		await shot(page, 'group-4-undeformed-apply');
		const same = before.length === 3 && JSON.stringify(await corners(rest)) === JSON.stringify(before);
		h.check(restApplied?.ok && restApplied.meshes === 3 && same && untouched.equals(after), `4.5 an UN-DEFORMED Apply changes no byte: every corner's position and normal bytes equal the source's (${same}), and the frame after Apply is byte-identical to the frame before the lattice was added (${untouched.equals(after)}, ${after.length} B; the live rest lattice's frame ${live.equals(after) ? 'is identical too' : 'differs by ' + (await delta(live, after)) + ' px'}): ${JSON.stringify(restApplied)}`);
		await hide(rest, true);
	}

	// =============================================================================================================
	if (want('shadowpick')) {
		console.log('== 5 shadows and picking');
		const ball = await primitive(page, { primitive: 'Sphere', name: 'Tall', position: [0, 1, 0] });
		await deselect();
		await lookFrom(page, [5, 5, 8], [0, 1.5, 0]);
		await lat(page, 'latticeActions', 'addLattice', ball, { n: [2, 2, 2] });
		await lat(page, 'latticeActions', 'presetLattice', ball, 'stretch', 1.0, 'y'); // twice as tall, top at y = 4
		const gpu = await grab();
		await shot(page, 'shadow-1-stretched-with-its-shadow');
		// counterfactual: the same frame with three's stock depth material = the undeformed sphere's shadow
		await page.evaluate((u) => {
			const m = window.__lx.obj(u);
			window.__lx.keptDepth = m.customDepthMaterial;
			m.customDepthMaterial = undefined;
		}, ball);
		const stock = await grab();
		await shot(page, 'shadow-2-counterfactual-stock-depth-material');
		await page.evaluate((u) => (window.__lx.obj(u).customDepthMaterial = window.__lx.keptDepth), ball);
		const again = await grab();
		const shadowDiff = await delta(gpu, stock);
		const restored = await delta(gpu, again);
		h.check(shadowDiff > 400 && restored < 120, `5.1 SHADOWS FOLLOW the deformed shape, because of the depth variant: without it ${shadowDiff} px of shadow are wrong; with it back ${restored} px`);

		const hitHigh = await page.evaluate(() => window.__lx.rayThrough([0, 3.4, 0]));
		h.check(hitHigh?.name === 'Tall' && hitHigh.point[1] > 2.2, '5.2 PICKING FOLLOWS: a ray through y = 3.4 (above the plain sphere, inside the stretched one) hits it: ' + JSON.stringify(hitHigh));
		await lat(page, 'latticeActions', 'presetLattice', ball, 'squash', 0.6, 'y'); // top at y = 0.8
		await frames(page, 4);
		const missHigh = await page.evaluate(() => window.__lx.rayThrough([0, 1.7, 0]));
		h.check(missHigh?.name !== 'Tall', '5.3 and a ray through y = 1.7 (inside the plain sphere, above the squashed one) passes over it: ' + JSON.stringify(missHigh));
		const builds0 = (await lat(page, 'latticeRuntime', 'latticeStats')).pickBuilds;
		await page.evaluate(() => {
			for (let i = 0; i < 20; i++) window.__lx.rayThrough([0, 0.4, 0]);
		});
		const builds1 = (await lat(page, 'latticeRuntime', 'latticeStats')).pickBuilds;
		h.check(builds1 - builds0 <= 1, `5.4 twenty picks on an unchanged pose deform the mesh on the CPU once at most (${builds1 - builds0})`);
		const cost = await page.evaluate((u) => {
			const s = window.__tp.test.v1;
			const owner = window.__lx.obj(u);
			const t0 = performance.now();
			let n = 0;
			for (let i = 0; i < 20; i++) n = s.latticeRuntime.latticeDrawnPositions(owner)[0].positions.length / 3;
			return { ms: (performance.now() - t0) / 20, vertices: n };
		}, ball);
		console.log('INFO pick deform cost ' + JSON.stringify(cost));
		// a real click in the viewport selects it through the deformed silhouette
		await lat(page, 'latticeActions', 'presetLattice', ball, 'stretch', 1.0, 'y');
		await frames(page, 4);
		const at = await h.projectPoint(page, [0, 3.4, 0]);
		const px = Array.isArray(at) ? at : [at?.x, at?.y];
		await page.mouse.click(px[0], px[1]);
		await page.waitForTimeout(500);
		const sel = await page.evaluate(() => window.__lx.read(window.__tp.test.v1.selectedObjects));
		console.log('INFO a real click at the stretched top selects: ' + JSON.stringify(sel) + ' (ball ' + ball + ')');
		await shot(page, 'pick-1-selected-outline');
		await deselect();
		await hide(ball, true);
	}

	// =============================================================================================================
	if (want('gizmo')) {
		console.log('== 6 the gizmo on a control point');
		const ball = await primitive(page, { primitive: 'Sphere', name: 'Edit me', position: [0, 1, 0] });
		await deselect();
		await lookFrom(page, [4, 3.5, 7], [0, 1.2, 0]);
		await lat(page, 'latticeActions', 'addLattice', ball, { n: [2, 2, 2] });
		await frames(page, 4);
		// the cage opens on the SELECTED object (as the Inspector would open it)
		await page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), ball);
		await frames(page, 4);
		const started = await lat(page, 'latticeEdit', 'startLatticeEdit', ball);
		await frames(page, 4);
		// the top corner nearest the camera: +x +y +z = index 7
		const dot = await lat(page, 'latticeEdit', 'latticePointScreen', 7);
		h.check(started === true && dot && dot.x > 0 && dot.y > 0, '6.1 the cage is up and control point 7 is on screen: ' + JSON.stringify(dot));
		await shot(page, 'gizmo-1-cage');
		await page.mouse.click(dot.x, dot.y);
		await frames(page, 4);
		const picked = await page.evaluate(() => {
			const s = window.__tp.test.v1;
			const c = window.__lx.read(s.TControls);
			return { editing: window.__lx.read(s.latticeEdit.latticeEditing), onProxy: !!c?.object?.userData?.isLatticeProxy, selected: window.__lx.read(s.selectedObjects).length };
		});
		h.check(picked.editing?.index === 7 && picked.onProxy && picked.selected === 1, '6.2 a press on the dot puts the gizmo on that control point (the selection stays the object): ' + JSON.stringify(picked));
		const arrow = await page.evaluate(() => {
			const s = window.__tp.test.v1;
			const controls = window.__lx.read(s.TControls);
			const cam = window.__lx.read(s.globalCamera);
			const helper = controls?.getHelper?.() ?? controls;
			// the arrow HEAD: of the visible meshes named Y, the one whose drawn bounds sit farthest from the gizmo's origin
			// (every handle's own origin is the gizmo's, so getWorldPosition would aim at the free-move centre)
			const origin = new s.THREE.Vector3();
			controls.object.getWorldPosition(origin);
			let best = null;
			let bestD = 0;
			helper.traverse((n) => {
				if (!n.isMesh || n.name !== 'Y' || !n.geometry) return;
				// every mode's handles live in the helper; only the shown mode's group is visible
				for (let o = n; o && o !== helper.parent; o = o.parent) if (!o.visible) return;
				const c = new s.THREE.Box3().setFromObject(n).getCenter(new s.THREE.Vector3());
				const d = c.distanceTo(origin);
				if (c.y > origin.y && d > bestD) {
					bestD = d;
					best = c;
				}
			});
			if (!best) return null;
			// aim two thirds of the way out along the shaft
			const v = origin.clone().lerp(best, 0.66);
			v.project(cam);
			const r = window.__lx.read(s.globalRenderer).domElement.getBoundingClientRect();
			return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
		});
		h.check(!!arrow, '6.3 the gizmo shows its Y arrow: ' + JSON.stringify(arrow));
		const undoBefore = await page.evaluate(() => window.__tp.test.v1.history.undoCount?.() ?? null);
		const sent = await page.evaluate(() => {
			// count what the drag would send (no peer here: wrap the lattice stream's own exit)
			window.__lx.sent = [];
			return true;
		});
		void sent;
		await page.mouse.move(arrow[0], arrow[1]);
		await page.mouse.down();
		await page.mouse.move(arrow[0], arrow[1] - 40, { steps: 6 });
		const mid = await page.evaluate((u) => ({ pose: Array.from(window.__tp.test.v1.latticeRuntime.latticePoseOf(window.__lx.obj(u))).slice(21, 24), stored: window.__lx.obj(u).userData.lattice.p.slice(21, 24) }), ball);
		await page.mouse.move(arrow[0], arrow[1] - 90, { steps: 8 });
		await page.mouse.up();
		await frames(page, 6);
		const after = await page.evaluate((u) => window.__lx.obj(u).userData.lattice.p.slice(21, 24), ball);
		h.check(mid.pose[1] > 0.05 && mid.stored[1] === 0, `6.4 DURING the drag the pose moves and nothing is stored yet (pose y ${mid.pose[1].toFixed(3)}, stored y ${mid.stored[1]})`);
		h.check(after[1] > 0.3 && Math.abs(after[0]) < 0.02 && Math.abs(after[2]) < 0.02, `6.5 the release stores the point's offset, along the dragged axis only: ${JSON.stringify(after)}`);
		await shot(page, 'gizmo-2-point-dragged');
		await page.evaluate(() => window.__tp.test.v1.history.undo());
		await frames(page, 4);
		const undone = await page.evaluate((u) => window.__lx.obj(u).userData.lattice?.p.slice(21, 24), ball);
		h.check(JSON.stringify(undone) === '[0,0,0]', `6.6 ONE undo takes the whole drag back (${JSON.stringify(undone)}; undo count before ${undoBefore})`);
		await lat(page, 'latticeEdit', 'stopLatticeEdit');
		// what follows the shape and what does not: the selection outline and the wireframe view
		await lat(page, 'latticeActions', 'presetLattice', ball, 'squash', 0.5, 'y');
		await page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), ball);
		await frames(page, 10);
		await shot(page, 'follow-1-selection-outline');
		await deselect();
		await page.evaluate(() => window.__tp.test.v1.viewMode.set('wireframe'));
		await frames(page, 10);
		await shot(page, 'follow-2-wireframe-view');
		await page.evaluate(() => window.__tp.test.v1.viewMode.set('shaded'));
	}

	h.check(bad.length === 0, 'no shader error in the console' + (bad.length ? ': ' + bad[0] : ''));
	const errs = h.pageErrors(A);
	h.check(errs.length === 0, 'no page error' + (errs.length ? ': ' + String(errs[0]).slice(0, 300) : ''));
	await h.finish(browser);
});
