// 81 X5: editor FLY MODE. Shift+F toggles it: the pointer is locked to the viewport, the mouse looks,
// W A S D move and Q / E go down / up (the same movement as the hold-right-button fly, editorNavigation),
// the wheel sets the speed, and a small chip shows it. Shift+F, Enter or Esc leaves it with the view kept.
// A person's view control: local, never replicated, never saved. A leaf (svelte/store + three).
import { writable, get } from 'svelte/store';

/** @type {import('svelte/store').Writable<boolean>} */
export const flyModeOn = writable(false);
/** Speed multiplier on the editor fly speed (wheel). */
export const flySpeed = writable(1);

export const FLY_SPEED_MIN = 0.1;
export const FLY_SPEED_MAX = 20;
const LOOK_RAD_PER_PX = 0.0022;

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
 * The DOM half, started while the mode is on. Returns what stops it.
 * @param {HTMLElement} canvas the viewport canvas. The lock goes on its PARENT: play mode treats a locked
 *   canvas as "playing" (PointerLockControls sets isLocked), and fly mode must never start play.
 * @param {() => {camera: any, controls: any}} rig
 * @param {(text: string) => void} [say] one line for the person
 */
export function startFlyDom(canvas, rig, say) {
	const el = canvas.parentElement ?? document.body;
	let locked = false;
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
		e.preventDefault();
		exitFlyMode();
	};
	const onLockChange = () => {
		if (document.pointerLockElement === el) locked = true;
		// the browser took the lock back (Esc): that ends the mode, the view stays
		else if (locked) exitFlyMode();
	};
	const onLockError = () => say?.('Mouse look needs pointer lock. The keys still fly.');
	document.addEventListener('mousemove', onMove);
	document.addEventListener('pointerlockchange', onLockChange);
	document.addEventListener('pointerlockerror', onLockError);
	window.addEventListener('wheel', onWheel, { capture: true, passive: false });
	window.addEventListener('keydown', onKey, true);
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
		if (document.pointerLockElement === el) document.exitPointerLock?.();
	};
}

/** @returns {number} */
export function currentFlySpeed() {
	return get(flySpeed);
}
