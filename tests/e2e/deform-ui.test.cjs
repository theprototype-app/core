// 111 deform-ui: Inspector > Deform, the control points on the gizmo, the People line. Each section is one part of
// the lane's row; every press is a real press on the section (or on the canvas), read back from the object's block.
//   section  Add deform, points per axis 2-5 (clamped, shape kept), Smooth, the six presets with amount and axis,
//            Reset, Remove; hidden on an object with no mesh; one undo step each
//   forms    Save form, rename (order and shape kept; refused in words), blend over seconds with an easing, delete
//   apply    Apply bakes the shape into the mesh and takes the lattice off (one undo step)
//   edit     Edit points: a click on a dot puts the gizmo on that point; styles B, C and D show MOVE handles only on
//            a point, whatever the tool (the object itself shows turn / resize handles: the counterfactual), and a
//            drag on one moves the point in one undo step
//   people   the People list and the section say when someone on an older version does not see deform changes;
//            Apply's refusal is shown in the section with what to do; a peer on this version is not counted
//   touch    BY EMULATION (hasTouch) at 353x681, 718x587 and 770x837: every dot and every handle on a control
//            point takes a finger 44 px across (a row per dot and per handle), a real tap beside a dot picks it, a
//            real finger drag beside the lift moves the point. A device's own measurements are 111-deform-devices'.
// ONLY=section,forms,... runs some. Run: e2e-slot --dev <tree> <port> -- node tests/e2e/deform-ui.test.cjs
const { h, watchConsole, tool, primitive, frames, lat, lookFrom, installPage } = require('./lib/lattice.cjs');

const only = (process.env.ONLY || '').split(',').filter(Boolean);
const want = (s) => !only.length || only.includes(s);
const short = (v, n = 220) => JSON.stringify(v ?? null).slice(0, n);
const APPLY_OLDER = 'Apply when everyone is on this version, or keep it as a live deform.';
const PRESETS = ['squash', 'stretch', 'bend', 'twist', 'taper', 'skew'];

/** the object's block and what is drawn @param {any} page @param {string} uuid */
const state = (page, uuid) =>
	page.evaluate((u) => {
		const s = window.__tp.test.v1;
		const o = window.__lx.obj(u);
		if (!o) return null;
		let hash = 0;
		o.traverse((m) => {
			if (!m.isMesh || m.userData?.isLatticeHelper) return;
			const a = m.geometry.attributes.position;
			for (let i = 0; i < a.count * 3; i++) hash = (Math.imul(hash, 31) + Math.round(a.array[i] * 1e3)) | 0;
		});
		const block = o.userData.lattice ? JSON.parse(JSON.stringify(o.userData.lattice)) : null;
		const box = window.__lx.drawnBox(u, !block || !s.latticeRuntime.latticePoseOf(o));
		const r = (v) => Math.round(v * 1e3) / 1e3;
		return { block, hash, top: r(box.max[1]), right: r(box.max[0]), box: [...box.min, ...box.max].map(r), blending: s.latticeRuntime.latticeBlending(o), moved: !!block && block.p.some((v) => v !== 0) };
	}, uuid);
const select = (page, uuid, inspector = true) => page.evaluate(([u, open]) => window.__tp.test.v1.objectActions.applySelectionSet(u ? [u] : [], open), [uuid, inspector]);
const mark = (page) => page.evaluate(() => window.__lx.undoMark());
const since = (page) => page.evaluate(() => window.__lx.undoSince());
const undo = (page) => page.evaluate(() => window.__tp.test.v1.history.undo());
const press = async (page, sel) => {
	const el = page.locator(sel).first();
	await el.scrollIntoViewIfNeeded({ timeout: 8000 });
	await el.click({ timeout: 8000 });
};
/** type a number into a DragRow and commit it */
const setRow = async (page, sel, value) => {
	const el = page.locator(sel);
	await el.scrollIntoViewIfNeeded({ timeout: 8000 });
	await el.fill(String(value));
	await el.press('Enter');
};
const text = (page, sel) => page.locator(sel).first().textContent({ timeout: 3000 }).then((t) => (t ?? '').trim()).catch(() => null);
/** amount and axis are the person's choices and stay from object to object: a section starts from the defaults */
const defaults = async (page) => {
	await setRow(page, '#deform-amount', 0.3);
	await press(page, '#deform-axis-y');
};
/** keep the object's vertices (snap), then how far they are from that copy (apart) */
const snap = (page, uuid) =>
	page.evaluate((u) => {
		const out = [];
		window.__lx.obj(u).traverse((m) => m.isMesh && !m.userData?.isLatticeHelper && out.push(Float32Array.from(m.geometry.attributes.position.array)));
		window.__snap = out;
	}, uuid);
const apart = (page, uuid) =>
	page.evaluate((u) => {
		let i = 0, max = 0, same = true;
		const sizes = [];
		window.__lx.obj(u).traverse((m) => {
			if (!m.isMesh || m.userData?.isLatticeHelper) return;
			const a = m.geometry.attributes.position.array, b = window.__snap[i++];
			sizes.push([b?.length ?? null, a.length, m.geometry.index ? m.geometry.index.count : 0]);
			if (!b || b.length !== a.length) return (same = false);
			for (let k = 0; k < a.length; k++) max = Math.max(max, Math.abs(a[k] - b[k]));
		});
		return { same: same && i === window.__snap.length, max, sizes };
	}, uuid);
const editing = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__lx.read(window.__tp.test.v1.latticeEdit.latticeEditing) ?? null)));

/** the gizmo on what it holds: the handles a person sees @param {any} page */
const gizmo = (page) =>
	page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const tc = window.__lx.read(s.TControls);
		const faces = await s.gizmoFaces;
		const f = tc?._face;
		const pool = f ? (f.b && !f.usesBox(tc.object) ? f.b : f) : null;
		return {
			onPoint: !!tc?.object?.userData?.isLatticeProxy,
			object: tc?.object?.uuid ?? null,
			style: tc?.gizmoStyle ?? null,
			face: f?.style ?? null,
			mode: tc?.mode ?? null,
			handles: pool ? faces.describeFace(pool).filter((x) => x.visible).map((x) => ({ kind: x.kind, mode: x.mode, axis: x.axis })) : []
		};
	});
const setStyle = (page, style) => page.evaluate(async (v) => (await window.__tp.test.v1.gizmoPrefs).gizmoStyle.set(v), style);
const handleAt = (page, kind, axis, along) =>
	page.evaluate(
		async ([k, a, al]) => {
			const s = window.__tp.test.v1;
			return (await s.gizmoFaces).handlePoint(window.__lx.read(s.TControls), k, a || undefined, al ?? 0.7);
		},
		[kind, axis ?? '', along ?? null]
	);
/**
 * every visible handle of the gizmo: its HIT REGION on screen (every px around the gizmo is asked "whose press is
 * this?"), as the longest run across and the longest run up-and-down, for a finger and for a mouse. A target is
 * 44 px when both are. @param {any} page
 */
const handleSpans = (page) =>
	page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const tc = window.__lx.read(s.TControls);
		const faces = await s.gizmoFaces;
		const f = tc._face;
		const pool = f.b && !f.usesBox(tc.object) ? f.b : f;
		tc.getHelper().updateMatrixWorld(true);
		const r = tc.domElement.getBoundingClientRect();
		const ndc = (x, y) => ({ x: ((x - r.left) / r.width) * 2 - 1, y: -((y - r.top) / r.height) * 2 + 1, button: 0 });
		const c = tc.object.getWorldPosition(new s.THREE.Vector3()).project(tc.camera);
		const cx = Math.round(r.left + ((c.x + 1) / 2) * r.width), cy = Math.round(r.top + ((1 - c.y) / 2) * r.height);
		const was = tc.pointerKind;
		const R = 150, N = 2 * R + 1;
		const scan = (kind) => {
			tc.pointerKind = kind;
			const grid = new Array(N * N);
			for (let j = 0; j < N; j++)
				for (let i = 0; i < N; i++) {
					tc.pointerHover(ndc(cx - R + i, cy - R + j));
					grid[j * N + i] = tc._hit ? tc._hit.kind + ':' + tc._hit.axis : '';
				}
			const out = {};
			const note = (id, key, run) => {
				const o = out[id] ?? (out[id] = { wide: 0, tall: 0, px: 0 });
				if (run > o[key]) o[key] = run;
			};
			for (let j = 0; j < N; j++)
				for (let i = 0, run = 0; i < N; i++) {
					const id = grid[j * N + i];
					run = id && i && grid[j * N + i - 1] === id ? run + 1 : 1;
					if (id) {
						note(id, 'wide', run);
						out[id].px++;
					}
				}
			for (let i = 0; i < N; i++)
				for (let j = 0, run = 0; j < N; j++) {
					const id = grid[j * N + i];
					run = id && j && grid[(j - 1) * N + i] === id ? run + 1 : 1;
					if (id) note(id, 'tall', run);
				}
			return out;
		};
		const touch = scan('touch'), mouse = scan('mouse');
		tc.pointerKind = was;
		tc.pointerHover(ndc(-5, -5));
		const none = { wide: 0, tall: 0, px: 0 };
		return faces.describeFace(pool).filter((x) => x.visible).map((hd) => {
			const id = hd.kind + ':' + hd.axis;
			return { id, touch: touch[id] ?? none, mouse: mouse[id] ?? none };
		});
	});
const dotAt = (page, index) => page.evaluate((i) => window.__tp.test.v1.latticeEdit.latticePointScreen(i), index);
/** is the canvas the top element at a client point (nothing of the app's chrome over it) */
const onCanvas = (page, x, y) => page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName === 'CANVAS', [x, y]);

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const bad = [];
	const desktop = { context: { viewport: { width: 1280, height: 720 } } };
	// a toast that comes and goes can sit over a row of the section; a suite that needs one (the approval card) lifts this
	const QUIET = '.tp-toast, #cinematic-hint, [id^="toast"] { visibility: hidden !important; }';
	const quiet = (page, on) =>
		page.evaluate(([css, on]) => {
			document.getElementById('deform-ui-quiet')?.remove();
			if (!on) return;
			const el = document.createElement('style');
			el.id = 'deform-ui-quiet';
			el.textContent = css;
			document.head.appendChild(el);
		}, [QUIET, on]);
	/** @type {any} */
	let A = null;
	const pageA = async () => {
		if (A) return A;
		A = await h.setupPage(browser, 'A', desktop);
		watchConsole(A.page, bad);
		await quiet(A.page, true);
		await installPage(A.page);
		return A;
	};
	const clear = async (page) => {
		await page.evaluate(() => {
			const s = window.__tp.test.v1;
			s.latticeEdit.stopLatticeEdit();
			s.objectActions.applySelectionSet([]);
			const uuids = window.__lx.read(s.objectsGroup).children.map((c) => c.uuid);
			if (uuids.length) s.objectActions.deleteObjectsByUuid(uuids);
		});
		await frames(page, 4);
	};

	// =============================================================================================================
	if (want('section')) {
		console.log('== section: add, points per axis, smooth, presets with amount and axis, reset, remove');
		const { page } = await pageA();
		const ball = await primitive(page, { primitive: 'Sphere', name: 'Ball', position: [0, 1, 0] });
		const made = await tool(page, 'create_objects', { objects: [{ kind: 'group', name: 'Nothing in it' }] });
		const empty = made?.created?.[0]?.uuid;
		await select(page, ball);
		await page.waitForSelector('#deform-start', { timeout: 30000 }).catch(() => {});
		h.check(await page.locator('#deform-start').isVisible().catch(() => false), 's.1 the Inspector of a sphere shows Deform with "Add deform"');
		const plain = await state(page, ball);
		await select(page, empty);
		await page.waitForSelector('#deform-start', { state: 'detached', timeout: 15000 }).catch(() => {});
		h.check(!!empty && (await page.locator('#deform-section').count()) === 0, 's.2 an object with no mesh has no Deform section');
		await select(page, ball);
		await page.waitForSelector('#deform-start', { timeout: 15000 }).catch(() => {});

		await mark(page);
		await press(page, '#deform-start');
		await h.eventually(() => state(page, ball), (s) => !!s?.block, 's.3 premise: Add deform wrote a block', 8000);
		let st = await state(page, ball);
		h.check(JSON.stringify(st.block?.n) === '[3,3,3]' && st.block.p.length === 81 && !st.moved && st.block.mode === 'tri' && (await since(page)) === 1, `s.3 Add deform = a lattice of 3 x 3 x 3 points at rest, one undo step (${short(st.block?.n)}, ${await since(page)} step)`);
		h.check((await page.locator('#deform-n-x').inputValue().catch(() => '')) === '3' && (await page.locator('#deform-reset').isDisabled()), 's.4 the section shows the counts, and Reset is off while nothing is moved');

		// points per axis: 2 to 5, clamped
		await mark(page);
		await setRow(page, '#deform-n-x', 5);
		await h.eventually(() => state(page, ball), (s) => s?.block?.n?.[0] === 5, 's.5 premise: Points X = 5', 8000);
		st = await state(page, ball);
		h.check(JSON.stringify(st.block.n) === '[5,3,3]' && st.block.p.length === 135 && (await since(page)) === 1, `s.5 Points X 5: ${short(st.block.n)}, ${st.block.p.length / 3} points, one undo step`);
		await setRow(page, '#deform-n-x', 9);
		await frames(page, 4);
		st = await state(page, ball);
		h.check(JSON.stringify(st.block.n) === '[5,3,3]' && (await page.locator('#deform-n-x').inputValue()) === '5', `s.6 9 is held at 5 (${short(st.block.n)}, the row reads ${await page.locator('#deform-n-x').inputValue()})`);
		await setRow(page, '#deform-n-x', 1);
		await setRow(page, '#deform-n-y', 4);
		await setRow(page, '#deform-n-z', 2);
		await h.eventually(() => state(page, ball), (s) => JSON.stringify(s?.block?.n) === '[2,4,2]', 's.7 1 is held at 2; Y and Z take their own counts: [2,4,2]', 8000);

		// the shape is kept across a count change (skew is straight along the axis, so a resample keeps it exactly)
		await setRow(page, '#deform-n-y', 3);
		await press(page, '#deform-preset-skew');
		await h.eventually(() => state(page, ball), (s) => !!s?.moved, 's.8 premise: skewed', 8000);
		const skewed = await state(page, ball);
		await setRow(page, '#deform-n-y', 5);
		await h.eventually(() => state(page, ball), (s) => s?.block?.n?.[1] === 5, 's.8 premise: Points Y = 5', 8000);
		st = await state(page, ball);
		const drift = Math.max(...st.box.map((v, i) => Math.abs(v - skewed.box[i])));
		const fromPlain = Math.max(...skewed.box.map((v, i) => Math.abs(v - plain.box[i])));
		h.check(drift < 0.02 && fromPlain > 0.15 && st.moved, `s.8 more points keep the shape: the drawn box moved ${drift.toFixed(3)} m (the skew itself moved it ${fromPlain.toFixed(3)} m)`);
		await setRow(page, '#deform-n-x', 3);
		await setRow(page, '#deform-n-y', 3);
		await setRow(page, '#deform-n-z', 3);

		// smooth
		await press(page, '#deform-smooth');
		await h.eventually(() => state(page, ball), (s) => s?.block?.mode === 'bez', 's.9 Smooth on: one curve through the points (mode bez)', 8000);
		h.check((await page.locator('#deform-smooth').getAttribute('aria-pressed')) === 'true', 's.9 and the switch shows it');
		await press(page, '#deform-smooth');
		await h.eventually(() => state(page, ball), (s) => s?.block?.mode === 'tri', 's.10 Smooth off: straight between neighbours (mode tri)', 8000);

		// the six presets: each is the core's preset with the section's amount and axis
		const want6 = (which, amount, axis) =>
			page.evaluate(([u, which, amount, axis]) => {
				const s = window.__tp.test.v1;
				const have = s.latticeCore.normalizeLattice(window.__lx.obj(u).userData.lattice);
				return Array.from(s.latticeCore.presetOffsets(have, which, amount, axis), (v) => Math.round(v * 1e5) / 1e5);
			}, [ball, which, amount, axis]);
		const same = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 2e-5);
		const seen = new Set();
		for (const which of PRESETS) {
			const expected = await want6(which, 0.3, 'y');
			await mark(page);
			await press(page, '#deform-preset-' + which);
			await h.eventually(() => state(page, ball), (s) => !!s && same(s.block.p, expected), `s.11 ${which}: premise, the block holds it`, 8000).catch(() => {});
			st = await state(page, ball);
			seen.add(JSON.stringify(st.block.p));
			h.check(same(st.block.p, expected) && st.moved && (await since(page)) === 1 && (await page.locator('#deform-preset-' + which).getAttribute('aria-pressed')) === 'true', `s.11 ${which}: the points are the core's ${which} at 0.3 along Y, one undo step, the chip is lit (top ${st.top} m, right ${st.right} m)`);
		}
		h.check(seen.size === 6, `s.12 six presets, six shapes (${seen.size})`);
		await press(page, '#deform-preset-squash');
		await h.eventually(() => state(page, ball), (s) => !!s && s.top < plain.top - 0.2, 's.13 premise: squashed', 8000);
		const sq3 = await state(page, ball);
		await setRow(page, '#deform-amount', 0.6);
		const e6 = await want6('squash', 0.6, 'y');
		await h.eventually(() => state(page, ball), (s) => !!s && same(s.block.p, e6) && s.top < sq3.top - 0.2, `s.13 Amount 0.6 re-shapes with the preset last pressed: flatter still (it was ${sq3.top} m)`, 8000);
		await press(page, '#deform-axis-x');
		const e6x = await want6('squash', 0.6, 'x');
		await h.eventually(() => state(page, ball), (s) => !!s && same(s.block.p, e6x) && s.right < plain.right - 0.2 && s.top > sq3.top, `s.14 Axis X re-shapes along X: narrower, no longer flat (plain right ${plain.right} m)`, 8000);

		// reset
		const shaped = await state(page, ball);
		h.check(!(await page.locator('#deform-reset').isDisabled()), 's.15 Reset is on once a point is moved');
		await mark(page);
		await press(page, '#deform-reset');
		await h.eventually(() => state(page, ball), (s) => !!s?.block && !s.moved && !s.blending && s.top === plain.top, 's.16 Reset: every point back, the ball is drawn as it was', 8000);
		h.check((await since(page)) === 1 && (await page.locator('#deform-reset').isDisabled()), `s.17 one undo step, and Reset is off again (${await since(page)})`);
		await undo(page);
		await h.eventually(() => state(page, ball), (s) => !!s && same(s.block.p, shaped.block.p), 's.18 Undo brings the shape back', 8000);

		// remove
		await mark(page);
		await press(page, '#deform-remove');
		await h.eventually(() => state(page, ball), (s) => !!s && s.block === null && s.top === plain.top, 's.19 Remove: the lattice is gone, the ball is drawn plain', 8000);
		st = await state(page, ball);
		h.check(st.hash === plain.hash && (await since(page)) === 1 && (await page.locator('#deform-start').isVisible().catch(() => false)), 's.20 the mesh was never edited (same vertices), one undo step, "Add deform" is back');

		// from one object to the next: the lit chip and a refusal were about the object before; amount and axis stay
		const other = await primitive(page, { primitive: 'Box', name: 'Other', position: [4, 0.5, 0] });
		await lat(page, 'latticeActions', 'addLattice', other, { n: [2, 2, 2] });
		await select(page, ball);
		await page.waitForSelector('#deform-start', { timeout: 15000 }).catch(() => {});
		await press(page, '#deform-start');
		await page.waitForSelector('#deform-preset-twist', { timeout: 15000 }).catch(() => {});
		await press(page, '#deform-preset-twist');
		await page.locator('#deform-form-name').fill('!!!');
		await press(page, '#deform-form-save');
		await page.waitForSelector('#deform-note', { timeout: 5000 }).catch(() => {});
		const lit = () => page.locator('#deform-presets [aria-pressed="true"]').count();
		h.check((await lit()) === 1 && (await page.locator('#deform-note').count()) === 1, 's.21 premise: on the ball a chip is lit and a refusal is shown');
		await select(page, other);
		await h.eventually(() => page.locator('#deform-n-x').inputValue().catch(() => ''), (v) => v === '2', 's.22 premise: the section shows the other object (2 points along X)', 10000);
		h.check((await lit()) === 0 && (await page.locator('#deform-note').count()) === 0 && (await page.locator('#deform-form-name').inputValue()) === '', 's.22 on another object no chip is lit, no refusal is shown, the name field is empty');
		h.check(parseFloat(await page.locator('#deform-amount').inputValue()) === 0.6 && (await page.locator('#deform-axis-x').getAttribute('aria-checked')) === 'true', `s.23 amount and axis are the person's choices and stay (${await page.locator('#deform-amount').inputValue()}, X)`);
		await clear(page);
	}

	// =============================================================================================================
	if (want('forms')) {
		console.log('== forms: save, rename, blend over seconds with an easing, delete');
		const { page } = await pageA();
		const ball = await primitive(page, { primitive: 'Sphere', name: 'Jelly', position: [0, 1, 0] });
		await select(page, ball);
		await page.waitForSelector('#deform-start', { timeout: 30000 }).catch(() => {});
		await press(page, '#deform-start');
		await page.waitForSelector('#deform-preset-squash', { timeout: 15000 }).catch(() => {});
		const keys = async () => Object.keys((await state(page, ball))?.block?.forms ?? {});
		const listed = () => page.locator('#deform-forms li').evaluateAll((els) => els.map((e) => e.getAttribute('data-form')));
		await defaults(page);
		await press(page, '#deform-preset-squash');
		await h.eventually(() => state(page, ball), (s) => !!s?.moved, 'f.1 premise: squashed', 8000);
		const flat = await state(page, ball);
		h.check(await page.locator('#deform-form-save').isDisabled(), 'f.1 Save form is off until the shape has a name');
		await page.locator('#deform-form-name').fill('Flat!');
		await mark(page);
		await press(page, '#deform-form-save');
		await h.eventually(keys, (k) => k.join() === 'flat', 'f.2 Save form: the shape is kept as "flat" (the name is tidied)', 8000);
		let st = await state(page, ball);
		h.check(st.block.form === 'flat' && (await since(page)) === 1 && (await page.locator('#deform-form-name').inputValue()) === '' && (await page.locator('[data-form-blend="flat"]').getAttribute('aria-pressed')) === 'true', 'f.3 one undo step, the field is empty again, the list shows "flat" as the form the object is in');
		await press(page, '#deform-preset-stretch');
		await h.eventually(() => state(page, ball), (s) => !!s && s.top > flat.top + 0.5, 'f.4 premise: stretched', 8000);
		const tall = await state(page, ball);
		await page.locator('#deform-form-name').fill('tall');
		await page.locator('#deform-form-name').press('Enter');
		await h.eventually(keys, (k) => k.join() === 'flat,tall', 'f.4 a second form, saved with Enter: flat, tall', 8000);
		h.check((await listed()).join() === 'rest,flat,tall', `f.5 the list: rest first, then the forms in the order they were saved (${(await listed()).join()})`);
		await page.locator('#deform-form-name').fill('!!!');
		await press(page, '#deform-form-save');
		await page.waitForSelector('#deform-note', { timeout: 5000 }).catch(() => {});
		h.check(/^A form needs a short name/.test((await text(page, '#deform-note')) ?? '') && (await keys()).join() === 'flat,tall', `f.6 a name with no letter or digit is refused in words: "${await text(page, '#deform-note')}"`);
		await page.locator('#deform-form-name').fill('');

		// rename
		const flatShape = JSON.stringify((await state(page, ball)).block.forms.flat);
		await press(page, '[data-form-rename="flat"]');
		await page.waitForSelector('#deform-rename-input', { timeout: 5000 }).catch(() => {});
		h.check((await page.locator('#deform-rename-input').inputValue().catch(() => null)) === 'flat', 'f.7 the pencil opens the name for editing, holding the old name');
		await mark(page);
		await page.locator('#deform-rename-input').fill('Pancake');
		await page.locator('#deform-rename-input').press('Enter');
		await h.eventually(keys, (k) => k.join() === 'pancake,tall', 'f.8 rename: the form keeps its place in the list (pancake, tall)', 8000);
		st = await state(page, ball);
		h.check(JSON.stringify(st.block.forms.pancake) === flatShape && (await since(page)) === 1 && (await listed()).join() === 'rest,pancake,tall' && (await page.locator('#deform-rename-input').count()) === 0, 'f.9 the same shape under the new name, one undo step, the field is closed');
		await press(page, '[data-form-rename="pancake"]');
		await page.locator('#deform-rename-input').fill('tall');
		await page.locator('#deform-rename-input').press('Enter');
		await page.waitForSelector('#deform-note', { timeout: 5000 }).catch(() => {});
		h.check((await text(page, '#deform-note')) === 'There is already a form called "tall".' && (await keys()).join() === 'pancake,tall', `f.10 a taken name is refused in the section: "${await text(page, '#deform-note')}"`);
		await press(page, '[data-form-rename="pancake"]');
		await page.locator('#deform-rename-input').fill('never');
		await page.locator('#deform-rename-input').press('Escape');
		await frames(page, 3);
		h.check((await keys()).join() === 'pancake,tall' && (await page.locator('#deform-rename-input').count()) === 0, 'f.11 Escape leaves the name as it was');

		// blend: seconds and easing
		await setRow(page, '#deform-seconds', 1.5);
		await press(page, '#deform-ease');
		await page.getByRole('option', { name: 'out', exact: true }).click({ timeout: 5000 }).catch((e) => console.log('  (no "out" option: ' + String(e.message).slice(0, 80) + ')'));
		await frames(page, 3);
		h.check((await page.locator('[data-form-blend="pancake"]').getAttribute('title')) === 'Blend to "pancake" over 1.5 s (out)', `f.12 the list says what a press will do: ${await page.locator('[data-form-blend="pancake"]').getAttribute('title')}`);
		await page.evaluate((u) => {
			const s = window.__tp.test.v1;
			const pc = window.__lx.read(s.peers);
			window.__sent = [];
			const send = pc.send.bind(pc);
			pc.send = (m) => {
				if (m?.type === 'objectParameters') window.__sent.push(JSON.parse(JSON.stringify(m)));
				return send(m);
			};
			// the drawn top, frame by frame, from the frame the blend starts
			const o = window.__lx.obj(u);
			const tops = [];
			let t0 = 0;
			const begun = performance.now();
			window.__blend = new Promise((done) => {
				const step = () => {
					const now = performance.now();
					if (!t0 && s.latticeRuntime.latticeBlending(o)) t0 = now;
					if (t0) tops.push([Math.round(now - t0), window.__lx.drawnBox(u).max[1], s.latticeRuntime.latticeBlending(o)]);
					if (now - begun < 6000 && !(t0 && now - t0 > 2400)) requestAnimationFrame(step);
					else done(tops);
				};
				requestAnimationFrame(step);
			});
		}, ball);
		const before = await state(page, ball);
		await mark(page);
		await press(page, '[data-form-blend="pancake"]');
		const tops = await page.evaluate(() => window.__blend);
		st = await state(page, ball);
		const sent = await page.evaluate(() => window.__sent.filter((m) => m.parameter === 'latticeForm'));
		h.check(st.block.form === 'pancake' && JSON.stringify(st.block.p) === flatShape && (await since(page)) === 1, 'f.13 a press on a form: the object is in "pancake" (its points are the form\'s), one undo step');
		h.check(sent.length === 1 && sent[0].name === 'pancake' && sent[0].seconds === 1.5 && sent[0].ease === 'out', `f.14 peers are told the form, the seconds and the easing in one message: ${short(sent.map((m) => ({ name: m.name, seconds: m.seconds, ease: m.ease })))}`);
		const range = before.top - flat.top;
		const prog = tops.map(([t, top, on]) => [t, (before.top - top) / range, on]);
		const between = prog.filter(([, p]) => p > 0.05 && p < 0.95);
		const arrived = prog.find(([, p]) => p > 0.995);
		h.check(range > 0.5 && between.length >= 2 && !!arrived && arrived[0] > 900 && arrived[0] < 2300 && Math.abs(st.top - flat.top) < 0.005 && !st.blending, `f.15 the shape TRAVELS for about 1.5 s (${between.length} frames on the way, there after ${arrived?.[0]} ms) and ends on the form (top ${st.top} m, "flat" was ${flat.top} m)`);
		// easing "out" is fast first: on the way, every frame is ahead of an even pace
		const mid = prog.filter(([t]) => t > 250 && t < 1150);
		h.check(mid.length >= 2 && mid.every(([t, p]) => p > t / 1500 + 0.04), `f.16 easing "out": ahead of an even pace all the way (${short(mid.slice(0, 4).map(([t, p]) => [t, +p.toFixed(2)]))})`);
		await undo(page);
		await h.eventually(() => state(page, ball), (s) => s?.block?.form === 'tall' && Math.abs(s.top - tall.top) < 0.005, 'f.17 Undo: back in "tall"', 8000);
		await setRow(page, '#deform-seconds', 0);
		await press(page, '[data-form-blend="rest"]');
		await frames(page, 3);
		st = await state(page, ball);
		h.check(!st.moved && !st.blending && (await keys()).join() === 'pancake,tall', 'f.18 0 seconds = at once: "rest" puts every point back, the forms stay');

		// delete
		await mark(page);
		await press(page, '[data-form-delete="tall"]');
		await h.eventually(keys, (k) => k.join() === 'pancake', 'f.19 the bin deletes that form', 8000);
		h.check((await since(page)) === 1 && (await listed()).join() === 'rest,pancake' && (await page.locator('[data-form-rename="rest"], [data-form-delete="rest"]').count()) === 0, 'f.20 one undo step; "rest" has no pencil and no bin');
		await clear(page);
	}

	// =============================================================================================================
	if (want('apply')) {
		console.log('== apply: the shape goes into the mesh');
		const { page } = await pageA();
		const ball = await primitive(page, { primitive: 'Sphere', name: 'Dough', position: [0, 1, 0] });
		await select(page, ball);
		await page.waitForSelector('#deform-start', { timeout: 30000 }).catch(() => {});
		const plain = await state(page, ball);
		await snap(page, ball);
		await press(page, '#deform-start');
		await page.waitForSelector('#deform-preset-squash', { timeout: 15000 }).catch(() => {});
		await defaults(page);
		await press(page, '#deform-preset-squash');
		await h.eventually(() => state(page, ball), (s) => !!s && s.top < plain.top - 0.2, 'a.1 premise: squashed', 8000);
		const squashed = await state(page, ball);
		h.check(squashed.hash === plain.hash, 'a.1 until Apply the mesh is untouched (the lattice bends what is drawn)');
		await mark(page);
		await press(page, '#deform-apply');
		await h.eventually(() => state(page, ball), (s) => !!s && s.block === null && s.hash !== plain.hash && Math.abs(s.top - squashed.top) < 0.02, `a.2 Apply: the lattice is gone and the MESH holds the squash (top ${squashed.top} m)`, 15000);
		h.check((await since(page)) === 1 && (await page.locator('#deform-note').count()) === 0, `a.3 one undo step, nothing refused (${await since(page)})`);
		await page.waitForSelector('#deform-start', { timeout: 8000 }).catch(() => {});
		h.check(await page.locator('#deform-start').isVisible().catch(() => false), 'a.4 the section offers "Add deform" again');
		await undo(page);
		await h.eventually(() => state(page, ball), (s) => !!s?.block && Math.abs(s.top - squashed.top) < 0.005, 'a.5 Undo: the lattice is back and the ball is drawn squashed as before', 15000);
		// (a mesh edit's undo restores the triangles it kept, not the primitive's shared vertices: the SHAPE is compared)
		const under = await page.evaluate((u) => window.__lx.drawnBox(u, true), ball);
		const off = Math.max(...[...under.min, ...under.max].map((v, i) => Math.abs(v - plain.box[i])));
		const back = await apart(page, ball);
		h.check(off < 1e-4, `a.6 and the mesh under it is the plain ball again (its own box is ${off.toExponential(1)} m off; floats before / now / index ${JSON.stringify(back.sizes)})`);
		await clear(page);
	}

	// =============================================================================================================
	if (want('edit')) {
		console.log('== edit: control points on the gizmo, move handles only (styles B, C, D)');
		const { page } = await pageA();
		const ball = await primitive(page, { primitive: 'Sphere', name: 'Clay', position: [0, 1, 0] });
		await lat(page, 'latticeActions', 'addLattice', ball, { n: [2, 2, 2] });
		await select(page, ball);
		await lookFrom(page, [4, 3.5, 6], [0, 1, 0]);
		await page.waitForSelector('#deform-edit', { timeout: 30000 }).catch(() => {});
		await press(page, '#deform-edit');
		await h.eventually(() => editing(page), (e) => e?.uuid === ball && e.index === -1, 'e.1 Edit points opens the cage, no point picked yet', 8000);
		h.check((await text(page, '#deform-edit')) === 'Done' && (await text(page, '#deform-edit-hint')) === 'Tap or click a dot to move that point.' && (await page.evaluate(() => !!window.__lx.read(window.__tp.test.v1.globalScene).getObjectByName('lattice-edit-helper'))), 'e.2 the button reads Done, the hint says what to do, the cage is in the scene');
		const POINT = 7; // the corner toward the camera, on top
		for (const style of ['B', 'C', 'D']) {
			await page.evaluate(() => window.__tp.test.v1.latticeEdit.stopLatticeEdit());
			await setStyle(page, style);
			await select(page, ball);
			await page.evaluate(() => window.__lx.read(window.__tp.test.v1.TControls).setMode('translate'));
			await h.eventually(() => gizmo(page), (g) => g.face === style && g.object === ball && g.handles.length > 0, `e.${style}.0 premise: style ${style} on the ball`, 15000);
			const whole = await gizmo(page);
			const others = [...new Set(whole.handles.filter((x) => x.mode !== 'translate').map((x) => x.kind + ':' + x.mode))];
			h.check(others.length > 0, `e.${style}.1 counterfactual: on the OBJECT style ${style} shows turn / resize handles (${others.join(', ')})`);
			await page.evaluate((u) => window.__tp.test.v1.latticeEdit.startLatticeEdit(u), ball);
			await frames(page, 4);
			const dot = await dotAt(page, POINT);
			h.check(!!dot && (await onCanvas(page, dot.x, dot.y)), `e.${style}.2 premise: point ${POINT}'s dot is on the open canvas (${short(dot && [Math.round(dot.x), Math.round(dot.y)])})`);
			// in the box style the object's corner handle sits ON this dot (a fresh lattice's corners are the box's corners)
			await page.mouse.move(dot.x, dot.y);
			await page.waitForTimeout(250);
			const under = await page.evaluate(() => window.__lx.read(window.__tp.test.v1.TControls).axis ?? null);
			if (style === 'D') h.check(!!under, `e.D.2 premise: the mouse over that dot is ON one of the object's own handles (axis ${under})`);
			await page.mouse.click(dot.x, dot.y);
			await h.eventually(() => editing(page), (e) => e?.index === POINT, `e.${style}.3 a click on the dot picks point ${POINT}` + (under ? ', though one of the object\'s handles is under it' : ''), 8000);
			await h.eventually(() => gizmo(page), (g) => g.onPoint && g.face === style && g.handles.length > 0, `e.${style}.3 premise: the gizmo stands on the point`, 15000);
			const sel = await page.evaluate(() => window.__lx.read(window.__tp.test.v1.selectedObjects));
			h.check(sel.length === 1 && sel[0] === ball && (await text(page, '#deform-edit-hint')) === `Point ${POINT}: drag the gizmo to move it.`, `e.${style}.4 the ball stays selected (the click was the dot's) and the hint names the point`);
			const rows = [];
			for (const toolMode of ['translate', 'rotate', 'scale']) {
				await page.evaluate((m) => window.__lx.read(window.__tp.test.v1.TControls).setMode(m), toolMode);
				await frames(page, 6);
				const g = await gizmo(page);
				rows.push({ tool: toolMode, handles: g.handles.map((x) => x.kind + (x.axis ? ' ' + x.axis : '') + ':' + x.mode) });
			}
			h.check(rows.every((r) => r.handles.length > 0 && r.handles.every((x) => x.endsWith(':translate'))) && new Set(rows.map((r) => r.handles.join())).size === 1, `e.${style}.5 on a control point every tool shows the MOVE handles and nothing else: ${rows[0].handles.join(', ')} (${rows.map((r) => r.tool + ' ' + r.handles.length).join(', ')})`);
			// drag the up handle (the Scale tool is still armed: the handle moves the point all the same)
			const up = style === 'C' ? await handleAt(page, 'lift') : await handleAt(page, 'arrows', 'Y');
			const p0 = (await state(page, ball)).block.p.slice(POINT * 3, POINT * 3 + 3);
			await mark(page);
			if (up) {
				await page.mouse.move(up.x, up.y);
				await page.waitForTimeout(80);
				await page.mouse.down();
				await page.mouse.move(up.x, up.y - 20, { steps: 4 });
				await page.mouse.move(up.x, up.y - 70, { steps: 8 });
				await page.waitForTimeout(100);
				await page.mouse.up();
			}
			await h.eventually(() => state(page, ball), (s) => !!s && s.block.p[POINT * 3 + 1] > 0.1, `e.${style}.6 premise: the drag moved the point up`, 8000).catch(() => {});
			const st = await state(page, ball);
			const p1 = st.block.p.slice(POINT * 3, POINT * 3 + 3);
			const restStill = st.block.p.every((v, i) => (i >= POINT * 3 && i < POINT * 3 + 3) || v === 0);
			h.check(!!up && p1[1] - p0[1] > 0.1 && Math.abs(p1[0] - p0[0]) < 0.02 && Math.abs(p1[2] - p0[2]) < 0.02 && restStill && (await since(page)) === 1, `e.${style}.6 a drag on the up handle lifts THAT point (${short(p0)} -> ${short(p1)}), the others stay, one undo step (${await since(page)})`);
			await undo(page);
			await h.eventually(() => state(page, ball), (s) => !!s && !s.moved, `e.${style}.7 Undo puts the point back`, 8000);
		}
		await press(page, '#deform-edit');
		await h.eventually(() => editing(page), (e) => e === null, 'e.8 Done closes the cage', 8000);
		h.check((await text(page, '#deform-edit')) === 'Edit points' && (await page.evaluate(() => !window.__lx.read(window.__tp.test.v1.globalScene).getObjectByName('lattice-edit-helper'))), 'e.9 the button reads Edit points again and the cage is out of the scene');
		await setStyle(page, 'A');
		await clear(page);
	}

	// =============================================================================================================
	if (want('people')) {
		console.log('== people: someone on an older version');
		const { page } = await pageA();
		const ball = await primitive(page, { primitive: 'Sphere', name: 'Shared', position: [0, 1, 0] });
		await lat(page, 'latticeActions', 'addLattice', ball, { n: [2, 2, 2] });
		await lat(page, 'latticeActions', 'presetLattice', ball, 'squash', 0.4, 'y');
		await select(page, ball);
		await page.waitForSelector('#deform-apply', { timeout: 30000 }).catch(() => {});
		/** the People list's deform line (the list is opened through its store: a toast can sit over the trigger) */
		const line = async () => {
			await page.evaluate(() => window.__tp.test.v1.peersPanelOpen.set(true));
			await page.waitForSelector('#peers-popover', { timeout: 5000 }).catch(() => {});
			await frames(page, 3);
			const n = await page.locator('#peers-older-deform').count();
			return n ? await text(page, '#peers-older-deform') : null;
		};
		const B = await h.setupPage(browser, 'B', desktop);
		await quiet(page, false); // the approval card is a toast
		await h.connect(B, A);
		await h.eventually(() => page.evaluate((id) => window.__lx.read(window.__tp.test.v1.peers).peerCaps.get(id)?.lat ?? null, B.id), (v) => !!v, 'p.1 premise: A holds B\'s `lat` capability', 30000);
		h.check((await line()) === null && (await page.locator('#deform-older').count()) === 0, 'p.1 a peer on this version: no line in People, none in the section');
		// E dials as a build without the lattice does: the same caps without `lat`
		const E = await h.setupPage(browser, 'E', { ...desktop, storage: { debugCapsOff: 'lat' } });
		await h.connect(E, A);
		await quiet(page, true);
		await h.eventually(() => lat(page, 'latticeActions', 'latticeOlderPeers'), (ids) => Array.isArray(ids) && ids.length === 1 && ids[0] === E.id, 'p.2 premise: one linked peer without the lattice', 30000);
		await h.eventually(line, (t) => t === '1 person here uses an older version, so they do not see deform changes', 'p.2 People says: "1 person here uses an older version, so they do not see deform changes"', 10000);
		await page.keyboard.press('Escape').catch(() => {});
		await page.evaluate(() => window.__tp.test.v1.peersPanelOpen.set(false));
		await select(page, ball);
		await page.waitForSelector('#deform-older', { timeout: 8000 }).catch(() => {});
		h.check((await text(page, '#deform-older')) === 'Someone in this session uses an older version: they do not see deform changes, and Apply waits until everyone is on this version.', `p.3 the section says it too: "${await text(page, '#deform-older')}"`);
		const before = await state(page, ball);
		await mark(page);
		await press(page, '#deform-apply');
		await page.waitForSelector('#deform-note', { timeout: 8000 }).catch(() => {});
		const note = (await text(page, '#deform-note')) ?? '';
		const st = await state(page, ball);
		h.check(/older version/.test(note) && note.endsWith(' ' + APPLY_OLDER) && JSON.stringify(st.block) === JSON.stringify(before.block) && st.hash === before.hash && (await since(page)) === 0, `p.4 Apply is refused IN THE SECTION with what to do, and nothing changed: "${note}"`);
		// the line is about deform: no lattice in the scene, no line (the older peer is still linked)
		await lat(page, 'latticeActions', 'removeLattice', ball);
		await h.eventually(line, (t) => t === null, 'p.5 counterfactual: with no deformation in the scene the line is gone (the peer is still here)', 10000);
		h.check((await lat(page, 'latticeActions', 'latticeOlderPeers')).length === 1, 'p.5 premise: the older peer is still linked');
		await undo(page);
		await h.eventually(line, (t) => /^1 person here uses an older version/.test(t ?? ''), 'p.6 and back with the lattice (Undo)', 10000);
		await h.closePeer(E);
		await h.eventually(() => lat(page, 'latticeActions', 'latticeOlderPeers'), (ids) => Array.isArray(ids) && ids.length === 0, 'p.7 premise: that peer has left', 60000);
		await h.eventually(line, (t) => t === null, 'p.7 once they leave, the line goes', 10000);
		await page.evaluate(() => window.__tp.test.v1.peersPanelOpen.set(false));
		await select(page, ball);
		await page.waitForSelector('#deform-apply', { timeout: 8000 }).catch(() => {});
		await press(page, '#deform-apply');
		await h.eventually(() => state(page, ball), (s) => !!s && s.block === null && s.hash !== before.hash, 'p.8 and Apply goes through', 15000);
		for (const [P, n] of [[A, 'A'], [B, 'B']]) {
			const errs = h.pageErrors(P);
			h.check(errs.length === 0, `p.9 no page error on ${n}` + (errs.length ? ': ' + String(errs[0]).slice(0, 300) : ''));
		}
		await h.closePeer(B);
		await clear(page);
	}

	// =============================================================================================================
	if (want('touch')) {
		console.log('== touch: 44 px for every dot and every handle on a control point (emulated phones)');
		if (A) {
			await h.closePeer(A);
			A = null;
		}
		for (const [w, hh] of [[353, 681], [718, 587], [770, 837]]) {
			const tag = `t.${w}x${hh}`;
			// the touch puck (C) is a Settings choice in 1.95 (the default is all in one, B, on every device): chosen here, not the suites' A
			const P = await h.setupPage(browser, 'T' + w, { context: { viewport: { width: w, height: hh }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 }, storage: { gizmoStyle: 'C' } });
			const page = P.page;
			watchConsole(page, bad);
			await quiet(page, true);
			await installPage(page);
			const cdp = await page.context().newCDPSession(page);
			const finger = {
				tap: async (x, y) => {
					await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
					await page.waitForTimeout(50);
					await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
					await page.waitForTimeout(150);
				},
				drag: async (x, y, dx, dy, steps = 10) => {
					await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
					await page.waitForTimeout(60);
					for (let i = 1; i <= steps; i++) {
						await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (dx * i) / steps, y: y + (dy * i) / steps, id: 1 }] });
						await page.waitForTimeout(30);
					}
					await page.waitForTimeout(80);
					await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
					await page.waitForTimeout(250);
				}
			};
			const ball = await primitive(page, { primitive: 'Sphere', name: 'Thumb', position: [0, 1, 0] });
			await lat(page, 'latticeActions', 'addLattice', ball, { n: [2, 2, 2] });
			await select(page, ball, false);
			await page.evaluate((u) => window.__tp.test.v1.latticeEdit.startLatticeEdit(u), ball);
			// frame the cage: as close as keeps all 8 dots clear of the bars (room above for the lift arrow)
			const framed = await page.evaluate(async () => {
				const s = window.__tp.test.v1;
				const cam = window.__lx.read(s.globalCamera);
				const dir = new s.THREE.Vector3(1, 0.8, 2).normalize();
				const W = innerWidth, H = innerHeight;
				let out = null;
				for (let d = 5; d <= 40 && !out; d += 0.5) {
					cam.position.set(dir.x * d, 1 + dir.y * d, dir.z * d);
					cam.lookAt(0, 1, 0);
					cam.updateMatrixWorld(true);
					const pts = [];
					for (let i = 0; i < 8; i++) pts.push(s.latticeEdit.latticePointScreen(i));
					if (pts.every((p) => p && p.depth < 1 && p.x > 34 && p.x < W - 34 && p.y > 200 && p.y < H - 140)) out = { d, pts: pts.map((p) => [p.x, p.y]) };
				}
				if (out)
					s.orbitControls?.subscribe?.((oc) => {
						if (oc?.target) {
							oc.target.set(0, 1, 0);
							oc.update?.();
						}
					})();
				return out;
			});
			await frames(page, 6);
			let apart = Infinity;
			const dots = [];
			for (let i = 0; i < 8; i++) dots.push(await dotAt(page, i));
			for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) apart = Math.min(apart, Math.hypot(dots[i].x - dots[j].x, dots[i].y - dots[j].y));
			h.check(!!framed && apart >= 46, `${tag}.0 premise: the 8 dots of a 2 x 2 x 2 cage are on screen, the nearest two ${apart.toFixed(0)} px apart (camera ${framed?.d} m away)`);

			// --- a row per dot: how far from its centre a finger still takes it, four ways
			const reach = await page.evaluate(() => {
				const E = window.__tp.test.v1.latticeEdit;
				const out = [];
				for (let i = 0; i < 8; i++) {
					const c = E.latticePointScreen(i);
					const far = (kind) => {
						let least = Infinity;
						for (const [ux, uy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
							let d = 0;
							while (d < 60 && E.latticeDotAt(c.x + ux * (d + 0.25), c.y + uy * (d + 0.25), kind) === i) d += 0.25;
							least = Math.min(least, d);
						}
						return least;
					};
					out.push({ i, touch: far('touch'), mouse: far('mouse'), centre: E.latticeDotAt(c.x, c.y, 'touch') });
				}
				return { out, radius: [E.DOT_HIT_TOUCH, E.DOT_HIT_MOUSE] };
			});
			for (const r of reach.out)
				h.check(r.centre === r.i && r.touch >= 21.75 && r.mouse <= 10 && r.mouse >= 9, `${tag}.dot${r.i} a finger takes dot ${r.i} up to ${r.touch} px from its centre every way = a ${Math.round(r.touch * 2 + 0.5)} px target (a mouse: ${r.mouse} px)`);

			// --- a real tap, 16 px beside a dot (a mouse-sized target would miss it)
			const order = [7, 6, 3, 2, 5, 4, 1, 0];
			let pick = -1;
			for (const i of order) if (pick < 0 && (await onCanvas(page, dots[i].x + 16, dots[i].y)) && (await onCanvas(page, dots[i].x, dots[i].y - 70))) pick = i;
			h.check(pick >= 0, `${tag}.tap premise: a dot with open canvas around it (dot ${pick})`);
			if (pick >= 0) await finger.tap(dots[pick].x + 16, dots[pick].y);
			await h.eventually(() => editing(page), (e) => e?.index === pick, `${tag}.tap a finger 16 px beside dot ${pick} picks that point`, 8000).catch(() => {});
			await h.eventually(() => gizmo(page), (g) => g.onPoint && g.handles.length > 0, `${tag}.tap premise: the gizmo stands on the point`, 15000).catch(() => {});
			const g = await gizmo(page);
			h.check(g.face === 'C' && g.handles.length > 0 && g.handles.every((x) => x.mode === 'translate'), `${tag}.face on a finger the point wears the puck face (C, chosen in Settings: 1.95 has no automatic style), move handles only: ${g.handles.map((x) => x.kind + ' ' + x.axis).join(', ')}`);

			// --- a row per handle: its hit region for a finger, across and up-and-down
			const spans = await handleSpans(page);
			const size = (o) => o.wide + ' x ' + o.tall + ' px';
			for (const sp of spans) h.check(sp.touch.wide >= 44 && sp.touch.tall >= 44, `${tag}.handle ${sp.id}: a finger's target is ${size(sp.touch)} (a mouse's: ${size(sp.mouse)})`);
			const lift = spans.find((x) => x.id.startsWith('lift'));
			h.check(spans.length >= 2 && !!lift && lift.mouse.wide < 44 && lift.touch.wide - lift.mouse.wide >= 20, `${tag}.cf counterfactual: with a mouse's reach the lift is ${lift?.mouse.wide} px across, under 44: the finger's reach is what the handle rows measure`);

			// --- a real finger drag that starts BESIDE the lift arrow (past a mouse's reach) lifts the point
			const start = await page.evaluate(async () => {
				const s = window.__tp.test.v1;
				const tc = window.__lx.read(s.TControls);
				const faces = await s.gizmoFaces;
				const p = faces.handlePoint(tc, 'lift', undefined, 0.5);
				if (!p) return null;
				const score = (dx) => faces.pickScores(tc, p.x + dx, p.y).find((x) => x.kind === 'lift')?.score ?? Infinity;
				for (const sign of [1, -1]) for (let dx = 0; dx <= 60; dx++) if (score(sign * dx) >= 12) return { x: p.x + sign * dx, y: p.y, past: score(sign * dx) };
				return null;
			});
			const clearAt = !!start && (await onCanvas(page, start.x, start.y)) && (await onCanvas(page, start.x, start.y - 70));
			h.check(clearAt && start.past >= 12 && start.past <= 20, `${tag}.drag premise: a start ${start?.past} px past the lift's edge (a mouse reaches 7), on open canvas`);
			const p0 = (await state(page, ball)).block.p.slice(pick * 3, pick * 3 + 3);
			await mark(page);
			if (clearAt) await finger.drag(start.x, start.y, 0, -70);
			await h.eventually(() => state(page, ball), (s) => !!s && s.block.p[pick * 3 + 1] - p0[1] > 0.05, `${tag}.drag premise: the point went up`, 8000).catch(() => {});
			const st = await state(page, ball);
			const p1 = st.block.p.slice(pick * 3, pick * 3 + 3);
			// 1.95: the gizmo knows the pointer kind from its own presses (no app-wide store), so it is read after the drag
			const kind = await page.evaluate(() => window.__lx.read(window.__tp.test.v1.TControls).pointerKind);
			h.check(kind === 'touch', `${tag}.drag the gizmo took that press as a finger's (${kind})`);
			const e = await editing(page);
			h.check(p1[1] - p0[1] > 0.05 && Math.abs(p1[0] - p0[0]) < 0.02 && Math.abs(p1[2] - p0[2]) < 0.02 && e?.index === pick && (await since(page)) === 1, `${tag}.drag a finger dragging up from beside the lift lifts point ${pick} (${short(p0)} -> ${short(p1)}): still that point, one undo step (${await since(page)})`);
			// the same disc on the OBJECT keeps the gizmo's own reach (counted in the disc's plane): seen this low it is
			// under 44 px, which is what a control point's disc would be without its rule
			await page.evaluate(() => window.__tp.test.v1.latticeEdit.stopLatticeEdit());
			await select(page, ball, false);
			await h.eventually(() => gizmo(page), (g) => !g.onPoint && g.object === ball && g.face === 'C' && g.handles.some((x) => x.kind === 'disc'), `${tag}.cf2 premise: the puck on the ball itself`, 15000);
			const whole = (await handleSpans(page)).find((x) => x.id.startsWith('disc'));
			const onPoint = spans.find((x) => x.id.startsWith('disc'));
			h.check(!!whole && whole.touch.px > 0 && whole.touch.tall < 44 && !!onPoint && onPoint.touch.tall >= whole.touch.tall + 10, `${tag}.cf2 counterfactual: the OBJECT's own disc, same view, is ${whole && size(whole.touch)} for a finger, under 44 px one way (a control point's: ${onPoint && size(onPoint.touch)})`);
			const errs = h.pageErrors(P);
			h.check(errs.length === 0, `${tag}.err no page error` + (errs.length ? ': ' + String(errs[0]).slice(0, 300) : ''));
			await h.closePeer(P);
		}
	}

	if (A) {
		const errs = h.pageErrors(A);
		h.check(errs.length === 0, 'no page error on the desktop page' + (errs.length ? ': ' + String(errs[0]).slice(0, 300) : ''));
	}
	h.check(bad.length === 0, 'console: no shader or program error in the whole run (' + bad.length + (bad[0] ? ': ' + bad[0].slice(0, 300) : '') + ')');
	await h.finish(browser);
});
