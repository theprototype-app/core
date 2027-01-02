// 206 A1: MOVING PICTURES of a figure, for the Animations window. One copy of the figure, one shared off-screen renderer
// (render/offscreen.js): each picture poses the copy at its own clip and time, draws it, and copies the frame out. The
// scene's own figure is never touched, and only pictures in view are drawn.
//
// The copy wears plain materials made from the figure's own colour and picture maps: its real ones carry the scene
// renderer's shader patches (fur, wetness, shadows), which another renderer would have to compile again.
import * as THREE from 'three';
import { acquireOffscreen, blitOffscreen } from '../render/offscreen.js';
import { cloneSkinned } from '../skeletonShare.js';
import { restRowsOf } from '../animatedImports';

/** @typedef {{canvas: HTMLCanvasElement, clip: THREE.AnimationClip | null, moving: boolean, first?: boolean, turn?: number, drawn?: boolean}} Picture first = drawn every frame, before the others take turns */

/** ms of one frame the pictures may take; what is left over is drawn in the next one */
export const FRAME_MS = 6;

/** the picture to draw after `last`, when `n` are in view @param {number} last @param {number} n */
export const nextPicture = (last, n) => (n ? (last + 1) % n : -1);

/** @param {any} m */
function plain(m) {
	return new THREE.MeshLambertMaterial({
		color: m?.color?.isColor ? m.color.clone() : new THREE.Color(0.7, 0.7, 0.7),
		map: m?.map?.isTexture ? m.map : null,
		vertexColors: !!m?.vertexColors,
		transparent: !!m?.transparent,
		opacity: m?.opacity ?? 1,
		alphaTest: m?.alphaTest ?? 0,
		side: m?.side ?? THREE.FrontSide
	});
}

/** @param {any} root the figure in the scene */
export function previewStage(root) {
	const scene = new THREE.Scene();
	const sun = new THREE.DirectionalLight(0xffffff, 2.2);
	sun.position.set(2, 4, 3);
	scene.add(new THREE.HemisphereLight(0xffffff, 0x777788, 2), sun);
	const copy = /** @type {any} */ (cloneSkinned(root));
	copy.position.set(0, 0, 0);
	copy.quaternion.identity();
	copy.visible = true;
	/** @type {THREE.Material[]} */
	const mine = [];
	/** @type {any[]} */
	const drop = [];
	copy.traverse((/** @type {any} */ o) => {
		if (o === copy) return;
		const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : null;
		if (o.isLight || o.isCamera || o.isLine || o.isPoints || o.isInstancedMesh || mats?.some((/** @type {any} */ m) => m?.isShaderMaterial)) return void drop.push(o);
		if (!mats) return;
		const own = mats.map(plain);
		mine.push(...own);
		o.material = Array.isArray(o.material) ? own : own[0];
		o.castShadow = o.receiveShadow = false;
		o.frustumCulled = false;
		o.onBeforeRender = o.onAfterRender = () => {};
	});
	for (const o of drop) o.removeFromParent();
	/** the figure may be mid-stride: the copy starts from rest @type {{o: any, r: any}[]} */
	const rest = [];
	const seen = new Set();
	for (const r of restRowsOf(root.uuid)) {
		if (seen.has(r.name)) continue;
		seen.add(r.name);
		const o = copy.getObjectByName(r.name);
		if (o && o !== copy) rest.push({ o, r });
	}
	const toRest = () => {
		for (const { o, r } of rest) {
			o.position.fromArray(r.t);
			o.quaternion.fromArray(r.q);
			o.scale.fromArray(r.s);
		}
	};
	toRest();
	const pivot = new THREE.Group();
	pivot.add(copy);
	scene.add(pivot);
	scene.updateMatrixWorld(true);

	const box = new THREE.Box3();
	copy.traverse((/** @type {any} */ o) => {
		if (!o.isMesh) return;
		if (o.isSkinnedMesh) o.computeBoundingBox();
		const b = o.isSkinnedMesh ? o.boundingBox : (o.geometry.boundingBox ?? (o.geometry.computeBoundingBox(), o.geometry.boundingBox));
		if (b && !b.isEmpty()) box.union(b.clone().applyMatrix4(o.matrixWorld));
	});
	if (box.isEmpty()) box.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
	const size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3());
	// half of what must fit, with room for a jump or a stretched leg
	const tall = size.y * 0.62, wide = Math.max(size.x, size.z) * 0.6, reach = Math.max(tall, wide);
	// a long body (an animal) is looked at from its side, a person from the front, both a little turned
	const side = size.z > size.y * 1.1 ? Math.PI / 2 : 0;
	const camera = new THREE.PerspectiveCamera(30, 1, reach * 0.05, reach * 40);
	/** the bone the picture follows, so a walk that travels stays in it @type {any} */
	let lead = null;
	copy.traverse((/** @type {any} */ o) => (lead ??= o.isSkinnedMesh ? (o.skeleton.bones.find((/** @type {any} */ b) => /hips|pelvis/i.test(b.name)) ?? o.skeleton.bones[0]) : null));
	const home = new THREE.Vector3(), at = new THREE.Vector3();
	lead?.getWorldPosition(home);

	const lease = acquireOffscreen();
	const mixer = new THREE.AnimationMixer(copy);
	/** @type {THREE.AnimationAction | null} */
	let action = null;

	/** @param {THREE.AnimationClip | null} clip @param {number} time */
	function pose(clip, time) {
		if (action?.getClip() !== clip) {
			if (action) mixer.stopAllAction(), mixer.uncacheClip(action.getClip());
			action = clip ? mixer.clipAction(clip).play() : null;
			toRest();
		}
		if (action && clip) {
			action.time = clip.duration > 0 ? time % clip.duration : 0;
			mixer.update(0);
		}
		pivot.position.set(0, 0, 0);
		scene.updateMatrixWorld(true);
		if (!lead) return;
		lead.getWorldPosition(at);
		pivot.position.set(home.x - at.x, 0, home.z - at.z);
		pivot.updateMatrixWorld(true);
	}

	/** @param {Picture} p @param {number} time seconds */
	function draw(p, time) {
		const w = p.canvas.clientWidth, h = p.canvas.clientHeight;
		if (!w || !h) return;
		pose(p.clip, time);
		const far = Math.max(tall, (wide * h) / w) / Math.tan(THREE.MathUtils.degToRad(15)) + wide * 0.5;
		const turn = side + 0.55 + (p.turn ?? 0);
		camera.aspect = w / h;
		camera.position.set(mid.x + Math.sin(turn) * far, mid.y + far * 0.18, mid.z + Math.cos(turn) * far);
		camera.lookAt(mid);
		camera.updateProjectionMatrix();
		blitOffscreen(lease, p.canvas, w, h, Math.min(2, globalThis.devicePixelRatio || 1), (r) => r.render(scene, camera));
		p.drawn = true;
	}

	/** @type {Picture[]} */
	let pictures = [];
	let last = -1, raf = 0, stopped = false;
	const stats = { frames: 0, drawn: 0, ms: 0 };

	/** @param {number} now */
	function frame(now) {
		if (stopped) return;
		raf = requestAnimationFrame(frame);
		const due = pictures.filter((p) => p.clip && (p.moving || !p.drawn));
		if (!due.length) return;
		const t0 = performance.now();
		const one = (/** @type {Picture} */ p) => (draw(p, p.moving ? now / 1000 : (p.clip?.duration ?? 0) * 0.3), stats.drawn++);
		due.filter((p) => p.first).forEach(one);
		// then one picture at least, and as many as fit: with too many each moves in larger steps, never slower, and the scene keeps its speed
		const todo = due.filter((p) => !p.first);
		for (let n = 0; n < todo.length && (!n || performance.now() - t0 < FRAME_MS); n++) one(todo[(last = nextPicture(last, todo.length))]);
		stats.frames++;
		stats.ms = performance.now() - t0;
	}
	raf = requestAnimationFrame(frame);

	return {
		/** what is in view now @param {Picture[]} list */
		show(list) {
			pictures = list;
		},
		stats,
		dispose() {
			stopped = true;
			cancelAnimationFrame(raf);
			mixer.stopAllAction();
			copy.traverse((/** @type {any} */ o) => o.isSkinnedMesh && o.skeleton.dispose());
			for (const m of mine) m.dispose();
			lease.release();
		}
	};
}
