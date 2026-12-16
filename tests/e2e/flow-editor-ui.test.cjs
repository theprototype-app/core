// flow editor UI checks on one scene page: impact static, palette touch, typed sockets and socket colours.
// TEST-13 family suite: one browser launch for the sections below, each the body of an old suite (its check labels are unchanged).
// Run one section: E2E_SECTIONS=<old-suite-name,...> node tests/e2e/flow-editor-ui.test.cjs
const h = require('./helpers.cjs');
/** old suite flow-impact-static */
async function section_0(browser) {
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
async function section_1(browser) {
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
/** old suite flow-typed-sockets */
async function section_2(browser) {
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
/** old suite flow-socket-colors */
async function section_3(browser) {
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
const SECTIONS = [
	['flow-impact-static', section_0],
	['flow-palette-touch', section_1],
	['flow-typed-sockets', section_2],
	['flow-socket-colors', section_3],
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
