// Roadmap 107b L1 — LAYOUTS AND DOCKING for `show` (inside show's lazy chunk: showTool.js imports it statically).
// What 1.85.0 shipped stays in showTool / panels.js (one panel moved, a docked panel maximized, a panel's own panes,
// the dock and sidebars shown or hidden, layout apply / save). This module is the rest of the scout row:
//
//   arrange   several moves in one call: {name, to} · {name, close} · {split: [a, b], ratio} · {unsplit} ·
//             {group: [a, b, ...]} · {ungroup} · {size: {dock, left, right}}. All or nothing, ONE Back step.
//   layout    list (reads) · delete (Back puts it back) · apply asks first over unsaved Code tabs ·
//             fullscreen (the person's own button: a browser needs their click)
//   panel     maximize a FLOATING window (its Size > Full, or the dock's Maximize for an editor with no sizes) ·
//             popout (the person's own button) · Inspector / Configure Scene section + filter + collapse
//
// THE BEFORE-RECORD: every layout change keeps uiLayouts.captureLayout (never stored) and Back applies it with
// applyLayoutRecord — what Windows > Layouts does — so Back restores the exact layout: dock tabs, splits, sides,
// widths, groups, window sizes. Nothing here sends a message: layout is this device's (scout inv-A 7.3).

import { get } from 'svelte/store';
import { isLocked } from '../../stores/sceneStore';
import { armActions } from '../askArm.js';

/** at most this many steps in one arrange */
export const ARRANGE_MAX = 12;
const TO = ['dock', 'left', 'right', 'floating'];

/**
 * @typedef {{by: string, fail: (msg: string, extra?: any) => any, line: (text: string) => void,
 *   push: (label: string, undo: () => Promise<string> | string) => void, inVR: () => boolean}} Ctx
 */

/** @param {number} frames */
const frames = async (frames) => (await import('./panels.js')).waitFrames(frames);

/** why a layout change cannot happen now beyond show's own checks (Play, dialog, spectating), or null @param {Ctx} ctx */
export async function layoutNotNow(ctx) {
	if (ctx.inVR()) return { error: 'the person is in a VR headset: their windows are not on a screen there. Layout changes wait until they take it off', extra: { refused: true, vr: true } };
	const [{ windowDragActive }, { bodyDragActive }] = await Promise.all([import('../windowGrip'), import('../windowBodyDrag')]);
	if (windowDragActive() || bodyDragActive()) return { error: 'the person is dragging a window: show waits until they let go (try again in a moment)', extra: { busy: true, retryAfter: 3 } };
	const { layoutLocked } = await import('../windowPrefs');
	if (get(layoutLocked)) return { error: 'the person locked the layout (Windows > Lock layout): moving panels and applying a layout wait until they unlock it', extra: { refused: true, locked: true } };
	return null;
}

/** the record Back applies, plus what it does not carry (focus mode, a minimized dock) */
async function beforeRecord() {
	const [L, b, fm] = await Promise.all([import('../uiLayouts'), import('../bottomDock'), import('../focusMode')]);
	return { rec: L.captureLayout('before'), active: get(L.activeLayoutId), min: get(b.dockMinimized), focus: get(fm.focusMode) };
}

/** @param {Awaited<ReturnType<typeof beforeRecord>>} before */
async function putBack(before) {
	const [L, b, fm] = await Promise.all([import('../uiLayouts'), import('../bottomDock'), import('../focusMode')]);
	if (get(fm.focusMode)) fm.exitFocus();
	const ok = await L.applyLayoutRecord(before.rec);
	L.activeLayoutId.set(before.active);
	b.dockMinimized.set(before.min);
	if (before.focus) fm.enterFocus(before.focus);
	return ok;
}

// ---------------------------------------------------------------- arrange

/**
 * Read one step into a plan entry (nothing changes yet). @param {any} s @param {any} core panelsCore
 * @returns {{error: string} | {kind: string, ids: string[], to?: string, ratio?: number, size?: any}}
 */
export function planStep(s, core) {
	if (!s || typeof s !== 'object' || Array.isArray(s)) return { error: 'each move is an object: {name, to} · {name, close: true} · {split: [a, b]} · {unsplit: a} · {group: [a, b]} · {ungroup: a} · {size: {dock, left, right}}' };
	/** @param {any} n @returns {{error: string} | {id: string}} */
	const idOf = (n) => {
		const name = String(n ?? '');
		if (core.blockedOf(name)) return { error: '"' + name.slice(0, 60) + '" is not something show opens (' + core.blockedReason(name) + ')' };
		const id = core.panelOf(name);
		// 2.0 EDIT-07: a dialog opens and closes (show {action: "panel"}); it has no place in a layout
		if (id && core.PANEL_BY_ID[id]?.via === 'dialog') return { error: '"' + name.slice(0, 60) + '" is a dialog over the app: show {action: "panel"} opens and closes it, and it is not part of a layout' };
		return id ? { id } : { error: 'no panel "' + name.slice(0, 60) + '". The panels are ' + core.validNames().slice(0, -3).join(', ') };
	};
	/** @param {any} list @param {number} min @returns {{error: string} | {ids: string[]}} */
	const many = (list, min) => {
		if (!Array.isArray(list) || list.length < min) return { error: 'name at least ' + min + ' panels' };
		/** @type {string[]} */
		const ids = [];
		for (const n of list) {
			const r = idOf(n);
			if ('error' in r) return r;
			if (!ids.includes(r.id)) ids.push(r.id);
		}
		return ids.length < min ? { error: 'name ' + min + ' different panels' } : { ids };
	};
	if (s.size !== undefined) {
		const z = s.size;
		if (!z || typeof z !== 'object') return { error: 'size: {dock: px height, left: px width, right: px width}' };
		const size = /** @type {Record<string, number>} */ ({});
		for (const k of ['dock', 'left', 'right']) {
			if (z[k] === undefined) continue;
			const n = Number(z[k]);
			if (!Number.isFinite(n) || n <= 0) return { error: 'size.' + k + ': a number of pixels' };
			size[k] = n;
		}
		if (!Object.keys(size).length) return { error: 'size: name dock, left or right' };
		return { kind: 'size', ids: [], size };
	}
	if (s.split !== undefined) {
		const r = many(s.split, 2);
		if ('error' in r) return r;
		if (r.ids.length !== 2) return { error: 'split: exactly two panels, [left half, right half]' };
		const ratio = s.ratio === undefined ? 0.5 : Number(s.ratio);
		if (!Number.isFinite(ratio) || ratio < 0.15 || ratio > 0.85) return { error: 'ratio: the left half\'s share, 0.15 to 0.85' };
		return { kind: 'split', ids: r.ids, ratio };
	}
	if (s.group !== undefined) {
		const r = many(s.group, 2);
		return 'error' in r ? r : { kind: 'group', ids: r.ids };
	}
	for (const kind of ['unsplit', 'ungroup']) {
		if (s[kind] === undefined) continue;
		const r = idOf(s[kind]);
		return 'error' in r ? r : { kind, ids: [r.id] };
	}
	const r = idOf(s.name ?? s.panel);
	if ('error' in r) return r;
	if (s.close === true) return { kind: 'close', ids: [r.id] };
	const to = String(s.to ?? '');
	if (!TO.includes(to)) return { error: 'to: dock, left, right or floating (or close: true)' };
	return { kind: 'move', ids: [r.id], to };
}

/** one step, through the app's own seams @param {any} step @param {any} core @param {any} P panels.js @param {boolean} phone */
async function runStep(step, core, P, phone) {
	const defs = step.ids.map((/** @type {string} */ id) => core.PANEL_BY_ID[id]);
	const ensureOpen = async (/** @type {any} */ p) => {
		if ((await P.readPanel(p.id))?.open) return;
		await P.openPanel(p);
		await frames(3);
	};
	if (phone && step.kind !== 'close' && !(step.kind === 'move' && step.to === 'dock'))
		return { error: 'on a phone the panels live in the bottom sheet: only open (to: "dock") and close work here; splits, sidebars, groups and sizes are for a wider screen' };
	if (step.kind === 'close') {
		if (!(await P.readPanel(defs[0].id))?.open) return { done: 'closed ' + defs[0].title };
		const unsaved = await P.unsavedFiles(defs[0]);
		await P.closePanel(defs[0]);
		// 1.92.1 (3): a window that asked "Save changes?" and stayed open was not closed
		if ((await P.readPanel(defs[0].id))?.open)
			return {
				error: defs[0].title + ' is still open' + (unsaved.length ? ': unsaved changes (' + unsaved.slice(0, 5).join(', ') + '); the person was asked "Save changes?"' : ''),
				...(unsaved.length ? { blocked: 'unsaved', files: unsaved.slice(0, 20) } : {})
			};
		return { done: 'closed ' + defs[0].title };
	}
	if (step.kind === 'move') {
		const p = defs[0];
		await ensureOpen(p);
		if (phone) return { done: 'opened ' + p.title };
		const r = await P.movePanel(p, step.to);
		if ('error' in r) return r;
		await frames(2);
		return { done: p.title + ' to ' + (step.to === 'floating' ? 'a floating window' : step.to === 'dock' ? 'the dock' : 'the ' + step.to + ' sidebar') };
	}
	if (step.kind === 'size') {
		const b = await import('../bottomDock');
		const sb = await import('../sidebars');
		const set = [];
		if (step.size.dock !== undefined) {
			const h = b.clampDockHeight(step.size.dock);
			b.dockHeight.set(h);
			set.push('dock ' + h + ' px high');
		}
		for (const side of /** @type {const} */ (['left', 'right'])) {
			if (step.size[side] === undefined) continue;
			sb.setSidebarWidth(side, step.size[side]);
			set.push(side + ' sidebar ' + get(sb.sidebarWidth)[side] + ' px wide');
		}
		return { done: set.join(', ') };
	}
	if (step.kind === 'split' || step.kind === 'unsplit') {
		const b = await import('../bottomDock');
		for (const p of defs) if (!b.DOCK_KEYS.includes(p.key)) return { error: p.title + ' cannot be a dock tab, so it cannot be half of a split' };
		if (step.kind === 'unsplit') {
			b.unsplitDock(defs[0].key);
			return { done: 'ended the split' };
		}
		for (const p of defs) {
			await ensureOpen(p);
			if ((await P.readPanel(p.id))?.where !== 'dock') {
				const r = await P.movePanel(p, 'dock');
				if ('error' in r) return r;
				await frames(2);
			}
		}
		if (!b.splitDock(defs[0].key, defs[1].key, step.ratio)) return { error: 'the dock could not split ' + defs[0].title + ' and ' + defs[1].title };
		b.setSplitRatio(defs[0].key, step.ratio);
		await frames(2);
		return { done: 'split the dock: ' + defs[0].title + ' | ' + defs[1].title };
	}
	const wt = await import('../windowTabs');
	if (step.kind === 'ungroup') {
		if (!wt.groupOfKey(defs[0].key)) return { done: defs[0].title + ' was in no group' };
		return wt.ungroupTab(defs[0].key) ? { done: 'took ' + defs[0].title + ' out of its group' } : { error: defs[0].title + ' could not leave its group' };
	}
	// group: floating windows as tabs of one window
	for (const p of defs) {
		if (p.via === 'inspector' || p.via === 'scene') return { error: p.title + ' lives only in a sidebar: it cannot join a floating group' };
		await ensureOpen(p);
		if ((await P.readPanel(p.id))?.where !== 'floating') {
			const r = await P.movePanel(p, 'floating');
			if ('error' in r) return r;
			await frames(3);
		}
		if (!wt.nodeOf(p.key)) return { error: p.title + ' has no floating window to group' };
	}
	for (const p of defs.slice(1)) wt.mergeWindows(defs[0].key, p.key);
	await frames(2);
	return { done: 'grouped ' + defs.map((/** @type {any} */ p) => p.title).join(' + ') + ' as tabs of one window' };
}

/** @param {any} args @param {Ctx} ctx */
export async function arrangeAction(args, ctx) {
	const core = await import('./panelsCore.js');
	const moves = Array.isArray(args.moves) ? args.moves : [];
	if (!moves.length) return ctx.fail('moves: a list of steps, in order, e.g. [{name: "Explorer", to: "left"}, {split: ["Flow editor", "Code"]}, {size: {dock: 360}}]');
	if (moves.length > ARRANGE_MAX) return ctx.fail('at most ' + ARRANGE_MAX + ' moves in one call');
	const plan = [];
	for (let i = 0; i < moves.length; i++) {
		const st = planStep(moves[i], core);
		if ('error' in st) return ctx.fail('move ' + (i + 1) + ': ' + st.error + '. Nothing changed.', { step: i + 1 });
		plan.push(st);
	}
	const notNow = await layoutNotNow(ctx);
	if (notNow) return ctx.fail(notNow.error, notNow.extra);
	const P = await import('./panels.js');
	const { phoneShell } = await import('../ui/phoneShell.js');
	const phone = !!get(phoneShell);
	const before = await beforeRecord();
	const done = [];
	for (let i = 0; i < plan.length; i++) {
		const r = await runStep(plan[i], core, P, phone);
		if ('error' in r) {
			await putBack(before);
			return ctx.fail('move ' + (i + 1) + ': ' + r.error + '. Nothing changed (the moves before it were put back).', { step: i + 1, putBack: true, ...(r.blocked ? { blocked: r.blocked, files: r.files } : {}) });
		}
		done.push(r.done);
	}
	ctx.push('arranged your panels', async () => {
		await putBack(before);
		return 'put your layout back as it was';
	});
	ctx.line(ctx.by + ' arranged your panels (' + done.length + (done.length === 1 ? ' move' : ' moves') + ')');
	const all = await P.readPanels();
	const touched = new Set(plan.flatMap((p) => p.ids));
	return {
		arranged: done,
		panels: all.panels.filter((/** @type {any} */ p) => touched.has(p.id)).map((/** @type {any} */ p) => ({ title: p.title, open: p.open, where: p.where, visible: p.visible })),
		dock: all.dock,
		left: all.left,
		right: all.right,
		note: 'One Back puts the whole layout back as it was.'
	};
}

// ---------------------------------------------------------------- named layouts

/** the saved layouts, read now */
export async function layoutList() {
	const L = await import('../uiLayouts');
	const { MAX_LAYOUTS } = await import('../uiLayoutsCore');
	const list = /** @type {any[]} */ (get(L.uiLayouts));
	const active = list.find((l) => l.id === get(L.activeLayoutId))?.name ?? null;
	return { layouts: list.map((l) => ({ name: l.name, savedAt: l.savedAt })), active, max: MAX_LAYOUTS };
}

/** @param {any} args @param {Ctx} ctx */
export async function layoutDelete(args, ctx) {
	const L = await import('../uiLayouts');
	const list = /** @type {any[]} */ (get(L.uiLayouts));
	const name = String(args.name ?? '').trim();
	const index = list.findIndex((l) => String(l.name).toLowerCase() === name.toLowerCase());
	if (index < 0) return ctx.fail('no layout "' + name.slice(0, 40) + '": nothing was deleted. Saved layouts: ' + (list.map((l) => l.name).join(', ') || 'none'), { layouts: list.map((l) => l.name) });
	const record = list[index];
	const wasActive = get(L.activeLayoutId) === record.id;
	L.deleteLayout(record.id);
	ctx.push('deleted the layout "' + record.name + '"', () => {
		L.restoreLayout(record);
		if (wasActive) L.activeLayoutId.set(record.id);
		return 'put the layout "' + record.name + '" back';
	});
	ctx.line(ctx.by + ' deleted your layout "' + record.name + '"');
	return { layout: record.name, deleted: true, layouts: get(L.uiLayouts).map((/** @type {any} */ l) => l.name), note: 'Back puts it back.' };
}

/**
 * Before a layout apply: Code's unsaved tabs. Applying closes every panel through the workspace (which skips the
 * Code window's own unsaved question), so the person is asked first. @returns {Promise<number>} dirty tab count
 */
export async function unsavedCodeTabs() {
	const { dirtyTabs } = await import('../codeWorkspace');
	return dirtyTabs().length;
}

/** the apply itself, with its before-record and Back @param {any} hit a saved layout @param {Ctx} ctx */
export async function applyNamed(hit, ctx) {
	const L = await import('../uiLayouts');
	const before = await beforeRecord();
	const ok = await L.applyLayout(hit.id);
	if (!ok) return ctx.fail('the layout could not be applied right now (another one is applying): try again in a moment');
	ctx.push('applied the layout "' + hit.name + '"', async () => {
		await putBack(before);
		return 'put the layout from before back';
	});
	ctx.line(ctx.by + ' applied your layout "' + hit.name + '"');
	return { layout: hit.name, applied: true };
}

// ---------------------------------------------------------------- the person's own click (pop-out, full screen)

/** a line on the person's screen with THEIR button; a tool call is not a click, so the browser refuses these
 * @param {string} text @param {string} label @param {() => void} press */
async function personButton(text, label, press) {
	const { showToastById } = await import('../../stores/appStore');
	showToastById('show-gesture', text, armActions([{ label, action: press }, { label: 'No', action: () => {} }]));
}

/** @param {any} p a panel @param {Ctx} ctx */
export async function popoutAsk(p, ctx) {
	const [{ popOutSupported }, places] = await Promise.all([import('../windows/popOutSupport.js'), import('../windows/panelPlaces.js')]);
	if (!get(popOutSupported)) return ctx.fail('pop-out windows are for a desktop browser: not on a phone, a touch screen or in a headset', { refused: true });
	if (!places.canPopOut(p.key)) return ctx.fail(p.title + ' does not pop out into its own window (Flow editor, Animation, UV editor, Shader editor, HUD editor, Timeline, Explorer, Profiler, Code, Inspector, Debugger and Chat do)');
	await personButton(ctx.by + ' asks to open ' + p.title + ' in its own browser window.', 'Pop out ' + p.title, () => places.popOutPanel(p.key));
	return { panel: p.title, asked: true, changed: false, note: 'A browser opens a window only on the person\'s own click: a button on their screen does it if they press it. Nothing has changed yet; show {action: "panels"} says where: "window" once they did.' };
}

/** @param {Ctx} ctx */
export async function fullscreenAsk(ctx) {
	if (typeof document === 'undefined' || !document.documentElement?.requestFullscreen) return ctx.fail('this browser has no full screen', { refused: true });
	if (document.fullscreenElement) return { fullscreen: true, changed: false, note: 'Already full screen: Esc leaves it.' };
	await personButton(ctx.by + ' asks to show the app full screen.', 'Full screen', () => void document.documentElement.requestFullscreen().catch(() => {}));
	return { asked: true, changed: false, note: 'Full screen needs the person\'s own click: a button on their screen does it if they press it (Esc leaves full screen).' };
}

// ---------------------------------------------------------------- maximize a floating window

/** remembered per panel key while a floating window is maximized @type {Map<string, Awaited<ReturnType<typeof beforeRecord>>>} */
const maximized = new Map();

/**
 * Maximize a FLOATING window: a window with sizes takes its own Size > Full (the free screen between the sidebars);
 * an editor with no sizes (Flow, Explorer, Code, ...) goes into the dock and takes the dock's Maximize. Restore puts
 * the layout from before back. @param {any} p @param {boolean} on @param {Ctx} ctx
 */
export async function maximizeFloating(p, on, ctx) {
	const P = await import('./panels.js');
	if (!on) {
		const before = maximized.get(p.key);
		if (!before) return null; // not ours: panels.js restores focus mode as before
		maximized.delete(p.key);
		await putBack(before);
		return { panel: p.title, maximized: false, changed: true, ...(await stateOf(P, p.id)) };
	}
	const notNow = await layoutNotNow(ctx);
	if (notNow) return ctx.fail(notNow.error, notNow.extra);
	const { phoneShell } = await import('../ui/phoneShell.js');
	if (get(phoneShell)) return ctx.fail('on a phone a window is a bottom sheet: the person drags it up to fill the screen');
	const before = await beforeRecord();
	const [wt, ws] = await Promise.all([import('../windowTabs'), import('../windowSize')]);
	const presets = ws.sizePresetsOf(/** @type {any} */ (wt.nodeOf(p.key)));
	let how = '';
	if (presets) {
		presets('full');
		how = 'size';
	} else {
		const r = await P.movePanel(p, 'dock');
		if ('error' in r) return ctx.fail(p.title + ' has no full size of its own and ' + r.error);
		await frames(3);
		const fm = await import('../focusMode');
		fm.maximizeDockTab(p.key);
		how = 'dock';
	}
	await frames(2);
	maximized.set(p.key, before);
	ctx.push('maximized ' + p.title, async () => {
		maximized.delete(p.key);
		await putBack(before);
		return 'put ' + p.title + ' back as it was';
	});
	ctx.line(ctx.by + ' maximized ' + p.title + (how === 'dock' ? ' (Esc restores)' : ''));
	return {
		panel: p.title,
		maximized: true,
		changed: true,
		...(await stateOf(P, p.id)),
		note: how === 'size' ? 'The window fills the free screen between the sidebars (its Size > Full). state "restore" or Back puts it back.' : p.title + ' has no window sizes of its own: it went into the dock and fills the window (the dock\'s Maximize). state "restore" or Back floats it again where it was.'
	};
}

/** @param {any} P @param {string} id */
async function stateOf(P, id) {
	await frames(2);
	const r = await P.readPanel(id);
	return r ? { where: r.where, visible: r.visible, front: r.front } : {};
}

// ---------------------------------------------------------------- the Inspector's sections and filter

/**
 * show panel {name: Inspector | Configure Scene, section, filter, state: open | collapse | expand}.
 * section = a section label ("Fog", "Physics") or "Section:row" (a sub-heading inside it: "Camera:Saved views"):
 * open expands it and scrolls to it, the menus' own deep link. filter = the Inspector's search box ("" clears).
 * @param {any} p @param {any} args @param {Ctx} ctx
 */
export async function inspectorAction(p, args, ctx) {
	if (get(isLocked) === true) return ctx.fail('the person is playing: the Inspector belongs to Edit');
	const state = String(args.state ?? 'open');
	if (!['open', 'focus', 'collapse', 'expand'].includes(state)) return ctx.fail('with section / filter, state: open (default), collapse or expand');
	const scope = p.via === 'scene' ? 'scene' : 'properties';
	const [app, S, P] = await Promise.all([import('../../stores/appStore'), import('../inspectorSections.js'), import('./panels.js')]);
	const filterBefore = get(app.inspectorFilter);
	const wasOpen = !!(await P.readPanel(p.id))?.open;
	const snapBefore = new Map(S.sectionsIn(scope).map((e) => [e, e.collapsed()]));
	// open it where the person keeps it (a covered tab comes forward)
	const section = args.section === undefined ? '' : String(args.section);
	// Configure Scene AT a section opens through its deep link below (it opens the tab too)
	if (p.via !== 'scene' || !section || state === 'collapse') await P.openPanel(p);
	await frames(4);
	/** @type {string[]} */
	const did = [];
	/** @type {any} */
	let hit = null;
	if (section) {
		if (p.via === 'scene' && state !== 'collapse') {
			app.openSceneSection(section);
			await frames(10);
		}
		hit = S.findSection(scope, section);
		// a section inside another one mounts after its outer one opened (a lazy chunk): give it a moment
		for (let i = 0; !hit && p.via === 'scene' && state !== 'collapse' && i < 15; i++) {
			await frames(4);
			hit = S.findSection(scope, section);
		}
		if (!hit) {
			for (const [e, c] of snapBefore) e.setCollapsed(c);
			const names = S.sectionList(scope).map((s) => s.name);
			if (!wasOpen) await P.closePanel(p);
			return ctx.fail('no section "' + section.slice(0, 40) + '" in ' + p.title + (scope === 'properties' ? ' for what is selected' : '') + '. Its sections: ' + (names.join(', ') || 'none showing') + '. Nothing changed.', { sections: names });
		}
		if (state === 'collapse') {
			hit.setCollapsed(true);
			did.push('collapsed ' + hit.label);
		} else {
			if (p.via !== 'scene') {
				hit.setCollapsed(false);
				app.inspectorScrollTo.set(section.includes(':') ? section : hit.label);
			}
			did.push((state === 'expand' ? 'expanded ' : 'showed ') + hit.label);
		}
	}
	if (args.filter !== undefined) {
		const text = String(args.filter ?? '').slice(0, 80);
		app.inspectorFilter.set(text);
		did.push(text ? 'filtered it for "' + text + '"' : 'cleared its filter');
	}
	await frames(3);
	ctx.push('changed ' + p.title, async () => {
		app.inspectorFilter.set(filterBefore);
		for (const [e, c] of snapBefore) e.setCollapsed(c);
		if (!wasOpen) await P.closePanel(p);
		return 'put ' + p.title + ' back as it was';
	});
	ctx.line(ctx.by + ' ' + (did.join(' and ') || 'opened ' + p.title) + ' in ' + p.title);
	const filter = get(app.inspectorFilter);
	return {
		panel: p.title,
		changed: true,
		...(hit ? { section: hit.label, sectionOpen: !hit.collapsed() } : {}),
		...(filter ? { filter } : {}),
		sections: S.sectionList(scope),
		...(await stateOf(P, p.id))
	};
}
