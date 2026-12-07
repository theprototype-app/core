// boot-diet-195 — the film look's PER-FRAME maths (the DOF lens, the focus pull, the matte), split out of
// filmLookCore so it rides the lazy video-desk file with post/filmLookFrame. filmLookCore keeps what the
// boot needs (LENS_DEFAULTS, lensOf, LETTERBOX_PRESETS: the Camera Inspector and the DOF defaults).
// Imports nothing (unit layer).

/** f-number + focus distance → the DOF effect's in-focus range and bokeh scale (68's maths). */
export function dofFromLens(/** @type {number} */ focus, /** @type {number} */ aperture) {
	const n = Math.max(0.7, Math.min(64, aperture || 5.6));
	const d = Math.max(0.05, focus || 10);
	return { focusDistance: d, focusRange: Math.max(0.05, (d * n) / 16), bokehScale: Math.max(0, Math.min(10, (4 * 2.8) / n)) };
}

/**
 * One frame of a FOCUS PULL: move `current` toward `desired` so it lands in about `pull`
 * seconds. Eased in DIOPTERS (1/d) — the space a focus ring turns in — so a pull from 2 m to
 * infinity does not race through the near range (roadmap 68's perceptual-units pitfall).
 * A cut (pull 0) or a first frame (current not finite) snaps.
 * @param {number} current @param {number} desired @param {number} delta seconds @param {number} pull seconds
 */
export function easeFocus(current, desired, delta, pull) {
	if (!Number.isFinite(desired)) return current;
	if (!Number.isFinite(current) || !(pull > 0)) return desired;
	const a = 1 / Math.max(0.05, current);
	const b = 1 / Math.max(0.05, desired);
	// exponential approach that is 99% of the way after `pull` seconds (ln 100 ≈ 4.6)
	const k = 1 - Math.exp((-Math.max(0, delta) * 4.6) / pull);
	const next = a + (b - a) * k;
	// close enough: land exactly, so a settled pull stops writing a moving value
	if (Math.abs(next - b) < 1e-4) return desired;
	return 1 / next;
}

/** A camera's framing preset as a number (0 = 'free': the frame follows the canvas) —
 * cameraObjects.aspectRatio's table, here so the leaf needs no import. @param {any} aspect */
export function framingAspect(aspect) {
	if (aspect === '4:3') return 4 / 3;
	if (aspect === '1:1') return 1;
	if (aspect === '2.39:1') return 2.39;
	if (aspect === '16:9') return 16 / 9;
	return 0;
}

/**
 * The letterbox MATTE on the canvas: each bar's size as a fraction of the CANVAS (`y` = top and
 * bottom bars, `x` = pillars). The matte is cut from the camera's FRAMING (the 16-P5 frame the
 * guide shows and a capture keeps), which sits centred in a canvas of another shape — so what is
 * outside the frame is matte too. The shader in postEffects computes the same rectangle.
 * @param {number} canvasAspect @param {number} framing the camera's framing aspect (0 = the canvas) @param {number} matte (0 = off)
 */
export function matteBars(canvasAspect, framing, matte) {
	if (!(matte > 0) || !(canvasAspect > 0)) return { x: 0, y: 0 };
	const f = framing > 0 ? framing : canvasAspect;
	const frame = canvasAspect > f ? { w: f / canvasAspect, h: 1 } : { w: 1, h: canvasAspect / f };
	const w = frame.w * (matte < f ? matte / f : 1);
	const h = frame.h * (matte > f ? f / matte : 1);
	const bar = (/** @type {number} */ v) => (v >= 1 - 1e-9 ? 0 : (1 - v) / 2);
	return { x: bar(w), y: bar(h) };
}
