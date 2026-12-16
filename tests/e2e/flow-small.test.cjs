// flow editor small suites: clock origin, dock toggle, impact static, palette touch, socket colours, typed sockets.
// TEST-13 family suite: one browser launch for the sections below, each the body of an old suite (its check labels are unchanged).
// Run one section: E2E_SECTIONS=<old-suite-name,...> node tests/e2e/flow-small.test.cjs
const h = require('./helpers.cjs');
/** old suite flow-clock-origin */
async function section_0(browser) {
	// fix-batch-1 (docs-1 CORE BUGS): two nodes counted from the CLOCK's origin instead of from when they
	// started — and the synced clock is seconds since midnight, so the start was always long past:
	//   · Rotate / Motor's spin-up ramp: every wheel turned at full speed from the first frame;
	//   · HUD Timer with Autostart: `duration - time` read 0 the moment it appeared.
	// Measured: a 60 rpm rotor with a 3 s spin-up turns well under its post-ramp speed in its first
	// half-second; an autostart 60 s timer starts near 60 (and, since 92-correct, holds it until Play).
	// COUNTERFACTUAL (4cd3dafc): the rotor is at full speed at once; the timer reads 0.
	// Run: APP_URL=https://theprototype.app:5591/ node tests/e2e/flow-clock-origin.test.cjs

			const A = await h.setupPage(browser, 'A');
		const p = A.page;

		const uuid = await p.evaluate(() => {
			const s = window.__tp?.test.v1;
			s.commandsHandler.sceneCommand('/create Box 1 1 1');
			let g;
			s.objectsGroup.subscribe((v) => (g = v))();
			const box = g.children[g.children.length - 1];
			box.name = 'Wheel';
			window.__wheel = box;
			return box.uuid;
		});
		await p.waitForTimeout(600);

		/** the wheel's angle about +y (rad, unwrapped by the caller) */
		const angle = () =>
			p.evaluate(() => {
				const q = window.__wheel.quaternion;
				return 2 * Math.atan2(q.y, q.w);
			});
		/** angular speed over `ms`, unwrapped for one turn at most */
		const speed = async (ms) => {
			const a = await angle();
			const t0 = Date.now();
			await p.waitForTimeout(ms);
			const b = await angle();
			const dt = (Date.now() - t0) / 1000;
			let d = b - a;
			while (d < -Math.PI) d += 2 * Math.PI;
			while (d > Math.PI) d -= 2 * Math.PI;
			return Math.abs(d) / dt;
		};
		const FULL = 2 * Math.PI; // 60 rpm in rad/s

		await p.evaluate((u) => {
			const s = window.__tp?.test.v1;
			s.flowNodes.set([
				{
					id: 'rot',
					type: 'rotor',
					position: { x: 0, y: 0 },
					data: { label: 'Rotate / Motor', axis: 'y', rpm: 60, torque: 50, spinUp: 3, on: true }
				},
				{
					id: 'sel',
					type: 'objectselector',
					position: { x: 300, y: 0 },
					data: { label: 'Object', selected: u }
				},
				{
					id: 'tmr',
					type: 'hudtimer',
					position: { x: 0, y: 200 },
					data: {
						label: 'HUD Timer',
						element: 'fb1auto',
						duration: 60,
						format: '{v}',
						decimals: 0,
						autostart: true
					}
				}
			]);
			s.flowEdges.set([{ id: 'e-rot-sel', source: 'rot', target: 'sel' }]);
		}, uuid);
		await p.waitForTimeout(150);
		const early = await speed(350);
		const timerEarly = await p.evaluate(
			() =>
				new Promise((r) => window.__tp.test.v1.hudDocs.hudRuntime.subscribe((v) => r(v.fb1auto?.text))())
		);
		await p.waitForTimeout(3200);
		const late = await speed(400);
		const timerLate = await p.evaluate(
			() =>
				new Promise((r) => window.__tp.test.v1.hudDocs.hudRuntime.subscribe((v) => r(v.fb1auto?.text))())
		);
		console.log('rotor', JSON.stringify({ early, late, full: FULL }), 'timer', timerEarly, timerLate);

		// the page samples the pose per FRAME while the window is wall-clock (round-trips included), so an
		// absolute rad/s reads ~20 % low on a headless page — the claims are a RATIO against the same
		// wheel after its ramp, plus a floor that a stopped or crawling wheel cannot pass
		h.check(
			late > 0.6 * FULL,
			`premise: after the 3 s ramp the wheel turns near 60 rpm (${late.toFixed(2)} of ${FULL.toFixed(2)} rad/s)`
		);
		h.check(
			early < 0.4 * late,
			`Rotate / Motor spins UP: its first half-second is well under its speed after the ramp (${early.toFixed(2)} vs ${late.toFixed(2)} rad/s)`
		);
		h.check(
			Number(timerEarly) >= 58 && Number(timerEarly) <= 60,
			`HUD Timer with Autostart starts at its duration, not 0 (${timerEarly})`
		);
		// 92-correct row 1: an autostart timer counts from Play (or the round), so in the editor it holds its full
		// time; it counting down in Play is hud-timer-play's check. The fix-batch-1 point stays: it never reads 0.
		h.check(
			Number(timerLate) === Number(timerEarly) && Number(timerLate) >= 58,
			`…and in the editor holds its full time until Play (${timerEarly} -> ${timerLate}; counting in Play: hud-timer-play)`
		);

		h.check(
			h.pageErrors(A).length === 0,
			`no page errors (${JSON.stringify(h.pageErrors(A)).slice(0, 200)})`
		);
}
/** old suite flow-dock-toggle */
async function section_1(browser) {
	// N (and the Node editor toolbar button) answers for the NODE EDITOR TAB ALONE.
	//
	// It used to own the whole docked flow GROUP: one press closed Timeline, Animation,
	// the UV / Shader / HUD editors and the Node editor together, snapshotting them so the
	// next press could bring them back. That was written when the dock showed ONE panel at
	// a time; since #183 the dock is a tab strip and T is the gesture for the strip as a
	// whole. Reported by the user as "N should not close other tabs — for some reason only
	// the Explorer stays", which is exactly the shape of a flow-family sweep: the Explorer
	// is the one dock view that is not in that family.
	//
	// This file is the counterfactual for that fix: with the group hide back in place,
	// sections 1 and 3 go red on the tabs that must survive.

	const dock = (page) =>
		page.evaluate(() => {
			const s = window.__tp?.test.v1;
			let tabs, visible, fc, cc, ac, ec;
			s.bottomDock.dockTabs.subscribe((v) => (tabs = v))();
			s.bottomDock.visibleDockKey.subscribe((v) => (visible = v))();
			s.flowGraphClose.subscribe((v) => (fc = v))();
			s.timelineClose.subscribe((v) => (cc = v))();
			s.animationClose.subscribe((v) => (ac = v))();
			s.explorerClose.subscribe((v) => (ec = v))();
			return { tabs: tabs.map((t) => t.key), visible, fc, cc, ac, ec };
		});

	/** the toolbar button, by its title (the same run() the key calls) */
	const clickButton = async (page, title) => {
		const hit = await page.evaluate((t) => {
			const el = document.querySelector(`p[title="${t}"]`);
			if (!el) return false;
			el.click();
			return true;
		}, title);
		await page.waitForTimeout(400);
		return hit;
	};

	/** a REAL key press with focus off any field */
	const press = async (page, key) => {
		await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
		await page.keyboard.press(key);
		await page.waitForTimeout(400);
	};

			const A = await h.setupPage(browser, 'A');

		// Animation needs a selected object to render anything, and the premise is about
		// what is DOCKED, so give it one.
		await A.page.evaluate(() => {
			const s = window.__tp?.test.v1;
			s.commandsHandler.sceneCommand('/create box');
			let g;
			s.objectsGroup.subscribe((x) => (g = x))();
			s.objectActions.selectObject(g.children[g.children.length - 1].uuid);
			localStorage.setItem('flowDocked', 'true');
			localStorage.setItem('timelineDocked', 'true');
			localStorage.setItem('animationDocked', 'true');
			localStorage.setItem('explorerDocked', 'true');
		});
		await A.page.evaluate(() => {
			const s = window.__tp?.test.v1;
			s.flowGraphClose.set(false);
			s.timelineClose.set(false);
			s.animationClose.set(false);
			s.explorerClose.set(false);
			s.bottomDock.activateDock('flow');
		});
		await A.page.waitForTimeout(800);

		let d = await dock(A.page);
		h.check(
			d.tabs.length === 4 && d.visible === 'flow',
			`0.1 premise: four views are docked and the Node editor is showing (${d.tabs.join(',')} visible=${d.visible})`
		);

		// --- 1. the BUTTON closes the Node editor tab and NOTHING else -------------------
		h.check(await clickButton(A.page, 'Node editor (N)'), '1.0 the Node editor button is on the toolbar');
		d = await dock(A.page);
		h.check(d.fc === true, '1.1 clicking it closes the Node editor');
		h.check(
			d.cc === false && d.ac === false,
			`1.2 ...and Timeline and Animation STAY OPEN (timelineClosed=${d.cc} animationClosed=${d.ac})`
		);
		h.check(d.ec === false, '1.3 ...and so does the Explorer (it always did — it is not in the flow family)');
		h.check(
			d.tabs.length === 3 && !d.tabs.includes('flow'),
			`1.4 ...so the strip loses exactly one tab (${d.tabs.join(',')})`
		);
		h.check(
			d.visible !== null && d.visible !== 'flow',
			`1.5 ...and the dock stays up, showing whichever tab the fallback promoted (${d.visible})`
		);

		// --- 2. a second press brings back the SAME one tab ------------------------------
		await clickButton(A.page, 'Node editor (N)');
		d = await dock(A.page);
		h.check(
			d.fc === false && d.visible === 'flow',
			`2.1 pressing it again reopens the Node editor as the visible tab (${d.visible})`
		);
		h.check(
			d.tabs.length === 4 && d.cc === false && d.ac === false,
			`2.2 ...with the tabs it never touched still there (${d.tabs.join(',')})`
		);

		// --- 3. the KEY is the same tree (this is what the user pressed) -----------------
		await press(A.page, 'n');
		d = await dock(A.page);
		h.check(d.fc === true, '3.1 N closes the Node editor');
		h.check(
			d.cc === false && d.ac === false && d.ec === false,
			`3.2 ...and leaves every other tab alone (timeline=${!d.cc} animation=${!d.ac} explorer=${!d.ec} open)`
		);
		await press(A.page, 'n');
		d = await dock(A.page);
		h.check(
			d.fc === false && d.visible === 'flow' && d.tabs.length === 4,
			`3.3 N brings it back (${d.tabs.join(',')})`
		);

		// --- 4. the tree reads the same for a NON-flow panel -----------------------------
		// The fix removed the only per-panel branch left in panelToggles, so the Explorer's
		// own button must behave identically: close its tab, touch nothing else.
		await A.page.evaluate(() => window.__tp.test.v1.bottomDock.activateDock('explorer'));
		await A.page.waitForTimeout(400);
		d = await dock(A.page);
		h.check(d.visible === 'explorer', `4.0 premise: the Explorer is the visible tab (${d.visible})`);
		h.check(await clickButton(A.page, 'Explorer'), '4.1 the Explorer button is on the toolbar');
		d = await dock(A.page);
		h.check(d.ec === true, '4.2 it closes the Explorer tab');
		h.check(
			d.fc === false && d.cc === false && d.ac === false && d.tabs.length === 3,
			`4.3 ...and the three flow tabs are untouched (${d.tabs.join(',')})`
		);

		// --- 5. a COVERED tab is called back, never dismissed ----------------------------
		// (step 4's other half, unchanged by this fix but the reason a press cannot simply
		// close whatever it names)
		await A.page.evaluate(() => window.__tp.test.v1.bottomDock.activateDock('animation'));
		await A.page.waitForTimeout(400);
		d = await dock(A.page);
		h.check(
			d.visible === 'animation' && d.fc === false,
			`5.0 premise: the Node editor is docked but Animation is showing (${d.visible})`
		);
		await press(A.page, 'n');
		d = await dock(A.page);
		h.check(
			d.visible === 'flow' && d.fc === false,
			`5.1 N brings the covered Node editor tab back instead of closing it (${d.visible})`
		);
		h.check(d.ac === false, '5.2 ...and Animation stays open behind it');
}
/** old suite flow-impact-static */
async function section_2(browser) {
	// 49 P2: On Impact fires on the body that was HIT too, when that body cannot register an
	// impact for itself — a STATIC plate and a KINEMATIC (flow-animated) platform each get the
	// event with `other` = the ball that landed on them. A DYNAMIC body that is landed on keeps
	// its own rule (it is not falling, so it does not fire), which is what keeps two dynamic
	// bodies from firing twice for one contact. Every fire is counted from the trigger log, so
	// "once" is measured rather than assumed. Red on v1.39.0: the plate and the platform never
	// fire. EVIDENCE_DIR for the log line.

			const A = await h.setupPage(browser, 'A');
		await A.page.evaluate(() => window.__tp.test.v1.physics.warmup().catch(() => {}));

		const ids = await A.page.evaluate(() => {
			const s = window.__tp?.test.v1;
			const cmd = s.commandsHandler.sceneCommand;
			cmd('/create Box 2 0.2 2'); // plate (static)
			cmd('/create Box 2 0.2 2'); // platform (kinematic: a Spin node animates it)
			cmd('/create Box 0.8 0.8 0.8'); // crate (dynamic, resting on the ground)
			cmd('/create Sphere 0.2'); // ballP -> plate
			cmd('/create Sphere 0.2'); // ballK -> platform
			cmd('/create Sphere 0.2'); // ballC -> crate
			let g;
			s.objectsGroup.subscribe((v) => (g = v))();
			const [plate, platform, crate, ballP, ballK, ballC] = g.children.slice(-6);
			const place = (o, name, x, y, z, physics) => {
				o.name = name;
				o.position.set(x, y, z);
				o.updateMatrixWorld(true);
				if (physics) s.physics.setPhysicsFor(o.uuid, physics);
			};
			// restitution 0: a bounce would land a second time, and this suite counts landings
			const ball = { mode: 'dynamic', mass: 1, collider: 'sphere', restitution: 0 };
			place(plate, 'Plate', 0, 0.1, 0, { mode: 'static', restitution: 0 });
			place(platform, 'Platform', 5, 0.6, 0, { mode: 'auto', mass: undefined, restitution: 0 }); // /create stamps dynamic
			place(crate, 'Crate', -5, 0.4, 0, { mode: 'dynamic', mass: 1, restitution: 0 });
			place(ballP, 'Ball on plate', 0, 3, 0, ball);
			place(ballK, 'Ball on platform', 5, 3.5, 0, ball);
			place(ballC, 'Ball on crate', -5, 3.5, 0, ball);
			window.__p2 = { plate, platform, crate, ballP, ballK, ballC };
			return Object.fromEntries(Object.entries(window.__p2).map(([k, o]) => [k, o.uuid]));
		});

		await A.page.evaluate((u) => {
			const sel = (id, uuid, x, y) => ({ id, type: 'objectselector', position: { x, y }, data: { label: 'Object', selected: uuid } });
			const imp = (id, y) => ({ id, type: 'onimpact', position: { x: 0, y }, data: { label: 'On Impact', pulse: 0.3, minStrength: 0.5, direction: 'down' } });
			const nodes = [
				imp('impPlate', 0), sel('sPlate', u.plate, 300, 0),
				imp('impPlatform', 160), sel('sPlatform', u.platform, 300, 160),
				imp('impCrate', 320), sel('sCrate', u.crate, 300, 320),
				imp('impBallP', 480), sel('sBallP', u.ballP, 300, 480),
				imp('impBallK', 640), sel('sBallK', u.ballK, 300, 640),
				imp('impBallC', 800), sel('sBallC', u.ballC, 300, 800),
				// a slow Spin makes the platform flow-animated -> a KINEMATIC body for the run
				{ id: 'spin1', type: 'spin', position: { x: 0, y: 960 }, data: { label: 'Spin', speed: 0.05, axis: 'y' } },
				sel('sSpin', u.platform, 300, 960)
			];
			const edges = ['Plate', 'Platform', 'Crate', 'BallP', 'BallK', 'BallC', 'Spin'].map((k) => ({
				id: `e-${k === 'Spin' ? 'spin1' : 'imp' + k}-s${k}`,
				source: k === 'Spin' ? 'spin1' : 'imp' + k,
				target: 's' + k
			}));
			window.__tp.test.v1.flowNodes.set(nodes);
			window.__tp.test.v1.flowEdges.set(edges);
			// count every fire: the trigger log keeps only the latest stamp per node
			window.__fires = {};
			window.__tp.test.v1.flowTriggers.subscribe((log) => {
				for (const [id, e] of Object.entries(log ?? {})) {
					if (!id.startsWith('imp')) continue;
					const seen = (window.__fires[id] ??= []);
					if (typeof e?.lastT === 'number' && seen[seen.length - 1] !== e.lastT) seen.push(e.lastT);
				}
			});
		}, ids);
		await A.page.waitForTimeout(600);

		await A.page.evaluate(() => window.__tp.test.v1.physics.toggleSimulation());
		await h.eventually(
			() => A.page.evaluate(() => {
				const { ballP, ballK, ballC } = window.__p2;
				return [ballP.position.y, ballK.position.y, ballC.position.y];
			}),
			(ys) => ys[0] < 0.45 && ys[0] > 0.2 && ys[1] < 0.95 && ys[1] > 0.7 && ys[2] < 1.15 && ys[2] > 0.9,
			'premise: each ball rests on what it fell onto (plate, platform, crate)',
			20000
		);
		await A.page.waitForTimeout(800);

		const r = await A.page.evaluate(() => {
			const fr = window.__tp.test.v1.flowRuntime;
			const n = (id) => window.__fires[id]?.length ?? 0;
			const kinds = Object.fromEntries(window.__tp.test.v1.physics.physicsDebug().map((e) => [e.uuid, e.mode]));
			return {
				plate: n('impPlate'), platform: n('impPlatform'), crate: n('impCrate'),
				ballP: n('impBallP'), ballK: n('impBallK'), ballC: n('impBallC'),
				otherPlate: fr.contactOtherOf('impPlate'), otherPlatform: fr.contactOtherOf('impPlatform'),
				otherBallP: fr.contactOtherOf('impBallP'), otherBallC: fr.contactOtherOf('impBallC'),
				platformMode: kinds[window.__p2.platform.uuid] ?? null,
				crateMode: kinds[window.__p2.crate.uuid] ?? null
			};
		});
		console.log('fires', JSON.stringify(r));
		h.check(r.platformMode === 'kinematic' && r.crateMode === 'dynamic', `premise: the platform is kinematic, the crate dynamic (${r.platformMode}, ${r.crateMode})`);
		h.check(r.ballP === 1 && r.otherBallP === ids.plate, `the falling ball fires its own On Impact once, other = Plate (${r.ballP})`);
		h.check(r.plate === 1, `the STATIC plate fires On Impact once (${r.plate})`);
		h.check(r.otherPlate === ids.ballP, `the plate's other = the ball that hit it (${r.otherPlate === ids.ballP ? 'ball' : r.otherPlate})`);
		h.check(r.platform === 1 && r.otherPlatform === ids.ballK, `the KINEMATIC platform fires once, other = its ball (${r.platform})`);
		h.check(r.ballC === 1 && r.otherBallC === ids.crate, `the ball landing on the crate fires once, other = Crate (${r.ballC})`);
		h.check(r.crate === 0, `the DYNAMIC crate that was landed on does not fire — no double event (${r.crate})`);

		await A.page.evaluate(() => window.__tp.test.v1.physics.stopSimulation({ reset: true }));
}
/** old suite flow-palette-touch */
async function section_3(browser) {
	// Roadmap #9 fix: the node palette used HTML5 drag-and-drop, which touch devices
	// don't synthesize — so nothing happened on a tap-drag. A tap/click now adds the
	// node at the flow pane centre (a real drag fires no click, so desktop is unaffected).

			const A = await h.setupPage(browser, 'A');

		await A.page.evaluate(() => window.__tp.test.v1.flowNodes.set([]));
		await A.page.locator('p[title="Node editor (N)"]').click();
		await A.page.waitForTimeout(1200);
		// make sure the palette is open
		const hasItem = await A.page.evaluate(() => !!document.querySelector('aside [role="listitem"]'));
		if (!hasItem) {
			await A.page.evaluate(() => document.querySelector('#palette-toggle')?.click());
			await A.page.waitForTimeout(400);
		}

		const r = await A.page.evaluate(async () => {
			const s = window.__tp?.test.v1;
			let before;
			s.flowNodes.subscribe((x) => (before = x.length))();
			const item = document.querySelector('aside [role="listitem"]');
			item?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
			await new Promise((r) => setTimeout(r, 300));
			let after;
			s.flowNodes.subscribe((x) => (after = x))();
			return { before, count: after.length, hasPos: after.length ? !!after[after.length - 1].position : false };
		});
		h.check(r.count === r.before + 1, `tapping a palette node adds it to the flow (${r.before}->${r.count})`);
		h.check(r.hasPos, 'the added node has a position (placed at the pane centre)');

		// touch DRAG-to-place: a horizontal-dominant touch drag from a palette item onto
		// the pane drops the node at the finger position (vertical stays palette scroll).
		const drag = await A.page.evaluate(async () => {
			const s = window.__tp?.test.v1;
			let before;
			s.flowNodes.subscribe((x) => (before = x.length))();
			const item = document.querySelector('aside [role="listitem"]');
			const pane = document.querySelector('.svelte-flow');
			const ir = item.getBoundingClientRect();
			const pr = pane.getBoundingClientRect();
			const sx = ir.left + ir.width / 2;
			const sy = ir.top + ir.height / 2;
			const px = Math.round(pr.left + pr.width / 2);
			const py = Math.round(pr.top + pr.height / 2);
			const ev = (type, x, y) => item.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', clientX: x, clientY: y }));
			ev('pointerdown', sx, sy);
			ev('pointermove', sx + 40, sy); // horizontal -> starts dragging
			await new Promise((r) => setTimeout(r, 60)); // let Svelte render the ghost
			const ghost = !!document.querySelector('.fixed.pointer-events-none');
			ev('pointermove', px, py); // onto the pane
			ev('pointerup', px, py);
			await new Promise((r) => setTimeout(r, 300));
			let after;
			s.flowNodes.subscribe((x) => (after = x))();
			return { before, count: after.length, ghost, last: after[after.length - 1]?.position };
		});
		h.check(drag.ghost, 'a drag ghost appears once the horizontal touch drag starts');
		h.check(drag.count === drag.before + 1, `dragging a palette node onto the pane adds it (${drag.before}->${drag.count})`);
		h.check(!!drag.last && Number.isFinite(drag.last.x), 'the dropped node is placed at a flow position');
}
/** old suite flow-socket-colors */
async function section_4(browser) {
	// Roadmap #9 B4.2: typed socket colors — handles are painted by SOCKET TYPE
	// (flowSockets.typeColor) instead of the node's group accent, and the ⚙ panel
	// shows a type legend. Invalid-drag red cue is CSS-only (visual, manual).
	// 53 A2: + the per-type SHAPE (::before clip-path) and the per-theme hue tokens.

			const A = await h.setupPage(browser, 'A');

		await A.page.evaluate(() => {
			const s = window.__tp?.test.v1;
			s.flowNodes.set([
				{ id: 'n1', type: 'number', position: { x: 0, y: 0 }, data: { type: 'number', label: 'Number', value: 1 } },
				{ id: 'c1', type: 'colorpicker', position: { x: 0, y: 120 }, data: { type: 'colorpicker', label: 'Color', color: '#ff4000' } },
				{ id: 'o1', type: 'objectselector', position: { x: 240, y: 0 }, data: { type: 'objectselector', label: 'Object', selected: '-None-' } }
			]);
			s.flowEdges.set([]);
		});
		await A.page.locator('p[title="Node editor (N)"]').click();
		await A.page.waitForTimeout(1200);

		const hex = (rgb) => '#' + (rgb.match(/\d+/g) || []).slice(0, 3).map((n) => (+n).toString(16).padStart(2, '0')).join('');
		// 53 A2: the socket's fill and SHAPE are drawn by its ::before (the handle box is clear)
		const read = () =>
			A.page.evaluate(() => {
				const at = (sel) => {
					const el = document.querySelector(sel);
					if (!el) return null;
					const b = getComputedStyle(el, '::before');
					return { bg: b.backgroundColor, clip: b.clipPath, type: el.getAttribute('data-socket-type'), box: getComputedStyle(el).backgroundColor };
				};
				return {
					numberOut: at('[data-id="n1"] .svelte-flow__handle.socket-typed'),
					colorOut: at('[data-id="c1"] .svelte-flow__handle.socket-typed'),
					objectIn: at('[data-id="o1"] .svelte-flow__handle.socket-typed'),
					typed: document.querySelectorAll('.svelte-flow__handle.socket-typed').length
				};
			});
		const colors = await read();
		h.check(colors.typed >= 3, `sockets carry the typed class (${colors.typed})`);
		h.check(hex(colors.numberOut?.bg || '') === '#38bdf8', `number source is the number color (${hex(colors.numberOut?.bg || '')})`);
		h.check(hex(colors.colorOut?.bg || '') === '#fbbf24', `colorpicker source is the color color (${hex(colors.colorOut?.bg || '')})`);
		h.check(hex(colors.objectIn?.bg || '') === '#fb923c', `objectselector target is the effect color (${hex(colors.objectIn?.bg || '')})`);
		h.check(/rgba\(0, 0, 0, 0\)|transparent/.test(colors.numberOut?.box || ''), `the handle box itself is clear (${colors.numberOut?.box})`);
		// 53 A2: never colour alone — each type its own shape
		h.check(/^circle/.test(colors.numberOut?.clip || ''), `a number socket is a disc (${colors.numberOut?.clip})`);
		h.check(/^polygon/.test(colors.colorOut?.clip || '') && colors.colorOut?.clip !== colors.objectIn?.clip, `a color socket is a hexagon, unlike the effect star (${colors.colorOut?.clip} / ${colors.objectIn?.clip})`);
		h.check(colors.objectIn?.type === 'effect', `the target names its type (${colors.objectIn?.type})`);
		// light theme: the token hues change (the old pale yellow sat at 1.5:1 on a white card), shapes stay
		await A.page.evaluate(() => window.__tp.test.v1.themes.theme.set('light'));
		await A.page.waitForTimeout(200);
		const light = await read();
		h.check(hex(light.colorOut?.bg || '') === '#a16207', `light: the color socket takes the light token (${hex(light.colorOut?.bg || '')})`);
		h.check(light.colorOut?.clip === colors.colorOut?.clip, 'light: the shape is the same in every theme');
		await A.page.evaluate(() => window.__tp.test.v1.themes.theme.set('dark'));
		await A.page.waitForTimeout(200);

		// legend renders in the ⚙ panel (Graph view, no node selected)
		await A.page.evaluate(() => {
			const btn = document.querySelector('#flow-props-toggle');
			if (btn && !document.querySelector('#flow-props')) btn.click();
		});
		await A.page.waitForTimeout(300);
		const legend = await A.page.evaluate(() => document.querySelector('#socket-legend')?.textContent || '');
		h.check(/number/.test(legend) && /effect/.test(legend), 'the ⚙ panel shows the socket-type legend');
		const swatches = await A.page.evaluate(() => [...document.querySelectorAll('#socket-legend .socket-swatch')].map((e) => getComputedStyle(e).clipPath));
		h.check(swatches.length === 7 && new Set(swatches).size === 7, `53 A2: the legend shows seven distinct shapes (${new Set(swatches).size})`);
}
/** old suite flow-typed-sockets */
async function section_5(browser) {
	// Phase 165: typed flow sockets — a connection is allowed only between
	// compatible types (same, or a sane coercion); incompatible drags are rejected.
	// The pure type system is verified here; the drag-reject is wired via the
	// SvelteFlow isValidConnection prop (manual eyeball for the snap-back cue).

			const A = await h.setupPage(browser, 'A');

		const r = await A.page.evaluate(() => {
			const S = window.__tp.test.v1.flowSockets;
			return {
				// output / input typing
				numOut: S.outputType('number'),
				spinOut: S.outputType('spin'),
				mathAIn: S.inputType('math', 'a'),
				spinSpeedIn: S.inputType('spin', 'speed'),
				selEffectIn: S.inputType('objectselector', null),
				// canConnect: same-type + coercions
				sameNum: S.canConnect('number', 'number'),
				boolToNum: S.canConnect('boolean', 'number'),
				numToBool: S.canConnect('number', 'boolean'),
				numToVec: S.canConnect('number', 'vector3'),
				effectToEffect: S.canConnect('effect', 'effect'),
				// canConnect: rejected
				colorToNum: S.canConnect('color', 'number'),
				effectToNum: S.canConnect('effect', 'number'),
				numToEffect: S.canConnect('number', 'effect'),
				// isValidFlowConnection over a node fixture
				valid: (() => {
					const nodes = [
						{ id: 'n', type: 'number' }, { id: 't', type: 'toggle' }, { id: 'cp', type: 'colorpicker' },
						{ id: 's', type: 'spin' }, { id: 'sel', type: 'objectselector' }, { id: 'm', type: 'math' }
					];
					const v = (src, tgt, handle) => S.isValidFlowConnection({ source: src, target: tgt, targetHandle: handle }, nodes);
					return {
						numToMathA: v('n', 'm', 'a'), // number -> number  OK
						toggleToSpeed: v('t', 's', 'speed'), // boolean -> number  OK (coerce)
						colorToSpeed: v('cp', 's', 'speed'), // color -> number  REJECT
						spinToSel: v('s', 'sel', null), // effect -> effect  OK
						numToSel: v('n', 'sel', null), // number -> effect  REJECT
						selfLoop: v('m', 'm', 'a') // same node  REJECT
					};
				})()
			};
		});

		h.check(r.numOut === 'number' && r.spinOut === 'effect', 'output types: value = its type, anim = effect');
		h.check(r.mathAIn === 'number' && r.spinSpeedIn === 'number' && r.selEffectIn === 'effect', 'input types resolve per handle');
		h.check(r.sameNum && r.effectToEffect, 'same-type connections allowed');
		h.check(r.boolToNum && r.numToBool && r.numToVec, 'sane coercions allowed (bool<->num, num->vector)');
		h.check(!r.colorToNum && !r.effectToNum && !r.numToEffect, 'incompatible pairs rejected');
		h.check(r.valid.numToMathA && r.valid.toggleToSpeed && r.valid.spinToSel, 'valid graph connections accepted');
		h.check(!r.valid.colorToSpeed && !r.valid.numToSel && !r.valid.selfLoop, 'invalid graph connections rejected (+ no self-loop)');
}
const SECTIONS = [
	['flow-clock-origin', section_0],
	['flow-dock-toggle', section_1],
	['flow-impact-static', section_2],
	['flow-palette-touch', section_3],
	['flow-socket-colors', section_4],
	['flow-typed-sockets', section_5],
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
