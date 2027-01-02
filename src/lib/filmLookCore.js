// 77 L1 — FILM-LOOK maths: the lens a camera carries, the focus pull, the letterbox matte.
//
// Imports nothing (unit layer): postEffects builds the passes, lookProps registers the
// animatable paths, the Inspector reads the presets — all three share these numbers.
// boot-diet-195: the per-frame maths (dofFromLens, easeFocus, framingAspect, matteBars) moved to
// post/filmLookMath (lazy, with post/filmLookFrame); this file is what both boots need.
//
// The LENS lives on the camera MARKER's `userData.camera` (16-P5: the marker is the camera),
// beside fov / aspect — the same fields 68's Film mode records as prop tracks:
//   focus        focus distance, metres (finite = this camera carries its own)
//   aperture     f-number
//   focusTarget  uuid of an object to keep in focus ('' = none); wins over `focus`
//   focusPoint   [x, y, z] in the target's LOCAL frame (tap-to-focus hit), absent = its centre
//   focusPull    seconds a change of focus takes to land (0 = a cut)

export const LENS_DEFAULTS = Object.freeze({ focus: 10, aperture: 2.8, focusPull: 0 });

const finite = (/** @type {any} */ v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : NaN);

/**
 * The lens fields of a camera spec, normalised. `focus` / `aperture` stay NaN when the camera
 * carries none, so a DOF effect can fall back to its own values (68's `source: camera` rule).
 * @param {any} spec userData.camera
 */
export function lensOf(spec) {
	const s = spec && typeof spec === 'object' ? spec : {};
	const point = Array.isArray(s.focusPoint) && s.focusPoint.length >= 3 && s.focusPoint.slice(0, 3).every(Number.isFinite) ? s.focusPoint.slice(0, 3) : null;
	const pull = finite(s.focusPull);
	return {
		focus: finite(s.focus),
		aperture: finite(s.aperture),
		focusTarget: typeof s.focusTarget === 'string' ? s.focusTarget : '',
		focusPoint: point,
		focusPull: Number.isFinite(pull) ? Math.max(0, Math.min(10, pull)) : 0
	};
}

/** The matte presets the Camera Inspector offers (0 = off). */
export const LETTERBOX_PRESETS = Object.freeze([
	{ value: 0, label: 'Off' },
	{ value: 1.85, label: '1.85:1' },
	{ value: 2, label: '2:1' },
	{ value: 2.39, label: '2.39:1' },
	{ value: 2.76, label: '2.76:1' },
	{ value: 4 / 3, label: '4:3' },
	{ value: 1, label: '1:1' }
]);
