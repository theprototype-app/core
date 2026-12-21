// 81 X5: editor FLY MODE. Shift+F toggles it: the pointer is locked to the viewport, the mouse looks,
// W A S D move and Q / E go down / up (the same movement as the hold-right-button fly, editorNavigation),
// the wheel sets the speed, and a small chip shows it. Shift+F, Enter or a click leaves it with the new view
// kept; Esc CANCELS: the camera goes back exactly where it was when fly mode started.
// A person's view control: local, never replicated, never saved. A leaf (svelte/store + three).
import { writable, get } from 'svelte/store';

/** @type {import('svelte/store').Writable<boolean>} */
export const flyModeOn = writable(false);
/** Speed multiplier on the editor fly speed (wheel). */
export const flySpeed = writable(1);

export const FLY_SPEED_MIN = 0.1;
export const FLY_SPEED_MAX = 20;
const LOOK_RAD_PER_PX = 0.0022;
/** A blur this close to a lost pointer lock means a tab / window switch, not Esc. */
const BLUR_GRACE_MS = 400;

export function toggleFlyMode() {
	flyModeOn.update((on) => !on);
}
export function exitFlyMode() {
	flyModeOn.set(false);
}

/**
 * One wheel notch up speeds up by 25 %, down slows by 20 % (they undo each other), within the limits.
 * @param {number} speed @param {number} deltaY
 */
export function stepFlySpeed(speed, deltaY) {
	const next = deltaY < 0 ? speed * 1.25 : deltaY > 0 ? speed / 1.25 : speed;
	return Math.min(FLY_SPEED_MAX, Math.max(FLY_SPEED_MIN, Math.round(next * 1000) / 1000));
}

/**
 * Turn the view by a mouse movement: the camera stays where it is and the orbit target swings round it
 * (the editor camera is an OrbitControls whose target is what it looks at). Pitch stops short of straight
 * up and down. Plain spherical maths, so this file needs no three import.
 * @param {any} camera @param {any} controls @param {number} dx @param {number} dy
 */
export function lookBy(camera, controls, dx, dy) {
	const p = camera.position;
	const t = controls.target;
	let x = t.x - p.x;
	let y = t.y - p.y;
	let z = t.z - p.z;
	let len = Math.hypot(x, y, z);
	if (len < 1e-4) {
		x = 0;
		y = 0;
		z = -1;
		len = 1;
	}
	const dist = Math.max(len, 0.5);
	// the same angles three's Spherical uses: theta round Y from +Z, phi down from +Y
	let theta = Math.atan2(x, z) - dx * LOOK_RAD_PER_PX;
	const phi = Math.min(Math.PI - 0.02, Math.max(0.02, Math.acos(Math.min(1, Math.max(-1, y / len))) + dy * LOOK_RAD_PER_PX));
	const sinPhi = Math.sin(phi);
	t.set(p.x + dist * sinPhi * Math.sin(theta), p.y + dist * Math.cos(phi), p.z + dist * sinPhi * Math.cos(theta));
	controls.update?.();
}

/**
 * The view to go back to on Esc: camera position + rotation and the orbit target.
 * @param {any} camera @param {any} controls
 */
export function snapshotView(camera, controls) {
	if (!camera || !controls) return null;
	return {
		position: camera.position.clone(),
		quaternion: camera.quaternion?.clone?.() ?? null,
		target: controls.target.clone()
	};
}

/**
 * Put the camera back as snapshotView saw it.
 * @param {any} camera @param {any} controls @param {ReturnType<typeof snapshotView>} view
 */
export function restoreView(camera, controls, view) {
	if (!view || !camera || !controls) return;
	camera.position.copy(view.position);
	if (view.quaternion) camera.quaternion.copy(view.quaternion);
	controls.target.copy(view.target);
	controls.update?.();
}

/**
 * Did the browser take the pointer lock back because the person pressed Esc? The browser eats that
 * Esc (no keydown reaches the page), so it is told apart from the other ways a lock is lost: a tab
 * switch, a window switch or a minimised window leave the page hidden or without focus, and those KEEP.
 * A blur just before or after the loss counts too (the order of the events differs between browsers).
 * @param {{hidden: boolean, focused: boolean, msSinceBlur: number}} s
 */
export function lockLossIsCancel(s) {
	return !s.hidden && s.focused && s.msSinceBlur > BLUR_GRACE_MS;
}

/**
 * The DOM half, started while the mode is on. Returns what stops it.
 * @param {HTMLElement} canvas the viewport canvas. The lock goes on its PARENT: play mode treats a locked
 *   canvas as "playing" (PointerLockControls sets isLocked), and fly mode must never start play.
 * @param {() => {camera: any, controls: any}} rig
 * @param {(text: string) => void} [say] one line for the person
 */
export function startFlyDom(canvas, rig, say) {
	const el = canvas.parentElement ?? document.body;
	let locked = false;
	let done = false;
	let blurAt = -Infinity;
	const start = rig();
	const view = snapshotView(start.camera, start.controls);
	/** @param {boolean} cancel */
	const leave = (cancel) => {
		if (done) return;
		done = true;
		if (cancel) {
			const { camera, controls } = rig();
			restoreView(camera, controls, view);
		}
		exitFlyMode();
	};
	const onMove = (/** @type {MouseEvent} */ e) => {
		if (document.pointerLockElement !== el) return;
		const { camera, controls } = rig();
		if (camera && controls) lookBy(camera, controls, e.movementX, e.movementY);
	};
	const onWheel = (/** @type {WheelEvent} */ e) => {
		e.preventDefault();
		e.stopPropagation();
		flySpeed.update((v) => stepFlySpeed(v, e.deltaY));
	};
	const onKey = (/** @type {KeyboardEvent} */ e) => {
		if (e.key !== 'Enter' && e.key !== 'Escape') return;
		// only fly mode hears this press: an Esc that cancels the flight must not also deselect
		e.preventDefault();
		e.stopImmediatePropagation();
		leave(e.key === 'Escape');
	};
	// a click keeps the new view (it is not passed on: it must not also pick an object)
	const onDown = (/** @type {MouseEvent} */ e) => {
		if (e.button !== 0) return;
		if (document.pointerLockElement === el) {
			e.preventDefault();
			e.stopImmediatePropagation();
		}
		leave(false);
	};
	const onBlur = () => {
		blurAt = performance.now();
	};
	const onLockChange = () => {
		if (document.pointerLockElement === el) {
			locked = true;
			return;
		}
		if (!locked || done) return;
		// The browser took the lock back. An Esc press cancels; a tab or window switch keeps the view.
		// Wait a moment: the blur / visibilitychange of a switch can arrive just after the lock change.
		setTimeout(() => {
			if (done) return;
			leave(lockLossIsCancel({ hidden: document.hidden, focused: document.hasFocus(), msSinceBlur: performance.now() - blurAt }));
		}, 60);
	};
	const onLockError = () => say?.('Mouse look needs pointer lock. The keys still fly.');
	document.addEventListener('mousemove', onMove);
	document.addEventListener('pointerlockchange', onLockChange);
	document.addEventListener('pointerlockerror', onLockError);
	window.addEventListener('wheel', onWheel, { capture: true, passive: false });
	window.addEventListener('keydown', onKey, true);
	window.addEventListener('mousedown', onDown, true);
	window.addEventListener('blur', onBlur);
	document.addEventListener('visibilitychange', onBlur);
	try {
		const asked = /** @type {any} */ (el).requestPointerLock?.();
		if (asked && typeof asked.catch === 'function') asked.catch(() => onLockError());
	} catch {
		onLockError();
	}
	return () => {
		document.removeEventListener('mousemove', onMove);
		document.removeEventListener('pointerlockchange', onLockChange);
		document.removeEventListener('pointerlockerror', onLockError);
		window.removeEventListener('wheel', onWheel, true);
		window.removeEventListener('keydown', onKey, true);
		window.removeEventListener('mousedown', onDown, true);
		window.removeEventListener('blur', onBlur);
		document.removeEventListener('visibilitychange', onBlur);
		done = true;
		if (document.pointerLockElement === el) document.exitPointerLock?.();
	};
}

/** @returns {number} */
export function currentFlySpeed() {
	return get(flySpeed);
}
