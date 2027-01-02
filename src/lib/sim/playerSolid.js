// 197-walker-hidden — WHAT THE PLAYER CAN WALK INTO: an object that is hidden or gone is not there for the player.
//
// The stepping world builds a collider for every top-level object when a run starts and keeps it for the whole run:
// a collected pickup, a gate opened by hiding it (a Visibility node, a rule, a layer switched off, a peer's edit, the
// eye in the outliner) and an object deleted mid-run all kept their collider. Bodies still meet them (unchanged: a
// hidden proxy may carry a stack), but the PLAYER walked into something nobody can see: with the default walker a
// collected gem stopped the player like a wall, while the eye-height pin, which reads the visible scene, walked on.
//
// So every query the player makes of the world asks this for each collider it meets: its owner object has to be
// in the scene and shown, with every parent shown. Read live from the object (`visible`, `parent`), so every way
// an object hides answers the same, per peer (a gem hidden only for its collector stays solid for the others),
// and it is back the frame it is shown. A leaf: no imports.

/**
 * Is this object there for the player: attached to a scene, and shown all the way up?
 * @param {any} object @returns {boolean}
 */
export function shownInScene(object) {
	let o = object;
	for (;;) {
		if (!o || o.visible === false) return false;
		if (!o.parent) return o.isScene === true;
		o = o.parent;
	}
}

/**
 * The filter predicate for the player's world queries (rapier's `filterPredicate`: true = the collider counts).
 * A collider nobody owns (the ground slab, the player's own capsule, a pack door's leaf) always counts.
 * @param {(handle: number) => ({object?: any} | null | undefined)} ownerOf
 * @returns {(collider: any) => boolean}
 */
export function playerSolidFilter(ownerOf) {
	return (collider) => {
		const object = ownerOf(collider?.handle)?.object;
		return !object || shownInScene(object);
	};
}

/** the hidden top-level objects as one string: the query world rescans when it changes @param {any[]} children */
export function hiddenKey(children) {
	let key = '';
	for (const o of children) if (o.visible === false) key += o.uuid + ',';
	return key;
}
