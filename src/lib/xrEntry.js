// WHAT A HEADSET SESSION IS ASKED WITH: the one place that says which mode and which features, for every way in (our Enter VR / AR
// buttons, the headset browser's own offer, a session granted over a page change). Plain VR asks for little: every extra is one more
// question at the first entry. A LEAF (safeStorage only): the start pages import it.
import { safeStorage } from './safeStorage';

/** the saved rooms (colocationAnchors.js) @type {string} */
export const ROOMS_KEY = 'colocation-anchors-v1';
/** set when somebody lined up a shared room in a session that could not remember it @type {string} */
export const WANTS_ROOM_KEY = 'colocation-wants-anchor';
/** set once this device scanned its room, or asked to in a session without room data; nothing clears it @type {string} */
export const SCANS_ROOM_KEY = 'room-scan-wanted';

const BASE = ['local-floor', 'bounded-floor', 'hand-tracking', 'layers', 'depth-sorted-layers'];
const ROOM = ['anchors', 'plane-detection', 'hit-test', 'mesh-detection'];

/** @type {() => string | null} the room key of this page (colocation.js registers it) */
let roomKeyNow = () => null;
/** @param {() => string | null} fn */
export function registerRoomKey(fn) {
	roomKeyNow = fn;
}

/** does this device use a shared room: one is saved, one is set now, or the last line-up could not be saved */
export function usesSharedRoom() {
	if (roomKeyNow() || safeStorage.getItem(WANTS_ROOM_KEY)) return true;
	try {
		return Object.keys(JSON.parse(safeStorage.getItem(ROOMS_KEY) || '{}') ?? {}).length > 0;
	} catch {
		return false;
	}
}

/** the mode follows the Play preference @param {boolean} passthrough @returns {'immersive-vr' | 'immersive-ar'} */
export const entryMode = (passthrough) => (passthrough ? 'immersive-ar' : 'immersive-vr');

/** @param {string} mode @returns {string[]} */
export function entryFeatures(mode) {
	if (mode === 'immersive-ar') return [...BASE, ...ROOM];
	return [...BASE, ...(usesSharedRoom() ? ['anchors'] : []), ...(safeStorage.getItem(SCANS_ROOM_KEY) ? ['plane-detection'] : [])];
}

/** what each session was asked with @type {WeakMap<any, string[]>} */
const asked = new WeakMap();
/** @param {any} session @param {any} init */
export function noteAsked(session, init) {
	if (session) asked.set(session, [...(init?.requiredFeatures ?? []), ...(init?.optionalFeatures ?? [])]);
}

/** The session init for a mode. The list is a getter: it is read at each entry, not once per page. @param {string} mode */
export function entryInit(mode) {
	return {
		requiredFeatures: [],
		get optionalFeatures() {
			return entryFeatures(mode);
		}
	};
}

/** Was this session started without asking for a feature (not: asked, and the person said no)? @param {any} session @param {string} feature */
export function enteredWithout(session, feature) {
	if (Array.isArray(session?.enabledFeatures) && session.enabledFeatures.includes(feature)) return false;
	const list = asked.get(session);
	return !!list && !list.includes(feature);
}

/** Ask for anchors from the next entry on. @returns {boolean} true the first time */
export function wantRoomAnchors() {
	if (safeStorage.getItem(WANTS_ROOM_KEY)) return false;
	safeStorage.setItem(WANTS_ROOM_KEY, '1');
	return true;
}

/** Plain VR asks for the room's planes from the next entry on. */
export function wantRoomScan() {
	safeStorage.setItem(SCANS_ROOM_KEY, '1');
}

/** the last room was forgotten */
export function dropRoomWish() {
	safeStorage.removeItem(WANTS_ROOM_KEY);
}
