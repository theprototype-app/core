// SPIKE mac-deform-lattice: PROOF 2, two peers (+ a late joiner). A second peer sees the deformation from the control
// points alone; bytes per change (the message as JSON, and what the data channel really carried); forms blend on the
// peer from one small message; Apply reaches the peer; a late joiner and a saved session hold the block.
const { h, watchConsole, primitive, frames, lat, shot, lookFrom } = require('./lattice-lib.cjs');

h.run(async () => {
	const browser = await h.launch({ args: [...h.GPU_ARGS] });
	const meter = () => {
		// what every data channel of this page sends, in bytes (peerjs packs to ArrayBuffer; a string counts its UTF-8)
		window.__wire = { bytes: 0, sends: 0 };
		const send = RTCDataChannel.prototype.send;
		RTCDataChannel.prototype.send = function (data) {
			const n = typeof data === 'string' ? new TextEncoder().encode(data).length : (data?.byteLength ?? data?.size ?? 0);
			window.__wire.bytes += n;
			window.__wire.sends++;
			return send.call(this, data);
		};
	};
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 720 } } });
	const B = await h.setupPage(browser, 'B', { context: { viewport: { width: 1280, height: 720 } } });
	const bad = [];
	watchConsole(A.page, bad);
	watchConsole(B.page, bad);
	await A.page.evaluate(meter);
	await h.connect(B, A);

	for (const P of [A.page, B.page])
		await P.evaluate(() => {
			const s = window.__tp.test.v1;
			const read = (store) => {
				let v;
				store.subscribe((x) => (v = x))();
				return v;
			};
			window.__lx = {
				read,
				obj: (uuid) => read(s.objectsGroup).getObjectByProperty('uuid', uuid),
				byName: (name) => read(s.objectsGroup).children.find((c) => c.name === name)?.uuid ?? null,
				block: (uuid) => JSON.parse(JSON.stringify(read(s.objectsGroup).getObjectByProperty('uuid', uuid)?.userData?.lattice ?? null)),
				pose: (uuid) => {
					const p = s.latticeRuntime.latticePoseOf(read(s.objectsGroup).getObjectByProperty('uuid', uuid));
					return p ? Array.from(p, (v) => Math.round(v * 1e4) / 1e4) : null;
				},
				positionsHash(uuid) {
					let hsh = 0, n = 0;
					read(s.objectsGroup).getObjectByProperty('uuid', uuid).traverse((o) => {
						if (!o.isMesh) return;
						const a = o.geometry.attributes.position;
						for (let i = 0; i < a.count * 3; i++) {
							hsh = (Math.imul(hsh, 31) + Math.round(a.array[i] * 1e3)) | 0;
							n++;
						}
					});
					return { hash: hsh, floats: n };
				}
			};
			// every message this page's session sends, by JSON size (binary fields counted by their byte length)
			const pc = read(s.peers);
			window.__msgs = [];
			if (pc && !pc.__latSpy) {
				pc.__latSpy = true;
				const send = pc.send.bind(pc);
				pc.send = (m) => {
					try {
						let bin = 0;
						const json = JSON.stringify(m, (k, v) => {
							if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) {
								bin += v.byteLength;
								return 0;
							}
							return v;
						});
						window.__msgs.push({ type: m.type, parameter: m.parameter ?? null, bytes: json.length + bin });
					} catch {}
					return send(m);
				};
			}
		});
	const msgs = async (filter) => {
		const all = await A.page.evaluate(() => window.__msgs.splice(0));
		return all.filter(filter ?? (() => true));
	};
	const isLat = (m) => m.type === 'objectParameters' && /^lattice/.test(m.parameter ?? '');
	const wire = () => A.page.evaluate(() => ({ ...window.__wire }));
	const grabB = async () => {
		await frames(B.page, 6);
		return h.grabFrame(B);
	};

	// ---- 1 the block travels, the peer deforms its own copy -------------------------------------------------
	const ball = await primitive(A.page, { primitive: 'Sphere', name: 'Ball', position: [0, 1, 0] });
	await A.page.evaluate(() => window.__tp.test.v1.objectActions.applySelectionSet([]));
	await h.eventually(() => B.page.evaluate(() => window.__lx.byName('Ball')), (u) => !!u, '1.0 B holds the ball', 30000);
	const sameId = (await B.page.evaluate(() => window.__lx.byName('Ball'))) === ball;
	h.check(sameId, '1.1 (premise) a built shape has ONE uuid on both peers');
	for (const P of [A.page, B.page]) await lookFrom(P, [4, 3.5, 7], [0, 1, 0]);
	const plainB = await grabB();
	// an idle second on the wire, to know what presence costs on its own
	await msgs();
	const idle0 = await wire();
	await A.page.waitForTimeout(2000);
	const idle1 = await wire();
	const idlePerSec = (idle1.bytes - idle0.bytes) / 2;

	await lat(A.page, 'latticeActions', 'addLattice', ball, { n: [2, 2, 2] });
	await h.eventually(() => B.page.evaluate((u) => window.__lx.block(u), ball), (b) => b?.n?.join() === '2,2,2', '1.2 B holds the 2x2x2 block');
	const addMsg = (await msgs(isLat))[0];
	await lat(A.page, 'latticeActions', 'presetLattice', ball, 'squash', 0.5, 'y');
	const blockA = await A.page.evaluate((u) => window.__lx.block(u), ball);
	await h.eventually(() => B.page.evaluate((u) => window.__lx.block(u), ball), (b) => JSON.stringify(b) === JSON.stringify(blockA), '1.3 B holds the same control points as A (byte-identical block)');
	const squashMsg = (await msgs(isLat))[0];
	const deformedB = await grabB();
	await shot(B.page, 'peer-1-B-sees-the-squash');
	const movedB = (await h.frameDelta(B.page, plainB, deformedB, 12)).changed;
	const all = await msgs();
	h.check(movedB > 3000 && !all.some((m) => m.type === 'meshgeo'), `1.4 B DRAWS the squash from the control points alone: ${movedB} px changed on B, and no geometry message left A`);
	console.log(`INFO bytes: add 2x2x2 = ${addMsg?.bytes}, set 8 points (squash) = ${squashMsg?.bytes}; idle channel traffic ${idlePerSec.toFixed(0)} B/s`);

	// worst case: 5x5x5 with every point moved, and with 3 forms kept
	await lat(A.page, 'latticeActions', 'addLattice', ball, { n: [5, 5, 5], mode: 'bez' });
	await msgs();
	const w0 = await wire();
	const p125 = Array.from({ length: 375 }, (_, i) => Math.round(Math.sin(i * 1.3) * 0.31234 * 1e5) / 1e5);
	await lat(A.page, 'latticeActions', 'setLatticePoints', ball, p125);
	await A.page.waitForTimeout(1000);
	const w1 = await wire();
	const bigMsg = (await msgs(isLat))[0];
	for (const name of ['one', 'two', 'three']) await lat(A.page, 'latticeActions', 'saveLatticeForm', ball, name, p125.map((v) => v * 0.5));
	const formsMsg = (await msgs(isLat)).pop();
	console.log(`INFO bytes: 5x5x5 all 125 points moved = ${bigMsg?.bytes} as JSON (channel carried ${w1.bytes - w0.bytes - Math.round(idlePerSec)} B in that second, idle removed); the same block with 3 stored forms = ${formsMsg?.bytes}`);
	h.check(bigMsg?.bytes < 6000 && formsMsg?.bytes < 20000, `1.5 the largest block (125 points) is ${bigMsg?.bytes} B, with three forms ${formsMsg?.bytes} B`);

	// ---- 2 a gizmo drag: the stream and the release -----------------------------------------------------------
	await lat(A.page, 'latticeActions', 'addLattice', ball, { n: [2, 2, 2], mode: 'tri' });
	await lat(A.page, 'latticeActions', 'setLatticePoints', ball, new Array(24).fill(0));
	await A.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), ball);
	await frames(A.page, 4);
	await lat(A.page, 'latticeEdit', 'startLatticeEdit', ball);
	await frames(A.page, 4);
	const dot = await lat(A.page, 'latticeEdit', 'latticePointScreen', 7);
	await A.page.mouse.click(dot.x, dot.y);
	await frames(A.page, 4);
	const arrow = await A.page.evaluate(() => {
		const s = window.__tp.test.v1;
		const controls = window.__lx.read(s.TControls);
		const cam = window.__lx.read(s.globalCamera);
		const helper = controls?.getHelper?.() ?? controls;
		const origin = new s.THREE.Vector3();
		controls.object.getWorldPosition(origin);
		let best = null, bestD = 0;
		helper.traverse((n) => {
			if (!n.isMesh || n.name !== 'Y' || !n.geometry) return;
			for (let o = n; o && o !== helper.parent; o = o.parent) if (!o.visible) return;
			const c = new s.THREE.Box3().setFromObject(n).getCenter(new s.THREE.Vector3());
			const d = c.distanceTo(origin);
			if (c.y > origin.y && d > bestD) {
				bestD = d;
				best = c;
			}
		});
		if (!best) return null;
		const v = origin.clone().lerp(best, 0.66).project(cam);
		const r = window.__lx.read(s.globalRenderer).domElement.getBoundingClientRect();
		return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
	});
	await msgs();
	const d0 = await wire();
	const t0 = Date.now();
	await A.page.mouse.move(arrow[0], arrow[1]);
	await A.page.mouse.down();
	for (let i = 1; i <= 30; i++) {
		await A.page.mouse.move(arrow[0], arrow[1] - i * 3);
		await A.page.waitForTimeout(33);
	}
	const midB = await B.page.evaluate((u) => window.__lx.block(u)?.p.slice(21, 24), ball);
	await A.page.mouse.up();
	const dragSec = (Date.now() - t0) / 1000;
	await A.page.waitForTimeout(600);
	const d1 = await wire();
	const dragMsgs = await msgs(isLat);
	const stream = dragMsgs.filter((m) => m.parameter === 'latticePt');
	const release = dragMsgs.filter((m) => m.parameter === 'lattice');
	h.check(midB && midB[1] > 0.05, `2.1 B follows the point WHILE A drags (B's stored y mid-drag ${midB?.[1]})`);
	h.check(stream.length >= 5 && stream.length <= Math.ceil(dragSec * 20) + 2 && release.length === 1, `2.2 the drag streams ${stream.length} point messages in ${dragSec.toFixed(1)} s (cap 20/s) and the release sends ONE block`);
	const endA = await A.page.evaluate((u) => window.__lx.block(u), ball);
	await h.eventually(() => B.page.evaluate((u) => window.__lx.block(u), ball), (b) => JSON.stringify(b) === JSON.stringify(endA), '2.3 after the release both hold the same block');
	console.log(`INFO bytes: one dragged-point message = ${stream[0]?.bytes} (${stream.length} of them), the release block = ${release[0]?.bytes}; channel during the ${dragSec.toFixed(1)} s drag: ${d1.bytes - d0.bytes} B total, ${Math.round((d1.bytes - d0.bytes) / (dragSec + 0.6))} B/s against ${idlePerSec.toFixed(0)} B/s idle`);
	await lat(A.page, 'latticeEdit', 'stopLatticeEdit');
	await A.page.evaluate(() => window.__tp.test.v1.objectActions.applySelectionSet([]));

	// ---- 3 forms: one small message, the peer blends ------------------------------------------------------------
	await lat(A.page, 'latticeActions', 'presetLattice', ball, 'stretch', 0.8, 'y');
	await lat(A.page, 'latticeActions', 'saveLatticeForm', ball, 'tall');
	await lat(A.page, 'latticeActions', 'presetLattice', ball, 'squash', 0.6, 'y');
	await lat(A.page, 'latticeActions', 'saveLatticeForm', ball, 'flat');
	await h.eventually(() => B.page.evaluate((u) => Object.keys(window.__lx.block(u)?.forms ?? {}).sort().join(), ball), (k) => k.includes('flat') && k.includes('tall'), '3.1 B holds both named forms (beside the three resampled from the 5x5x5 block)');
	await msgs();
	await frames(B.page, 4);
	const flatPose = await B.page.evaluate((u) => window.__lx.pose(u), ball);
	await lat(A.page, 'latticeActions', 'applyLatticeForm', ball, 'tall', 1.2, 'inout');
	const formMsg = (await msgs(isLat))[0];
	await B.page.waitForTimeout(500);
	const midPose = await B.page.evaluate((u) => window.__lx.pose(u), ball);
	const storedMid = await B.page.evaluate((u) => window.__lx.block(u), ball);
	await B.page.waitForTimeout(1300);
	const endPose = await B.page.evaluate((u) => window.__lx.pose(u), ball);
	const tall = storedMid.forms.tall;
	const topY = 7 * 3 + 1; // point 7's y
	const between = midPose[topY] > flatPose[topY] + 0.05 && midPose[topY] < tall[topY] - 0.05;
	h.check(formMsg?.parameter === 'latticeForm' && formMsg.bytes < 200, `3.2 "go to form tall over 1.2 s" is ONE message of ${formMsg?.bytes} B`);
	h.check(between && storedMid.form === 'tall' && JSON.stringify(storedMid.p) === JSON.stringify(tall), `3.3 on B the DRAWN shape is on its way (top y ${flatPose[topY]} -> ${midPose[topY]} -> ${tall[topY]}) while the STORED shape is already the target`);
	h.check(Math.abs(endPose[topY] - tall[topY]) < 1e-3, `3.4 and it lands on the form (top y ${endPose[topY]})`);
	await lat(A.page, 'latticeActions', 'applyLatticeForm', ball, 'rest', 0.2);
	await B.page.waitForTimeout(700);
	const restPose = await B.page.evaluate((u) => window.__lx.pose(u), ball);
	h.check(restPose.every((v) => Math.abs(v) < 1e-3), "3.5 'rest' always exists: the peer blends back to no deformation");
	await msgs();

	// ---- 4 Apply reaches the peer -------------------------------------------------------------------------------
	await lat(A.page, 'latticeActions', 'applyLatticeForm', ball, 'flat', 0);
	await frames(A.page, 4);
	const a0 = await wire();
	const applied = await lat(A.page, 'latticeActions', 'applyLattice', ball);
	await A.page.waitForTimeout(1500);
	const a1 = await wire();
	const applyMsgs = await msgs((m) => isLat(m) || m.type === 'meshgeo');
	const hashA = await A.page.evaluate((u) => window.__lx.positionsHash(u), ball);
	await h.eventually(() => B.page.evaluate((u) => ({ ...window.__lx.positionsHash(u), lattice: !!window.__lx.block(u) }), ball), (r) => r.hash === hashA.hash && !r.lattice, '4.1 Apply on a built shape: B holds the same baked mesh and no lattice', 20000);
	const geo = applyMsgs.find((m) => m.type === 'meshgeo');
	console.log(`INFO bytes: Apply on a built shape (${hashA.floats / 3} soup vertices) = meshgeo ${geo?.bytes} B + lattice:null ${applyMsgs.find((m) => m.parameter === 'lattice')?.bytes} B (${applied?.meshes} mesh); channel ${a1.bytes - a0.bytes} B`);

	// a model: every mesh is a mesh commit (the spike sent no geometry and each peer baked its own parse)
	const bytes = await A.page.evaluate(
		() =>
			new Promise((resolve) => {
				const s = window.__tp.test.v1;
				const THREE = s.THREE;
				const { GLTFExporter } = s.GLTFExporterModule;
				const root = new THREE.Group();
				const m1 = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.25, 2, 24, 24), new THREE.MeshStandardMaterial({ color: 0x4477aa }));
				m1.position.y = 1;
				const m2 = new THREE.Mesh(new THREE.SphereGeometry(0.45, 32, 20), new THREE.MeshStandardMaterial({ color: 0xeecc66 }));
				m2.position.y = 2.3;
				root.add(m1, m2);
				new GLTFExporter().parse(root, (buf) => resolve(Array.from(new Uint8Array(buf))), () => resolve(null), { binary: true });
			})
	);
	await A.page.evaluate(async (b) => {
		await window.__tp.test.v1.fileHandler.importFile(new File([new Uint8Array(b)], 'lamp.glb'), 'Lamp', undefined, [3, 0, 0]);
	}, bytes);
	await h.eventually(() => A.page.evaluate(() => window.__lx.byName('Lamp')), (u) => !!u, '4.2 the model is placed on A', 30000);
	const lamp = await A.page.evaluate(() => window.__lx.byName('Lamp'));
	await h.eventually(() => B.page.evaluate(() => window.__lx.byName('Lamp')), (u) => u === lamp, '4.3 and on B, under the same root uuid', 60000);
	const inner = await Promise.all([A.page, B.page].map((P) => P.evaluate((u) => {
		const ids = [];
		window.__lx.obj(u).traverse((o) => o.isMesh && ids.push(o.uuid));
		return ids;
	}, lamp)));
	console.log('INFO inner mesh uuids equal across peers: ' + (JSON.stringify(inner[0]) === JSON.stringify(inner[1])) + ' (' + inner[0].length + ' meshes)');
	// CONTROL: what A sends about objects in the 10 s after an import, with NO lattice on the model yet
	await msgs();
	await A.page.waitForTimeout(10000);
	const control = await msgs((m) => /^object$|meshgeo/.test(m.type));
	console.log('INFO control (10 s after the import, no lattice on the model): ' + JSON.stringify(control));
	await lat(A.page, 'latticeActions', 'addLattice', lamp, { n: [2, 3, 2], mode: 'bez' });
	await lat(A.page, 'latticeActions', 'presetLattice', lamp, 'bend', 0.8, 'y');
	await h.eventually(() => B.page.evaluate((u) => window.__lx.block(u)?.n?.join(), lamp), (n) => n === '2,3,2', '4.4 B holds the model\'s lattice (keyed by the ROOT uuid)');
	await frames(B.page, 6);
	await shot(B.page, 'peer-2-B-sees-the-bent-model');
	// what the IMPORT itself still sends on its own (so it is not counted as Apply's): drain, wait, look
	const importTail = await msgs((m) => !isLat(m));
	await A.page.waitForTimeout(4000);
	const quiet = await msgs((m) => /object|meshgeo/.test(m.type));
	console.log('INFO before Apply: messages since the import ' + JSON.stringify(importTail.filter((m) => /object/.test(m.type))) + '; in 4 quiet seconds ' + JSON.stringify(quiet));
	const b0 = await wire();
	const applied2 = await lat(A.page, 'latticeActions', 'applyLattice', lamp);
	await A.page.waitForTimeout(1500);
	const b1 = await wire();
	const bakeMsgs = await msgs((m) => isLat(m) || m.type === 'meshgeo' || /object/.test(m.type));
	const hashLampA = await A.page.evaluate((u) => window.__lx.positionsHash(u), lamp);
	await h.eventually(() => B.page.evaluate((u) => ({ ...window.__lx.positionsHash(u), lattice: !!window.__lx.block(u) }), lamp), (r) => r.hash === hashLampA.hash && !r.lattice, '4.5 Apply on a model: B holds the same baked meshes and no lattice (111 core: each mesh travels as a mesh commit; the spike had each peer bake its own parse)', 20000);
	console.log(`INFO bytes: Apply on a model (${hashLampA.floats / 3} vertices) = ${JSON.stringify(bakeMsgs)} (${applied2?.meshes} meshes); channel ${b1.bytes - b0.bytes} B in 1.5 s (idle ${Math.round(idlePerSec * 1.5)})`);

	// ---- 5 a late joiner and a saved session ---------------------------------------------------------------------
	const cone = await primitive(A.page, { primitive: 'Cone', name: 'Kept', position: [-3, 1, 0] });
	await lat(A.page, 'latticeActions', 'addLattice', cone, { n: [2, 3, 2] });
	await lat(A.page, 'latticeActions', 'presetLattice', cone, 'twist', 1, 'y');
	await lat(A.page, 'latticeActions', 'saveLatticeForm', cone, 'twisted');
	const keptA = await A.page.evaluate((u) => window.__lx.block(u), cone);
	const C = await h.setupPage(browser, 'C', { context: { viewport: { width: 1280, height: 720 } } });
	await h.connect(C, A);
	const keptC = await h
		.eventually(
			() =>
				C.page.evaluate(() => {
					const s = window.__tp.test.v1;
					let g;
					s.objectsGroup.subscribe((v) => (g = v))();
					const o = g?.children.find((c) => c.name === 'Kept');
					return o ? JSON.parse(JSON.stringify(o.userData.lattice ?? null)) : undefined;
				}),
			(b) => b !== undefined,
			'5.1 a late joiner receives the object',
			60000
		)
		.then(() =>
			C.page.evaluate(() => {
				const s = window.__tp.test.v1;
				let g;
				s.objectsGroup.subscribe((v) => (g = v))();
				return JSON.parse(JSON.stringify(g.children.find((c) => c.name === 'Kept').userData.lattice ?? null));
			})
		);
	h.check(JSON.stringify(keptC) === JSON.stringify(keptA), '5.2 the late joiner holds the whole block, forms included (it rode the object\'s own full-state sync): ' + JSON.stringify(keptC)?.slice(0, 120));
	await frames(C.page, 10);
	const statsC = await lat(C.page, 'latticeRuntime', 'latticeStats');
	h.check(statsC.owners >= 1, '5.3 and deforms it: ' + JSON.stringify(statsC));

	// the session payload (what a save writes): the block is in it, and comes back
	const saved = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const payload = await s.sessions.buildSessionPayload();
		window.__saved = payload;
		const text = JSON.stringify(payload, (k, v) => (ArrayBuffer.isView(v) || v instanceof ArrayBuffer ? '[bin]' : v));
		return { hasLattice: /"lattice"\s*:\s*\{/.test(text) || /lattice/.test(text), keys: Object.keys(payload) };
	});
	console.log('INFO session payload keys: ' + saved.keys.join(','));
	h.check(saved.hasLattice, '5.4 a save (the session payload) carries the block');
	await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		s.commandsHandler.clearSceneLocal?.();
		await new Promise((r) => setTimeout(r, 300));
		await s.sessions.applySession(window.__saved, { backup: false, replicate: false });
	});
	await h.eventually(() => A.page.evaluate(() => window.__lx.block(window.__lx.byName('Kept'))), (b) => JSON.stringify(b) === JSON.stringify(keptA), '5.5 clearing the scene and loading the save brings the lattice and its form back, identical', 30000);
	await frames(A.page, 45); // the runtime's fallback scan runs every 30 frames (a load does not mark it dirty in the spike)
	const statsA = await lat(A.page, 'latticeRuntime', 'latticeStats');
	h.check(statsA.owners >= 1, '5.6 and the loaded object is deformed again: ' + JSON.stringify(statsA));

	h.check(bad.length === 0, 'no shader error in any console' + (bad.length ? ': ' + bad[0] : ''));
	for (const [P, n] of [[A, 'A'], [B, 'B'], [C, 'C']]) {
		const errs = h.pageErrors(P);
		h.check(errs.length === 0, `no page error on ${n}` + (errs.length ? ': ' + String(errs[0]).slice(0, 300) : ''));
	}
	await h.finish(browser);
});
