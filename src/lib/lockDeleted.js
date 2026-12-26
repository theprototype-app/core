// The locks of objects that are gone. A deleted object's row used to stay in the lock table, and a person who joined
// later was handed its id. It is left out of what a newcomer gets at once, and dropped a little later: a replace
// (convert, undo, a new file for a model) deletes and adds the SAME id, and nobody may lose their hold on that object.
import { get } from 'svelte/store';
import { lockedObjects, objectsGroup } from '../stores/sceneStore';
import { dropMyLocks } from './lockHeld';

/** how long a replace has to bring the object back */
export const GONE_GRACE_MS = 10000;
const GONE_MAX = 5000;

/** deleted here, newest last: when its row may go (0 = it went; the id stays known, a late claim may name it) @type {Map<string, number>} */
const gone = new Map();
/** is this object still on its way (a queue, a file being read)? Its row waits. @type {Set<(uuid: string) => boolean>} */
export const stillArriving = new Set();
/** @type {any} */
let timer = null;

/** @param {string} uuid */
const isHere = (uuid) => !!(/** @type {any} */ (get(objectsGroup))?.getObjectByProperty('uuid', uuid));

/** `object` leaves the scene, with everything inside it. Call it BEFORE the removal. `wiped`: the whole scene goes and
 * its lock table with it, so no row waits to be dropped (whoever comes back to this scene is told the locks again).
 * @param {any} object @param {boolean} [wiped] */
export function noteDeleted(object, wiped = false) {
	const at = wiped ? 0 : Date.now() + GONE_GRACE_MS;
	object?.traverse?.((/** @type {any} */ o) => {
		gone.delete(o.uuid);
		gone.set(o.uuid, at);
	});
	while (gone.size > GONE_MAX) gone.delete(/** @type {string} */ (gone.keys().next().value));
	if (!wiped) timer ??= setTimeout(sweep, GONE_GRACE_MS + 50);
}

/** Lock rows as a newcomer may get them: none of an object deleted here. One that is only not here YET stays.
 * @template {any[]} T @param {T[]} rows @returns {T[]} */
export const rowsOfLiving = (rows) => (gone.size ? rows.filter((row) => !gone.has(row?.[1]) || isHere(row[1])) : rows);

function sweep() {
	timer = null;
	const now = Date.now();
	/** @type {Set<string>} */
	const drop = new Set();
	let next = Infinity;
	for (const [uuid, at] of gone) {
		if (!at) continue;
		if (at > now) next = Math.min(next, at);
		else if ([...stillArriving].some((waits) => waits(uuid))) next = Math.min(next, now + GONE_GRACE_MS);
		else if (isHere(uuid)) gone.delete(uuid); // it came back: its row holds
		else {
			drop.add(uuid);
			gone.set(uuid, 0);
		}
	}
	if (next < Infinity) timer = setTimeout(sweep, next - now + 50);
	if (!drop.size) return;
	const rows = get(lockedObjects) ?? [];
	const left = rows.filter((/** @type {any} */ row) => !drop.has(row[1]));
	if (left.length !== rows.length) lockedObjects.set(left);
	dropMyLocks([...drop]);
}
