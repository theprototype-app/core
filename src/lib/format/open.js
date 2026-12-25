// THE ONE DOOR a scene payload comes in through: parse + shape check + size guard + inflate +
// upgrade (format/upgrades.js). A file, a cloud save, a project's inner scene, a stored session,
// a checkpoint: each reader calls this once, so an upgrade step can never run at some doors only.
//
// A LEAF: imports only other leaves.

import { inflateSharedGeometries } from '../sharedGeometry.js';
import { inflateSharedPictures } from '../sharedPictures.js';
import { upgradePayload } from './upgrades.js';

/** does it look like a scene payload at all? @param {any} payload */
export function isSessionPayload(payload) {
	return !!payload && typeof payload === 'object' && Array.isArray(payload.objects);
}

/**
 * Open a scene payload: the newest shape comes back, whatever app version wrote the input.
 *
 * - a STRING is a `session.json` text: parsed and shape-checked; anything that is not a scene
 *   throws 'not a session file' (as a bad JSON text throws its SyntaxError);
 * - an OBJECT is a payload that was parsed or stored earlier (IndexedDB): one that is not a scene
 *   comes back untouched, for the caller's own "no record" handling.
 *
 * Repeated meshes and pictures saved once (`sharedGeometries`, `sharedPictures`) come back where they were used, in place; a file
 * that would expand past what a whole scene may weigh throws before any copy is made.
 * @param {string | any} raw
 * @returns {any} the payload (the parsed or given object, or a new top-level object when a step changed it)
 */
export function openPayload(raw) {
	const text = typeof raw === 'string';
	const payload = text ? JSON.parse(raw) : raw;
	if (!isSessionPayload(payload)) {
		if (text) throw new Error('not a session file');
		return payload;
	}
	return upgradePayload(inflateSharedPictures(inflateSharedGeometries(payload)));
}
