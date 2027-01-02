import { keyText } from './keyLabel.js'; // mac-shortcut-labels: Cmd / Option on a Mac
import * as THREE from 'three';
import { handleSet, noteHiddenByTool } from './gizmo/gizmoPrefs';
import { showConfirm } from './confirmDialog.js';
import { get } from 'svelte/store';
import { registerParkHook } from './parkHooks.js'; // fix-autosave-stamp-2: isolation parks for saves
import { motionMs } from './motion'; // 53 A5
import { noteFrame } from './frameVisible'; // frame in the visible area (a no-op while the setting is off)
import { dropToSurface } from './snapping';
import { startMarkValue } from './startSettings';
import { recordTransform, recordEntry, recordObjectPresence, sameJson, beginHistoryBatch, endHistoryBatch, historyBatchOpen, undoEntry, undoStack } from './history';
import { registerHistoryKind, registerHistoryMerge, registerPresenceSelection } from './historyKinds';
import { lightElement } from './lightParams';
import { offerUndo } from './undoToast'; // 37 R25 (a leaf)
import { cascadeJointDeletes, copyJointsWithin } from './joints';
import { createGroup, sendCreated } from './geometries.svelte';
import { withWireBatch } from './wireBatch'; // 37 R1: a set's edit = ONE replicated batch
import { suspendAnimation, resumeAnimation, setBaseVisible } from './flowRuntime';
import { switchVisible } from './render/lightSet.js';
import {
	objectsGroup,
	TControls,
	transformMode,
	selectedObject,
	selectedObjects,
	lockedObjects,
	globalCamera,
	orbitControls,
	isVRMode,
	gizmoSuppressed,
	editorMode,
	isLocked,
	cameraClaim, pokeScene, noteVisibility } from '../stores/sceneStore';
import { attachMultiPivot, releaseMultiPivot, hasCustomOrigin, pivotPose, setPivotOrigin } from './multiTransform';
import { faceEditObject } from './faceEditState';
import { faceEditNow } from './faceEditLazy';
import { focusTargetVertex, editingObject, hideVertexSelection, restoreVertexSelection } from './meshEdit';
import {
	peers,
	showSidebar,
	inspectorClose,
	inspectorKind,
	inspectorPinned,
	closeSelectionInspector,
	specatorMode,
	showToast,
	showInfoToast,
	toggleExpand
} from '../stores/appStore';
import { UNGROUP_WORDS } from './partKeys.js';
import { refusePart, withoutParts, canEditObject, warnViewerReadOnly, draftUuids, draftsChanged, clearInboundDraftFlags } from './objectPermissions';
import { lockMessage, dropMyLocks, heldByOther, heldOf, myLocks, lockedView as lockedViewStore, busyHooks } from './lockHeld'; // 80a K3 / K4 (busyHooks: plan 90 A2)
import { noteDeleted } from './lockDeleted';
import { lockOnEdit, editLocksToDrop } from './lockMode'; // 80a K15
import { isAgentPinned } from './agentLocks.js'; // 113-consent row 6
import { stripEditOverlays, isEditOverlay } from './editOverlays';
// B7: the transient marker (a LEAF — two stores only, so no cycle back through history)
import { markTransient } from './transientObjects';
// 30 P3: a LEAF (THREE + stores), so a static import here closes no cycle
import { clearModuleSelection } from './moduleContent';
import { sidebarsWide, addInspectorTabQuietly } from './sidebars'; // showhide-v8: Properties + Configure Scene tabs
import { phoneShell } from './ui/phoneShell.js';
import { desktopSpawn, spawnEyePose } from './playSpawn'; // 30b P4 (+ vrOnly: core-games)
// D2: a LEAF (svelte stores + THREE), so a static import here closes no cycle
import { shareDuplicatedMaterials, linkMaterials } from './materialSharing';
import { slotIdsOf, ownOf } from './slotDraw.js'; // 105-slot-shaders: a copy keeps its slot ids (a leaf)
import { applyFlowPathTo } from './sim/flowPathObject.js'; // 36-fb F24 (a three leaf)
import { applyTextPathTo, bumpTextTurn } from './textPathObject.js'; // 64 D2 (a three leaf)
import { markLatticesDirty } from './lattice/latticeRuntime.js'; // 111 deform
import { markConstraintsDirty } from './rig/constraintHub.js'; // 102 M7 (the solver loads on first use)
import {
	duplicateCarriesAnimation,
	duplicateCarriesFlow,
	duplicateCarriesShader
} from '../stores/appStore';

// #20 P1: what a duplicate carries beyond the clone itself. PRIMED dynamic
// imports (the moduleSDK precedent) — a static edge into either module closes a
// cycle back through history, and both are resolved long before a user can
// press Ctrl+D.
/** @type {any} */ let animModule = null;
/** @type {any} */ let graphModule = null;
/** @type {any} */ let shaderModule = null;
/** @type {any} */ let patchModule = null;
import('./animationPreview').then((m) => (animModule = m));
import('./flowGraphs').then((m) => (graphModule = m));
import('./shaderGraph').then((m) => (shaderModule = m));
// 23-A4: the cables internal to a duplicated set ride onto the copies
import('./audioPatch').then((m) => (patchModule = m));
/** a copied rigged model gets its own file, clips and mixer @type {any} */ let importsModule = null;
import('./animatedImports').then((m) => (importsModule = m));

/**
 * 23-A4: old uuid -> new uuid for every node of a duplicated tree, so a cable
 * between two DESCENDANTS of a duplicated group is copied too. The clone was
 * stripped of edit overlays before its uuids were assigned (see duplicateObject),
 * so the source walk skips them to stay index-aligned.
 * @param {any} source @param {any} clone @returns {Record<string, string>}
 */
function uuidMapOf(source, clone) {
	const from = collectTree(source).filter((node) => !isEditOverlay(node));
	const to = collectTree(clone);
	/** @type {Record<string, string>} */
	const map = {};
	if (from.length === to.length) from.forEach((node, index) => (map[node.uuid] = to[index].uuid));
	else map[source.uuid] = clone.uuid; // trees disagree: keep the copy honest at the top level
	return map;
}

/**
 * Copy the per-uuid state that BELONGS to an object onto its fresh clone.
 * Initiator-only: each carrier broadcasts through its own existing message, so a
 * peer that copied locally as well would double the work. Ordering on the wire
 * does not matter — both stores are keyed by uuid and tolerate arriving first.
 * @param {string} fromUuid @param {string} toUuid
 */
function carryObjectState(fromUuid, toUuid) {
	if (get(duplicateCarriesAnimation)) animModule?.copyAnimationsTo(fromUuid, toUuid);
	if (get(duplicateCarriesFlow)) graphModule?.copyGraphTo(fromUuid, toUuid);
	if (get(duplicateCarriesShader)) shaderModule?.copyShaderGraphTo(fromUuid, toUuid);
}

// Shared object selection used by the object list, viewport clicks and VR rays.
// Mirrors the original Objects.svelte behavior: selecting an unlocked object
// attaches the gizmo and broadcasts a lock (peers replace this peer's previous
// lock, so switching selection moves the lock automatically). Multi-select
// (13): shift-click/marquee grow a set; the primary (last picked) stays in
// selectedObject so the inspector and every existing consumer keep working.

// member highlight: emissive tint, original colors restored on deselect
/** @type {Map<string, any>} */
const memberTints = new Map();

/** @param {any} group @param {string[]} uuids */
function applyMemberTints(group, uuids) {
	// restore objects that left the set
	for (const [uuid, original] of [...memberTints]) {
		if (uuids.includes(uuid)) continue;
		const object = group?.getObjectByProperty('uuid', uuid);
		object?.traverse((/** @type {any} */ node) => {
			if (node.material?.emissive && original[node.uuid] !== undefined)
				node.material.emissive.setHex(original[node.uuid]);
		});
		memberTints.delete(uuid);
	}
	// a lone selection keeps the plain gizmo look — tint only real sets
	if (uuids.length < 2) return;
	for (const uuid of uuids) {
		if (memberTints.has(uuid)) continue;
		const object = group?.getObjectByProperty('uuid', uuid);
		if (!object) continue;
		/** @type {any} */
		const original = {};
		object.traverse((/** @type {any} */ node) => {
			if (node.material?.emissive) {
				original[node.uuid] = node.material.emissive.getHex();
				node.material.emissive.setHex(0x2a4d8f);
			}
		});
		memberTints.set(uuid, original);
	}
}

/**
 * 37 R5: the selection tint is NOT part of a look. A material preset reads the object's
 * emissive (save current, the active-swatch test) and REPLACES the material of tinted
 * members; without these two the tint was saved into presets and, on deselect, the OLD
 * emissive was written over the new material (a Neon glow vanished).
 * @param {string} uuid @returns {Record<string, number> | null} node uuid -> pre-tint emissive
 */
export function selectionTintOriginals(uuid) {
	return memberTints.get(uuid) ?? null;
}

// gltf-bake-export: the set tint is a mode-length look, so saves and file exports park it (GLTF wrote the blue
// highlight as every selected member's emissive)
registerParkHook(() => {
	if (!memberTints.size) return null;
	const group = get(objectsGroup);
	/** @type {[any, number][]} */
	const tinted = [];
	for (const [uuid, original] of memberTints)
		group?.getObjectByProperty('uuid', uuid)?.traverse((/** @type {any} */ node) => {
			if (!node.material?.emissive || original[node.uuid] === undefined) return;
			tinted.push([node.material, node.material.emissive.getHex()]);
			node.material.emissive.setHex(original[node.uuid]);
		});
	return () => {
		for (const [m, hex] of tinted) m.emissive.setHex(hex);
	};
});

/** Re-record the originals of a tinted member whose material was just replaced, and re-tint
 * it, so deselecting restores the NEW look. No-op for an untinted object. @param {string} uuid */
export function refreshMemberTint(uuid) {
	const original = memberTints.get(uuid);
	if (!original) return;
	const object = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	object?.traverse((/** @type {any} */ node) => {
		if (node.material?.emissive) {
			original[node.uuid] = node.material.emissive.getHex();
			node.material.emissive.setHex(0x2a4d8f);
		}
	});
}

/**
 * 24-B1: the "last selection" memory. Pressing the active mode key with a gizmo
 * attached HIDES the selection (deselect + detach, the long-standing "done"
 * gesture) — and nothing remembered what was hidden, so a third press only set the
 * mode and the user had to click everything again (reported). Every selection path
 * writes this (they all go through applySelectionSet); any mode key restores it when
 * nothing is attached, filtered to objects that still exist and are not peer-locked.
 * `origin` is a hand-placed SELECTION origin (multiTransform's customOrigin) captured
 * at hide time, so a set comes back about the point the user put — attachMultiPivot
 * recentres a fresh selection, which is right for a click and wrong for a recall.
 * Deleting objects does NOT clear it: an undo brings them back and the memory still
 * works; the filter at restore time is what handles the gone ones.
 * @type {{ uuids: string[], origin: number[] | null } | null} */
let lastSelection = null;

/** What a mode key would bring back (tests, and the toast copy). */
/** 36 B1: the object being VIEWED while a peer holds it (selectObject's locked branch) — the one
 * empty-set state in which Ctrl+D may still act. null = no locked view. @type {string | null} */
let lockedViewUuid = null;

export function lastSelectionMemory() {
	return lastSelection;
}

/**
 * THE ONE ATTACH DECISION: where the gizmo sits for a selection that is already in the stores (Interact, sculpt
 * and a viewer's shared objects stand with none; one plain object takes it directly; an object with its own
 * origin, or a set, takes the pivot). Shared by a selection being made and by a gizmo being made again.
 * @param {any} controls @param {any} group @param {string[]} clean @param {any} primary @param {boolean} [quiet]
 */
function seatGizmo(controls, group, clean, primary, quiet = false) {
	// viewer perms: selecting/inspecting a shared object is fine, but deny the
	// move gizmo unless every object in the set is editable by the local user
	// (their own local-only objects, or anything for editors/admins).
	const editable = clean.every((/** @type {any} */ uuid) => canEditObject(group.getObjectByProperty('uuid', uuid)));
	if (get(editorMode) === 'interact') {
		// 30 P1: INTERACT hands the scene to the player-style input, so a selection
		// made from the object list (or kept from Edit) stands with no gizmo — a
		// seated gizmo would take the next press on the object and move it instead
		releaseMultiPivot();
		controls.detach();
	} else if (get(gizmoSuppressed)) {
		// sculpt mode: selection (and its lock) stand, but no gizmo — the
		// SculptToolbar toggle re-attaches explicitly when the user opts in
		releaseMultiPivot();
		controls.detach();
	} else if (!editable) {
		releaseMultiPivot();
		controls.detach();
		if (!quiet) warnViewerReadOnly();
	} else if (clean.length === 1) {
		// 17-D: an object carrying its own ORIGIN gets the pivot, so rotate and
		// scale happen about the point the user placed. attachMultiPivot declines
		// for a plain object, which then attaches directly exactly as before.
		if (!attachMultiPivot(clean)) {
			releaseMultiPivot();
			controls.attach(primary);
		}
	} else {
		attachMultiPivot(clean);
	}
}

/**
 * 1.89.1 (owner, 1 Dec 2026): the gizmo is UNMOUNTED for Play and for VR and made again afterwards, and a new
 * TransformControls sits on its own empty group at the origin with nothing under it ("a dummy I cannot move").
 * Scene calls this for every new one: it takes the selection that still stands (Play never changes it), where
 * the objects are now and without the ones that are gone; nothing selected = no gizmo at all. An element pick of
 * Edit Mesh seats its own proxy on the next pick, so there the gizmo only stands down.
 */
export function reseatGizmo() {
	/** @type {any} */
	const controls = get(TControls);
	if (!controls || get(isVRMode)) return;
	// a new one starts on Move whatever the toolbar says
	const mode = get(transformMode);
	if (mode && controls.mode !== mode) controls.setMode?.(mode);
	const group = get(objectsGroup);
	const clean = get(selectedObjects).filter((/** @type {any} */ uuid) => group?.getObjectByProperty('uuid', uuid) && !heldByOther(uuid));
	if (!clean.length || get(editingObject) || get(faceEditObject)) {
		releaseMultiPivot();
		controls.detach();
		return;
	}
	seatGizmo(controls, group, clean, group.getObjectByProperty('uuid', clean[clean.length - 1]), true);
}

/** Make a uuid set the current selection. Primary = last entry.
 * @param {string[]} uuids @param {boolean=} openProperties
 * @param {string[]=} claim the ones to take the lock of (default: all). A set that is PUT BACK passes the ones it
 *   held before (heldOf): something just made is selected without a lock, and putting it back must not take one */
export function applySelectionSet(uuids, openProperties = false, claim) {
	lockedViewUuid = null; // 36 B1: a real selection ends any locked VIEW
	lockedViewStore.set(null); // 80a K4
	const group = get(objectsGroup);
	/** @type {any} */
	const controls = get(TControls);
	/** @type {any} */
	const peer = get(peers);
	// sets never contain objects another peer holds (80a K3: the HOLDER, so a losing claim of
	// someone else's does not knock an object we won out of our own set)
	const clean = uuids.filter((uuid) => group?.getObjectByProperty('uuid', uuid) && !heldByOther(uuid));
	applyMemberTints(group, clean);
	if (clean.length) clearModuleSelection(); // 30 P3: an object selection replaces the proxy
	const previous = get(selectedObjects);
	selectedObjects.set(clean);
	if (clean.length) lastSelection = { uuids: [...clean], origin: null }; // 24-B1
	if (!clean.length) {
		releaseMultiPivot();
		if (controls && !get(isVRMode)) controls.detach();
		broadcastSelectionRelease(previous);
		return;
	}
	const primary = group.getObjectByProperty('uuid', clean[clean.length - 1]);
	selectedObject.set(primary);
	if (controls && !get(isVRMode)) seatGizmo(controls, group, clean, primary);
	// one lock message covers the whole set (receivers replace this peer's set)
	// 80a K3: each uuid carries the moment we took it (`ats`), which is what settles two peers selecting at once
	if (peer) {
		if (lockOnEdit()) {
			// 80a K15 "Lock only while editing": selecting takes nothing; edit locks on objects no
			// longer selected are let go
			const drop = editLocksToDrop(clean);
			if (drop.length) {
				dropMyLocks(drop);
				for (const uuid of drop) peer.send({ type: 'unlock', uuid });
			}
		} else {
			const take = claim ? clean.filter((u) => claim.includes(u)) : clean;
			if (take.length || !claim) peer.send(lockMessage(take, peer.peer.id));
			// a lock set replaces every hold of ours (an agent's pinned ones stay); one that takes nothing must do the same
			else broadcastSelectionRelease([...get(myLocks).keys()]);
		}
	}
	// 15-O: explicit request (double-click / context menu / object list), a
	// PINNED panel (follows every selection), or a panel already showing the
	// selection. A plain viewport click alone no longer forces it open.
	followSelection(openProperties); // 42 I3: following the selection never steals a covered tab's place
}

/**
 * 15-O / 42 I3 + showhide-v8 (owner 2026-11-09, R2): what a selection does to the Inspector. An explicit request
 * (double-click, context menu, the object list's ⓘ) opens Properties and brings it forward. Otherwise a PINNED panel,
 * or one showing the selection, follows it — but "selecting no longer swaps Properties in place of Configure Scene":
 * with Configure Scene in front, a pinned panel only makes sure a Properties tab is there behind it (it shows the
 * new selection when it comes to the front) and the scene tab stays where it is.
 * @param {boolean | undefined} openProperties
 */
function followSelection(openProperties) {
	if (openProperties) return showSidebar('properties', { focus: true });
	const open = !get(inspectorClose);
	if (open && get(inspectorKind) === 'scene') {
		if (get(inspectorPinned) && get(sidebarsWide) && !get(phoneShell)) addInspectorTabQuietly('inspector');
		return;
	}
	if (get(inspectorPinned) || (open && get(inspectorKind) === 'selection')) showSidebar('properties', { focus: false });
}

/** 41 G13: what Interact took away, given back when it ends @type {string[]} */
let interactStash = [];
/** the ones of them we held the lock of @type {string[]} */
let interactHeld = [];

/** 41 G13: the stashed set (debug hook / tests) */
export function interactStashed() {
	return [...interactStash];
}

/**
 * 30 P1: switch the editor between EDIT (a click selects, the gizmo attaches) and
 * INTERACT (a click plays with the scene: module handlers, On Click nodes, the cursor
 * grab). LOCAL — the store is never sent or saved.
 *
 * 41 G13: entering Interact DESELECTS (the outline, the gizmo and the peers' lock all go —
 * the user plays with the scene, not with a selection) and STASHES the set; coming back
 * restores it — minus anything deleted or taken by a peer meanwhile (applySelectionSet's
 * filter) — so a round trip through Interact still costs the user nothing. A selection made
 * DURING Interact (the object list) is the newer intent and is kept instead.
 * @param {'edit' | 'interact'} mode @returns {'edit' | 'interact'}
 */
export function setEditorMode(mode) {
	/** @type {'edit' | 'interact'} */
	const next = mode === 'interact' ? 'interact' : 'edit';
	if (get(editorMode) === next) return next;
	editorMode.set(next);
	/** @type {any} */
	const controls = get(TControls);
	if (next === 'interact') {
		interactStash = [...get(selectedObjects)];
		interactHeld = heldOf(interactStash);
		if (interactStash.length) deselectObject();
		releaseMultiPivot();
		if (controls && !get(isVRMode)) controls.detach();
		// 30b P4: a game that names a spawn puts the desktop view there on the way in (VR
		// does the same for the rig — vrControls follows this store; Play's camera spawns in
		// PointerLockControls). No spawn, no move: the view stays where the author left it.
		const spawn = desktopSpawn();
		if (spawn && !get(isVRMode) && get(isLocked) !== true) {
			const { eye, lookAt } = spawnEyePose(spawn);
			flyTo(eye, lookAt);
		}
	} else {
		const now = get(selectedObjects);
		const held = now.length ? heldOf(now) : interactHeld;
		const back = now.length ? [...now] : interactStash;
		interactStash = [];
		if (back.length) applySelectionSet(back, false, held);
	}
	return next;
}

/** The toolbar cell and the I key. */
export function toggleEditorMode() {
	return setEditorMode(get(editorMode) === 'interact' ? 'edit' : 'interact');
}

/** @param {string} uuid @param {boolean} openProperties @param {boolean=} additive - shift-click toggles set membership */
export function selectObject(uuid, openProperties = false, additive = false) {
	const group = get(objectsGroup);
	const object = group?.getObjectByProperty('uuid', uuid);
	if (!object) return;

	/** @type {any} */
	const controls = get(TControls);
	const isLockedByPeer = heldByOther(uuid);

	// plan 90 A2: an agent is building it (a soft hold): the person is asked first, and Edit anyway lets them in
	const busy = isLockedByPeer ? null : busyHooks.ask?.(uuid) ?? null;
	if (busy) {
		showConfirm({ title: busy.who + ' (agent)', message: busy.text, confirmLabel: busy.yes, cancelLabel: busy.no }).then((ok) => {
			if (ok) (busyHooks.allow?.(uuid), selectObject(uuid, openProperties, additive));
		});
		return;
	}

	if (additive) {
		if (isLockedByPeer) return; // locked objects can't join a set
		const current = get(selectedObjects);
		const next = current.includes(uuid)
			? current.filter((entry) => entry !== uuid)
			: [...current, uuid];
		applySelectionSet(next, openProperties);
		return;
	}

	if (isLockedByPeer) {
		// keep the original locked-view behavior: show it, no gizmo, no lock
		lockedViewUuid = uuid; // 36 B1: Ctrl+D may duplicate what is being VIEWED, and only that
		lockedViewStore.set(uuid); // 80a K4: the flow editor opens this object's flow view-only
		releaseMultiPivot();
		applyMemberTints(group, []);
		broadcastSelectionRelease(get(selectedObjects)); // 16-P6: let go of what we held
		selectedObjects.set([]);
		if (controls && !get(isVRMode)) controls.detach();
		selectedObject.set(object);
		followSelection(openProperties);
		return;
	}
	applySelectionSet([uuid], openProperties);
}

/**
 * 16-P6: tell peers we let go. A `lock` message only ever REPLACES a peer's set
 * (`lockGeometry` ignores an empty list), so without this a deselect left the
 * object highlighted + "locked by X" on every other peer until we happened to
 * select something else. `unlock` + `applyUnlock` already exist — no new type;
 * one message per uuid (a selection set is a handful of objects). A peer that
 * had asked us for control gets it here, which is exactly right.
 * @param {string[]} uuids
 */
export function broadcastSelectionRelease(uuids) {
	/** @type {any} */
	const peer = get(peers);
	uuids = (uuids ?? []).filter((u) => !isAgentPinned(u)); // 113-consent row 6: an agent's lock stays when the person lets go
	if (!uuids.length) return;
	dropMyLocks(uuids);
	if (!peer?.peer?.id) return;
	for (const uuid of uuids) peer.send({ type: 'unlock', uuid });
}

export function deselectObject() {
	lockedViewUuid = null; // 36 B1: a deselect ends a locked view too
	lockedViewStore.set(null); // 80a K4
	/** @type {any} */
	const controls = get(TControls);
	releaseMultiPivot();
	applyMemberTints(get(objectsGroup), []);
	broadcastSelectionRelease(get(selectedObjects));
	selectedObjects.set([]);
	clearModuleSelection(); // 30 P3: the Module content proxy goes with any deselect
	if (controls && !get(isVRMode)) controls.detach();
	// selectedObject keeps the last object on purpose — the open inspector binds
	// to $selectedObject.position/material and would crash on an empty value
	// uir-polish E3 (owner 2026-11-11): on a wider screen the Properties tab KEEPS showing that last object
	// (a deselect is not a reason to lose the panel you were reading). The phone's sheet still closes — it
	// covers the viewport. The read-only "<name> is editing" state for a kept object a peer takes is 80a K1.
	if (keepsLastObject()) return;
	closeSelectionInspector();
}

/** E3: does a deselect leave Properties on the last object (wide posture, the object still in the scene) */
function keepsLastObject() {
	if (!get(sidebarsWide) || get(phoneShell)) return false;
	const last = /** @type {any} */ (get(selectedObject));
	return !!last?.uuid && get(objectsGroup)?.getObjectByProperty('uuid', last.uuid) === last;
}

/**
 * Set the gizmo transform mode from the toolbar OR the 1/2/3 shortcuts through
 * ONE path (151), so the toolbar tint (transformMode store) always matches.
 * Pressing the ALREADY-active mode while a gizmo is attached = "done": deselect
 * + detach (a repeat press exits rather than being a no-op).
 *
 * 24-B1: ...and pressing ANY mode key with nothing attached brings the last
 * selection back in that mode (`1 1 1` = move · hide · move with the same set;
 * pressing a different key on an empty selection has no other meaning here, so
 * "bring it back in that mode" is the consistent reading — recorded as a choice).
 * The multi-pivot proxy now hides too (a multi-select comes back as the same set
 * with its custom origin); the face/vertex proxies hide the ELEMENT selection through
 * the mesh session's own switch (`meshGizmoEnabled`, the toolbox button's store, so
 * the button always agrees with what the key did). VR is unchanged.
 * @param {'translate'|'rotate'|'scale'} mode
 */
export function setTransformMode(mode) {
	/** @type {any} */
	const controls = get(TControls);
	const object = controls?.object;
	const vr = get(isVRMode);
	// 30 P1: a transform tool IS editing — picking one in Interact goes back to Edit (which
	// re-seats the gizmo on the selection) in that tool, rather than doing nothing visible
	if (get(editorMode) === 'interact' && !vr) {
		setEditorMode('edit');
		get(TControls)?.setMode(mode);
		transformMode.set(mode);
		return;
	}
	const same = get(transformMode) === mode;
	const isEditProxy = !!(object?.userData?.isFaceProxy || object?.userData?.isVertexProxy);
	// 103 H7 row 8 — THE TRIPLE SWITCH: a repeat press on the active tool steps that tool's handles ->
	// all in one -> hidden (the hide below, as before) -> that tool's handles. A different tool always
	// lands on its own handles. Targets whose tools restrict the gizmo (scatter, spline, LOD) have no
	// all-in-one and keep the old two-step.
	const allInOne = !!object && !object.userData?.isScatterProxy && !object.userData?.isSplineProxy && !object.userData?.isLodLevelProxy && !object.userData?.isUnderlayProxy;
	if (!same) handleSet.set('tool');
	else if (object && !vr && allInOne && get(handleSet) === 'tool') {
		handleSet.set('all');
		return;
	}
	if (same && object && !vr) {
		noteHiddenByTool();
		if (isEditProxy) {
			// the element selection goes with the gizmo, remembered in the session
			if (get(faceEditObject) && object.userData.isFaceProxy && faceEditNow()?.hideElementSelection()) return;
			if (get(editingObject) && object.userData.isVertexProxy && hideVertexSelection()) return;
			// a proxy with nothing to hide just keeps its mode (163)
		} else {
			// an object or the multi-pivot: remember the set (and a hand-placed origin)
			const custom = hasCustomOrigin() ? get(pivotPose)?.pos ?? null : null;
			lastSelection = { uuids: selectionUuids(), origin: custom ? [...custom] : null };
			deselectObject();
			return;
		}
	}
	if (!object && !vr) {
		noteHiddenByTool(); // row 8: what a tool press brings back shows that tool's handles
		// restore: an edit session's hidden elements first, then the object memory
		if (get(faceEditObject) && faceEditNow()?.restoreElementSelection()) {
			controls?.setMode(mode);
			transformMode.set(mode);
			return;
		}
		if (get(editingObject) && restoreVertexSelection()) {
			controls?.setMode(mode);
			transformMode.set(mode);
			return;
		}
		if (!get(faceEditObject) && !get(editingObject) && lastSelection?.uuids.length) recallLastSelection();
	}
	controls?.setMode(mode);
	transformMode.set(mode);
}

/** 24-B1: bring the remembered set back — the members that still exist and are not
 * locked by a peer. Says so (quietly) when some or all are gone; silent on a cold
 * press (no memory), which the caller guards. */
function recallLastSelection() {
	const memory = lastSelection;
	if (!memory) return;
	const group = get(objectsGroup);
	const locked = get(lockedObjects);
	const alive = memory.uuids.filter(
		(uuid) => group?.getObjectByProperty('uuid', uuid) && !locked.find((entry) => entry[1] === uuid)
	);
	const gone = memory.uuids.length - alive.length;
	if (!alive.length) {
		showToast(gone === 1 ? 'Nothing to reselect: the object is gone or locked by a peer' : 'Nothing to reselect: the objects are gone or locked by a peer');
		return;
	}
	applySelectionSet(alive, false);
	// a hand-placed selection origin only means something to the SAME set
	if (memory.origin && alive.length > 1 && !gone) setPivotOrigin(memory.origin);
	if (gone) showToast(gone === 1 ? '1 object could not be reselected (gone or locked by a peer)' : gone + ' objects could not be reselected (gone or locked by a peer)');
}

/** Every selected uuid (the set, or the single selection) */
export function selectionUuids() {
	const set = get(selectedObjects);
	if (set.length) return [...set];
	const primary = get(selectedObject)?.uuid;
	return primary ? [primary] : [];
}

// 141.18: a history restore of an object that went while selected puts it back INTO the selection (beside whatever
// is selected now: one undo can restore several), and a history removal takes it out of the set
registerPresenceSelection((uuid, on, held) => {
	const set = get(selectedObjects);
	if (on && !set.includes(uuid)) applySelectionSet([...set, uuid], false, [...heldOf(set), ...(held ? [uuid] : [])]);
	else if (!on && set.includes(uuid)) {
		const was = heldOf([uuid]).length ? 'held' : 'selected';
		const rest = set.filter((u) => u !== uuid);
		applySelectionSet(rest, false, heldOf(rest));
		return was; // 191-int: it was selected (history keeps that for the step back), with its lock or without
	}
	return false;
});

/** the ids a delete may take: a part of a rigged model stays, or goes with its model @param {string[]} uuids */
function deletable(uuids) {
	const group = get(objectsGroup);
	/** @type {Map<any, string>} */
	const held = new Map();
	for (const uuid of uuids) {
		const object = group?.getObjectByProperty('uuid', uuid);
		if (object) held.set(object, uuid);
	}
	const kept = new Set(withoutParts([...held.keys()]));
	const out = new Set([...held].filter(([object]) => !kept.has(object)).map(([, uuid]) => uuid));
	return out.size ? uuids.filter((uuid) => !out.has(uuid)) : uuids;
}

/** Delete the whole selection (context menu / Delete key) */
/** Delete a specific set of objects by uuid (replicated + undoable). @param {string[]} uuids */
export function deleteObjectsByUuid(uuids) {
	uuids = deletable(uuids);
	if (!uuids.length) return 0;
	// 107 (scout): deleting SOME objects keeps the rest of the selection (it used to clear all of it). The gizmo
	// lets go first (it may hold a doomed object); what is still in the scene afterwards is selected again.
	const gone = new Set(uuids);
	const keep = get(selectedObjects).filter((/** @type {string} */ u) => !gone.has(u));
	const held = heldOf(keep); // the locks as they were: an agent's delete must not lock what it only just made
	const wasHeld = new Set(heldOf(get(selectedObjects)));
	const wasSelected = new Set(get(selectedObjects)); // 141.18: undo gives these back selected
	deselectObject();
	/** @type {any} */
	const peer = get(peers);
	const group = get(objectsGroup);
	withWireBatch(() => {
		// P-B: cascade joint deletes at the SENDER (each jointdelete replicates;
		// receivers only apply)
		cascadeJointDeletes(uuids);
		for (const uuid of uuids) {
			const object = group?.getObjectByProperty('uuid', uuid);
			if (!object) continue;
			recordObjectPresence('delete', object, { selected: wasSelected.has(uuid), held: wasHeld.has(uuid) });
			noteDeleted(object);
			object.parent?.remove(object);
			if (peer) peer.send({ type: 'delete', uuid, peerId: peer.peer.id });
		}
	});
	// a kept member that was INSIDE a deleted object left with it: applySelectionSet drops what is not in the scene
	if (keep.length) applySelectionSet(keep, false, held);
	pokeScene();
	return uuids.length;
}

/**
 * Delete the selection — the person's Delete (key, menus, VR). 37 R25: it happens at once and
 * a toast offers Undo for ~8 s; the whole delete (objects + cascaded joints) is ONE history
 * entry, and the toast undoes THAT entry (the object comes back on every peer the way any
 * history restore does). Programmatic deletes (AI tools, modules) call deleteObjectsByUuid
 * and get no toast.
 */
export function deleteSelection() {
	return deleteWithUndo(selectionUuids());
}

/** the person's delete of these objects, with the Undo offer (see deleteSelection) @param {string[]} uuids */
function deleteWithUndo(uuids) {
	uuids = deletable(uuids);
	if (!uuids.length) return 0;
	const group = get(objectsGroup);
	const first = group?.getObjectByProperty('uuid', uuids[0]);
	const own = !historyBatchOpen();
	if (own) beginHistoryBatch();
	const count = deleteObjectsByUuid(uuids);
	if (!own) return count;
	endHistoryBatch('Delete');
	const stack = get(undoStack);
	const entry = stack[stack.length - 1];
	if (count && entry?.label === 'Delete') {
		const label = count === 1 ? '"' + (first?.name || 'object') + '"' : count + ' objects';
		offerUndo({
			id: 'delete-selection',
			text: 'Deleted ' + label + '.',
			done: 'Restored ' + label,
			undo: () => undoEntry(entry)
		});
	}
	return count;
}

/**
 * Delete the current selection, but a single GROUP with children asks first via
 * an action-toast (154). Single objects / multi-selects delete immediately.
 * Used by the viewport menu Delete + the Delete/Backspace shortcut.
 */
export function requestDeleteSelection() {
	const uuids = deletable(selectionUuids()); // a part is refused before the question, not after it
	if (!uuids.length) return;
	const group = get(objectsGroup);
	if (uuids.length === 1) {
		const object = group?.getObjectByProperty('uuid', uuids[0]);
		if (object?.type === 'Group' && object.children.length > 0) {
			const count = collectTree(object).length - 1;
			const name = object.name || 'group';
			// 41 G16: a destructive question is a modal, not a toast
			void showConfirm({
				title: 'Delete this group?',
				message: keyText(`"${name}" and the ${count} object${count === 1 ? '' : 's'} inside it will be deleted (Ctrl+Z brings them back).`),
				confirmLabel: 'Delete'
			}).then((ok) => ok && deleteWithUndo([object.uuid]));
			return;
		}
	}
	deleteWithUndo(uuids);
}

/**
 * Walk an intersected mesh up to its top-level ancestor inside objectsGroup
 * @param {any} object
 */
export function topLevelObjectOf(object) {
	const group = get(objectsGroup);
	let current = object;
	while (current.parent && current.parent !== group) current = current.parent;
	return current.parent === group ? current : null;
}

/**
 * 102 M3: the EDITOR's pick target — a decal (a child of the object it sits on) is selected
 * itself; everything else resolves to its top-level object. Play mode keeps topLevelObjectOf,
 * so a click on a sign still reaches the wall's own click graph.
 * @param {any} object
 */
export function editorTargetOf(object) {
	if (object?.userData?.decal && object.isMesh) return object;
	return topLevelObjectOf(object);
}

/** Collect an object and all descendants in a stable depth-first order @param {any} object @param {any[]} list */
function collectTree(object, list = []) {
	list.push(object);
	object.children.forEach((/** @type {any} */ child) => collectTree(child, list));
	return list;
}

/**
 * A copy of a tree, and which node is the copy of which. `clone(true)` leaves a skinned mesh on the ORIGINAL's bones, so
 * a copied character was drawn where the first one stood: here each skeleton whose bones are in the tree is made again
 * from the copied bones (pieces that shared one still do).
 * @param {any} source @returns {{clone: any, twins: Map<any, any>}}
 */
function cloneTree(source) {
	const clone = source.clone(true);
	const from = collectTree(source);
	const to = collectTree(clone);
	/** @type {Map<any, any>} */
	const twins = new Map(from.length === to.length ? from.map((node, i) => [node, to[i]]) : [[source, clone]]);
	/** @type {Map<any, any>} */
	const skeletons = new Map();
	for (const [node, twin] of twins) {
		const own = node.isSkinnedMesh ? node.skeleton : null;
		if (!own?.bones?.some((/** @type {any} */ b) => twins.has(b))) continue; // a part copied without its bones keeps them
		if (!skeletons.has(own)) skeletons.set(own, new THREE.Skeleton(own.bones.map((/** @type {any} */ b) => twins.get(b) ?? b), own.boneInverses.map((/** @type {any} */ m) => m.clone())));
		twin.skeleton = skeletons.get(own);
	}
	return { clone, twins };
}

/**
 * @param {any} clone - give cloned meshes their own materials and geometry (three's
 * clone() shares both)
 *
 * D2: geometry is ALWAYS detached, materials only when the copy is not meant to share —
 * the two are separate questions and only one of them has a setting. A shared geometry
 * would make a vertex edit on the copy deform the original, which nobody asked for.
 */
function detachMaterials(clone) {
	collectTree(clone).forEach((node) => {
		// 105-slot-shaders: a slot list's copy keeps its slot IDS (a clone mints a new material uuid, which IS a
		// slot's id unless one is written): each peer clones on its own, so only a written id agrees across the
		// session — and the copy's slot shaders (`<uuid>/<slotId>`) need that
		const ids = Array.isArray(node.material) && node.material.length > 1 ? slotIdsOf(node.material.map(ownOf)) : null;
		if (node.material)
			node.material = Array.isArray(node.material)
				? node.material.map((/** @type {any} */ m) => m.clone())
				: node.material.clone();
		if (ids)
			node.material.forEach((/** @type {any} */ m, /** @type {number} */ i) => {
				m.userData.slot = { ...(m.userData.slot ?? {}), id: ids[i] };
			});
		// 105-slots LINK: a copy is a working copy — its slots leave any shared-material link (both sides of a duplicate
		// run this, so every peer agrees)
		for (const m of Array.isArray(node.material) ? node.material : node.material ? [node.material] : []) {
			if (m?.userData?.slot?.link) {
				const slot = { ...m.userData.slot };
				delete slot.link;
				if (Object.keys(slot).length) m.userData.slot = slot;
				else delete m.userData.slot;
			}
		}
		// own geometry so vertex edits on the copy don't deform the original
		if (node.geometry) node.geometry = node.geometry.clone();
	});
}

/**
 * A multi-select member wears an emissive HIGHLIGHT (applyMemberTints), and
 * `detachMaterials` clones the material with that tint baked in — the copy then
 * kept the selection blue forever. Restore each cloned node's recorded original
 * emissive (source and clone share collectTree's depth-first order). 15-B2.
 * @param {any} source @param {any} clone
 */
function stripSelectionTint(source, clone) {
	const original = memberTints.get(source.uuid);
	if (!original) return;
	const sourceNodes = collectTree(source);
	collectTree(clone).forEach((node, index) => {
		const hex = original[sourceNodes[index]?.uuid];
		if (hex !== undefined && node.material?.emissive) node.material.emissive.setHex(hex);
	});
}

/**
 * Duplicate an object (Ctrl+D / context menu) and replicate the copy to peers.
 * Peers clone their own instance of the source, so no geometry re-export is needed.
 *
 * 21-B B7 added the three SPAWNER options, all of them opt-in so Ctrl+D is byte-unchanged:
 *
 * - `history: false` records no undo entry. A spawner firing forty times would otherwise
 *   flood the stack with forty creations the user never made, and the objects are swept
 *   at the end of the run anyway — half a lifecycle on the undo stack is worse than none.
 * - `transient: true` stamps `userData.transient` and tells peers to do the same, so the
 *   copy is excluded from sessions and autosave and swept when the sim stops
 *   (transientObjects.js documents all four paths). The message field is ADDITIVE: an
 *   older peer ignores it and keeps an ordinary copy.
 * - `at` places the clone BEFORE the broadcast. The default +0.5/+0.5 nudge is right for
 *   Ctrl+D and wrong for a spawner, and moving the object afterwards would send peers the
 *   nudged position and let the ~10 Hz move stream correct it a frame later — a visible pop.
 *
 * A transient duplicate deliberately carries NO per-object state (animation clips, object
 * flow, shader graph). Each carrier broadcasts a whole DOCUMENT per copy, and volume is
 * the spawner's entire point: thirty-two crates would be thirty-two replicated graph
 * documents, into every peer and every save path, for objects that exist for one run.
 * @param {string=} uuid - defaults to the selected object
 * @param {{select?: boolean, history?: boolean, transient?: boolean, at?: number[], carryCables?: boolean, name?: string}=} options
 *   select:false leaves the selection alone (duplicateSelection selects the whole clone
 *   SET once, at the end)
 */
export function duplicateObject(uuid, options = {}) {
	const group = get(objectsGroup);
	const targetUuid = uuid ?? get(selectedObject)?.uuid;
	const source = targetUuid ? group?.getObjectByProperty('uuid', targetUuid) : null;
	if (!source) {
		showToast('Nothing selected to duplicate');
		return null;
	}
	const { clone, twins } = cloneTree(source);
	// `clone(true)` copies CHILDREN, and the mesh-edit wireframe is one of them —
	// duplicating the object you are editing handed the copy a frozen wireframe
	// that no session owns (they stack up: the reported file had two on one mesh).
	// It also keeps the node COUNT the same on both sides of applyRemoteDuplicate,
	// whose uuid assignment walks the clone in depth-first order.
	stripEditOverlays(clone);
	// D2: with sharing on, the copy keeps the SOURCE's material instance and both objects
	// take a `materialId`, so an edit to either reaches both — locally through the shared
	// instance, and on peers through the send-side fan. OFF by default: a duplicate is a
	// working copy of everything that belongs to the object, and only data people
	// deliberately share is linked (Blender's linked duplicate is its own command).
	const shareMaterial = get(shareDuplicatedMaterials) && !options.transient;
	detachMaterials(clone);
	stripSelectionTint(source, clone);
	if (shareMaterial) linkMaterials(source, clone);
	const cloneNodes = collectTree(clone);
	cloneNodes.forEach((node) => (node.uuid = crypto.randomUUID()));
	// 51 union: a caller may name the copy (scatter's To objects keeps the model's own name) — set BEFORE the
	// `duplicate` message, which carries the name to peers
	clone.name = typeof options.name === 'string' && options.name ? options.name : (source.name || source.type) + ' copy';
	if (Array.isArray(options.at)) clone.position.fromArray(options.at);
	else {
		clone.position.x += 0.5;
		clone.position.z += 0.5;
	}
	if (options.transient) markTransient(clone, source.uuid);
	source.parent.add(clone);
	if (draftUuids().has(source.uuid)) draftsChanged(); // the copy is a draft too, before anything is said about it
	importsModule?.copyAnimatedImports(twins);
	pokeScene();

	/** @type {any} */
	const peer = get(peers);
	if (peer)
		peer.send({
			type: 'duplicate',
			sourceUuid: source.uuid,
			uuids: cloneNodes.map((node) => node.uuid),
			name: clone.name,
			pos: clone.position.toArray(),
			// B7: absent for every ordinary duplicate, so the message a peer already
			// knows how to read is unchanged
			...(options.transient ? { transient: true } : {}),
			// D2: likewise ADDITIVE. The peer has to link its own copy, or its two objects
			// would hold separate materials and the fan would be writing into one of them
			// twice. An older peer ignores it and keeps a plain copy, which is what it
			// would have had anyway.
			...(shareMaterial ? { shareMaterial: true } : {})
		});

	// after the clone exists and its uuid is known, and after the `duplicate`
	// message so a peer has the object before its clips/graph arrive (not
	// required — both stores tolerate either order — but it keeps a trace readable)
	if (!options.transient) carryObjectState(source.uuid, clone.uuid);
	// 23-A4: cables inside THIS object's tree (a self-loop, or between children of a
	// group). A set duplicate passes carryCables:false and copies across the whole set
	// once instead, so a cross-member cable is copied and a self-loop is not copied twice.
	if (!options.transient && options.carryCables !== false) patchModule?.copyCablesWithin(uuidMapOf(source, clone));

	if (options.select !== false) selectObject(clone.uuid);
	if (options.history !== false) recordObjectPresence('create', clone);
	// 37-fx: joints inside THIS object's tree (a jointed group) come along, after the create
	// entry so one undo walk drops the joints before the object. A set duplicate passes
	// carryCables:false and clones across the whole set once (duplicateSelection).
	if (!options.transient && options.carryCables !== false) copyJointsWithin(uuidMapOf(source, clone));
	return clone;
}

/** Ctrl+D on a set: clone every member, the clones become the new selection */
export function duplicateSelection() {
	const uuids = selectionUuids();
	// 15-K4: an empty selection SET means nothing is selected — creation now
	// populates the set (K3), so the old fallback (duplicate `selectedObject`'s
	// deliberately-sticky LAST object) only ever resurrected stale state. The
	// one legitimate empty-set-with-a-primary state is VIEWING a peer-locked
	// object (selectObject keeps the set empty there) — that may still fall
	// through to selectionUuids' primary and duplicate an editable copy.
	if (!get(selectedObjects).length) {
		const primary = get(selectedObject)?.uuid;
		// 36 B1: "the primary is locked by a peer" is not the same as "I am viewing it": the
		// primary is STICKY after a deselect, so selecting A, deselecting, and a peer then
		// locking A made Ctrl+D duplicate A with nothing selected. The view is a recorded state
		// (`lockedViewUuid`, set only by selectObject's locked branch, cleared by any selection
		// or deselect) and must still be locked by that peer.
		const lockedView =
			!!primary && primary === lockedViewUuid && get(lockedObjects).some((lock) => lock[1] === primary);
		if (!lockedView) {
			showToast('Nothing selected to duplicate');
			return [];
		}
	}
	if (uuids.length <= 1) return duplicateObject(uuids[0]);
	// 15-B2: selecting each clone mid-loop collapsed the set and restored the
	// sources' tints one by one — the FIRST clone was made from a still-tinted
	// source and then had that tint recorded as its "original". Clone the whole
	// set first (each copy un-tinted by stripSelectionTint), select once after.
	const group = get(objectsGroup);
	/** @type {Record<string, string>} */
	const uuidMap = {};
	const clones = uuids
		.map((uuid) => {
			const source = group?.getObjectByProperty('uuid', uuid);
			const clone = duplicateObject(uuid, { select: false, carryCables: false });
			if (source && clone) Object.assign(uuidMap, uuidMapOf(source, clone));
			return clone;
		})
		.filter(Boolean)
		.map((clone) => clone.uuid);
	// 23-A4: the cables internal to the SET, once, with every member's uuids remapped
	if (clones.length) patchModule?.copyCablesWithin(uuidMap);
	// 37-fx: a joint whose BOTH ends were in the set is cloned onto the copies
	if (clones.length) copyJointsWithin(uuidMap);
	if (clones.length) applySelectionSet(clones);
	return clones;
}

/**
 * Apply a duplicate made by a peer: clone the same source locally and assign
 * the uuids the originator generated (same depth-first order on both sides).
 * @param {string} sourceUuid @param {string[]} uuids @param {string} name @param {number[]} pos
 * @param {boolean=} transient B7: the sender says this copy lives only for the run — the
 *   flag has to be stamped HERE because the clone is made from OUR source object, whose
 *   userData is (correctly) not transient. Without it a peer would keep the spawned crates
 *   in its own sessions and autosave, and only the initiator's sweep would remove them.
 * @param {boolean=} shareMaterial D2: the sender's copy shares its source's material, so
 *   ours must too — the id is what the fan and the reconcile both key on, and a peer that
 *   skipped this would hold two materials the sender thinks are one.
 */
export function applyRemoteDuplicate(sourceUuid, uuids, name, pos, transient = false, shareMaterial = false) {
	const group = get(objectsGroup);
	const source = group?.getObjectByProperty('uuid', sourceUuid);
	if (!source) return;
	// a draft is only on this device: a peer has no copy of it to duplicate
	if (draftUuids().has(sourceUuid)) return;
	const { clone, twins } = cloneTree(source);
	stripEditOverlays(clone); // see duplicateObject: the index walk below counts nodes
	// a draft inside the source stays ours: the copy is shared, so it is made without it (the sender's
	// copy has no draft of ours either, so the uuids still line up node for node)
	/** @type {any[]} */
	const drafts = [];
	clone.traverse((/** @type {any} */ o) => { if (o !== clone && o.userData?.__localOnly) drafts.push(o); });
	for (const o of drafts) o.parent?.remove(o);
	clearInboundDraftFlags(clone);
	detachMaterials(clone);
	collectTree(clone).forEach((node, index) => {
		if (uuids[index]) node.uuid = uuids[index];
	});
	// D2: AFTER the uuids are assigned — `linkMaterials` stamps the id on both trees and
	// the reconcile groups by it, so doing this against placeholder uuids would group the
	// wrong objects for the one frame before they were replaced
	if (shareMaterial) linkMaterials(source, clone);
	clone.name = name;
	clone.position.fromArray(pos);
	if (transient) markTransient(clone, sourceUuid);
	source.parent.add(clone);
	importsModule?.copyAnimatedImports(twins);
	pokeScene();
}

// name/visibility undo entries replay by setting the recorded value directly
registerHistoryKind('props', (entry, state) => {
	const group = get(objectsGroup);
	const object = group?.getObjectByProperty('uuid', entry.uuid);
	if (!object) {
		showToast('Cannot undo/redo: the object no longer exists');
		return false;
	}
	/** @type {any} */
	const peer = get(peers);
	if ('name' in state) {
		object.name = state.name;
		if (peer) peer.send({ type: 'name', uuid: entry.uuid, name: state.name });
	}
	if ('visible' in state) {
		switchVisible(object, state.visible);
		setBaseVisible(entry.uuid, state.visible); // a flow-driven object keeps the undone value too
		noteVisibility(); // mac-ui-leads-1: the object list's hidden marker
		if (peer)
			peer.send({ type: 'objectparams', parameter: 'visible', uuid: entry.uuid, visible: state.visible });
	}
	if ('physics' in state) {
		// P-A: Inspector physics edits are undoable through the same kind
		if (state.physics) object.userData.physics = state.physics;
		else delete object.userData.physics;
		if (peer)
			peer.send({ type: 'objectparams', parameter: 'physics', uuid: entry.uuid, physics: state.physics });
	}
	// blocks that are one userData key and ride a kind of the same name; whatever draws them re-reads on the poke below:
	// a particle emitter (PFX-A), water, bubbles and a pour (36-water), an object's own wetness, a hair look, camera settings
	// (16-P5), a section cut, a device's document (23-A3), click-through (30 P2), an LOD group (33)
	for (const k of ['particles', 'water', 'bubbles', 'wet', 'pour', 'hair', 'fur', 'camera', 'sectionCut', 'device', 'pick', 'lod', 'surface'])
		if (k in state) {
			if (state[k]) object.userData[k] = state[k];
			else delete object.userData[k];
			if (peer) peer.send({ type: 'objectparams', parameter: k, uuid: entry.uuid, [k]: state[k] ?? null });
		}
	if ('constraints' in state) {
		// 102 M7: an object's constraint stack (rig/constraintEdit.js is the write path)
		if (Array.isArray(state.constraints) && state.constraints.length) object.userData.constraints = state.constraints;
		else delete object.userData.constraints;
		markConstraintsDirty();
		if (peer) peer.send({ type: 'objectparams', parameter: 'constraints', uuid: entry.uuid, constraints: state.constraints ?? null });
	}
	if ('lattice' in state) {
		// 111 deform: the lattice block (lattice/latticeActions.setLattice is the write path)
		if (state.lattice) object.userData.lattice = JSON.parse(JSON.stringify(state.lattice));
		else delete object.userData.lattice;
		markLatticesDirty();
		if (peer) peer.send({ type: 'objectparams', parameter: 'lattice', uuid: entry.uuid, lattice: state.lattice ?? null });
	}
	if ('fluid' in state) {
		// 36-sim U2b: a fluid tank's settings (fluidActions.setFluidFor is the write path)
		if (state.fluid) object.userData.fluid = state.fluid;
		else delete object.userData.fluid;
		if (peer) peer.send({ type: 'objectparams', parameter: 'fluid', uuid: entry.uuid, fluid: state.fluid ?? null });
	}
	for (const key of ['sprite', 'layer2d', 'cloth', 'rope', 'breakable', 'visitorClick']) {
		// 64-2d: a sprite's settings / a group's 2D layer block (sprite2d/spriteActions is the write path); cloth and
		// ropes (softbody/softProps.js is)
		if (!(key in state)) continue;
		if (state[key]) object.userData[key] = state[key];
		else delete object.userData[key];
		if (peer) peer.send({ type: 'objectparams', parameter: key, uuid: entry.uuid, [key]: state[key] ?? null });
	}
	if ('fluidEmitter' in state) {
		// 36-fb F23: a Fluid emitter's settings (fluidEmitterActions.setFluidEmitterFor is the write path)
		if (state.fluidEmitter) object.userData.fluidEmitter = state.fluidEmitter;
		else delete object.userData.fluidEmitter;
		if (peer) peer.send({ type: 'objectparams', parameter: 'fluidEmitter', uuid: entry.uuid, fluidEmitter: state.fluidEmitter ?? null });
	}
	for (const key of ['portal', 'checkpoint']) {
		if (!(key in state)) continue;
		// 93 LP1 / LP3: a portal's / checkpoint's record (gameLevels/objectEdit.js is the write path)
		if (state[key]) object.userData[key] = state[key];
		else delete object.userData[key];
		if (peer) peer.send({ type: 'objectparams', parameter: key, uuid: entry.uuid, [key]: state[key] ?? null });
	}
	if ('flowPath' in state) {
		// 36-fb F24: a flow path's record — the geometry is rebuilt from it (applyFlowPathTo)
		if (state.flowPath) applyFlowPathTo(object, state.flowPath);
		else delete object.userData.flowPath;
		if (peer) peer.send({ type: 'objectparams', parameter: 'flowPath', uuid: entry.uuid, flowPath: state.flowPath ?? null });
	}
	if ('textPath' in state) {
		// 64 D2: text on a path — the record only; every peer lays the letters out from it
		// 64 TX5: a REDO of Bake bakes again (dropping the record alone would leave a text with no mesh).
		// fix-bake: every step is a new TURN, taken NOW — a later undo cancels a bake still waiting on its import
		const turn = bumpTextTurn(entry.uuid);
		if (state.textPath) applyTextPathTo(object, state.textPath);
		else if (state.bake && object.userData.textPath) void import('./textPathEdit.js').then((m) => m.applyRemoteBake(object, turn));
		else delete object.userData.textPath;
		if (peer)
			peer.send({ type: 'objectparams', parameter: 'textPath', uuid: entry.uuid, textPath: state.textPath ?? null, ...(state.bake ? { bake: true } : {}) });
	}
	if ('decal' in state) {
		// 102 M3: a decal's record — every peer rebuilds the surface from it
		// the record was normalized when it was written, so undo can apply it as it is (no decal module in the boot)
		if (state.decal && object.userData?.decal) {
			object.userData.decal = state.decal;
			if (peer) peer.send({ type: 'objectparams', parameter: 'decal', uuid: entry.uuid, decal: state.decal });
		}
	}
	if ('splat' in state) {
		// 102: a Gaussian splat's record — the proxy box is rebuilt from it, the splats redraw from it
		// the record only: the splat runtime normalizes it and rebuilds the proxy box next frame (off the boot path)
		if (state.splat) object.userData.splat = { ...state.splat };
		else delete object.userData.splat;
		if (peer) peer.send({ type: 'objectparams', parameter: 'splat', uuid: entry.uuid, splat: state.splat ?? null });
	}
	if ('layer' in state) {
		// 102b-arrange: the object's layer id (tidyActions.setObjectsLayer is the write path)
		if (state.layer) object.userData.layer = state.layer;
		else delete object.userData.layer;
		if (peer) peer.send({ type: 'objectparams', parameter: 'layer', uuid: entry.uuid, layer: state.layer ?? null });
	}
	if ('array' in state) {
		// 102b-arrange: the array record (arrayActions.setArray is the write path)
		if (state.array) object.userData.array = state.array;
		else delete object.userData.array;
		if (peer) peer.send({ type: 'objectparams', parameter: 'array', uuid: entry.uuid, array: state.array ?? null });
	}
	if ('fluidInteraction' in state) {
		// 36-fb F23: how a mesh meets particle fluid (none / collide / float; absent = auto)
		if (state.fluidInteraction) object.userData.fluidInteraction = state.fluidInteraction;
		else delete object.userData.fluidInteraction;
		if (peer) peer.send({ type: 'objectparams', parameter: 'fluidInteraction', uuid: entry.uuid, fluidInteraction: state.fluidInteraction ?? null });
	}
	if ('spawnPoint' in state) {
		// roadmap 112: the start mark (setStartMark is the write path)
		if (state.spawnPoint) object.userData.spawnPoint = state.spawnPoint;
		else delete object.userData.spawnPoint;
		if (peer) peer.send({ type: 'objectparams', parameter: 'spawnPoint', uuid: entry.uuid, spawnPoint: state.spawnPoint ?? null });
	}
	if ('origin' in state) {
		// 17-D: the per-object transform origin (pivot offset) is scene data, so
		// moving it is undoable and replicated like any other userData write
		if (state.origin) object.userData.origin = state.origin;
		else delete object.userData.origin;
		if (peer)
			peer.send({ type: 'objectparams', parameter: 'origin', uuid: entry.uuid, origin: state.origin });
	}
	if ('renderOrder' in state) {
		// 37 R26: the Inspector's Render order field (it recorded nothing before)
		object.renderOrder = state.renderOrder;
		if (peer)
			peer.send({ type: 'objectparams', parameter: 'renderOrder', uuid: entry.uuid, renderOrder: state.renderOrder });
	}
	if ('light' in state && state.light) {
		// 37 R26: a light's own numbers (intensity, distance, angle…) — replicated the way the
		// Inspector sends them, the whole light resent with override
		Object.assign(object, state.light);
		if (peer) peer.send({ type: 'object', element: lightElement(object), override: true });
	}
	pokeScene();
	return true;
});

/** the keys a props state touches, one level into `light` @param {any} state */
const propsShape = (state) =>
	JSON.stringify(Object.keys(state ?? {}).sort().map((k) => (k === 'light' ? [k, Object.keys(state.light ?? {}).sort()] : k)));
// 37 R26: two edits of one gesture on the same object and the same keys are one step
registerHistoryMerge('props', {
	merge(top, next) {
		if (top.uuid !== next.uuid || propsShape(top.before) !== propsShape(next.before)) return false;
		top.after = next.after;
		return true;
	},
	noop: (e) => sameJson(e.before, e.after)
});

// group moves replay through moveObjectToGroup (recordEntry no-ops during replay)
registerHistoryKind('group', (entry, state) => {
	const group = get(objectsGroup);
	if (!group?.getObjectByProperty('uuid', entry.uuid)) {
		showToast('Cannot undo/redo: the object no longer exists');
		return false;
	}
	// 37 R1: the recorded parent was reached legitimately, so a replay may be any object
	moveObjectToGroup(entry.uuid, state.parent, { anyParent: true });
	return true;
});

/**
 * 30 P2: mark an object CLICK-THROUGH in the viewport — an editor click passes it to the
 * next opaque thing behind (a game's walls, a glass case, a ceiling). Scene data like
 * `userData.physics`: one `props` undo entry, the existing `objectparams` message,
 * and it rides toJSON / GLTF extras into every save. Absent is the default, so an object
 * never flagged serialises byte-identically.
 * @param {string} uuid @param {boolean} on @returns {boolean} whether anything changed
 */
export function setPickThrough(uuid, on) {
	const object = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	if (!object) return false;
	const before = object.userData.pick ?? null;
	const next = on ? 'through' : null;
	if (before === next) return false;
	if (next) object.userData.pick = next;
	else delete object.userData.pick;
	recordEntry({ kind: 'props', uuid, before: { pick: before }, after: { pick: next } });
	/** @type {any} */
	const peer = get(peers);
	peer?.send({ type: 'objectparams', parameter: 'pick', uuid, pick: next });
	pokeScene();
	return true;
}

/** Toggle visibility and replicate (same message Properties uses) @param {string} uuid */
export function toggleObjectVisibility(uuid) {
	const group = get(objectsGroup);
	const object = group?.getObjectByProperty('uuid', uuid);
	if (!object || refusePart(object)) return;
	recordEntry({
		kind: 'props',
		uuid: uuid,
		before: { visible: object.visible },
		after: { visible: !object.visible }
	});
	switchVisible(object, !object.visible);
	setBaseVisible(uuid, object.visible); // 107b-props: a flow-driven object keeps it
	pokeScene();
	/** @type {any} */
	const peer = get(peers);
	if (peer)
		peer.send({ type: 'objectparams', parameter: 'visible', uuid: uuid, visible: object.visible });
}

/** Rename an object and replicate @param {string} uuid @param {string} name */
export function renameObject(uuid, name) {
	const group = get(objectsGroup);
	const object = group?.getObjectByProperty('uuid', uuid);
	if (!object || !name || refusePart(object)) return;
	if (object.name !== name)
		recordEntry({ kind: 'props', uuid: uuid, before: { name: object.name }, after: { name: name } });
	object.name = name;
	pokeScene();
	/** @type {any} */
	const peer = get(peers);
	if (peer) peer.send({ type: 'name', uuid: uuid, name: name });
}

/**
 * The rigged model `object` is, or is a part of: null for anything else. Such a model is saved and sent as its FILE, so an
 * object put under it would be in no save and reach nobody who joins later.
 * @param {any} object @returns {any}
 */
export function riggedModelOf(object) {
	for (let o = object; o; o = o.parent) if (importsModule?.hasAnimatedImport(o.uuid)) return o;
	return null;
}

/**
 * Move an object into a group ('up' = one level up, 'root' = all the way to
 * the scene root). Replicates through the existing `group` message; the root
 * case walks up one replicated hop at a time because the root group's uuid
 * differs per client.
 * @param {string} uuid @param {string} target - group uuid | 'up' | 'root'
 */
export function moveObjectToGroup(uuid, target, opts = /** @type {{anyParent?: boolean}} */ ({})) {
	const group = get(objectsGroup);
	const object = group?.getObjectByProperty('uuid', uuid);
	if (!object || refusePart(object)) return;
	/** @type {any} */
	const peer = get(peers);
	const fromParent = object.parent === group ? 'root' : object.parent?.uuid;

	if (target === 'root') {
		// out of everything: it lets go of the model it follows too
		if (object.userData?.attachTo) importsModule?.attachToSocket(uuid, null, null);
		while (object.parent && object.parent !== group) {
			const destination = object.parent.parent;
			if (peer) peer.send({ type: 'group', uuid: uuid, group: 'up' });
			destination.attach(object);
		}
	} else if (target === 'up') {
		if (!object.parent || object.parent === group) return;
		toggleExpand.set(object.parent.uuid);
		if (peer) peer.send({ type: 'group', uuid: uuid, group: 'up' });
		object.parent.parent.attach(object);
	} else {
		const destination = group.getObjectByProperty('uuid', target);
		// 37 R1: `anyParent` lets the object list parent onto ANY object (Blender's drop-onto);
		// receivers' createGroup already attaches to whatever the uuid names
		if (!destination || (destination.type !== 'Group' && !opts.anyParent)) return;
		if (destination.uuid === object.uuid || object.parent === destination) return;
		// never drop a group into its own descendant
		let ancestor = destination;
		while (ancestor) {
			if (ancestor === object) return;
			ancestor = ancestor.parent;
		}
		// onto a rigged model or one of its bones: it follows that part (Attach to Socket) and stays an object of its own,
		// which is saved, sent and undone like any other
		const model = riggedModelOf(destination);
		if (model && riggedModelOf(object) !== model) {
			let part = destination;
			while (part !== model && !part.name) part = part.parent;
			if (importsModule.attachToSocket(uuid, model.uuid, part === model ? '' : part.name))
				showToast('"' + (object.name || 'The object') + '" follows "' + (part.name || 'the model') + '" now. Drag it to the top level of the list to let go.');
			return;
		}
		toggleExpand.set(destination.uuid);
		if (peer) peer.send({ type: 'group', uuid: uuid, group: destination.uuid });
		destination.attach(object);
	}
	const toParent = object.parent === group ? 'root' : object.parent?.uuid;
	if (fromParent !== toParent)
		recordEntry({ kind: 'group', uuid: uuid, before: { parent: fromParent }, after: { parent: toParent } });
	pokeScene();
}

/**
 * 37 R1: the objects a row drag in the object list carries. Dragging a row that is PART of
 * a multi-selection drags the whole selection (its top-level members only — a child whose
 * ancestor is also selected rides along inside it); any other row drags just itself.
 * @param {string} uuid the dragged row @returns {string[]}
 */
export function dragUuidsFor(uuid) {
	const set = get(selectedObjects);
	if (set.length < 2 || !set.includes(uuid)) return [uuid];
	const group = get(objectsGroup);
	const chosen = new Set(set);
	return set.filter((id) => {
		let parent = group?.getObjectByProperty('uuid', id)?.parent;
		while (parent && parent !== group) {
			if (chosen.has(parent.uuid)) return false;
			parent = parent.parent;
		}
		return true;
	});
}

/**
 * 37 R1: drop a set of objects onto a parent in the object list — a group (move into it),
 * any other object (parent to it) or 'root'. Members that would land inside themselves are
 * skipped. ONE undo step and ONE replicated batch for the whole set. Returns how many moved.
 * @param {string[]} uuids @param {string} target a uuid or 'root'
 */
export function moveObjectsToParent(uuids, target) {
	const group = get(objectsGroup);
	const destination = target === 'root' ? group : group?.getObjectByProperty('uuid', target);
	if (!group || !destination) return 0;
	let movable = uuids.filter((uuid) => {
		const object = group.getObjectByProperty('uuid', uuid);
		if (!object || object === destination || (object.parent === destination && !(target === 'root' && object.userData?.attachTo))) return false;
		for (let up = destination; up; up = up.parent) if (up === object) return false; // into itself
		return canEditObject(object);
	});
	const kept = new Set(withoutParts(movable.map((uuid) => group.getObjectByProperty('uuid', uuid))).map((o) => o.uuid));
	movable = movable.filter((uuid) => kept.has(uuid));
	if (!movable.length) return 0;
	const many = movable.length > 1;
	if (many) beginHistoryBatch();
	try {
		withWireBatch(() => {
			for (const uuid of movable) moveObjectToGroup(uuid, target, { anyParent: true });
		});
	} finally {
		if (many) endHistoryBatch(`Move ${movable.length} objects`);
	}
	pokeScene();
	return movable.length;
}

/**
 * Ungroup (216): move every child up to the group's parent (world transform kept
 * via moveObjectToGroup 'up', which replicates + records undo per child), then
 * delete the now-empty group. Peers apply the child moves BEFORE the delete, so
 * children survive. A rigged model is refused: its parts have other ids on every page, so the moves would name
 * nothing there and the delete would take the whole figure. @param {string} groupUuid @returns {boolean}
 */
export function ungroupObject(groupUuid) {
	const root = get(objectsGroup);
	const grp = root?.getObjectByProperty('uuid', groupUuid);
	if (!grp || grp.type !== 'Group' || refusePart(grp)) return false;
	if (importsModule?.hasAnimatedImport(groupUuid)) {
		showInfoToast('model-ungroup', UNGROUP_WORDS);
		return false;
	}
	const children = [...grp.children]; // snapshot: attach() mutates .children
	// 15-G: one undo step, not N+1 (a move per child plus the group delete)
	beginHistoryBatch();
	withWireBatch(() => {
		for (const child of children) moveObjectToGroup(child.uuid, 'up');
		deleteObjectsByUuid([groupUuid]); // now empty -> removes just the group
	});
	endHistoryBatch('Ungroup');
	return true;
}

/**
 * Group the current multi-selection into a NEW empty group placed at the
 * selection centroid, then move every member into it (U-2). All pieces are
 * already replicated primitives — createGroup + the group message + a move for
 * the centroid — wrapped in ONE history batch so undo restores the flat layout
 * in a single step. Returns the new group's uuid (or null if <2 selected).
 */
export function groupSelection() {
	let uuids = selectionUuids();
	if (uuids.length < 2) return null;
	const group = get(objectsGroup);
	const members = withoutParts(uuids.map((uuid) => group?.getObjectByProperty('uuid', uuid)).filter(Boolean));
	if (members.length < 2) return null;
	uuids = members.map((o) => o.uuid);

	// centroid of members in world space → the group's pivot
	const centroid = new THREE.Vector3();
	const world = new THREE.Vector3();
	for (const member of members) {
		member.getWorldPosition(world);
		centroid.add(world);
	}
	centroid.divideScalar(members.length);

	/** @type {any} */
	const peer = get(peers);
	beginHistoryBatch();
	// 37 R1: the new group, its pose and every member's move leave as ONE replicated batch
	const groupUuid = withWireBatch(() => {
		// empty group (replicated via the same message the /group command uses)
		const made = createGroup('/group Selection');
		const newGroup = group?.getObjectByProperty('uuid', made);
		sendCreated(made);
		recordObjectPresence('create', newGroup);
		// move the empty group to the centroid BEFORE attaching (both peers attach
		// with the group already at the pivot, so member local coords match)
		if (newGroup) {
			newGroup.position.copy(centroid);
			if (peer)
				peer.send({
					type: 'move',
					uuid: made,
					pos: newGroup.position.toArray(),
					rot: newGroup.rotation.toArray(),
					scale: newGroup.scale.toArray()
				});
		}
		for (const uuid of uuids) moveObjectToGroup(uuid, made);
		return made;
	});
	endHistoryBatch('Group objects');
	pokeScene();
	applySelectionSet([groupUuid]);
	return groupUuid;
}

// --- 15-G: convert a Group / multi-selection into ONE mesh ---------------------

/** Merge a group or a selection into one mesh: see convertToMesh.js, loaded on first use (Play never needs it).
 * @param {string[]=} uuids defaults to the current selection
 * @param {Parameters<typeof import('./convertToMesh.js').convertToMesh>[1]} [options] @returns {Promise<string|null>} */
export async function convertToMesh(uuids, options) {
	const targets = uuids?.length ? uuids : selectionUuids();
	return (await import('./meshBoolean')).convertToMesh(targets, options);
}

/**
 * One-shot "Align to ground": drop the selected object onto the surface below,
 * replicate and record an undoable history entry.
 * @param {string=} uuid - defaults to the selected object
 */
export function alignToGround(uuid) {
	const group = get(objectsGroup);
	const targetUuid = uuid ?? get(selectedObject)?.uuid;
	const object = targetUuid ? group?.getObjectByProperty('uuid', targetUuid) : null;
	if (!object) {
		showToast('Nothing selected to align');
		return;
	}
	suspendAnimation(object.uuid); // park animated objects at their base first
	const before = {
		pos: object.position.toArray(),
		rot: object.rotation.toArray(),
		scale: object.scale.toArray()
	};
	if (!dropToSurface(object, group)) {
		resumeAnimation(object.uuid);
		return;
	}
	const after = {
		pos: object.position.toArray(),
		rot: object.rotation.toArray(),
		scale: object.scale.toArray()
	};
	recordTransform({ uuid: object.uuid, before: before, after: after });
	resumeAnimation(object.uuid); // dropped spot becomes the new animation base
	pokeScene();
	/** @type {any} */
	const peer = get(peers);
	if (peer)
		peer.send({ type: 'move', uuid: object.uuid, pos: after.pos, rot: after.rot, scale: after.scale });
}

let focusAnimation = 0;

/**
 * Smoothly move the editor camera (position + orbit target). Used by focus,
 * camera bookmarks and annotation jumps.
 * @param {number[] | THREE.Vector3} position @param {number[] | THREE.Vector3} target
 */
export function flyTo(position, target, duration = 400) {
	if (get(specatorMode) || get(isVRMode)) return;
	duration = motionMs(duration); // 53 A5: the camera jumps instead of flying under reduced motion
	/** @type {any} */
	const camera = get(globalCamera);
	/** @type {any} */
	const controls = get(orbitControls);
	if (!camera || !controls) return;

	const endPosition = Array.isArray(position) ? new THREE.Vector3().fromArray(position) : position.clone();
	const endTarget = Array.isArray(target) ? new THREE.Vector3().fromArray(target) : target.clone();
	const startPosition = camera.position.clone();
	const startTarget = controls.target.clone();

	const started = performance.now();
	const token = ++focusAnimation; // cancel a previous camera animation
	// H11: announce that the camera has a new owner, so anything driving it
	// continuously (a note-follow session) steps aside instead of fighting the tween
	cameraClaim.update((n) => n + 1);

	/** @param {number} now */
	function step(now) {
		if (token !== focusAnimation) return;
		// a rAF timestamp is the FRAME's start, which can precede `started`: a 0 ms fly then
		// divided a negative (or zero) elapsed by 0 and parked the camera at ±Infinity/NaN for a
		// frame, which threw from the audio listener (30 mod-audit finding). Clamp both ends.
		const t = duration > 0 ? Math.min(Math.max((now - started) / duration, 0), 1) : 1;
		const ease = 1 - Math.pow(1 - t, 3);
		camera.position.lerpVectors(startPosition, endPosition, ease);
		controls.target.lerpVectors(startTarget, endTarget, ease);
		controls.update();
		if (t < 1) requestAnimationFrame(step);
	}
	requestAnimationFrame(step);
}

/**
 * Smoothly pan/zoom the editor camera to frame an object (F key).
 * @param {string=} uuid - defaults to the selected object
 */
export function focusObject(uuid) {
	if (get(specatorMode) || get(isVRMode)) return;
	// 173: in mesh-edit, F frames the selected face/vertex; fall back to the object
	if (!uuid) {
		const editFocus = faceEditNow()?.focusTargetFace() || focusTargetVertex();
		if (editFocus) {
			/** @type {any} */
			const camera = get(globalCamera);
			/** @type {any} */
			const controls = get(orbitControls);
			if (!camera || !controls) return;
			const fov = THREE.MathUtils.degToRad(camera.fov);
			const distance = THREE.MathUtils.clamp((editFocus.radius / Math.tan(fov / 2)) * 1.2, 0.5, 200);
			const direction = camera.position.clone().sub(controls.target).normalize();
			const editEnd = editFocus.center.clone().add(direction.multiplyScalar(distance));
			flyTo(editEnd, editFocus.center.clone());
			noteFrame(editEnd.toArray(), editFocus.center.toArray());
			return;
		}
	}
	const group = get(objectsGroup);
	// a multi-selection frames the union of every member's bounds
	const targets = uuid ? [uuid] : selectionUuids();
	const objects = targets
		.map((entry) => group?.getObjectByProperty('uuid', entry))
		.filter(Boolean);
	if (!objects.length) {
		showToast('Nothing selected to focus on');
		return;
	}
	/** @type {any} */
	const camera = get(globalCamera);
	/** @type {any} */
	const controls = get(orbitControls);
	if (!camera || !controls) return;

	const box = new THREE.Box3();
	objects.forEach((object) => box.expandByObject(object));
	const center = box.getCenter(new THREE.Vector3());
	const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 0.5);
	const fov = THREE.MathUtils.degToRad(camera.fov);
	const distance = THREE.MathUtils.clamp((radius / Math.tan(fov / 2)) * 1.2, 1, 200);

	// keep the current view direction: pan the target, dolly to framing distance
	const direction = camera.position.clone().sub(controls.target).normalize();
	const endPosition = center.clone().add(direction.multiplyScalar(distance));
	flyTo(endPosition, center);
	noteFrame(endPosition.toArray(), center.toArray());
}

// ---- Phase 85: selection extras --------------------------------------------

/**
 * Ctrl+A — select every unlocked TOP-LEVEL object. Top-level because that is what
 * a selection means everywhere else in this app (the gizmo, the multi-pivot and
 * the Inspector all act on whole objects); a group is one member, not its children.
 * Peer-locked objects are skipped by `applySelectionSet` itself, so a locked
 * object simply never joins the set.
 * @returns {number} how many were selected
 */
export function selectAllObjects() {
	const group = get(objectsGroup);
	const uuids = (group?.children ?? [])
		.filter((/** @type {any} */ child) => child?.uuid && child.visible !== false)
		.map((/** @type {any} */ child) => child.uuid);
	applySelectionSet(uuids);
	if (!uuids.length) showToast('Nothing in the scene to select');
	return get(selectedObjects).length;
}

/** Select every object sharing the given object's kind — the geometry type for a
 * mesh ('BoxGeometry'), otherwise the object type ('PointLight', 'Group').
 * @param {string} uuid @returns {number} how many were selected */
export function selectSameType(uuid) {
	const group = get(objectsGroup);
	const source = group?.getObjectByProperty('uuid', uuid);
	if (!source) return 0;
	const kindOf = (/** @type {any} */ object) =>
		object?.isMesh ? (object.geometry?.type ?? 'Mesh') : object?.type;
	const kind = kindOf(source);
	const uuids = (group?.children ?? [])
		.filter((/** @type {any} */ child) => kindOf(child) === kind)
		.map((/** @type {any} */ child) => child.uuid);
	applySelectionSet(uuids);
	showToast(uuids.length + ' × ' + kind);
	return uuids.length;
}

// ISOLATION is LOCAL and reversible: it hides the other top-level objects rather
// than fading them. Fading would mean writing `transparent`/`opacity` onto
// materials that are frequently SHARED between objects (and re-uploading a render
// program), so a restore could not be exact — while `visible` is per object, is
// never serialized by a peer message, and puts back exactly what was there.
// The snapshot remembers each object's OWN visibility, so restoring never reveals
// something the user had deliberately hidden.
/** @type {Map<string, boolean>|null} */
let isolationSnapshot = null;
/** the objects THIS isolation hid (fix-autosave-stamp-2: what the park hook shows for a save)
 * @type {Set<any>} */
const isolationHidden = new Set();

// fix-autosave-stamp-2: ISOLATION NEVER REACHES A SAVE. It is a view of this screen, but `visible`
// is saved: a session save during it wrote the other objects hidden, and autosave's GLTF (which
// exports visible objects only) left them out of the recovery snapshot altogether. A park hook
// (golden rule 10's ritual) shows them for the moment a serialiser reads the scene.
registerParkHook(() => {
	const shown = [...isolationHidden].filter((o) => o.visible === false);
	if (!shown.length) return null;
	for (const o of shown) o.visible = true;
	return () => {
		for (const o of shown) if (isolationHidden.has(o)) o.visible = false;
	};
});

/** Is something isolated right now? */
export function isIsolated() {
	return !!isolationSnapshot;
}

/** Frame `uuids` and hide every other top-level object until `clearIsolation`.
 * @param {string[]} uuids @returns {number} how many objects were hidden */
export function isolateObjects(uuids) {
	const group = get(objectsGroup);
	if (!group) return 0;
	clearIsolation(); // never nest — the second isolate would snapshot hidden ones
	const keep = new Set(uuids);
	/** @type {Map<string, boolean>} */
	const snapshot = new Map();
	let hidden = 0;
	for (const child of group.children) {
		snapshot.set(child.uuid, child.visible !== false);
		if (!keep.has(child.uuid) && child.visible !== false) {
			child.visible = false;
			isolationHidden.add(child);
			hidden++;
		}
	}
	isolationSnapshot = snapshot;
	pokeScene();
	if (hidden) showToast('Isolated. Press Esc to bring the scene back');
	return hidden;
}

/** Undo an isolation, restoring each object's own visibility. Safe to call when
 * nothing is isolated. @returns {boolean} whether anything was restored */
export function clearIsolation() {
	if (!isolationSnapshot) return false;
	const group = get(objectsGroup);
	for (const [uuid, visible] of isolationSnapshot) {
		const object = group?.getObjectByProperty('uuid', uuid);
		// only put back what WE hid: an object the user hid meanwhile stays hidden
		if (object && visible && object.visible === false) object.visible = true;
	}
	isolationSnapshot = null;
	isolationHidden.clear();
	pokeScene();
	return true;
}

/**
 * roadmap 112 — THE ONE WRITE PATH OF A START MARK (`userData.spawnPoint`): props history + replication + a poke,
 * the setOriginFor shape. `mark`: true | {team?: 1..8, order?: number} makes the object a start point (saved as
 * `true` while it says nothing more, which every older build reads); null / false removes the mark.
 * @param {string} uuid @param {any} mark @returns {true | {team?: number, order?: number} | null | undefined} what
 *   the object carries now (undefined = no such object)
 */
export function setStartMark(uuid, mark) {
	/** @type {any} */
	const object = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	if (!object) return undefined;
	const before = object.userData.spawnPoint ?? null;
	const next = startMarkValue(mark) ?? null;
	if (sameJson(before, next)) return next;
	if (next) object.userData.spawnPoint = next;
	else delete object.userData.spawnPoint;
	recordEntry({ kind: 'props', uuid, before: { spawnPoint: before }, after: { spawnPoint: next } });
	/** @type {any} */
	const peer = get(peers);
	peer?.send({ type: 'objectparams', parameter: 'spawnPoint', uuid, spawnPoint: next });
	pokeScene();
	return next;
}
