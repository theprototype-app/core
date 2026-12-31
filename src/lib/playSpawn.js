// 30b P4: THE DESKTOP HALF OF A SPAWN — a LEAF (THREE + svelte/store + sceneStore + appStore +
// playSettings), so PointerLockControls, objectActions and moduleSDK can all reach it
// without closing a cycle. The VR half lives in vrControls.spawnPlayer (it moves the XR
// reference space, which only vrControls holds).
//
// A spawn is `{position: [x, y, z], yaw}` — y is the FEET, yaw is three's rotation.y (0 faces
// -Z) — resolved by playSettings.resolvePlaySettings: a module's runtime api.setSpawn, else
// a publisher's userData.play.spawn, else the scene's play.spawn.
import * as THREE from 'three';
import { get } from 'svelte/store';
import { playerCam, isLocked, isVRMode, editorMode } from '../stores/sceneStore';
import { chaseAfterPut, kit, kitStarts } from './kit/runtime.js';
import { vrControlsRef, objectActionsRef } from './sdk/refs.js';
import { resolvePlaySettings } from './playSettings';
import { scenePlay } from './scenePhysics';
import { fellOut } from './startSettings';
import { globalScene } from '../stores/sceneStore';
import { peers, userdata } from '../stores/appStore';
// 60 Q1: the Play here rule (pure, three only) lives in its own leaf so the unit layer can run it
export { playHereSpawnFrom, headingOf } from './playHereCore';

/** the play camera's eye above the feet: the walker's 1.7 m person */
export const SPAWN_EYE = 1.7;

// 60 Q1: PLAY HERE — a session-only spawn that beats every authored one while it is set. It is
// written by playHere (desktop/phone) and the VR radial's Play here, and cleared when that Play
// ends, so `currentSpawn()` stays the ONE read every spawn path shares (PointerLockControls, the
// VR spawnPlayer, a module's api.respawnPlayer, the game shell's restart). LOCAL: it never
// replicates, saves or undoes — "where I pressed Play here" is a fact about this peer.
/** @type {{position: [number, number, number], yaw: number} | null} */
let playHereOverride = null;

/** @param {{position: [number, number, number], yaw: number} | null} spawn */
export function setPlayHereSpawn(spawn) {
	playHereOverride = spawn ? { position: [spawn.position[0], spawn.position[1], spawn.position[2]], yaw: spawn.yaw } : null;
}

/** the Play here spawn while one is in force (test/debug view too) */
export function playHereSpawn() {
	return playHereOverride;
}

/** the spawn in force right now, or null @returns {{position: [number, number, number], yaw: number} | null} */
export function currentSpawn() {
	return playHereOverride ?? resolvePlaySettings(get(globalScene)).spawn;
}

/** the spawn a DESKTOP view honours — the one in force unless it is VR-only (30b core-games)
 * @returns {{position: [number, number, number], yaw: number} | null} */
export function desktopSpawn() {
	const spawn = currentSpawn();
	return spawn && !(/** @type {any} */ (spawn).vrOnly) ? spawn : null;
}

/**
 * Where an EYE stands on a spawn, and a point straight ahead of it at eye height (what
 * flyTo and lookAt want). Pure. @param {{position: number[], yaw: number}} spawn
 */
export function spawnEyePose(spawn) {
	const [x, y, z] = spawn.position;
	const eye = [x, y + SPAWN_EYE, z];
	const lookAt = [x - Math.sin(spawn.yaw) * 2, y + SPAWN_EYE, z - Math.cos(spawn.yaw) * 2];
	return { eye, lookAt };
}

/**
 * Put desktop Play's camera on the spawn: eye at feet + SPAWN_EYE, facing its yaw, level.
 * PointerLockControls derives yaw/pitch from the camera's quaternion every look, so writing
 * the quaternion is the whole of "face this way".
 * @param {{position: number[], yaw: number} | null} [spawn] defaults to the one in force
 * @returns {boolean} whether the camera moved
 */
export function spawnDesktopPlayer(spawn = desktopSpawn()) {
	/** @type {any} */
	const cam = get(playerCam);
	if (!cam?.isObject3D) return false;
	// the rule's chunk is not here yet (the first Play of a page beside a peer, or in a scene with a start rule):
	// take the bare start now and this player's own spot when it lands, unless the player has moved meanwhile
	if (!pick && (otherPlayerIds().length || hasStartRule())) retryWhenPicked(cam, () => spawnDesktopPlayer(spawn));
	// roadmap 112: every start (entering play, the game shell's restart, a module's respawnPlayer, a fall) is THIS
	// player's own spot by the scene's start rule: clear of the other players, never in geometry
	const mine = mySpawn(spawn) ?? spawn;
	if (!mine) return false;
	const eye = spawnEyePose(mine).eye;
	const target = new THREE.Vector3(eye[0], eye[1], eye[2]);
	if (cam.parent) {
		cam.parent.updateWorldMatrix(true, false);
		cam.parent.worldToLocal(target);
	}
	cam.position.copy(target);
	cam.quaternion.setFromEuler(new THREE.Euler(0, mine.yaw, 0, 'YXZ'));
	cam.updateMatrixWorld(true);
	return true;
}

// ---------------------------------------------------------------------------------------------------------------
// fix-late-joiners row 3 — THIS PLAYER'S OWN SPAWN: the rule is startRule.js, the facts it reads are spawnPick.js.
// Both are a LAZY chunk (boot rule): the pick only differs from the bare spawn when other players exist (alone,
// this player's slot is 0 of 1 and the first candidate IS the spawn), so it loads as the first peer link appears;
// until it is here a start is the bare one, and the player is moved to their own spot when it lands.
/** @type {any} */
let pick = null;
/** @type {Promise<any> | null} */
let picking = null;
function loadPick() {
	if (pick) return Promise.resolve(pick);
	picking ??= import('./spawnPick.js').then(
		(m) => (pick = m),
		() => (picking = null)
	);
	return picking;
}
peers.subscribe((/** @type {any} */ p) => {
	if (!pick && p?.connections && Object.keys(p.connections).length) loadPick();
});
/** does the scene name a start rule of its own? (then one player alone needs the rule too) */
const hasStartRule = () => {
	if (/** @type {any} */ (get(scenePlay))?.starts) return true;
	const k = kitStarts();
	return !!k.rule || Object.keys(k.start).length > 0;
};
// a scene with a start rule loads the rule with the scene, not at the first Play
scenePlay.subscribe((/** @type {any} */ p) => {
	if (!pick && p?.starts) loadPick();
});

/** once the rule is here, run `again` if Play is still on and the camera stands where this call leaves it
 * @param {any} cam @param {() => void} again */
function retryWhenPicked(cam, again) {
	const at = new THREE.Vector3();
	queueMicrotask(() => cam.getWorldPosition(at));
	loadPick().then((m) => {
		if (!m || get(isLocked) !== true) return;
		if (cam.getWorldPosition(new THREE.Vector3()).distanceTo(at) > 0.05) return;
		again();
	});
}

/**
 * Where THIS player spawns (spawnPick.mySpawn): `spawn` (default the one in force), this player's slot among the
 * players arriving now, clear of every avatar, never inside geometry. Read by desktop Play (spawnDesktopPlayer) and
 * VR (vr/locomotion.spawnPlayer). Null without a spawn.
 * @param {{position: number[], yaw: number} | null} [spawn]
 * @returns {{position: [number, number, number], yaw: number} | null}
 */
export function mySpawn(spawn) {
	if (pick) return pick.mySpawn(spawn);
	loadPick();
	// not loaded yet: the bare start (spawnDesktopPlayer comes back for this player's own spot)
	const s = spawn === undefined ? currentSpawn() : spawn;
	return s ? { position: [s.position[0], s.position[1], s.position[2]], yaw: s.yaw } : null;
}
/** the last spawn this page chose (the e2e reads it) */
export const lastSpawnPick = () => pick?.lastSpawnPick() ?? null;

/** fix-play-link: the other players' peer ids (the roster, minus me). `peopleOnly` (roadmap 112) leaves out the
 * connected AI agents (a roster row whose slot 6 says kind agent, 55's contract): an agent takes no start point
 * and no place in a team. The ring keeps the whole roster, as it always had.
 * @param {boolean} [peopleOnly] @returns {string[]} */
export function otherPlayerIds(peopleOnly = false) {
	/** @type {any} */
	const me = get(peers)?.peer?.id;
	return (/** @type {any[]} */ (get(userdata) ?? []))
		.filter((u) => !(peopleOnly && Array.isArray(u) && u[6]?.kind === 'agent'))
		.map((u) => u?.[0])
		.filter((id) => typeof id === 'string' && id && id !== me);
}

/** world positions of these players' avatars (AvatarRig groups, named by peer id); an avatar with
 * no pose yet (parked at y = 1000) does not count @param {string[]} peerIds @returns {number[][]} */
export function avatarPositions(peerIds) {
	/** @type {any} */
	const scene = get(globalScene);
	if (!scene || !peerIds.length) return [];
	const out = [];
	const v = new THREE.Vector3();
	for (const id of peerIds) {
		const rig = scene.getObjectByName(id);
		if (!rig?.isObject3D || !rig.visible) continue;
		rig.getWorldPosition(v);
		if (v.y > 500) continue;
		out.push([v.x, v.y, v.z]);
	}
	return out;
}

/**
 * No start at all (a dungeon room, the saved camera): step desktop Play's camera clear of the other players (the
 * one start rule, around the eye: spawnPick.stepClear). A joiner started inside the host's avatar head
 * (fix-play-link); two arriving together took the same spot (98-int F4). Call after the spawn landed.
 * @returns {boolean} whether the camera moved now (false too while the rule is still loading: it steps then)
 */
export function stepClearOfAvatars() {
	/** @type {any} */
	const cam = get(playerCam);
	if (!cam?.isObject3D || !otherPlayerIds().length) return false;
	if (!pick) {
		retryWhenPicked(cam, stepClearOfAvatars);
		return false;
	}
	cam.updateWorldMatrix(true, false);
	const eye = cam.getWorldPosition(new THREE.Vector3());
	const yaw = new THREE.Euler().setFromQuaternion(cam.getWorldQuaternion(new THREE.Quaternion()), 'YXZ').y;
	const spot = pick.stepClear([eye.x, eye.y, eye.z], yaw);
	if (!spot) return false;
	const target = new THREE.Vector3(spot[0], spot[1], spot[2]);
	if (cam.parent) cam.parent.worldToLocal(target);
	cam.position.copy(target);
	cam.updateMatrixWorld(true);
	return true;
}

/**
 * roadmap 112 — RESPAWN: put this player back on their start now (the one rule every caller shares: a module's
 * respawnPlayer, the levels' checkpoints, the kit's Respawn, a fall). VR moves the rig, desktop Play the play
 * camera, desktop Interact flies the editor view; Edit is never moved. A VR-only start leaves a desktop view alone.
 * @param {string} [why] what the kit's `respawned` event says ('respawn' | 'fall' | …) @returns {boolean} moved
 */
export function respawnMe(why = 'respawn') {
	// the random rule's seed moves on for a respawn (spawnPick.respawnScope); a Play start takes the session's alone
	pick?.respawnScope(true);
	try {
		return respawnNow(why);
	} finally {
		pick?.respawnScope(false);
	}
}

/** @param {string} why */
function respawnNow(why) {
	let moved = false;
	if (get(isVRMode)) {
		if (get(editorMode) === 'interact') moved = !!vrControlsRef?.spawnPlayer?.();
	} else if (get(isLocked) === true) moved = spawnDesktopPlayer();
	else if (get(editorMode) === 'interact') {
		const desk = desktopSpawn();
		if (desk && objectActionsRef) {
			const { eye, lookAt } = spawnEyePose(desk);
			objectActionsRef.flyTo?.(eye, lookAt);
			moved = true;
		}
	}
	if (moved) {
		kit.impls.starts?.extra?.noteRespawned?.(why);
		chaseAfterPut();
	}
	return moved;
}

// the kit's Respawn and "My team" reach the app here (kit/starts.js is a pure piece)
kit.impls.starts?.extra?.attach?.({ respawn: () => respawnMe('respawn'), team: () => pick?.myTeam() });

// roadmap 112 — THE DESKTOP FALL RESPAWN. The VR walker has gone back to the start below -50 m since 30b; the
// desktop walker fell for ever (a scene with the ground plane off, a hole, a ledge). Below the scene's fall depth
// (`play.starts.fall`, default -50 m; null = off) and still FALLING (a walker standing on geometry down there is
// left alone), the player goes back to their start; with no start, to where this Play began.
/** @type {{position: any, quaternion: any} | null} where the play camera stood when this Play began (world) */
let playBegan = null;

/** this Play has begun and the player stands on their start (PointerLockControls) */
export function notePlayBegan() {
	/** @type {any} */
	const cam = get(playerCam);
	if (!cam?.isObject3D) return;
	cam.updateWorldMatrix(true, false);
	playBegan = { position: cam.getWorldPosition(new THREE.Vector3()), quaternion: cam.getWorldQuaternion(new THREE.Quaternion()) };
}

/**
 * @param {{ground: number, grounded: boolean, vy: number}} walker the walker's state after this frame (feet height)
 * @returns {boolean} whether the player was put back
 */
export function respawnAfterFall(walker) {
	if (!(walker.ground < 0) || walker.grounded || !(walker.vy < 0)) return false;
	if (!fellOut(walker.ground, resolvePlaySettings(get(globalScene)).starts.fall)) return false;
	return backToStart('fall');
}

/** this player's own start (a race gate they passed counts), else where this Play began @param {string} why @returns {boolean} moved */
export function backToStart(why) {
	if (respawnMe(why)) return true;
	/** @type {any} */
	const cam = get(playerCam);
	if (!playBegan || !cam?.isObject3D) return false;
	const target = playBegan.position.clone();
	if (cam.parent) {
		cam.parent.updateWorldMatrix(true, false);
		cam.parent.worldToLocal(target);
	}
	cam.position.copy(target);
	// level, facing the way this Play began
	cam.quaternion.setFromEuler(new THREE.Euler(0, new THREE.Euler().setFromQuaternion(playBegan.quaternion, 'YXZ').y, 0, 'YXZ'));
	cam.updateMatrixWorld(true);
	kit.impls.starts?.extra?.noteRespawned?.(why);
	chaseAfterPut();
	return true;
}
