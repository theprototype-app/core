// WHAT PUDDLES REFLECT (lazy, with wetRuntime.js; computers only). The scene is drawn once more, mirrored about the height
// of the largest level ground, at half size and with mips: sharp in standing water, a long smear on wet asphalt. The sky
// map alone left a night street's puddles black. The surface looks it up by WORLD position, so it only answers the camera
// it was drawn for; every other camera, and phones and headsets, keep the sky reflection.
import * as THREE from 'three';
import { get } from 'svelte/store';
import { TControls } from '../../stores/sceneStore';
import { createRenderTarget } from '../render';
import { qualityOverrides } from '../qualityGovernor';
import { HELPER_LAYER } from '../helperLayer';
import { isEditorHelper } from '../water/waterRuntime.js';
import { MIRROR, MIRROR_MAP } from './wetShader.js';

/** the picture's widest side (px) */
const MAX_PX = 1280;
/** a smaller outer picture (a thumbnail, a probe) is not worth a mirror of its own */
const MIN_OUTER_PX = 480;
/** the second drawing may cost this much script time (ms); a scene that stays over it goes without */
const BUDGET_MS = 6;
/** this many dear drawings in a row turn it off (each cheap one takes back two): a hiccup must not blink the puddles */
const DEAR = 45;
/** and is tried again after this long (ms) */
const RETRY_MS = 20000;
/** a scene that was too dear every time waits longer each time, up to this (ms) */
const RETRY_MAX_MS = 300000;
/** parts within this height of each other are one ground (m) */
const STEP = 0.05;
/** the largest meshes looked at, and the triangles sampled of each */
const MESHES = 24;
const TRIANGLES = 3000;

const a = new THREE.Vector3();
const b = new THREE.Vector3();
const c = new THREE.Vector3();
const box = new THREE.Box3();
const world = new THREE.Matrix4();

/** The most texture slots a material can take by itself, features that patch it included. @param {any} material */
export function texturesOf(material) {
	let n = 2; // room for what a feature adds
	for (const k in material) if (material[k]?.isTexture) n++;
	if (material.transmission > 0) n++; // the picture behind the glass
	if (Object.hasOwn(material, 'onBeforeCompile')) n += 5; // painted ground: four layers and where they lie
	// a shader graph brings as many as its author likes; one still loading is null, a cloned material holds plain copies
	for (const u of Object.values(material.userData?.shaderUniforms ?? {})) {
		const v = /** @type {any} */ (u)?.value;
		if (v === null || v?.isTexture || v?.uuid) n++;
	}
	return n;
}

/** The level ground of a scene: heights with the area that lies on them, the largest first.
 * @param {any[]} meshes with fresh world matrices @returns {{ y: number, area: number }[]} */
export function groundLevels(meshes) {
	const big = meshes
		.filter((o) => !o.isInstancedMesh || o.count > 0)
		.map((o) => {
			world.copy(o.matrixWorld);
			const n = o.isInstancedMesh ? o.count : 1;
			if (o.isInstancedMesh) {
				o.getMatrixAt(0, world);
				world.premultiply(o.matrixWorld);
			}
			if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
			box.copy(o.geometry.boundingBox).applyMatrix4(world);
			return { o, n, m: world.clone(), size: (box.max.x - box.min.x) * (box.max.z - box.min.z) * n };
		})
		.filter((x) => x.size > 0.5 && Number.isFinite(x.size))
		.sort((x, y) => y.size - x.size)
		.slice(0, MESHES);
	/** @type {Map<number, { sum: number, area: number }>} */
	const levels = new Map();
	for (const { o, n, m } of big) {
		const at = o.geometry.attributes.position;
		const index = o.geometry.index;
		const count = Math.floor((index ? index.count : at.count) / 3);
		const stride = Math.max(1, Math.ceil(count / TRIANGLES));
		for (let i = 0; i < count; i += stride) {
			const [p, q, r] = index ? [index.getX(i * 3), index.getX(i * 3 + 1), index.getX(i * 3 + 2)] : [i * 3, i * 3 + 1, i * 3 + 2];
			a.fromBufferAttribute(at, p).applyMatrix4(m);
			b.fromBufferAttribute(at, q).applyMatrix4(m);
			c.fromBufferAttribute(at, r).applyMatrix4(m);
			const y = (a.y + b.y + c.y) / 3;
			b.sub(a);
			c.sub(a);
			b.cross(c);
			const len = b.length();
			if (!(len > 0) || b.y / len < 0.985) continue;
			const area = (b.y / 2) * stride * n;
			const key = Math.round(y / STEP);
			const l = levels.get(key) ?? { sum: 0, area: 0 };
			l.sum += y * area;
			l.area += area;
			levels.set(key, l);
		}
	}
	return [...levels.values()]
		.filter((l) => l.area >= 1 && Number.isFinite(l.sum))
		.map((l) => ({ y: l.sum / l.area, area: l.area }))
		.sort((x, y) => y.area - x.area);
}

/** Which ground an eye at `height` sees in its puddles: a large one near below it, not a huge plane far down.
 * @param {{ y: number, area: number }[]} list @param {number} height */
export function groundFor(list, height) {
	let best = null;
	let most = 0;
	for (const l of list) {
		const down = height - l.y;
		const score = down > 0.05 ? Math.min(l.area, 2000) / (1 + (down / 3) ** 2) : 0;
		if (score > most) [best, most] = [l, score];
	}
	return best;
}

const eye = new THREE.Vector3();
const up = new THREE.Vector3();
const look = new THREE.Vector3();
const plane = new THREE.Plane();
const clip = new THREE.Vector4();
const corner = new THREE.Vector4();
const biased = new THREE.Matrix4();

/** Pose `into` as `camera` seen in the level mirror at height y, its near plane laid on the mirror (three's Reflector
 * maths), and write the lookup matrix. @param {any} into @param {any} camera @param {number} y @param {Float32Array} out */
export function mirrorCamera(into, camera, y, out) {
	eye.setFromMatrixPosition(camera.matrixWorld);
	look.set(0, 0, -1).transformDirection(camera.matrixWorld);
	up.set(0, 1, 0).transformDirection(camera.matrixWorld);
	into.position.set(eye.x, 2 * y - eye.y, eye.z);
	into.up.set(up.x, -up.y, up.z);
	into.lookAt(eye.x + look.x, 2 * y - (eye.y + look.y), eye.z + look.z);
	into.far = camera.far;
	into.updateMatrixWorld();
	const p = into.projectionMatrix.copy(camera.projectionMatrix);
	p.elements[8] *= -1; // the picture is flipped left to right, so an off-centre view (a photo tile) leans the other way
	biased.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(p).multiply(into.matrixWorldInverse);
	biased.toArray(out, 0);
	out.set([eye.x, eye.y, eye.z, 1, y, 0, 0, 0], 16);
	// a hair above the ground: the ground itself never enters its own mirror
	plane.setComponents(0, 1, 0, -(y + 0.015)).applyMatrix4(into.matrixWorldInverse);
	clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
	const e = p.elements;
	corner.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
	clip.multiplyScalar(2 / clip.dot(corner));
	e[2] = clip.x;
	e[6] = clip.y;
	e[10] = clip.z + 1;
	e[14] = clip.w;
	into.projectionMatrixInverse.copy(p).invert();
}

/** does any of the picture look down at the mirror? @param {any} camera */
function looksDown(camera) {
	for (const x of [-1, 1])
		for (const y of [-1, 1]) {
			a.set(x, y, 0.5).unproject(camera).sub(eye.setFromMatrixPosition(camera.matrixWorld));
			if (a.y < 0) return true;
		}
	return false;
}

/** @type {{ y: number, area: number }[]} */
let levels = [];
/** @type {any} */
let trigger = null;
/** @type {any} */
let target = null;
/** @type {any} */
let eyeCamera = null;
/** @type {any[]} what stays out of the mirror: editor helpers, the falling rain, the water's own passes */
let left = [];
let tick = 0;
let drawnTick = -1;
const drawnView = new Float32Array(32);
const view = new Float32Array(32);
let inside = false;
let cost = 0;
let dear = 0;
let offUntil = 0;
let retry = RETRY_MS;
/** the renderer's clear colour between frames */
const clearTrue = new THREE.Color();
let clearTrueAlpha = 1;
const clearNow = new THREE.Color();
let draws = 0;
const size = new THREE.Vector2();

/** @param {any} renderer @param {any} scene @param {any} camera */
function draw(renderer, scene, camera) {
	// a pass that swaps every material (motion vectors) shows no puddle, and a second drawing would upset its history
	if (inside || scene.overrideMaterial || !renderer.isWebGLRenderer || renderer.xr.isPresenting || !camera.isPerspectiveCamera) return;
	// a slanted near plane is another mirror's camera (planar water): no mirror in a mirror
	const e = camera.projectionMatrix.elements;
	if (e[2] !== 0 || e[6] !== 0) return;
	const outer = renderer.getRenderTarget();
	if (outer) size.set(outer.width, outer.height);
	else renderer.getDrawingBufferSize(size);
	if (Math.max(size.x, size.y) < MIN_OUTER_PX) return;
	view.set(camera.matrixWorld.elements, 0);
	view.set(camera.projectionMatrix.elements, 16);
	if (drawnTick === tick && view.every((v, i) => v === drawnView[i])) return;
	MIRROR[19] = 0;
	const height = eye.setFromMatrixPosition(camera.matrixWorld).y;
	const ground = groundFor(levels, height);
	if (!ground || !looksDown(camera)) return;
	drawnTick = tick;
	drawnView.set(view);

	const k = Math.min(0.5, MAX_PX / Math.max(size.x, size.y));
	const w = Math.max(1, Math.round(size.x * k));
	const h = Math.max(1, Math.round(size.y * k));
	if (target && (target.width !== w || target.height !== h)) {
		target.dispose();
		target = null;
	}
	target ??= createRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
	eyeCamera ??= new THREE.PerspectiveCamera();
	const began = performance.now();
	mirrorCamera(eyeCamera, camera, ground.y, MIRROR);
	eyeCamera.layers.mask = camera.layers.mask;
	eyeCamera.layers.disable(HELPER_LAYER);

	const tc = /** @type {any} */ (get(TControls));
	const hidden = [tc?.getHelper?.() ?? tc, ...left].filter((o) => o?.visible);
	const cube = renderer.getActiveCubeFace();
	const mip = renderer.getActiveMipmapLevel();
	const shadows = renderer.shadowMap.autoUpdate;
	const xr = renderer.xr.enabled;
	// inside three's glass pass the colour is a passing white, which a nested glass pass would keep for good
	renderer.getClearColor(clearNow);
	const clearNowAlpha = renderer.getClearAlpha();
	inside = true;
	MIRROR[19] = 0; // and nothing reads the picture while it is being drawn
	MIRROR_MAP.map = null;
	for (const o of hidden) o.visible = false;
	try {
		renderer.xr.enabled = false;
		renderer.shadowMap.autoUpdate = false;
		renderer.setClearColor(clearTrue, clearTrueAlpha);
		renderer.setRenderTarget(target);
		renderer.state.buffers.depth.setMask(true);
		renderer.clear();
		renderer.render(scene, eyeCamera);
		MIRROR[19] = 1;
		MIRROR_MAP.map = target.texture;
		draws++;
	} finally {
		for (const o of hidden) o.visible = true;
		renderer.setClearColor(clearNow, clearNowAlpha);
		renderer.shadowMap.autoUpdate = shadows;
		renderer.xr.enabled = xr;
		renderer.setRenderTarget(outer, cube, mip);
		inside = false;
	}
	// the first pictures compile programs: a slow start is not a slow scene
	if (draws <= 8) return;
	const ms = performance.now() - began;
	cost += (Math.min(ms, 25) - cost) * 0.15;
	dear = ms > BUDGET_MS ? dear + 1 : Math.max(0, dear - 2);
	if (dear >= DEAR) {
		dear = 0;
		offUntil = performance.now() + retry;
		retry = Math.min(retry * 2, RETRY_MAX_MS);
		cost = 0;
		draws = 0;
	}
}

/** The ground changed: @param {any[]} meshes */
export function setMirrorGround(meshes) {
	levels = groundLevels(meshes);
}

/** what is in the scene that a puddle must not show (called with each scan) @param {any} scene */
export function scanMirror(scene) {
	if (!trigger) return;
	left = [];
	scene.traverse((/** @type {any} */ o) => {
		if (o === trigger || o.name === 'rain-fall' || o.userData?.__waterVisual || isEditorHelper(o)) left.push(o);
	});
}

/** One frame. @param {any} renderer @param {any} scene @param {boolean} wanted something here is wet, on a computer, in the standard view */
export function tickMirror(renderer, scene, wanted) {
	tick++;
	if (wanted) {
		renderer.getClearColor(clearTrue);
		clearTrueAlpha = renderer.getClearAlpha();
	}
	const q = get(qualityOverrides);
	if (!wanted || !levels.length || q.postOff || q.aoOff || q.lookLite || q.dprScale < 0.8 || performance.now() < offUntil) return stopMirror();
	if (trigger?.parent === scene) return;
	stopMirror();
	// drawn first of all and draws nothing: it runs the mirror inside the outer render, with that camera's final pose
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(9), 3));
	trigger = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false }));
	trigger.name = 'rain-mirror';
	trigger.userData.local = true;
	trigger.frustumCulled = false;
	trigger.renderOrder = -2e9;
	trigger.raycast = () => {};
	trigger.onBeforeRender = draw;
	scene.add(trigger);
	scanMirror(scene);
}

export function stopMirror() {
	MIRROR.fill(0);
	MIRROR_MAP.map = null;
	target?.dispose();
	target = null;
	if (!trigger) return;
	trigger.removeFromParent();
	trigger.geometry.dispose();
	trigger.material.dispose();
	trigger = null;
	left = [];
}

/** (tests) */
export const mirrorDebug = () => ({ resting: performance.now() < offUntil, on: MIRROR[19] === 1, y: MIRROR[20], ground: levels[0] ?? null, draws, ms: +cost.toFixed(2), size: target ? [target.width, target.height] : null });
