// VR basics (no GPU needed): grab, inset confirm, radial menu, settings immediacy, settings panel, teleport.
// TEST-13 family suite: one browser launch for the sections below, each the body of an old suite (its check labels are unchanged).
// Run one section: E2E_SECTIONS=<old-suite-name,...> node tests/e2e/vr-basic.test.cjs
const h = require('./helpers.cjs');
/** old suite vr-grab */
async function section_0(browser) {
	// Phase 100: rigid grip grab — controller-as-handle pose math, stick
	// reel/scale adjustments, inside-object containment pick, grab-hand stick
	// gating and the grab-style cycle. On-device feel is the user's manual check.

			const A = await h.setupPage(browser, 'A');

		const math = await A.page.evaluate(() => {
			const v = window.__tp.test.v1.vrControls;
			const THREE = window.__tp.test.v1.THREE;

			// rigid pose: rel offset rides the controller pose 1:1
			const pPos = new THREE.Vector3(1, 1, 0);
			const pQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
			const relPos = new THREE.Vector3(0, 0, -2); // grabbed 2m ahead
			const relQuat = new THREE.Quaternion();
			const pose = v.rigidGrabPose(pPos, pQuat, relPos, relQuat);

			// yaw 90°: local (0,0,-2) -> world (-2, 0, 0)
			const poseOk =
				Math.abs(pose.position.x - -1) < 0.001 &&
				Math.abs(pose.position.y - 1) < 0.001 &&
				Math.abs(pose.position.z - 0) < 0.001;

			// stick adjust: forward pushes away, right grows; deadzone ignores drift
			const push = v.grabStickAdjust({ length: 2, scale: 1, x: 0, y: -1 });
			const pull = v.grabStickAdjust({ length: 2, scale: 1, x: 0, y: 1 });
			const grow = v.grabStickAdjust({ length: 2, scale: 1, x: 1, y: 0 });
			const shrink = v.grabStickAdjust({ length: 2, scale: 1, x: -1, y: 0 });
			const drift = v.grabStickAdjust({ length: 2, scale: 1, x: 0.05, y: -0.05 });
			const clampLo = v.grabStickAdjust({ length: 0.01, scale: 0.001, x: -1, y: 1 });

			return {
				poseOk,
				pose: [pose.position.x, pose.position.y, pose.position.z],
				push: push.length,
				pull: pull.length,
				grow: grow.scale,
				shrink: shrink.scale,
				driftSame: drift.length === 2 && drift.scale === 1,
				clampLo: [clampLo.length, clampLo.scale]
			};
		});
		h.check(math.poseOk, `rigid pose rides the controller (${math.pose.map((v) => v.toFixed(2))})`);
		h.check(
			math.push > 2 && math.pull < 2 && math.grow > 1 && math.shrink < 1,
			`stick reels and scales the right way (push ${math.push.toFixed(2)}, pull ${math.pull.toFixed(2)}, grow ${math.grow.toFixed(3)}, shrink ${math.shrink.toFixed(3)})`
		);
		h.check(math.driftSame, 'deadzone ignores stick drift');
		h.check(math.clampLo[0] >= 0.05 && math.clampLo[1] >= 0.02, 'reel and scale clamp at their floors');

		// containment pick: a point inside a box finds it, outside finds nothing
		const contained = await A.page.evaluate(async () => {
			window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
			const group = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
			const box = group.children[group.children.length - 1];
			box.position.set(3, 1, -2);
			box.updateMatrixWorld(true);
			const THREE = window.__tp.test.v1.THREE;
			const inside = window.__tp.test.v1.vrControls.containedTopLevel(new THREE.Vector3(3, 1.2, -2), group);
			const outside = window.__tp.test.v1.vrControls.containedTopLevel(new THREE.Vector3(9, 9, 9), group);
			return { inside: inside?.uuid === box.uuid, outside: outside === null };
		});
		h.check(contained.inside && contained.outside, 'containment pick finds the surrounding object only');

		// grab-hand stick gating: a right-hand grab flags the store
		const gate = await A.page.evaluate(
			() =>
				new Promise((resolve) => {
					window.__tp.test.v1.vrGrabbedHand.set('right');
					let hand;
					window.__tp.test.v1.vrGrabbedHand.subscribe((v) => (hand = v))();
					window.__tp.test.v1.vrGrabbedHand.set(null);
					resolve(hand);
				})
		);
		h.check(gate === 'right', 'grabbed-hand store gates the sticks');

		// grab style cycles rigid -> move -> rotate -> rigid and persists
		const styles = await A.page.evaluate(async () => {
			const seen = [];
			for (let i = 0; i < 3; i++) {
				window.__tp.test.v1.vrControls.executeVRMenuAction('grabmode');
				seen.push(localStorage.getItem('vrGrabStyle'));
			}
			return seen;
		});
		h.check(styles.join(',') === 'move,rotate,rigid', `grab style cycles (${styles.join(' → ')})`);
}
/** old suite vr-inset-confirm */
async function section_1(browser) {
	// Phase 192: VR inset felt like the second trigger CANCELLED it. Root cause:
	// the live adjust clamped the amount to [-5,5] for every op, so controller
	// motion could drive the INSET amount to ~0/negative and collapse the ring.
	// Fix: inset stays in [0.02,0.9]; extrude keeps its signed range. The second
	// trigger then confirms a visible inset.

			const A = await h.setupPage(browser, 'A');

		const res = await A.page.evaluate(() => {
			const s = window.__tp?.test.v1;
			const fe = s.faceEdit;
			s.commandsHandler.sceneCommand('/create box');
			let grp;
			s.objectsGroup.subscribe((v) => (grp = v))();
			const box = grp.children[grp.children.length - 1];
			s.objectActions.selectObject(box.uuid);
			fe.enterFaceEdit(box.uuid);
			const tris = () => fe.readTriangles(box.geometry).length;
			const pickX = () => {
				const faces = fe.currentFaces();
				const xi = faces.findIndex((f) => f.normal.x > 0.9);
				fe.highlightFaceByTriangle(faces[xi].triIndices[0]);
				return xi;
			};

			// INSET: a hard pull must NOT collapse it below 0.02
			const xi = pickX();
			fe.beginFaceAdjust(xi, 'inset', 0.2);
			const insetStart = tris();
			fe.adjustFaceGesture(-1.0, 0); // pull hard past zero
			const insetAmt = fe.faceAdjustAmount();
			const insetAfterAdjust = tris();
			const insetCommit = fe.commitFaceAdjust();
			const insetTris = tris();
			s.history.undo();

			// EXTRUDE: a negative amount is still allowed (push into the mesh)
			const xi2 = pickX();
			fe.beginFaceAdjust(xi2, 'extrude', 0.3);
			fe.adjustFaceGesture(-1.0, 0);
			const extrudeAmt = fe.faceAdjustAmount();
			fe.cancelFaceAdjust();

			fe.exitFaceEdit();
			return { insetStart, insetAmt, insetAfterAdjust, insetCommit, insetTris, extrudeAmt };
		});

		h.check(res.insetStart === 20, `inset begins with the ring (12->${res.insetStart})`);
		h.check(res.insetAmt === 0.02, `inset amount clamps to 0.02 under a hard pull (${res.insetAmt}) - never collapses`);
		h.check(res.insetAfterAdjust === 20, 'the inset ring survives the adjust (not collapsed)');
		h.check(res.insetCommit === true && res.insetTris === 20, 'the second trigger CONFIRMS the inset (20 tris, not cancelled)');
		h.check(res.extrudeAmt < 0, `extrude still allows a negative amount (${res.extrudeAmt}) - into the mesh`);
}
/** old suite vr-radial-menu */
async function section_2(browser) {
	// Phase 74: VR radial menu v2 — pure sector-hit math, the entry registry with
	// the confirmed 8-sector base ring, ring navigation through the action
	// dispatcher, the rendered radial structure (sector meshes + context hub) and
	// object-ring actions. On-device feel (haptics, damped follow, hold mode) is
	// the user's manual check.

			const A = await h.setupPage(browser, 'A');

		// --- pure math (99 geometry: ring 0.028-0.105, hub 0.024) ---
		const math = await A.page.evaluate(() => {
			const m = window.__tp.test.v1.vrRadialMenu;
			const THREE = window.__tp.test.v1.THREE;
			// anchored pose: offset rides the controller rotation, tilt composes
			const pos = new THREE.Vector3(1, 1.5, -2);
			const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
			const pose = m.menuPoseFromController(THREE, pos, quat);
			return {
				top: m.sectorFromPoint(0, 0.065, 8),
				right: m.sectorFromPoint(0.065, 0, 8),
				bottom: m.sectorFromPoint(0, -0.065, 8),
				diag: m.sectorFromPoint(0.045, 0.045, 8),
				hub: m.sectorFromPoint(0.008, 0.008, 8),
				outside: m.sectorFromPoint(0.2, 0, 8),
				stickUp: m.sectorFromStick(0, -1, 8),
				stickRight: m.sectorFromStick(1, 0, 8),
				stickDead: m.sectorFromStick(0.1, 0.1, 8),
				layout: m.sectorLayout(0, 8),
				pose: {
					pos: [pose.position.x, pose.position.y, pose.position.z],
					quatW: pose.quaternion.w
				}
			};
		});
		h.check(
			math.top === 0 && math.right === 2 && math.bottom === 4 && math.diag === 1,
			`sectors count clockwise from 12 o'clock (${math.top}/${math.right}/${math.bottom}/${math.diag})`
		);
		h.check(math.hub === 'hub' && math.outside === null, 'center hits the hub, misses hit nothing');
		h.check(
			math.stickUp === 0 && math.stickRight === 2 && math.stickDead === null,
			`stick deflection picks sectors with a deadzone (${math.stickUp}/${math.stickRight}/${math.stickDead})`
		);
		h.check(
			Math.abs(math.layout.labelX) < 0.001 && math.layout.labelY > 0.05 && math.layout.labelY < 0.11,
			'sector 0 label sits at 12 o clock inside the smaller ring'
		);
		// controller yawed 90°: local -Z offset lands along world -X, y offset up
		h.check(
			Math.abs(math.pose.pos[0] - (1 - 0.05)) < 0.001 &&
				Math.abs(math.pose.pos[1] - 1.514) < 0.001 &&
				Math.abs(math.pose.pos[2] - -2) < 0.02,
			`anchor offset rides the controller pose (${math.pose.pos.map((v) => v.toFixed(3))})`
		);

		// --- registry: confirmed base ring + sub-rings + context hub ---
		// 94 SP1: the wrist Asset Browser (Add ▸ Assets) and the logic panel (Tools ▸ Logic) mount with the XR
		// session now, not at boot — flag VR mode and wait for their lazy entries before reading the rings
		await A.page.evaluate(() => window.__tp.test.v1.isVRMode.set(true));
		await A.page.waitForFunction(
			() => {
				const m = window.__tp.test.v1.vrRadialMenu;
				return m.ringEntries('tools').some((e) => e.id === 'logic') && m.ringEntries('add').length >= 10;
			},
			null,
			{ timeout: 30000 }
		);
		const registry = await A.page.evaluate(() => {
			const m = window.__tp.test.v1.vrRadialMenu;
			return {
				root: m.ringEntries('root').map((e) => e.id),
				system: m.ringEntries('system').map((e) => e.id),
				settings: m.ringEntries('settings').map((e) => e.id),
				addCount: m.ringEntries('add').length,
				archRing: m.ringEntries('architecture').map((e) => e.label),
				tools: m.ringEntries('tools').map((e) => e.id),
				// PFX-C follow-up: presets moved into the nested Environment ▸ ring;
				// the Scene ring gained the nav entry + the Physics sim toggle
				sceneHasEnv: m.ringEntries('environment').some((e) => e.id === 'env:night'),
				sceneRing: m.ringEntries('scene').map((e) => e.id),
				micModes: m.ringEntries('mic').map((e) => e.id),
				objectOps: m.ringEntries('object').map((e) => e.id),
				faces: m.ringEntries('faces').map((e) => e.id),
				hubClose: m.hubEntry('root', false).id,
				hubObject: m.hubEntry('root', true).id,
				hubBack: m.hubEntry('add', true).id,
				...(() => {
					// 36: icons + depth over every ring reachable from root (BFS over ▸ sectors)
					const depth = { root: 0 };
					const queue = ['root'];
					const missing = [];
					for (let i = 0; i < queue.length; i++) {
						for (const e of m.ringEntries(queue[i])) {
							if (!e.icon && !e.id.startsWith('env:') && !e.id.startsWith('colo:') && !e.id.includes(':possess')) missing.push(e.id);
							if (e.ring && depth[e.ring] === undefined) {
								depth[e.ring] = depth[queue[i]] + 1;
								queue.push(e.ring);
							}
						}
					}
					return { allIconed: missing.length === 0, missingIcons: missing, maxDepth: Math.max(...Object.values(depth)) };
				})()
			};
		});
		// 36 (U3): the revised rings — desktop names/order, Settings ▸ replaces System ▸, every entry at most
		// two rings deep
		h.check(
			registry.root.join(',') === 'objects,nav:add,nav:scene,nav:tools,redo,undo,chat,nav:settings',
			`base ring: Settings ▸ replaces System ▸ (${registry.root.join(',')})`
		);
		h.check(
			registry.tools.join(',') === 'tool:select,tool:box,tool:draw,measure:tool,ping,physics,nav:profile,playhere,nav:people,ai,logic',
			`Tools: Select / Box select / Draw mode / Measure (52 V1) / Ping / Simulate physics / Profile ▸ / Play here (60 Q1) / People ▸ (55 A9) / AI (1.24 plan F) / Logic (74 VH1) (${registry.tools.join(',')})`
		);
		h.check(
			registry.settings.slice(0, 5).join(',') === 'nav:settings:comfort,nav:settings:body,nav:settings:controls,nav:settings:display,nav:settings:editing' &&
				registry.settings.includes('set:mic') &&
				registry.settings.includes('settings') &&
				registry.settings.includes('exitvr'),
			`Settings ring: the five pages, Microphone, All settings, Exit VR (${registry.settings.join(',')})`
		);
		h.check(registry.system.length === 0, 'no System ring is left (a module filing under "system" lands in Settings)');
		h.check(registry.objectOps.includes('snap'), 'Selected ring keeps Snapping');
		h.check(registry.addCount === 11 && registry.sceneHasEnv, `Add ring: 6 primitives + Terrain (37 R9) + Architecture ▸ (37 R3) + Prefabs (115) + Assets (52 V4) + Shapes ▸ (64-vector) (${registry.addCount})`);
		h.check(
			registry.archRing.length === 12 && registry.archRing[0] === 'Wall' && registry.archRing.includes('Stairs (spiral)'),
			`Architecture ▸ ring = the desktop Add menu's 12 pieces (${registry.archRing.join(', ')})`
		);
		h.check(
			registry.sceneRing.includes('nav:environment') &&
				registry.sceneRing.includes('grid') &&
				registry.sceneRing.includes('world') &&
				!registry.sceneRing.includes('physics') &&
				!registry.sceneRing.some((id) => id.startsWith('env:')),
			`Scene ring: Environment ▸ + Grid + World 1:1; Physics moved to Tools like the desktop (${registry.sceneRing.join(',')})`
		);
		h.check(registry.micModes.join(',') === 'mic:ptt,mic:open,mic:off', 'mic mode ids still resolve');
		// D4: modules may append entries (avatar:possess from the default-on avatar
		// module) — assert the built-in prefix, not an exact list. 36: the desktop object menu's order
		h.check(
			// 36-int-122: + 36-colliders' Edit collider (X4), after Save prefab — Delete stays last
			registry.objectOps.slice(0, 9).join(',') ===
				'obj:duplicate,obj:editmesh,obj:props,obj:color,snap,wireframe,obj:prefab,obj:editcollider,obj:delete' &&
				!registry.objectOps.includes('obj:visible') &&
				!registry.objectOps.includes('obj:vertices') &&
				!registry.objectOps.includes('nav:faces'),
			`Selected ring in the desktop order, Delete last (${registry.objectOps.join(',')})`
		);
		h.check(
			registry.faces.join(',') === 'face:extrude,face:inset,face:move,face:delete',
			`Faces sub-ring has the four blockout ops (${registry.faces.join(',')})`
		);
		h.check(
			registry.hubClose === 'close' && registry.hubObject === 'nav:object' && registry.hubBack === 'back',
			'hub is context-aware (close / Selected / back)'
		);
		h.check(registry.allIconed, `every built-in sector has a desktop icon (${registry.missingIcons.join(',') || 'none missing'})`);
		h.check(registry.maxDepth <= 2, `no entry is deeper than two rings (deepest ${registry.maxDepth})`);
		const hubLabel = await A.page.evaluate(() => window.__tp.test.v1.vrRadialMenu.hubEntry('root', true).label);
		h.check(hubLabel === 'Selected', `selection hub reads Selected, the desktop menu's word (${hubLabel})`);

		// 109: nav STACK — System ▸ Mic ▸ Back pops to System, then to root; the
		// Chat sector opens its panel store and closes the ring
		const stack = await A.page.evaluate(
			() =>
				new Promise((resolve) => {
					const v = window.__tp.test.v1.vrControls;
					const ring = () => {
						let r;
						window.__tp.test.v1.vrRadialMenu.activeRing.subscribe((x) => (r = x))();
						return r;
					};
					window.__tp.test.v1.vrMenuOpen.set(true);
					v.executeVRMenuAction('nav:settings');
					v.executeVRMenuAction('nav:settings:comfort');
					const inMic = ring();
					v.executeVRMenuAction('back');
					const afterBack = ring();
					v.executeVRMenuAction('back');
					const atRoot = ring();
					v.executeVRMenuAction('chat');
					let chatOpen, menuOpen;
					window.__tp.test.v1.vrChatPanelOpen.subscribe((x) => (chatOpen = x))();
					window.__tp.test.v1.vrMenuOpen.subscribe((x) => (menuOpen = x))();
					window.__tp.test.v1.vrChatPanelOpen.set(false);
					resolve({ inMic, afterBack, atRoot, chatOpen, menuOpen });
				})
		);
		h.check(
			stack.inMic === 'settings:comfort' && stack.afterBack === 'settings' && stack.atRoot === 'root',
			`Back pops one nav level (${stack.inMic} → ${stack.afterBack} → ${stack.atRoot})`
		);
		h.check(stack.chatOpen === true && stack.menuOpen === false, 'Chat sector opens the panel store and closes the ring');

		// --- rendered structure + navigation ---
		const meshNames = () =>
			A.page.evaluate(
				() =>
					new Promise((resolve) => {
						window.__tp.test.v1.globalScene.subscribe((scene) => {
							const menu = scene?.getObjectByName('vr-quick-menu');
							const names = [];
							menu?.traverse((o) => {
								if (o.name?.startsWith('vrmenu-')) names.push(o.name.slice(7));
							});
							resolve(names);
						})();
					})
			);
		await A.page.evaluate(() => window.__tp.test.v1.vrMenuOpen.set(true));
		await A.page.waitForTimeout(400);
		let names = await meshNames();
		h.check(
			names.length === 9 && names.includes('objects') && names.includes('close'),
			`base ring renders 8 sectors + close hub (${names.length})`
		);
		await A.page.evaluate(() => window.__tp.test.v1.vrControls.executeVRMenuAction('nav:add'));
		await A.page.waitForTimeout(300);
		names = await meshNames();
		h.check(
			names.includes('box') && names.includes('torus') && names.includes('back'),
			'nav:add opens the Add ring with a back hub'
		);
		// 37 R3 (1.28 union): Add ▸ Architecture ▸ lists the 12 pieces; one spawns the desktop's parametric Wall
		await A.page.evaluate(() => window.__tp.test.v1.vrControls.executeVRMenuAction('nav:architecture'));
		await A.page.waitForTimeout(300);
		names = await meshNames();
		h.check(names.includes('arch:0') && names.includes('arch:11') && names.includes('back'), `Architecture ▸ renders its 12 pieces + back (${names.length})`);
		const archSpawn = await A.page.evaluate(async () => {
			const group = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
			const before = group.children.length;
			window.__tp.test.v1.vrControls.executeVRMenuAction('arch:2');
			const added = group.children[group.children.length - 1];
			return { grew: group.children.length - before, type: added?.userData?.geometryParams?.gtype ?? null };
		});
		h.check(archSpawn.grew === 1 && archSpawn.type === 'Wall', `Architecture ▸ Wall with windows spawns a parametric Wall (${JSON.stringify(archSpawn)})`);
		await A.page.evaluate(() => window.__tp.test.v1.vrControls.executeVRMenuAction('back'));
		await A.page.waitForTimeout(300);
		await A.page.evaluate(() => window.__tp.test.v1.vrControls.executeVRMenuAction('back'));
		await A.page.waitForTimeout(300);
		names = await meshNames();
		h.check(names.includes('objects'), 'back returns to the base ring');

		// closing the menu resets navigation to root
		await A.page.evaluate(() => {
			window.__tp.test.v1.vrControls.executeVRMenuAction('nav:settings');
			window.__tp.test.v1.vrMenuOpen.set(false);
		});
		const ringAfterClose = await A.page.evaluate(
			() =>
				new Promise((resolve) => {
					window.__tp.test.v1.vrRadialMenu.activeRing.subscribe((r) => resolve(r))();
				})
		);
		h.check(ringAfterClose === 'root', 'closing the menu resets to the base ring');

		// --- object ring actions run through the dispatcher ---
		await A.page.evaluate(async () => {
			window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
			const group = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
			const box = group.children[group.children.length - 1];
			window.__tp.test.v1.objectActions.selectObject(box);
			window.__box = box;
		});
		await A.page.waitForTimeout(400);
		const objectRing = await A.page.evaluate(() => {
			const read = (store) => {
				let v;
				store.subscribe((x) => (v = x))();
				return v;
			};
			window.__tp.test.v1.vrMenuOpen.set(true);
			// Color opens the continuous palette (110) instead of painting directly
			window.__tp.test.v1.vrControls.executeVRMenuAction('obj:color');
			const paletteOpen = read(window.__tp.test.v1.vrPaletteOpen);
			const menuAfterColor = read(window.__tp.test.v1.vrMenuOpen);
			window.__tp.test.v1.vrPaletteOpen.set(false);
			// 137: Edit Mesh toggles mesh-edit mode + the side-menu
			window.__tp.test.v1.vrMenuOpen.set(true);
			window.__tp.test.v1.vrControls.executeVRMenuAction('obj:editmesh');
			const editOpen = read(window.__tp.test.v1.vrEditMenuOpen);
			window.__tp.test.v1.vrControls.executeVRMenuAction('obj:editmesh');
			const editClosed = read(window.__tp.test.v1.vrEditMenuOpen) === false;
			window.__tp.test.v1.vrMenuOpen.set(false);
			return { paletteOpen, menuAfterColor, editOpen, editClosed };
		});
		h.check(
			objectRing.paletteOpen === true && objectRing.menuAfterColor === false,
			'Color opens the palette panel and closes the ring'
		);
		h.check(objectRing.editOpen && objectRing.editClosed, 'Edit Mesh toggles the side-menu on/off (137)');

		// --- environment sector replicates through the normal env path ---
		await A.page.evaluate(() => window.__tp.test.v1.vrControls.executeVRMenuAction('env:night'));
		await A.page.waitForTimeout(300);
		const preset = await A.page.evaluate(
			() =>
				new Promise((resolve) => {
					window.__tp.test.v1.environment.environment.subscribe((e) => resolve(e.preset))();
				})
		);
		h.check(preset === 'night', `Scene ring switches the environment preset (${preset})`);

		// 99: Objects sector opens the (101) panel store and closes the ring
		await A.page.evaluate(() => {
			window.__tp.test.v1.vrMenuOpen.set(true);
			window.__tp.test.v1.vrControls.executeVRMenuAction('objects');
		});
		const objPanel = await A.page.evaluate(
			() =>
				new Promise((resolve) => {
					let open, menu;
					window.__tp.test.v1.vrObjectsPanelOpen.subscribe((v) => (open = v))();
					window.__tp.test.v1.vrMenuOpen.subscribe((v) => (menu = v))();
					resolve({ open, menu });
				})
		);
		h.check(objPanel.open === true && objPanel.menu === false, 'Objects sector opens the panel and closes the ring');
		await A.page.evaluate(() => window.__tp.test.v1.vrObjectsPanelOpen.set(false));
		// 99: Statistics toggle persists (the 102 card re-attaches next session)
		await A.page.evaluate(() => window.__tp.test.v1.vrControls.executeVRMenuAction('stats'));
		const statsPref = await A.page.evaluate(() => localStorage.getItem('vrStats'));
		h.check(statsPref === 'true', 'Statistics toggle persists its preference');
		await A.page.evaluate(() => window.__tp.test.v1.vrControls.executeVRMenuAction('stats'));

		// --- registry is open: a 9th root entry re-fits the ring ---
		const extended = await A.page.evaluate(() => {
			const m = window.__tp.test.v1.vrRadialMenu;
			m.registerVRMenuEntry({ id: 'test:extra', group: 'root', label: 'Extra', order: 99 });
			return { count: m.ringEntries('root').length, layout: m.sectorLayout(0, 9).thetaLength };
		});
		h.check(
			extended.count === 9 && extended.layout < (Math.PI * 2) / 8,
			'registered entries auto-fit the sector count'
		);
}
/** old suite vr-settings-immediacy */
async function section_3(browser) {
	// R-2 → 36 (U3): VR settings immediacy. Turning is ONE setting shared by the radial (Settings ▸ Comfort),
	// the in-headset panel and desktop Settings ▸ VR — they all render the same row of the settings table —
	// and a row's value line follows the store live. Snap / Smooth / Off is its own choice; the snap angle
	// (15/30/45/90) another; `vrSnapAngle` 0 still means "snap turning off" (older saves keep working). The
	// in-headset feel is the user's check.

			const A = await h.setupPage(browser, 'A');

		const res = await A.page.evaluate(() => {
			const s = window.__tp?.test.v1;
			const m = s.vrRadialMenu;
			const S = s.vrSettingsSchema;
			const g1 = (st) => {
				let v;
				st.subscribe((x) => (v = x))();
				return v;
			};
			const value = (id) => m.findMenuEntry(id)?.value?.() ?? null;
			s.vrSnapAngle.set(0);
			const offText = value('set:turning');
			s.vrSnapAngle.set(45);
			const snapText = value('set:turning');
			const angleText = value('set:snapAngle');
			// a radial press cycles Turning: Snap -> Smooth -> Off -> Snap
			const seq = [];
			for (let i = 0; i < 3; i++) {
				m.findMenuEntry('set:turning').action();
				seq.push(S.vrSettingRow('turning').get() + '/' + g1(s.vrSnapAngle) + '/' + g1(s.vrPrefs.vrSmoothTurn));
			}
			// the panel row and the radial sector are the SAME row: the panel's action reads what the radial wrote
			s.vrControls.executeVRMenuAction('vrset:snapAngle');
			const viaPanel = g1(s.vrSnapAngle);
			const turning = s.vrControls.turningInForce();
			// the legacy panel id still flips teleport (back-compat for anything that dispatches it)
			const tele0 = g1(s.vrTeleportEnabled);
			s.vrControls.executeVRMenuAction('settings:teleport');
			const tele1 = g1(s.vrTeleportEnabled);
			return { offText, snapText, angleText, seq, viaPanel, turning, tele0, tele1 };
		});
		h.check(res.offText === 'Off' && res.snapText === 'Snap', `the Turning sector's value is live (${res.offText} → ${res.snapText})`);
		h.check(res.angleText === '45°', `Snap angle shows the stored angle (${res.angleText})`);
		h.check(
			res.seq.join(' ') === 'smooth/45/true off/0/false snap/45/false',
			`a press cycles Snap → Smooth → Off → Snap, Off is vrSnapAngle 0 (${res.seq.join(' ')})`
		);
		h.check(res.viaPanel === 90, `the panel's Snap angle press moves the same store the radial shows (45 → ${res.viaPanel})`);
		h.check(res.turning.mode === 'snap' && res.turning.angle === 90, `vrControls turns by it at once (${JSON.stringify(res.turning)})`);
		h.check(res.tele0 !== res.tele1, `settings:teleport flips the live-read store (${res.tele0} -> ${res.tele1})`);
}
/** old suite vr-settings-panel */
async function section_4(browser) {
	// Phase 187: System > Settings (replacing Passthru) opens a VR settings panel
	// replicating the desktop VR settings; its controls dispatch to the same stores
	// and Reset panel positions clears the saved VR window poses. On-device layout
	// is the user's check; here we verify the radial entry, dispatch + panel mount.

			const A = await h.setupPage(browser, 'A');

		const res = await A.page.evaluate(() => {
			const s = window.__tp?.test.v1;
			const vc = s.vrControls;
			const rm = s.vrRadialMenu;
			const W = s.vrWindowPoses;
			const g1 = (store) => {
				let v;
				store.subscribe((x) => (v = x))();
				return v;
			};

			// radial System ring now offers Settings, not Passthru
			const hasSettings = !!rm.findMenuEntry('settings');
			const noPassthru = !rm.findMenuEntry('passthru');

			vc.executeVRMenuAction('settings');
			const opened = g1(s.vrSettingsPanelOpen);

			const tele0 = g1(s.vrTeleportEnabled);
			vc.executeVRMenuAction('settings:teleport');
			const teleToggled = g1(s.vrTeleportEnabled) !== tele0;

			const hold0 = g1(s.vrVertexHold);
			vc.executeVRMenuAction('settings:vertexhold');
			const holdToggled = g1(s.vrVertexHold) !== hold0;

			const ang0 = g1(s.vrSnapAngle);
			vc.executeVRMenuAction('settings:angle');
			const angChanged = g1(s.vrSnapAngle) !== ang0;

			const pt0 = g1(s.vrPassthrough);
			vc.executeVRMenuAction('settings:passthrough');
			const ptToggled = g1(s.vrPassthrough) !== pt0;

			// Reset panel positions clears a saved VR window pose
			W.saveWindowPose('settingspanel', { pos: [0.3, 0, 0], quat: [0, 0, 0, 1], scale: 1 });
			vc.executeVRMenuAction('settings:resetpanels');
			const THREE = s.THREE;
			const grp = new THREE.Group();
			const anchor = { position: new THREE.Vector3(1, 1, -2), quaternion: new THREE.Quaternion() };
			W.applyWindowPose(grp, 'settingspanel', anchor);
			const poseReset = grp.position.distanceTo(anchor.position) < 1e-6;

			return { hasSettings, noPassthru, opened, teleToggled, holdToggled, angChanged, ptToggled, poseReset };
		});

		h.check(res.hasSettings && res.noPassthru, 'Settings ring offers All settings, not Passthru');
		h.check(res.opened === true, 'the Settings action opens the VR settings panel');
		h.check(res.teleToggled, 'settings:teleport toggles the teleport store');
		h.check(res.holdToggled, 'settings:vertexhold toggles the vertex-hold store');
		h.check(res.angChanged, 'settings:angle cycles the snap angle');
		h.check(res.ptToggled, 'settings:passthrough toggles passthrough (moved into the panel)');
		h.check(res.poseReset, 'Reset panel positions clears the saved VR window pose');

		// the panel mounts its control meshes
		await A.page.waitForTimeout(400);
		const meshes = await A.page.evaluate(() => {
			let g;
			window.__tp.test.v1.vrControls.vrSettingsGroup.subscribe((v) => (g = v))();
			if (!g) return [];
			const names = [];
			g.traverse((o) => {
				if (o.name && o.name.startsWith('vrsettings-')) names.push(o.name);
			});
			return names;
		});
		// 36: the rows come from the settings table (`vrset:<row id>`), Comfort is the first page
		h.check(meshes.includes('vrsettings-vrset:teleport') && meshes.includes('vrsettings-vrset:close') && meshes.includes('vrsettings-vrset:page:buttons'), `the panel mounts its control meshes (${meshes.length})`);

		await A.page.evaluate(() => window.__tp.test.v1.vrControls.executeVRMenuAction('settings:close'));
		await A.page.waitForTimeout(150);
		const closed = await A.page.evaluate(() => {
			let v;
			window.__tp.test.v1.vrSettingsPanelOpen.subscribe((x) => (v = x))();
			return v === false;
		});
		h.check(closed, 'settings:close closes the panel');
}
/** old suite vr-teleport */
async function section_5(browser) {
	// Phase 53: teleport arc math (headless): ballistic landings on the ground and
	// on object tops; steeper aim lands closer. Blink/stick feel is on-device.

			const A = await h.setupPage(browser, 'A');

		const arc = (originArr, dirArr, withBox) =>
			A.page.evaluate(
				({ originArr, dirArr, withBox }) =>
					new Promise((resolve) => {
						const THREE = window.__tp.test.v1.THREE;
						window.__tp.test.v1.objectsGroup.subscribe((group) => {
							const result = window.__tp.test.v1.vrControls.computeTeleportArc(
								new THREE.Vector3(...originArr),
								new THREE.Vector3(...dirArr),
								withBox ? group : null
							);
							resolve({
								points: result.points.length,
								target: result.target ? [result.target.x, result.target.y, result.target.z] : null
							});
						})();
					}),
				{ originArr, dirArr, withBox }
			);

		// slightly downward forward aim lands ahead on the ground
		let r = await arc([0, 1.6, 0], [0, -0.2, -1], false);
		h.check(
			r.target && Math.abs(r.target[1]) < 0.01 && r.target[2] < -2,
			`forward aim lands ahead on the ground (${JSON.stringify(r.target)})`
		);
		h.check(r.points >= 3, `arc has a visible curve (${r.points} samples)`);

		// steeper aim lands closer
		const far = r.target[2];
		r = await arc([0, 1.6, 0], [0, -0.9, -0.6], false);
		h.check(
			r.target && r.target[2] > far,
			`steeper aim lands closer (${r.target?.[2].toFixed(2)} vs ${far.toFixed(2)})`
		);

		// a wide platform catches the arc on its top face
		await A.page.evaluate(async () => {
			window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
			const group = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
			const box = group.children[group.children.length - 1];
			box.scale.set(6, 1, 6);
			box.position.set(0, 0.5, -4);
			box.updateMatrixWorld(true);
		});
		r = await arc([0, 1.6, 0], [0, -0.05, -1], true);
		h.check(
			r.target && Math.abs(r.target[1] - 1) < 0.05,
			`arc lands on the platform top (y ${r.target?.[1].toFixed(2)})`
		);

		// straight up comes back down to your own feet (still a valid landing)
		r = await arc([0, 1.6, 0], [0, 1, 0], false);
		h.check(
			r.target && Math.abs(r.target[0]) < 0.01 && Math.abs(r.target[2]) < 0.01,
			'straight up lands at your feet'
		);
}
const SECTIONS = [
	['vr-grab', section_0],
	['vr-inset-confirm', section_1],
	['vr-radial-menu', section_2],
	['vr-settings-immediacy', section_3],
	['vr-settings-panel', section_4],
	['vr-teleport', section_5],
];

h.run(async () => {
	const only = (process.env.E2E_SECTIONS ?? '').split(',').filter(Boolean);
	const browser = await h.launch();
	for (const [name, section] of SECTIONS) {
		if (only.length && !only.includes(name)) continue;
		console.log('SECTION ' + name);
		try {
			await section(browser);
		} catch (error) {
			h.check(false, `section ${name} threw: ${/** @type {Error} */ (error).message}`);
		}
		await h.finishSection(browser, name);
	}
	await h.finish(browser);
});
