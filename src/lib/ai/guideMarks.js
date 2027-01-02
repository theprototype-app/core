// Roadmap 108 U1b (lane 108-marks) — GUIDE MARKS, the runtime. The rules are in guideMarksCore.js (a leaf).
//
// Rides the `show` chunk (showTool.js imports it statically): nothing loads until the first show call, and no new lazy
// chunk is made. The layer is plain DOM (an SVG redrawn each frame from guideMarksCore.layoutMark, and the chip), built on
// the first set into document.body: no component, so the unit layer can load the show chunk and nothing is compiled.
// Colours are the docs' marks through tokens (--mark, --mark-halo, --mark-on in styles/tokens.css); text is set with
// textContent only, never markup.
//
//   setMarks(marks, {by, life, current})   a new set replaces the old one; the timer starts again
//   clearMarks(why)                        Clear on the chip, Esc, clear_guide_marks, the timer, a headset
//   marksFrame                             what the layer draws this frame (screen positions), or null
//
// LOCAL BY CONSTRUCTION: nothing here imports the peer layer, a save path, history or the recorder. The anchors are
// re-projected every animation frame while a set is up, so a mark follows its object while the camera or the object
// moves; an anchor off screen draws an edge arrow on the view's border pointing at it.

import { writable, get } from 'svelte/store';
import { Vector3, Box3 } from 'three';
import { globalCamera, globalRenderer, objectsGroup, isVRMode } from '../../stores/sceneStore';
import { toastStore, pendingApprovals, anyModalOpen, aiGlow } from '../../stores/appStore';
import { toView, edgePoint, layoutMark, seedOf, BADGE_R, EDGE_INSET, STROKE, HALO, chipWords } from './guideMarksCore.js';

/** @typedef {import('./guideMarksCore.js').Mark} Mark */

/** the set on screen: null when there is none @type {import('svelte/store').Writable<null | {by: string, chip: string, marks: Mark[], until: number, current: number | null, id: number}>} */
export const marksState = writable(null);
/**
 * what the layer draws this frame @type {import('svelte/store').Writable<null | {view: {x: number, y: number, w: number, h: number},
 *   hidden: string, items: any[]}>}
 */
export const marksFrame = writable(null);

let seq = 0;
/** a re-render can take a control away for a frame or two: only a longer absence ends the set */
const GONE_GRACE_MS = 600;
let goneSince = 0;
/** @type {ReturnType<typeof setTimeout> | null} */
let timer = null;
let raf = 0;
/** @type {null | {host: HTMLElement, layer: HTMLElement, svg: SVGSVGElement, ui: HTMLElement, uiSvg: SVGSVGElement, chip: HTMLElement, words: HTMLElement, sig: string}} */
let dom = null;
const debug = { sets: 0, cleared: /** @type {Record<string, number>} */ ({}), frames: 0, hiddenFrames: 0, lastHidden: '' };

/** a toast that asks the person something: two choices or more (show's question, a look question, a mesh consent), or a
 * card the app keeps until it is answered. A one-button line (show's "Back") is not a question. @param {any} t */
const isQuestion = (t) => !!t && typeof t === 'object' && Array.isArray(t.actions) && (t.actions.length >= 2 || t.noClose === true);

/**
 * Why the marks are hidden right now, or ''. A question card, an approval card or a dialog is open: marks never sit
 * over, on or beside one, so the whole set hides and comes back only when it closes. In a headset DOM is not seen.
 */
export function hiddenReason() {
	if (get(pendingApprovals)?.length) return 'an approval card is open';
	if ((get(toastStore) ?? []).some(isQuestion)) return 'a question card is open';
	if (get(anyModalOpen)) return 'a dialog is open';
	if (typeof document !== 'undefined' && document.querySelector('[aria-modal="true"], dialog[open]')) return 'a dialog is open';
	// card-ai-screen-marks: a card that asks without being modal (Allow everything, a prepared step, a confirm) hides them too
	if (typeof document !== 'undefined' && document.querySelector('[role="alertdialog"]')) return 'a card asks the person something';
	/** @type {any} */
	const r = get(globalRenderer);
	if (r?.xr?.isPresenting || get(isVRMode)) return 'the person is in a headset';
	return '';
}

// ---------------------------------------------------------------- phase 2: marks over the interface
// A control anchor is an id from 108-tree's ui_tree. The tree owns which controls exist and which are refused (a consent
// card, a refused surface, a secret field's panel): it registers ONE resolver here, and a mark never resolves a control
// any other way. Until it does, a control anchor is refused with the reason.

/** @typedef {{element: (id: string) => Element | null, check: (id: string) => true | string, refusedIn?: (box: {x0: number, y0: number, x1: number, y1: number}) => boolean}} ControlResolver */
/** @type {null | ControlResolver} */
let resolver = null;

/** 108-tree's ui_tree registers how a control id resolves @param {null | ControlResolver} r */
export function setControlResolver(r) {
	resolver = r && typeof r.element === 'function' && typeof r.check === 'function' ? r : null;
}

/** may a mark anchor on this control id: true, or the reason @param {string} id @returns {true | string} */
export function controlCheck(id) {
	if (!resolver) return 'control anchors need ui_tree, which this build does not have: anchor on an object, a point or the screen';
	try {
		return resolver.check(id);
	} catch {
		return 'no control "' + String(id).slice(0, 40) + '"';
	}
}

/** a control's box on the page now, or null when it is gone or cannot be seen (scrolled away, covered, hidden) @param {string} id */
function controlBox(id) {
	/** @type {Element | null} */
	let el = null;
	try {
		el = resolver?.element(id) ?? null;
	} catch {
		el = null;
	}
	if (!el || !el.isConnected || resolver?.check(id) !== true) return { gone: true };
	const r = el.getBoundingClientRect();
	if (r.width < 1 || r.height < 1) return { gone: true };
	const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
	if (cx < 0 || cy < 0 || cx > innerWidth || cy > innerHeight) return { hidden: true };
	// the point the person would press: is it this control (scrolled out of its panel or under another window = not seen)
	const hit = document.elementFromPoint(cx, cy);
	if (hit && hit !== el && !el.contains(hit) && !hit.closest('#guide-marks-host')) return { hidden: true };
	return { x: cx, y: cy, rx: Math.max(18, (r.width / 2) * 1.15 + 8), ry: Math.max(16, (r.height / 2) * 1.3 + 8), box: { l: r.left, t: r.top, w: r.width, h: r.height } };
}

const SVG = 'http://www.w3.org/2000/svg';
/** the layer's own rules: tokens only, z-index on the page scale (check:tokens / check:zindex read the same words) */
const CSS = `
#guide-marks-host .gm-layer { position: fixed; z-index: var(--z-canvas-overlay); pointer-events: none; overflow: hidden; }
#guide-marks-host .gm-layer * { pointer-events: none; }
#guide-marks-host .gm-ui { inset: 0; z-index: calc(var(--z-side-panel) + 1); }
#guide-marks-host .gm-halo { fill: none; stroke: var(--mark-halo); stroke-width: ${HALO}px; stroke-linecap: round; stroke-linejoin: round; }
#guide-marks-host .gm-ink { fill: none; stroke: var(--mark); stroke-width: ${STROKE}px; stroke-linecap: round; stroke-linejoin: round; }
#guide-marks-host .gm-strong .gm-ink { stroke-width: 3.4px; }
#guide-marks-host .gm-dim { opacity: 0.5; }
#guide-marks-host .gm-badge { fill: var(--mark); }
#guide-marks-host .gm-badge-halo { fill: var(--mark-halo); }
#guide-marks-host .gm-digit { fill: var(--mark-on); font: 700 15px / 1 var(--font-ui); }
#guide-marks-host .gm-text { fill: var(--mark); stroke: var(--mark-halo); stroke-width: 5px; stroke-linejoin: round; paint-order: stroke fill; font: italic 700 16px / 1 var(--font-ui); }
#guide-marks-host .gm-chip { position: fixed; top: 64px; left: 12px; z-index: calc(var(--z-side-panel) + 2); display: flex; align-items: center; gap: 8px;
	padding: 4px 4px 4px 10px; border-radius: var(--radius-pill); background: var(--surface-1); border: 1px solid var(--border-strong);
	color: var(--text); font: 500 var(--fs-desc, 0.8125rem) / 1.2 var(--font-ui); max-width: calc(100vw - 24px); pointer-events: auto; }
#guide-marks-host .gm-chip-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--mark); flex: 0 0 auto; }
#guide-marks-host .gm-chip-words { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#guide-marks-host .gm-chip-clear { min-height: 28px; padding: 0 12px; border-radius: var(--radius-pill); background: var(--surface-inset); color: var(--text);
	border: 1px solid var(--border-input); font: inherit; cursor: pointer; }
#guide-marks-host .gm-chip-clear:hover { background: var(--accent-muted); }
@media (max-width: 640px) { #guide-marks-host .gm-chip { top: 120px; } #guide-marks-host .gm-chip-clear { min-height: 36px; } }
@media (pointer: coarse) { #guide-marks-host .gm-chip-clear { min-height: 44px; } }
`;

/** @param {string} tag @param {Record<string, string | number>} [attrs] */
function svgEl(tag, attrs = {}) {
	const e = document.createElementNS(SVG, tag);
	for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
	return e;
}

function ensureLayer() {
	if (dom || typeof document === 'undefined') return;
	const host = document.createElement('div');
	host.id = 'guide-marks-host';
	const style = document.createElement('style');
	style.textContent = CSS;
	host.appendChild(style);
	const layer = document.createElement('div');
	layer.className = 'gm-layer';
	layer.setAttribute('data-guide-marks', '');
	layer.setAttribute('aria-hidden', 'true');
	const svg = /** @type {SVGSVGElement} */ (/** @type {unknown} */ (svgEl('svg')));
	layer.appendChild(svg);
	// phase 2: marks on controls draw over the panels (under the top bar, every menu, dialog and toast), the whole window
	const ui = document.createElement('div');
	ui.className = 'gm-layer gm-ui';
	ui.setAttribute('data-guide-marks', 'ui');
	ui.setAttribute('aria-hidden', 'true');
	const uiSvg = /** @type {SVGSVGElement} */ (/** @type {unknown} */ (svgEl('svg')));
	ui.appendChild(uiSvg);
	// the person's way out: the app's own small status chip (not a toast, not a card), under every menu, sheet and toast
	const chip = document.createElement('div');
	chip.className = 'gm-chip';
	chip.id = 'guide-marks-chip';
	chip.setAttribute('role', 'status');
	const dot = document.createElement('span');
	dot.className = 'gm-chip-dot';
	dot.setAttribute('aria-hidden', 'true');
	const words = document.createElement('span');
	words.className = 'gm-chip-words';
	const clear = document.createElement('button');
	clear.type = 'button';
	clear.className = 'gm-chip-clear';
	clear.id = 'guide-marks-clear';
	clear.textContent = 'Clear';
	clear.setAttribute('aria-label', 'Clear the marks');
	clear.addEventListener('click', () => clearMarks('chip'));
	chip.append(dot, words, clear);
	document.body.appendChild(host);
	dom = { host, layer, svg, ui, uiSvg, chip, words, sig: '' };
	window.addEventListener('keydown', onKey, { capture: true });
}

/**
 * The chip is the person's way out, so no toast may sit on it: the toast stack is centred under the top bar and, on a
 * window about 560-900 px wide (an unfolded phone), it reaches over the chip at the top-left — the app's own one-time
 * "can draw guide marks" toast does exactly that on the first marks. While a toast overlaps it, the chip steps down
 * below the lowest one; it returns to its place when they go. Reads rects only (one per toast) while marks are up.
 * @param {HTMLElement} chip
 */
function clearOfToasts(chip) {
	chip.style.top = '';
	const c = chip.getBoundingClientRect();
	let bottom = 0;
	for (const t of document.querySelectorAll('.toasts-stack .tp-toast')) {
		const r = t.getBoundingClientRect();
		if (r.width < 1 || r.height < 1) continue;
		if (r.right > c.left && r.left < c.right && r.bottom > c.top && r.top < c.bottom + 8) bottom = Math.max(bottom, r.bottom);
	}
	if (bottom > 0 && bottom + 8 + c.height < innerHeight) chip.style.top = Math.round(bottom + 8) + 'px';
}

/** draw one frame (or take the layer down) @param {ReturnType<typeof computeFrame>} f */
function paint(f) {
	if (!dom) return;
	const show = !!f && !f.hidden;
	if (!show) {
		dom.layer.remove();
		dom.ui.remove();
		dom.chip.remove();
		dom.sig = '';
		return;
	}
	const st = get(marksState);
	const sig = JSON.stringify([f.view, innerWidth, innerHeight, f.items.map((it) => [it.i, Math.round(it.x ?? -1), Math.round(it.y ?? -1), Math.round(it.rx ?? 0), Math.round(it.ry ?? 0), it.edge ? 1 : 0, it.gone ? 1 : 0, it.dim ? 1 : 0, it.strong ? 1 : 0, it.ui ? 1 : 0]), st?.id, f.chip]);
	const anyUi = f.items.some((it) => it.ui && !it.gone);
	if (!dom.layer.isConnected) dom.host.appendChild(dom.layer);
	if (anyUi && !dom.ui.isConnected) dom.host.appendChild(dom.ui);
	if (!anyUi) dom.ui.remove();
	if (!dom.chip.isConnected) dom.host.appendChild(dom.chip);
	clearOfToasts(dom.chip);
	if (sig === dom.sig) return;
	dom.sig = sig;
	const { layer, svg } = dom;
	layer.style.left = f.view.x + 'px';
	layer.style.top = f.view.y + 'px';
	layer.style.width = f.view.w + 'px';
	layer.style.height = f.view.h + 'px';
	svg.setAttribute('width', String(f.view.w));
	svg.setAttribute('height', String(f.view.h));
	svg.setAttribute('viewBox', '0 0 ' + f.view.w + ' ' + f.view.h);
	svg.replaceChildren();
	const W = innerWidth, H = innerHeight;
	dom.uiSvg.setAttribute('width', String(W));
	dom.uiSvg.setAttribute('height', String(H));
	dom.uiSvg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
	dom.uiSvg.replaceChildren();
	for (const it of f.items) {
		if (it.gone || it.glow) continue;
		const g = it.ui ? layoutMark(it, W, H, seedOf((st?.id ?? 0) + ':' + it.i)) : layoutMark(it, f.view.w, f.view.h, seedOf((st?.id ?? 0) + ':' + it.i));
		const grp = svgEl('g', { class: 'gm-mark' + (it.dim ? ' gm-dim' : '') + (it.strong ? ' gm-strong' : ''), 'data-mark': it.i });
		if (it.edge) grp.setAttribute('data-edge', '1');
		for (const d of g.strokes) grp.append(svgEl('path', { d, class: 'gm-halo' }), svgEl('path', { d, class: 'gm-ink' }));
		if (g.dot) grp.append(svgEl('circle', { cx: g.dot.x, cy: g.dot.y, r: 6.5, class: 'gm-badge-halo' }), svgEl('circle', { cx: g.dot.x, cy: g.dot.y, r: 4.5, class: 'gm-badge' }));
		if (g.badge) {
			const digit = svgEl('text', { x: g.badge.x, y: g.badge.y, class: 'gm-digit', 'text-anchor': 'middle', 'dominant-baseline': 'central' });
			digit.textContent = String(it.n);
			grp.append(svgEl('circle', { cx: g.badge.x, cy: g.badge.y, r: BADGE_R + 2, class: 'gm-badge-halo' }), svgEl('circle', { cx: g.badge.x, cy: g.badge.y, r: BADGE_R, class: 'gm-badge' }), digit);
		}
		if (g.label) {
			const t = svgEl('text', { x: g.label.x, y: g.label.y, class: 'gm-text', 'text-anchor': g.label.anchor, 'dominant-baseline': 'central' });
			t.textContent = String(it.text ?? '');
			grp.append(t);
		}
		(it.ui ? dom.uiSvg : svg).append(grp);
	}
	dom.words.textContent = f.chip;
}

/** Esc clears (it is not swallowed: Esc keeps its own meaning too, e.g. leaving Play) @param {KeyboardEvent} e */
function onKey(e) {
	if (e.key === 'Escape' && get(marksState)) clearMarks('esc');
}

/**
 * Put a set up (it replaces any set on screen). @param {Mark[]} marks checked by normalizeMarks
 * @param {{by: string, life: number, current?: number | null}} o
 */
export function setMarks(marks, o) {
	ensureLayer();
	if (timer) clearTimeout(timer);
	const id = ++seq;
	marksState.set({ by: o.by, chip: chipWords(o.by), marks, until: Date.now() + o.life * 1000, current: o.current ?? null, id });
	// ai-marks: the glow marks' objects, outlined by the 3D view (Outline.svelte; PingHighlights in a headset)
	aiGlow.set(marks.filter((m) => m.kind === 'glow').map((m) => String(/** @type {any} */ (m.anchor).object)));
	timer = setTimeout(() => {
		if (get(marksState)?.id === id) clearMarks('timer');
	}, o.life * 1000);
	debug.sets++;
	if (!raf) tick();
	return id;
}

/** @param {string} why */
export function clearMarks(why) {
	const had = !!get(marksState);
	if (timer) clearTimeout(timer);
	timer = null;
	marksState.set(null);
	marksFrame.set(null);
	if (get(aiGlow).length) aiGlow.set([]);
	paint(null);
	if (raf && typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(raf);
	raf = 0;
	if (had) debug.cleared[why] = (debug.cleared[why] ?? 0) + 1;
	return had;
}

const v = new Vector3();
const cam = new Vector3();
const box = new Box3();

/** the renderer canvas's box on the page: the view the marks live in */
function viewRect() {
	/** @type {any} */
	const r = get(globalRenderer);
	const el = r?.domElement;
	const b = el?.getBoundingClientRect?.();
	if (b && b.width > 0 && b.height > 0) return { x: b.left, y: b.top, w: b.width, h: b.height };
	return { x: 0, y: 0, w: innerWidth, h: innerHeight };
}

/** @param {any} camera @param {number[]} p @param {number} w @param {number} h */
function project(camera, p, w, h) {
	v.set(p[0], p[1], p[2]);
	cam.copy(v).applyMatrix4(camera.matrixWorldInverse);
	const behind = camera.isOrthographicCamera ? false : cam.z > 0;
	v.project(camera);
	return toView(v.x, v.y, behind, w, h);
}

/** one mark's anchor on screen this frame: centre, radius (a ring's half size), on screen @param {Mark} m @param {any} camera @param {{w: number, h: number}} view */
function place(m, camera, view) {
	const a = /** @type {any} */ (m.anchor);
	if (a.screen) return { x: a.screen[0] * view.w, y: a.screen[1] * view.h, rx: 26, ry: 26, on: true };
	if (a.at) {
		const p = project(camera, a.at, view.w, view.h);
		return { x: p.x, y: p.y, rx: 26, ry: 26, on: p.on };
	}
	if (a.object) {
		/** @type {any} */
		const o = /** @type {any} */ (get(objectsGroup))?.getObjectByProperty?.('uuid', a.object);
		if (!o) return null;
		o.updateWorldMatrix?.(true, true);
		box.setFromObject(o);
		if (box.isEmpty()) o.getWorldPosition(v), box.setFromCenterAndSize(v.clone(), new Vector3(0.2, 0.2, 0.2));
		const c = box.getCenter(new Vector3());
		const mid = project(camera, [c.x, c.y, c.z], view.w, view.h);
		if (!mid.on) return { x: mid.x, y: mid.y, rx: 26, ry: 26, on: false };
		let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, ok = true;
		for (let i = 0; i < 8; i++) {
			const q = [i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z];
			cam.set(q[0], q[1], q[2]).applyMatrix4(camera.matrixWorldInverse);
			if (!camera.isOrthographicCamera && cam.z > 0) ok = false;
			const s = project(camera, q, view.w, view.h);
			x0 = Math.min(x0, s.x), y0 = Math.min(y0, s.y), x1 = Math.max(x1, s.x), y1 = Math.max(y1, s.y);
		}
		const cap = Math.min(view.w, view.h) * 0.45;
		const rx = ok ? Math.min(cap, Math.max(22, ((x1 - x0) / 2) * 1.2 + 8)) : 40;
		const ry = ok ? Math.min(cap, Math.max(20, ((y1 - y0) / 2) * 1.25 + 8)) : 40;
		return { x: mid.x, y: mid.y, rx, ry, on: true };
	}
	return null;
}

/** what the layer draws: the frame for this camera and view (exported for the suites) */
/** what a path never draws over: ui_tree's refused controls (trust, Revoke, the bypass badge, connect), any asking card */
const KEEP_CLEAR = '[data-tree-skip], [role="alertdialog"], [data-consent]';
/** keepsClear's answers for a moment (a page walk per frame would cost layout): set id + mark -> {at, blocked} */
const clearCache = new Map();
const CLEAR_MS = 150;
/**
 * card-ai-screen-marks: would a path (page px, with its head and words) touch a refused control? Then it is not drawn:
 * a mark never sits on what the AI may not point at, so it cannot tick, cross out or caption a permission.
 * @param {number[][]} pts @param {string | undefined} text
 */
function keepsClear(pts, text, ui = false, who = '') {
	if (typeof document === 'undefined' || !pts.length) return false;
	// the words' width is a generous guess (bold italic capitals run wide), so a label never reaches past the box
	const pad = 20, words = text ? String(text).length * 13 + 16 : 0;
	const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
	const box = { x0: Math.min(...xs) - pad - words, x1: Math.max(...xs) + pad + words, y0: Math.min(...ys) - pad - (text ? 18 : 0), y1: Math.max(...ys) + pad };
	// one walk per mark every CLEAR_MS at most, even while its box moves every frame (a scroll, a dragged window)
	const key = (ui ? 'u' : 'v') + who;
	const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
	const hit = clearCache.get(key);
	if (hit && now - hit.at < CLEAR_MS) return hit.blocked;
	let blocked = false;
	for (const el of document.querySelectorAll(KEEP_CLEAR)) {
		if (el.closest('#guide-marks-host')) continue;
		const r = el.getBoundingClientRect();
		if (r.width < 1 || r.height < 1) continue;
		if (r.right > box.x0 && r.left < box.x1 && r.bottom > box.y0 && r.top < box.y1) {
			blocked = true;
			break;
		}
	}
	// over the panels: every control ui_tree itself refuses (by id, an ancestor's id or its words) counts as well
	if (!blocked && ui) {
		try {
			blocked = resolver?.refusedIn ? !!resolver.refusedIn(box) : true;
		} catch {
			blocked = true;
		}
	}
	if (clearCache.size > 64) clearCache.clear();
	clearCache.set(key, { at: now, blocked });
	return blocked;
}

export function computeFrame() {
	const st = get(marksState);
	if (!st) return null;
	const view = viewRect();
	const hidden = hiddenReason();
	/** @type {any} */
	const camera = get(globalCamera);
	// the camera's matrices as they are NOW (a frame the renderer skipped, e.g. paused drawing, must not leave marks behind)
	camera?.updateMatrixWorld?.();
	/** @type {any[]} */
	const items = [];
	for (let i = 0; i < st.marks.length; i++) {
		const m = st.marks[i];
		const dim = st.current !== null && m.n !== undefined && m.n !== st.current;
		const strong = st.current !== null && m.n === st.current;
		if (m.kind === 'glow') {
			// drawn by the 3D view, not this layer: only whether its object is still there
			const o = /** @type {any} */ (get(objectsGroup))?.getObjectByProperty?.('uuid', /** @type {any} */ (m.anchor).object);
			items.push({ i, kind: m.kind, glow: true, ...(o ? {} : { gone: true }) });
			continue;
		}
		const ctl = /** @type {any} */ (m.anchor).control;
		if (m.kind === 'path') {
			// card-ai-screen-marks: a line in its control's box (drawn over the panels, following the control) or in the view
			const pts = /** @type {number[][]} */ (m.points ?? []);
			if (ctl === undefined) {
				const at = pts.map(([x, y]) => [x * view.w, y * view.h]);
				if (keepsClear(at.map(([x, y]) => [view.x + x, view.y + y]), m.text, false, st.id + ':' + i)) items.push({ i, kind: m.kind, gone: true, unseen: true, blocked: true });
				else items.push({ i, kind: m.kind, text: m.text, head: m.head, x: view.w / 2, y: view.h / 2, rx: view.w, ry: view.h, pts: at, dim, strong });
				continue;
			}
			const b = controlBox(String(ctl));
			if ('box' in b && b.box) {
				const { l, t, w, h } = b.box;
				const at = pts.map(([x, y]) => [l + x * w, t + y * h]);
				if (keepsClear(at, m.text, true, st.id + ':' + i)) items.push({ i, kind: m.kind, ui: true, gone: true, unseen: true, blocked: true });
				else items.push({ i, kind: m.kind, text: m.text, head: m.head, ui: true, x: l, y: t, rx: w, ry: h, pts: at, dim, strong });
			} else items.push({ i, kind: m.kind, text: m.text, ui: true, gone: true, ...(b.hidden ? { unseen: true } : {}) });
			continue;
		}
		if (ctl !== undefined) {
			const b = controlBox(String(ctl));
			if ('x' in b) items.push({ i, kind: m.kind, n: m.n, text: m.text, ui: true, x: b.x, y: b.y, rx: b.rx, ry: b.ry, dim, strong, badgeR: BADGE_R });
			else items.push({ i, kind: m.kind, n: m.n, text: m.text, ui: true, gone: true, ...(b.hidden ? { unseen: true } : {}) });
			continue;
		}
		const p = camera || /** @type {any} */ (m.anchor).screen ? place(m, camera, view) : null;
		if (!p) {
			items.push({ i, kind: m.kind, n: m.n, text: m.text, gone: true });
			continue;
		}
		const inside = p.on && p.x >= 0 && p.x <= view.w && p.y >= 0 && p.y <= view.h;
		if (!inside) {
			const e = edgePoint(p, view.w, view.h, EDGE_INSET);
			items.push({ i, kind: m.kind, n: m.n, text: m.text, edge: true, x: e.x, y: e.y, angle: e.angle, dim, strong });
			continue;
		}
		items.push({ i, kind: m.kind, n: m.n, text: m.text, x: p.x, y: p.y, rx: p.rx, ry: p.ry, dim, strong, badgeR: BADGE_R });
	}
	return { view, hidden, items, chip: st.chip, until: st.until };
}

function tick() {
	raf = 0;
	if (!get(marksState)) return;
	const f = computeFrame();
	// every anchor gone (its object deleted, its control closed) for a moment: the set goes, the chip with it
	const allGone = !!f && f.items.length > 0 && f.items.every((it) => it.gone && !it.unseen);
	goneSince = allGone ? goneSince || performance.now() : 0;
	if (allGone && performance.now() - goneSince > GONE_GRACE_MS) return void clearMarks('gone');
	marksFrame.set(f);
	paint(f);
	debug.frames++;
	if (f?.hidden) (debug.hiddenFrames++, (debug.lastHidden = f.hidden));
	if (typeof requestAnimationFrame !== 'undefined') raf = requestAnimationFrame(tick);
}

/** the answer's per-mark line: where each one is drawn now */
export function placedNow() {
	const f = computeFrame();
	if (!f) return [];
	return f.items.map((it) => ({ i: it.i, kind: it.kind, ...(it.n !== undefined ? { n: it.n } : {}), where: it.glow && !it.gone ? 'outlined in the 3D view' : it.blocked ? 'not drawn: it would touch a permission or trust control (draw it away from them)' : it.unseen ? 'not visible now (scrolled away or covered): it shows again when the control does' : it.gone ? 'gone' : it.edge ? 'off screen (an edge arrow points at it)' : 'on screen' }));
}

/** the suites' view */
export function guideMarksDebug() {
	const st = get(marksState);
	return { ...debug, up: !!st, count: st?.marks.length ?? 0, chip: st?.chip ?? null, current: st?.current ?? null, leftMs: st ? Math.max(0, st.until - Date.now()) : 0, hidden: hiddenReason() };
}
