// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup, globalScene, globalCamera, globalRenderer, selectedObjects } from '../stores/sceneStore';
import { helpersHidden } from './helperLayer';

// A dot for an object you can no longer see.
//
// R2 gave objects animated (or scaled) down to nothing a minimum-size CLICK
// target, and that was only half the fix: the target sits at the object's centre,
// while a user naturally clicks where the shape USED to be — which at any real zoom
// is nowhere near. The report came back unchanged: "still cannot select it from the
// viewport, only from the object list".
//
// So draw the target. Blender's answer to the same problem is the origin dot, which
// is always there and always clickable; this is that, shown only when an object has
// become too small to see. The dot sits exactly where `sceneHits({tinyProxies:true})`
// puts its proxy hit, so what you aim at and what you hit are the same point.
//
// "Too small to see" means COLLAPSED, not far away (edit-cat-squares, 1.93 owner
// report): the first rule was "under 8 css px", which on a phone (DPR 2.6) is a
// 21-device-pixel object in plain view. A cat built from small spheres had its
// head, ears, eyes and paws each covered by a 14 px flat square from a couple of
// metres away, in Edit only. See `wantsTinyDot`.
//
// SCENE-ROOT and LOCAL: never a child of objectsGroup (golden rule 5 — it would
// enter GLTF sync and duplicate on connect), never replicated, never saved. The
// colliderHelpers / cameraHelpers pattern.

/** projected DIAMETER (css px) below which an object is a CANDIDATE — the same
 * threshold scenePick uses to decide an object needs a proxy hit */
const TINY_PX = 8;
/** ...and it gets the dot only when it also draws under this many DEVICE pixels
 * (nothing of it left on screen to be covered) */
export const DOT_DEVICE_PX = 2;
/** ...and is under this size in WORLD units: scaled or animated down to nothing.
 * A normal small part seen from far away is not lost, it is far: zooming in is
 * the answer there, and a dot on each part of a distant model buries the model. */
export const DOT_WORLD_MAX = 0.005;

/**
 * Does this object get a dot? Only one that has no size left: nothing of it
 * reaches the screen AND it is collapsed in the world, not merely distant.
 * @param {number} worldSize largest world-space bounding-box side
 * @param {number} projectedPx its projected diameter, css px
 * @param {number} pixelRatio device pixels per css px
 */
export function wantsTinyDot(worldSize, projectedPx, pixelRatio) {
	if (!(worldSize >= 0) || !(projectedPx >= 0)) return false;
	const ratio = pixelRatio > 0 ? pixelRatio : 1;
	return projectedPx <= TINY_PX && projectedPx * ratio < DOT_DEVICE_PX && worldSize < DOT_WORLD_MAX;
}
const GROUP_NAME = 'tiny-object-markers';

/** @type {any} */
let points = null;
/** @type {any} */
let geometry = null;

const _box = new THREE.Box3();
const _size = new THREE.Vector3();
const _centre = new THREE.Vector3();

/** Build (once) the scene-root Points layer. @param {any} scene */
function ensurePoints(scene) {
	if (points?.parent === scene) return points;
	geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3));
	const material = new THREE.PointsMaterial({
			size: 14,
			sizeAttenuation: false, // a screen-space dot: the object has no size left
			vertexColors: true, // amber normally, white while selected (set per frame below)
			// NOT depthWrite:false-and-forget — these draw on top deliberately (the
			// object is invisible, so there is nothing to be occluded BY), and they
			// are excluded from the postprocessing passes by living at the scene root
			depthTest: false,
			transparent: true,
			opacity: 0.9
	});
	// a round dot: a bare gl point is a flat square, which reads as a rendering fault
	material.onBeforeCompile = (/** @type {any} */ shader) => {
		shader.fragmentShader = shader.fragmentShader.replace(
			'#include <clipping_planes_fragment>',
			'#include <clipping_planes_fragment>\n\tif ( length( gl_PointCoord - vec2( 0.5 ) ) > 0.5 ) discard;'
		);
	};
	points = new THREE.Points(geometry, material);
	points.name = GROUP_NAME;
	points.renderOrder = 998;
	points.frustumCulled = false;
	scene.add(points);
	return points;
}

/** Per-frame: one dot per top-level object that has become too small to see.
 * Cheap by construction — top-level objects only, and it early-outs when there
 * are none (the normal case). */
export function updateTinyMarkers() {
	/** @type {any} */
	const scene = get(globalScene);
	/** @type {any} */
	const group = get(objectsGroup);
	/** @type {any} */
	const camera = get(globalCamera);
	/** @type {any} */
	const renderer = get(globalRenderer);
	const height = renderer?.domElement?.clientHeight ?? 0;
	if (!scene || !group || !camera?.isPerspectiveCamera || !height) return;
	const pixelRatio = renderer.getPixelRatio?.() ?? 1;
	// 30b P1: an aiming aid for the EDITOR — Interact and Play draw no scaffolding
	if (helpersHidden()) {
		if (points) points.visible = false;
		return;
	}

	/** @type {number[]} */
	const spots = [];
	/** @type {string[]} */
	const tints = [];
	for (const child of group.children) {
		if (child.visible === false) continue;
		// a CURRENT world matrix: the animation tick poses with updateMatrix and leaves
		// matrixWorld to the render loop, so a just-scaled object would be measured at
		// its previous size and get no dot until the next frame
		child.updateWorldMatrix(true, false);
		_box.setFromObject(child);
		if (_box.isEmpty()) continue;
		_box.getCenter(_centre);
		const distance = _centre.distanceTo(camera.position);
		if (!(distance > 0)) continue;
		const perPixel = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * distance) / height;
		if (!(perPixel > 0)) continue;
		_box.getSize(_size);
		const worldSize = Math.max(_size.x, _size.y, _size.z);
		if (!wantsTinyDot(worldSize, worldSize / perPixel, pixelRatio)) continue;
		spots.push(_centre.x, _centre.y, _centre.z);
		tints.push(child.uuid);
	}

	if (!spots.length) {
		if (points) points.visible = false;
		return;
	}
	const layer = ensurePoints(scene);
	layer.visible = true;
	const attribute = geometry.getAttribute('position');
	if (attribute.count !== spots.length / 3) {
		geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(spots), 3));
	} else {
		attribute.array.set(spots);
		attribute.needsUpdate = true;
	}
	// A SELECTED dot turns white. Without it there is no way to tell a click landed:
	// the object has no size, so it draws no outline and nothing on screen changes —
	// which reads exactly like "it still cannot be selected".
	const chosen = new Set(get(selectedObjects) ?? []);
	/** @type {number[]} */
	const colours = [];
	for (const uuid of tints) {
		const on = chosen.has(uuid);
		colours.push(on ? 1 : 1, on ? 1 : 0.77, on ? 1 : 0.42);
	}
	const colourAttribute = geometry.getAttribute('color');
	if (!colourAttribute || colourAttribute.count !== tints.length) {
		geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colours), 3));
	} else {
		colourAttribute.array.set(colours);
		colourAttribute.needsUpdate = true;
	}
	geometry.computeBoundingSphere();
}

/** Drop the layer (scene teardown). */
export function disposeTinyMarkers() {
	if (!points) return;
	points.parent?.remove(points);
	points.geometry?.dispose?.();
	points.material?.dispose?.();
	points = null;
	geometry = null;
}

/** test hook: how many dots are showing right now */
export function tinyMarkerCount() {
	if (!points?.visible) return 0;
	return points.geometry?.getAttribute('position')?.count ?? 0;
}
