// The room's "Files added to a scene:" setting (owner, 18 Dec). A file that reaches the session because a
// scene uses it (a texture, the scene's music, a HUD image: assetShare's push) is
//   'session' (Whole session, the DEFAULT and the behaviour before): it gets a library row, so anyone in the
//             session can see it and ask for it by hash, whatever scene they stand in;
//   'scene'   (Only people in that scene): no library row, and its holder answers an ask for it only from a
//             peer standing in that scene. Files shared by hand in the Explorer stay session-wide either way.
//
// The HOST decides (an admin too, when a roles plugin says so), as for the lock mode: `scenefiles` {scope, at},
// latest wins on `at`, accepted only from the host or an admin, and the host's handshake carries it so a late
// joiner follows. The host's choice is remembered on its device; a guest follows the host it is with.
import { writable, get } from 'svelte/store';
import { sessionHost } from './connectionState';
import { safeStorage } from './safeStorage';
import { maySetLockMode, speaksForLockMode } from './lockMode';

/** @typedef {'session' | 'scene'} SceneFilesScope */
export const SCENE_FILES_KEY = 'session:sceneFilesScope';
/** how far ahead of our clock a stamp may be */
const SKEW_MS = 5 * 60 * 1000;

/** @param {any} s @returns {s is SceneFilesScope} */
export const isSceneFilesScope = (s) => s === 'session' || s === 'scene';

/** what this device chose the last time it set it (the host's own value) @returns {SceneFilesScope} */
function saved() {
	try {
		return safeStorage.getItem(SCENE_FILES_KEY) === 'scene' ? 'scene' : 'session';
	} catch {
		return 'session';
	}
}

const first = typeof localStorage !== 'undefined' ? saved() : 'session';
/** @type {import('svelte/store').Writable<{scope: SceneFilesScope, at: number}>} */
export const sceneFilesScope = writable({ scope: first, at: first === 'scene' ? 1 : 0 });

/** are files added to a scene for that scene's people only? */
export const sceneFilesRoomOnly = () => get(sceneFilesScope).scope === 'scene';

/** may WE set it? the host (or alone), or an admin under a roles plugin: the lock mode's rule */
export const maySetSceneFilesScope = () => maySetLockMode();

/** @type {((data: any) => void) | null} */
let sender = null;

/** @param {SceneFilesScope} scope @param {number} at */
function adopt(scope, at) {
	const now = get(sceneFilesScope);
	if (now.scope === scope && now.at === at) return;
	sceneFilesScope.set({ scope, at });
}

/** Set the room's value (the host's Settings row). @param {any} scope @returns {boolean} false = not ours to set */
export function setSceneFilesScope(scope) {
	if (!isSceneFilesScope(scope) || !maySetSceneFilesScope()) return false;
	const at = Math.max(Date.now(), get(sceneFilesScope).at + 1);
	adopt(scope, at);
	try {
		if (get(sessionHost) === null) safeStorage.setItem(SCENE_FILES_KEY, scope);
	} catch {}
	sender?.({ type: 'scenefiles', scope, at });
	return true;
}

/** A `scenefiles` from `from` @param {any} data @param {string} from */
export function applySceneFilesScope(data, from) {
	if (!isSceneFilesScope(data?.scope) || !speaksForLockMode(from)) return;
	const at = Math.min(Number(data.at), Date.now() + SKEW_MS);
	if (!Number.isFinite(at) || at <= get(sceneFilesScope).at) return;
	adopt(data.scope, at);
}

/** what the host's handshake carries (null = the default never set: older peers see nothing new) */
export function sceneFilesScopeMessage() {
	const m = get(sceneFilesScope);
	return m.at ? { type: 'scenefiles', scope: m.scope, at: m.at } : null;
}

let started = false;
/**
 * The wire, and the room it belongs to (peerHandler's constructor; idempotent). A different host (or none: we
 * left, or we host) is a different room: a guest starts from the default and takes the host's value from its
 * handshake; hosting (or alone) we are back on our own saved choice.
 * @param {(data: any) => void} send
 */
export function startSceneFilesScope(send) {
	sender = send;
	if (started) return;
	started = true;
	let lastHost = /** @type {any} */ (undefined);
	sessionHost.subscribe((hostId) => {
		if (lastHost !== undefined && hostId !== lastHost) {
			const own = hostId === null ? saved() : 'session';
			adopt(own, own === 'scene' ? Math.max(1, get(sceneFilesScope).at + 1) : 0);
		}
		lastHost = hostId;
	});
}

/** for the unit test: back to a fresh page */
export function resetSceneFilesScopeForTest() {
	sceneFilesScope.set({ scope: 'session', at: 0 });
}
