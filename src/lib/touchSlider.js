// One touch rule for EVERY range input in the app (owner pick 19 Dec, "option E"):
//   1. a sideways drag (horizontal first, past ~6 px) moves the slider;
//   2. a vertical swipe (vertical first) scrolls the panel and changes nothing;
//   3. a tap without movement sets the value at the tap point ON RELEASE, never on touchdown.
// Mouse, pen and keyboard keep the browser's own behaviour (this file ignores them).
//
// Installed once at the window (capture phase), so the kit Slider, PropRow, the raw ranges and
// the phone sheets all follow it without a per-site change. While a touch gesture is on a range,
// the browser's own input / change events are swallowed before any handler sees them and the
// value is put back; this file then dispatches its own input events (a drag) or one input +
// change (a tap) so every existing oninput / onchange handler, haptic and history gesture runs
// exactly as for a mouse drag. The CSS side is `touch-action: pan-y` on the range (app.css), so
// a vertical swipe belongs to the browser's scroll and a sideways one comes to us.

/** pixels of movement before a touch counts as a drag or a swipe */
export const TOUCH_SLIDER_SLOP = 6;
/** half a thumb: the browser keeps the thumb inside the track, so a tap at the very edge is 0 / 1 */
const THUMB_INSET = 8;

/**
 * Which gesture is this touch so far? `pending` = still a possible tap.
 * @param {number} dx @param {number} dy @param {number} [slop]
 * @returns {'pending' | 'sideways' | 'vertical'}
 */
export function classifyTouch(dx, dy, slop = TOUCH_SLIDER_SLOP) {
	const ax = Math.abs(dx);
	const ay = Math.abs(dy);
	if (Math.max(ax, ay) <= slop) return 'pending';
	return ax >= ay ? 'sideways' : 'vertical';
}

/**
 * The raw (unsnapped) value under a finger at `x` on a track from `left` for `width` px.
 * The input element snaps / clamps it to its own step when it is assigned.
 * @param {number} x @param {number} left @param {number} width @param {number} min @param {number} max
 */
export function valueAtX(x, left, width, min, max) {
	const inset = width > THUMB_INSET * 4 ? THUMB_INSET : 0;
	const span = Math.max(1, width - inset * 2);
	const frac = Math.min(1, Math.max(0, (x - left - inset) / span));
	return min + frac * (max - min);
}

/** @typedef {{el: HTMLInputElement, id: number, x0: number, y0: number, v0: string, last: string, mode: 'pending' | 'drag' | 'vertical'}} Gesture */
/** @type {Gesture | null} */
let cur = null;
/** the element + value of the last finished touch gesture, to undo the browser's own tap that follows it */
/** @type {{el: HTMLInputElement, value: string, until: number} | null} */
let after = null;
let ours = false;
let swallowMouse = false;

/** @param {EventTarget | null} t @returns {HTMLInputElement | null} */
function rangeOf(t) {
	const el = /** @type {HTMLInputElement | null} */ (t);
	return el && el.tagName === 'INPUT' && el.type === 'range' && !el.disabled ? el : null;
}

/** @param {HTMLInputElement} el @param {string} value @param {string} type */
function emit(el, value, type) {
	ours = true;
	try {
		if (type === 'input') el.value = value;
		el.dispatchEvent(new Event(type, { bubbles: true }));
	} finally {
		ours = false;
	}
}

/** @param {Gesture} g @param {number} x */
function moveTo(g, x) {
	const r = g.el.getBoundingClientRect();
	const min = parseFloat(g.el.min || '0');
	const max = parseFloat(g.el.max || '100');
	const prev = g.last;
	g.el.value = String(valueAtX(x, r.left, r.width, min, max)); // the element snaps it to its step
	const next = g.el.value;
	g.el.value = prev;
	if (next === prev) return;
	g.last = next;
	emit(g.el, next, 'input');
}

/** @param {PointerEvent} e */
function onDown(e) {
	if (e.pointerType !== 'touch') after = null; // a mouse or pen press ends the touch's aftermath
	if (e.pointerType !== 'touch' || !e.isPrimary || cur) return;
	const el = rangeOf(e.target);
	if (!el) return;
	cur = { el, id: e.pointerId, x0: e.clientX, y0: e.clientY, v0: el.value, last: el.value, mode: 'pending' };
	after = null;
}

/** @param {PointerEvent} e */
function onMove(e) {
	const g = cur;
	if (!g || e.pointerId !== g.id) return;
	if (g.mode === 'pending') {
		const c = classifyTouch(e.clientX - g.x0, e.clientY - g.y0);
		if (c === 'pending') return;
		g.mode = c === 'sideways' ? 'drag' : 'vertical';
		if (g.mode === 'drag') {
			try {
				g.el.setPointerCapture(e.pointerId); // only after a sideways start
			} catch {}
		}
	}
	if (g.mode === 'drag') moveTo(g, e.clientX);
}

/** @param {PointerEvent} e */
function onUp(e) {
	const g = cur;
	if (!g || e.pointerId !== g.id) return;
	cur = null;
	if (g.mode === 'pending') {
		// a tap: the value is set now, on release, at the finger
		g.last = g.v0;
		moveTo(g, e.clientX);
		if (g.el.value !== g.v0) emit(g.el, g.el.value, 'change');
		else g.el.value = g.v0;
	} else if (g.mode === 'drag') {
		emit(g.el, g.el.value, 'change');
	} else {
		g.el.value = g.v0;
	}
	swallowMouse = true; // the touchend that follows must not become a browser tap on the track
	after = { el: g.el, value: g.el.value, until: Date.now() + 700 };
}

/** @param {PointerEvent} e */
function onCancel(e) {
	const g = cur;
	if (!g || e.pointerId !== g.id) return;
	cur = null;
	if (g.mode === 'drag') emit(g.el, g.el.value, 'change');
	else g.el.value = g.v0; // the browser took the swipe for a scroll: nothing changed
}

/** @param {TouchEvent} e */
function onTouchEnd(e) {
	if (!swallowMouse) return;
	swallowMouse = false;
	if (e.cancelable) e.preventDefault(); // no emulated mouse events, so no second, browser-made value
}

/** @param {Event} e */
function onValueEvent(e) {
	if (ours) return;
	const el = rangeOf(e.target);
	if (!el) return;
	if (cur && cur.el === el) {
		// the browser's own value change (touchdown on the track, thumb drag): not ours to allow
		e.stopImmediatePropagation();
		el.value = cur.mode === 'drag' ? cur.last : cur.v0;
	} else if (after && after.el === el && Date.now() < after.until) {
		e.stopImmediatePropagation();
		el.value = after.value;
	}
}

/**
 * Turn the one-touch-rule on for the whole window. Returns the undo.
 * @param {Window} [win]
 */
export function installTouchSlider(win = window) {
	const o = { capture: true };
	win.addEventListener('pointerdown', onDown, o);
	win.addEventListener('pointermove', onMove, o);
	win.addEventListener('pointerup', onUp, o);
	win.addEventListener('pointercancel', onCancel, o);
	win.addEventListener('touchend', onTouchEnd, { capture: true, passive: false });
	win.addEventListener('input', onValueEvent, o);
	win.addEventListener('change', onValueEvent, o);
	return () => {
		win.removeEventListener('pointerdown', onDown, o);
		win.removeEventListener('pointermove', onMove, o);
		win.removeEventListener('pointerup', onUp, o);
		win.removeEventListener('pointercancel', onCancel, o);
		win.removeEventListener('touchend', onTouchEnd, o);
		win.removeEventListener('input', onValueEvent, o);
		win.removeEventListener('change', onValueEvent, o);
		cur = null;
		after = null;
	};
}
