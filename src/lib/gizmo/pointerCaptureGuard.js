// HONOR r1900-06 (#823): a touch Grab held at Stop is released by a SYNTHETIC pointerup (touchActions, an id no
// real pointer has); three's TransformControls.onPointerUp releases capture on any id and threw NotFoundError.
// The guard releases only an id the element holds. It wraps the element ONCE for the life of the page
// (claude:9 on #823): GizmoControls mounts again after every Play and every selection gap, and a wrapper per
// mount would stack.

/** @type {WeakSet<Element>} the elements whose releasePointerCapture is already guarded */
const guarded = new WeakSet();

/** @param {Element} el the gizmo's DOM element (the canvas) */
export function guardReleaseCapture(el) {
	if (!el || guarded.has(el)) return;
	guarded.add(el);
	const release = el.releasePointerCapture.bind(el);
	el.releasePointerCapture = (/** @type {number} */ id) => void (el.hasPointerCapture(id) && release(id));
}
