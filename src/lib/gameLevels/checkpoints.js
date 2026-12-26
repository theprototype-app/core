// 93 LP3 / LP5 — CHECKPOINTS AND SAVED PROGRESS, PER PLAYER. Stepping on a Checkpoint (or arriving through
// a portal) makes that spot THIS player's respawn point: a fall, a "Back to checkpoint" node or a reload puts
// them there. Nothing is sent — another player has their own checkpoint, by definition.
//
//   in the editor   the checkpoint lasts for the session (a reload starts the scene fresh: authoring)
//   in an export    it is SAVED on the player's device (save.js: versioned, upgraded, 256 KB cap) with the
//                   level and the kept state, and the game resumes there on the next visit; New game forgets
//   a checkpoint    belongs to its scene: after a hop to another scene the old one no longer applies
import { writable, get } from 'svelte/store';
import { kit } from '../kit/runtime.js';
import { gameState, commitGameState } from '../gameState';
import { safeStorage } from '../safeStorage.js';
import { exportConfig, exportMode } from '../export/exportBoot.js';
import { runtimeStartsNow } from '../playSettings';
import { sceneLevelsTable } from './runtime.js';
import { captureKept, hasKeepList, resetOwnKept, withoutKeptVars, withKeptVars } from './keep.js';
import { spawnOfObject, setPlayerSpawn, clearPlayerSpawn, respawnNow, LEVELS_SPAWN_OWNER } from './spawn.js';
import { SAVE_VERSION, saveKey, upgradeSave, encodeSave, NOT_STORED } from './save.js';
// 92 (GC5): the save slot in use (a leaf store); the slots themselves are a lazy chunk (saveSlots.js)
import { activeSlot } from '../gameMenus';

/** @typedef {{kind: 'checkpoint' | 'portal', name: string, scene: string, spawn: {position: number[], yaw: number} | null}} Point */
/** THIS player's last checkpoint (null = none: the level start applies) @type {import('svelte/store').Writable<Point | null>} */
export const checkpointPoint = writable(null);
/** the "Checkpoint" flash (LevelTransition shows it briefly) @type {import('svelte/store').Writable<{name: string, at: number} | null>} */
export const checkpointFlash = writable(null);
/** the last save that could not be written (its reason, for the author) @type {import('svelte/store').Writable<string>} */
export const saveProblem = writable('');

/** test seam: persist outside an export too */
let persistOverride = /** @type {boolean | null} */ (null);
const persisting = () => persistOverride ?? exportMode;

/** the game's save key: the export's permanent game id, else its bundle id, else the scene's name */
function gameId() {
	return exportConfig?.gameId || exportConfig?.id || 'scene';
}

/** the scene this player stands in (a primed levels.js; '' before it loaded) */
let levelsRef = /** @type {any} */ (null);
async function sceneNow() {
	levelsRef ??= await import('../levels.js');
	return /** @type {any} */ (get(levelsRef.currentLevel))?.name ?? '';
}

/** reached a Checkpoint object (play.js, the rising edge) @param {any} cp */
export async function reachCheckpoint(cp) {
	const name = String(cp?.name || cp?.uuid || '');
	const scene = await sceneNow();
	const prev = get(checkpointPoint);
	if (prev?.kind === 'checkpoint' && prev.name === name && prev.scene === scene) return false;
	const spawn = spawnOfObject(cp);
	setPlayerSpawn(spawn, { teleport: false });
	checkpointPoint.set({ kind: 'checkpoint', name, scene, spawn });
	if (cp?.userData?.checkpoint?.show !== false) checkpointFlash.set({ name: cp?.userData?.checkpoint?.label || 'Checkpoint', at: Date.now() });
	await saveProgress();
	return true;
}

/** came through a portal: where it landed this player counts as a checkpoint @param {any} target */
export async function notePortalPassed(target) {
	// the level's own landing, whatever a module set after it (roadmap 112: one start per owner)
	const spawn = /** @type {any} */ (runtimeStartsNow().find((s) => s.owner === LEVELS_SPAWN_OWNER));
	const scene = await sceneNow();
	checkpointPoint.set({
		kind: 'portal',
		name: String(target?.spawn ?? ''),
		scene,
		spawn: spawn?.owner === LEVELS_SPAWN_OWNER ? { position: [...spawn.position], yaw: spawn.yaw ?? 0 } : null
	});
	await saveProgress();
}

/** a level hop with no portal (a Next level node): the old scene's checkpoint no longer applies */
export function forgetCheckpoint() {
	checkpointPoint.set(null);
}

/** Back to checkpoint: THIS player, now. Falls back to the level start. */
export function respawnAtCheckpoint() {
	const point = get(checkpointPoint);
	if (point?.spawn) return setPlayerSpawn(point.spawn);
	return respawnNow();
}

/** the record saved for this player now */
export async function buildSave() {
	const table = sceneLevelsTable();
	const vars = get(gameState)?.vars ?? {};
	const score = kit.doc()?.slices?.score ?? null;
	const point = get(checkpointPoint);
	const kept = captureKept(table, { vars, score });
	// a game with no keep list keeps EVERYTHING (keep.js's own rule: no list = the whole game state carries),
	// so its save holds all its variables, at a checkpoint and in a slot
	if (!hasKeepList(table)) kept.vars = { ...vars };
	return {
		v: SAVE_VERSION,
		game: gameId(),
		level: kit.impls.levels?.current?.() ?? '',
		scene: await sceneNow(),
		point: point ? { kind: point.kind, name: point.name, spawn: point.spawn } : null,
		kept,
		at: Date.now()
	};
}

let warned = '';
/**
 * write this player's progress (exports only, unless a test says otherwise). The editor MEASURES the save
 * without writing it, so an author whose kept variables grow past the cap reads why in the Levels panel
 * before an exported game's players lose their progress.
 */
export async function saveProgress() {
	const enc = encodeSave(await buildSave());
	if (!enc.ok) {
		saveProblem.set(enc.reason);
		if (warned !== enc.reason) console.warn('levels: ' + enc.reason);
		warned = enc.reason;
		return { ok: false, reason: enc.reason };
	}
	saveProblem.set('');
	// 92 (GC5): a save slot in use takes the checkpoint (the player chose it — in the editor too)
	const slot = get(activeSlot);
	if (slot) {
		const res = await (await import('../saveSlots.js')).writeSlot(slot, { auto: true });
		if (res.ok) toldNotStored = false;
		else if (res.reason === NOT_STORED) tellNotStored();
		return res.ok ? { ok: true, bytes: enc.bytes, slot } : { ok: false, reason: res.reason };
	}
	if (!persisting()) return { ok: false, skipped: true, bytes: enc.bytes };
	if (!safeStorage.setItem(saveKey(gameId()), enc.json)) {
		tellNotStored();
		return { ok: false, reason: NOT_STORED };
	}
	toldNotStored = false;
	return { ok: true, bytes: enc.bytes };
}

let toldNotStored = false;
/** a checkpoint the browser could not store: the player hears it once, not at every checkpoint */
function tellNotStored() {
	if (toldNotStored) return;
	toldNotStored = true;
	void import('../../stores/appStore').then((m) => m.showToast(NOT_STORED, undefined, { play: 'triangle-alert' })).catch(() => {});
}

/** the stored record, upgraded against the game as it is now (null = none) */
export function readSave() {
	const raw = safeStorage.getItem(saveKey(gameId()));
	if (!raw) return { save: null, notes: [] };
	try {
		return upgradeSave(JSON.parse(raw), sceneLevelsTable());
	} catch {
		return { save: null, notes: ['the saved progress was unreadable'] };
	}
}

/**
 * Resume the saved game (an export's boot, after its scene loaded): the level, the kept state, then the
 * checkpoint. 92 (GC5): `record` = a save slot's stored record (loaded in the editor too).
 * @param {{record?: any}} [opts] @returns {Promise<{resumed: boolean, notes: string[]}>}
 */
export async function resumeSavedGame(opts = {}) {
	if (!opts.record && !persisting()) return { resumed: false, notes: [] };
	const { save, notes } = opts.record ? upgradeSave(opts.record, sceneLevelsTable()) : readSave();
	if (!save) return { resumed: false, notes };
	const travel = await import('./travel.js');
	if (save.level) await travel.goToLevel(save.level, { transition: false });
	else if (save.scene && save.scene !== (await sceneNow())) await travel.hopTo({ scene: save.scene }, { transition: false });
	travel.restoreKept(save.kept);
	// the kept variables: a hop re-asserts them through the travel carry, a reload has no hop to do it
	const vars = withKeptVars(get(gameState)?.vars, save.kept);
	if (vars) commitGameState({ vars });
	if (save.point?.spawn) {
		checkpointPoint.set({ ...save.point, scene: await sceneNow() });
		setPlayerSpawn(save.point.spawn);
	}
	return { resumed: true, notes };
}

/** New game: forget this player's save, reset what the game keeps, go to the first level. 92 (GC5): with
 * a save slot in use the single save is not touched (it is slot 1's "Saved progress" until slot 1 is
 * written) — the new game lives in its slot. */
export async function newGame() {
	if (!get(activeSlot)) safeStorage.removeItem(saveKey(gameId()));
	checkpointPoint.set(null);
	saveProblem.set('');
	clearPlayerSpawn();
	const table = sceneLevelsTable();
	resetOwnKept(table);
	// the kept variables start over (a game-state write: shared variables, so for the whole session)
	const vars = withoutKeptVars(get(gameState)?.vars ?? {}, table);
	if (vars) commitGameState({ vars });
	const score = kit.impls.score;
	if (table?.keep?.includes('score') && score) {
		score.set(0);
		for (const id of Object.keys(kit.doc()?.slices?.score?.players ?? {})) score.set(0, id);
	}
	const first = table?.list?.[0];
	if (first) await (await import('./travel.js')).goToLevel(first.id);
	else respawnNow();
	return true;
}

let installed = false;
/** attach the kit's checkpoint calls (once, from the levels runtime) */
export function installCheckpoints() {
	if (installed) return;
	installed = true;
	kit.impls.levels?.extra?.attachProgress?.({
		respawn: () => respawnAtCheckpoint(),
		newGame: () => {
			void newGame();
			return true;
		},
		checkpoint: () => get(checkpointPoint)?.name ?? ''
	});
}

/** test seam @param {{persist?: boolean | null}} [opts] */
export function checkpointsForTest(opts = {}) {
	if ('persist' in opts) persistOverride = opts.persist ?? null;
	return { point: get(checkpointPoint), key: saveKey(gameId()), persisting: persisting() };
}
