// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup, globalCamera, globalRenderer } from '../stores/sceneStore';
import { editingObject } from './meshEdit';
import { faceEditObject } from './faceEditState';
import { sculptObjectStore } from './editorToolsHold'; // play-boot-room: terrainSculpt boots with the editor only
import { ensureBoundsTrees } from './bvhPicking';
import { raySegment, normalizeMeasure } from './measureCore'; // 48 B2 (a leaf: imports nothing)

// 19-B P1: the ONE scene pick path.
//
// Every raycast into the replicated scene goes through `sceneHits` so the BVH
// bounds trees are current first (17-D3) and the object of a live edit/sculpt
// session is excluded — its geometry changes per frame, and its own tools keep
// the stock raycast path. Shared by Scene's click selection, Explorer drops and
// the snap engine, so all three see the same targets and the same acceleration.
//
// Cycle note: this module no longer imports terrainSculpt (it reads the sculpt
// session through editorToolsHold.js); keep it that way: terrainSculpt reaches
// objectActions -> multiTransform. Never import snapEngine/multiTransform/objectActions into scenePick.

/**
 * Raycast the replicated scene (objectsGroup), keeping the bounds trees current.
 * @param {any} raycaster a THREE.Raycaster already aimed
 * @param {{excludeUuids?: string[], tinyProxies?: boolean}} [options]
 *   excludeUuids: uuids whose top-level subtree is skipped (a dragged object must
 *   not snap to itself). tinyProxies: also return a minimum-size hit for objects
 *   too small to raycast at all (selection only — see tinyProxyHits)
 * @returns {any[]} the raw intersection list, nearest first
 */
export function sceneHits(raycaster, options = {}) {
	/** @type {any} */
	const group = get(objectsGroup);
	if (!group) return [];
	const busy = /** @type {string[]} */ ([get(editingObject), get(sculptObjectStore())].filter(Boolean));
	// 99 K5: the face session edits its geometry in place: its tree is refitted, not dropped
	const live = /** @type {string[]} */ ([get(faceEditObject)].filter(Boolean));
	ensureBoundsTrees(group, busy, live);
	const excludeUuids = options.excludeUuids;
	// `getObjectByProperty` matches the child itself too, so this one test covers
	// both "is the excluded object" and "contains it" (the dropToSurface idiom).
	const targets =
		excludeUuids && excludeUuids.length > 0
			? group.children.filter(
					(/** @type {any} */ child) =>
						!excludeUuids.some((uuid) => child.getObjectByProperty('uuid', uuid))
				)
			: group.children;
	const hits = raycaster.intersectObjects(targets, true);
	if (!options.tinyProxies) return hits;
	const proxies = [...tinyProxyHits(raycaster, targets, hits), ...measureHits(raycaster, targets)];
	if (!proxies.length) return hits;
	return [...hits, ...proxies].sort((a, b) => a.distance - b.distance);
}

// 48 B2: a MEASUREMENT item is an empty node (its lines are scene-root decoration drawn on top
// of everything), so no raycast can reach it. Selection asks for it the way it asks for the tiny
// proxies — a ray passing within a few SCREEN pixels of one of its segments hits it — and the
// hit is pulled slightly in front of the surface the line lies on, because the line is drawn
// over that surface and a press on it means the measurement.

/** how near (css px) a press must pass a segment */
const MEASURE_PICK_PX = 7;
/** metres the hit is pulled toward the camera (a segment lying on a face ties with the face) */
const MEASURE_PICK_LEAD = 0.05;
const _mA = new THREE.Vector3();
const _mB = new THREE.Vector3();

/** @param {any} raycaster @param {any[]} targets @returns {any[]} */
function measureHits(raycaster, targets) {
	/** @type {any} */
	const camera = get(globalCamera);
	/** @type {any} */
	const renderer = get(globalRenderer);
	const height = renderer?.domElement?.clientHeight ?? 0;
	if (!camera?.isPerspectiveCamera || !height) return [];
	const tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
	const o = raycaster.ray.origin.toArray();
	const d = raycaster.ray.direction.toArray();
	/** @type {any[]} */
	const out = [];
	for (const top of targets) {
		top.traverse((/** @type {any} */ node) => {
			const rec = node.userData?.measure ? normalizeMeasure(node.userData.measure) : null;
			if (!rec) return;
			for (let n = node; n; n = n.parent) if (n.visible === false) return;
			node.updateWorldMatrix(true, false);
			let best = null;
			for (let i = 1; i < rec.points.length; i++) {
				const a = _mA.fromArray(rec.points[i - 1]).applyMatrix4(node.matrixWorld).toArray();
				const b = _mB.fromArray(rec.points[i]).applyMatrix4(node.matrixWorld).toArray();
				const r = raySegment(o, d, a, b);
				if (!(r.t > 0)) continue;
				// world units per css pixel at that depth
				const perPixel = (2 * tanHalf * r.t) / height;
				if (r.dist <= MEASURE_PICK_PX * perPixel && (!best || r.t < best.t)) best = r;
			}
			// the TOP-LEVEL object is the pick (a measurement inside a group selects the group,
			// the rule for every other child)
			if (best) out.push({ object: node, distance: Math.max(0, best.t - MEASURE_PICK_LEAD), point: new THREE.Vector3().fromArray(best.point), measure: true });
		});
	}
	return out;
}

// R2: an object animated (or scaled) down to nothing has no geometry left to hit,
// so a viewport click could not reach it and the object list was the only way back.
// Below a few projected pixels it gets a minimum-size hit target at its origin.
//
// SCREEN space, like the vertex handles: a world-space minimum is enormous on a
// small prop and invisible on a terrain (`vertexHandleAdaptive` is the precedent).
//
// OPT-IN (`tinyProxies`), and only Scene's selection asks for it: the snap engine
// and Explorer drops want real surfaces, and a synthetic hit carries no face — so
// their results stay byte-identical to before.

/** below this projected DIAMETER (css px) an object is unhittable in practice */
const TINY_PX = 8;
/** The click target it gets instead, as a projected diameter. Generous on purpose:
 * there is nothing on screen to aim at except the marker dot, and a 5px radius
 * meant a near miss read as "it still cannot be selected". */
const PROXY_PX = 28;

const _proxyCentre = new THREE.Vector3();
const _proxyBox = new THREE.Box3();
const _proxySize = new THREE.Vector3();

/**
 * Synthetic hits for objects too small to raycast. One per top-level object,
 * never for something the real raycast already found.
 * @param {any} raycaster @param {any[]} targets @param {any[]} hits
 * @returns {any[]}
 */
function tinyProxyHits(raycaster, targets, hits) {
	/** @type {any} */
	const camera = get(globalCamera);
	/** @type {any} */
	const renderer = get(globalRenderer);
	const height = renderer?.domElement?.clientHeight ?? 0;
	// perspective only: the pixel-per-world factor below is a tan(fov) relation
	if (!camera?.isPerspectiveCamera || !height) return [];
	/** @type {any[]} */
	const out = [];
	const already = new Set();
	for (const hit of hits) {
		let node = hit.object;
		while (node && !targets.includes(node)) node = node.parent;
		if (node) already.add(node);
	}
	for (const object of targets) {
		if (already.has(object) || object.visible === false) continue;
		// measure from a CURRENT world matrix: the animation tick poses with
		// `updateMatrix` and leaves `matrixWorld` to the render loop, so a
		// just-scaled object would otherwise be measured at its previous size and
		// never qualify as tiny
		object.updateWorldMatrix(true, false);
		_proxyBox.setFromObject(object);
		if (_proxyBox.isEmpty()) continue;
		_proxyBox.getCenter(_proxyCentre);
		const distance = _proxyCentre.distanceTo(camera.position);
		if (!(distance > 0)) continue;
		// world units per css pixel at THIS depth
		const perPixel = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * distance) / height;
		if (!(perPixel > 0)) continue;
		_proxyBox.getSize(_proxySize);
		const projected = Math.max(_proxySize.x, _proxySize.y, _proxySize.z) / perPixel;
		if (projected > TINY_PX) continue; // big enough to hit normally
		if (raycaster.ray.distanceToPoint(_proxyCentre) > (PROXY_PX * perPixel) / 2) continue;
		// no `face`: hitWorldNormal returns null for these, which is why snapping
		// and drops do not ask for them
		out.push({ object, distance, point: _proxyCentre.clone(), tinyProxy: true });
	}
	return out;
}

const _hitNormalMatrix = new THREE.Matrix3();
const _hitWorldNormal = new THREE.Vector3();

/**
 * World-space normal of a raycast hit, or null when the hit carries no face.
 * Returns a CLONE: callers store these (snap candidates), and a shared temp
 * would be rewritten by the next call.
 * @param {any} hit
 * @returns {any} THREE.Vector3 | null
 */
export function hitWorldNormal(hit) {
	if (!hit?.face?.normal || !hit.object) return null;
	return _hitWorldNormal
		.copy(hit.face.normal)
		.applyNormalMatrix(_hitNormalMatrix.getNormalMatrix(hit.object.matrixWorld))
		.normalize()
		.clone();
}
