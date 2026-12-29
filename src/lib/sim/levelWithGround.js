import * as THREE from 'three';

const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0), 0, 0.04);
/**
 * A thing whose top lies within 2 cm of the built-in ground is what was really met there: a floor level with the ground is touched
 * in the same step as it, in either order, and one a little under it may not be touched at all. Looks at what is drawn, as a
 * step's own look does (worldSound/runtime floorAt). Its uuid is for what the hit sounds of and On Impact's surface.
 * @param {boolean} asked whether anybody will hear of it (world sounds on, or an On Impact node); false = no ray at all
 * @param {any} group the scene's objects @param {{point: number[]} | null} contact @param {number} top the ground's top
 * @param {any} self what fell
 * @returns {string} '' = only the ground is there
 */
export function levelWithGround(asked, group, contact, top, self) {
	if (!asked || !contact || !group) return '';
	const [x, , z] = contact.point;
	ray.ray.origin.set(x, top + 0.02, z);
	const things = group.children.filter((/** @type {any} */ o) => o !== self && o.visible && !o.isLight && !o.userData?.physics?.sensor);
	for (const { object } of ray.intersectObjects(things, true)) {
		const part = /** @type {any} */ (object);
		if (!part.isMesh || part.isSkinnedMesh || !part.visible || part.userData?.helper) continue;
		let up = part;
		while (up.parent && up.parent !== group) up = up.parent;
		return up.uuid;
	}
	return '';
}
