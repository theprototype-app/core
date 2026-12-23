// TOUCH WITH A BRUSH IN HAND: the one rule for every paint and sculpt brush in the viewport (model paint, terrain and mesh
// sculpt, terrain paint, scatter, bone weights, freehand draw). ONE finger is the brush's: on the object it paints, beside it
// does nothing (no turn, no tap-select, no long-press menu). TWO fingers turn and zoom the view, and a stroke the first
// finger had begun is dropped as if it never was. A mouse and a pen are untouched.
//
// holdBrushTouch() while a brush is armed sets the camera's own touch map (one finger: nothing, two: turn + zoom);
// brushFingers() is the brush's side: whose press paints, and when both fingers go to the camera.
import { TOUCH } from 'three';
import { activeOrbit, handOrbitPointers } from './cameraPreview';

let holds = 0;
/** @type {{ controls: any, touches: any } | null} */
let saved = null;
/** @type {(() => void) | null} */
let off = null;

function putBack() {
	if (saved) saved.controls.touches = saved.touches;
	saved = null;
}

/** A brush is in hand until the returned release runs (safe to call twice). Follows the controls when they are swapped. */
export function holdBrushTouch() {
	if (!holds++)
		off = activeOrbit.subscribe((/** @type {any} */ controls) => {
			if (saved?.controls === controls) return;
			putBack();
			if (!controls) return;
			saved = { controls, touches: controls.touches };
			controls.touches = { ONE: null, TWO: TOUCH.DOLLY_ROTATE };
		});
	let held = true;
	return () => {
		if (!held) return;
		held = false;
		if (--holds) return;
		off?.();
		off = null;
		putBack();
	};
}

/** is a brush in hand? (the viewport's long-press menu asks) */
export const brushTouchHeld = () => holds > 0;

/**
 * One brush's fingers.
 * @param {() => void} cancel drop the open stroke without a trace (called with none open too)
 */
export function brushFingers(cancel) {
	/** the fingers on the glass, each at its latest event @type {Map<number, any>} */
	const down = new Map();
	let camera = false;
	/** the pointer whose stroke is open @type {any} */
	let owner = null;
	return {
		/** A press: may it paint? false = not the brush's (a second finger, now the camera's; a palm under a pen). @param {any} e */
		press(e) {
			if (e.pointerType !== 'touch') return true;
			if (e.isPrimary) down.clear(); // the first finger of a new touch: a lift we never heard of is over
			down.set(e.pointerId, e);
			if (owner && owner.pointerType !== 'touch') return false;
			if (down.size === 1) {
				camera = false;
				return true;
			}
			if (!camera) cancel();
			camera = true;
			owner = null;
			handOrbitPointers([...down.values()]);
			return false;
		},
		/** the press opened a stroke @param {any} e */
		own(e) {
			owner = e;
		},
		/** the stroke is over */
		done() {
			owner = null;
		},
		/** a move, before anything reads it @param {any} e */
		track(e) {
			if (down.has(e.pointerId)) down.set(e.pointerId, e);
		},
		/** a pointer left the glass @param {any} e */
		lift(e) {
			down.delete(e.pointerId);
			if (!down.size) camera = false;
		},
		/** are the fingers on the glass the camera's? */
		viewing: () => camera && down.size > 0,
		/** another pointer than the one that paints: a pen's or a finger's stroke answers to it alone */
		foreign: (/** @type {any} */ e) => !!owner && (owner.pointerType === 'pen' || owner.pointerType === 'touch') && e.pointerId !== owner.pointerId
	};
}
