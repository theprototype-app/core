import * as THREE from 'three';
import { writable, get } from 'svelte/store';
import { isLocked, isVRMode, playPointerFree, objectsGroup, globalScene, lockedObjects, pokeScene, editorMode } from '../stores/sceneStore';
import { peers } from '../stores/appStore';
import { titleScreen } from './gameMenus';
import { sceneHits } from './scenePick';
import { topLevelObjectOf } from './objectActions';
import { canEditObject, warnViewerReadOnly } from './objectPermissions';
import {
	holdBody,
	releaseBody,
	listPhysicsObjects,
	simulating,
	remoteSimulating,
	isInitiator
} from './physics';
import { suspendAnimation, resumeAnimation, fireObjectClick, fireObjectGrab, kinematicGrab } from './flowRuntime';
// 85 I1: Grabbables carried with no simulation, and their glide home (a leaf)
import { grabRule, startGlide, cancelGlide, stepGlides, homeFor } from './grabReturn.js';
import { velocityFromSamples, cursorThrow } from './throwVelocity';
import { resolvePlaySettings } from './playSettings';
import { pickStack, primaryIndex, gameRayEntry } from './selectThrough';
import { gamePass } from './pickPass'; // 36 F22: a game's rays skip water + triggers
import { nameOf } from './lockControl';
import { moduleInteractiveGroups, fireClickMiss, runClickHandlers } from './moduleSDK';
import { modulePointerDown, modulePointerMove, modulePointerUp, modulePointerWanted, modulePointerOwned } from './modulePointer.js';
// 30 P3: where play mode aims — the crosshair under a lock, the cursor in a free-cursor game
import { playAimNdc, playCursorFree } from './playCursor';
// 31-towers P1: grab reach, measured from the player's body
import { withinReach, carryLimit } from './playReach';
import { charControl } from './charController';
import { pointGrabAllowed } from './pointGrab'; // 31 (Stars Room S2): pointing may be switched off
import { kitCheckGrab } from './kit/runtime.js'; // 34 R2: the kit's grab question (reach + vetoes)

// 21-B B3: play mode becomes INTERACT mode — a crosshair grab at distance,
// scroll to push and pull, and a release that throws with the velocity you
// actually moved the object at.
//
// This is a NEW leaf rather than a lift of Scene.svelte's pick, and the
// `$isLocked` bails there stay exactly as they are:
//
//  - the editor's select branch is explicitly a SHORT STATIONARY CLICK (it
//    returns on moved > 5px or elapsed > 400ms) — the precise gesture a grab
//    discards. There is nothing in it to reuse.
//  - those same bails guard draw, sculpt, marquee, the snap-anchor pick, the
//    mesh-pivot pick and the vertex/face handle picks. Lifting isLocked would
//    put six editor modes onto the play-mode input path.
//  - play mode's ray is NDC (0,0) EVERY FRAME, not event.clientX/Y: under
//    pointer lock the cursor is pinned to the centre and the gizmo hover guard
//    does not even mean anything.
//
// The hold is a SMOOTHED KINEMATIC TARGET, not a rigid follow and not a rapier
// joint. The existing pipeline is already the other half of that spring:
// kinematicTargetOf turns the object transform into a body pose and step()
// SLERPs it across the substeps, so rapier derives a continuous velocity from
// it. Smoothing the TARGET therefore costs no new rapier surface and gives the
// heavy-crate-lags-the-cursor feel for free, mass-aware. A rigid follow would
// make the derived velocity a raw derivative of mouse motion, so one fast flick
// produces a single-frame spike that the 20 m/s clamp truncates arbitrarily —
// i.e. how hard you throw stops correlating with how hard you flicked.

const REACH = 6; // m: how far the crosshair can start a grab
const CARRY_DEFAULT = 2.5; // m
const CARRY_MIN = 0.8;
import { perfMark } from './perf/perfMarks.js';
import { setHover } from './hoverState.js'; // 85 I2: the crosshair is a hover pointer
import { tickSit } from './sitSpot.js'; // 85 I3: hold the seat while seated (and load the Sit Spot)
const CARRY_MAX = 6;
const CARRY_STEP = 0.25;
const SPRING_K = 14; // 1/s, scaled by 1/sqrt(mass) and clamped
const SPRING_K_MIN = 4;
const SPRING_K_MAX = 20;
const TAP_MS = 400; // matches the editor's own short-click window (raycastSelect)
const MOVE_HZ = 20; // carry broadcasts (the car module's cadence; the floor is
// 8 Hz, because EXTERNAL_HOLD_MS is 250)

/** the eye above the feet when no Character Controller says otherwise (a standing person) */
const BODY_EYE_HEIGHT = 1.7;

/** what the reticle renders from: aim + carry state, LOCAL and never on the wire.
 * 31-towers P1: 'toofar' = the crosshair is on something you could carry, beyond the scene's
 * `play.reach` from your body. */
/** @typedef {{mode: 'off'|'idle'|'aiming'|'toofar'|'carrying', distance: number, uuid: string|null,
 *   blocked: string|null, reason?: string|null}} PlayInteractState
 * `reason` (34 R2): why a 'toofar' grab is refused — the reach, or a game's kit.rules veto */
/** @type {import('svelte/store').Writable<PlayInteractState>} */
export const playInteractState = writable({
	mode: 'off',
	distance: CARRY_DEFAULT,
	uuid: null,
	blocked: null,
	reason: null
});

const raycaster = new THREE.Raycaster();
const centre = new THREE.Vector2(0, 0);
const camPos = new THREE.Vector3();
const camDir = new THREE.Vector3();
const targetPos = new THREE.Vector3();
const yawQuat = new THREE.Quaternion();
const desiredQuat = new THREE.Quaternion();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');

/** `cursor`: 30 P1 — the carry follows the editor's CURSOR ray (Interact), not the
 * crosshair. Everything else about the hold is the play-mode hold, unforked.
 * `depth` + `offset`: 41 G4 — where on the object it was taken (see cursorGrabStart).
 * @type {{object: any, relQuat: THREE.Quaternion, mass: number, held: boolean,
 *   samples: {t: number, pos: THREE.Vector3, quat: THREE.Quaternion}[], lastSent: number,
 *   cursor?: boolean, depth?: number, offset?: THREE.Vector3,
 *   kin?: {rule: ReturnType<typeof grabRule>, home: {pos: number[], quat: number[]}}|null}|null} */
let grab = null;
/** 30 P1: the cursor's NDC while an Interact carry runs (fed by Scene's pointermove) */
const cursorNdc = new THREE.Vector2();
let carryDistance = CARRY_DEFAULT;
/** @type {{t: number, uuid: string|null, hit: any}|null} */ let press = null;
let started = false;
/** @type {((object: any) => boolean)|null} */ let moduleHitTest = null;
/** @type {any} */ let activeCamera = null;
/** why the last pointerup ended the way it did (debug hook only) */
let lastUp = 'none';

/** the scene's effective interaction mode right now */
function interactionMode() {
	if (!get(isLocked) || get(isVRMode)) return 'off';
	// 21-E3: the MENU SUBSTATE - pointer free, mouse on the HUD. isLocked stays true
	// there by design, so this needs its own check: a live grab cancels through the
	// existing 'off' discipline (zero-velocity release) and taps/wheel cascade off.
	if (get(playPointerFree)) return 'off';
	return resolvePlaySettings(get(globalScene)).interaction;
}

function simRunning() {
	return !!get(simulating) || !!get(remoteSimulating);
}

/** 31-towers P1: the scene's grab reach (metres from the body), or null for no limit */
function playReach() {
	return resolvePlaySettings(get(globalScene)).reach;
}

/** the eye above the feet: the Character Controller's own, else a standing person */
function eyeHeightNow() {
	const h = Number(get(charControl)?.eyeHeight);
	return Number.isFinite(h) && h > 0 ? h : BODY_EYE_HEIGHT;
}

/** May the player whose eye is `camera` take hold of `target` at `point`? 34 R2: the kit's ONE
 * grab question (kit.rules.checkGrab) — the reach (the kit's, else the scene's `play.reach`) and
 * then every veto a game registered. `silent` = the per-frame hover read, which must not emit
 * the kit's `refused` event (the press asks without it).
 * @param {any} point @param {any} camera @param {any} [target] @param {boolean} [silent]
 * @returns {{ok: boolean, reason?: string}} */
function inReach(point, camera, target = null, silent = false) {
	if (!point) return { ok: true };
	const reach = playReach();
	const eye = camera.getWorldPosition(new THREE.Vector3());
	const feetY = eye.y - eyeHeightNow();
	const verdict = kitCheckGrab({ point, eye, feetY, reach, uuid: target?.uuid, name: target?.name, hand: 'desktop', silent });
	// the kit is always present in the app; withinReach is the fallback a stripped build keeps
	return verdict ?? { ok: reach == null || withinReach(point, eye, feetY, reach) };
}

/** the refusals the reach made (debug hook only) */
let reachRefusals = 0;

/** uuids that get a DYNAMIC body at sim start — scenery and static level
 * geometry can never be dragged, which is what makes 'grab' safe as a default */
function dynamicUuids() {
	/** @type {Set<string>} */
	const set = new Set();
	for (const row of listPhysicsObjects()) if (row.mode === 'dynamic') set.add(row.uuid);
	return set;
}

/** @param {any} camera */
function aimFrom(camera) {
	camera.getWorldPosition(camPos);
	// 30 P3: the aim is the crosshair (NDC 0,0) under a lock and the CURSOR in a
	// free-cursor game; `camDir` then follows the ray rather than the view axis, which is
	// what makes a carried object follow the cursor
	const aim = playAimNdc();
	centre.set(aim.x, aim.y);
	raycaster.setFromCamera(centre, camera);
	camDir.copy(raycaster.ray.direction);
	return sceneHits(raycaster, {}); // no tinyProxies: a proxy carries no `face`
	// and is a SELECTION affordance — grabbing an invisible speck is not a feature
}

/** module scene-root content is picked for TAPS ONLY, never grabs: it lives
 * outside objectsGroup, has no physics body, and moving it would not replicate.
 * @returns {boolean} whether a module consumed the tap */
function moduleTap() {
	const scene = get(globalScene);
	if (!scene || !moduleHitTest) return false;
	for (const name of moduleInteractiveGroups) {
		const root = scene.getObjectByName(name);
		if (!root) continue;
		const hits = raycaster.intersectObject(root, true);
		if (hits.length > 0 && moduleHitTest(hits[0].object)) return true;
		// 92-correct row 2: a kit entity's tap reaches its template's On Click (see interactClick)
		const entity = hits.length > 0 ? kitEntityOf(hits[0].object) : null;
		if (entity && fireObjectClick(entity) > 0) return true;
	}
	return false;
}

// --- 30 P1: INTERACT, the editor's play-style mode ----------------------------------
// The editor's second click mode borrows play's hands without play's lock: the cursor
// aims (not the crosshair), a press on a dynamic body while a sim runs CARRIES it with the
// exact hold above, and a short click is play's TAP — module groups, module handlers
// registered for 'interact', On Click nodes, the miss. Scene owns the canvas events and
// calls in here, because the editor's own gestures (sessions, pings, pins) sit in front.

/** Is the editor in INTERACT right now (outside play and VR)? */
export function editorInteractActive() {
	return get(editorMode) === 'interact' && get(isLocked) !== true && !get(isVRMode);
}

const camFwd = new THREE.Vector3();

/**
 * A press in Interact. Starts a cursor carry when the ray's first hit is a dynamic body
 * of a running sim that nobody else holds; returns whether it did (Scene then stands the
 * camera controls down for the gesture, or lets the press orbit as usual).
 *
 * 41 G4: the object is taken AT THE HIT POINT. It moves on a camera-facing plane through
 * that point (the same depth along the view axis, near or far) and keeps the offset from
 * the point to its origin, so it follows the cursor or finger RELATIVE to where it was —
 * it used to put its ORIGIN on the ray at its centre's distance clamped to 0.8-6 m, which
 * jumped a large or near object (and anything it touched) the moment it was taken.
 * @param {any} ray a THREE.Raycaster aimed through the cursor
 * @param {{x: number, y: number}} ndc the cursor in NDC
 * @param {any} camera
 */
export function cursorGrabStart(ray, ndc, camera) {
	if (!editorInteractActive() || grab || !camera || !simRunning()) return false;
	const hit = sceneHits(ray, {})[0];
	const target = hit ? topLevelObjectOf(hit.object) : null;
	if (!target || !dynamicUuids().has(target.uuid)) return false;
	if (!pointGrabAllowed()) return false; // 31: the cursor carry is pointing too
	if (get(lockedObjects).some((/** @type {any} */ entry) => entry[1] === target.uuid)) return false;
	if (!canEditObject(target)) {
		warnViewerReadOnly();
		return false;
	}
	activeCamera = camera;
	cursorNdc.set(ndc.x, ndc.y);
	camera.getWorldPosition(camPos);
	beginGrab(target, camera);
	// (TS narrowed `grab` to null at the guard above; beginGrab assigned it since)
	const started = /** @type {any} */ (grab);
	if (started) {
		started.cursor = true;
		camera.getWorldDirection(camFwd);
		started.depth = Math.max(CARRY_MIN * 0.25, targetPos.copy(hit.point).sub(camPos).dot(camFwd));
		started.offset = target.getWorldPosition(new THREE.Vector3()).sub(hit.point);
	}
	return !!started;
}

/** 41 G4: where a cursor carry wants its object — the cursor ray meets the camera-facing plane
 * at the grab's depth, plus the grab offset. @param {any} camera @param {THREE.Vector3} out */
function cursorCarryTarget(camera, out) {
	const g = /** @type {any} */ (grab);
	raycaster.setFromCamera(cursorNdc, camera);
	camera.getWorldDirection(camFwd);
	camera.getWorldPosition(camPos);
	const along = raycaster.ray.direction.dot(camFwd);
	// the plane sits `depth` in front of the eye; an orthographic ray starts ON the near plane
	const from = raycaster.ray.origin.clone().sub(camPos).dot(camFwd);
	const t = along > 1e-4 ? (g.depth - from) / along : g.depth;
	return out.copy(raycaster.ray.origin).addScaledVector(raycaster.ray.direction, t).add(g.offset);
}

/** The cursor moved while carrying. @param {{x: number, y: number}} ndc */
export function cursorGrabMove(ndc) {
	if (grab?.cursor) cursorNdc.set(ndc.x, ndc.y);
}

/** Release: a throw, like play's — or (41 G4) a cancelled pointer, which never throws.
 * @param {boolean} [throwIt] @returns {boolean} whether a cursor carry ended */
export function cursorGrabEnd(throwIt = true) {
	if (!grab?.cursor) return false;
	endGrab(throwIt);
	return true;
}

/** the kit entity id a hit belongs to (kit/entityApp's drawn copy carries it), or null @param {any} object */
function kitEntityOf(object) {
	for (let o = object; o; o = o.parent) if (o.userData?.kitEntity) return String(o.userData.kitEntity);
	return null;
}

/**
 * A short click in Interact: play's tap, aimed by the cursor. Module scene-root groups
 * first (as the editor pick always did), then the first scene hit offered to the module
 * handlers that run in 'interact', then its On Click nodes; a click on nothing is the miss.
 * Selects nothing, ever.
 * @param {any} ray a THREE.Raycaster aimed through the cursor
 * @returns {'module-group' | 'module-handler' | 'click' | 'miss'}
 */
export function interactClick(ray) {
	if (get(titleScreen).open) return 'miss'; // the title stands in front of the game: its world takes no press yet
	const scene = /** @type {any} */ (get(globalScene));
	for (const name of moduleInteractiveGroups) {
		const root = scene?.getObjectByName(name);
		if (!root) continue;
		const hits = ray.intersectObject(root, true);
		if (hits.length > 0 && runClickHandlers(hits[0].object, 'interact')) return 'module-group';
		// 92-correct row 2: a kit entity is a drawn copy of its template — its click reaches the template's
		// On Click with "this object" = the entity (copyGraphs.js)
		const entity = hits.length > 0 ? kitEntityOf(hits[0].object) : null;
		if (entity && fireObjectClick(entity) > 0) return 'click';
	}
	// 30 P2: the same see-through rule as the editor's pick — a 0.12-opacity wall in
	// front of a star must not take the star's click here either
	const stack = pickStack(sceneHits(ray, { tinyProxies: true }), topLevelObjectOf, gamePass());
	const entry = stack.length ? stack[primaryIndex(stack)] : null;
	const hit = entry?.hit ?? null;
	if (hit && runClickHandlers(hit.object, 'interact')) return 'module-handler';
	const target = entry?.target ?? null;
	if (target) {
		fireObjectClick(target.uuid);
		return 'click';
	}
	fireClickMiss();
	return 'miss';
}

/** @param {any} object */
function massOf(object) {
	const mass = object?.userData?.physics?.mass;
	return typeof mass === 'number' && mass > 0 ? mass : 1;
}

/** Begin carrying. `kin` = a Grabbable node's data: a KINEMATIC carry with no body (85 I1).
 * @param {any} object @param {any} camera @param {any} [kin] */
function beginGrab(object, camera, kin = null) {
	const home = kin ? homeFor(object) : null; // before the cancel: a catch mid-glide keeps the real home
	cancelGlide(object.uuid);
	perfMark('grab', { source: 'play' }); // 34 PF: a profiler marker
	// the object's rotation relative to the camera's YAW, so carrying does not
	// tip the object when you look up or down
	euler.setFromQuaternion(camera.getWorldQuaternion(desiredQuat), 'YXZ');
	yawQuat.setFromEuler(new THREE.Euler(0, euler.y, 0, 'YXZ'));
	grab = {
		object,
		relQuat: yawQuat.clone().invert().multiply(object.quaternion.clone()),
		mass: massOf(object),
		held: !kin && isInitiator() ? holdBody(object.uuid) : false,
		samples: [],
		lastSent: 0,
		kin: kin && home ? { rule: grabRule(kin), home } : null
	};
	carryDistance = Math.min(
		CARRY_MAX,
		Math.max(CARRY_MIN, camPos.distanceTo(object.getWorldPosition(targetPos)))
	);
	suspendAnimation(object.uuid);
	playInteractState.set({ mode: 'carrying', distance: carryDistance, uuid: object.uuid, blocked: null });
	// 30b (core-games): an On Grab node hears it (a crate's lift sound in Towers)
	fireObjectGrab(object.uuid);
}

/**
 * Stop carrying. `throwIt` false is a CANCEL — mode ended, sim stopped, the
 * object was deleted, interaction turned off — and a cancel is never a throw:
 * it releases with ZERO velocity, because the alternative is a body left
 * kinematic forever.
 * @param {boolean} throwIt
 */
export function endGrab(throwIt) {
	if (!grab) return null;
	const { object, samples, held, cursor, kin } = grab;
	const velocity = !throwIt ? { linvel: [0, 0, 0], angvel: [0, 0, 0] } : cursor ? cursorThrow(samples, performance.now()) : velocityFromSamples(samples);
	grab = null;
	resumeAnimation(object.uuid);
	if (kin) {
		// 85 I1: no body to release — the last pose goes out exactly, then it stays or glides home
		sendMove(object);
		if (kin.rule.release === 'return') startGlide(object, kin.home, kin.rule, performance.now());
		playInteractState.update((s) => ({ ...s, mode: 'idle', uuid: null }));
		return { uuid: object.uuid, velocity };
	}
	if (held) releaseBody(object.uuid, velocity);
	else sendThrow(object, velocity, throwIt);
	playInteractState.update((s) => ({ ...s, mode: 'idle', uuid: null }));
	return { uuid: object.uuid, velocity };
}

/**
 * B5: we were carrying but we are NOT the peer stepping the world, so the
 * initiator has been reconstructing our release from a ~10 Hz move stream after
 * 250 ms of silence — late, slow, and in the wrong direction. Send it exactly,
 * once, as an EVENT.
 *
 * Not sent when nothing is simulating (there is no body to throw) or when the
 * release is a place-down: |v| under 5 cm/s saves the message entirely.
 * @param {any} object @param {any} velocity @param {boolean} throwIt
 */
function sendThrow(object, velocity, throwIt) {
	if (!throwIt || !simRunning()) return false;
	const linvel = velocity.linvel?.toArray?.() ?? velocity.linvel ?? [0, 0, 0];
	const angvel = velocity.angvel?.toArray?.() ?? velocity.angvel ?? [0, 0, 0];
	if (Math.hypot(linvel[0], linvel[1], linvel[2]) < 0.05) return false;
	/** @type {any} */
	const peer = get(peers);
	if (!peer) return false;
	// twelve plain numbers, so the raw-bytes rule does not apply: it exists
	// because binarypack recurses per element and a ~40k-number array throws
	// inside broadcast()'s swallowing catch. the rot field stays EULER, matching move /
	// duplicate / the history appliers — and the Euler bug cannot come back,
	// because the ANGULAR VELOCITY travels as a vector.
	peer.send({
		type: 'throw',
		uuid: object.uuid,
		pos: object.position.toArray(),
		rot: [object.rotation.x, object.rotation.y, object.rotation.z],
		linvel,
		angvel
	});
	return true;
}

/** 85 I1: one `move` of an object's pose (a kinematic carry's last pose, a glide frame) @param {any} object */
function sendMove(object) {
	/** @type {any} */
	const peer = get(peers);
	if (peer)
		peer.send(
			{ type: 'move', uuid: object.uuid, pos: object.position.toArray(), rot: [object.rotation.x, object.rotation.y, object.rotation.z], scale: object.scale.toArray() },
			{ fast: true }
		);
	pokeScene();
}

/** @param {PointerEvent} event */
function onPointerDown(event) {
	if (event.button !== 0) return;
	// 30 P3: with a FREE cursor a press anywhere on the page reaches this window listener —
	// a HUD button, a toast, the ✕ — so only a press on the VIEWPORT is a world gesture.
	// Under a lock the target is the locked canvas anyway, which is why this is scoped to
	// free mode (a synthesized window-level press keeps working there, as it always has).
	if (playCursorFree() && !isViewportTarget(event)) return;
	// 37 (DEVX #29): a module may OWN the press (its own drag) — then no carry, no tap
	if (activeCamera && get(isLocked) === true && !get(isVRMode) && modulePointerWanted('play')) {
		aimFrom(activeCamera);
		if (modulePointerDown('play', raycaster, event)) {
			press = null;
			return;
		}
	}
	const mode = interactionMode();
	if (mode === 'off' || !activeCamera) return;
	// 36 F22: the stack, not the nearest hit — a water volume or a trigger in front of the
	// thing aimed at stands aside (and a 0.12-opacity wall does, as in the editor)
	const aimed = gameRayEntry(pickStack(aimFrom(activeCamera), topLevelObjectOf, gamePass()), REACH);
	const hit = aimed?.hit ?? null;
	const target = aimed?.target ?? null;
	press = { t: performance.now(), uuid: target?.uuid ?? null, hit: hit ?? null };
	if (mode !== 'grab' || !target) return;
	// W4: on TOUCH a press is the look/move gesture, so it may not also start a carry —
	// otherwise you could not turn while standing near anything grabbable, and every
	// swipe near a crate would fling it. The press is still RECORDED above, so
	// tap-to-interact keeps working; carrying with a thumb wants a gesture of its own
	// (a long press, or a HUD button) and is not in this fix.
	if (event.pointerType === 'touch') return;
	// 85 I1: a Grabbable is carried WITHOUT a body; anything else needs a running sim and a dynamic body
	const physical = simRunning() && dynamicUuids().has(target.uuid);
	const kin = physical ? null : kinematicGrab(target.uuid);
	if (!physical && !kin) return; // nothing to hold; the tap path still works
	// 31: a crosshair carry is POINTING — a scene that switched pointing off moves its
	// bodies by touch only (walk into them); the tap above still reaches On Click
	if (!pointGrabAllowed()) return;
	// 31-towers P1: beyond the scene's reach from your body — the reticle already says so
	if (!inReach(hit.point, activeCamera, target).ok) {
		reachRefusals++;
		lastUp = 'too-far';
		return;
	}
	const lock = get(lockedObjects).find((/** @type {any} */ entry) => entry[1] === target.uuid);
	if (lock) {
		playInteractState.update((s) => ({ ...s, blocked: nameOf(lock[0]) }));
		return;
	}
	if (!canEditObject(target)) {
		warnViewerReadOnly();
		return;
	}
	beginGrab(target, activeCamera, kin);
}

/** 37: a module-owned Play press hears the drag (the aim ray: crosshair or free cursor) @param {PointerEvent} event */
function onModuleDrag(event) {
	if (!modulePointerOwned('play') || !activeCamera) return;
	aimFrom(activeCamera);
	modulePointerMove(raycaster, event);
}

/** Is this event aimed at the 3D viewport (the renderer's canvas)? @param {Event} event */
function isViewportTarget(event) {
	/** @type {any} */
	const target = event.target;
	return !!target && target.tagName === 'CANVAS' && !!target.closest?.('.viewport');
}

/** @param {PointerEvent} event */
function onPointerUp(event) {
	if (event.button !== 0) return;
	if (modulePointerOwned('play')) {
		if (activeCamera) aimFrom(activeCamera);
		modulePointerUp(raycaster, event);
		lastUp = 'module';
		return;
	}
	// an Edit / Interact press a module owns: Scene releases it with ITS ray; Play stays out (no tap)
	if (modulePointerOwned()) {
		press = null;
		lastUp = 'module';
		return;
	}
	const wasPress = press;
	press = null;
	if (grab) {
		endGrab(true);
		return;
	}
	// W4: the touch overlay claims a gesture that TRAVELLED as a look drag (or that
	// steered the move stick), and says so on the EVENT — a capture-phase
	// preventDefault, so it has already run by the time this bubble listener sees it.
	// The convention is `onWheel`'s, one handler down: two claimants of one input agree
	// through the event, never through a one-shot store flag (the twin-Escape lesson).
	// A short STILL tap is never claimed, so tap-to-interact works on a phone.
	if (event.defaultPrevented) {
		lastUp = 'touch-gesture';
		return;
	}
	if (!wasPress || interactionMode() === 'off') {
		lastUp = wasPress ? 'mode-off' : 'no-press';
		return;
	}
	// a short press with nothing carried is a TAP. Play mode had no clicking at
	// all before this, so it is the first time an On Click node or a module
	// button (a piano key, a keypad) works in play mode — which is also why
	// `interaction` is grab | click | off rather than a boolean.
	// A tap is a press-release where NO GRAB happened. The duration only
	// distinguishes "I held it deliberately" from "I clicked", and it only means
	// anything in GRAB mode — in click mode there is nothing else a press can be.
	// The window is the editor's own 400 ms, because a click on a busy frame takes
	// longer than you think: a deliberate 120 ms tap measured over 180 ms here, and
	// silently did nothing.
	if (interactionMode() === 'grab' && performance.now() - wasPress.t > TAP_MS) {
		lastUp = 'too-long';
		return;
	}
	if (moduleTap()) {
		lastUp = 'module-group';
		return;
	}
	if (wasPress.hit && moduleHitTest && moduleHitTest(wasPress.hit.object)) {
		lastUp = 'module-handler';
		return;
	}
	// aimed at nothing (or at something no module claimed): a held gesture hears it here,
	// because moduleHitTest is only reached when the crosshair actually hit a mesh
	fireClickMiss();
	lastUp = wasPress.uuid ? 'click' : 'no-target';
	if (wasPress.uuid) fireObjectClick(wasPress.uuid);
}

/**
 * The wheel is claimed in CAPTURE phase so it runs before
 * PointerLockControls.onScroll (which spends it on moveSpeed), and the two
 * agree through the EVENT — `defaultPrevented` — never a one-shot store flag.
 * That is this codebase's own convention for two handlers claiming one input
 * (the twin-Escape lesson).
 * @param {WheelEvent} event
 */
function onWheel(event) {
	if (!grab) return;
	event.preventDefault();
	// 41 G4: a cursor carry's wheel pushes / pulls the grab plane
	if (grab.cursor && grab.depth !== undefined) {
		grab.depth = Math.max(CARRY_MIN * 0.25, grab.depth + (event.deltaY > 0 ? -CARRY_STEP : CARRY_STEP));
		return;
	}
	carryDistance = Math.min(
		CARRY_MAX,
		Math.max(CARRY_MIN, carryDistance + (event.deltaY > 0 ? -CARRY_STEP : CARRY_STEP))
	);
	playInteractState.update((s) => ({ ...s, distance: carryDistance }));
}

/**
 * Per frame, from Scene's useTask.
 * @param {number} delta seconds @param {any} camera
 */
export function tickPlayInteract(delta, camera) {
	activeCamera = camera ?? activeCamera;
	tickSit();
	// 85 I1: Grabbables gliding home after a release (this peer let go, so this peer streams them)
	stepGlides(performance.now(), (object) => sendMove(object), (object) => !!get(objectsGroup)?.getObjectByProperty('uuid', object.uuid));
	// 30 P1: an Interact carry lives OUTSIDE play, so play's 'off' must not cancel it —
	// leaving Interact (or entering play/VR) is what ends it, through the same
	// zero-velocity cancel every other path uses
	const cursorCarry = !!grab?.cursor;
	if (cursorCarry && (!editorInteractActive() || !camera)) {
		endGrab(false);
		return;
	}
	const mode = cursorCarry ? 'grab' : interactionMode();
	if (mode === 'off' || !camera) {
		setHover('play', null);
		if (grab) endGrab(false);
		if (get(playInteractState).mode !== 'off')
			playInteractState.set({ mode: 'off', distance: carryDistance, uuid: null, blocked: null });
		return;
	}

	if (grab) {
		setHover('play', grab.object.uuid);
		// every cancel path releases with zero velocity — a body left kinematic
		// forever is the failure mode this guards
		const group = get(objectsGroup);
		if ((!grab.kin && !simRunning()) || !group?.getObjectByProperty('uuid', grab.object.uuid)) {
			endGrab(false);
			return;
		}
		if (grab.cursor) {
			// 41 G4: the grab point stays under the cursor (cursorGrabStart)
			cursorCarryTarget(camera, targetPos);
		} else {
			camera.getWorldPosition(camPos);
			// 30 P3: along the AIM ray, so a free-cursor carry follows the cursor
			const aim = playAimNdc();
			centre.set(aim.x, aim.y);
			raycaster.setFromCamera(centre, camera);
			camDir.copy(raycaster.ray.direction);
		}
		// 31-towers P1: a play carry is held WITHIN reach of the body (the editor's cursor
		// carry has no body, and its target is already set above)
		if (!grab.cursor) targetPos.copy(camPos).addScaledVector(camDir, Math.min(carryDistance, carryLimit(camDir, eyeHeightNow(), playReach(), carryDistance)));
		// dt-based, so a throttled tab does not change the feel
		const k = Math.min(SPRING_K_MAX, Math.max(SPRING_K_MIN, SPRING_K / Math.sqrt(Math.max(grab.mass, 1))));
		const alpha = 1 - Math.exp(-k * Math.max(delta, 1e-3));
		grab.object.position.lerp(targetPos, alpha);
		euler.setFromQuaternion(camera.getWorldQuaternion(desiredQuat), 'YXZ');
		yawQuat.setFromEuler(new THREE.Euler(0, euler.y, 0, 'YXZ'));
		desiredQuat.copy(yawQuat).multiply(grab.relQuat);
		grab.object.quaternion.slerp(desiredQuat, alpha);
		grab.object.updateMatrixWorld();

		const now = performance.now();
		grab.samples.push({
			t: now,
			pos: grab.object.position.clone(),
			quat: grab.object.quaternion.clone()
		});
		if (grab.samples.length > 4) grab.samples.shift();

		if (now - grab.lastSent > 1000 / MOVE_HZ) {
			grab.lastSent = now;
			/** @type {any} */
			const peer = get(peers);
			// when we ARE the initiator holdBody already set hold:'user', which the
			// deviation detector skips and the write-back excludes, so there is no
			// fight; when we are not, these moves refresh the EXTERNAL hold, which is
			// pre-existing behaviour simply fed at a usable rate
			// 60 Q2: a held object's stream rides the fast channel
			if (peer)
				peer.send(
					{
						type: 'move',
						uuid: grab.object.uuid,
						pos: grab.object.position.toArray(),
						rot: [grab.object.rotation.x, grab.object.rotation.y, grab.object.rotation.z],
						scale: grab.object.scale.toArray(),
						held: true // SR2: peers draw our avatar over it while the stream lasts (remoteHolds.js)
					},
					{ fast: true }
				);
		}
		pokeScene();
		return;
	}

	// not carrying: what is the crosshair over?
	const aimed = gameRayEntry(pickStack(aimFrom(camera), topLevelObjectOf, gamePass()), REACH);
	const hit = aimed?.hit ?? null;
	const target = aimed?.target ?? null;
	setHover('play', target?.uuid ?? null);
	const grabbable =
		mode === 'grab' && !!target && ((simRunning() && dynamicUuids().has(target.uuid)) || !!kinematicGrab(target.uuid));
	const state = get(playInteractState);
	const verdict = grabbable ? inReach(hit.point, camera, target, true) : null;
	const next = grabbable ? (verdict?.ok ? 'aiming' : 'toofar') : 'idle';
	// 34 R2: a game's veto names its reason ("Only the top piece"); the reach says "Too far"
	const reason = verdict && !verdict.ok ? verdict.reason ?? null : null;
	if (state.mode !== next || state.uuid !== (target?.uuid ?? null) || (state.reason ?? null) !== reason)
		playInteractState.set({
			mode: next,
			distance: carryDistance,
			uuid: target?.uuid ?? null,
			blocked: null,
			reason
		});
}

/**
 * Wire the listeners. Called from Scene's onMount BELOW every `let` its closure
 * reads: a registration seam that re-applies synchronously above its own `let`
 * TDZ-throws and takes the whole app down (the signature is every suite dying
 * inside setupPage's waitForFunction).
 * @param {{moduleHitTest?: (object: any) => boolean}} [options]
 */
export function startPlayInteract(options = {}) {
	if (started || typeof window === 'undefined') return () => {};
	started = true;
	moduleHitTest = options.moduleHitTest ?? null;
	window.addEventListener('pointerdown', onPointerDown);
	window.addEventListener('pointermove', onModuleDrag);
	window.addEventListener('pointerup', onPointerUp);
	window.addEventListener('wheel', onWheel, { capture: true, passive: false });
	return stopPlayInteract;
}

export function stopPlayInteract() {
	if (!started) return;
	started = false;
	if (grab) endGrab(false);
	press = null;
	moduleHitTest = null;
	activeCamera = null;
	playInteractState.set({ mode: 'off', distance: carryDistance, uuid: null, blocked: null });
	window.removeEventListener('pointerdown', onPointerDown);
	window.removeEventListener('pointerup', onPointerUp);
	window.removeEventListener('wheel', onWheel, { capture: true });
}

/** 24-A A1: the object the crosshair is carrying, or null — the knock's head probe
 * skips it for the same reason the VR probe skips a gripped object. */
export function carriedUuid() {
	return grab?.object?.uuid ?? null;
}

/** test/debug view */
export function playInteractDebug() {
	return {
		started,
		mode: interactionMode(),
		carrying: grab?.object?.uuid ?? null,
		cursor: !!grab?.cursor,
		held: !!grab?.held,
		distance: carryDistance,
		lastUp,
		samples: grab?.samples.length ?? 0,
		reach: playReach(),
		reachRefusals
	};
}
