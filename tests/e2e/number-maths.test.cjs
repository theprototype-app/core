// mac-number-maths (scene panel card G4) — MATHS IN NUMBER FIELDS, in the real Inspector.
// The shared numeric field (DragRow) reads `2*(3+1)` on Enter / blur through $lib/numberMaths:
//   §1  position X: type `2*(3+1)`, nothing applies while typing, Enter -> 8, ONE undo step,
//       one Ctrl+Z puts the old value back
//   §2  invalid maths (`2*(`) keeps the old value, shows "Not a number", records nothing
//   §3  `+=2` on one object adds to the value there; `1,5` is one and a half (live, as before)
//   §4  multi-selection: `*=2` on two lights' Intensity doubles EACH light's own number in one
//       undo step; a relative edit on a mixed field with no per-object path is refused
//   §5  touch: the field still asks for the numeric keypad (inputmode=decimal)
const h = require('./helpers.cjs');

const near = (/** @type {number} */ a, /** @type {number} */ b, eps = 1e-6) => Math.abs(a - b) <= eps;

/** @param {any} page */
async function installUndoCounter(page) {
	await page.evaluate(() => {
		const w = /** @type {any} */ (window);
		w.__nmSeen = new WeakSet();
		w.__nmNew = 0;
		w.__tp.test.v1.history.undoStack.subscribe((/** @type {any[]} */ stack) => {
			for (const e of stack)
				if (e && typeof e === 'object' && !w.__nmSeen.has(e)) {
					w.__nmSeen.add(e);
					w.__nmNew++;
				}
		});
	});
}
/** @param {any} page @returns {Promise<number>} */
const undoEntries = (page) => page.evaluate(() => /** @type {any} */ (window).__nmNew);
/** @param {any} page */
const blurAll = async (page) => {
	await page.evaluate(() => /** @type {any} */ (document.activeElement)?.blur?.());
	await page.waitForTimeout(60);
};
/** @param {any} page @param {string} root @param {number} index */
const field = (page, root, index) => page.locator(root + ' .dn-wrap').nth(index);
/** focus by a click that does not scrub, then type over the selected value
 * @param {any} page @param {string} root @param {number} index @param {string} text */
async function typeInto(page, root, index, text) {
	await blurAll(page);
	const input = field(page, root, index).locator('.dn-input');
	await input.evaluate((/** @type {any} */ el) => el.scrollIntoView({ block: 'center' }));
	await input.click();
	await page.waitForTimeout(120); // DragRow selects the whole value a frame after focus
	await page.keyboard.type(text, { delay: 30 });
}
/** @param {any} page @param {string} f @param {string} axis */
const xform = (page, f, axis) =>
	page.evaluate(({ f, axis }) => new Promise((r) => window.__tp.test.v1.selectedObject.subscribe((o) => r(o?.[f]?.[axis]))()), { f, axis });

h.run(async () => {
	const browser = await h.launch({ args: [...h.GPU_ARGS] });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1440, height: 900 } } });
	const page = A.page;
	await installUndoCounter(page);

	await page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create box'));
	await page.waitForTimeout(1500);
	await page.evaluate(async () => {
		const g = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
		const b = g.children.find((c) => c.name === 'Box') ?? g.children[g.children.length - 1];
		window.__tp.test.v1.objectActions.selectObject(b.uuid, true);
		b.position.set(0, 1, 0); // park it: a fresh /create box is dynamic
		b.updateMatrix();
	});
	await page.waitForTimeout(800);
	await page.locator('#inspector-position').waitFor({ state: 'visible', timeout: 10000 });
	await page.evaluate(() => window.__tp.test.v1.selectedObject.update((v) => v));
	await page.waitForTimeout(150);
	const posX = () => xform(page, 'position', 'x');

	// ---- §1 the brief's proof ---------------------------------------------------------------
	{
		const before = await posX();
		h.check(near(before, 0), `§1 (premise) position X starts at 0: ${before}`);
		const d0 = await undoEntries(page);
		await typeInto(page, '#inspector-position', 0, '2*(3+1)');
		await page.waitForTimeout(200);
		const typing = await posX();
		h.check(near(typing, before), `§1 nothing applies while the maths is being typed (X = ${typing}, not 2)`);
		await page.keyboard.press('Enter');
		await page.waitForTimeout(700); // the Inspector seals a transform gesture 500 ms after it
		const after = await posX();
		h.check(near(after, 8), `§1 Enter applies 2*(3+1) = 8 (X = ${after})`);
		const shown = await field(page, '#inspector-position', 0).locator('.dn-input').inputValue();
		h.check(Number(shown) === 8, `§1 the field shows the result: "${shown}"`);
		const steps = (await undoEntries(page)) - d0;
		h.check(steps === 1, `§1 the typed maths is ONE undo step (recorded ${steps})`);
		await page.keyboard.press('ControlOrMeta+z');
		await page.waitForTimeout(150);
		h.check(near(await posX(), before), `§1 one Ctrl+Z puts X back: ${await posX()}`);
		await page.keyboard.press('ControlOrMeta+y');
		await page.waitForTimeout(150);
		h.check(near(await posX(), 8), `§1 and redo brings 8 back: ${await posX()}`);
	}

	// ---- §2 invalid maths ---------------------------------------------------------------------
	{
		const before = await posX();
		const d0 = await undoEntries(page);
		await typeInto(page, '#inspector-position', 0, '2*(');
		await page.keyboard.press('Enter');
		await page.waitForTimeout(700);
		h.check(near(await posX(), before), `§2 "2*(" keeps the old value: ${await posX()} (was ${before})`);
		const wrap = field(page, '#inspector-position', 0);
		const hint = await wrap.locator('.dn-hint').textContent().catch(() => null);
		h.check(hint === 'Not a number', `§2 the field says why: "${hint}"`);
		const invalid = await wrap.locator('.dn-input').getAttribute('aria-invalid');
		h.check(invalid === 'true', `§2 and the input is aria-invalid (${invalid})`);
		const spoken = await page.locator('#a11y-live-assertive').textContent();
		h.check(spoken === 'Not a number', `§2 a screen reader hears it: "${spoken}"`);
		const steps = (await undoEntries(page)) - d0;
		h.check(steps === 0, `§2 a refused edit records nothing (${steps} new undo entries)`);
		// a half-typed number that turned into bad maths is taken back too
		await typeInto(page, '#inspector-position', 0, '3');
		await page.waitForTimeout(100);
		h.check(near(await posX(), 3), `§2 (premise) a plain 3 still applies live: ${await posX()}`);
		await page.keyboard.type('*x', { delay: 30 });
		await page.keyboard.press('Enter');
		await page.waitForTimeout(700);
		h.check(near(await posX(), before), `§2 "3*x" puts back the value from before the edit: ${await posX()} (was ${before})`);
		await page.waitForTimeout(2600);
		h.check((await wrap.locator('.dn-hint').count()) === 0, '§2 the hint goes away by itself');
	}

	// ---- §3 relative on one object, comma decimals ----------------------------------------------
	{
		const before = await posX();
		const d0 = await undoEntries(page);
		await typeInto(page, '#inspector-position', 0, '+=2');
		await page.keyboard.press('Enter');
		await page.waitForTimeout(700);
		h.check(near(await posX(), before + 2), `§3 "+=2" adds 2: ${before} -> ${await posX()}`);
		h.check((await undoEntries(page)) - d0 === 1, '§3 as one undo step');
		await typeInto(page, '#inspector-position', 1, '1,5');
		await page.waitForTimeout(150);
		h.check(near(await xform(page, 'position', 'y'), 1.5), `§3 "1,5" is 1.5, live: Y = ${await xform(page, 'position', 'y')}`);
		await page.keyboard.press('Enter');
		await page.waitForTimeout(700);
		await typeInto(page, '#inspector-rotation', 1, '45+45');
		await page.keyboard.press('Enter');
		await page.waitForTimeout(700);
		const ry = Number(await xform(page, 'rotation', 'y'));
		h.check(near(ry, Math.PI / 2, 1e-4), `§3 on a degrees field the maths is in degrees: 45+45 -> ${ry} rad`);
	}

	// ---- §4 multi-selection ---------------------------------------------------------------------
	{
		await page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/light point'));
		await page.waitForTimeout(1200);
		await page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/light point'));
		await page.waitForTimeout(1200);
		const ids = await page.evaluate(async () => {
			const g = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
			const lights = g.children.filter((c) => c.type === 'PointLight').slice(-2);
			lights[0].intensity = 1;
			lights[1].intensity = 3;
			return lights.map((l) => l.uuid);
		});
		await page.evaluate((ids) => window.__tp.test.v1.objectActions.applySelectionSet(ids, true), ids);
		await page.waitForTimeout(700);
		const count = await page.evaluate(() => new Promise((r) => window.__tp.test.v1.selectedObjects.subscribe((s) => r(s.length))()));
		h.check(count === 2, `§4 (premise) both lights are selected (${count})`);
		await page.locator('#inspector-intensity').waitFor({ state: 'visible', timeout: 10000 });
		const intensities = () =>
			page.evaluate((ids) => {
				let g;
				window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
				return ids.map((u) => g.getObjectByProperty('uuid', u)?.intensity);
			}, ids);
		const shown = await field(page, '#inspector-intensity', 0).locator('.dn-input').inputValue();
		h.check(shown === '—', `§4 (premise) two lights, intensities 1 and 3: the field shows a dash ("${shown}")`);
		const d0 = await undoEntries(page);
		await typeInto(page, '#inspector-intensity', 0, '*=2');
		await page.keyboard.press('Enter');
		await page.waitForTimeout(900); // the light rows seal 500 ms after the last change
		const [a, b] = await intensities();
		h.check(near(a, 2) && near(b, 6), `§4 "*=2" doubles EACH light: 1 -> ${a}, 3 -> ${b}`);
		const steps = (await undoEntries(page)) - d0;
		h.check(steps === 1, `§4 both lights in ONE undo step (recorded ${steps})`);
		await page.keyboard.press('ControlOrMeta+z');
		await page.waitForTimeout(200);
		const [ua, ub] = await intensities();
		h.check(near(ua, 1) && near(ub, 3), `§4 one Ctrl+Z puts both back: ${ua}, ${ub}`);
	}

	// ---- §4b two boxes: a material row applies per object; a row with no per-object path refuses
	{
		await page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create box'));
		await page.waitForTimeout(1200);
		await page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create box'));
		await page.waitForTimeout(1200);
		const ids = await page.evaluate(async () => {
			const g = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
			const boxes = g.children.filter((c) => c.isMesh && c.material?.type === 'MeshStandardMaterial').slice(-2);
			boxes[0].renderOrder = 1;
			boxes[1].renderOrder = 4;
			boxes[0].material.roughness = 0.2;
			boxes[1].material.roughness = 0.5;
			return boxes.map((b) => b.uuid);
		});
		h.check(ids.length === 2, `§4b (premise) two standard-material boxes (${ids.length})`);
		await page.evaluate((ids) => window.__tp.test.v1.objectActions.applySelectionSet(ids, true), ids);
		await page.waitForTimeout(800);
		/** @param {string} path a dotted property path read off each box */
		const readBoth = (path) =>
			page.evaluate(
				({ ids, path }) => {
					let g;
					window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
					return ids.map((u) => path.split('.').reduce((o, k) => o?.[k], g.getObjectByProperty('uuid', u)));
				},
				{ ids, path }
			);
		const roughRoot = '*:has(> input[type=range][aria-label="Roughness"])';
		await page.locator(roughRoot).first().waitFor({ state: 'visible', timeout: 10000 });
		const d0 = await undoEntries(page);
		await typeInto(page, roughRoot, 0, '+=0.25');
		await page.keyboard.press('Enter');
		await page.waitForTimeout(900);
		const [ra, rb] = await readBoth('material.roughness');
		h.check(near(ra, 0.45) && near(rb, 0.75), `§4b "+=0.25" on Roughness adds to EACH box: 0.2 -> ${ra}, 0.5 -> ${rb}`);
		const steps = (await undoEntries(page)) - d0;
		h.check(steps === 1, `§4b both boxes in ONE undo step (recorded ${steps})`);
		await typeInto(page, roughRoot, 0, '*=3');
		await page.keyboard.press('Enter');
		await page.waitForTimeout(900);
		const [ca, cb] = await readBoth('material.roughness');
		h.check(near(ca, 1) && near(cb, 1), `§4b the result goes through the row's max (1): ${ca}, ${cb}`);
		await page.keyboard.press('ControlOrMeta+z');
		await page.waitForTimeout(200);

		// render order has no per-object path: a relative edit on its MIXED field is refused
		const orderRoot = '*:has(> .dn-wrap > #inspector-render-order)';
		await page.locator('#inspector-render-order').waitFor({ state: 'visible', timeout: 10000 });
		const d1 = await undoEntries(page);
		await typeInto(page, orderRoot, 0, '+=1');
		await page.keyboard.press('Enter');
		await page.waitForTimeout(700);
		const o = await readBoth('renderOrder');
		h.check(o[0] === 1 && o[1] === 4, `§4b "+=1" on a mixed field with no per-object path changes nothing: ${o}`);
		const hint = await field(page, orderRoot, 0).locator('.dn-hint').textContent().catch(() => null);
		h.check(hint === 'Not on a mixed selection', `§4b and says why: "${hint}"`);
		h.check((await undoEntries(page)) - d1 === 0, '§4b and records nothing');
		// absolute maths on the same mixed field still sets the whole set, as a typed number does
		await typeInto(page, orderRoot, 0, '2*3');
		await page.keyboard.press('Enter');
		await page.waitForTimeout(800);
		const o2 = await readBoth('renderOrder');
		h.check(o2[0] === 6 && o2[1] === 6, `§4b "2*3" sets every member to 6, as typing 6 would: ${o2}`);
	}

	// ---- §5 the touch keypad --------------------------------------------------------------------
	{
		const modes = await page.evaluate(() => [...document.querySelectorAll('.dn-input')].map((el) => el.getAttribute('inputmode')));
		h.check(modes.length > 0 && modes.every((m) => m === 'decimal'), `§5 every number field asks for the numeric keypad (${modes.length} fields, inputmode=decimal)`);
	}

	await h.finish(browser);
});
