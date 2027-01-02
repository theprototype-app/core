// "Show colliders": the two switches, and the loader of what draws them (colliderHelpers.js). The drawing is an editor's
// tool, so a page that never turns it on (every played game) never fetches it.
import { writable, get } from 'svelte/store';
import { safeStorage } from './safeStorage';

/** global toggle (scene ▸ View), LOCAL pref, default OFF */
export const showColliders = writable(
	typeof localStorage !== 'undefined' && safeStorage.getItem('showColliders') === 'true'
);
/** per-object opt-in (Inspector ▸ Physics "Show collider") — session-local,
 * NOT persisted or replicated. @type {import('svelte/store').Writable<Set<string>>} */
export const colliderVizObjects = writable(new Set());

/** Inspector ▸ Physics per-object toggle. @param {string} uuid @param {boolean} on */
export function setColliderViz(uuid, on) {
	colliderVizObjects.update((set) => {
		const next = new Set(set);
		if (on) next.add(uuid);
		else next.delete(uuid);
		return next;
	});
}

/** @type {typeof import('./colliderHelpers.js') | null} */
let live = null;
/** @type {Promise<any> | null} */
let loading = null;
const wake = () => {
	if (loading || !(get(showColliders) || get(colliderVizObjects).size)) return;
	loading = import('./colliderHelpers.js').then(
		(m) => (live = m).drawColliders(),
		() => (loading = null)
	);
};
let started = false;
export function startColliderHelpers() {
	if (started || typeof window === 'undefined') return;
	started = true;
	showColliders.subscribe((value) => {
		try {
			safeStorage.setItem('showColliders', String(value));
		} catch {}
		wake();
	});
	colliderVizObjects.subscribe(wake);
}
/** Per-frame from Scene's useTask */
export const updateColliderHelpers = () => live?.updateColliderHelpers();
