// Module SDK: api.storage (per-module, capped).
// One slice of the api object makeApi() assembles (sdk/index.js, the ONE table).

import { showToast } from '../../stores/appStore';
import { makeModuleStorage } from '../gameStorage';

/** modules already told they hit the storage cap this session (ONE toast each, never
 * one per write — a game saving every frame would otherwise bury the screen) */
const storageCapWarned = new Set();

/** @param {import('./context.js').SdkContext} ctx */
export function sdkStorage(ctx) {
	const { moduleId, moduleName } = ctx;
	return {
		/**
		 * R3a: PEER-OWNED variables (21-G4). One writer per row BY CONSTRUCTION — this api
		 * only ever writes YOUR row (`setMine`), which is what makes per-player counting
		 * immune to the shared-scope add race. Rows replicate on the presence channel,
		 * late joiners converge, a row drops with its owner's disconnect.
		 */
		/**
		 * 30 P4 (roadmap 30 fork 7): what this module remembers ON THIS DEVICE — a best
		 * score, unlocked levels, a settings choice. JSON values under
		 * `tp:mod:<moduleId>:<key>` through safeStorage (never throws: a private window or a
		 * full quota falls back to memory for the session), 256 KB per module (a `set` over
		 * it returns false and says so ONCE), LOCAL: never replicated, never in a scene
		 * file, never undone — and deliberately NOT cleared when the module is disabled or
		 * removed (a reinstall keeps your progress; `clear()` is the module's own reset).
		 * `get(key, fallback)` · `set(key, value) -> bool` · `remove(key)` · `keys()` ·
		 * `clear()` · `bytes()`.
		 */
		storage: makeModuleStorage(moduleId, {
			onOverCap: () => {
				if (storageCapWarned.has(moduleId)) return;
				storageCapWarned.add(moduleId);
				showToast(`"${moduleName}" hit its 256 KB storage limit on this device. That value was not saved.`, undefined, { play: 'triangle-alert' });
			}
		}),
	};
}

/** 34 R6 (T2): what each member does to the module's lifecycle — see SURFACE_KINDS in
 * sdk/lifecycle.js. tests/unit/moduleLifecycle.test.js holds every 'registers' member to a
 * teardown path; a member missing here fails it. */
sdkStorage.surface = {
	'storage.get': 'read',
	'storage.set': 'action',
	'storage.remove': 'action',
	'storage.keys': 'read',
	'storage.clear': 'action',
	'storage.bytes': 'read',
};
