// 80a K15 — WHEN A GIZMO `change` IS AN EDIT. TransformControls fires `change` on attach, hover and axis
// changes too, and only a drag is the gizmo's own edit: whatever else moved the object (an undo or redo,
// a peer, the Inspector) sent its own `move`, so hovering the gizmo afterwards must not send it again
// (and in "Lock only while editing" a `move` takes the object). A leaf, so it is unit-tested.

/** @typedef {{uuid: string, key: string, dragging: boolean}} GizmoPose what the last `change` saw */

/** @returns {GizmoPose} */
export const noGizmoPose = () => ({ uuid: '', key: '', dragging: false });

/**
 * @param {GizmoPose} last @param {any} object the gizmo's object @param {boolean} dragging
 * @returns {{moved: boolean, pose: GizmoPose}} `moved` = send the pose: it changed under a drag, or on the
 *   `change` of the release that ended one
 */
export function gizmoPoseStep(last, object, dragging) {
	const key = object.position.toArray().join() + '|' + object.rotation.toArray().slice(0, 3).join() + '|' + object.scale.toArray().join();
	const pose = { uuid: object.uuid, key, dragging };
	if (last.uuid !== object.uuid) return { moved: dragging, pose };
	return { moved: (dragging || last.dragging) && last.key !== key, pose };
}
