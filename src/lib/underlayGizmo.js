// 81 X4: MOVE / ROTATE / SCALE A REFERENCE IMAGE WITH THE GIZMO, and CALIBRATE ITS SCALE BY TWO
// POINTS. A reference image is unpickable by construction (underlays.js), so both start from the
// Reference images window, never from a click on the plane.
//  · THE GIZMO is the app's one TransformControls on a scene-root PROXY (`userData.isUnderlayProxy`,
//    the lodLevelEdit shape): Scene.svelte routes the proxy's objectChange and dragging-changed
//    here FIRST and broadcasts no `move` — the row is written through `updateUnderlay`, which is
//    LOCAL unless the row is shared, and then reaches the room as the row it already was. The
//    object selection is put down when it starts (one gizmo), and any new selection, Play, VR, the
//    window closing or the row being locked or removed takes it off again. Scale keeps the
//    picture's aspect: the axis you drag (local X = the image's width, Y = its height) sets the
//    factor; Z, its thickness, means nothing and does nothing.
//  · CALIBRATE: two clicks in the viewport land on the picture's PLANE (Scene's click path asks
//    here before its gizmo guard, the snapAnchorPicking shape), the window asks how far apart they
//    really are, and the picture is scaled about the first point (underlayEdit.calibratePatch).
// Nothing here records undo: a reference image is a working aid outside the scene's history
// (Ctrl+Z neither undoes nor records a change to one). What stands in for it (81 X4 follow-up):
//  · Esc DURING a gizmo drag ends the drag and puts the pose (position, rotation, width) back to
//    where the drag began; Esc while calibrating (the capture stack's entry, captureModes.js)
//    drops the picked points and changes nothing;
//  · the row's RESET puts every look-and-place field back to what it was when the Reference images
//    window was opened (or the image added, if later): `markUnderlayBaselines` / `resetUnderlay`.
import * as THREE from 'three';
import { writable, get } from 'svelte/store';
import { TControls, globalScene, selectedObjects, transformMode, isLocked, isVRMode } from '../stores/sceneStore';
import { showToast } from '../stores/appStore';
import { underlays, updateUnderlay, isMine } from './underlays';
import { planeHit, calibratePatch, editSnapshot } from './underlayEdit';
import { applySelectionSet } from './objectActions';

/** the id of the row carrying the gizmo, or null. LOCAL. */
export const underlayGizmo = writable(/** @type {string | null} */ (null));
/** the two-point calibration in progress: the row and the points picked so far (root frame). LOCAL. */
export const underlayCalibrate = writable(/** @type {{id: string, points: number[][]} | null} */ (null));
/** 110 row 3: TRACE in progress: the row, "leave out thin lines", and busy while the app follows the edge. LOCAL. */
export const underlayTrace = writable(/** @type {{id: string, thin: boolean, busy: boolean} | null} */ (null));

/** @type {any} */ let proxy = null;
/** @type {string | null} */ let target = null;
/** the row's width when the drag began (scale is relative to it) */
let startWidth = 0;
/** the row's pose when the drag began — what Esc puts back @type {{position: number[], quaternion: number[], width: number} | null} */
let dragStart = null;
/** set while Esc ends the drag, so the release writes `dragStart` instead of the proxy's pose */
let dragCancelled = false;

const _m = new THREE.Matrix4();
const _n = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1);
const r6 = (/** @type {number} */ v) => Math.round(v * 1e6) / 1e6;

/** @param {string} id */
function rowOf(id) {
	return get(underlays).find((u) => u.id === id) ?? null;
}
/** the layer's group (inside the world rig) — the frame every row's pose is written in */
function layerRoot() {
	/** @type {any} */
	const scene = get(globalScene);
	return scene?.getObjectByName?.('reference-underlays') ?? null;
}
/** can this row's pose be changed here? (mine, not locked) @param {any} u */
function editable(u) {
	return !!u && isMine(u.id) && u.locked !== true;
}

/** seat the proxy on the row's pose, in world space @param {any} u */
function placeProxy(u) {
	const root = layerRoot();
	if (!proxy || !root) return;
	root.updateWorldMatrix(true, false);
	_m.multiplyMatrices(root.matrixWorld, _n.compose(_p.fromArray(u.position), _q.fromArray(u.quaternion), _one));
	_m.decompose(proxy.position, proxy.quaternion, proxy.scale);
	proxy.scale.set(1, 1, 1);
	proxy.updateMatrixWorld(true);
}

/** Both halves of a gizmo mode: the store the toolbar reads AND the live controls. @param {string} mode */
function setGizmoMode(mode) {
	transformMode.set(mode);
	/** @type {any} */
	const controls = get(TControls);
	controls?.setMode?.(mode);
}

/**
 * Put the gizmo on one of MY reference images. `mode` = translate | rotate | scale (absent keeps
 * the gizmo's current one). Pressing the armed mode's button again takes it off.
 * @param {string} id @param {string} [mode] @returns {boolean}
 */
export function startUnderlayGizmo(id, mode) {
	const u = rowOf(id);
	/** @type {any} */
	const controls = get(TControls);
	/** @type {any} */
	const scene = get(globalScene);
	if (!editable(u) || !controls || !scene || get(isVRMode) || get(isLocked) === true) return false;
	cancelUnderlayCalibrate();
	cancelUnderlayTrace();
	stopUnderlayGizmo();
	// ONE gizmo in the app: an object selection would re-seat it on the object
	if (get(selectedObjects).length) applySelectionSet([]);
	proxy = new THREE.Object3D();
	proxy.name = 'underlay-proxy';
	proxy.userData = { isUnderlayProxy: true, underlay: id };
	scene.add(proxy);
	placeProxy(u);
	target = id;
	if (mode) setGizmoMode(mode);
	controls.attach(proxy);
	controls.visible = true;
	underlayGizmo.set(id);
	return true;
}

/** Take the gizmo off the reference image (nothing is put back on: there was no selection). */
export function stopUnderlayGizmo() {
	/** @type {any} */
	const controls = get(TControls);
	if (proxy) {
		if (controls?.object === proxy) {
			controls.detach();
			controls.visible = false;
		}
		proxy.removeFromParent();
	}
	proxy = null;
	startWidth = 0;
	endDragKeys();
	if (target) {
		target = null;
		underlayGizmo.set(null);
	}
}

/** The window's Move / Rotate / Scale button: on, switch mode, or (the armed one again) off.
 * @param {string} id @param {string} mode @returns {boolean} true when the gizmo is on afterwards */
export function toggleUnderlayGizmo(id, mode) {
	if (target === id && get(transformMode) === mode) {
		stopUnderlayGizmo();
		return false;
	}
	if (target === id) {
		setGizmoMode(mode);
		return true;
	}
	return startUnderlayGizmo(id, mode);
}

/** the proxy's pose in the layer's frame, and the width it implies @returns {{position: number[], quaternion: number[], width: number} | null} */
function proxyPose() {
	const root = layerRoot();
	const u = target ? rowOf(target) : null;
	if (!proxy || !root || !u) return null;
	root.updateWorldMatrix(true, false);
	proxy.updateMatrixWorld(true);
	_m.copy(root.matrixWorld).invert().multiply(proxy.matrixWorld);
	_m.decompose(_p, _q, _s);
	/** @type {any} */
	const controls = get(TControls);
	const axis = String(controls?.axis ?? '');
	// the picture keeps its aspect: the axis dragged sets the factor (X = width, Y = height)
	const k = axis.includes('X') ? _s.x : axis.includes('Y') ? _s.y : 1;
	return {
		position: [r6(_p.x), r6(_p.y), r6(_p.z)],
		quaternion: [_q.x, _q.y, _q.z, _q.w].map(r6),
		width: (startWidth || u.width) * (Number.isFinite(k) && k > 0 ? k : 1)
	};
}

/** Scene.svelte's objectChange for the proxy: the picture follows the drag (and a shared one, the room). */
export function onUnderlayProxyMoved() {
	/** @type {any} */
	const controls = get(TControls);
	if (!target || !controls?.dragging) return; // attach and hover fire `change` too
	const u = rowOf(target);
	if (!editable(u)) return stopUnderlayGizmo();
	const pose = proxyPose();
	if (pose) updateUnderlay(target, pose);
}

/** Scene.svelte's dragging-changed for the proxy. @param {boolean} dragging */
export function onUnderlayProxyDragChanged(dragging) {
	if (!target) return;
	const u = rowOf(target);
	if (!u) return stopUnderlayGizmo();
	if (dragging) {
		startWidth = u.width;
		dragStart = { position: [...u.position], quaternion: [...u.quaternion], width: u.width };
		dragCancelled = false;
		window.addEventListener('keydown', onDragKeydown, true);
		return;
	}
	const pose = dragCancelled ? dragStart : proxyPose();
	if (pose && editable(u)) updateUnderlay(target, pose);
	startWidth = 0;
	endDragKeys();
	// the next drag scales from the new width: the proxy goes back to scale 1 on the row's pose
	const now = rowOf(target);
	if (now) placeProxy(now);
}

/** the drag is over (or the gizmo gone): Esc is nobody's here any more */
function endDragKeys() {
	dragStart = null;
	dragCancelled = false;
	if (typeof window !== 'undefined') window.removeEventListener('keydown', onDragKeydown, true);
}

/** Esc while dragging — a capture listener added at the drag's start, so it runs before the
 * window's other Esc handlers and the 3D view keeps its own Esc for later @param {KeyboardEvent} event */
function onDragKeydown(event) {
	if (event.key !== 'Escape' || event.repeat) return;
	if (!cancelUnderlayDrag()) return;
	event.preventDefault();
	event.stopImmediatePropagation();
}

/**
 * End the gizmo drag in progress and put the picture back where the drag began. three's own
 * release (`pointerUp`) ends it: dragging-changed(false) reaches onUnderlayProxyDragChanged, which
 * writes `dragStart` instead of the proxy's pose and re-seats the proxy. The pointer still held
 * does nothing more (the gizmo is not dragging), and its release is not a click (it moved).
 * @returns {boolean} true when a drag was cancelled
 */
export function cancelUnderlayDrag() {
	/** @type {any} */
	const controls = get(TControls);
	if (!target || !dragStart || !controls?.dragging || controls.object !== proxy) return false;
	dragCancelled = true;
	controls.pointerUp(null);
	// a gizmo that did not report the release still must not leave the picture moved
	if (dragStart) {
		updateUnderlay(target, dragStart);
		endDragKeys();
		const now = rowOf(target);
		if (now) placeProxy(now);
	}
	return true;
}

// ---- reset: the row as it was when the window was opened ----------------------------------

/** id -> the row's look and place when the window opened (or it was added since). LOCAL. */
export const underlayBaselines = writable(/** @type {Record<string, any>} */ ({}));

/** The window opened: what each of MY rows looks like now is what its Reset goes back to. */
export function markUnderlayBaselines() {
	/** @type {Record<string, any>} */
	const next = {};
	for (const u of get(underlays)) if (isMine(u.id)) next[u.id] = editSnapshot(u);
	underlayBaselines.set(next);
}

/** Put the row back as its baseline says (a locked row is left alone). @param {string} id @returns {boolean} */
export function resetUnderlay(id) {
	const snap = get(underlayBaselines)[id];
	const u = rowOf(id);
	if (!snap || !editable(u)) return false;
	cancelUnderlayDrag();
	if (get(underlayCalibrate)?.id === id) cancelUnderlayCalibrate();
	updateUnderlay(id, snap);
	return true;
}

// ---- calibrate by two points ----------------------------------------------------------------

/** Start picking two points on one of MY reference images. @param {string} id @returns {boolean} */
export function startUnderlayCalibrate(id) {
	const u = rowOf(id);
	if (!editable(u)) return false;
	stopUnderlayGizmo();
	cancelUnderlayTrace();
	underlayCalibrate.set({ id, points: [] });
	return true;
}

/** @returns {boolean} true when a calibration was in progress */
export function cancelUnderlayCalibrate() {
	if (!get(underlayCalibrate)) return false;
	underlayCalibrate.set(null);
	return true;
}

/**
 * Scene's click while calibrating: the ray (world space) meets the picture's plane. A third click
 * starts the pair again from that point.
 * @param {{origin: any, direction: any}} worldRay @returns {boolean} true = the click is ours
 */
export function underlayCalibrateClick(worldRay) {
	const c = get(underlayCalibrate);
	if (!c) return false;
	const u = rowOf(c.id);
	const root = layerRoot();
	if (!editable(u) || !root) {
		cancelUnderlayCalibrate();
		return false;
	}
	root.updateWorldMatrix(true, false);
	const ray = new THREE.Ray(worldRay.origin.clone(), worldRay.direction.clone()).applyMatrix4(_m.copy(root.matrixWorld).invert());
	ray.direction.normalize();
	const hit = planeHit(/** @type {any} */ (u), ray);
	if (!hit) {
		showToast('Click on the reference image to pick a point');
		return true;
	}
	underlayCalibrate.set({ id: c.id, points: c.points.length >= 2 ? [hit] : [...c.points, hit] });
	return true;
}

/** how far apart the two picked points are in the picture as it lies now (m), or null */
export function calibrateMeasured() {
	const p = get(underlayCalibrate)?.points;
	if (!p || p.length < 2) return null;
	return Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]);
}

/** The picked points are `metres` apart in reality: scale the picture about the first one.
 * @param {number} metres @returns {boolean} */
export function applyUnderlayCalibrate(metres) {
	const c = get(underlayCalibrate);
	const u = c ? rowOf(c.id) : null;
	if (!c || c.points.length < 2 || !editable(u)) return false;
	const patch = calibratePatch(/** @type {any} */ (u), c.points[0], c.points[1], metres);
	if (!patch) {
		showToast('Pick two different points and give a length above zero');
		return false;
	}
	updateUnderlay(c.id, patch);
	underlayCalibrate.set(null);
	showToast(`Scaled so the two points are ${Number(metres)} m apart`);
	return true;
}

// ---- 110 row 3: trace (the app follows the edge from one click inside a shape on the picture) ---------

/**
 * Start a trace on ANY reference image shown here (mine or one shared with me, locked or not: a trace changes the
 * picture in no way, it makes a new flat shape on it). Works on flat art and plans; a photo needs drawing by hand.
 * @param {string} id @returns {boolean}
 */
export function startUnderlayTrace(id) {
	const u = rowOf(id);
	if (!u || u.visible === false || get(isVRMode)) return false;
	stopUnderlayGizmo();
	cancelUnderlayCalibrate();
	underlayTrace.set({ id, thin: get(underlayTrace)?.thin ?? false, busy: false });
	return true;
}

/** @returns {boolean} true when a trace was waiting for its click */
export function cancelUnderlayTrace() {
	if (!get(underlayTrace)) return false;
	underlayTrace.set(null);
	return true;
}

/** "Leave out thin lines" (door swings, dimension lines touching the thing) @param {boolean} on */
export function setUnderlayTraceThin(on) {
	const c = get(underlayTrace);
	if (c) underlayTrace.set({ ...c, thin: on === true });
}

/** the picture pixels of the AI's view (1024 px longest side) a thin line is narrower than, with "Leave out thin lines" */
export const TRACE_THIN_PIXELS = 8;

/**
 * Scene's click while tracing: the ray meets the picture's plane, and the app follows the edge of what is under that
 * point (create_vector {kind: 'trace'}, the AI's own path, run here for the person). One undo step; the new shape is
 * the trace. A miss or a refusal says why and keeps the trace waiting for another click.
 * @param {{origin: any, direction: any}} worldRay @returns {boolean} true = the click is ours
 */
export function underlayTraceClick(worldRay) {
	const c = get(underlayTrace);
	if (!c) return false;
	if (c.busy) return true;
	const u = rowOf(c.id);
	const root = layerRoot();
	if (!u || !root) {
		cancelUnderlayTrace();
		return false;
	}
	root.updateWorldMatrix(true, false);
	const ray = new THREE.Ray(worldRay.origin.clone(), worldRay.direction.clone()).applyMatrix4(_m.copy(root.matrixWorld).invert());
	ray.direction.normalize();
	const hit = planeHit(/** @type {any} */ (u), ray);
	if (!hit) {
		showToast('Click inside a shape on the reference image');
		return true;
	}
	// root frame -> the plane's own frame (metres from its centre, x right, y up)
	const local = _p.fromArray(hit).sub(new THREE.Vector3().fromArray(u.position)).applyQuaternion(_q.fromArray(u.quaternion).invert());
	underlayTrace.set({ ...c, busy: true });
	void import('./ai/tools')
		.then((m) => m.traceForPerson(c.id, [local.x, local.y], { minWidth: c.thin ? TRACE_THIN_PIXELS : 0 }))
		.then((/** @type {any} */ r) => {
			if (get(underlayTrace)?.id !== c.id) return;
			if (r?.error) {
				underlayTrace.set({ ...c, busy: false });
				showToast(r.error);
				return;
			}
			underlayTrace.set(null);
			showToast(r.summary);
		})
		.catch(() => {
			if (get(underlayTrace)?.id === c.id) underlayTrace.set({ ...c, busy: false });
			showToast('The trace did not work: the picture could not be read');
		});
	return true;
}

// ---- what takes the gizmo (and a calibration, and a trace) away --------------------------------

// a real selection takes the gizmo; a click on nothing (applySelectionSet([]) detaches right after
// setting the store) leaves it detached — so look once the selection code has finished
selectedObjects.subscribe((set) => {
	if (!target) return;
	if (set.length) return stopUnderlayGizmo();
	queueMicrotask(() => {
		/** @type {any} */
		const controls = get(TControls);
		if (target && controls?.object !== proxy) stopUnderlayGizmo();
	});
});
isLocked.subscribe((v) => {
	if (v === true) {
		stopUnderlayGizmo();
		cancelUnderlayCalibrate();
		cancelUnderlayTrace();
	}
});
isVRMode.subscribe((v) => {
	if (v) {
		stopUnderlayGizmo();
		cancelUnderlayCalibrate();
		cancelUnderlayTrace();
	}
});
// the row was locked, removed or changed from elsewhere (the numeric fields): follow or let go
underlays.subscribe((list) => {
	if (target) {
		const u = list.find((r) => r.id === target);
		if (!editable(u)) stopUnderlayGizmo();
		else if (!startWidth) placeProxy(u);
	}
	const c = get(underlayCalibrate);
	if (c && !editable(list.find((r) => r.id === c.id))) underlayCalibrate.set(null);
	// a trace waits on a row that is still here and shown
	const t = get(underlayTrace);
	const tr = t ? list.find((r) => r.id === t.id) : null;
	if (t && (!tr || tr.visible === false)) underlayTrace.set(null);
	// an image added (or arrived) since the window opened: its Reset goes back to how it came
	const base = get(underlayBaselines);
	const added = list.filter((u) => !base[u.id] && isMine(u.id));
	if (added.length) underlayBaselines.set({ ...base, ...Object.fromEntries(added.map((u) => [u.id, editSnapshot(u)])) });
});

/** test/debug view */
export function underlayGizmoDebug() {
	/** @type {any} */
	const controls = get(TControls);
	return {
		target,
		attached: !!proxy && controls?.object === proxy,
		mode: controls?.mode ?? null,
		dragStart,
		proxy: proxy ? { position: proxy.position.toArray(), quaternion: proxy.quaternion.toArray(), scale: proxy.scale.toArray() } : null,
		calibrate: get(underlayCalibrate),
		trace: get(underlayTrace)
	};
}
