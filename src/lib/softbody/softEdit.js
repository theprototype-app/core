// Cloth and ropes, the EDITING half (lazy, with the runtime): what an end or a cloth is fastened to, and picking the
// places a cloth is held by on the cloth as it is drawn.

import * as THREE from 'three';
import { get, writable } from 'svelte/store';
import { globalScene, globalCamera, globalRenderer, objectsGroup } from '../../stores/sceneStore';
import { setSoft } from './softProps.js';
import { clothOf, MAX_PIN_POINTS } from './clothCore.js';
import { ropeOf } from './ropeCore.js';
import { restPlaces, softSurfaceOf } from './softRuntime.js';

const find = (/** @type {string} */ uuid) => /** @type {any} */ (get(objectsGroup))?.getObjectByProperty('uuid', uuid) ?? null;
const round = (/** @type {any} */ v) => v.toArray().map((/** @type {number} */ k) => Math.round(k * 1e4) / 1e4);

/**
 * A rope's end tied to something else, where it is now if that is on the thing, else on top of it.
 * @param {any} rope the rope's object @param {'a' | 'b'} side @param {string} to 'loose' | 'here' | an object's uuid
 * @returns {{uuid?: string, at: number[]} | null}
 */
export function placeEnd(rope, side, to) {
	const cfg = ropeOf(rope.userData.rope);
	if (to === 'loose' || !cfg) return null;
	const end = cfg[side];
	const from = end?.uuid ? find(end.uuid) : rope;
	rope.updateWorldMatrix(true, false);
	from?.updateWorldMatrix(true, false);
	// a loose end that is tied down starts a little to the side, so the rope has something to span
	const at = end && from ? from.localToWorld(new THREE.Vector3().fromArray(end.at)) : rope.localToWorld(new THREE.Vector3(cfg.length * 0.8, 0, 0));
	if (to === 'here') return { at: round(rope.worldToLocal(at)) };
	const target = find(to);
	if (!target) return null;
	const box = new THREE.Box3().setFromObject(target);
	if (!box.isEmpty() && !box.clone().expandByScalar(0.05).containsPoint(at)) at.set((box.min.x + box.max.x) / 2, box.max.y, (box.min.z + box.max.z) / 2);
	return { uuid: to, at: round(target.worldToLocal(at)) };
}

/**
 * A cloth fastened to an object or one of its bones, keeping the place it has now.
 * @param {any} cloth @param {string} uuid '' = its own place @param {string} bone '' = the object itself
 */
export function fastenTo(cloth, uuid, bone) {
	const target = uuid ? find(uuid) : null;
	const holder = bone ? target?.getObjectByName(bone) : target;
	if (!holder) return null;
	holder.updateWorldMatrix(true, false);
	cloth.updateWorldMatrix(true, false);
	const rel = holder.matrixWorld.clone().invert().multiply(cloth.matrixWorld).toArray();
	return { uuid, rel, ...(bone ? { bone } : {}) };
}

/** the cloth whose pins are being picked @type {import('svelte/store').Writable<string | null>} */
export const pickingPins = writable(null);
/** @type {(() => void) | null} */
let endPick = null;

/** @param {string | null} uuid null = done */
export function pickPins(uuid) {
	endPick?.();
	endPick = null;
	const canvas = /** @type {any} */ (get(globalRenderer))?.domElement;
	const object = uuid && find(uuid);
	if (!object || !canvas) return;
	pickingPins.set(uuid);
	const dots = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: 0xffb020, size: 10, sizeAttenuation: false, depthTest: false, transparent: true }));
	dots.name = '__softPins';
	dots.userData.local = true;
	dots.renderOrder = 999;
	dots.frustumCulled = false;
	dots.raycast = () => {};
	/** @type {any} */ (get(globalScene))?.add(dots);
	const pins = () => clothOf(object.userData.cloth)?.points ?? [];
	/** where each pin is drawn now */
	const shown = () => {
		const rest = restPlaces(object.uuid);
		return rest ? pins().map((p) => rest.now(rest.nearest(p))) : [];
	};
	let frame = 0;
	const follow = () => {
		frame = requestAnimationFrame(follow);
		if (!object.userData.cloth || !object.parent) return pickPins(null);
		dots.geometry.setFromPoints(shown());
	};
	follow();
	/** @type {{x: number, y: number} | null} */
	let from = null;
	const down = (/** @type {PointerEvent} */ e) => {
		if (e.button === 0) from = { x: e.clientX, y: e.clientY };
	};
	const up = (/** @type {PointerEvent} */ e) => {
		// a drag turns the view, only a click picks
		const still = from && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 5;
		from = null;
		const camera = /** @type {any} */ (get(globalCamera));
		if (!still || !camera || !softSurfaceOf(object.uuid)) return;
		const r = canvas.getBoundingClientRect();
		const at = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
		const list = pins();
		// on a dot (14 px): let go there
		const near = shown().findIndex((p) => {
			const s = p.clone().project(camera);
			return s.z < 1 && Math.hypot(((s.x - at.x) * r.width) / 2, ((s.y - at.y) * r.height) / 2) < 14;
		});
		if (near >= 0) {
			e.stopPropagation();
			setSoft(object.uuid, 'cloth', { points: list.filter((_, i) => i !== near) });
			return;
		}
		const ray = new THREE.Raycaster();
		ray.setFromCamera(at, camera);
		const hit = ray.intersectObject(object, false)[0];
		const rest = hit && restPlaces(object.uuid);
		if (!hit || !rest || list.length >= MAX_PIN_POINTS) return;
		e.stopPropagation();
		setSoft(object.uuid, 'cloth', { pin: 'points', points: [...list, rest.at(rest.under(hit.point))] });
	};
	const key = (/** @type {KeyboardEvent} */ e) => {
		if (e.key !== 'Escape') return;
		e.stopPropagation();
		pickPins(null);
	};
	canvas.addEventListener('pointerdown', down, true);
	window.addEventListener('pointerup', up, true);
	window.addEventListener('keydown', key, true);
	endPick = () => {
		cancelAnimationFrame(frame);
		canvas.removeEventListener('pointerdown', down, true);
		window.removeEventListener('pointerup', up, true);
		window.removeEventListener('keydown', key, true);
		dots.removeFromParent();
		dots.geometry.dispose();
		/** @type {any} */ (dots.material).dispose();
		pickingPins.set(null);
	};
}
