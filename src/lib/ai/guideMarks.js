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
import { toastStore, pendingApprovals, anyModalOpen } from '../../stores/appStore';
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
/** @type {ReturnType<typeof setTimeout> | null} */
let timer = null;
let raf = 0;
/** @type {null | {host: HTMLElement, layer: HTMLElement, svg: SVGSVGElement, chip: HTMLElement, words: HTMLElement, sig: string}} */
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
	/** @type {any} */
	const r = get(globalRenderer);
	if (r?.xr?.isPresenting || get(isVRMode)) return 'the person is in a headset';
	return '';
}

const SVG = 'http://www.w3.org/2000/svg';
/** the layer's own rules: tokens only, z-index on the page scale (check:tokens / check:zindex read the same words) */
const CSS = `
#guide-marks-host .gm-layer { position: fixed; z-index: var(--z-canvas-overlay); pointer-events: none; overflow: hidden; }
#guide-marks-host .gm-layer * { pointer-events: none; }
#guide-marks-host .gm-halo { fill: none; stroke: var(--mark-halo); stroke-width: ${HALO}px; stroke-linecap: round; stroke-linejoin: round; }
#guide-marks-host .gm-ink { fill: none; stroke: var(--mark); stroke-width: ${STROKE}px; stroke-linecap: round; stroke-linejoin: round; }
#guide-marks-host .gm-strong .gm-ink { stroke-width: 3.4px; }
#guide-marks-host .gm-dim { opacity: 0.5; }
#guide-marks-host .gm-badge { fill: var(--mark); }
#guide-marks-host .gm-badge-halo { fill: var(--mark-halo); }
#guide-marks-host .gm-digit { fill: var(--mark-on); font: 700 15px / 1 var(--font-ui); }
#guide-marks-host .gm-text { fill: var(--mark); stroke: var(--mark-halo); stroke-width: 5px; stroke-linejoin: round; paint-order: stroke fill; font: italic 700 16px / 1 var(--font-ui); }
#guide-marks-host .gm-chip { position: fixed; top: 64px; left: 12px; z-index: calc(var(--z-side-panel) + 1); display: flex; align-items: center; gap: 8px;
	padding: 4px 4px 4px 10px; border-radius: var(--radius-pill); background: var(--surface-1); border: 1px solid var(--border-strong);
	color: var(--text); font: 500 var(--fs-desc, 0.8125rem) / 1.2 var(--font-ui); max-width: calc(100vw - 24px); pointer-events: auto; }
#guide-marks-host .gm-chip-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--mark); flex: 0 0 auto; }
#guide-marks-host .gm-chip-words { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#guide-marks-host .gm-chip-clear { min-height: 28px; padding: 0 12px; border-radius: var(--radius-pill); background: var(--surface-inset); color: var(--text);
	border: 1px solid var(--border-input); font: inherit; cursor: pointer; }
#guide-marks-host .gm-chip-clear:hover { background: var(--accent-muted); }
@media (max-width: 640px) { #guide-marks-host .gm-chip { top: 120px; } #guide-marks-host .gm-chip-clear { min-height: 36px; } }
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
	dom = { host, layer, svg, chip, words, sig: '' };
	window.addEventListener('keydown', onKey, { capture: true });
}

/** draw one frame (or take the layer down) @param {ReturnType<typeof computeFrame>} f */
function paint(f) {
	if (!dom) return;
	const show = !!f && !f.hidden;
	if (!show) {
		dom.layer.remove();
		dom.chip.remove();
		dom.sig = '';
		return;
	}
	const st = get(marksState);
	const sig = JSON.stringify([f.view, f.items.map((it) => [it.i, Math.round(it.x ?? -1), Math.round(it.y ?? -1), Math.round(it.rx ?? 0), Math.round(it.ry ?? 0), it.edge ? 1 : 0, it.gone ? 1 : 0, it.dim ? 1 : 0, it.strong ? 1 : 0]), st?.id, f.chip]);
	if (!dom.layer.isConnected) dom.host.appendChild(dom.layer);
	if (!dom.chip.isConnected) dom.host.appendChild(dom.chip);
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
	for (const it of f.items) {
		if (it.gone) continue;
		const g = layoutMark(it, f.view.w, f.view.h, seedOf((st?.id ?? 0) + ':' + it.i));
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
		svg.append(grp);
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
export function computeFrame() {
	const st = get(marksState);
	if (!st) return null;
	const view = viewRect();
	const hidden = hiddenReason();
	/** @type {any} */
	const camera = get(globalCamera);
	// the camera's matrices as they are NOW (a frame the renderer skipped, e.g. paused drawing, must not leave marks behind)
	camera?.updateMatrixWorld?.();
	const items = [];
	for (let i = 0; i < st.marks.length; i++) {
		const m = st.marks[i];
		const p = camera || /** @type {any} */ (m.anchor).screen ? place(m, camera, view) : null;
		const dim = st.current !== null && m.n !== undefined && m.n !== st.current;
		const strong = st.current !== null && m.n === st.current;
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
	return f.items.map((it) => ({ i: it.i, kind: it.kind, ...(it.n !== undefined ? { n: it.n } : {}), where: it.gone ? 'gone' : it.edge ? 'off screen (an edge arrow points at it)' : 'on screen' }));
}

/** the suites' view */
export function guideMarksDebug() {
	const st = get(marksState);
	return { ...debug, up: !!st, count: st?.marks.length ?? 0, chip: st?.chip ?? null, current: st?.current ?? null, leftMs: st ? Math.max(0, st.until - Date.now()) : 0, hidden: hiddenReason() };
}
