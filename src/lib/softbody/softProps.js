// Cloth and ropes, the EAGER half: where the settings are written (one undo step, one `objectparams` message) and the
// cheap per-frame check that loads the rest (softRuntime.js) the first time a scene has a cloth or a rope.
// The settings are `userData.cloth` / `userData.rope` of a mesh; softbody/clothCore.js and ropeCore.js read them.

import { get } from 'svelte/store';
import { objectsGroup, sceneRevision, pokeScene } from '../../stores/sceneStore';
import { peers } from '../../stores/appStore';
import { recordEntry } from '../history';
import { canEditObject, warnViewerReadOnly } from '../objectPermissions';

/** @type {any} */
let live = null;
/** @type {Promise<any> | null} */
let loading = null;
/** the runtime and the maths (one lazy chunk) @returns {Promise<typeof import('./index.js')>} */
export function loadSoft() {
	loading ??= import('./index.js').then(
		(m) => (live = m),
		(err) => {
			loading = null;
			throw err;
		}
	);
	return /** @type {any} */ (loading);
}
/** the loaded half, or null (nothing soft has been seen) @returns {typeof import('./index.js') | null} */
export const softNow = () => live;

let seen = -1;
/** the sim tick's line (sim/runtime.js) @param {any} root @param {any} camera @param {number} now ms */
export function tickSoftBodies(root, camera, now) {
	if (live) return live.tickSoft(root, camera, now);
	const rev = get(sceneRevision);
	if (!root || loading || seen === rev) return;
	seen = rev;
	let any = false;
	root.traverse((/** @type {any} */ o) => {
		if (o.userData.cloth || o.userData.rope) any = true;
	});
	if (any) loadSoft().catch((err) => console.warn('[cloth] could not load', err));
}

/**
 * Make a mesh cloth or a rope, change its settings, or (null) make it a plain mesh again.
 * @param {string} uuid @param {'cloth' | 'rope'} kind @param {any} patch over what it has; null = off
 * @returns {Promise<any | null>} the settings it has now, or null
 */
export async function setSoft(uuid, kind, patch) {
	const { clothOf, ropeOf } = await loadSoft();
	const object = /** @type {any} */ (get(objectsGroup))?.getObjectByProperty('uuid', uuid);
	if (!object?.isMesh || object.isSkinnedMesh) return null;
	if (!canEditObject(object)) {
		warnViewerReadOnly();
		return null;
	}
	const had = object.userData[kind];
	const before = had ? JSON.parse(JSON.stringify(had)) : null;
	const next = patch === null ? null : (kind === 'cloth' ? clothOf : ropeOf)({ ...before, ...patch });
	if (JSON.stringify(before) === JSON.stringify(next)) return next;
	if (next) object.userData[kind] = next;
	else delete object.userData[kind];
	recordEntry({ kind: 'props', uuid, before: { [kind]: before }, after: { [kind]: next } });
	/** @type {any} */ (get(peers))?.send({ type: 'objectparams', parameter: kind, uuid, [kind]: next });
	pokeScene();
	return next;
}
