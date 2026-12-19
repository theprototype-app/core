// SESSION PROJECTS (P1), the state leaf: svelte/store + safeStorage + the pure core, so the Connect drawer,
// the Explorer and the shared index can read it without pulling the session runtime (sessionProject.js)
// into the boot graph.
//
// `sessionProjectRecord` is the host's remembered project ({id, name, room, at, asked}), kept on this device:
// a reload inside the rejoin window comes back to the same room and finds it; next day Connect offers it.
// `activeSessionProject` is the project a session is working in RIGHT NOW (set while we host with it,
// cleared on leave): it decides the Explorer's top mount, where new files land and what "This project" shows.
import { writable, get } from 'svelte/store';
import { safeStorage } from './safeStorage';
import { cleanRecord } from './sessionProjectCore.js';

export const SESSION_PROJECT_KEY = 'session:project';

function saved() {
	try {
		return cleanRecord(JSON.parse(safeStorage.getItem(SESSION_PROJECT_KEY) ?? 'null'));
	} catch {
		return null;
	}
}

/** @type {import('svelte/store').Writable<ReturnType<typeof cleanRecord>>} */
export const sessionProjectRecord = writable(typeof localStorage !== 'undefined' ? saved() : null);

/** @param {any} rec */
export function setSessionProjectRecord(rec) {
	const next = cleanRecord(rec);
	sessionProjectRecord.set(next);
	if (next) safeStorage.setItem(SESSION_PROJECT_KEY, JSON.stringify(next));
	else safeStorage.removeItem(SESSION_PROJECT_KEY);
}

/** @type {import('svelte/store').Writable<{id: string, name: string} | null>} */
export const activeSessionProject = writable(null);

/** the active project's id, or '' @returns {string} */
export function activeProjectId() {
	return get(activeSessionProject)?.id ?? '';
}
