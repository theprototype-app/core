import * as THREE from 'three';
import { get, writable } from 'svelte/store';
import { globalScene, objectsGroup, TControls, selectedObjects, isVRMode, pokeScene } from '../stores/sceneStore';
import { peers } from '../stores/appStore';
import { recordTransformSet } from './history';
import { hasOrigin, originWorld, setOriginFromWorld } from './objectOrigin';
import { suspendAnimation, resumeAnimation } from './flowRuntime';
import { safeStorage } from './safeStorage';
import { withWireBatch } from './wireBatch';
import {
	gizmoOrientation,
	gizmoFrameTurning,
	gizmoScaleNote,
	gizmoChipAt,
	turnedFrame,
	framesAligned,
	setGizmoCustomQuaternion,
	onOrientationChange,
	SCALE_NEEDS_DEFORM,
	gizmoReadoutOn
} from './gizmo/gizmoOrientation.js';
// physics is reached DYNAMICALLY: a static import would close the cycle
// multiTransform -> physics -> lockControl -> objectActions -> multiTransform
// (the vite-dev TDZ trap; Rollup tolerates it, the dev server 500s)

// Multi-select transforms (phase 13). TransformControls drives ONE object, so
// a hidden pivot Group sits at the selection centroid and the gizmo attaches
// to it. Members are NEVER reparented — while the pivot moves, their world
// matrices are recomputed from the pivot's delta every objectChange. That
// keeps them in objectsGroup the whole time (object list, sync and raycasts
// stay untouched). Drag end broadcasts one final move and records one history
// entry per member (`transformSet` batch — same kind physics restore uses).

// 17-D1 follow-up: the pivot is also the selection's ORIGIN, and the properties
// panel drives it. Two things ride on that:
//  * the panel's Transform rows show the PIVOT for a multi-selection (one
//    well-defined number instead of a dash per axis) and edits move the set as a
//    rigid body — the same delta math a gizmo drag uses, so typing can never
//    collapse a selection onto one plane the way an absolute per-object write did.
//  * "Move origin" mode (`pivotOnly`) re-points the gizmo WITHOUT moving objects,
//    so the next rotate/scale happens about the place the user chose. That is a
//    local editing aid: it is neither replicated nor undoable, exactly like the
//    gizmo's own position.
const PIVOT_NAME = 'multi-select-pivot';

/** @type {any} */ let pivot = null;
/** @type {any[]} */ let dragMembers = [];
/** @type {any} */ let pivotStartInverse = null;
let lastLiveSend = 0;
/** @type {any} */ let customOrigin = null; // user-placed origin; null = centroid
// 19-B P3: the TRANSIENT snap anchor's pivot — a LOCAL editing aid like the
// gizmo's own position, deliberately never written to userData.origin (the
// only path there is commitOriginDrag, which only fires under pivotOnly; the
// snap-anchor flow keeps pivotOnly false). Cleared by a fresh selection.
/** @type {any} */ let transientPivot = null;
// 19-B P3: the snap engine adjusts the pivot mid-drag through this seam. A
// static snapEngine import here would close a cycle (snapEngine -> scenePick
// -> terrainSculpt -> objectActions -> multiTransform), and a dynamic import
// risks the documented HMR dual-instance trap — so the engine registers.
/** @type {any} */ let pivotSnapAdjuster = null;

// ---- THE GIZMO'S ORIENTATION (gizmo/gizmoOrientation.js states the rules) -------------------
// The pivot is seated TURNED to the frame in force (Local = the active object's axes; Face / Custom = that
// frame), and three drags it in its "local" space, so the handles draw and drag on the frame's axes while
// every member still moves by the pivot's WORLD delta. `pivotFrame` is the frame it was seated in: the
// panel's rows and typed values are measured against it, so they keep meaning what they meant (a turn
// typed into Rotation Y is about world Y, whatever frame the handles are in).
const pivotFrame = new THREE.Quaternion();
/** a typed (panel) edit moved the pivot since it was seated: the per-frame follow stands down until the re-seat */
let pivotTyped = false;
/** the pivot stands in for ONE plain object (no origin): it exists only to carry a Face / Custom frame */
let standIn = false;
/** per-axis resize is not offered for this seat (the frame is not on every member's own axes) */
let uniformOnly = false;
/** Custom's "turn the gizmo only": where the pivot stood when the turn began @type {any} */
let turnStart = null;
/** what Scene does around a drag of ONE plain object (hold its constraints, key it): the stand-in pivot
 * must not lose that @type {{begin?: (uuid: string) => void, end?: (uuid: string) => void}} */
let standInHooks = {};
/** @param {{begin?: (uuid: string) => void, end?: (uuid: string) => void}} hooks */
export function registerStandInHooks(hooks) {
	standInHooks = hooks ?? {};
}

const _frameQ = new THREE.Quaternion();
const _memberQ = new THREE.Quaternion();
const _chipV = new THREE.Vector3();

/** @param {string} uuid */
const sceneObject = (uuid) => /** @type {any} */ (get(objectsGroup))?.getObjectByProperty('uuid', uuid) ?? null;

/** the frame the pivot seats in for these members: a world quaternion (the identity = the world axes)
 * @param {any[]} objects @param {any} out */
function seatFrame(objects, out) {
	const mode = get(gizmoOrientation);
	if (mode === 'local' && objects.length) return objects[objects.length - 1].getWorldQuaternion(out);
	const turned = mode === 'face' || mode === 'custom' ? turnedFrame(sceneObject) : null;
	return turned ? out.copy(turned) : out.identity();
}

/** does the orientation in force need a pivot for ONE plain object? (World and Local are three's own) */
function standInWanted() {
	const mode = get(gizmoOrientation);
	return (mode === 'face' || mode === 'custom') && !!turnedFrame(sceneObject);
}

/** the resize rule for the seated pivot: per-axis handles only on every member's own axes */
function refreshScaleRule() {
	/** @type {any} */
	const controls = get(TControls);
	let only = false;
	if (pivot && !get(pivotOnly)) {
		for (const uuid of get(selectedObjects)) {
			const member = sceneObject(uuid);
			if (member && !framesAligned(pivotFrame, member.getWorldQuaternion(_memberQ))) {
				only = true;
				break;
			}
		}
	}
	uniformOnly = only;
	if (controls) controls.uniformScaleOnly = only && controls.object === pivot;
	const note = only ? SCALE_NEEDS_DEFORM : '';
	if (get(gizmoScaleNote) !== note) gizmoScaleNote.set(note);
}

/** put a pivot that is seated in a frame (or should be) back on that frame, where it stands; a pivot on
 * the world axes under World is left exactly as it is */
function reframePivot() {
	if (!pivot) return;
	const objects = get(selectedObjects).map(sceneObject).filter(Boolean);
	seatFrame(objects, _frameQ);
	const wasWorld = Math.abs(pivotFrame.w) > 1 - 1e-12;
	const isWorld = Math.abs(_frameQ.w) > 1 - 1e-12;
	if (wasWorld && isWorld) return;
	pivot.quaternion.copy(_frameQ);
	pivot.scale.setScalar(1);
	pivotFrame.copy(_frameQ);
	pivotTyped = false;
	/** @type {any} */ (get(TControls))?.setSpace?.(isWorld ? 'world' : 'local');
	publishPivotPose();
}

/** the pivot's turn since it was seated, as a WORLD rotation (the identity until something turns it) */
function pivotTurn(/** @type {any} */ out) {
	return out.copy(pivot.quaternion).multiply(_frameQ.copy(pivotFrame).invert());
}

// ---- 24-E3: PIVOT-POINT MODES for a selection of two or more --------------------
// Blender's list minus the 3D cursor (the transient snap anchor already plays that
// role): Median (the centroid, today's rule) · Active (the last-selected object's
// origin) · Parent origin (the common parent's origin — the user's "adjusting origin
// of group and then rotating objects should rotate them along origin") · Individual
// origins (each member rotates/scales about its OWN origin; translate is unchanged).
// A hand-placed origin (`customOrigin`) and a transient anchor override any mode, as
// they do today. LOCAL pref; a mode change re-seats.
/** @type {import('svelte/store').Writable<'median'|'active'|'parent'|'individual'>} */
export const pivotMode = writable(
	/** @type {any} */ (
		typeof localStorage !== 'undefined' && ['median', 'active', 'parent', 'individual'].includes(safeStorage.getItem('pivotMode') || '')
			? safeStorage.getItem('pivotMode')
			: 'median'
	)
);
pivotMode.subscribe((value) => {
	if (typeof localStorage !== 'undefined') safeStorage.setItem('pivotMode', String(value));
});

/** The parent every member shares, when it is a real object (not objectsGroup).
 * @param {any[]} objects @returns {any | null} */
export function commonParentOf(objects) {
	if (!objects?.length) return null;
	const parent = objects[0]?.parent;
	if (!parent || parent === get(objectsGroup)) return null;
	return objects.every((object) => object?.parent === parent) ? parent : null;
}

/** Is "Parent origin" meaningful for the current selection? (the dropdown greys it) */
export function pivotParentAvailable() {
	const group = get(objectsGroup);
	const objects = get(selectedObjects)
		.map((uuid) => group?.getObjectByProperty('uuid', uuid))
		.filter(Boolean);
	return objects.length > 1 && !!commonParentOf(objects);
}

const reanchorA = new THREE.Matrix4();
const reanchorB = new THREE.Matrix4();
/**
 * Individual origins: the pivot's world delta re-anchored about a member's own origin.
 * `delta` rotates/scales about the pivot's start position `p`; the same rotation/scale
 * about `o` with the same translation is T(o−p)·delta·T(p−o). Translation-only deltas
 * come out unchanged (translate is never per-member).
 * @param {THREE.Matrix4} delta @param {THREE.Vector3} p @param {THREE.Vector3} o
 * @param {THREE.Matrix4} out
 */
function reanchorDelta(delta, p, o, out) {
	reanchorA.makeTranslation(o.x - p.x, o.y - p.y, o.z - p.z);
	reanchorB.makeTranslation(p.x - o.x, p.y - o.y, p.z - o.z);
	return out.copy(reanchorA).multiply(delta).multiply(reanchorB);
}

/** @param {(pivot: any, primary: any) => void} fn */
export function registerPivotSnapAdjuster(fn) {
	pivotSnapAdjuster = fn;
}

/** "Move origin" mode: the gizmo and the panel's rows move the PIVOT only */
export const pivotOnly = writable(false);
/** the live pivot pose for the panel to render: {pos, rot, scale} | null */
/** @type {import('svelte/store').Writable<any>} */
export const pivotPose = writable(null);

export function multiPivot() {
	return pivot;
}

/** whether the origin was placed by hand (so a re-seat must not recentre it) */
export function hasCustomOrigin() {
	return !!customOrigin;
}

function publishPivotPose() {
	pivotPose.set(
		pivot
			? {
					pos: pivot.position.toArray(),
					rot: pivotRot(),
					scale: pivot.scale.toArray()
				}
			: null
	);
}

const _poseQ = new THREE.Quaternion();
const _poseE = new THREE.Euler();
/** the rotation the panel shows for the pivot: its turn SINCE IT WAS SEATED (0 at a seat in any frame) */
function pivotRot() {
	if (Math.abs(pivotFrame.w) > 1 - 1e-12) return [pivot.rotation.x, pivot.rotation.y, pivot.rotation.z];
	_poseE.setFromQuaternion(pivotTurn(_poseQ), pivot.rotation.order);
	return [_poseE.x, _poseE.y, _poseE.z];
}

/** Place the origin by hand (panel rows / gizmo in origin mode) @param {number[]} pos */
export function setPivotOrigin(pos) {
	if (!pivot) return;
	pivot.position.fromArray(pos);
	customOrigin = pivot.position.clone();
	publishPivotPose();
}

/**
 * Commit the pivot's current position as the origin — the drag-end of origin
 * mode. For ONE object that is a persistent, undoable, replicated write to its
 * own origin; for a selection it stays an ephemeral local aid. Extracted from the
 * drag handler so it is also reachable headlessly.
 * @returns {boolean}
 */
export function commitOriginDrag() {
	if (!pivot) return false;
	customOrigin = pivot.position.clone();
	const members = get(selectedObjects);
	if (members.length === 1) setOriginFromWorld(members[0], pivot.position);
	publishPivotPose();
	return true;
}

/** Back to the centroid (a selection) or to the object's own saved origin.
 * Goes through reseatPivot so the gizmo never ends up detached. */
export function resetPivotOrigin() {
	customOrigin = null;
	reseatPivot();
}

/**
 * 19-B P3: seat (or clear, with null) the transient snap-anchor pivot — the
 * gizmo re-seats at a picked anchor point WITHOUT touching userData.origin.
 * Goes through reseatPivot, which keeps `pivotOnly` and always leaves a gizmo
 * attached (the two documented re-seat invariants).
 * @param {any} worldPos THREE.Vector3 | null
 */
export function setTransientPivot(worldPos) {
	transientPivot = worldPos ? worldPos.clone() : null;
	reseatPivot();
}

/** whether the gizmo currently sits on a transient snap anchor */
export function hasTransientPivot() {
	return !!transientPivot;
}

/**
 * Re-seat the gizmo for the CURRENT selection after an origin write, without
 * waiting for a reselect.
 *
 * Two things this must NOT do, both of which were bugs:
 *  - it must not reset `pivotOnly`: pressing "Move origin" turns the mode on and
 *    then re-seats, so clobbering the flag cancelled the mode instantly and the
 *    gizmo drag moved the OBJECT instead of its origin.
 *  - it must ALWAYS leave a gizmo attached. A preset can legitimately produce a
 *    ZERO offset (Centre on an already-centred primitive, or Reset), which means
 *    no pivot is warranted — and then the object itself has to take the gizmo
 *    back, or it disappears until the user deselects and reselects.
 */
export function reseatPivot() {
	const members = get(selectedObjects);
	if (!members.length) return;
	// keepOrigin: this is a RE-SEAT, not a new selection
	if (attachMultiPivot(members, true)) return;
	/** @type {any} */
	const controls = get(TControls);
	const group = get(objectsGroup);
	const primary = group?.getObjectByProperty('uuid', members[members.length - 1]);
	if (controls && primary && !get(isVRMode)) controls.attach(primary);
}

/**
 * Move/rotate/scale the whole selection about the pivot, from OUTSIDE a gizmo
 * drag (the panel's numeric rows). `mutate` receives the pivot; every member is
 * then re-derived from the pivot's delta exactly as `onObjectChange` does, and
 * each one's `move` is broadcast. History is the caller's business — the panel
 * seals one `transformSet` per gesture.
 * @param {(pivot: any) => void} mutate
 * @returns {boolean} whether anything moved
 */
export function applyPivotTransform(mutate) {
	const group = get(objectsGroup);
	const members = get(selectedObjects)
		.map((uuid) => group?.getObjectByProperty('uuid', uuid))
		.filter(Boolean);
	if (!pivot || members.length < 1) return false;
	pivot.updateMatrixWorld(true);
	const startInverse = pivot.matrixWorld.clone().invert();
	const pivotStart = pivot.position.clone();
	const individual = members.length > 1 && get(pivotMode) === 'individual' && !customOrigin && !transientPivot;
	const starts = members.map((member) => {
		member.updateMatrixWorld(true);
		return { object: member, startWorld: member.matrixWorld.clone(), origin: individual ? originWorld(member) : null };
	});
	const delta = new THREE.Matrix4();
	if (Math.abs(pivotFrame.w) > 1 - 1e-12) {
		mutate(pivot);
		pivot.updateMatrixWorld(true);
		delta.multiplyMatrices(pivot.matrixWorld, startInverse);
	} else {
		// a TURNED seat: the caller writes the pose the panel shows (position, the turn since the seat, the
		// scale) on an unturned stand-in, so a typed value means what it means on the world axes; the
		// members take the stand-in's world delta and the real pivot follows it, keeping its frame
		const plain = new THREE.Object3D();
		plain.rotation.order = pivot.rotation.order;
		plain.position.copy(pivot.position);
		pivotTurn(plain.quaternion);
		plain.scale.copy(pivot.scale);
		plain.updateMatrix();
		const plainInverse = plain.matrix.clone().invert();
		mutate(plain);
		plain.updateMatrix();
		delta.multiplyMatrices(plain.matrix, plainInverse);
		pivot.position.copy(plain.position);
		pivot.quaternion.copy(plain.quaternion).multiply(pivotFrame);
		pivot.scale.copy(plain.scale);
		pivot.updateMatrixWorld(true);
	}
	pivotTyped = true;
	/** @type {any} */
	const peer = get(peers);
	const world = new THREE.Matrix4();
	const inverse = new THREE.Matrix4();
	const own = new THREE.Matrix4();
	// 37 R1: the whole set's moves leave as ONE replicated batch
	withWireBatch(() => {
		for (const entry of starts) {
			world.multiplyMatrices(entry.origin ? reanchorDelta(delta, pivotStart, entry.origin, own) : delta, entry.startWorld);
			entry.object.parent.updateMatrixWorld(true);
			inverse.copy(entry.object.parent.matrixWorld).invert();
			world.premultiply(inverse);
			world.decompose(entry.object.position, entry.object.quaternion, entry.object.scale);
			if (peer)
				peer.send({
					type: 'move',
					uuid: entry.object.uuid,
					pos: entry.object.position.toArray(),
					rot: [entry.object.rotation.x, entry.object.rotation.y, entry.object.rotation.z],
					scale: entry.object.scale.toArray()
				});
		}
	});
	// the origin travels with the set it just moved (the transient anchor too,
	// or the next re-seat would snap the gizmo back to the stale point)
	if (customOrigin) customOrigin.copy(pivot.position);
	if (transientPivot) transientPivot.copy(pivot.position);
	publishPivotPose();
	pokeScene();
	return true;
}

/**
 * Place (or replace) the pivot for the current selection set.
 * @param {string[]} uuids
 * @param {boolean} [keepOrigin] re-seat WITHOUT recentring — the panel passes
 *   this after its own edits so a hand-placed origin (and one the user is
 *   working from) survives; a fresh SELECTION always recentres and clears both
 *   the custom origin and origin mode, so neither lingers invisibly.
 */
export function attachMultiPivot(uuids, keepOrigin = false) {
	if (!keepOrigin) {
		customOrigin = null;
		transientPivot = null; // a fresh selection drops the snap anchor's seat too
		pivotOnly.set(false);
	}
	const scene = get(globalScene);
	const group = get(objectsGroup);
	/** @type {any} */
	const controls = get(TControls);
	if (!scene || !group || !controls) return null;
	releaseMultiPivot();
	const objects = uuids
		.map((uuid) => group.getObjectByProperty('uuid', uuid))
		.filter(Boolean);
	// 17-D: ONE object also gets a pivot when it carries its own origin (or while
	// origin mode is on) — that is what makes rotate/scale happen about the pivot
	// the user placed rather than the object's local zero.
	if (objects.length < 1) return null;
	// 19-B: a transient snap anchor also warrants a pivot on a plain single object
	// gizmo orientation: a Face / Custom frame also warrants one (World and Local on a plain object are
	// three's own `space`, so that object keeps the gizmo itself, exactly as before)
	const plainSingle = objects.length === 1 && !hasOrigin(objects[0]) && !get(pivotOnly) && !transientPivot;
	if (plainSingle && !standInWanted()) {
		standIn = false;
		refreshScaleRule();
		return null;
	}
	standIn = plainSingle;
	pivot = new THREE.Group();
	pivot.name = PIVOT_NAME;
	pivot.userData.isMultiPivot = true;
	const centroid = new THREE.Vector3();
	const world = new THREE.Vector3();
	if (objects.length === 1) {
		// a single object's pivot IS its saved origin (scene data, per object) —
		// switching objects therefore brings each one's own origin back
		originWorld(objects[0], centroid);
	} else {
		// 24-E3: the pivot-point mode picks the seat for a SET
		const mode = get(pivotMode);
		const parent = mode === 'parent' ? commonParentOf(objects) : null;
		if (mode === 'active') originWorld(objects[objects.length - 1], centroid);
		else if (parent) originWorld(parent, centroid);
		else {
			// Median (and the fallbacks: Parent with no common parent, Individual —
			// whose seat is only where the gizmo sits; each member turns about its own)
			objects.forEach((object) => centroid.add(object.getWorldPosition(world)));
			centroid.divideScalar(objects.length);
		}
	}
	// a hand-placed SELECTION origin outlives the re-seat after every panel edit;
	// a transient snap anchor WINS over both while it exists (19-B)
	pivot.position.copy(
		transientPivot ?? (keepOrigin && customOrigin && objects.length > 1 ? customOrigin : centroid)
	);
	seatFrame(objects, pivot.quaternion);
	pivotFrame.copy(pivot.quaternion);
	pivotTyped = false;
	scene.add(pivot);
	// three draws and drags a turned pivot on its own axes in "local" space
	controls.setSpace?.(Math.abs(pivotFrame.w) > 1 - 1e-12 ? 'world' : 'local');
	controls.attach(pivot);
	refreshScaleRule();
	publishPivotPose();
	return pivot;
}

/** Detach the gizmo from the pivot and drop it */
export function releaseMultiPivot() {
	if (!pivot) return;
	/** @type {any} */
	const controls = get(TControls);
	if (controls?.object === pivot) controls.detach();
	pivot.parent?.remove(pivot);
	pivot = null;
	dragMembers = [];
	pivotStartInverse = null;
	standIn = false;
	turnStart = null;
	pivotPose.set(null);
	refreshScaleRule();
}

function onDraggingChanged(/** @type {any} */ event) {
	/** @type {any} */
	const controls = get(TControls);
	const object = controls?.object;
	if (!object?.userData?.isMultiPivot) return;
	// origin mode: the drag re-points the pivot only — no members move.
	// For ONE object that is a persistent, undoable, replicated write to its own
	// origin; for a selection it stays an ephemeral local aid.
	if (get(pivotOnly)) {
		if (!event.value) commitOriginDrag();
		return;
	}
	// Custom's "turn the gizmo only": the drag turns the FRAME, nothing moves and nothing is recorded or
	// sent (the frame is this person's, for the session). A move or resize handle dragged meanwhile is put back.
	if (get(gizmoFrameTurning)) {
		if (event.value) turnStart = { position: pivot.position.clone() };
		else if (turnStart) {
			pivot.position.copy(turnStart.position);
			pivot.scale.setScalar(1);
			turnStart = null;
			setGizmoCustomQuaternion(pivot.quaternion);
			pivotFrame.copy(pivot.quaternion);
			refreshScaleRule();
			publishPivotPose();
			pokeScene();
		}
		return;
	}
	const group = get(objectsGroup);
	if (event.value) {
		// capture start matrices; park animated members at their base first
		pivot.updateMatrixWorld(true);
		pivotStartInverse = pivot.matrixWorld.clone().invert();
		dragPivotStart.copy(pivot.position);
		const members = get(selectedObjects)
			.map((uuid) => group?.getObjectByProperty('uuid', uuid))
			.filter(Boolean);
		// 24-E3: Individual origins — each member turns about its OWN origin
		const individual = members.length > 1 && get(pivotMode) === 'individual' && !customOrigin && !transientPivot;
		dragMembers = members
			.map((member) => {
				suspendAnimation(member.uuid);
				if (standIn) standInHooks.begin?.(member.uuid);
				// P-A: mid-sim, grabbed dynamic bodies follow the pivot kinematically
				import('./physics').then((m) => m.holdBody(member.uuid));
				member.updateMatrixWorld(true);
				return {
					object: member,
					origin: individual ? originWorld(member) : null,
					startWorld: member.matrixWorld.clone(),
					before: {
						pos: member.position.toArray(),
						rot: member.rotation.toArray(),
						scale: member.scale.toArray()
					}
				};
			});
	} else if (dragMembers.length) {
		/** @type {any} */
		const peer = get(peers);
		/** @type {any[]} */
		const set = [];
		// 37 R1: the drag's final poses leave as ONE replicated batch
		withWireBatch(() => {
			for (const entry of dragMembers) {
				resumeAnimation(entry.object.uuid);
				if (standIn) standInHooks.end?.(entry.object.uuid);
				import('./physics').then((m) => m.releaseBody(entry.object.uuid));
				const after = {
					pos: entry.object.position.toArray(),
					rot: entry.object.rotation.toArray(),
					scale: entry.object.scale.toArray()
				};
				if (JSON.stringify(entry.before) !== JSON.stringify(after))
					set.push({ uuid: entry.object.uuid, before: entry.before, after });
				if (peer)
					peer.send({
						type: 'move',
						uuid: entry.object.uuid,
						pos: after.pos,
						rot: after.rot,
						scale: after.scale
					});
			}
		});
		// one undo step restores every member (existing transformSet kind)
		recordTransformSet(set);
		dragMembers = [];
		pivotStartInverse = null;
		// the transient snap anchor rides where the drag left the pivot (19-B)
		if (transientPivot) transientPivot.copy(pivot.position);
		// a pivot seated in a frame goes back to that frame for the next drag (its turn and scale are
		// per-gesture handles, as the panel says): the handles would otherwise stay turned by the drag. On
		// the world axes nothing is reset, as before. The members turned or grew, so the resize rule is read again.
		reframePivot();
		refreshScaleRule();
		pokeScene();
	}
}

const deltaMatrix = new THREE.Matrix4();
const memberDelta = new THREE.Matrix4();
const memberWorld = new THREE.Matrix4();
const parentInverse = new THREE.Matrix4();
const dragPivotStart = new THREE.Vector3();

function onObjectChange() {
	/** @type {any} */
	const controls = get(TControls);
	const object = controls?.object;
	if (!object?.userData?.isMultiPivot) return;
	// origin mode: keep the panel's rows following the gizmo, move nothing else
	if (get(pivotOnly)) {
		publishPivotPose();
		return;
	}
	if (get(gizmoFrameTurning)) return; // Custom: the frame turns, nothing moves
	if (!pivotStartInverse || !dragMembers.length) return;
	// the resize rule's backstop: no handle offers a per-axis resize here, and nothing else may write one
	// (it would be decomposed into a scale the frame does not describe)
	if (uniformOnly && (Math.abs(pivot.scale.x - pivot.scale.y) > 1e-9 || Math.abs(pivot.scale.y - pivot.scale.z) > 1e-9)) {
		const even = Math.cbrt(Math.abs(pivot.scale.x * pivot.scale.y * pivot.scale.z)) || 1;
		pivot.scale.setScalar(even);
	}
	// 19-B: element snap adjusts the PIVOT here, BEFORE the delta is computed,
	// so every member re-derives from the snapped pose the same frame. (Scene's
	// onchange early-returns for the pivot, so this is the only hook point.)
	if (pivotSnapAdjuster) {
		const primary = dragMembers[dragMembers.length - 1]?.object ?? null;
		pivotSnapAdjuster(pivot, primary);
	}
	pivot.updateMatrixWorld(true);
	deltaMatrix.multiplyMatrices(pivot.matrixWorld, pivotStartInverse);
	for (const entry of dragMembers) {
		memberWorld.multiplyMatrices(entry.origin ? reanchorDelta(deltaMatrix, dragPivotStart, entry.origin, memberDelta) : deltaMatrix, entry.startWorld);
		entry.object.parent.updateMatrixWorld(true);
		parentInverse.copy(entry.object.parent.matrixWorld).invert();
		memberWorld.premultiply(parentInverse);
		memberWorld.decompose(entry.object.position, entry.object.quaternion, entry.object.scale);
	}
	publishPivotPose(); // the panel's origin rows follow the gizmo
	// live motion for peers, throttled
	const now = Date.now();
	if (now - lastLiveSend > 100) {
		lastLiveSend = now;
		/** @type {any} */
		const peer = get(peers);
		if (peer)
			withWireBatch(() => {
				for (const entry of dragMembers)
					peer.send({
						type: 'move',
						uuid: entry.object.uuid,
						pos: entry.object.position.toArray(),
						rot: entry.object.rotation.toArray(),
						scale: entry.object.scale.toArray()
					});
			});
	}
}

const _followP = new THREE.Vector3();
let chipX = NaN;
let chipY = NaN;

/**
 * Once per frame (Scene's task): keep the gizmo on the orientation in force.
 *  - ONE plain object under World / Local: three's own `space` (every attach path lands here, so the
 *    choice is enforced where the gizmo is, not at each call that attaches it)
 *  - a pivot seated in a frame: Local and Face follow the object the frame comes from, and a stand-in
 *    follows its one object (an undo, a typed position, a peer's move), never mid-drag or mid-typing
 *  - where the chip on the gizmo sits (written only when it moved)
 * Mesh, spline, scatter and LOD proxies own their space themselves and are left alone.
 */
export function tickGizmoOrientation() {
	/** @type {any} */
	const controls = get(TControls);
	const target = controls?.object;
	const selection = get(selectedObjects);
	const onPivot = !!target && target === pivot;
	const onObject = !!target && !onPivot && selection.includes(target.uuid);
	// the resize rule belongs to the PIVOT's frame: the flag on the shared gizmo follows the gizmo's target, so
	// an Edit Mesh proxy (no such limit: vertices move) or a plain object never inherits it from the pivot
	if (controls && !!controls.uniformScaleOnly !== (onPivot && uniformOnly)) controls.uniformScaleOnly = onPivot && uniformOnly;
	if (!onPivot && !onObject) {
		if (get(gizmoChipAt)) gizmoChipAt.set(null);
		chipX = NaN;
		return;
	}
	if (onObject) {
		const want = get(gizmoOrientation) === 'local' ? 'local' : 'world';
		if (controls.space !== want) controls.setSpace(want);
	} else if (!controls.dragging && !pivotStartInverse && !pivotTyped && !get(pivotOnly) && !get(gizmoFrameTurning)) {
		const objects = selection.map(sceneObject).filter(Boolean);
		if (objects.length) {
			seatFrame(objects, _frameQ);
			if (Math.abs(_frameQ.dot(pivotFrame)) < 1 - 1e-10) {
				reframePivot();
				refreshScaleRule();
			}
			if (standIn && objects.length === 1) {
				objects[0].getWorldPosition(_followP);
				if (_followP.distanceToSquared(pivot.position) > 1e-12) {
					pivot.position.copy(_followP);
					publishPivotPose();
				}
			}
		}
	}
	// the chip on the gizmo: where the gizmo's centre is on screen and how far its handles reach from it
	// (the chip itself picks a side that is free of chrome); nothing while a handle is dragged
	const el = controls.domElement;
	const camera = controls.camera;
	if (!el || !camera || controls.dragging || get(gizmoReadoutOn) || !controls.visible || get(isVRMode)) {
		if (get(gizmoChipAt)) gizmoChipAt.set(null);
		chipX = NaN;
		return;
	}
	target.getWorldPosition(_chipV).project(camera);
	const rect = el.getBoundingClientRect();
	const x = rect.left + ((_chipV.x + 1) / 2) * rect.width;
	const y = rect.top + ((1 - _chipV.y) / 2) * rect.height;
	if (_chipV.z > 1 || _chipV.z < -1 || x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) {
		if (get(gizmoChipAt)) gizmoChipAt.set(null);
		chipX = NaN;
		return;
	}
	if (Math.abs(x - chipX) > 0.5 || Math.abs(y - chipY) > 0.5 || !get(gizmoChipAt)) {
		chipX = x;
		chipY = y;
		// a gizmo unit is 0.2375 of the viewport's height at size M; the drawn handles end 0.67 units out
		const reach = Math.round(0.2375 * rect.height * (controls.sizeFactor ?? 1) * 0.72);
		gizmoChipAt.set({ x: Math.round(x), y: Math.round(y), reach });
	}
}

/** @type {any} */
let hooked = null;
let started = false;

export function startMultiTransform() {
	// 24-E3: a mode change re-seats the pivot for the current selection
	if (!started && typeof window !== 'undefined') pivotMode.subscribe(() => { if (pivot) reseatPivot(); });
	if (started || typeof window === 'undefined') return;
	started = true;
	// a new orientation (or a new Face / Custom frame) re-seats the gizmo for the selection in hand
	onOrientationChange(() => {
		if (get(selectedObjects).length && !get(isVRMode)) reseatPivot();
	});
	// leaving "turn the gizmo only" mid-way hands the pivot back in its frame
	gizmoFrameTurning.subscribe((on) => {
		if (!on && pivot) reframePivot();
	});
	TControls.subscribe((controls) => {
		if (!controls || controls === hooked) return;
		hooked = controls;
		controls.addEventListener('dragging-changed', onDraggingChanged);
		controls.addEventListener('objectChange', onObjectChange);
	});
}
