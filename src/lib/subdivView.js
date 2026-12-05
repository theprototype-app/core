// fw-mesh-features stage 1: the DERIVED SURFACE of a subdivided object (DESIGN 4.2 as changed by AUDIT.md).
//
// The cage stays `object.geometry`. The surface is a mesh at SCENE ROOT, outside objectsGroup (the `__waterVisual`
// precedent), so no serialiser, outliner, clone, bake, raycast or physics walker ever sees it. It is drawn from the
// scene render bracket (lod.js / waterRuntime chain scene.onBeforeRender / onAfterRender): before each render every
// surface takes its cage's world matrix, visibility, layers, material and shadow flags, a cage whose geometry changed
// is rebuilt, and the CAGE's draw is emptied (drawRange.count = 0) until the bracket closes. Nothing is ever written
// to a saved field: raycast, Box3, edit tools and every serialiser see the full cage between renders.
//
// Rides the lazy mesh-operators chunk (meshOps/index.js re-exports it); subdivProp.js is the eager half.

import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalScene } from '../stores/sceneStore';
import { fromBufferGeometry, storedPartition } from './meshKernel/geometry.js';
import { derivedFacesOf } from './triFrame';
import { buildRefiner, evaluate, computeNormals, cageCornerValues, evaluateCorners, refinerBytesEstimate } from './meshKernel/subdiv.js';

/** display budgets (DESIGN 4.3): refined quads per object, and the stencil memory cap */
export const QUAD_BUDGET = { desktop: 160_000, light: 40_000 };
export const STENCIL_BYTES_MAX = 64 * 1024 * 1024;

/** @type {any} */
let deps = null;
/** @type {Map<string, any>} uuid -> entry */
const entries = new Map();
let renderDepth = 0;
let frames = 0;
let scanSoon = true;
/** @type {any[]} cage geometries emptied for this render, with their counts */
const hidden = [];
/** @type {number | null} test / device-row override of the quad budget */
let budgetOverride = null;

/** @param {number | null} n */
export function setQuadBudget(n) {
	budgetOverride = n;
	for (const e of entries.values()) e.key = null;
}

/** this device's budget: a phone, tablet or headset gets the light one (the Deck row is the owner's) */
export function quadBudget() {
	if (budgetOverride) return budgetOverride;
	const nav = typeof navigator !== 'undefined' ? /** @type {any} */ (navigator) : null;
	const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
	const xr = !!get(globalScene) && !!(/** @type {any} */ (globalThis).__tpXrActive);
	return coarse || xr || /Mobile|Android|Quest/.test(nav?.userAgent ?? '') ? QUAD_BUDGET.light : QUAD_BUDGET.desktop;
}

/**
 * The level this device shows for `levels` on a cage of `faces` faces (quads ~ faces * 4^level after the first
 * level splits each n-gon into n quads; `corners` = the cage corner count, the exact first-level quad count).
 * @param {number} corners @param {number} levels @param {number} budget
 * @returns {{ shown: number, quads: number, why: string }}
 */
export function clampLevel(corners, levels, budget) {
	let shown = levels;
	const quadsAt = (/** @type {number} */ l) => corners * 4 ** (l - 1);
	let why = '';
	while (shown > 0 && quadsAt(shown) > budget) {
		shown--;
		why = 'too many faces for this device';
	}
	while (shown > 0 && refinerBytesEstimate(corners / 4, shown) > STENCIL_BYTES_MAX) {
		shown--;
		why = 'over the 64 MB memory limit';
	}
	return { shown, quads: shown > 0 ? quadsAt(shown) : 0, why: shown < levels ? `shown at level ${shown} on this device: ${why}` : '' };
}

/** @param {any} d */
export function start(d) {
	deps = d;
	installHooks();
	globalScene.subscribe(() => installHooks());
}

/** @param {any} object */
export function sync(object) {
	if (!deps) return;
	const sd = deps.subdivOf(object);
	if (!sd || !deps.isSubdivisible(object)) return drop(object.uuid);
	const e = entries.get(object.uuid);
	if (e) {
		e.object = object;
		e.key = null;
	} else entries.set(object.uuid, { object, surface: null, key: null, shown: 0 });
	installHooks();
}

export function reconcileSoon() {
	scanSoon = true;
}

/** scan objectsGroup: add every subdivided mesh, drop entries whose object left or lost the property */
export function reconcile() {
	scanSoon = false;
	const group = deps && get(deps.objectsGroup);
	if (!group) return;
	/** @type {Set<string>} */
	const seen = new Set();
	group.traverse((/** @type {any} */ n) => {
		if (deps.subdivOf(n) && deps.isSubdivisible(n)) {
			seen.add(n.uuid);
			const e = entries.get(n.uuid);
			if (!e || e.object !== n) sync(n);
		}
	});
	for (const uuid of [...entries.keys()]) if (!seen.has(uuid)) drop(uuid);
}

/** @param {string} uuid */
function drop(uuid) {
	const e = entries.get(uuid);
	if (!e) return;
	entries.delete(uuid);
	if (e.surface) {
		e.surface.removeFromParent();
		e.surface.geometry.dispose();
	}
	deps?.subdivDisplay.update((/** @type {any} */ m) => {
		const { [uuid]: _, ...rest } = m;
		return rest;
	});
}

/** the surface geometry a reader that needs it (file export) uses; null = draw / export the cage @param {any} object */
export function surfaceGeometry(object) {
	const e = object && entries.get(object.uuid);
	return e?.surface && e.shown > 0 && e.object === object ? e.surface.geometry : null;
}

/** the drawn surface mesh (outline, tests) @param {string} uuid */
export function surfaceOf(uuid) {
	return entries.get(uuid)?.surface ?? null;
}

/** @param {any} geometry */
function geometryKey(geometry, levels, uv, budget) {
	const p = geometry.attributes.position;
	return `${geometry.uuid}:${p.version}:${geometry.index?.version ?? -1}:${levels}:${uv}:${budget}`;
}

/**
 * Build the surface geometry for a cage at `levels` (the arrays the view and the tests share).
 * Corner-split layout: 4 vertices per refined quad (position + normal by row, uv by corner), 6 indices, one group
 * per material slot.
 * @param {any} cageGeometry @param {number} levels @param {'linear' | 'smooth'} uv @param {boolean} slots
 */
export function buildSurfaceGeometry(cageGeometry, levels, uv, slots) {
	// the face editor's partition (stored, else derived the same way), so the surface equals Apply's result
	const partition = derivedFacesOf(cageGeometry, storedPartition(cageGeometry));
	const view = Object.create(cageGeometry);
	view.userData = { ...cageGeometry.userData, __topo: { counts: partition.map((f) => f.length), tris: partition.flat() } };
	const { mesh } = fromBufferGeometry(view, { weld: 0 });
	const hasUv = !!mesh.attrs.uv;
	const R = buildRefiner(mesh, { levels, ...(hasUv ? { uv } : {}) });
	const pos = new Float32Array(R.vertexCount * 3);
	evaluate(R, R.cage, pos);
	const nrm = computeNormals(R, pos, new Float32Array(R.vertexCount * 3));
	const cuv = hasUv ? evaluateCorners(R, cageCornerValues(R, mesh, 'uv'), 2) : null;
	const nq = R.quads.length / 4;
	const P = new Float32Array(nq * 12);
	const N = new Float32Array(nq * 12);
	const U = cuv ? new Float32Array(nq * 8) : null;
	for (let c = 0; c < nq * 4; c++) {
		const r = R.quads[c];
		for (let k = 0; k < 3; k++) {
			P[c * 3 + k] = pos[r * 3 + k];
			N[c * 3 + k] = nrm[r * 3 + k];
		}
		if (U && cuv) {
			U[c * 2] = cuv[c * 2];
			U[c * 2 + 1] = cuv[c * 2 + 1];
		}
	}
	const faces = mesh.faceIds();
	const slotOf = (/** @type {number} */ q) => (slots ? mesh.fMat[faces[R.quadParentFace[q]]] : 0);
	/** @type {Map<number, number[]>} */
	const bySlot = new Map();
	for (let q = 0; q < nq; q++) {
		const s = slotOf(q);
		if (!bySlot.has(s)) bySlot.set(s, []);
		/** @type {number[]} */ (bySlot.get(s)).push(q);
	}
	const index = new Uint32Array(nq * 6);
	const g = new THREE.BufferGeometry();
	let at = 0;
	for (const s of [...bySlot.keys()].sort((a, b) => a - b)) {
		const startAt = at;
		for (const q of /** @type {number[]} */ (bySlot.get(s))) {
			const b = q * 4;
			index.set([b, b + 1, b + 2, b, b + 2, b + 3], at);
			at += 6;
		}
		if (slots) g.addGroup(startAt, at - startAt, s);
	}
	g.setAttribute('position', new THREE.BufferAttribute(P, 3));
	g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
	if (U) g.setAttribute('uv', new THREE.BufferAttribute(U, 2));
	g.setIndex(new THREE.BufferAttribute(index, 1));
	g.computeBoundingSphere();
	g.computeBoundingBox();
	return { geometry: g, refiner: R, mesh, quads: nq };
}

/** @param {any} e */
function rebuild(e) {
	const object = e.object;
	const sd = deps.subdivOf(object);
	const geo = object.geometry;
	const budget = quadBudget();
	const key = geometryKey(geo, sd.levels, sd.uv, budget);
	if (e.key === key) return;
	e.key = key;
	const corners = geo.index ? geo.index.count : geo.attributes.position.count; // an upper bound on cage corners
	const clamp = clampLevel(corners, sd.levels, budget);
	e.shown = clamp.shown;
	if (e.surface) {
		e.surface.removeFromParent();
		e.surface.geometry.dispose();
		e.surface = null;
	}
	if (clamp.shown > 0) {
		try {
			const built = buildSurfaceGeometry(geo, clamp.shown, sd.uv, Array.isArray(object.material));
			const surface = new THREE.Mesh(built.geometry, object.material);
			surface.name = 'subdiv-surface';
			surface.userData.__helper = true;
			surface.matrixAutoUpdate = false;
			surface.matrixWorldAutoUpdate = false;
			surface.raycast = () => {};
			e.surface = surface;
			e.quads = built.quads;
		} catch (err) {
			console.warn('[subdiv] surface build failed; the cage is drawn', err);
			e.shown = 0;
			clamp.why = 'could not be subdivided: the cage is shown';
		}
	}
	deps.subdivDisplay.update((/** @type {any} */ m) => ({ ...m, [object.uuid]: { levels: sd.levels, shown: e.shown, why: clamp.why, quads: e.quads ?? 0 } }));
}

/** is `object` still under objectsGroup, and visible all the way up? @param {any} object @param {any} group */
function liveAndVisible(object, group) {
	let visible = true;
	/** @type {any} */
	let n = object;
	while (n && n !== group) {
		if (!n.visible) visible = false;
		n = n.parent;
	}
	return n === group ? (visible ? 1 : 0) : -1;
}

/** @param {any} _r @param {any} scene */
function beforeRender(_r, scene) {
	prevBefore?.apply(scene, arguments);
	if (renderDepth++ > 0 || !deps) return;
	restoreCages();
	if (scanSoon || ++frames % 30 === 0) reconcile();
	const group = get(deps.objectsGroup);
	for (const e of entries.values()) {
		const object = e.object;
		const state = liveAndVisible(object, group);
		if (state < 0 || !deps.subdivOf(object)) {
			scanSoon = true;
			if (e.surface) e.surface.visible = false;
			continue;
		}
		rebuild(e);
		const s = e.surface;
		if (!s) continue;
		if (s.parent !== scene) scene.add(s);
		s.visible = state === 1;
		s.matrixWorld.copy(object.matrixWorld);
		s.matrix.copy(object.matrixWorld);
		s.layers.mask = object.layers.mask;
		s.material = object.material;
		s.castShadow = object.castShadow;
		s.receiveShadow = object.receiveShadow;
		s.renderOrder = object.renderOrder;
		const dr = object.geometry.drawRange;
		hidden.push(object.geometry, dr.count);
		dr.count = 0;
	}
}

function restoreCages() {
	for (let i = 0; i < hidden.length; i += 2) hidden[i].drawRange.count = hidden[i + 1];
	hidden.length = 0;
}

/** @param {any[]} args */
function afterRender(...args) {
	if (--renderDepth <= 0) {
		renderDepth = 0;
		restoreCages();
	}
	prevAfter?.(...args);
}

/** @type {any} */
let hooked = null;
/** @type {any} */
let prevBefore = null;
/** @type {any} */
let prevAfter = null;
function installHooks() {
	const scene = get(globalScene);
	if (!scene || hooked === scene || !entries.size) return;
	const proto = THREE.Object3D.prototype;
	prevBefore = scene.onBeforeRender !== proto.onBeforeRender ? scene.onBeforeRender : null;
	prevAfter = scene.onAfterRender !== proto.onAfterRender ? scene.onAfterRender : null;
	scene.onBeforeRender = beforeRender;
	scene.onAfterRender = afterRender;
	hooked = scene;
}

/** test seam */
export function viewState() {
	return [...entries.values()].map((e) => ({ uuid: e.object.uuid, shown: e.shown, quads: e.quads ?? 0, drawn: !!e.surface?.parent && e.surface.visible }));
}
