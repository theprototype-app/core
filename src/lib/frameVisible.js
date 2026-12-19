// Frame in the visible area (2.3.x, owner GO 19 Dec). With Settings > Interface > "Frame in the
// visible area" ON, Focus / Frame (F, the menus, a double-click) and the AI's camera frame put the
// object in the middle of the part of the viewport the EDGE panels leave free (the sidebar columns,
// the bottom dock), not the middle of the whole canvas. It is a projection view offset (three's
// camera.setViewOffset, the character panel's `centreOffset`): the orbit target stays the pivot and
// appears at the visible rect's centre, so orbiting still turns the object in place.
//
// While the framed view is untouched, a panel that opens, closes or resizes glides the offset (a
// short ease, no jump) so the object stays centred. The first orbit / pan / zoom (controls `start`),
// a different frame, or the camera drifting from the framed pose ends the follow; the offset then
// stays as it is (it is only a shift of the picture) until the next frame call or until the setting
// goes off, which clears it. OFF = nothing here runs. No-op in VR, on a phone shell, on a screen too
// narrow for side columns, in Play, and while the character panel (the other view-offset user) owns
// the camera. A leaf over the stores; the rect math is characterFraming's.

import { get } from 'svelte/store';
import { viewPrefs } from './viewPrefs';
import { geometry, sidebarsWide } from './sidebars';
import { bottomInset } from './bottomDock';
import { phoneShell } from './ui/phoneShell.js';
import { globalCamera, globalRenderer, orbitControls, isVRMode, isLocked } from '../stores/sceneStore';
import { centreOffset, visibleRect, coversCanvas, lerpOffset } from './avatars/characterFraming';
import { motionMs } from './motion';

/** the glide when a panel opens, closes or resizes, ms (the first frame glides with the camera's fly) */
export const GLIDE_MS = 220;
/** how far the camera may sit from the framed pose before the follow ends, as a share of the framed distance */
const DRIFT = 0.02;

/** @typedef {[number, number, number, number, number, number]} Offset */

/** the framed view the follow keeps centred, or null @type {null | {pos: number[], target: number[], until: number}} */
let follow = null;
/** the offset this module last put on the camera, or null when it owns none @type {Offset | null} */
let owned = null;
let glideToken = 0;
let wired = false;
/** @type {ResizeObserver | null} */
let observer = null;
/** @type {Element | null} */
let observed = null;
/** @type {any} */
let boundControls = null;
let lastKey = '';

/** is the feature on AND meaningful on this screen */
export function frameVisibleActive() {
	if (!get(viewPrefs).frameInVisibleArea) return false;
	if (get(isVRMode) || get(isLocked) === true) return false;
	if (get(phoneShell) || !get(sidebarsWide)) return false;
	return true;
}

/** the renderer's canvas @returns {HTMLElement | null} */
const canvasEl = () => /** @type {any} */ (get(globalRenderer))?.domElement ?? null;

/**
 * The visible area now, in canvas px, with the canvas size it was measured on, or null when there
 * is no canvas.
 * @returns {{rect: import('./avatars/characterFraming').Rect, viewW: number, viewH: number} | null}
 */
export function visibleArea() {
	const el = canvasEl();
	if (!el || typeof window === 'undefined') return null;
	const cr = el.getBoundingClientRect();
	if (cr.width < 2 || cr.height < 2) return null;
	const g = /** @type {any} */ (get(geometry));
	const rect = visibleRect(cr, { w: window.innerWidth, h: window.innerHeight }, { left: g.freeLeft, right: g.freeRight, bottom: get(bottomInset) || 0 });
	return { rect, viewW: cr.width, viewH: cr.height };
}

/** the rect as the AI reads it: whole numbers, canvas px, plus the canvas size @returns {{x: number, y: number, w: number, h: number, canvas: {w: number, h: number}} | null} */
export function visibleAreaForTool() {
	const a = visibleArea();
	if (!a) return null;
	const r = Math.round;
	return { x: r(a.rect.x), y: r(a.rect.y), w: r(a.rect.w), h: r(a.rect.h), canvas: { w: r(a.viewW), h: r(a.viewH) } };
}

/** the offset the camera shows now (full size when it has none) @param {any} cam @param {number} W @param {number} H @returns {Offset} */
function currentOffset(cam, W, H) {
	const v = cam.view;
	return v?.enabled ? [W, H, v.offsetX, v.offsetY, W, H] : [W, H, 0, 0, W, H];
}

/** @param {any} cam @param {Offset} o */
function put(cam, o) {
	cam.setViewOffset(...o);
	cam.updateProjectionMatrix();
	owned = o;
}

/** take our offset off the camera @param {any} [cam] */
function release(cam = get(globalCamera)) {
	glideToken++;
	if (owned && cam?.view?.enabled) {
		cam.clearViewOffset();
		cam.updateProjectionMatrix();
	}
	owned = null;
}

/** another user of the view offset (the character panel, a film jitter that stays) has the camera */
const foreign = (/** @type {any} */ cam) => !owned && !!cam?.view?.enabled;

/**
 * Glide the camera's view offset to the one that centres the view in the visible area.
 * @param {number} ms 0 = at once
 */
function glideToVisible(ms) {
	const cam = /** @type {any} */ (get(globalCamera));
	const area = visibleArea();
	if (!cam || !area || foreign(cam)) return;
	const { rect, viewW: W, viewH: H } = area;
	/** @type {Offset} */
	const to = coversCanvas(rect, W, H) ? [W, H, 0, 0, W, H] : centreOffset(W, H, rect);
	const from = currentOffset(cam, W, H);
	const token = ++glideToken;
	const dur = motionMs(ms);
	const settle = () => {
		// back to nothing: drop the offset instead of keeping an identity one
		if (to[2] === 0 && to[3] === 0) release(cam);
		else put(cam, to);
	};
	if (dur <= 0 || (from[2] === to[2] && from[3] === to[3])) return settle();
	const started = performance.now();
	/** @param {number} now */
	const step = (now) => {
		if (token !== glideToken) return;
		const t = Math.min(Math.max((now - started) / dur, 0), 1);
		const ease = 1 - Math.pow(1 - t, 3);
		if (t >= 1) return settle();
		put(cam, lerpOffset(from, to, ease));
		requestAnimationFrame(step);
	};
	requestAnimationFrame(step);
}

/** the layout the follow reacts to: the rect plus the canvas it sits on */
function layoutKey() {
	const a = visibleArea();
	if (!a) return '';
	const r = Math.round;
	return [r(a.viewW), r(a.viewH), r(a.rect.x), r(a.rect.y), r(a.rect.w), r(a.rect.h)].join('|');
}

/** the camera is still where the frame put it (nobody has moved it since) */
function untouched() {
	if (!follow) return false;
	if (performance.now() < follow.until) return true; // still flying there
	const cam = /** @type {any} */ (get(globalCamera));
	const controls = /** @type {any} */ (get(orbitControls));
	if (!cam || !controls?.target) return false;
	const dist = Math.hypot(follow.pos[0] - follow.target[0], follow.pos[1] - follow.target[1], follow.pos[2] - follow.target[2]) || 1;
	const gap = Math.max(Math.hypot(cam.position.x - follow.pos[0], cam.position.y - follow.pos[1], cam.position.z - follow.pos[2]), Math.hypot(controls.target.x - follow.target[0], controls.target.y - follow.target[1], controls.target.z - follow.target[2]));
	return gap <= dist * DRIFT;
}

/** the layout changed (a panel opened, closed, resized; the canvas resized) */
function onLayout() {
	const key = layoutKey();
	if (key === lastKey) return;
	lastKey = key;
	if (!frameVisibleActive()) return;
	if (follow && !untouched()) follow = null;
	if (follow) glideToVisible(GLIDE_MS);
	else if (owned) {
		// not following any more: the offset stays a shift of the picture, but a canvas resize must keep its size right
		const cam = /** @type {any} */ (get(globalCamera));
		const a = visibleArea();
		if (cam && a && owned && (owned[0] !== a.viewW || owned[1] !== a.viewH)) put(cam, [a.viewW, a.viewH, owned[2], owned[3], a.viewW, a.viewH]);
	}
}

function endFollow() {
	follow = null;
}

/** hook the stores, the canvas and the controls, once the first frame asks @param {any} controls */
function wire(controls) {
	if (!wired) {
		wired = true;
		geometry.subscribe(onLayout);
		bottomInset.subscribe(onLayout);
		viewPrefs.subscribe((p) => {
			if (!p.frameInVisibleArea) {
				follow = null;
				if (owned) release();
			}
		});
		isLocked.subscribe((on) => {
			if (on === true) {
				follow = null;
				if (owned) release();
			}
		});
		isVRMode.subscribe((on) => {
			if (on) {
				follow = null;
				if (owned) release();
			}
		});
		if (typeof window !== 'undefined') window.addEventListener('resize', onLayout);
	}
	if (controls && controls !== boundControls) {
		boundControls?.removeEventListener?.('start', endFollow);
		controls.addEventListener?.('start', endFollow);
		boundControls = controls;
	}
	const el = canvasEl();
	if (el && el !== observed && typeof ResizeObserver !== 'undefined') {
		observer?.disconnect();
		observer = new ResizeObserver(onLayout);
		observer.observe(el);
		observed = el;
	}
}

/**
 * A frame call just sent the camera to `position` looking at `target` (over `ms`): centre that view
 * in the visible area, gliding with the fly, and keep it there while panels come and go. A no-op
 * unless the setting is on and the screen has edge panels to make room for.
 * @param {number[]} position @param {number[]} target @param {number} [ms]
 */
export function noteFrame(position, target, ms = 400) {
	if (!frameVisibleActive()) return;
	const controls = /** @type {any} */ (get(orbitControls));
	wire(controls);
	follow = { pos: position, target, until: performance.now() + motionMs(ms) + 80 };
	lastKey = layoutKey();
	glideToVisible(ms);
}

/** a test seam: forget everything */
export function frameVisibleResetForTest() {
	follow = null;
	owned = null;
	glideToken++;
	lastKey = '';
}
