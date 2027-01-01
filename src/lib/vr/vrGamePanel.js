// 30b (vr-play) C2 — THE GAME UI IN VR. The user, on a Quest: "in VR I should be able to
// see the game menu and interact with it", "I also should see the score in the VR".
//
// DOM is invisible in a headset, so the HUD layer (HudLayer.svelte) draws nothing there.
// This module draws the SAME documents into CANVAS TEXTURES on four scene-root meshes:
//
//  · the GAME PANEL — a world-space board ~1.2 m in front at chest height that LAZILY
//    follows your head yaw (it re-centres only once you have turned past ~35 degrees, so
//    it holds still while you read it). It shows a game's MENU-like screens (menu, pause,
//    results: a screen with input 'menu', a control on it, or bound to menu/paused/over)
//    laid out exactly as the desktop HUD lays them out (the 9-grid over the 1280x720
//    reference stage), plus a footer with two buttons of ours: "Edit mode" (the Edit ⇄
//    Interact switch 30b-vr-modes adds; a plain `editorMode` write is enough to leave) and
//    "HUD: Head / World / Wrist" (36 B12: where the playing HUD goes). Its buttons answer the controller LASER + trigger and a
//    fingertip/controller-tip POKE.
//  · the WRIST card — the game's small overlays (score, timer, level) as short lines on
//    the LEFT wrist, shown when you turn the wrist toward your face, with the same two
//    buttons, so there is always a way back to editing even mid-round.
//  · the HUD BAND (36 B12, vrHud.js) — the playing screen as its author laid it out, on a
//    curved band that follows the head with lag (or stays fixed in the world), LOCAL setting
//    `vr:hudPlacement`. It replaced 30b's head-locked TOP STRIP of short lines.
//  · the ANNOUNCE banner — api.announce(), head-locked, big and centred.
//
// A button press is the desktop press verbatim: `fireHudButton(id)` pulses the element's
// Button nodes through the replicated trigger log, a toggle writes its value first — so a
// press in the headset and a click on the desktop cannot disagree about what happened.
//
// LOCAL and non-replicated throughout; everything sits at the SCENE ROOT under fixed names
// (golden rule 5) on the default layer (both eyes, never the helper layer), and only while
// a headset session is presenting AND the player is in Interact/Play. The frame work is
// driven by vrGameInput's frame hook; the suites drive `vrGamePanelFrame` with a synthetic
// head pose, since no XR session runs headless.
import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalScene, globalRenderer } from '../../stores/sceneStore';
import { setEditorMode } from '../objectActions';
import { hudDocs, hudRuntime, hudValueOf, setHudValue, visibleScreen, activeHudKeys, rectInFrame, hudScreenOverride, roundCard } from '../hudDocs';
import { isInteractiveKind, isRenderableKind } from '../hudKinds';
import { fireHudButton, hudOptionsOf } from '../flowRuntime';
import { cameraPreview } from '../cameraPreview';
import { gameState } from '../gameState';
import { gameFeelActive } from '../gameFeel';
import { PANEL_ORDER } from './vrPanelOverlay';
import { gameAnnouncement } from '../gameAnnounce';
import { playGameSound } from '../gameSfx';
import { drawHudElement, roundRect, imageTick } from '../hudCanvasDraw';
import { safeStorage } from '../safeStorage';
// 31 K3: the game shell's pause menu — its pages are drawn onto this board
import {
	shellMenu,
	shellMenuAvailable,
	shellMenuItems,
	gameLevels,
	shellSettingViews,
	shellAccessViews,
	shellLevelTabs,
	shellPageTitle,
	shellListRows,
	shellGameName,
	shellHelpLines,
	pressShellHit,
	toggleShellMenu
} from '../gameShell';
import { titleScreen } from '../gameMenus';
import { gameSettingValues } from '../gameSettings';
import { accessValues } from '../playerAccess'; // 53 (A6): the Accessibility page redraws on a change
import { shellVrRows } from '../shellVrRows'; // 53 (A7): the VR comfort rows on that page
import { drawShellPage, SHELL_STAGE, fitLabel, collectOverflow, drawCaptionStrip, captionStripHeight, CAPTION_STRIP_W } from '../shellPanelDraw';
// 53 (A6): the caption lines, head-locked under the view
import { activeCaptions, captionsShown, subtitleLines, subtitleTexts } from '../captions';
// 77 C1: subtitle cues may hold line breaks and run long — one strip row per wrapped line
import { splitCaption } from '../sequenceCore';
import { liveLines, liveCaptionsShown } from '../liveCaptions';
import { userdata } from '../../stores/appStore';
// 31 K3 G3: Show FPS in the headset (the HUD band + the wrist)
import { fpsReading, fpsText, noteXrFrame, perfStatsShown } from '../fpsMeter';
import { vignetteFrame } from '../comfortVignette';
// 36 B12: the playing HUD on a curved band (it replaced the head-locked top strip)
import { vrHudFrame, hideVrHud } from './vrHud';
import { vrHudPlacement, setVrHudPlacement, cycleVrHudPlacement, placementLabel } from './vrHudPrefs';

/** the HUD's authoring reference — the editor artboard's stage */
export const STAGE_W = 1280;
export const STAGE_H = 720;
/** the panel's footer (our own buttons), in stage pixels */
export const FOOTER_H = 96;
const PANEL_DIST = 1.2;
const PANEL_DROP = 0.22; // below the eyes: chest height
const FOLLOW_DEG = 35;
const SETTLE_DEG = 2;
const WRIST_W = 0.15;

/** the board canvas's pixels per stage pixel. 33 X1: 2, i.e. 1250 texels per metre — a Quest
 * 3's ~25 px per degree at 1.2 m wants ~1190 (`texelRatio`); the 1.5 this was (937 per metre)
 * magnified every board texel 1.27x, a soft board on a sharp eye buffer */
const SCALE = 2;
/** 33 X1: the wrist card is drawn at this many canvas px per layout px (320x300 layout): at
 * ~0.4 m a Quest 3 wants ~3600 texels per metre and 320 px over 0.15 m was 2133 (0.6x) */
const WRIST_RES = 2;
/** a Quest 3's display density at the centre of the lens, px per degree (Meta's figure) */
export const HEADSET_PPD = 25;

/**
 * 33 X1: how many canvas texels fall on one headset pixel at `distance` — 1 or more is crisp
 * (no magnification), under 1 is a texture stretched over more pixels than it has. Pure.
 * @param {number} canvasPx texels across the surface @param {number} worldW metres across
 * @param {number} distance metres from the eye @param {number} [ppd]
 */
export function texelRatio(canvasPx, worldW, distance, ppd = HEADSET_PPD) {
	const texelsPerMetre = canvasPx / worldW;
	const pixelsPerMetre = (ppd * 180) / Math.PI / Math.max(0.05, distance);
	return texelsPerMetre / pixelsPerMetre;
}

/* ------------------------------------------------------------ the classification --- */

/** a screen the PANEL shows (a menu, a pause, a results card) rather than the wrist
 * @param {any} screen */
export function isPanelScreen(screen) {
	if (!screen) return false;
	if (screen.input === 'menu') return true;
	if (['menu', 'paused', 'over'].includes(String(screen.showWhile ?? ''))) return true;
	return (screen.elements ?? []).some((/** @type {any} */ el) => isInteractiveKind(el.kind) && el.enabled !== false);
}

/** kinds with no VR form on the board (a crosshair, a plot, the debug pill, module DOM) */
const NO_VR_FORM = new Set(['crosshair', 'minimap', 'debug', 'custom', 'damageflash']);
/** the board never gets narrower than its footer needs, in stage pixels */
const MIN_CROP_W = 720;
const CROP_PAD = 36;

/**
 * The part of the 1280x720 stage a screen actually USES — the union of its elements'
 * rects, padded, widened to fit the footer. A desktop menu is usually a card in the middle
 * of a transparent screen; drawn whole, the headset saw a wall of empty backdrop with the
 * menu small in its middle (measured on the Towers template). Pure; exported.
 * @param {any} screen @returns {{x: number, y: number, w: number, h: number}}
 */
export function panelCrop(screen) {
	let x0 = Infinity;
	let y0 = Infinity;
	let x1 = -Infinity;
	let y1 = -Infinity;
	for (const el of screen?.elements ?? []) {
		if (!isRenderableKind(el.kind) || NO_VR_FORM.has(el.kind)) continue;
		const r = rectInFrame(el, STAGE_W, STAGE_H);
		x0 = Math.min(x0, r.left);
		y0 = Math.min(y0, r.top);
		x1 = Math.max(x1, r.left + r.w);
		y1 = Math.max(y1, r.top + r.h);
	}
	if (!Number.isFinite(x0)) return { x: 0, y: 0, w: STAGE_W, h: STAGE_H };
	x0 = Math.max(0, x0 - CROP_PAD);
	y0 = Math.max(0, y0 - CROP_PAD);
	x1 = Math.min(STAGE_W, x1 + CROP_PAD);
	y1 = Math.min(STAGE_H, y1 + CROP_PAD);
	let w = x1 - x0;
	if (w < MIN_CROP_W) {
		const cx = (x0 + x1) / 2;
		w = MIN_CROP_W;
		x0 = Math.min(Math.max(0, cx - w / 2), STAGE_W - w);
	}
	return { x: x0, y: y0, w, h: Math.max(120, y1 - y0) };
}

/** metres per stage pixel on the board: a 14 px label reads ~1 degree tall at 1.2 m */
const METRES_PER_PX = 0.0016;

/**
 * The screens on show right now, the HudLayer rule (scene doc + the one keyed by the camera
 * looked through), split into what the panel shows and what the wrist/HUD band show.
 * @returns {{panel: {key: string, screen: any}[], overlay: {key: string, screen: any}[]}}
 */
export function vrScreens() {
	const through = get(cameraPreview)?.uuid ?? null;
	/** @type {{key: string, screen: any}[]} */
	const panel = [];
	/** @type {{key: string, screen: any}[]} */
	const overlay = [];
	for (const key of activeHudKeys(through)) {
		const screen = visibleScreen(key);
		if (!screen) continue;
		(isPanelScreen(screen) ? panel : overlay).push({ key, screen });
	}
	return { panel, overlay };
}

/**
 * The overlay as SHORT LINES — what a score/timer/level card SAYS, readable on a wrist.
 * Pure over (elements, runtime, values); exported for the suites.
 * @param {any[]} elements @param {Record<string, any>} runtime @returns {string[]}
 */
export function overlayLines(elements, runtime) {
	/** @type {string[]} */
	const out = [];
	const sorted = [...elements].sort((a, b) => (a.y ?? 0) - (b.y ?? 0) || (a.x ?? 0) - (b.x ?? 0));
	for (const el of sorted) {
		if (!isRenderableKind(el.kind)) continue;
		const rt = runtime?.[el.id] ?? null;
		if (rt?.hidden) continue; // 102b-hud: Show / Hide Element
		const text = rt?.text !== undefined && rt?.text !== null ? String(rt.text) : String(el.label ?? '');
		if (el.kind === 'text' || el.kind === 'timer' || el.kind === 'richtext' || el.kind === 'panel') {
			const clean = text.replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim();
			if (clean) out.push(clean);
		} else if (el.kind === 'bar' || el.kind === 'progressradial') {
			const value = Number(rt?.value ?? el.value ?? 0);
			const min = Number(rt?.min ?? el.min ?? 0);
			const max = Number(rt?.max ?? el.max ?? 1);
			const pct = max - min > 1e-9 ? Math.round(Math.min(1, Math.max(0, (value - min) / (max - min))) * 100) : 0;
			out.push((text ? text + ' ' : '') + pct + '%');
		} else if (el.kind === 'list') {
			const rows = Array.isArray(rt?.rows) && rt.rows.length ? rt.rows : String(el.rowsText ?? '').split('\n').filter(Boolean);
			if (text) out.push(text);
			for (const row of rows.slice(0, 3)) out.push(String(row));
		}
		if (out.length >= 6) break;
	}
	return out.slice(0, 6);
}

/* --------------------------------------------------------------------- drawing ----- */

/** @typedef {{id: string, key: string, kind: string, x: number, y: number, w: number, h: number, footer?: string}} HitRect */

/**
 * Draw one menu screen + our footer into a 2D context sized (STAGE_W x (STAGE_H+FOOTER_H))
 * * SCALE, and return the pressable rects in CANVAS pixels. `hover` rings the element the
 * laser is on. Pure over its arguments (the DOM is only touched for token colours and
 * image decode); exported for the suites.
 * @param {CanvasRenderingContext2D} g @param {{key: string, screen: any} | null} entry
 * @param {Record<string, any>} runtime @param {{hover?: string | null, hud?: string, mode?: string, crop?: {x: number, y: number, w: number, h: number}, menu?: 'open' | 'available' | null}} [opts]
 * @returns {HitRect[]}
 */
export function drawPanel(g, entry, runtime, opts = {}) {
	const crop = opts.crop ?? { x: 0, y: 0, w: STAGE_W, h: STAGE_H };
	const W = g.canvas.width;
	const H = g.canvas.height;
	const k = W / crop.w;
	g.clearRect(0, 0, W, H);
	// the board: a dark rounded plate, so a screen authored over the game view still reads
	roundRect(g, 0, 0, W, H, 28 * k);
	g.fillStyle = 'rgba(12, 16, 26, 0.9)';
	g.fill();
	g.lineWidth = 3 * k;
	g.strokeStyle = 'rgba(148, 163, 184, 0.55)';
	g.stroke();
	/** @type {HitRect[]} */
	const hits = [];
	const elements = (entry?.screen?.elements ?? []).filter((/** @type {any} */ el) => isRenderableKind(el.kind));
	const sorted = [...elements].sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
	g.save();
	g.beginPath();
	g.rect(0, 0, W, crop.h * k);
	g.clip();
	for (const el of sorted) {
		if (runtime?.[el.id]?.hidden) continue; // 102b-hud: Show / Hide Element
		const r = rectInFrame(el, STAGE_W, STAGE_H);
		const x = (r.left - crop.x) * k;
		const y = (r.top - crop.y) * k;
		const w = r.w * k;
		const h = r.h * k;
		const rt = runtime?.[el.id] ?? null;
		const disabled = el.enabled === false;
		const radius = drawHudElement(g, el, x, y, w, h, k, rt);
		const pressable = isInteractiveKind(el.kind) && !disabled;
		if (pressable) {
			hits.push({ id: el.id, key: entry?.key ?? 'scene', kind: el.kind, x, y, w, h });
			if (opts.hover === el.id) {
				// 31 G5: the laser's button is FILLED as well as ringed — a 4 px outline on a
				// 1.2 m-away board was too faint to tell which button the ray was on
				roundRect(g, x, y, w, h, radius);
				g.fillStyle = 'rgba(95, 208, 255, 0.28)';
				g.fill();
				roundRect(g, x - 4 * k, y - 4 * k, w + 8 * k, h + 8 * k, radius + 4 * k);
				g.lineWidth = 6 * k;
				g.strokeStyle = '#5fd0ff';
				g.stroke();
			}
		}
	}
	g.restore();
	drawFooter(g, crop.h * k, k, opts, hits);
	return hits;
}

/**
 * 33 G5: where the footer's n buttons go on a board W canvas px wide — "Menu" and "HUD"
 * ran OFF the board: three 240-stage-px buttons need 760 while a cropped game menu can be
 * 720 wide, so the row hung past both edges. The buttons keep their natural width when it
 * fits and share the board (inside a side margin) when it does not. Pure; exported.
 * @param {number} W @param {number} k canvas px per stage px @param {number} n
 * @returns {{x: number, w: number}[]}
 */
export function footerLayout(W, k, n) {
	const margin = 32 * k;
	const gap = 20 * k;
	const natural = (n > 2 ? 240 : 300) * k;
	const bw = Math.max(0, Math.min(natural, (W - 2 * margin - (n - 1) * gap) / n));
	const x0 = (W - (n * bw + (n - 1) * gap)) / 2;
	return Array.from({ length: n }, (_, i) => ({ x: x0 + i * (bw + gap), w: bw }));
}

/**
 * The footer: OUR buttons, always there — 31 K3's Menu (while a game offers the pause
 * menu), Edit mode and the HUD placement (36 B12). @param {CanvasRenderingContext2D} g @param {number} fy
 * @param {number} k @param {{hover?: string | null, hud?: string, menu?: 'open' | 'available' | null}} opts
 * @param {HitRect[]} hits
 */
function drawFooter(g, fy, k, opts, hits) {
	const W = g.canvas.width;
	g.fillStyle = 'rgba(255,255,255,0.06)';
	g.fillRect(0, fy, W, 2 * k);
	const buttons = [
		...(opts.menu ? [{ id: 'menu', label: opts.menu === 'open' ? 'Close menu' : 'Menu' }] : []),
		{ id: 'edit', label: 'Edit mode' },
		{ id: 'hud', label: 'HUD: ' + placementLabel(opts.hud ?? 'head') }
	];
	const bh = 60 * k;
	const slots = footerLayout(W, k, buttons.length);
	buttons.forEach((b, i) => {
		const { x: bx, w: bw } = slots[i];
		const by = fy + (FOOTER_H * k - bh) / 2;
		roundRect(g, bx, by, bw, bh, 12 * k);
		g.fillStyle = opts.hover === 'footer:' + b.id ? '#1e4a63' : b.id === 'edit' ? '#1f2937' : '#111827';
		g.fill();
		g.lineWidth = (opts.hover === 'footer:' + b.id ? 5 : 2) * k;
		g.strokeStyle = opts.hover === 'footer:' + b.id ? '#5fd0ff' : 'rgba(148,163,184,0.6)';
		g.stroke();
		g.fillStyle = '#f3f4f6';
		g.textAlign = 'center';
		g.textBaseline = 'middle';
		g.fillText(fitLabel(g, b.label, bw - 24 * k, 600, 26 * k), bx + bw / 2, by + bh / 2);
		hits.push({ id: 'footer:' + b.id, key: '', kind: 'footer', footer: b.id, x: bx, y: by, w: bw, h: bh });
	});
}

/** the dark plate under a menu page @param {CanvasRenderingContext2D} g @returns {number} canvas px per stage px */
function shellPlate(g) {
	const W = g.canvas.width;
	const H = g.canvas.height;
	const k = W / SHELL_STAGE.w;
	g.clearRect(0, 0, W, H);
	roundRect(g, 0, 0, W, H, 28 * k);
	g.fillStyle = 'rgba(12, 16, 26, 0.94)';
	g.fill();
	g.lineWidth = 3 * k;
	g.strokeStyle = 'rgba(148, 163, 184, 0.55)';
	g.stroke();
	return k;
}

/**
 * 31 K3: the pause menu page on the board (plate + page + footer), hits returned.
 * @param {CanvasRenderingContext2D} g @param {{hover?: string | null, hud?: string}} opts
 * @returns {HitRect[]}
 */
export function drawShellPanel(g, opts = {}) {
	const k = shellPlate(g);
	/** @type {HitRect[]} */
	const hits = /** @type {HitRect[]} */ (drawShellPage(g, shellModel(), { k, hover: opts.hover }));
	drawFooter(g, SHELL_STAGE.h * k, k, { ...opts, menu: 'open' }, hits);
	return hits;
}

/**
 * The game's title page (vr/vrTitle.js, a lazy chunk), handed over when a game with a title screen first runs in a
 * headset. `model` is asked once a frame and answers the same object until something changed (`rev`).
 * @type {{model: () => any, press: (id: string) => boolean} | null}
 */
let titlePart = null;
/** @param {{model: () => any, press: (id: string) => boolean} | null} part */
export function registerBoardTitle(part) {
	titlePart = part;
}
/** is the title page on the board? A press beside it must not reach the game behind it. */
export function boardTitleUp() {
	return !!titlePart && get(titleScreen).open;
}

/** the title page on the board: the plate and the page, no footer. Its hits wear the key 'title'
 * @param {CanvasRenderingContext2D} g @param {any} model @param {string | null} hovered @returns {HitRect[]} */
function drawTitlePanel(g, model, hovered) {
	const k = shellPlate(g);
	return /** @type {HitRect[]} */ (drawShellPage(g, model, { k, hover: hovered })).map((hit) => ({ ...hit, key: 'title' }));
}

/** the model both renderers share, for the headset */
function shellModel() {
	const menu = get(shellMenu);
	const levels = get(gameLevels);
	return {
		page: menu.page,
		title: shellPageTitle(menu.page),
		subtitle: shellGameName(),
		items: shellMenuItems({ vr: true }),
		levels: levels ? { list: levels.list, current: levels.current } : null,
		tabs: shellLevelTabs(), // 33 (G3)
		levelPage: menu.levelPage ?? null,
		settings: shellSettingViews({ vr: true }),
		// 53 (A6): the player's rows; 53 (A7): + the headset's comfort rows (device settings)
		access: [...shellAccessViews({ vr: true }), ...(shellVrRows()?.rows() ?? [])],
		help: shellHelpLines({ vr: true }),
		// 92 (GC5/GC8): Save / Load game and Join requests as rows of presses
		list: shellListRows()
	};
}

/** a line cut to fit `max` pixels with an ellipsis @param {CanvasRenderingContext2D} g
 * @param {string} text @param {number} max */
function fitText(g, text, max) {
	if (g.measureText(text).width <= max) return text;
	let lo = 0;
	let hi = text.length;
	while (lo < hi) {
		const mid = (lo + hi + 1) >> 1;
		if (g.measureText(text.slice(0, mid) + '…').width <= max) lo = mid;
		else hi = mid - 1;
	}
	return text.slice(0, lo).trimEnd() + '…';
}

/**
 * A compact card of lines (+ optional footer buttons) — the wrist and the
 * banner are all this. Returns the pressable rects.
 * @param {CanvasRenderingContext2D} g @param {string[]} lines
 * @param {{title?: string, row?: boolean, buttons?: boolean, hud?: string, hover?: string | null, big?: boolean, color?: string, menu?: 'open' | 'available' | null, res?: number}} [opts]
 * @returns {HitRect[]}
 */
export function drawCard(g, lines, opts = {}) {
	// 33 X1: `res` draws the same LAYOUT at res canvas px per layout px (the wrist card), hits
	// returned in canvas px like every other surface
	const res = Math.max(1, Number(opts.res) || 1);
	g.setTransform(res, 0, 0, res, 0, 0);
	try {
		const hits = drawCardAt(g, g.canvas.width / res, g.canvas.height / res, lines, opts);
		return res === 1 ? hits : hits.map((r) => ({ ...r, x: r.x * res, y: r.y * res, w: r.w * res, h: r.h * res }));
	} finally {
		g.setTransform(1, 0, 0, 1, 0, 0);
	}
}

/** drawCard in layout units W x H @param {CanvasRenderingContext2D} g @param {number} W
 * @param {number} H @param {string[]} lines @param {any} opts @returns {HitRect[]} */
function drawCardAt(g, W, H, lines, opts) {
	g.clearRect(0, 0, W, H);
	roundRect(g, 0, 0, W, H, Math.min(24, H / 4));
	g.fillStyle = 'rgba(12, 16, 26, 0.86)';
	g.fill();
	g.lineWidth = 2;
	g.strokeStyle = 'rgba(148, 163, 184, 0.5)';
	g.stroke();
	g.fillStyle = opts.color ?? '#f3f4f6';
	g.textBaseline = 'middle';
	/** @type {HitRect[]} */
	const hits = [];
	if (opts.big) {
		g.textAlign = 'center';
		g.font = `800 ${Math.round(H * 0.42)}px system-ui, sans-serif`;
		g.fillText(fitText(g, lines[0] ?? '', W - 40), W / 2, lines[1] ? H * 0.4 : H / 2);
		if (lines[1]) {
			g.font = `500 ${Math.round(H * 0.16)}px system-ui, sans-serif`;
			g.fillStyle = '#e5e7eb';
			g.fillText(lines[1], W / 2, H * 0.78);
		}
		return hits;
	}
	if (opts.row) {
		g.textAlign = 'center';
		g.font = `600 ${Math.round(H * 0.46)}px system-ui, sans-serif`;
		g.fillText(fitText(g, lines.join('   ·   '), W - 24), W / 2, H / 2);
		return hits;
	}
	const pad = 18;
	const footer = opts.buttons ? 64 : 0;
	const rows = Math.max(1, lines.length + (opts.title ? 1 : 0));
	const rowH = Math.min(52, (H - footer - pad * 2) / rows);
	let y = pad + rowH / 2;
	g.textAlign = 'left';
	if (opts.title) {
		g.font = `700 ${Math.round(rowH * 0.62)}px system-ui, sans-serif`;
		g.fillStyle = '#93c5fd';
		g.fillText(opts.title, pad, y);
		y += rowH;
	}
	g.fillStyle = '#f3f4f6';
	g.font = `600 ${Math.round(rowH * 0.62)}px system-ui, sans-serif`;
	for (const line of lines) {
		g.fillText(fitText(g, line, W - pad * 2), pad, y);
		y += rowH;
	}
	if (opts.buttons) {
		const labels = [
			...(opts.menu ? [{ id: 'menu', label: opts.menu === 'open' ? 'Close' : 'Menu' }] : []),
			{ id: 'edit', label: 'Edit' },
			{ id: 'hud', label: 'HUD: ' + placementLabel(opts.hud ?? 'head') }
		];
		const bw = (W - pad * (labels.length + 1)) / labels.length;
		labels.forEach((b, i) => {
			const bx = pad + i * (bw + pad);
			const by = H - footer + 8;
			roundRect(g, bx, by, bw, footer - 22, 10);
			g.fillStyle = '#1f2937';
			g.fill();
			g.lineWidth = opts.hover === 'footer:' + b.id ? 4 : 2;
			g.strokeStyle = opts.hover === 'footer:' + b.id ? '#5fd0ff' : 'rgba(148,163,184,0.6)';
			g.stroke();
			g.fillStyle = '#f3f4f6';
			g.textAlign = 'center';
			g.fillText(fitLabel(g, b.label, bw - 12, 600, labels.length > 2 ? 18 : 22, 12), bx + bw / 2, by + (footer - 22) / 2);
			hits.push({ id: 'footer:' + b.id, key: '', kind: 'footer', footer: b.id, x: bx, y: by, w: bw, h: footer - 22 });
		});
	}
	return hits;
}

/* ------------------------------------------------------------------ the meshes ----- */

/**
 * @typedef {{name: string, mesh: THREE.Mesh, canvas: HTMLCanvasElement, g: CanvasRenderingContext2D,
 *   texture: THREE.CanvasTexture, w: number, h: number, hits: HitRect[], sig: string, overflow?: string[]}} Surface
 */

/** @type {Record<string, Surface>} */
const surfaces = {};

/** @param {string} name @param {number} pxW @param {number} pxH @param {number} worldW */
function surface(name, pxW, pxH, worldW) {
	let s = surfaces[name];
	const scene = /** @type {any} */ (get(globalScene));
	if (!s) {
		const canvas = document.createElement('canvas');
		canvas.width = pxW;
		canvas.height = pxH;
		const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
		const texture = new THREE.CanvasTexture(canvas);
		texture.colorSpace = THREE.SRGBColorSpace;
		texture.anisotropy = 4;
		const worldH = (worldW * pxH) / pxW;
		const mesh = new THREE.Mesh(
			new THREE.PlaneGeometry(worldW, worldH),
			new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide })
		);
		// 36 B12: three draws a transparent DoubleSide material in TWO passes (back faces, then
		// front) — two draw calls for a flat card that has no back-face ordering to get right
		/** @type {any} */ (mesh.material).forceSinglePass = true;
		mesh.name = name;
		// 31 K2: the overlay order, after the panel depth clear (vrPanelOverlay) — its own
		// depthTest:false stays, so it is over the scene with or without the clear
		mesh.renderOrder = PANEL_ORDER;
		mesh.visible = false;
		mesh.frustumCulled = false;
		mesh.userData.localOnly = true;
		s = { name, mesh, canvas, g, texture, w: worldW, h: worldH, hits: [], sig: '' };
		surfaces[name] = s;
	}
	if (scene && s.mesh.parent !== scene) scene.add(s.mesh);
	return s;
}

/** give a surface a new canvas size and world size (a new crop) @param {Surface} s
 * @param {number} pxW @param {number} pxH @param {number} worldW */
function resizeSurface(s, pxW, pxH, worldW) {
	if (s.canvas.width === pxW && s.canvas.height === pxH && Math.abs(s.w - worldW) < 1e-6) return;
	s.canvas.width = pxW;
	s.canvas.height = pxH;
	// a CanvasTexture keeps its GPU allocation at the OLD size unless it is disposed
	s.texture.dispose();
	s.texture.needsUpdate = true;
	s.w = worldW;
	s.h = (worldW * pxH) / pxW;
	s.mesh.geometry.dispose();
	s.mesh.geometry = new THREE.PlaneGeometry(s.w, s.h);
}

/* -------------------------------------------------------------------- the state ---- */

/** 30b's strip switch, kept for callers that still say it: on = the HUD in front of you
 * (follows the head), off = the wrist card only. The setting is vrHudPrefs' now.
 * @param {boolean} on */
export function setVrStrip(on) {
	setVrHudPlacement(on ? 'head' : 'wrist');
}

const panelYaw = { value: NaN, following: false };
/** the laser's current panel target per controller slot, for the hover ring */
const hover = /** @type {(string | null)[]} */ ([null, null]);
const debug = { presses: 0, pokes: 0, lastPress: /** @type {string | null} */ (null), edits: 0 };

const _head = new THREE.Vector3();
const _headQ = new THREE.Quaternion();
const _fwd = new THREE.Vector3();
const _up = new THREE.Vector3();
const _v = new THREE.Vector3();
const _e = new THREE.Euler();

/** the headset's world pose @returns {{position: THREE.Vector3, quaternion: THREE.Quaternion} | null} */
function headPose() {
	const renderer = /** @type {any} */ (get(globalRenderer));
	if (!renderer?.xr?.isPresenting) return null;
	const cam = renderer.xr.getCamera();
	cam.updateMatrixWorld?.(true);
	cam.getWorldPosition(_head);
	cam.getWorldQuaternion(_headQ);
	return { position: _head, quaternion: _headQ };
}

/** @param {THREE.Quaternion} q yaw of a quaternion (radians) */
function yawOf(q) {
	_e.setFromQuaternion(q, 'YXZ');
	return _e.y;
}

/**
 * Where the panel should yaw: it FOLLOWS lazily, with HYSTERESIS — a glance inside
 * FOLLOW_DEG leaves it alone, and once the head has turned past that the panel eases ALL
 * the way back in front (stopping at SETTLE_DEG). Without the second half a big turn left
 * it parked FOLLOW_DEG off to the side, forever. Pure over (current, head, dt, state);
 * `state.following` carries the latch between frames. Exported.
 * @param {number} current @param {number} head @param {number} dt seconds
 * @param {{following: boolean}} state
 * @returns {number}
 */
export function followYaw(current, head, dt, state) {
	if (!Number.isFinite(current)) {
		state.following = false;
		return head;
	}
	let d = head - current;
	d = Math.atan2(Math.sin(d), Math.cos(d));
	const off = Math.abs(d);
	if (!state.following && off > (FOLLOW_DEG * Math.PI) / 180) state.following = true;
	if (state.following && off < (SETTLE_DEG * Math.PI) / 180) state.following = false;
	if (!state.following) return current;
	return current + d * Math.min(1, dt * 3);
}

/**
 * One frame of the VR game UI. `opts.head` injects a head pose and `opts.hands` the two
 * controller world poses — the suites drive both; the live frame reads the XR camera and
 * the controllers. Returns what is on show.
 * @param {{head?: {position: any, quaternion: any} | null, hands?: ({position: any, quaternion: any} | null)[], dt?: number, force?: boolean}} [opts]
 */
export function vrGamePanelFrame(opts = {}) {
	const head = opts.head === undefined ? headPose() : opts.head;
	// 31 K3 G3: a LIVE XR frame (not a suite's synthetic head) is the FPS meter's VR source
	if (opts.head === undefined && head) noteXrFrame();
	// 31 K3: the comfort vignette rides the same per-frame call (it frames the view)
	vignetteFrame(head, opts.dt ?? 1 / 72);
	const live = !!head && (opts.force || gameFeelActive());
	// the title stands in front of the game: its menus and its score wait behind it
	const titleUp = live && boardTitleUp();
	const { panel, overlay } = live && !titleUp ? vrScreens() : { panel: [], overlay: [] };
	const runtime = get(hudRuntime);
	const hudAt = get(vrHudPlacement);
	void get(hudDocs);
	void get(hudScreenOverride);
	void get(gameState);

	// ---- the panel (31 K3: the pause menu, when open, takes the board over the game's screen)
	const shellOpen = live && get(shellMenu).open;
	const title = titleUp && !shellOpen ? titlePart?.model() : null;
	const menuOffer = live && !titleUp && shellMenuAvailable() ? 'available' : null;
	const gameEntry = panel[0] ?? null;
	const entry = shellOpen ? { key: 'shell', screen: null } : title ? { key: 'title', screen: null } : gameEntry;
	const crop = shellOpen ? SHELL_STAGE : title ? { ...SHELL_STAGE, h: title.h } : panelCrop(entry?.screen);
	const boardPx = Math.round((crop.h + (title ? 0 : FOOTER_H)) * SCALE);
	const board = surface('vr-game-panel', Math.round(crop.w * SCALE), boardPx, crop.w * METRES_PER_PX);
	board.mesh.visible = !!entry;
	if (entry && head) {
		const sig = shellOpen
			? JSON.stringify(['shell', get(shellMenu), get(gameLevels)?.list, get(gameLevels)?.current, get(gameSettingValues), get(accessValues), shellVrRows()?.rows().map((r) => r.display), hover, hudAt])
			: title
				? JSON.stringify(['title', title.rev, hover])
				: JSON.stringify([entry.key, entry.screen, runtime, hover, hudAt, imageTick(), valuesSig(entry.screen), menuOffer, get(accessValues).hudText]);
		if (sig !== board.sig) {
			board.sig = sig;
			resizeSurface(board, Math.round(crop.w * SCALE), boardPx, crop.w * METRES_PER_PX);
			[board.hits, board.overflow] = collectOverflow(() =>
				shellOpen
					? drawShellPanel(board.g, { hover: hover[0] ?? hover[1], hud: hudAt })
					: title
						? drawTitlePanel(board.g, title, hover[0] ?? hover[1])
						: drawPanel(board.g, entry, runtime, { hover: hover[0] ?? hover[1], hud: hudAt, crop, menu: menuOffer })
			);
			board.texture.needsUpdate = true;
		}
		const headYaw = yawOf(head.quaternion);
		panelYaw.value = followYaw(panelYaw.value, headYaw, opts.dt ?? 1 / 72, panelYaw);
		_fwd.set(-Math.sin(panelYaw.value), 0, -Math.cos(panelYaw.value));
		board.mesh.position.copy(head.position).addScaledVector(_fwd, PANEL_DIST);
		board.mesh.position.y = head.position.y - PANEL_DROP;
		board.mesh.rotation.set(-0.12, panelYaw.value, 0, 'YXZ');
		board.mesh.updateMatrixWorld(true);
	} else if (!entry) panelYaw.value = NaN; // a new menu appears straight ahead

	// ---- the wrist (the overlay lines; there even with none) + the HUD band
	const lines = overlayLines(
		overlay.flatMap((o) => o.screen.elements ?? []),
		runtime
	);
	// 31 K3 G3: this game's Show FPS puts the counter FIRST on the HUD band and the wrist
	// 33 Q1: not twice — with the app-wide perf strip on, the head-locked perf strip carries it
	const fps = live && get(gameSettingValues).showFps && !get(perfStatsShown) ? fpsText(get(fpsReading)).main : null;
	// the round that just ended, with this device's best (roundBestRuntime.js): the headset's finish card
	const seen = [...(entry ? [entry] : []), ...overlay].map((o) => o.screen);
	const card = live ? get(roundCard) : null;
	const ended = card?.wanted(seen, get(hudDocs), runtime) ? card.lines : [];
	lines.unshift(...ended);
	if (fps) lines.unshift(fps);
	const wrist = surface('vr-game-wrist', 320 * WRIST_RES, 300 * WRIST_RES, WRIST_W);
	const leftHand = opts.hands?.[0] ?? null;
	if (live && leftHand) {
		const sig = JSON.stringify([lines, hudAt, hover, menuOffer, shellOpen]);
		if (sig !== wrist.sig) {
			// a line count change re-sizes the card
			wrist.sig = sig;
			[wrist.hits, wrist.overflow] = collectOverflow(() =>
				drawCard(wrist.g, lines.length ? lines : ['No score yet'], {
					title: 'Game',
					buttons: true,
					hud: hudAt,
					hover: hover[0] ?? hover[1],
					menu: menuOffer ? (shellOpen ? 'open' : 'available') : null,
					res: WRIST_RES
				})
			);
			wrist.texture.needsUpdate = true;
		}
		// up the forearm, facing up off it — clear of 30b-vr-modes' mode label, which sits on
		// the same controller at (0, 0.03, 0.07)
		_v.set(-0.01, 0.035, 0.21).applyQuaternion(leftHand.quaternion).add(leftHand.position);
		wrist.mesh.position.copy(_v);
		wrist.mesh.quaternion.copy(leftHand.quaternion).multiply(WRIST_TILT);
		wrist.mesh.updateMatrixWorld(true);
		// shown when the card's face points at the head ("turn the wrist to read")
		_up.set(0, 0, 1).applyQuaternion(wrist.mesh.quaternion);
		_v.copy(head ? head.position : _v).sub(wrist.mesh.position).normalize();
		wrist.mesh.visible = _up.dot(_v) > 0.35;
	} else wrist.mesh.visible = false;

	// 36 B12: the playing screen on the curved band (head / world); 'wrist' = the card only
	const band = vrHudFrame({ head, overlay, runtime, live, dt: opts.dt, extra: [fps, ...ended].filter(Boolean).join('   ') || null, menu: !!menuOffer });

	// ---- the announce banner (head-locked; shown in any mode while presenting)
	const note = get(gameAnnouncement);
	const banner = surface('vr-game-announce', 1024, 256, 0.95);
	banner.mesh.visible = !!head && !!note;
	if (banner.mesh.visible && head && note) {
		const sig = JSON.stringify([note.id, note.text, note.sub, note.color]);
		if (sig !== banner.sig) {
			banner.sig = sig;
			drawCard(banner.g, [note.text, note.sub].filter(Boolean), { big: true, color: note.color });
			banner.texture.needsUpdate = true;
		}
		headLocked(banner.mesh, head, 1.5, 0.12);
		const left = note.at + note.ms - Date.now();
		/** @type {any} */ (banner.mesh.material).opacity = Math.max(0, Math.min(1, left / 300));
	}
	// ---- 53 (A6): captions — head-locked low in the view, the player's caption size
	// 77 C1: subtitles (caption-track cues) first, for everyone; the bus lines for Captions-on players
	// 77 C3: then live subtitles of voice chat ("Name: text"), for viewers who keep them on
	const liveRows = head && get(liveCaptionsShown) ? get(liveLines).map((l) => `${(get(userdata) ?? []).find((/** @type {any} */ u) => u[0] === l.speaker)?.[1] || 'Peer'}: ${l.text}`) : [];
	const caps = head ? [...subtitleTexts(get(subtitleLines)).flatMap((t) => splitCaption(t, 56)), ...liveRows.flatMap((t) => splitCaption(t, 56)), ...(get(captionsShown) ? get(activeCaptions).map((c) => c.text) : [])].slice(0, 6) : [];
	const size = String(get(accessValues).captionSize ?? 'medium');
	const captionPx = [CAPTION_STRIP_W, captionStripHeight(caps.length, size)];
	const strip = surface('vr-game-captions', captionPx[0], captionPx[1], 1.1);
	strip.mesh.visible = caps.length > 0;
	if (strip.mesh.visible && head) {
		const sig = JSON.stringify([caps, size]);
		if (sig !== strip.sig) {
			strip.sig = sig;
			resizeSurface(strip, captionPx[0], captionPx[1], 1.1);
			drawCaptionStrip(strip.g, caps, size);
			strip.texture.needsUpdate = true;
		}
		headLocked(strip.mesh, head, 1.5, -0.36);
	}
	return {
		panel: board.mesh.visible ? entry?.screen?.id ?? null : null,
		lines,
		wrist: wrist.mesh.visible,
		hud: band.visible,
		banner: banner.mesh.visible,
		captions: strip.mesh.visible ? caps : []
	};
}

const WRIST_TILT = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));

/** @param {any} screen the values a menu's inputs hold (a toggle flip must redraw) */
function valuesSig(screen) {
	return (screen?.elements ?? []).filter((/** @type {any} */ el) => isInteractiveKind(el.kind)).map((/** @type {any} */ el) => hudValueOf(el.id, el.value));
}

/** @param {THREE.Object3D} mesh @param {{position: any, quaternion: any}} head @param {number} dist @param {number} up */
function headLocked(mesh, head, dist, up) {
	_fwd.set(0, 0, -1).applyQuaternion(head.quaternion);
	_up.set(0, 1, 0).applyQuaternion(head.quaternion);
	mesh.position.copy(head.position).addScaledVector(_fwd, dist).addScaledVector(_up, up);
	mesh.quaternion.copy(head.quaternion);
	mesh.updateMatrixWorld(true);
}

/* ---------------------------------------------------------------- interaction ----- */

/** @typedef {{surface: string, hit: HitRect, point: THREE.Vector3, distance: number}} PanelTarget */

/** @param {Surface} s @param {THREE.Vector2} uv @returns {HitRect | null} */
function hitAtUv(s, uv) {
	const px = uv.x * s.canvas.width;
	const py = (1 - uv.y) * s.canvas.height;
	return s.hits.find((r) => px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) ?? null;
}

/**
 * What a ray points at on the panel or the wrist — a pressable rect or null. Exported for
 * the sweep (P4) and the suites.
 * @param {THREE.Raycaster} ray @returns {PanelTarget | null}
 */
export function panelTargetAlong(ray) {
	/** @type {PanelTarget | null} */
	let best = null;
	for (const name of ['vr-game-panel', 'vr-game-wrist']) {
		const s = surfaces[name];
		if (!s?.mesh.visible) continue;
		const hit = ray.intersectObject(s.mesh, false)[0];
		if (!hit?.uv) continue;
		const rect = hitAtUv(s, hit.uv);
		if (rect && (!best || hit.distance < best.distance)) best = { surface: name, hit: rect, point: hit.point.clone(), distance: hit.distance };
	}
	return best;
}

/**
 * The laser's hover ring for slot `index` (redraws the board when it changes).
 * @param {number} index @param {THREE.Raycaster | null} ray @returns {PanelTarget | null}
 */
export function panelHover(index, ray) {
	const target = ray ? panelTargetAlong(ray) : null;
	hover[index] = target?.hit.id ?? null;
	return target;
}

/**
 * PRESS a panel target — the desktop press verbatim. Returns true when something acted.
 * @param {PanelTarget} target @param {{source?: string, u?: number}} [opts]
 */
export function pressPanelTarget(target, opts = {}) {
	const hit = target?.hit;
	if (!hit) return false;
	debug.presses++;
	debug.lastPress = hit.id;
	playGameSound('click', target.point ? target.point.toArray() : null);
	// 53 (A7): a VR comfort row on the Accessibility page (shell:vrset:<id>:<prev|next>)
	if (hit.kind === 'shell' && hit.id.startsWith('shell:vrset:')) {
		const parts = hit.id.split(':');
		return shellVrRows()?.press(parts[2], parts[3] === 'prev' ? -1 : 1) ?? false;
	}
	if (hit.key === 'title') return titlePart?.press(hit.id) ?? false;
	if (hit.kind === 'shell') return pressShellHit(hit.id);
	if (hit.kind === 'footer') {
		if (hit.footer === 'menu') {
			toggleShellMenu();
			return true;
		}
		if (hit.footer === 'edit') {
			debug.edits++;
			// the ONE Edit/Interact switch (30b-vr-modes' Y button calls it too); the store
			// write is the whole of leaving Interact, the rest re-seats a desktop gizmo
			setEditorMode('edit');
		} else if (hit.footer === 'hud') cycleVrHudPlacement();
		return true;
	}
	const el = elementOf(hit);
	if (!el) return false;
	if (el.kind === 'button') fireHudButton(el.id);
	else if (el.kind === 'toggle') {
		setHudValue(el.id, !hudValueOf(el.id, el.value), { shared: !!el.shared });
		fireHudButton(el.id);
	} else if (el.kind === 'slider') {
		const min = Number(el.min ?? 0);
		const max = Number(el.max ?? 100);
		const step = Number(el.step || 1);
		const u = Number.isFinite(opts.u) ? Number(opts.u) : 0.5;
		const raw = min + (max - min) * Math.min(1, Math.max(0, u));
		setHudValue(el.id, Math.round(raw / step) * step, { shared: !!el.shared });
	} else if (el.kind === 'dropdown' || el.kind === 'tabs') {
		const options = hudOptionsOf(el.id, el);
		if (!options.length) return false;
		if (el.kind === 'tabs') {
			const at = Math.max(0, Math.round(Number(hudValueOf(el.id, el.value ?? 0))));
			setHudValue(el.id, (at + 1) % options.length, { shared: !!el.shared });
		} else {
			const held = String(hudValueOf(el.id, el.value ?? options[0]));
			setHudValue(el.id, options[(Math.max(0, options.indexOf(held)) + 1) % options.length], { shared: !!el.shared });
		}
	} else fireHudButton(el.id); // a module kind with sub-presses: its own id pulses
	return true;
}

/** @param {HitRect} hit */
function elementOf(hit) {
	for (const { screen } of vrScreens().panel) {
		const el = (screen.elements ?? []).find((/** @type {any} */ e) => e.id === hit.id);
		if (el) return el;
	}
	return null;
}

/** the u (0..1 across the rect) of a panel target — a slider's value @param {PanelTarget} target */
export function uAcross(target) {
	const s = surfaces[target.surface];
	if (!s) return 0.5;
	const local = s.mesh.worldToLocal(target.point.clone());
	const px = (local.x / s.w + 0.5) * s.canvas.width;
	return (px - target.hit.x) / Math.max(1, target.hit.w);
}

/* ------------------------------------------------------------------------ poke ---- */

/** a tip is TOUCHING within this of the plane; it must back off past RELEASE to re-arm */
const POKE_TOUCH = 0.018;
const POKE_RELEASE = 0.04;
const pokeArmed = [true, true];

/**
 * One frame of the fingertip / controller-tip POKE for slot `index`: pushing the tip
 * through a button presses it once; pulling back re-arms. Returns the pressed target.
 * @param {number} index @param {THREE.Vector3 | null} tip world position
 * @returns {PanelTarget | null}
 */
export function pokeFrame(index, tip) {
	if (!tip) return null;
	let pressed = null;
	let nearest = Infinity;
	for (const name of ['vr-game-panel', 'vr-game-wrist']) {
		const s = surfaces[name];
		if (!s?.mesh.visible) continue;
		const local = s.mesh.worldToLocal(tip.clone());
		if (Math.abs(local.x) > s.w / 2 || Math.abs(local.y) > s.h / 2) continue;
		const depth = Math.abs(local.z);
		nearest = Math.min(nearest, depth);
		if (depth > POKE_TOUCH || !pokeArmed[index]) continue;
		const uv = new THREE.Vector2(local.x / s.w + 0.5, local.y / s.h + 0.5);
		const rect = hitAtUv(s, uv);
		if (!rect) continue;
		const target = { surface: name, hit: rect, point: tip.clone(), distance: 0 };
		pokeArmed[index] = false;
		debug.pokes++;
		pressPanelTarget(target, { source: 'poke', u: uAcross(target) });
		pressed = target;
	}
	if (nearest > POKE_RELEASE) pokeArmed[index] = true;
	return pressed;
}

/** @returns {{presses: number, pokes: number, lastPress: string | null, edits: number, hover: (string | null)[], hud: string, hits: Record<string, HitRect[]>, overflow: string[]}} */
export function vrGamePanelDebug() {
	/** @type {Record<string, HitRect[]>} */
	const hits = {};
	for (const [name, s] of Object.entries(surfaces)) hits[name] = s.hits.map((h) => ({ ...h }));
	// 33 G5: the labels the visible surfaces had to cut to fit (a layout defect)
	const overflow = Object.values(surfaces).flatMap((s) => (s.mesh.visible ? (s.overflow ?? []).map((t) => s.name + ': ' + t) : []));
	return { ...debug, hover: [...hover], hud: get(vrHudPlacement), hits, overflow };
}

/** the surfaces' meshes (suites read visibility, poses and canvases) @param {string} name */
export function vrGameSurface(name) {
	const s = surfaces[name];
	// 53: + the pressable rects (the suites press them through pressPanelTarget)
	return s ? { mesh: s.mesh, canvas: s.canvas, hits: s.hits } : null;
}

/** Hide everything (the session ended, the player left the game). */
export function hideVrGamePanel() {
	for (const s of Object.values(surfaces)) s.mesh.visible = false;
	hideVrHud();
	hover[0] = hover[1] = null;
	panelYaw.value = NaN;
}
