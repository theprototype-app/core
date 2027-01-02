import { get, writable } from 'svelte/store';
import { scenePlay } from './scenePhysics';
import { normalizeStarts } from './startSettings';
import { showToast } from '../stores/appStore';
import { normalizeLocomotion, normalizeSpawn, flyDecision } from './locomotionPolicy';
// 37 R24: a Character Controller in fly mode is a game designed to fly (a leaf store)
import { charControl } from './charController';
import { normalizeBounds } from './teleportRules';
import { moduleWorldChildren } from './moduleWorld';
import { normalizeReach } from './playReach';
// 34 R2: the kit's play rules lie OVER the scene's block and every publisher (kit/rules.js)
import { kitPlayRules } from './kit/runtime.js';
// 33 (L4): a module's runtime spawn counts only while the module belongs to the scene (a leaf)
import { ownerInScope } from './sceneScope';
import { moduleGroupOf } from './moduleContent';

/**
 * 30b P4: a spawn point set at RUNTIME by a module (`api.setSpawn(position, yaw)`) — a
 * dungeon's floor, a level's start. LOCAL (every peer's module runs the same code off the
 * same replicated state, so each sets its own), never saved, and it wins over the scene's
 * authored `play.spawn` (contract C1: a module overrides the scene's).
 * @type {import('svelte/store').Writable<{position: [number, number, number], yaw: number, owner?: string} | null>}
 */
export const runtimeSpawn = writable(null);

// roadmap 112: ONE START PER OWNER. `runtimeSpawn` was one value every owner overwrote (a module's setSpawn wiped
// the level's landing, and clearing either cleared both). Each owner (a module id, 'levels', '' = unnamed) now
// keeps its own; the store reads the one set LAST, and clearing an owner gives the start back to the one before.
/** @type {Map<string, {position: [number, number, number], yaw: number, owner?: string}>} in the order they were set */
const runtimeStarts = new Map();
const lastRuntimeStart = () => [...runtimeStarts.values()].pop() ?? null;

/** every owner's runtime start, oldest first (debug / tests) */
export const runtimeStartsNow = () => [...runtimeStarts.values()];

/**
 * Set `owner`'s runtime start, or clear it with a null position (no owner = clear every owner's).
 * @param {any} position @param {any} [yaw] @param {string} [owner] @returns {boolean}
 */
export function setRuntimeSpawn(position, yaw, owner) {
	const key = owner || '';
	if (position == null) {
		if (owner) runtimeStarts.delete(key);
		else runtimeStarts.clear();
		runtimeSpawn.set(lastRuntimeStart());
		return true;
	}
	const spawn = normalizeSpawn(position, yaw);
	if (!spawn) return false;
	runtimeStarts.delete(key);
	runtimeStarts.set(key, owner ? { ...spawn, owner } : spawn);
	runtimeSpawn.set(lastRuntimeStart());
	return true;
}

// 21-B B3: what play mode BEHAVES like in this scene.
//
// The shared defaults live in scenePhysics (`play.*`, so they replicate, save
// and undo with everything else). A MODULE may override them by publishing
// `userData.play` on its scene-root group — which is the generalisation DEVX #13
// asked for: `dungeonPlay.dungeonData()` reaches for the object named
// 'dungeon-module' by name, and nothing else can publish the same contract.
//
// The SORT is load-bearing. `scene.children` order follows ADD order, which is
// per-peer (module load order, when a peer joined, what it re-created), so an
// unsorted scan resolves DIFFERENTLY on two peers — a class of desync that only
// shows up when two modules both publish.

/** the eye height play mode has always used for a grounded walker */
export const DEFAULT_EYE_HEIGHT = 0.8;

let warnedMultiple = false;

/**
 * Every scene-root child publishing the play contract, in a DETERMINISTIC
 * order: 'dungeon-module' first (the original publisher, so its behaviour is
 * unchanged), then the rest by name.
 * @param {any} scene @returns {any[]} the userData.play objects
 */
export function playPublishers(scene) {
	if (!scene?.children) return [];
	// 30b P5: registered module groups live under the world rig's module root now
	const found = [...scene.children, ...moduleWorldChildren()].filter(
		(/** @type {any} */ child) =>
			// 33 (L4): a KEPT module's group is still in the scene, but a scene switch that left
			// the module behind takes its play contract out of the next game (Untangle's free
			// cursor and world grab must not become Stars Room's)
			child?.userData?.play && ownerInScope(moduleGroupOf(child.name)?.moduleId)
	);
	found.sort((/** @type {any} */ a, /** @type {any} */ b) => {
		if (a.name === 'dungeon-module') return -1;
		if (b.name === 'dungeon-module') return 1;
		return String(a.name).localeCompare(String(b.name));
	});
	return found;
}

/**
 * The effective play settings: the scene's shared `play` block, overridden
 * FIELD BY FIELD by each publisher (a module only overrides what it declares).
 * @param {any} scene
 * 30 P3: `cursor` too — 'free' (the real cursor aims, no pointer lock) or 'locked' (the
 * crosshair, today). A module publishing `userData.play.cursor` overrides the scene's, the
 * way `grounded` does, which is how a board-game module asks for it without an authored
 * scene field.
 * 30b P3/P4: `locomotion` ({teleport, fly}, both false unless the scene or a publisher
 * allows them — field by field, like `grounded`) and `spawn` (the runtime api.setSpawn,
 * else a publisher's `userData.play.spawn`, else the scene's `play.spawn`, else null).
 * 31-towers P1: `reach` — how far from the player's BODY a grab may start (metres, playReach.js),
 * null = no limit; a publisher's `userData.play.reach` overrides the scene's.
 * 37 R24: `fly` ('allowed' | 'off' | 'pinned' | 'removed') says why flying is (not) on; `grounded`
 * is its consequence (true unless flying is allowed).
 * @returns {{interaction: 'grab'|'click'|'off', grounded: boolean, fly: string, eyeHeight: number, cursor: 'free'|'locked',
 *   locomotion: {teleport: boolean, fly: boolean, worldGrab: boolean}, spawn: {position: [number, number, number], yaw: number} | null,
 *   bounds: {min: [number, number, number], max: [number, number, number]} | null, boundsOwner: any, reach: number | null, walker: boolean,
 *   starts: {rule: import('./startSettings').StartRule, teams: number, fall: number | null}, spawnFrom: 'runtime' | 'scene' | null}}
 * 31 K1: `locomotion.worldGrab` and `bounds` (`play.bounds {min, max}`, the bounded teleport's
 * area) — a publisher's bounds are in its own LOCAL frame, which `boundsOwner` names (null =
 * the scene's, in objectsGroup's frame).
 */
export function resolvePlaySettings(scene) {
	const base = get(scenePlay);
	/** @type {any} */
	const out = {
		interaction: base.interaction,
		grounded: base.grounded,
		eyeHeight: DEFAULT_EYE_HEIGHT,
		cursor: base.cursor === 'free' ? 'free' : 'locked',
		locomotion: { teleport: false, fly: false, worldGrab: false },
		spawn: normalizeSpawn(base.spawn),
		// roadmap 112: the scene's start rule (absent = ring, two teams, fall respawn at -50 m: every older scene)
		starts: normalizeStarts(base.starts),
		// 31 K1: the teleport play area (scene frame), or a publisher's in ITS local frame
		bounds: normalizeBounds(base.bounds),
		boundsOwner: null,
		reach: normalizeReach(base.reach),
		// walker-feet-above-ground: the scene walks with the default walker when no Character Controller says otherwise
		walker: base.walker === true
	};
	const baseLoco = normalizeLocomotion(base.locomotion);
	if (baseLoco) Object.assign(out.locomotion, baseLoco);
	// 37 R24: the inputs of the fly rule (locomotionPolicy.flyDecision)
	const flyRemoved = baseLoco?.noFly === true;
	let pinned = base.grounded === true;
	let publisherUngrounded = false;
	const publishers = playPublishers(scene);
	if (publishers.length > 1 && !warnedMultiple) {
		warnedMultiple = true;
		showToast(
			publishers.length +
				' modules define play behaviour (' +
				publishers.map((/** @type {any} */ p) => p.name).join(', ') +
				'). The last one listed wins'
		);
	}
	for (const publisher of publishers) {
		const play = publisher.userData.play;
		if (play.interaction === 'grab' || play.interaction === 'click' || play.interaction === 'off')
			out.interaction = play.interaction;
		if (typeof play.grounded === 'boolean') {
			out.grounded = play.grounded;
			pinned = play.grounded;
			publisherUngrounded = !play.grounded;
		}
		if (typeof play.eyeHeight === 'number') out.eyeHeight = play.eyeHeight;
		if (play.cursor === 'free' || play.cursor === 'locked') out.cursor = play.cursor;
		const loco = normalizeLocomotion(play.locomotion);
		// a module cannot lift a scene's removal (noFly is the scene's word only)
		if (loco) Object.assign(out.locomotion, { ...loco, noFly: undefined });
		const spawn = normalizeSpawn(play.spawn);
		if (spawn) out.spawn = spawn;
		const bounds = normalizeBounds(play.bounds);
		if (bounds) {
			out.bounds = bounds;
			out.boundsOwner = publisher;
		}
		const reach = normalizeReach(play.reach);
		if (reach != null) out.reach = reach;
	}
	// 34 R2: a game's kit.rules (session-wide, authority-written) wins over the scene and its
	// publishers, so every grab path and the VR teleport obey a rule set from code or a node.
	// Kit bounds are in SCENE coordinates (the objects group's frame), like the scene's own.
	const kitRules = kitPlayRules();
	if (kitRules.reach != null) out.reach = kitRules.reach;
	if (kitRules.bounds) {
		out.bounds = { min: [...kitRules.bounds.min], max: [...kitRules.bounds.max] };
		out.boundsOwner = null;
	}
	// 37 R24: flying is opt-in. `grounded` follows the decision, so every consumer that already
	// read it (desktop Play's Q/E + eye pin) obeys without a second rule.
	const decision = flyDecision({
		removed: flyRemoved,
		pinned,
		flyFlag: out.locomotion.fly === true,
		publisherUngrounded,
		controllerFlies: get(charControl)?.mode === 'fly'
	});
	out.locomotion.fly = decision.fly;
	delete out.locomotion.noFly;
	out.fly = decision.reason;
	out.grounded = !decision.fly;
	// 33 (L4): Waves' spawn at its crystal must not put the Towers player there: the last one set by an owner
	// that belongs to this scene
	const runtime = [...runtimeStarts.values()].reverse().find((s) => ownerInScope(s.owner));
	if (runtime) out.spawn = { position: runtime.position, yaw: runtime.yaw };
	// roadmap 112: a runtime start (a level's landing, a checkpoint, a module's) is the player's own: the start
	// rule deals players only onto the scene's starts
	out.spawnFrom = runtime ? 'runtime' : out.spawn ? 'scene' : null;
	return out;
}

/**
 * DEVX #13, the minimap half: markers any publisher can put on the play HUD,
 * as `userData.play.markers = [{x, z, kind}]`. Absent means none, so a module
 * that does not want markers is byte-unchanged.
 * @param {any} scene @returns {{x: number, z: number, kind: string}[]}
 */
export function playMarkers(scene) {
	/** @type {any[]} */
	const markers = [];
	for (const publisher of playPublishers(scene)) {
		const list = publisher.userData.play.markers;
		if (!Array.isArray(list)) continue;
		for (const marker of list) {
			if (typeof marker?.x === 'number' && typeof marker?.z === 'number')
				markers.push({ x: marker.x, z: marker.z, kind: String(marker.kind ?? 'marker') });
		}
	}
	return markers;
}
