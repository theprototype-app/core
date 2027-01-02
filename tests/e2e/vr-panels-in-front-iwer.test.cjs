// A PANEL WITHOUT A PLACE OF ITS OWN OPENS IN FRONT OF YOU, in the emulated headset (IWER, iwer.cjs). A talk with no
// anchor opened 90 degrees to the right of the view. Each panel that places itself by the head is opened with the
// head turned three ways, after a snap turn and after a teleport; the angle between where the head looks and where
// the panel stands (seen from the eyes, level) must stay small.
// Run: APP_URL=https://theprototype.app:7441/ npm run e2e -- vr-panels-in-front-iwer
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

/** most degrees off the view a panel may open (the agent panel stands a little aside on purpose) */
const MAX_OFF = 20;
const HEAD = [0, 1.6, 0];

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { init: iwer.initScript(), context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;
	const g = (/** @type {any} */ fn, /** @type {any} */ arg) => page.evaluate(fn, arg);
	const settle = async (ms = 500) => {
		await page.waitForTimeout(ms);
		await iwer.frames(page, 6);
	};
	const st = await iwer.enter(page);
	h.check(st.presenting, '(premise) the headset session presents');
	await iwer.pose(page, 'left', [-0.3, 1, -0.2]);
	await iwer.pose(page, 'right', [0.3, 1, -0.2]);

	/** the eyes, where they look, and a named panel's bearing from them (level degrees, right is positive) */
	const bearing = (/** @type {string} */ name) =>
		g((/** @type {string} */ name) => {
			const s = window.__tp.test.v1;
			const V = s.THREE.Vector3;
			const get = (/** @type {any} */ st) => { let v; st.subscribe((/** @type {any} */ x) => (v = x))(); return v; };
			const e = get(s.globalRenderer).xr.getCamera().matrixWorld.elements;
			const deg = (/** @type {number} */ x, /** @type {number} */ z) => (Math.atan2(x, -z) * 180) / Math.PI;
			const looks = deg(-e[8], -e[10]);
			const o = get(s.globalScene).getObjectByName(name);
			const eye = [e[12], e[13], e[14]];
			if (!o || !o.visible) return { looks, eye, off: null };
			const p = o.getWorldPosition(new V());
			const at = deg(p.x - eye[0], p.z - eye[2]);
			return { looks, eye, at, off: ((at - looks + 540) % 360) - 180 };
		}, name);

	/** @type {{name: string, mesh: string, open: () => Promise<any>, close: () => Promise<any>}[]} */
	const panels = [
		{
			name: 'the talk', mesh: 'vr-dialogue-panel',
			open: () => g(() => window.__tp.test.v1.dialogueView.dialogueView.set({ key: 'k' + performance.now(), talk: 't' + performance.now(), nodeId: 'n', speaker: 'Old Man', portrait: '', text: 'Good evening.', choices: ['Hello', 'Bye'], last: false, anchor: null })),
			close: () => g(() => window.__tp.test.v1.dialogueView.dialogueView.set(null))
		},
		{
			name: 'the message line', mesh: 'headset-message',
			open: () => g(async () => (await import('/src/lib/vr/agentComfort.js')).showHeadsetToast?.('Helper: the lamp is next to the door', 2500)),
			close: () => page.waitForTimeout(2200)
		},
		{
			name: 'the tour', mesh: 'vr-tour-panel',
			open: () => g(() => window.__tp.test.v1.toursBuiltin.startVRWelcome()),
			close: () => g(() => window.__tp.test.v1.tours.tours.stop?.())
		},
		{
			name: 'the agent panel', mesh: 'vr-agent-panel',
			open: () => g(async () => {
				const a = window.__tp.test.v1.agentPanels;
				const core = await import('/src/lib/agentPanelCore.js');
				const n = core.normalizeSpec({ v: 1, title: 'Helper', controls: [{ type: 'button', id: 'go', label: 'Go' }] });
				const spec = n?.spec ?? n;
				a.agentPanels.set([{ key: 'a:p', agent: 'a', id: 'p', spec, values: core.initialValues(spec), owner: 'me', shared: false, rev: 1, agentName: 'Helper', machine: '', live: true }]);
				a.focusedPanel.set('a:p');
			}),
			close: () => g(() => window.__tp.test.v1.agentPanels.agentPanels.set([]))
		},
		{
			name: 'the pause menu on the game board', mesh: 'vr-game-panel',
			open: () => g(() => {
				const s = window.__tp.test.v1;
				s.objectActions.setEditorMode('interact');
				s.gameState.setGameState('playing');
				s.gameKit.gameShell.openShellMenu('settings');
			}),
			close: () => g(() => {
				const s = window.__tp.test.v1;
				s.gameKit.gameShell.closeShellMenu();
				s.gameState.setGameState('menu');
				s.objectActions.setEditorMode('edit');
			})
		}
	];
	await g(async () => {
		const s = window.__tp.test.v1;
		await s.moduleSDK.initModules([{ id: 'vrfront', name: 'In front fixture', version: '1.0.0', sdk: 2, description: 'x', register() {} }]);
		s.gameKit.gameSettings.forceGameId('vrfront');
		s.hudDocs.setHudDocFor('scene', { active: '', screens: [{ id: 'hud', name: 'Round', showWhile: 'playing', input: 'game', elements: [{ id: 'score', kind: 'text', anchor: 'top-center', x: 0, y: 14, w: 280, h: 30, label: 'Score 12', style: { size: 20 } }] }] });
	});

	/** degrees between the head and what the shared camera says just before the picture is drawn (the last reader of a frame) */
	const beforeDraw = () =>
		g(() => new Promise((done) => {
			const s = window.__tp.test.v1;
			const get = (/** @type {any} */ st) => { let v; st.subscribe((/** @type {any} */ x) => (v = x))(); return v; };
			const r = get(s.globalRenderer);
			const real = r.render;
			r.render = function (/** @type {any[]} */ ...a) {
				r.render = real;
				const e = r.xr.getCamera().matrixWorld.elements;
				done((get(s.globalCamera).getWorldDirection(new s.THREE.Vector3()).angleTo(new s.THREE.Vector3(-e[8], -e[9], -e[10])) * 180) / Math.PI);
				return real.apply(this, a);
			};
		}));

	/** Add > Box with the controllers: open the ring, pick with the left ray; returns the new object's bearing off the view */
	const addBox = async () => {
		const from = [-0.22, 1.25, -0.05];
		await iwer.pose(page, 'head', HEAD);
		await iwer.pose(page, 'right', [0, 1.36, -0.34], { pitch: 0.42 });
		await settle(400);
		const count = () => g(() => { let v; window.__tp.test.v1.objectsGroup.subscribe((/** @type {any} */ x) => (v = x))(); return v.children.length; });
		const before = await count();
		await iwer.tap(page, 'right', 5);
		for (const id of ['nav:add', await g(() => window.__tp.test.v1.vrRadialMenu.ringEntries('add')[0].id)]) {
			await settle(500);
			// the middle of the wedge, in the left controller's own frame (a turned or moved person aims the same)
			const aim = await g((/** @type {any} */ { id, from }) => {
				const s = window.__tp.test.v1;
				const V = s.THREE.Vector3;
				const get = (/** @type {any} */ st) => { let v; st.subscribe((/** @type {any} */ x) => (v = x))(); return v; };
				const o = get(s.globalScene).getObjectByName('vrmenu-' + id);
				if (!o) return null;
				o.updateWorldMatrix(true, false);
				const p = o.geometry.parameters;
				const a = p.thetaStart + p.thetaLength / 2;
				const r = (p.innerRadius + p.outerRadius) / 2;
				const e = get(s.globalRenderer).xr.getCamera().matrixWorld.elements;
				// world -> the headset's own space: the head stands at HEAD looking straight ahead there
				const t = new V(Math.cos(a) * r, Math.sin(a) * r, 0).applyMatrix4(o.matrixWorld).sub(new V(e[12], e[13], e[14]));
				const yaw = Math.atan2(e[8], e[10]);
				t.applyAxisAngle(new V(0, 1, 0), -yaw).add(new V(0, 1.6, 0));
				const d = t.sub(new V(...from));
				return { yaw: Math.atan2(-d.x, -d.z), pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)) };
			}, { id, from });
			if (!aim) return { added: 0, off: null };
			await iwer.pose(page, 'left', from, aim);
			await iwer.frames(page, 6);
			await iwer.tap(page, 'left', 0);
		}
		await settle(600);
		const added = (await count()) - before;
		const name = await g(() => { let v; window.__tp.test.v1.objectsGroup.subscribe((/** @type {any} */ x) => (v = x))(); const o = v.children[v.children.length - 1]; if (o) o.name = 'vr-front-box-' + v.children.length; window.__tp.test.v1.vrMenuOpen.set(false); return o?.name ?? ''; });
		const b = await bearing(name);
		await iwer.pose(page, 'left', [-0.3, 1, -0.2]);
		await iwer.pose(page, 'right', [0.3, 1, -0.2]);
		await settle(300);
		return { added, off: b.off };
	};

	const round = async (/** @type {string} */ when) => {
		const d = await beforeDraw();
		h.check(d < 5, `${when}: nothing turns the camera away from the head before the picture is drawn (off by ${d.toFixed(0)})`);
		for (const p of panels) {
			await p.open();
			await settle(900);
			const b = await bearing(p.mesh);
			h.check(b.off !== null && Math.abs(b.off) <= MAX_OFF, `${when}: ${p.name} opens in front (looking ${b.looks.toFixed(0)}, panel ${b.off === null ? 'not drawn' : b.at.toFixed(0) + ', off by ' + b.off.toFixed(0)})`);
			await p.close();
			await settle(300);
		}
	};

	for (const yaw of [0, 0.8, -1.2]) {
		await iwer.pose(page, 'head', HEAD, { yaw });
		await settle();
		await round(`head turned ${Math.round((-yaw * 180) / Math.PI)}`);
	}

	const b0 = await addBox();
	h.check(b0.added === 1 && b0.off !== null && Math.abs(b0.off) <= 10, `Add > Box from the headset menu lands in front (${b0.added} added, off by ${b0.off === null ? '?' : b0.off.toFixed(0)})`);

	await iwer.pose(page, 'head', HEAD);
	await settle();
	const t0 = await bearing('');
	await iwer.stick(page, 'right', 1, 0);
	await iwer.frames(page, 8);
	await iwer.stick(page, 'right', 0, 0);
	await settle();
	const t1 = await bearing('');
	h.check(Math.abs(t1.looks - t0.looks) > 10, `(premise) the stick made a snap turn (${t0.looks.toFixed(0)} -> ${t1.looks.toFixed(0)})`);
	await round('after a snap turn');

	await iwer.pose(page, 'right', [0.3, 1.1, -0.2], { pitch: -0.3 });
	await iwer.frames(page, 4);
	await iwer.stick(page, 'right', 0, -1);
	await iwer.frames(page, 25);
	await iwer.stick(page, 'right', 0, 0);
	await settle(900);
	const t2 = await bearing('');
	h.check(Math.hypot(t2.eye[0] - t1.eye[0], t2.eye[2] - t1.eye[2]) > 0.3, `(premise) the person teleported (${t2.eye.map((v) => v.toFixed(1)).join(', ')})`);
	await round('after a teleport');

	// ---- the page's own camera control rests in the headset and works again after it
	await iwer.exit(page);
	await page.waitForTimeout(800);
	const orbit = () =>
		g(() => {
			const s = window.__tp.test.v1;
			const get = (/** @type {any} */ st) => { let v; st.subscribe((/** @type {any} */ x) => (v = x))(); return v; };
			const c = get(s.orbitControls);
			const cam = c.object;
			const to = c.target.clone().sub(cam.getWorldPosition(new s.THREE.Vector3()));
			return { damping: c.enableDamping, off: (cam.getWorldDirection(new s.THREE.Vector3()).angleTo(to) * 180) / Math.PI, pos: cam.position.toArray() };
		});
	const o1 = await orbit();
	h.check(o1.damping === true && o1.off < 1, `after leaving VR the page camera looks at its orbit point again (${JSON.stringify(o1)})`);
	await page.mouse.move(900, 300);
	await page.mouse.down({ button: 'right' });
	await page.mouse.move(1050, 330, { steps: 6 });
	await page.mouse.up({ button: 'right' });
	await page.mouse.move(700, 300);
	await page.mouse.wheel(0, -300);
	await page.waitForTimeout(700);
	const o2 = await orbit();
	h.check(Math.hypot(...o2.pos.map((/** @type {number} */ v, /** @type {number} */ i) => v - o1.pos[i])) > 0.05, `and the mouse moves it (${o2.pos.map((/** @type {number} */ v) => v.toFixed(1)).join(', ')})`);

	// ---- the 2D view and a camera being driven have a camera control of their own: the same rest while in the headset
	for (const view of ['the 2D view', 'a driven camera']) {
		await g(async (/** @type {string} */ view) => {
			const s = window.__tp.test.v1;
			const { view2d } = await import('/src/lib/sprite2d/view2d.js');
			view2d.update((/** @type {any} */ v) => ({ ...v, on: view === 'the 2D view' }));
			if (view === 'the 2D view') return;
			s.commandsHandler.sceneCommand('/create Camera');
			let group;
			s.objectsGroup.subscribe((/** @type {any} */ x) => (group = x))();
			s.cameraPreview.startCameraPreview(/** @type {any} */ (group).children.at(-1).uuid);
			await new Promise((r) => setTimeout(r, 500));
			s.cameraPreview.toggleCameraControl();
		}, view);
		await page.waitForTimeout(700);
		await iwer.enter(page);
		await iwer.pose(page, 'head', HEAD, { yaw: 0.8 });
		await settle();
		const d = await beforeDraw();
		h.check(d < 5, `${view} open when VR starts: the camera still follows the head (off by ${d.toFixed(0)})`);
		await iwer.exit(page);
		await page.waitForTimeout(600);
	}

	// ---- the person's own damping setting survives a visit to the headset (also a start that failed: the flag alone)
	const damping = () => g(() => { let v; window.__tp.test.v1.orbitControls.subscribe((/** @type {any} */ x) => (v = x))(); return /** @type {any} */ (v).enableDamping; });
	const look = (/** @type {boolean} */ on, /** @type {boolean} */ flat) =>
		g(async (/** @type {any} */ { on, flat }) => {
			const s = window.__tp.test.v1;
			s.cameraPreview.stopCameraPreview();
			const { view2d } = await import('/src/lib/sprite2d/view2d.js');
			view2d.update((/** @type {any} */ v) => ({ ...v, on: flat }));
			await new Promise((r) => setTimeout(r, 500));
			s.cameraClip.setOrbitPrefs({ damping: on });
		}, { on, flat });
	for (const [on, flat] of [[false, false], [false, true], [true, false], [true, true]]) {
		await look(on, flat);
		const before = await damping();
		const st = await iwer.enter(page);
		await settle(300);
		await iwer.exit(page);
		await page.waitForTimeout(600);
		const after = await damping();
		h.check(st.presenting && before === on && after === on, `damping switched ${on ? 'on' : 'off'}${flat ? ', 2D view open' : ''}: the same after a visit to the headset (before ${before}, after ${after})`);
	}
	await look(false, false);
	await g(async () => {
		const s = window.__tp.test.v1;
		s.isVRMode.set(true);
		await new Promise((r) => setTimeout(r, 300));
		s.isVRMode.set(false);
		await new Promise((r) => setTimeout(r, 300));
	});
	h.check((await damping()) === false, 'damping switched off: still off after a headset start that failed');
	await look(true, false);

	// ONE PANEL ON THE MENU HAND: Settings open, then another one from the ring, with the real menu button and the real trigger.
	// Settings stayed open under it, in the very same place.
	await iwer.enter(page);
	await g(() => {
		const s = window.__tp.test.v1;
		const get = (/** @type {any} */ st) => { let v; st.subscribe((/** @type {any} */ x) => (v = x))(); return v; };
		s.commandsHandler.sceneCommand('/create Box 1 1 1');
		s.objectActions.selectObject(get(s.objectsGroup).children.at(-1).uuid);
		s.vrMenuHand.set('right');
	});
	await iwer.pose(page, 'head', HEAD);
	await iwer.pose(page, 'right', [0.2, 1.25, -0.35]);
	await iwer.pose(page, 'left', [-0.2, 1.25, -0.35]);
	await settle();
	const OPEN = ['vrMenuOpen', 'vrSettingsPanelOpen', 'vrPropsPanelOpen', 'vrObjectsPanelOpen', 'vrChatPanelOpen', 'vrPaletteOpen', 'vrSnapMenuOpen'];
	const openNow = () => g((/** @type {string[]} */ all) => all.filter((k) => { let v; window.__tp.test.v1[k].subscribe((/** @type {any} */ x) => (v = x))(); return v; }).join(), OPEN);
	/** the left ray on a sector, then a whole trigger press */
	const take = async (/** @type {string} */ id) => {
		for (let n = 0; n < 12; n++) {
			const on = await g((/** @type {string} */ id) => {
				const s = window.__tp.test.v1, V = s.THREE;
				const get = (/** @type {any} */ st) => { let v; st.subscribe((/** @type {any} */ x) => (v = x))(); return v; };
				if (get(s.vrControls.vrHovered) === id) return true;
				const ring = get(s.globalScene).getObjectByName('vr-quick-menu'), part = ring?.getObjectByName('vrmenu-' + id);
				if (!part) return false;
				part.geometry.computeBoundingBox();
				const at = part.localToWorld(part.geometry.boundingBox.getCenter(new V.Vector3()));
				const from = at.clone().addScaledVector(new V.Vector3(0, 0, 1).applyQuaternion(ring.getWorldQuaternion(new V.Quaternion())), 0.3);
				const q = new V.Quaternion().setFromRotationMatrix(new V.Matrix4().lookAt(from, at, new V.Vector3(0, 1, 0)));
				const r = get(s.globalRenderer), c = window.__iwer.device.controllers.left;
				const mine = r.xr.getController([0, 1].find((i) => r.xr.getController(i).userData.handedness === 'left'));
				from.sub(mine.getWorldPosition(new V.Vector3())).add(new V.Vector3(c.position.x, c.position.y, c.position.z));
				c.position.set(from.x, from.y, from.z);
				c.quaternion.set(q.x, q.y, q.z, q.w);
				return false;
			}, id);
			if (on) break;
			await iwer.frames(page, 5);
		}
		await iwer.tap(page, 'left', 'trigger');
		await settle(300);
	};
	for (const [name, store, ...path] of [
		['Properties', 'vrPropsPanelOpen', 'nav:object', 'obj:props'],
		['Color', 'vrPaletteOpen', 'nav:object', 'obj:color'],
		['Objects', 'vrObjectsPanelOpen', 'objects'],
		['Chat', 'vrChatPanelOpen', 'chat']
	]) {
		await g((/** @type {string[]} */ all) => { all.forEach((k) => window.__tp.test.v1[k].set(false)); window.__tp.test.v1.vrRadialMenu.resetRings(); }, OPEN);
		await settle(200);
		await iwer.tap(page, 'right', 'b-button');
		await settle(300);
		await take('nav:settings');
		await take('settings');
		const first = await openNow();
		await iwer.tap(page, 'right', 'b-button');
		await settle(300);
		for (const id of path) await take(id);
		const then = await openNow();
		h.check(first === 'vrSettingsPanelOpen' && then === store, `${name} opened from the ring while Settings is open takes its place (${first}, then ${then})`);
	}

	h.check(h.pageErrors(A).length === 0, `no page errors (${h.pageErrors(A).slice(0, 3).join(' | ')})`);
	await h.finish(browser);
});
