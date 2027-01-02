// VR controls — Edit / Interact in a headset: session start, the mode toggle + wrist label, spawn on entry.
// 34 R4 (A5): one concern of src/lib/vr/vrControls.js, which re-exports the public names unchanged.
import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalScene, editorMode, worldRig, objectsGroup, selectedObject, isVRMode, vrPlaying } from '../../stores/sceneStore';
import { resolvePlaySettings, playPublishers } from '../playSettings';
import { hudDocs, isGameHud } from '../hudDocs';
import { setEditorMode, toggleEditorMode } from '../objectActions';
import { S } from './state.js';
import { vrUiStandsDown } from './vrUiGate.js';
import { renderer } from './core.js';
import { grabs, syncGrabbedHand, endGrab, emptyAirSqueeze, resetWorldRig } from './grip.js';
import { endWorldSnap } from './worldSnap.js';
import { hapticPulse } from './haptics.js';
import { controllerIndexFor } from './input.js';
import { isTrackedHand } from './handInput.js';
import { eyesOf, facingEyes } from './handMenuPose.js';
import { noteXRBaseSpace, viewerNow, spawnPlayer, standAt } from './locomotion.js';
import { editStart, isPlaceAround } from './editStart.js';
import { ROOM_GROUP_NAME } from './roomName.js';
import { SCENERY_EXTENT } from './vrGrip.js';
import { roomAlignment } from '../colocation.js';
import { usesSharedRoom } from '../xrEntry.js';
import { handOf, bindingOf, bindingLabel, controlName } from './bindings.js';
import { arTableActive } from '../arTableState.js';
// 60 Q1: Play here in a headset — the same spawn rule and override the desktop press uses
import { currentSpawn, playHereSpawnFrom, headingOf, setPlayHereSpawn } from '../playSpawn';
import { surfaceBelow, playingHere } from '../playHere';
import { meshFloorBelow } from '../playHereCore';
import { setPlayFloorProbe } from '../charController';
import { ensureBoundsTrees } from '../bvhPicking';
import { locomotionPolicy } from '../locomotionPolicy';
import { sceneStillComing, simOnPlay } from '../playMode';
import { showHeadsetToast } from './agentComfort.js';

// ---- 30b P4: ENTER INTERACT, SWITCH IN VR, SPAWN ------------------------------------------
// Contract C1: pressing Play in VR on a GAME enters Interact; the left Y button toggles
// Edit <-> Interact in the headset (a haptic tick + a label on that wrist says which); and
// entering Interact puts the world back to 1:1 and the player on the game's spawn.

/** Is this scene a game? A HUD screen bound to a game state (the GameChip rule), a spawn,
 * or a module publishing the play contract (a dungeon). */
export function sceneIsGame() {
	const scene = get(globalScene);
	if (isGameHud(get(hudDocs))) return true;
	if (resolvePlaySettings(scene).spawn) return true;
	return playPublishers(scene).length > 0;
}

/** which hand owns the mode button: the LEFT (Y), unless the radial menu lives there — 36 (plan 55): the
 * mode binding says (it follows a menu-hand move, so the old rule still holds by default) */
export function modeHand() {
	return handOf('mode');
}

/** Scene's onsessionstart (after the base space is live). */
export function onVRSessionStart() {
	followPlaying();
	noteXRBaseSpace();
	// A session cannot wait for the scene (it is granted only inside its press), so what Play DECIDES waits: is this a
	// game, where is its spawn, does it want physics. Asked of half a scene (a guest who came in early) each answered no
	// and was never asked again. A mode the person picked meanwhile stays.
	const session = renderer?.xr?.getSession?.();
	const was = get(editorMode);
	const begin = () => {
		simOnPlay();
		if (get(editorMode) === was) beginVRPlay();
	};
	updateModeLabel();
	if (!sceneStillComing()) return begin();
	const at = Date.now();
	let said = false;
	const timer = setInterval(() => {
		const on = !!session && renderer?.xr?.getSession?.() === session;
		if (on && sceneStillComing(Date.now() - at)) {
			if (!said && Date.now() - at > 300) showHeadsetToast('The scene is still arriving. A game starts when it is here.', 4000), (said = true);
			return;
		}
		clearInterval(timer);
		if (on) begin();
	}, 100);
}

function beginVRPlay() {
	// a game is played, not edited: Play in VR lands in Interact (the stores follow below)
	if (sceneIsGame() && get(editorMode) !== 'interact') setEditorMode('interact');
	else if (get(editorMode) === 'interact') enterInteractVR();
	else editStartPending = startsInFront();
	updateModeLabel();
}

// ---- WHO PLAYS ------------------------------------------------------------------------------------
// Interact in a headset is Play (On Play start / stop, a fresh run, what the others are told), as on a screen. It counts
// from when the scene is in: a guest's first moments would start the round on half a scene. Edit or the session's end
// stops it; the headset taken off or the system menu does not (the session goes on).
/** the session the wait below counts from @type {any} */
let playSession = null;
let playSessionAt = 0;
/** @type {any} */
let playTimer = null;

function followPlaying() {
	clearTimeout(playTimer);
	const session = renderer?.xr?.getSession?.() ?? null;
	if (session !== playSession) {
		playSession = session;
		playSessionAt = Date.now();
	}
	// an AR table's Interact looks at a placed scene: its own Play button plays
	if (!session || !get(isVRMode) || get(editorMode) !== 'interact' || arTableActive()) return vrPlaying.set(false);
	if (get(vrPlaying)) return;
	if (sceneStillComing(Date.now() - playSessionAt)) playTimer = setTimeout(followPlaying, 100);
	else vrPlaying.set(true);
}

/** Interact starts at 1:1, on the spawn, with no editor gesture half-done. */
function enterInteractVR() {
	S.worldGrab = null;
	endWorldSnap(); // 37 R10: the readout goes with the gesture
	S.worldPan = null;
	emptyAirSqueeze[0] = emptyAirSqueeze[1] = false;
	for (let i = 0; i < grabs.length; i++) {
		const held = grabs[i];
		if (!held || held.interact) continue;
		grabs[i] = null;
		endGrab(held.object, held.before);
	}
	syncGrabbedHand();
	resetWorldRig();
	// at sessionstart no XR frame exists yet (so no viewer pose to move FROM): the spawn
	// waits for the first frame that has one (updateVRControls)
	spawnPending = true;
	if (viewerNow()) {
		spawnPending = false;
		spawnPlayer();
	}
}

/** The button: flip the mode, tick the hand, flash the label. @returns {'edit'|'interact'} */
export function toggleVRMode() {
	const next = toggleEditorMode();
	hapticPulse(0.35, 40, /** @type {any} */ (modeHand()), true);
	modeLabelFlashUntil = Date.now() + 500;
	updateModeLabel();
	return next;
}

// EDIT STARTS IN FRONT OF THE OBJECT (editStart.js): a new object lands at the origin, where the session starts.
let editStartPending = false;

/** not where the real room decides: passthrough and the AR table, or a device that shares a room */
function startsInFront() {
	const blend = renderer?.xr?.getSession?.()?.environmentBlendMode;
	return !(blend && blend !== 'opaque') && !arTableActive() && !get(roomAlignment) && !usesSharedRoom();
}

/** walls on most sides, none within a metre (a solid seen from inside shows nothing) @param {THREE.Raycaster} ray @param {THREE.Vector3} head @param {any} object */
function isRoomAround(ray, head, object) {
	let walls = 0;
	ray.far = Infinity;
	for (let i = 0; i < 8; i++) {
		ray.set(head, new THREE.Vector3(Math.sin((i * Math.PI) / 4), 0, Math.cos((i * Math.PI) / 4)));
		const hit = ray.intersectObject(object, true)[0];
		if (hit && hit.distance > 1) walls++;
	}
	return walls >= 6;
}

/** the first headset frame waits for this: after so long the best spot so far is taken */
const START_MS = 20;
/** the last start, for the suites and the timing @type {{ms: number, search: number, moved: boolean} | null} */
let lastStart = null;
export const editStartDebug = () => lastStart;

/** inside a frame @returns {boolean} whether the person was moved */
function startInFront() {
	/** @type {any} */
	const group = get(objectsGroup);
	const viewer = viewerNow();
	if (!group?.children.length || !viewer) return false;
	const began = performance.now();
	group.updateWorldMatrix(true, true);
	const head = new THREE.Vector3(viewer.head.x, viewer.head.y, viewer.head.z);
	const ray = new THREE.Raycaster();
	/** @type {any} */
	const selected = get(selectedObject);
	/** @param {THREE.Box3} box */
	const plain = (box) => ({ min: box.min.toArray(), max: box.max.toArray() });
	/** @type {{min: number[], max: number[]}[]} */
	const objects = [];
	/** @type {any[]} */
	const scenery = [];
	/** big things that are not a floor @type {{box: THREE.Box3, child: any}[]} */
	const big = [];
	/** the selected object's place in `objects`, and itself when it is a part of a big group */
	let focus = -1;
	/** @type {any} */
	let part = null;
	for (const child of group.children) {
		if (!child.visible) continue;
		const box = new THREE.Box3().setFromObject(child);
		if (box.isEmpty() || ![...box.min.toArray(), ...box.max.toArray()].every(Number.isFinite)) continue;
		// in the scan of one's own room the real room decides
		if (child.name === ROOM_GROUP_NAME && box.containsPoint(head)) return false;
		const size = box.getSize(new THREE.Vector3());
		const mine = selected?.uuid ? child.getObjectByProperty('uuid', selected.uuid) : null;
		if (Math.max(size.x, size.y, size.z) < SCENERY_EXTENT) {
			if (mine) focus = objects.length;
			objects.push(plain(box));
			continue;
		}
		scenery.push(child);
		if (size.y > 0.5) big.push({ box, child });
		if (!mine || mine === child) continue;
		const own = new THREE.Box3().setFromObject(mine);
		if (own.isEmpty()) continue;
		part = mine;
		focus = objects.length;
		objects.push(plain(own));
	}
	// a big thing counts when it is selected, or when there is nothing smaller: a car is stood in front of; the hills, a street saved as
	// one group or a room a person stands in stay as they are
	const alone = !objects.length;
	for (const { box, child } of big) {
		if (!alone && child !== selected) continue;
		if (isPlaceAround(plain(box), head.x, head.z)) continue;
		if (box.containsPoint(head) && isRoomAround(ray, head, child)) continue;
		if (child === selected) focus = objects.length;
		objects.push(plain(box));
		scenery.splice(scenery.indexOf(child), 1);
	}
	const from = performance.now();
	const spot = editStart({
		objects,
		eye: viewer.headHeight,
		focus,
		outOfTime: () => performance.now() - from > START_MS,
		floorAt: (x, z, fromY) => meshFloorBelow({ children: scenery }, x, fromY, z),
		wallBetween: (a, b) => {
			const start = new THREE.Vector3().fromArray(a);
			const way = new THREE.Vector3().fromArray(b).sub(start);
			ray.far = way.length();
			ray.set(start, way.normalize());
			return ray.intersectObjects(scenery, true).some((hit) => /** @type {any} */ (hit.object).isMesh && !part?.getObjectById(hit.object.id));
		}
	});
	const moved = !!spot && standAt(spot);
	lastStart = { ms: performance.now() - began, search: performance.now() - from, moved };
	return moved;
}

let spawnPending = false;
/** a spawn owed since enterInteractVR, paid on the first frame with a viewer pose */
export function payPendingSpawn() {
	if (editStartPending && viewerNow()) {
		editStartPending = false;
		if (get(editorMode) !== 'interact') startInFront();
	}
	if (!spawnPending || !viewerNow()) return;
	spawnPending = false;
	spawnPlayer();
}

// ---- 60 Q1: PLAY HERE IN A HEADSET --------------------------------------------------------------
// The radial's Tools ▸ Play here: Interact (the headset's Play) starting where you stand, not on the
// game's spawn — the feet on the surface under your head, facing where you look — and the next
// switch back to Edit puts you (and the world grab you had) back exactly where you were. A viewer
// pose exists only inside the session's frame callback, so the press is PAID on the next frame
// (frame.js, beside payPendingSpawn) — the recenter rule.
let playHerePending = false;
/** @type {{space: any, rig: {p: number[], q: number[], s: number[]} | null} | null} */
let playHereSaved = null;

/** a VR Play here round's floor probe (charController.setPlayFloorProbe): the top of the first mesh under a point
 * @param {number} x @param {number} z @param {number} fromY @returns {number | null} */
function vrRoundFloor(x, z, fromY) {
	return meshFloorBelow(get(objectsGroup), x, fromY, z);
}

/** the radial's press @returns {boolean} whether a Play here was queued */
export function requestVRPlayHere() {
	if (!renderer?.xr?.getSession?.() || get(editorMode) === 'interact') return false;
	playHerePending = true;
	return true;
}

/** a Play here owed since the press, paid on the first frame with a viewer pose */
export function payPendingPlayHere() {
	if (!playHerePending) return;
	const viewer = viewerNow();
	if (!viewer) return;
	playHerePending = false;
	if (get(editorMode) === 'interact') return;
	/** @type {any} */
	const rig = get(worldRig);
	playHereSaved = {
		space: renderer.xr.getReferenceSpace(),
		rig: rig ? { p: rig.position.toArray(), q: rig.quaternion.toArray(), s: rig.scale.toArray() } : null
	};
	// where the head is in the CONTENT frame: Interact resets the world grab to 1:1, so the
	// content point under you is where you will stand
	const head = new THREE.Vector3(viewer.head.x, viewer.head.y, viewer.head.z);
	let yaw = viewer.yaw;
	if (rig) {
		rig.updateMatrixWorld(true);
		rig.worldToLocal(head);
		yaw -= headingOf(rig.quaternion);
	}
	resetWorldRig();
	const spawn = playHereSpawnFrom({ eye: head.toArray(), yaw }, surfaceBelow, currentSpawn(), viewer.headHeight);
	setPlayHereSpawn(spawn);
	// play-here-vr-surface (owner ruling 5 Dec): the surface you picked (and any mesh under you) is the walker's ground
	// for the round while no world runs, as the desktop round's probe (playHere.js); the world is at 1:1 now, so the
	// probe and the walker's feet are both content-frame numbers. A flying scene keeps its ordinary floor.
	if (spawn.source === 'surface' && !locomotionPolicy('interact', resolvePlaySettings(get(globalScene)).locomotion).fly) {
		/** @type {any} */
		const group = get(objectsGroup);
		if (group?.children?.length) ensureBoundsTrees(group);
		setPlayFloorProbe(vrRoundFloor, spawn.position[1]);
	}
	playingHere.set(true);
	// → the editorMode subscription → enterInteractVR → spawnPlayer, which reads the override
	setEditorMode('interact');
}

/** back to Edit (or the session ended): the override goes, and the view you left comes back */
function endVRPlayHere(/** @type {boolean} */ restore) {
	playHerePending = false;
	const was = playHereSaved;
	playHereSaved = null;
	if (!was) return;
	setPlayHereSpawn(null);
	setPlayFloorProbe(null);
	playingHere.set(false);
	if (!restore) return;
	try {
		if (was.space) renderer.xr.setReferenceSpace(was.space);
	} catch {
		/* a space from an ended session — nothing to go back to */
	}
	/** @type {any} */
	const rig = get(worldRig);
	if (rig && was.rig) {
		rig.position.fromArray(was.rig.p);
		rig.quaternion.fromArray(was.rig.q);
		rig.scale.fromArray(was.rig.s);
		rig.updateMatrixWorld(true);
	}
}

/** test/debug view */
export function vrPlayHereDebug() {
	return { pending: playHerePending, saved: !!playHereSaved };
}

/** @type {any} */ let modeLabel = null;
/** @type {any} */ let modeLabelCanvas = null;
let modeLabelText = '';
let modeLabelKey = '';
let modeLabelFlashUntil = 0;

function ensureModeLabel() {
	if (modeLabel || typeof document === 'undefined') return modeLabel;
	modeLabelCanvas = document.createElement('canvas');
	modeLabelCanvas.width = 256;
	modeLabelCanvas.height = 80;
	const texture = new THREE.CanvasTexture(modeLabelCanvas);
	texture.colorSpace = THREE.SRGBColorSpace;
	modeLabel = new THREE.Mesh(
		new THREE.PlaneGeometry(0.075, 0.0234),
		new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: true })
	);
	modeLabel.name = 'vr-mode-label';
	// on the back of the controller, tilted up toward the eyes (the wrist you glance at)
	modeLabel.position.set(0, 0.03, 0.07);
	modeLabel.rotation.set(-1.0, 0, 0);
	modeLabel.renderOrder = 996;
	return modeLabel;
}

/** redraw the label when the mode changes; re-parent it onto the mode hand's controller */
export function updateModeLabel() {
	const label = ensureModeLabel();
	if (!label || !renderer) return;
	// fix-film: no wrist label while Film is open (it would be filmed / drawn on the phone's AR view)
	const presenting = !!renderer.xr.getSession?.() && !vrUiStandsDown();
	const index = presenting ? controllerIndexFor(modeHand()) : -1;
	label.visible = index >= 0;
	if (index < 0) return;
	const controller = renderer.xr.getController(index);
	if (label.parent !== controller) controller.add(label);
	const bare = isTrackedHand(index);
	if (bare) {
		// a hand's roll is anything: over the hand, upright, to the eyes (handMenuPose.js)
		const at = controller.getWorldPosition(new THREE.Vector3());
		at.y += 0.06;
		label.quaternion.copy(controller.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(facingEyes(at, eyesOf(renderer))));
		label.position.copy(controller.worldToLocal(at));
	} else {
		label.position.set(0, 0.03, 0.07);
		label.rotation.set(-1.0, 0, 0);
	}
	const interact = get(editorMode) === 'interact';
	const text = interact ? 'INTERACT' : 'EDIT';
	label.scale.setScalar(Date.now() < modeLabelFlashUntil ? 1.35 : 1);
	// 36: the corner letter is the mode BINDING's, so a remap redraws the label too
	const key = text + '|' + (bare ? '' : bindingLabel('mode'));
	if (key === modeLabelKey) return;
	modeLabelKey = key;
	modeLabelText = text;
	const ctx = modeLabelCanvas.getContext('2d');
	if (!ctx) return;
	ctx.clearRect(0, 0, 256, 80);
	ctx.fillStyle = interact ? 'rgba(20, 110, 90, 0.9)' : 'rgba(150, 95, 10, 0.9)';
	ctx.beginPath();
	ctx.roundRect?.(4, 4, 248, 72, 18);
	if (!ctx.roundRect) ctx.rect(4, 4, 248, 72);
	ctx.fill();
	ctx.fillStyle = '#ffffff';
	ctx.font = 'bold 34px sans-serif';
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText(text, bare ? 128 : 112, 42);
	ctx.font = 'bold 22px sans-serif';
	ctx.fillStyle = 'rgba(255,255,255,0.75)';
	const mb = bindingOf('mode');
	if (!bare) ctx.fillText(mb.control === 'stickClick' ? '◉' : controlName(mb.hand, mb.control), 228, 42);
	label.material.map.needsUpdate = true;
}

/** test/debug view of the label */
export function vrModeLabelDebug() {
	return {
		text: modeLabelText,
		visible: !!modeLabel?.visible,
		hand: modeLabel?.parent?.userData?.handedness ?? null,
		flashing: Date.now() < modeLabelFlashUntil
	};
}

// THE LAST STATEMENT IN THE FILE on purpose: a module-level subscribe runs its callback
// synchronously at evaluation, so every `let` it reaches must already be declared (the
// TDZ rule that took the whole app down twice). Entering Interact in a live session resets
// the world and spawns; either way the label follows.
let lastEditorMode = get(editorMode);
editorMode.subscribe((mode) => {
	if (mode === lastEditorMode) return;
	lastEditorMode = mode;
	followPlaying();
	if (!renderer?.xr?.getSession?.()) return endVRPlayHere(false);
	// 50 R1: an AR table's Interact is a player's view of a placed scene — no 1:1 reset, no spawn
	if (arTableActive()) return;
	if (mode === 'interact') enterInteractVR();
	else endVRPlayHere(true); // 60 Q1
	updateModeLabel();
});
isVRMode.subscribe(followPlaying); // the session's end
