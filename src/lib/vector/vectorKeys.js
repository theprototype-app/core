// 102-boot-diet-4: what of vector shapes the EDITOR'S BOOT keeps. vectorBoot.js (the VR radial rows, the pen / point
// key rows) is a lazy module now, riding the object menu's chunk (objectMenu.js imports it: no new file).
//
// KEPT HERE, because a first press must never be dropped and Ctrl+K must list them on its first open:
//   - the rows that ACT: Alt+V Draw shapes and the four Shapes order keys (their actions were lazy already);
//   - the extrude watch: one selected shape or text gets the extrude arrow (vectorExtrude.js loads on the selection).
// LOADED ON FIRST USE, vectorBoot.js (loadVectorBoot), on whichever comes first:
//   - the first context menu (the same chunk: objectMenu.js imports vectorBoot.js),
//   - the first vector shape in the scene (vectorGate's core chunk loaded) or a shape / text selected,
//   - the first vector tool or point edit (until the rows land, vectorTool.js / vectorEdit.js answer a press to the
//     row's default key, so a first press is never dropped),
//   - entering VR (the radial's Shapes / Pen / Extrude rows), opening Settings or the `?` sheet (the key rows listed),
//   - the editor's idle prefetch (panelPrefetch.js fetches the object menu's chunk).
// A load that fails is retried by the next trigger (nothing latches).
import { get } from 'svelte/store';
import { selectedObject, selectedObjects, objectsGroup, isVRMode } from '../../stores/sceneStore';
import { settingsOpen } from '../../stores/appStore';
import { isVectorObject, toggleVectorTool, vectorTool, vectorEditObject, vectorCoreLoaded } from './vectorGate.js';
import { loadObjectMenu } from '../objectMenuLazy.js';
import { registerDebugHook } from '../debugHookRegistry.js';

/** @type {Promise<any> | null} */
let loading = null;

/** vectorBoot.js, once (again after a failure). It rides the object menu's chunk (objectMenu.js imports it), so this
 * IS the object menu's load: one lazy file for both */
export function loadVectorBoot() {
	loading ??= loadObjectMenu().catch(() => {
		loading = null; // objectMenuLazy said why
	});
	return loading;
}

/** the rows that act, exported for the unit test (the keys are the registry's defaults) */
export const VECTOR_ACTION_SHORTCUTS = [
	{ id: 'tools.draw-shapes', keys: 'Alt+V', group: 'Tools', scope: 'viewport', label: 'Draw shapes (rectangle, ellipse, star, polygon, pen)', action: () => void toggleVectorTool() },
	...[
		['front', 'Ctrl+Alt+]', 'Bring to front'],
		['forward', 'Ctrl+]', 'Bring forward'],
		['backward', 'Ctrl+[', 'Send backward'],
		['back', 'Ctrl+Alt+[', 'Send to back']
	].map(([op, keys, label]) => ({
		id: 'vector.order-' + op,
		keys,
		group: 'Shapes',
		scope: 'viewport',
		label: `Shapes: ${label.toLowerCase()} on their plane`,
		action: () => {
			if (!isVectorObject(get(selectedObject))) return;
			void import('./vectorArrange.js').then((m) => m.orderShapes(/** @type {any} */ (op)));
		}
	}))
];

// 64-extrude: one selected shape or text gets the extrude arrow (the chunk watches from then on and
// stops by itself when the selection moves on)
selectedObjects.subscribe((list) => {
	const id = Array.isArray(list) && list.length === 1 ? list[0] : null;
	const o = /** @type {any} */ (
		id ? get(objectsGroup)?.getObjectByProperty('uuid', /** @type {any} */ (id)?.uuid ?? id) : null
	);
	if (o?.isMesh && (isVectorObject(o) || o.userData?.textPath)) {
		void import('./vectorExtrude.js').then((m) => m.watchExtrude());
		void loadVectorBoot();
	}
});

/** @param {any} on */
const when = (on) => on && void loadVectorBoot();
if (typeof window !== 'undefined') {
	for (const store of [vectorCoreLoaded, vectorTool, vectorEditObject, isVRMode, settingsOpen]) store.subscribe(when);
}

// a dynamic import, the checkpoints precedent: shortcuts sits in history's import family
void import('../shortcuts').then(({ registerShortcut, cheatSheetOpen }) => {
	VECTOR_ACTION_SHORTCUTS.forEach((row) => registerShortcut(row));
	if (typeof window !== 'undefined') cheatSheetOpen.subscribe(when);
});

registerDebugHook('vectorKeys', { loadVectorBoot, VECTOR_ACTION_SHORTCUTS });
