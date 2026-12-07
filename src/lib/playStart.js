// play-start-choice (owner design, 2 Dec 2026): WHERE PLAY STARTS ON THIS DEVICE. A per-DEVICE editor preference,
// never in the scene file, never sent: published games, play links, guests and VR always start on the scene's own
// start point; a scene that lets the player fly is untouched.
//   start  the scene's start point (the default whenever the scene has one): the one the game would give you
//          (spawnPick's rule, a level's spawn), or the one picked in the Play menu's "Start at" list
//   here   WHERE I AM: the feet on the first surface straight under the editor camera (above a roof = the roof)
//   look   WHERE I LOOK: the surface under the centre of the view (no hit = where I am)
// No start point in the scene = where I am. "Play here" is the one-round command = the non-pawn choice last picked.
// One store, three places: the Play button's right-click / long-press rows, Settings, Configure Scene ("Only you").
// A LEAF (svelte/store + safeStorage): playHere, the menus, Settings and the Inspector all read it.
import { writable, get } from 'svelte/store';
import { safeStorage } from './safeStorage';
import { normalizeStartMark } from './startSettings';

/** @typedef {'start' | 'here' | 'look'} StartChoice */
/** @type {StartChoice[]} */
export const START_CHOICES = ['start', 'here', 'look'];
/** the words every control uses */
export const START_LABELS = /** @type {Record<StartChoice, string>} */ ({ start: 'Start point', here: 'Where I am', look: 'Where I look' });
export const START_HINTS = /** @type {Record<StartChoice, string>} */ ({
	start: "The scene's start point (where the game puts a player). A scene without one starts where you are.",
	here: 'Feet on the first surface straight under your view: above a roof, on the roof.',
	look: 'On the surface at the centre of your view; looking at nothing, where you are.'
});

const FROM_KEY = 'tp-play-start-from';
const HERE_KEY = 'tp-play-here-from';
const PICK_KEY = 'tp-play-start-at';
/** how many "Start at" picks this device remembers across scenes */
const PICKS_KEPT = 40;

/** @param {any} v @returns {v is StartChoice} */
export const isStartChoice = (v) => START_CHOICES.includes(v);

/** @param {string} key @param {StartChoice} dflt @returns {StartChoice} */
function readChoice(key, dflt) {
	try {
		const v = typeof localStorage !== 'undefined' ? safeStorage.getItem(key) : null;
		return isStartChoice(v) ? v : dflt;
	} catch {
		return dflt;
	}
}
/** @returns {string[]} */
function readPicks() {
	try {
		const raw = typeof localStorage !== 'undefined' ? safeStorage.getItem(PICK_KEY) : null;
		const list = raw ? JSON.parse(raw) : [];
		return Array.isArray(list) ? list.filter((k) => typeof k === 'string').slice(0, PICKS_KEPT) : [];
	} catch {
		return [];
	}
}
/** @param {string} key @param {string} value */
function write(key, value) {
	try {
		if (typeof localStorage !== 'undefined') safeStorage.setItem(key, value);
	} catch {
		/* a device that cannot keep it keeps it for this page */
	}
}

/** where an ordinary Play starts on this device */
export const playStartFrom = writable(readChoice(FROM_KEY, 'start'));
/** what "Play here" does: the non-pawn choice last picked (default where I am) */
export const playHereFrom = writable(/** @type {'here' | 'look'} */ (readChoice(HERE_KEY, 'here') === 'look' ? 'look' : 'here'));
/** the "Start at" picks, newest first: start-point object uuids (a scene's own are found among them) */
export const startAtPicks = writable(readPicks());

/**
 * THE ONE WRITE of the preference (the menus, Settings, Configure Scene). A non-pawn choice also becomes what Play here
 * does. Never called by an AI tool: the preference is this device's (ASK ONCE tier); a tool passes its start per run.
 * @param {any} choice @returns {boolean}
 */
export function setPlayStartFrom(choice) {
	if (!isStartChoice(choice)) return false;
	playStartFrom.set(choice);
	write(FROM_KEY, choice);
	if (choice !== 'start') {
		playHereFrom.set(choice);
		write(HERE_KEY, choice);
	}
	return true;
}

/**
 * Pick a start point of THIS scene for the next Plays ("Start at"), or Auto (null). `sceneKeys` = every start point
 * of the scene now: a pick of this scene replaces the scene's earlier one.
 * @param {string | null} key @param {string[]} sceneKeys
 */
export function setStartAt(key, sceneKeys) {
	const mine = new Set(sceneKeys);
	const rest = get(startAtPicks).filter((k) => !mine.has(k) && k !== key);
	const next = (key ? [key, ...rest] : rest).slice(0, PICKS_KEPT);
	startAtPicks.set(next);
	write(PICK_KEY, JSON.stringify(next));
}

/** the "Start at" pick among this scene's start points, or null = Auto (none picked, or the picked one is gone)
 * @param {string[]} sceneKeys @returns {string | null} */
export function startAtPick(sceneKeys) {
	const mine = new Set(sceneKeys);
	return get(startAtPicks).find((k) => mine.has(k)) ?? null;
}

/**
 * THE ONE SOURCE of start points (roadmap 112 'Starts by rule' swaps it here): is this scene object a start point?
 * Today: an object marked `userData.spawnPoint` (spawnPick's marks). playHere.startPoints() (the Start at list,
 * "Play from this start") and the object menu's row read start points only through this.
 * @param {any} object @returns {boolean}
 */
export function isStartPointObject(object) {
	return normalizeStartMark(object?.userData?.spawnPoint) != null;
}

/**
 * THE RULE of an ordinary Play in the editor (pure): what it starts from.
 *   'spawn' the scene's start point by the game's own rule (the ordinary Play of before)
 *   'pick'  the start point picked in "Start at"   'here' / 'look' the editor view
 * A start that is not the editor's (published, a play link, a guest, VR) or a scene that lets the player fly never
 * asks: the caller does not call this (playHere.editorStartApplies).
 * @param {{pref: any, hasSpawn: boolean, pick?: string | null, levelSpawn?: boolean}} facts
 * @returns {'spawn' | 'pick' | 'here' | 'look'}
 */
export function ordinaryStart({ pref, hasSpawn, pick = null, levelSpawn = false }) {
	const choice = isStartChoice(pref) ? pref : 'start';
	if (choice !== 'start') return choice;
	if (!hasSpawn) return 'here';
	// a level's spawn (a module's runtime spawn) wins over a "Start at" pick: it is the game's own start
	return pick && !levelSpawn ? 'pick' : 'spawn';
}
