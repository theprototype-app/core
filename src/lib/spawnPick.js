// fix-late-joiners row 3 — THIS PLAYER'S OWN SPAWN: the facts (spawn points, who is arriving, the avatars, a probe
// into the geometry) fed to the rule in startRule.js. A lazy chunk: playSpawn loads it with the first peer link.
import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup } from '../stores/sceneStore';
import { peers, peerPlayModes } from '../stores/appStore';
import { globalScene, playerCam } from '../stores/sceneStore';
import { startFor, normalizeStartMark, autoTeam } from './startRule';
import { sessionStartSeed } from './startSettings';
import { sessionHost } from './connectionState';
import { kitStarts } from './kit/runtime.js';
import { resolvePlaySettings } from './playSettings';
import { currentSpawn, playHereSpawn, otherPlayerIds, avatarPositions, SPAWN_EYE } from './playSpawn';

/** objects marked as spawn points (`userData.spawnPoint`), their world feet and facing, by uuid */
export function spawnPointMarks() {
	/** @type {any} */
	const group = get(objectsGroup);
	if (!group?.traverse) return [];
	/** @type {{id: string, position: number[], yaw: number, team: number, order: number | null}[]} */
	const out = [];
	const v = new THREE.Vector3();
	const q = new THREE.Quaternion();
	group.traverse((/** @type {any} */ o) => {
		const mark = o === group ? null : normalizeStartMark(o.userData?.spawnPoint);
		if (!mark) return;
		o.updateWorldMatrix(true, false);
		o.getWorldPosition(v);
		o.getWorldQuaternion(q);
		out.push({ id: o.uuid, position: [v.x, v.y, v.z], yaw: new THREE.Euler().setFromQuaternion(q, 'YXZ').y, team: mark.team, order: mark.order });
	});
	return out;
}

/** could that peer be arriving now? Anyone not in play yet: a peer pressing Play this second has told nobody,
 * however long its link has been open (see startRule's header) @param {string} id */
function arrivingPeer(id) {
	return /** @type {any} */ (get(peerPlayModes))?.[id] !== 'playing';
}

const probeRay = new THREE.Raycaster();
const DOWN = new THREE.Vector3(0, -1, 0);
/** the meshes a spawn can stand on or be blocked by: visible, not a trigger zone @param {any} o */
function solid(o) {
	if (!o.isMesh || o.userData?.physics?.sensor) return false;
	for (let p = o; p; p = p.parent) if (p.visible === false) return false;
	return true;
}
/**
 * fix-late-joiners: never spawn inside geometry. A ring spot is refused when something stands between the first
 * spawn and it at chest height (a wall, a crate), and its feet go on the floor one ray down finds (within 0.6 m up
 * or 1.5 m down of the spawn's own height; nothing found keeps the spawn's height: the ground plane, the grid).
 * The spawn points themselves are the author's and are taken as they are.
 * @param {{position: number[]}} origin @returns {(spot: {position: number[], yaw: number, ring?: boolean}) => any}
 */
function spawnProbe(origin) {
	/** @type {any} */
	const group = get(objectsGroup);
	/** @type {any[]} */
	const meshes = [];
	group?.traverse?.((/** @type {any} */ o) => { if (solid(o)) meshes.push(o); });
	return (spot) => {
		if (!spot.ring || !meshes.length) return spot;
		const [x, y, z] = spot.position;
		const from = new THREE.Vector3(origin.position[0], origin.position[1] + 1.0, origin.position[2]);
		const to = new THREE.Vector3(x, y + 1.0, z);
		const dir = to.clone().sub(from);
		const dist = dir.length();
		if (dist > 1e-6) {
			probeRay.set(from, dir.normalize());
			probeRay.far = dist + 0.4;
			if (probeRay.intersectObjects(meshes, false).length) return null;
		}
		probeRay.set(new THREE.Vector3(x, y + 1.8, z), DOWN);
		probeRay.far = 1.8 + 1.5;
		const hit = probeRay.intersectObjects(meshes, false)[0];
		if (!hit) return spot;
		if (hit.distance < 0.2) return null; // something at head height: inside or under geometry
		const floor = hit.point.y;
		if (floor > y + 0.6) return null; // on top of something taller than a step
		return { ...spot, position: [x, floor, z] };
	};
}

/**
 * Where THIS player starts, by the scene's start rule (startRule.startFor): `spawn` (default the one in force) is
 * the primary; the marked start points join it only when it IS the scene's own start (never a checkpoint or a
 * module's respawn spot), and stand alone under slots | random | team when the scene has no start of its own.
 * Read by desktop Play (spawnDesktopPlayer) and VR (vr/locomotion.spawnPlayer). Null without a start.
 * @param {{position: number[], yaw: number} | null} [spawn]
 * @returns {{position: [number, number, number], yaw: number} | null}
 */
export function mySpawn(spawn) {
	const inForce = currentSpawn();
	let primary = (spawn === undefined ? inForce : spawn) ?? null;
	const facts = startFacts();
	const same = !!primary && !!inForce && primary.position.every((v, i) => Math.abs(v - inForce.position[i]) < 1e-6);
	// the scene's own start is being asked for (not a checkpoint or a module's spot handed in)
	const own = same || (!primary && !inForce);
	let rule = facts.rule;
	let points = same || (own && rule !== 'ring') ? spawnPointMarks() : [];
	// this player's own start (kit.starts.setStart), unless they pressed Play here for this round
	const mine = own && !playHereSpawn() ? startRefSpot(facts.kit.start[facts.me]) : null;
	if (mine) primary = mine;
	// Play here, a level's landing, a checkpoint, a module's start and the player's own start are THAT player's:
	// the rule deals players only onto the scene's starts
	if (mine || playHereSpawn() || facts.spawnFrom === 'runtime') rule = 'ring';
	if (mine) points = [];
	// the session's seed (the host's id): every page agrees on a player's random Play start; a respawn moves on
	const session = sessionStartSeed(get(sessionHost), facts.me);
	const seed = respawning ? session + ':' + respawns : session;
	const res = startFor({
		rule,
		teams: facts.teams,
		team: facts.kit.team[facts.me] ?? 0,
		teamOf: (id) => facts.kit.team[id] ?? 0,
		primary,
		points,
		me: facts.me,
		roster: facts.others,
		arriving: arrivingPeer,
		seed,
		// every avatar is stood clear of, an agent's too
		avatars: avatarPositions(otherPlayerIds()),
		probe: spawnProbe
	});
	const picked = res.spot;
	if (!picked) return null;
	last = { slot: res.slot, at: picked.position.slice(), candidates: res.candidates, rule: res.rule, team: res.team, own: !!mine, seed };
	return { position: [picked.position[0], picked.position[1], picked.position[2]], yaw: picked.yaw };
}

/** who I am, who else is here, and the start rule in force: the kit's (kit.starts) over the scene's (play.starts) */
function startFacts() {
	const settings = resolvePlaySettings(get(globalScene));
	const k = kitStarts();
	/** @type {any} */
	const id = get(peers)?.peer?.id;
	const rule = k.rule ?? settings.starts.rule;
	return {
		me: typeof id === 'string' ? id : '',
		// slots, random and team deal the PEOPLE: a connected AI agent takes no start point and no team
		others: otherPlayerIds(rule !== 'ring'),
		rule,
		teams: k.teams ?? settings.starts.teams,
		spawnFrom: settings.spawnFrom,
		kit: k
	};
}

/** this player's team under the team rule (the kit's row, else the automatic deal), else 0 */
export function myTeam() {
	const f = startFacts();
	if (f.rule !== 'team') return 0;
	const own = f.kit.team[f.me] ?? 0;
	return own >= 1 && own <= f.teams ? own : autoTeam(f.me, [f.me, ...f.others], f.teams);
}

/** a kit start (an object's id or name, or `{position, yaw}`) as a start here; null = none / not in this scene
 * @param {any} ref @returns {{position: number[], yaw: number} | null} */
function startRefSpot(ref) {
	if (!ref) return null;
	if (typeof ref !== 'string') return Array.isArray(ref.position) ? { position: ref.position.slice(0, 3), yaw: Number(ref.yaw) || 0 } : null;
	/** @type {any} */
	const group = get(objectsGroup);
	const o = group?.getObjectByProperty?.('uuid', ref) ?? group?.getObjectByName?.(ref);
	if (!o || o === group) return null;
	o.updateWorldMatrix(true, false);
	const v = o.getWorldPosition(new THREE.Vector3());
	const q = o.getWorldQuaternion(new THREE.Quaternion());
	return { position: [v.x, v.y, v.z], yaw: new THREE.Euler().setFromQuaternion(q, 'YXZ').y };
}

/** this player's respawns (respawnMe: a fall, the kit's Respawn, a module's respawnPlayer, a checkpoint) and whether
 * the pick being made now is one: a Play start takes the session's seed alone (so every page agrees where a player
 * starts under random), a respawn moves on with the count (it lands somewhere else) */
let respawns = 0;
let respawning = false;
/** playSpawn.respawnMe brackets its spawn with this @param {boolean} on */
export function respawnScope(on) {
	if (on) respawns++;
	respawning = on;
}

/**
 * No start at all (a dungeon room, the saved camera): where an EYE standing at `eye` steps clear of the other
 * players. The same rule, the eye's own spot as the only start; heights are kept (no probe: an eye has no floor).
 * Arriving = the players whose avatars this page cannot see yet (fix-play-link, 98-int F4).
 * @param {number[]} eye [x, y, z] @param {number} yaw @returns {number[] | null} the eye to move to, or null = stay
 */
export function stepClear(eye, yaw) {
	const others = otherPlayerIds();
	if (!others.length) return null;
	/** @type {any} */
	const me = get(peers)?.peer?.id;
	/** @type {any} */
	const scene = get(globalScene);
	const v = new THREE.Vector3();
	const unseen = new Set(
		others.filter((id) => {
			const rig = scene?.getObjectByName?.(id);
			if (!rig?.isObject3D || !rig.visible) return true;
			rig.getWorldPosition(v);
			return v.y > 500;
		})
	);
	const avatars = avatarPositions(others);
	if (!avatars.length && !unseen.size) return null;
	const res = startFor({
		rule: 'ring',
		primary: { position: [eye[0], eye[1] - SPAWN_EYE, eye[2]], yaw },
		me: typeof me === 'string' ? me : '',
		roster: others,
		arriving: (id) => unseen.has(id),
		avatars
	});
	if (!res.spot || res.index <= 0) return null;
	return [res.spot.position[0], eye[1], res.spot.position[2]];
}

/** @type {{slot: {rank: number, of: number}, at: number[], candidates: number, rule: string, team: number, own: boolean, seed: string} | null} */
let last = null;
/** the last spawn this page chose (playSpawn.lastSpawnPick) */
export const lastSpawnPick = () => last;
