// 60 Q1: THE PLAY HERE RULE — three only, no stores, so the unit layer runs it (playHere.js is the
// store-reading half; playSpawn re-exports the two pure functions).
import * as THREE from 'three';

/**
 * Where Play here puts the player: the feet on the first solid surface straight under the eye,
 * facing the view's heading; nothing under it → the scene's own spawn (with its own facing); no
 * spawn either → the eye stays exactly where the camera is (feet = eye − eyeHeight), which is where
 * a flying player would start anyway.
 * This is the rule for a scene that lets the player FLY and for VR; a walk starts on the surface at the
 * centre of the view (`viewSurfaceStart`).
 * @param {{eye: number[], yaw: number}} view the editor camera: eye + heading (rotation.y, 0 faces −Z)
 * @param {(eye: number[]) => number | null} surfaceBelow y of the first solid surface under `eye`, or null
 * @param {{position: number[], yaw: number} | null} fallback the scene's spawn
 * @param {number} eyeHeight how far above the feet the eye stands (SPAWN_EYE on a screen, the head height in VR)
 * @returns {{position: [number, number, number], yaw: number, source: 'surface' | 'spawn' | 'camera'}}
 */
export function playHereSpawnFrom(view, surfaceBelow, fallback, eyeHeight) {
	const [x, y, z] = view.eye;
	const yaw = Number.isFinite(view.yaw) ? view.yaw : 0;
	const floor = surfaceBelow(view.eye);
	if (floor != null && Number.isFinite(floor) && floor <= y) return { position: [x, floor, z], yaw, source: 'surface' };
	return fallbackStart(view, fallback, eyeHeight);
}

/** nothing to stand on: the scene's spawn (its own facing), else the eye stays where the camera is
 * @param {{eye: number[], yaw: number}} view @param {{position: number[], yaw: number} | null} fallback @param {number} eyeHeight
 * @returns {{position: [number, number, number], yaw: number, source: 'spawn' | 'camera'}} */
function fallbackStart(view, fallback, eyeHeight) {
	const [x, y, z] = view.eye;
	const yaw = Number.isFinite(view.yaw) ? view.yaw : 0;
	if (fallback) {
		const [fx, fy, fz] = fallback.position;
		return { position: [fx, fy, fz], yaw: Number.isFinite(fallback.yaw) ? fallback.yaw : 0, source: 'spawn' };
	}
	return { position: [x, y - eyeHeight, z], yaw, source: 'camera' };
}

/** the heading of an orientation — rotation.y in YXZ order, which stays right when the view looks
 * straight down (a forward vector has no horizontal part there) @param {any} quaternion */
export function headingOf(quaternion) {
	return new THREE.Euler().setFromQuaternion(quaternion, 'YXZ').y;
}

/** something a player cannot stand on: hidden (itself or an ancestor), a sensor, water, a reference image
 * @param {any} object @param {any} [root] where the walk stops */
export function notGround(object, root = null) {
	for (let node = object; node && node !== root; node = node.parent) {
		if (node.visible === false) return true;
		const data = node.userData ?? {};
		if (data.water || data.physics?.sensor || data.underlay) return true;
	}
	return false;
}

/**
 * The y of the first SOLID surface straight under `eye`: the meshes under `root` and the physics
 * ground plane when it is on and below the eye. null = nothing below.
 * @param {any} root the scene objects group (or null)
 * @param {number[]} eye
 * @param {{enabled?: boolean, height?: number} | null} [ground]
 * @returns {number | null}
 */
export function surfaceBelowIn(root, eye, ground = null) {
	let best = /** @type {number | null} */ (null);
	if (root?.children?.length) {
		root.updateMatrixWorld(true);
		const ray = new THREE.Raycaster(new THREE.Vector3(eye[0], eye[1], eye[2]), new THREE.Vector3(0, -1, 0));
		for (const hit of ray.intersectObjects(root.children, true)) {
			const object = /** @type {any} */ (hit.object);
			if (!object?.isMesh || notGround(object, root)) continue;
			best = hit.point.y;
			break;
		}
	}
	const h = Number(ground?.height);
	if (ground?.enabled && Number.isFinite(h) && h <= eye[1] && (best == null || h > best)) best = h;
	return best;
}

/** a surface this steep or steeper is a wall: no standing on it (the walk controller's own climb limit, 50 degrees) */
export const WALKABLE_NORMAL_Y = Math.cos((50 * Math.PI) / 180);
/** how far from a wall its foot is taken: a body's radius and a little, so the start is never inside it */
export const WALL_FOOT_OFFSET = 0.4;

/**
 * play-here-view-surface (owner ruling, 2 Dec 2026): WHERE A WALK STARTS PLAY HERE. The feet go on the surface under
 * the CENTRE OF THE VIEW (the ray through the screen centre: the roof if you look at the roof, the floor seen through a
 * door), x/z from the hit point, facing the view's heading. A surface too steep to stand on (a wall, a ceiling seen from
 * below) is never stood on: the start slides to its foot on the camera's side (WALL_FOOT_OFFSET out along the face, then
 * down to the first surface there). No hit = straight down from the camera to the first surface; nothing below = the
 * old start (the scene's spawn, else the camera's eye). For the built-in walk of a grounded scene and a walk Character
 * Controller; a scene that lets the player fly and VR keep `playHereSpawnFrom`.
 * @param {{eye: number[], dir: number[], yaw: number}} view the editor camera: eye, forward (unit) and heading
 * @param {(eye: number[], dir: number[]) => {point: number[], normal: number[]} | null} surfaceAt the first solid hit along the view
 * @param {(eye: number[]) => number | null} surfaceBelow y of the first solid surface under a point, or null
 * @param {{position: number[], yaw: number} | null} fallback the scene's spawn
 * @param {number} eyeHeight how far above the feet the eye stands
 * @returns {{position: [number, number, number], yaw: number, source: 'view' | 'below' | 'spawn' | 'camera'}}
 */
export function viewSurfaceStart(view, surfaceAt, surfaceBelow, fallback, eyeHeight) {
	const [x, y, z] = view.eye;
	const yaw = Number.isFinite(view.yaw) ? view.yaw : 0;
	const ok = (/** @type {any} */ v) => v != null && Number.isFinite(v);
	const hit = view.dir ? surfaceAt(view.eye, view.dir) : null;
	if (hit && hit.point.every(Number.isFinite)) {
		const [px, py, pz] = hit.point;
		const n = hit.normal ?? [0, 1, 0];
		if (n[1] >= WALKABLE_NORMAL_Y) return { position: [px, py, pz], yaw, source: 'view' };
		// a wall or an underside: out along the face's horizontal part (none for a ceiling), just off the face, then down
		const len = Math.hypot(n[0], n[2]);
		const bx = len > 1e-3 ? px + (n[0] / len) * WALL_FOOT_OFFSET : px;
		const bz = len > 1e-3 ? pz + (n[2] / len) * WALL_FOOT_OFFSET : pz;
		const by = py + Math.min(0, n[1]) * 0.05;
		const foot = surfaceBelow([bx, by, bz]);
		if (ok(foot) && /** @type {number} */ (foot) <= by) return { position: [bx, /** @type {number} */ (foot), bz], yaw, source: 'view' };
	}
	const floor = surfaceBelow(view.eye);
	if (ok(floor) && /** @type {number} */ (floor) <= y) return { position: [x, /** @type {number} */ (floor), z], yaw, source: 'below' };
	return fallbackStart(view, fallback, eyeHeight);
}

/**
 * The first SOLID surface along a ray (the view's centre): the meshes under `root` (playHereCore.notGround skipped) and
 * the physics ground plane when it is on and the ray comes down onto it from above. The normal is in world space.
 * @param {any} root the scene objects group (or null)
 * @param {number[]} eye @param {number[]} dir unit forward
 * @param {{enabled?: boolean, height?: number} | null} [ground]
 * @returns {{point: number[], normal: number[], distance: number} | null}
 */
export function surfaceAtViewIn(root, eye, dir, ground = null) {
	/** @type {{point: number[], normal: number[], distance: number} | null} */
	let best = null;
	if (root?.children?.length) {
		root.updateMatrixWorld(true);
		const ray = new THREE.Raycaster(new THREE.Vector3(eye[0], eye[1], eye[2]), new THREE.Vector3(dir[0], dir[1], dir[2]).normalize());
		for (const hit of ray.intersectObjects(root.children, true)) {
			const object = /** @type {any} */ (hit.object);
			if (!object?.isMesh || notGround(object, root)) continue;
			const normal = hit.face ? hit.face.normal.clone().transformDirection(object.matrixWorld) : new THREE.Vector3(0, 1, 0);
			// a face seen from behind (a double-sided one) faces the camera the other way
			if (normal.dot(ray.ray.direction) > 0) normal.negate();
			best = { point: hit.point.toArray(), normal: normal.toArray(), distance: hit.distance };
			break;
		}
	}
	const h = Number(ground?.height);
	if (ground?.enabled && Number.isFinite(h) && eye[1] > h && dir[1] < -1e-6) {
		const t = (h - eye[1]) / dir[1];
		if (best == null || t < best.distance) best = { point: [eye[0] + dir[0] * t, h, eye[2] + dir[2] * t], normal: [0, 1, 0], distance: t };
	}
	return best;
}

/**
 * The top of the first mesh under (x, fromY, z): the floor a Play here round walks on with no world (the pin and the
 * walker's own tier read it through charController's probe). Meshes only (the ground plane is the walk's own floor),
 * matrices as the last frame left them (the probe runs per frame; no scene-wide update).
 * @param {any} root @param {number} x @param {number} fromY @param {number} z
 * @returns {number | null}
 */
export function meshFloorBelow(root, x, fromY, z) {
	if (!root?.children?.length) return null;
	const ray = new THREE.Raycaster(new THREE.Vector3(x, fromY, z), new THREE.Vector3(0, -1, 0));
	for (const hit of ray.intersectObjects(root.children, true)) {
		const object = /** @type {any} */ (hit.object);
		if (!object?.isMesh || notGround(object, root)) continue;
		return hit.point.y;
	}
	return null;
}
