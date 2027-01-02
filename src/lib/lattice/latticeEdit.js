// 111 DEFORM — THE CAGE AND THE GIZMO ON ONE CONTROL POINT (the lodLevelEdit shape).
//
// While an object's lattice is being edited, a scene-root helper draws the cage (lines between neighbouring points)
// and a dot per control point, following the DRAWN pose every frame. A press on a dot puts the app's transform gizmo
// on a scene-root PROXY at that point (`userData.isLatticeProxy`: Scene.svelte routes objectChange and
// dragging-changed here and sends no `move`). Every frame of the drag writes three floats into the pose (nothing
// stored) and streams `latticePt` to peers at most 20 times a second; the release commits ONE `lattice` write with
// the pre-drag block as its undo state. LOCAL: which object is being edited is this screen's business.

import * as THREE from 'three';
import { writable, get } from 'svelte/store';
import { TControls, globalScene, objectsGroup, selectedObjects, globalCamera as cameraStore, globalRenderer as rendererStore } from '../../stores/sceneStore';
import { normalizeLattice, pointCount, pointIndex, restPoint } from './latticeCore.js';
import { latticeWorldPoint, latticePoseOf, previewLatticePoint } from './latticeRuntime.js';
import { setLatticePoints, streamLatticePoint } from './latticeActions.js';
import { autoKeyFor, captureLatticeKeys, playheadOf } from '../animationPreview';
import { beginHistoryBatch, endHistoryBatch, historyBatchOpen } from '../history';

/** {uuid, index} while a lattice is open for editing (index -1 = no point picked). LOCAL. @type {import('svelte/store').Writable<{uuid: string, index: number} | null>} */
export const latticeEditing = writable(null);

/** @type {{ uuid: string, index: number, group: any, lines: any, dots: any, proxy: any, shape: string, before: any, lastStream: number, dom: any } | null} */
let S = null;

let tookPress = false;

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _rest = [0, 0, 0];

/** @param {string} uuid */
const ownerOf = (uuid) => get(objectsGroup)?.getObjectByProperty('uuid', uuid) ?? null;

/** (re)build the cage for the lattice's counts @param {any} lat */
function buildHelper(lat) {
	if (!S) return;
	const [nx, ny, nz] = lat.n;
	const count = pointCount(lat.n);
	/** @type {number[]} */
	const pairs = [];
	for (let k = 0; k < nz; k++)
		for (let j = 0; j < ny; j++)
			for (let i = 0; i < nx; i++) {
				const a = pointIndex(i, j, k, lat.n);
				if (i + 1 < nx) pairs.push(a, pointIndex(i + 1, j, k, lat.n));
				if (j + 1 < ny) pairs.push(a, pointIndex(i, j + 1, k, lat.n));
				if (k + 1 < nz) pairs.push(a, pointIndex(i, j, k + 1, lat.n));
			}
	S.group.clear();
	const lineGeo = new THREE.BufferGeometry();
	lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pairs.length * 3), 3));
	lineGeo.userData.pairs = pairs;
	S.lines = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ color: 0xffb020, depthTest: false, transparent: true, opacity: 0.85 }));
	const dotGeo = new THREE.BufferGeometry();
	dotGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
	dotGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3).fill(1), 3));
	S.dots = new THREE.Points(dotGeo, new THREE.PointsMaterial({ size: 9, sizeAttenuation: false, vertexColors: true, depthTest: false, transparent: true }));
	for (const o of [S.lines, S.dots]) {
		o.frustumCulled = false;
		o.renderOrder = 999;
		o.userData.isLatticeHelper = true;
		o.raycast = () => {};
		S.group.add(o);
	}
	S.shape = lat.n.join('x');
}

/**
 * Open `uuid`'s lattice for editing (cage + dots). Returns false when the object has none.
 * @param {string} uuid
 */
export function startLatticeEdit(uuid) {
	const owner = ownerOf(uuid);
	const scene = get(globalScene);
	const lat = owner?.userData.lattice ? normalizeLattice(owner.userData.lattice) : null;
	if (!owner || !scene || !lat) return false;
	stopLatticeEdit();
	const group = new THREE.Group();
	group.name = 'lattice-edit-helper';
	group.userData = { isLatticeHelper: true };
	scene.add(group);
	/** @type {any} */
	const dom = get(rendererStore)?.domElement ?? null;
	S = { uuid, index: -1, group, lines: null, dots: null, proxy: null, shape: '', before: null, lastStream: 0, dom };
	buildHelper(lat);
	dom?.addEventListener('pointerdown', onPointerDown, true);
	dom?.addEventListener('pointerup', swallowAfterPress, true);
	dom?.addEventListener('click', swallowAfterPress, true);
	latticeEditing.set({ uuid, index: -1 });
	updateLatticeEdit();
	return true;
}

/** Close the cage; the gizmo goes back on the object when it is still selected by the caller. */
export function stopLatticeEdit() {
	if (!S) return;
	/** @type {any} */
	const controls = get(TControls);
	if (S.proxy) {
		if (controls?.object === S.proxy) controls.detach();
		S.proxy.removeFromParent();
	}
	S.dom?.removeEventListener('pointerdown', onPointerDown, true);
	S.dom?.removeEventListener('pointerup', swallowAfterPress, true);
	S.dom?.removeEventListener('click', swallowAfterPress, true);
	S.group.removeFromParent();
	S.lines?.geometry.dispose();
	S.lines?.material.dispose();
	S.dots?.geometry.dispose();
	S.dots?.material.dispose();
	S = null;
	latticeEditing.set(null);
}

/** Per frame (Scene's task, after tickLattices): the cage follows the drawn pose and the owner's transform. */
export function updateLatticeEdit() {
	if (!S) return;
	const owner = ownerOf(S.uuid);
	const lat = owner?.userData.lattice;
	// the cage belongs to a SELECTED object (Scene takes the gizmo off whenever nothing is selected): losing the
	// selection closes it
	if (!owner || !lat || !get(selectedObjects).includes(S.uuid)) {
		stopLatticeEdit();
		return;
	}
	// the gizmo went elsewhere (back on the object, onto another proxy): no point is picked any more
	if (S.index >= 0 && /** @type {any} */ (get(TControls))?.object !== S.proxy) {
		S.index = -1;
		latticeEditing.set({ uuid: S.uuid, index: -1 });
	}
	if (lat.n.join('x') !== S.shape) buildHelper(normalizeLattice(lat));
	const dots = S.dots.geometry.attributes.position;
	const colors = S.dots.geometry.attributes.color;
	for (let i = 0; i < dots.count; i++) {
		if (!latticeWorldPoint(owner, i, _v)) return;
		dots.setXYZ(i, _v.x, _v.y, _v.z);
		if (i === S.index) colors.setXYZ(i, 1, 0.35, 0.1);
		else colors.setXYZ(i, 1, 1, 1);
	}
	dots.needsUpdate = true;
	colors.needsUpdate = true;
	const line = S.lines.geometry.attributes.position;
	const pairs = S.lines.geometry.userData.pairs;
	for (let i = 0; i < pairs.length; i++) line.setXYZ(i, dots.getX(pairs[i]), dots.getY(pairs[i]), dots.getZ(pairs[i]));
	line.needsUpdate = true;
}

/** Screen position (CSS px in the canvas) of control point `index`, for a suite to aim at. @param {number} index */
export function latticePointScreen(index) {
	if (!S) return null;
	const owner = ownerOf(S.uuid);
	/** @type {any} */
	const cam = get(cameraStore);
	const rect = S.dom?.getBoundingClientRect();
	if (!owner || !cam || !rect || !latticeWorldPoint(owner, index, _v)) return null;
	_v.project(cam);
	return { x: rect.left + ((_v.x + 1) / 2) * rect.width, y: rect.top + ((1 - _v.y) / 2) * rect.height, depth: _v.z };
}

// HIT AREAS (111 deform-ui, the touch rule of #778): a finger takes a dot within 22 px of its centre (a 44 px
// target, the gizmo faces' own TOUCH_SLACK), a mouse or a pen within 10 px. Nearest wins, so dense cages share.
export const DOT_HIT_TOUCH = 22;
export const DOT_HIT_MOUSE = 10;

/**
 * The control point under client x / y, nearest first, or -1. `kind` 'touch' = a finger's radius. The point the
 * gizmo stands on is left out while the gizmo is on it (its handles answer there).
 * @param {number} x @param {number} y @param {'touch' | 'mouse'} [kind]
 */
export function latticeDotAt(x, y, kind = 'mouse') {
	if (!S) return -1;
	const count = S.dots.geometry.attributes.position.count;
	const r = kind === 'touch' ? DOT_HIT_TOUCH : DOT_HIT_MOUSE;
	/** @type {any} */
	const controls = get(TControls);
	const onPoint = S.proxy && controls?.object === S.proxy ? S.index : -1;
	let best = -1;
	let bestD = r * r;
	for (let i = 0; i < count; i++) {
		if (i === onPoint) continue;
		const s = latticePointScreen(i);
		if (!s || s.depth > 1) continue;
		const d = (s.x - x) ** 2 + (s.y - y) ** 2;
		if (d < bestD) {
			bestD = d;
			best = i;
		}
	}
	return best;
}

/** capture-phase press on the canvas: a dot takes it (before the scene's own selection click) @param {PointerEvent} event */
function onPointerDown(event) {
	if (!S || event.button !== 0) return;
	/** @type {any} */
	const controls = get(TControls);
	if (controls?.dragging) return;
	// WHO TAKES A PRESS ON A DOT. While the gizmo stands on a control point, its handles do (a finger has no hover, so
	// the gizmo is asked first: a press on a handle over a dot stays the gizmo's). While it still stands on the OBJECT,
	// the dot does: the cage is open to pick points, and the object's own handles can sit right on them (the box
	// style's corner and face handles ARE the corners and face centres of a fresh lattice: with a mouse hovering one,
	// no point of a 2 x 2 x 2 cage could be picked at all).
	if (S.proxy && controls?.object === S.proxy) {
		if (typeof controls._getPointer === 'function') controls.pointerHover?.(controls._getPointer(event));
		if (controls.axis) return;
	}
	const index = latticeDotAt(event.clientX, event.clientY, event.pointerType === 'touch' ? 'touch' : 'mouse');
	if (index < 0) return;
	// the canvas is the event's own target, so only stopIMMEDIATEPropagation keeps the scene's, the orbit controls' and
	// the gizmo's listeners on the same element from also taking the press (and the click after it from deselecting)
	event.stopImmediatePropagation();
	event.preventDefault();
	tookPress = true;
	selectLatticePoint(index);
}

/** the pointerup and the click that belong to a press a dot took: nobody else's @param {Event} event */
function swallowAfterPress(event) {
	if (!tookPress) return;
	event.stopImmediatePropagation();
	if (event.type === 'click') tookPress = false;
	else setTimeout(() => (tookPress = false), 0); // a press that ends off the canvas fires no click
}

/** Put the gizmo on control point `index` (-1 takes it off). @param {number} index */
export function selectLatticePoint(index) {
	if (!S) return false;
	const owner = ownerOf(S.uuid);
	/** @type {any} */
	const controls = get(TControls);
	const scene = get(globalScene);
	if (!owner || !controls || !scene) return false;
	if (index < 0) {
		if (S.proxy && controls.object === S.proxy) controls.detach();
		S.index = -1;
		latticeEditing.set({ uuid: S.uuid, index: -1 });
		return true;
	}
	if (!latticeWorldPoint(owner, index, _v)) return false;
	if (!S.proxy) {
		S.proxy = new THREE.Object3D();
		S.proxy.name = 'lattice-point-proxy';
		S.proxy.userData = { isLatticeProxy: true };
		scene.add(S.proxy);
	}
	S.proxy.position.copy(_v);
	// the proxy stands in the owner's orientation, so "local" gizmo axes are the lattice's axes
	owner.getWorldQuaternion(S.proxy.quaternion);
	S.proxy.updateMatrixWorld(true);
	S.index = index;
	controls.attach(S.proxy);
	controls.setMode?.('translate');
	controls.visible = true;
	latticeEditing.set({ uuid: S.uuid, index });
	return true;
}

/** the proxy's place as the picked point's owner-local offset */
function currentOffset() {
	if (!S?.proxy || S.index < 0) return null;
	const owner = ownerOf(S.uuid);
	const lat = owner?.userData.lattice;
	if (!owner || !lat) return null;
	owner.updateWorldMatrix(true, false);
	_w.copy(S.proxy.position).applyMatrix4(_m.copy(owner.matrixWorld).invert());
	restPoint(lat, S.index, _rest);
	return [_w.x - _rest[0], _w.y - _rest[1], _w.z - _rest[2]];
}

/** Scene.svelte's objectChange for the proxy: the point follows live, locally; peers get the stream. */
export function onLatticeProxyMoved() {
	const off = currentOffset();
	if (!S || !off) return;
	const owner = ownerOf(S.uuid);
	previewLatticePoint(owner, S.index, off[0], off[1], off[2]);
	const now = performance.now();
	if (now - S.lastStream >= 50) {
		S.lastStream = now;
		streamLatticePoint(S.uuid, S.index, off);
	}
}

/**
 * 111 deform-motion: REC armed + a control point let go of = the point in the block (the authored shape, as a gizmo
 * move with REC keeps the object where it was put) AND keys on its X / Y / Z rows at the playhead, also while the
 * clip plays: ONE undo step. Only the dragged point changes in the block, so a playing clip's frame is not baked
 * into the other points. @param {string} uuid @param {number} index @param {any} before the block as the drag began
 * @param {number[]} off the point's offset where it was let go
 */
function recordPointKeys(uuid, index, before, off) {
	const r = (/** @type {number} */ v) => Math.round(v * 1e5) / 1e5;
	const to = off.map(r);
	const p = Array.from(before.p ?? [], (/** @type {any} */ v) => Number(v) || 0);
	const from = [0, 1, 2].map((a) => p[index * 3 + a] ?? 0);
	for (let a = 0; a < 3; a++) p[index * 3 + a] = to[a];
	const ownBatch = !historyBatchOpen();
	if (ownBatch) beginHistoryBatch();
	try {
		setLatticePoints(uuid, p, { before });
		captureLatticeKeys(uuid, playheadOf(uuid), index, from, to);
	} finally {
		if (ownBatch) endHistoryBatch('Auto-key');
	}
}

/** Scene.svelte's dragging-changed for the proxy: release = ONE undoable, replicated write. @param {boolean} dragging */
export function onLatticeProxyDragChanged(dragging) {
	if (!S || S.index < 0) return;
	const owner = ownerOf(S.uuid);
	if (!owner) return;
	if (dragging) {
		S.before = JSON.parse(JSON.stringify(owner.userData.lattice ?? null));
		return;
	}
	const off = currentOffset();
	// 111 deform-motion (roadmap 110's card): with REC armed for this object the drag is ALSO keys at the playhead
	if (off && S.before && get(autoKeyFor) === S.uuid) {
		recordPointKeys(S.uuid, S.index, S.before, off);
		S.before = null;
		return;
	}
	if (off) {
		const pose = latticePoseOf(owner);
		const r = (/** @type {number} */ v) => Math.round(v * 1e5) / 1e5;
		// the whole drawn pose is what gets stored (the drag only moved one point of it)
		const p = pose ? Array.from(pose, r) : null;
		if (p) setLatticePoints(S.uuid, p, { before: S.before });
	}
	S.before = null;
}
