// 18-B: a floating window can never end up bigger than the screen.
//
// The trap this closes: the only way to resize is the bottom-right grip, so a
// window larger than the viewport puts its own grip off-screen and can never be
// shrunk again. Three defences, all checked here — the corner stops at the
// viewport edge while dragging, a size restored from localStorage is re-fitted
// on load, and a double-click on the grip resets the size outright.
const h = require('./helpers.cjs');
const path = require('path');
const { pathToFileURL } = require('url');

h.run(async () => {
	// ---- pure helpers first: the rules, without a browser ------------------
	// (windowSize.js is DOM-free and ESM, so it loads straight into node)
	const { clampWinSize, clampResize } = await import(
		pathToFileURL(path.join(__dirname, '..', '..', 'src', 'lib', 'windowSize.js')).href
	);
	// the viewport cap must WIN over the minimum — the old `Math.max(min, …)`
	// ordering is exactly what produced a window wider than the screen
	global.window = { innerWidth: 320, innerHeight: 480 };
	let fit = clampWinSize(720, 440, { minW: 420, minH: 280 });
	h.check(fit.w <= 320 && fit.h <= 480, `a 420px minimum cannot exceed a 320px viewport (${fit.w}x${fit.h})`);

	global.window = { innerWidth: 1200, innerHeight: 800 };
	fit = clampWinSize(720, 440, { minW: 420, minH: 280 });
	h.check(fit.w === 720 && fit.h === 440, `a size that already fits is untouched (${fit.w}x${fit.h})`);

	// the corner may not pass the viewport edge, so the grip stays grabbable
	fit = clampResize(2000, 2000, 400, 300, { minW: 280, minH: 240 });
	h.check(400 + fit.w <= 1200 && 300 + fit.h <= 800, `the corner stops at the edge (right=${400 + fit.w}, bottom=${300 + fit.h})`);

	// a window shoved partly off the LEFT may use the space it has, and a
	// negative anchor must not inflate the cap
	fit = clampResize(5000, 5000, -100, -50, { minW: 280, minH: 240 });
	h.check(fit.w <= 1192 && fit.h <= 792, `a negative anchor does not inflate the cap (${fit.w}x${fit.h})`);
	delete global.window;

	// ---- and now the real windows -------------------------------------------
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const viewport = await A.page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));

	// Seed every window's persisted size ENORMOUS, then reload: this is the
	// "saved on a bigger monitor" case, and the whole point is that it heals.
	await A.page.evaluate(() => {
		localStorage.setItem('explorerWinW', '5000');
		localStorage.setItem('explorerWinH', '4000');
		localStorage.setItem('uvWinW', '5000');
		localStorage.setItem('uvWinH', '4000');
		localStorage.setItem('animationWinW', '5000');
		localStorage.setItem('animationWinH', '4000');
		localStorage.setItem('flowWinW', '5000');
		localStorage.setItem('flowWinH', '4000');
		// the toolbox rides dragWindow's own record
		localStorage.setItem('win:meshToolbox', JSON.stringify({ left: 40, top: 90, w: 5000 }));
		localStorage.setItem('objectListRect', JSON.stringify({ left: 350, top: 100, width: 5000, height: 4000 }));
		// undock them so the floating sizes actually apply
		localStorage.setItem('explorerDocked', 'false');
		localStorage.setItem('uvDocked', 'false');
		localStorage.setItem('animationDocked', 'false');
		localStorage.setItem('flowDocked', 'false');
	});
	await h.freshReload(A);
	await A.page.waitForTimeout(2500);

	const sized = await A.page.evaluate(() => ({
		explorerW: parseInt(localStorage.getItem('explorerWinW') ?? '0'),
		flowW: parseInt(localStorage.getItem('flowWinW') ?? '0')
	}));
	// the stored value is only rewritten on the next save; what matters is the
	// RENDERED size, checked per window below
	void sized;

	/** open a window and measure what the user actually sees */
	async function measure(page, opener, selector) {
		await page.evaluate(opener);
		await page.waitForTimeout(900);
		return page.evaluate((sel) => {
			const el = document.querySelector(sel);
			if (!el) return null;
			const r = el.getBoundingClientRect();
			return { w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) };
		}, selector);
	}

	const windows = [
		['Explorer', () => window.__tp.test.v1.explorerClose.set(false), '#explorer-window'],
		['Node editor', () => window.__tp.test.v1.flowGraphClose.set(false), '#flow-window'],
		['UV editor', () => window.__tp.test.v1.uvEditorClose.set(false), '#uv-window'],
		['Animation', () => window.__tp.test.v1.animationClose.set(false), '#animation-window']
	];
	for (const [name, opener, sel] of windows) {
		const box = await measure(A.page, opener, sel);
		if (!box) {
			h.check(false, `${name}: window did not open (${sel})`);
			continue;
		}
		h.check(
			box.w <= viewport.w && box.h <= viewport.h,
			`${name} restores INSIDE the viewport (${box.w}x${box.h} in ${viewport.w}x${viewport.h})`
		);
		// and the grip is on-screen, which is the property that actually matters
		h.check(
			box.right <= viewport.w + 1 && box.bottom <= viewport.h + 1,
			`${name}'s resize grip is reachable (corner at ${box.right},${box.bottom})`
		);
	}

	// the object list: same story, its own hand-rolled rect
	const listBox = await measure(A.page, () => window.__tp.test.v1.objectListClose.set(false), '#object-list');
	if (listBox) {
		h.check(
			listBox.w <= viewport.w && listBox.h <= viewport.h,
			`object list restores INSIDE the viewport (${listBox.w}x${listBox.h})`
		);
		h.check(
			listBox.right <= viewport.w + 1 && listBox.bottom <= viewport.h + 1,
			`object list's grip is reachable (corner at ${listBox.right},${listBox.bottom})`
		);
	} else {
		h.check(false, 'premise: the object list is open for its rect checks (claude:9 S5: a real check, not a skip)');
	}

	// ---- the toolbox (dragWindow's own resizable path) ----------------------
	// close the editor windows first: on a small viewport they cover most of the
	// screen, and "another window is on top of this one" is normal windowing, not
	// the bug under test (an unreachable grip on an EMPTY desktop is)
	await A.page.evaluate(() => {
		const s = window.__tp?.test.v1;
		s.explorerClose.set(true);
		s.flowGraphClose.set(true);
		s.uvEditorClose.set(true);
		s.animationClose.set(true);
		s.objectListClose.set(true);
	});
	await A.page.waitForTimeout(500);
	await A.page.evaluate(async () => {
		const { commandsHandler, objectsGroup, objectActions, faceEdit } = window.__tp?.test.v1;
		commandsHandler.sceneCommand('/create box');
		await new Promise((r) => setTimeout(r, 700));
		let group = null;
		objectsGroup.subscribe((g) => (group = g))();
		const box = group.children[group.children.length - 1];
		objectActions.selectObject(box.uuid);
		faceEdit.enterFaceEdit(box.uuid);
	});
	await A.page.waitForTimeout(900);

	const toolbox = await A.page.evaluate(() => {
		const el = document.querySelector('#mesh-edit-popup');
		if (!el) return null;
		const r = el.getBoundingClientRect();
		return { w: Math.round(r.width), right: Math.round(r.right) };
	});
	h.check(!!toolbox, 'the mesh toolbox is open');
	if (toolbox)
		h.check(
			toolbox.w <= viewport.w && toolbox.right <= viewport.w + 1,
			`a 5000px persisted toolbox width is refitted (${toolbox.w}px, right edge ${toolbox.right})`
		);

	// Dragging the grip cannot take the corner off-screen — and, just as important,
	// the window must not JUMP. Park it well to the right first: capping at "the
	// viewport width" alone (the old rule) let it grow to the full width, and the
	// position clamp then yanked it back to the left edge under the user's cursor.
	// Bounding the size by the anchor limits the WIDTH instead, so it stays put.
	const dragged = await A.page.evaluate(async () => {
		const el = document.querySelector('#mesh-edit-popup');
		const grip = el?.querySelector('.dw-resize');
		if (!grip) return null;
		// move it with the REAL header drag — writing style.left directly would
		// desync dragWindow's own model and the check would prove nothing
		// 41 G6/G7: a window is placed at POINTER - GRAB (clientX/clientY), no longer by summing
		// movementX — a movementX-only drag (clientX 0) parked it on the LEFT edge (48 G1: the
		// "parked right" premise red since 42-int was this, not the clamp)
		const header = el.querySelector('.toolbox-header');
		const hr = header.getBoundingClientRect();
		const x0 = hr.left + 24;
		const y0 = hr.top + hr.height / 2;
		const drag = (type, x) =>
			header.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 2, button: 0, clientX: x, clientY: y0 }));
		drag('pointerdown', x0);
		for (let i = 1; i <= 22; i++) drag('pointermove', x0 + i * 40);
		drag('pointerup', x0 + 22 * 40);
		await new Promise((r) => setTimeout(r, 200));
		const parkedAt = Math.round(el.getBoundingClientRect().left);
		const send = (type, dx) =>
			grip.dispatchEvent(
				new PointerEvent(type, { bubbles: true, pointerId: 1, movementX: dx, movementY: 0 })
			);
		send('pointerdown', 0);
		for (let i = 0; i < 40; i++) send('pointermove', 200); // pull far past the edge
		send('pointerup', 0);
		await new Promise((r) => setTimeout(r, 200));
		const rect = el.getBoundingClientRect();
		return { parkedAt, w: Math.round(rect.width), left: Math.round(rect.left), right: Math.round(rect.right) };
	});
	h.check(!!dragged, 'the toolbox grip exists');
	if (dragged) {
		h.check(dragged.parkedAt >= 700, `premise: the window is parked right (left ${dragged.parkedAt})`);
		h.check(
			dragged.right <= viewport.w + 1,
			`dragging the grip 8000px right keeps the corner on-screen (right edge ${dragged.right} of ${viewport.w})`
		);
		h.check(
			Math.abs(dragged.left - dragged.parkedAt) <= 2,
			`and the window does not jump back to the left edge (${dragged.parkedAt} -> ${dragged.left})`
		);
	}

	// double-click the grip: back to the CSS default width, position kept
	const afterReset = await A.page.evaluate(async () => {
		const el = document.querySelector('#mesh-edit-popup');
		const before = el.getBoundingClientRect();
		el.querySelector('.dw-resize').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
		await new Promise((r) => setTimeout(r, 250));
		const after = el.getBoundingClientRect();
		let stored = null;
		try {
			stored = JSON.parse(localStorage.getItem('win:meshToolbox') ?? 'null');
		} catch {}
		return {
			widthBefore: Math.round(before.width),
			widthAfter: Math.round(after.width),
			leftBefore: Math.round(before.left),
			leftAfter: Math.round(after.left),
			storedW: stored?.w ?? null,
			inlineWidth: el.style.width
		};
	});
	h.check(
		afterReset.widthAfter < afterReset.widthBefore,
		`double-click shrinks the toolbox back (${afterReset.widthBefore} -> ${afterReset.widthAfter})`
	);
	h.check(afterReset.inlineWidth === '', 'the inline width is removed, so the CSS default wins again');
	h.check(afterReset.storedW === null || afterReset.storedW === undefined, 'the persisted size is dropped');
	h.check(
		Math.abs(afterReset.leftAfter - afterReset.leftBefore) <= 2,
		`the window stays where the user put it (${afterReset.leftBefore} -> ${afterReset.leftAfter})`
	);

	// ---- a shrinking viewport re-fits what is already open ------------------
	await A.page.setViewportSize({ width: 700, height: 560 });
	await A.page.waitForTimeout(900);
	const afterShrink = await A.page.evaluate(() => {
		const out = {};
		for (const [name, sel] of [
			['explorer', '#explorer-window'],
			['flow', '#flow-window'],
			['toolbox', '#mesh-edit-popup']
		]) {
			const el = document.querySelector(sel);
			if (!el) continue;
			const r = el.getBoundingClientRect();
			out[name] = { w: Math.round(r.width), h: Math.round(r.height) };
		}
		return out;
	});
	for (const [name, box] of Object.entries(afterShrink))
		h.check(box.w <= 700 && box.h <= 560, `${name} re-fits when the viewport shrinks (${box.w}x${box.h})`);

	// The toolbox is WIDTH-resizable only (dragWindow axis:'x') so its height hugs
	// its content — which is how its own grip ended up at y=830 on a 720px
	// viewport, off-screen and unreachable by a real mouse (this is what a user
	// hits as "I can't resize it back"). The body scrolls instead.
	const toolboxFit = await A.page.evaluate(() => {
		const el = document.querySelector('#mesh-edit-popup');
		const body = el?.querySelector('.toolbox-body');
		const grip = el?.querySelector('.dw-resize');
		if (!el || !body || !grip) return null;
		const r = el.getBoundingClientRect();
		const g = grip.getBoundingClientRect();
		return {
			bottom: Math.round(r.bottom),
			scrolls: body.scrollHeight > body.clientHeight,
			overflowY: getComputedStyle(body).overflowY,
			// the property that actually matters: can a real pointer reach the grip?
			atGrip: document.elementFromPoint(g.x + 8, g.y + 8)?.className ?? 'nothing'
		};
	});
	h.check(!!toolboxFit, 'the toolbox is still open for the height checks');
	if (toolboxFit) {
		h.check(toolboxFit.bottom <= 560 + 1, `the toolbox fits the viewport height (bottom ${toolboxFit.bottom} of 560)`);
		h.check(toolboxFit.overflowY === 'auto', `its body scrolls instead of overflowing (overflow-y: ${toolboxFit.overflowY})`);
		h.check(toolboxFit.scrolls, 'and it really is scrolling at this height (premise: the content is taller)');
		h.check(
			String(toolboxFit.atGrip).includes('dw-resize'),
			`a real pointer can reach the resize grip (elementFromPoint: ${toolboxFit.atGrip})`
		);
	}

	// ---- a window may not PAINT before it is positioned ---------------------
	// Reported: "the Mesh edit keys window appears top-left, then jumps to where
	// it was parked". dragWindow writes left/top as INLINE styles at action init
	// — before the first paint — but ToolboxWindow's root carried a reactive
	// `style` ATTRIBUTE, and svelte re-renders an attribute by re-setting the
	// WHOLE string, which wiped every inline property the action had written
	// (left, top, width, --dw-top). The sheet height is filled in by an effect
	// one tick after mount, so the wipe landed right after the positioning and
	// the window sat at 0,0 until the next observer re-applied it (measured: two
	// full frames, ~470ms in a headless run).
	//
	// The sampler must be installed BEFORE the window is opened: an earlier probe
	// read the rect after `click()` had already resolved and saw a clean window.
	await A.page.setViewportSize({ width: 1200, height: 800 });
	await A.page.waitForTimeout(400);

	const parkKeys = { left: 480, top: 180, w: 260 };
	const flash = await A.page.evaluate(async (parked) => {
		const open = () => document.querySelector('#mesh-keys-help');
		const close = () => document.querySelector('#mesh-keys-close');
		// park it somewhere unmistakable, then close it so the next open is a mount
		open()?.click();
		await new Promise((r) => setTimeout(r, 400));
		localStorage.setItem('win:meshKeysCheatsheet', JSON.stringify(parked));
		close()?.click();
		await new Promise((r) => setTimeout(r, 400));

		/** @type {any[]} */
		const frames = [];
		let stop = false;
		const read = () => {
			const el = document.querySelector('#mesh-keys-popover');
			if (!el) return null;
			const r = el.getBoundingClientRect();
			return { left: Math.round(r.left), top: Math.round(r.top), inline: !!el.style.left };
		};
		const tick = () => {
			// `pre` = the start of the frame, `post` = a microtask queued from it,
			// i.e. the last moment before this frame paints
			const entry = { pre: read(), post: /** @type {any} */ (null) };
			frames.push(entry);
			queueMicrotask(() => (entry.post = read()));
			if (!stop) requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
		await new Promise((r) => setTimeout(r, 80));
		open()?.click();
		await new Promise((r) => setTimeout(r, 900));
		stop = true;
		const live = frames.filter((f) => f.pre || f.post);
		return { first: live[0] ?? null, count: live.length, settled: live[live.length - 1]?.pre ?? null };
	}, parkKeys);

	h.check(!!flash.first && flash.count > 2, 'the keys window opened and was sampled per frame (premise)');
	if (flash.first) {
		// the FIRST frame the window exists on is already at its parked spot —
		// there is no frame at the unpositioned top-left corner
		h.check(
			flash.first.pre?.inline === true,
			'the window carries its inline position on the first frame it exists'
		);
		h.check(
			flash.first.pre?.left === parkKeys.left,
			`...at the parked left (${flash.first.pre?.left} of ${parkKeys.left}), never the 0,0 corner`
		);
		h.check(
			flash.first.pre?.left === flash.settled?.left && flash.first.pre?.top === flash.settled?.top,
			'...and it never moves afterwards (no jump)'
		);
	}

	// A REVEAL may clamp for visibility, but it must not rewrite the parked spot:
	// a window taller than the space under its top came back permanently moved up
	// and the original position was gone, even after the viewport grew again.
	// The park has to be a spot the clamp really MOVES, or the check cannot fail:
	// low enough that the window's own height pushes it past the bottom edge.
	const persisted = await A.page.evaluate(async () => {
		const el0 = document.querySelector('#mesh-keys-popover');
		const height = el0 ? Math.round(el0.getBoundingClientRect().height) : 0;
		document.querySelector('#mesh-keys-close')?.click();
		await new Promise((r) => setTimeout(r, 300));
		// deliberately too low to fit
		const low = { left: 480, top: window.innerHeight - Math.round(height / 3), w: 260 };
		localStorage.setItem('win:meshKeysCheatsheet', JSON.stringify(low));
		document.querySelector('#mesh-keys-help')?.click();
		await new Promise((r) => setTimeout(r, 600));
		const el = document.querySelector('#mesh-keys-popover');
		const r = el?.getBoundingClientRect();
		return {
			height,
			asked: low,
			stored: JSON.parse(localStorage.getItem('win:meshKeysCheatsheet') ?? 'null'),
			live: r ? { left: Math.round(r.left), top: Math.round(r.top) } : null
		};
	});
	h.check(
		!!persisted.live && persisted.live.top < persisted.asked.top,
		`the reveal clamps a too-low window into view (${persisted.asked.top} -> ${persisted.live?.top}) (premise)`
	);
	h.check(
		persisted.stored?.top === persisted.asked.top,
		`...but leaves the STORED position alone (stored ${persisted.stored?.top}, asked ${persisted.asked.top})`
	);

	await h.finish(browser);
});
