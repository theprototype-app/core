// A MODEL TOO LARGE FOR A STEP'S JSON keeps its undo: the create / delete step holds the object itself, and it goes back
// to the peers the way a placed model does. Loaded with the editor only (editorTools.js): it registers itself with
// history.js, which is in the play page's first load and stays small.
import { get } from 'svelte/store';
import { peers } from '../stores/appStore';
import { registerHeldModels, SNAPSHOT_LIMIT } from './history.js';
import { hasAnimatedImport, sendAnimatedImport } from './animatedImports';
import { sendObject, sendObjects } from './commandsHandler.svelte.js';

/** a heavy model's create / delete step holds the OBJECT itself, up to this many bytes of geometry and pictures (what
 * HISTORY_BYTES counts for it) */
export const HELD_OBJECT_LIMIT = 96 * 1024 * 1024;
/** what an object with nothing in it takes, about */
const NODE_BYTES = 1000;

/**
 * What a create / delete step would hold if it kept the object itself: its bytes, and whether it must (`heavy`: its
 * JSON is sure to be over SNAPSHOT_LIMIT, at two characters a number, so it is not written to find out). null = never kept as an object: something in it is more than groups,
 * meshes and plain textures (a rig, a clip, a splat, a light, a camera), whose own code restores it.
 * Measured on the object, never read from what it says about itself: any peer writes userData.
 * @param {any} root @returns {{bytes: number, heavy: boolean} | null}
 */
export function heldObjectCost(root) {
	const saidIn = (/** @type {any} */ o) => (o.userData && Object.keys(o.userData).length ? JSON.stringify(o.userData).length : 0);
	let bytes = 0, numbers = 0, said = 0, plain = true;
	const seen = new Set();
	const once = (/** @type {any} */ o) => !!o && !seen.has(o) && !!seen.add(o);
	root.traverse((/** @type {any} */ o) => {
		bytes += NODE_BYTES;
		said += saidIn(o);
		if (o.isSkinnedMesh || o.isInstancedMesh || o.animations?.length || o.userData?.splat || !['Group', 'Object3D', 'Mesh'].includes(o.type)) plain = false;
		if (once(o.geometry)) {
			said += saidIn(o.geometry);
			if (Object.keys(o.geometry.morphAttributes ?? {}).length) plain = false;
			for (const a of [...Object.values(o.geometry.attributes ?? {}), o.geometry.index]) {
				const array = /** @type {any} */ (a)?.array;
				if (!once(array)) continue;
				bytes += array.byteLength ?? 0;
				if (!o.geometry.parameters) numbers += array.length; // a sphere's JSON is its recipe, not its numbers
			}
		}
		for (const m of Array.isArray(o.material) ? o.material : [o.material])
			if (once(m)) {
				said += saidIn(m);
				for (const t of Object.values(m)) {
					if (!(/** @type {any} */ (t)?.isTexture) || !once(t)) continue;
					said += saidIn(t);
					// a cube texture has six
					for (const image of [/** @type {any} */ (t).image].flat()) if (once(image)) bytes += image.data?.byteLength ?? (image.width || 0) * (image.height || 0) * 4;
				}
			}
	});
	// its userData alone over the limit is no model to hold (any peer writes that)
	return plain && said <= SNAPSHOT_LIMIT ? { bytes: bytes + said * 2, heavy: numbers * 2 > SNAPSHOT_LIMIT } : null;
}

// an undone delete (or a redone create) of a heavy model: the object itself, sent the way a placed model is
registerHeldModels({
	cost: heldObjectCost,
	limit: HELD_OBJECT_LIMIT,
	send(object, parentUuid) {
		const peer = get(peers), under = parentUuid ?? undefined;
		if (hasAnimatedImport(object.uuid)) sendAnimatedImport(peer, object);
		else if (object.type === 'Group') sendObjects(/** @type {any} */ (null), object, { groupparent: under });
		else sendObject(peer, { children: [object] }, under);
	}
});
