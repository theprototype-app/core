// VR controls — controllers and hands: slot by handedness, hand snapshots/segments, frame rate, pinch, input-source changes.
// 34 R4 (A5): one concern of src/lib/vrControls.js, which re-exports the public names unchanged.
import * as THREE from 'three';
import { get } from 'svelte/store';
import { vrMenuHand, vrMenuOpen, vrGrabbedHand, vrTargetHz } from '../../stores/sceneStore';
import { vrEndHandleDrag } from '../meshEdit';
import { S } from './state.js';
import { renderer, previousButtons, controllerIndexFor, handBoneSegments, handModelSegments, worldToContentPose, shouldSendHands } from './core.js';
export { controllerIndexFor, handBoneSegments, handModelSegments, worldToContentPose, shouldSendHands }; // play-diet-195: they live in core.js
import { grabs, endGrab, emptyAirSqueeze, gripHeld } from './grip.js';
import { endWorldSnap } from './worldSnap.js';
import { triggerClaimed } from './hooks.js';


const _handPos = new THREE.Vector3();
const _handQuat = new THREE.Quaternion();
/** 17-A1 (api.vrHand): one hand's WORLD pose + button state for the module
 * api. Slot resolved by the stamped handedness (194/210, never a raw index);
 * buttons read from the inputSource matched by ITS OWN handedness (the
 * axesForSlot rule). Null when not presenting or the hand is untracked.
 * @param {'left'|'right'} handedness */
export function handSnapshot(handedness) {
	if (!renderer?.xr?.isPresenting) return null;
	const index = controllerIndexFor(handedness);
	if (index < 0) return null;
	const controller = renderer.xr.getController(index);
	if (!controller) return null;
	controller.getWorldPosition(_handPos);
	controller.getWorldQuaternion(_handQuat);
	const session = renderer.xr.getSession();
	const source = session
		? [...session.inputSources].find((s) => s.handedness === handedness)
		: null;
	const buttons = source?.gamepad?.buttons ?? [];
	return {
		position: _handPos.toArray(),
		quaternion: _handQuat.toArray(),
		trigger: !!buttons[0]?.pressed,
		gripped: !!buttons[1]?.pressed,
		connected: !!source
	};
}

/** 210: gamepad axes for the physical hand at three.js controller SLOT `slot`.
 * The gamepad lives on the inputSource, whose ORDER can differ from the controller
 * slot order after a hands<->controllers swap (194), so match by the slot's stamped
 * handedness rather than indexing inputSources by the slot. @param {number} slot */
export function axesForSlot(slot) {
	const session = renderer?.xr.getSession();
	const hand = renderer?.xr.getController(slot)?.userData?.handedness;
	const src = session && hand ? [...session.inputSources].find((s) => s.handedness === hand) : null;
	return src?.gamepad?.axes ?? [];
}


// ---- B2.1 (roadmap 9): target VR refresh rate ----
/** Apply the vrTargetHz preference to the live session. Gated on
 * supportedFrameRates — an out-of-range value REJECTS a promise threlte's sync
 * try/catch would miss, so we only ever request a supported rate. */
export function applyVRFrameRate() {
	const session = renderer?.xr?.getSession?.();
	const rates = session?.supportedFrameRates;
	if (!session || !rates || !rates.length || !session.updateTargetFrameRate) return null;
	const pref = get(vrTargetHz);
	const max = Math.max(...rates);
	const wanted = pref === 'auto' ? max : Number(pref);
	const target = rates.includes ? (rates.includes(wanted) ? wanted : max) : max;
	try {
		const p = session.updateTargetFrameRate(target);
		p?.catch?.(() => {});
	} catch {}
	return target;
}



// ---- B2.4: pinch-HOLD on the menu hand toggles the radial (hands have no B/Y) ----
const pinchStartAt = { left: 0, right: 0 };
/** ms the pinch must be held to toggle the menu (a quick pinch = native select) */
export const PINCH_HOLD_MS = 500;
/** set when the hold fires, so Scene's onXRSelect can swallow the release-click */
export let pinchMenuToggledAt = 0;
/** @param {string} handedness */
export function onHandPinchStart(handedness) {
	pinchStartAt[handedness === 'left' ? 'left' : 'right'] = Date.now();
}
/** @param {string} handedness @returns {boolean} true if the menu toggled */
export function onHandPinchEnd(handedness) {
	const side = handedness === 'left' ? 'left' : 'right';
	const held = Date.now() - (pinchStartAt[side] || 0);
	pinchStartAt[side] = 0;
	if (handedness !== get(vrMenuHand) || held < PINCH_HOLD_MS) return false;
	// 82 P4: a pinch a feature TOOK (a sleeve take carried out and placed, a knob drag) is that
	// feature's gesture, however long it was held — not a menu hold
	const slot = controllerIndexFor(handedness);
	if (slot >= 0 && triggerClaimed(slot)) return false;
	vrMenuOpen.update((v) => !v);
	pinchMenuToggledAt = Date.now();
	return true;
}

/** 188: WebXR re-issues inputsourceschange on hands<->controllers and on a
 * controller reconnect (e.g. headset off/on); the controller SLOT<->handedness
 * mapping can flip. All per-slot button state + in-progress grabs are keyed by
 * slot index, so a survivor would drive the WRONG controller's ray. Reset the
 * cached per-slot state and DROP any transient grab/gesture (edit/stretch MODES
 * stay); the next frame re-binds cleanly from the live input sources. */
export function onInputSourcesChange() {
	previousButtons[0] = {};
	previousButtons[1] = {};
	emptyAirSqueeze[0] = false;
	emptyAirSqueeze[1] = false;
	gripHeld[0] = false;
	gripHeld[1] = false;
	// drop slot-index-bound transient gestures (a mid-gesture source swap)
	if (S.vertexTriggerGrab) {
		vrEndHandleDrag();
		S.vertexTriggerGrab = null;
	}
	// a dropped grab RELEASES its body (it used to leave it in its kinematic hold)
	for (let i = 0; i < grabs.length; i++) {
		const held = grabs[i];
		grabs[i] = null;
		if (held) endGrab(held.object, held.interact ? null : held.before);
	}
	S.scaleGrab = null;
	S.worldGrab = null;
	endWorldSnap(); // 37 R10: the readout goes with the gesture
	S.worldPan = null;
	S.windowGrab = null;
	S.windowGrabPending = null;
	vrGrabbedHand.set(null);
}
