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

// The other half: OrbitControls captures on pointerdown with no guard of its own (the note at the mount in
// Scene.svelte). It calls the PROTOTYPE method at call time rather than a captured copy, so nothing else on the
// element is shadowed for good.
/** @param {any} el the element OrbitControls listens on @returns {() => void} removes the guard */
export function guardSetCapture(el) {
	if (!el || typeof el.setPointerCapture !== 'function' || el.__captureGuarded) return () => {};
	el.__captureGuarded = true;
	el.setPointerCapture = function (/** @type {number} */ pointerId) {
		if (this.ownerDocument?.pointerLockElement) return; // the lock already owns the pointer
		// 63 PG1: a framed export's first click requests the lock and presses in the same moment;
		// the lock is not granted yet and Chromium still refuses the capture (a page error there)
		try {
			return Element.prototype.setPointerCapture.call(this, pointerId);
		} catch (/** @type {any} */ e) {
			// NotFoundError: the pointer is already gone when the capture is asked (error mail 4415cc68)
			if (e?.name !== 'InvalidStateError' && e?.name !== 'NotFoundError') throw e;
		}
	};
	return () => {
		delete el.setPointerCapture;
		delete el.__captureGuarded;
	};
}
