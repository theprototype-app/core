// play-boot-room: THE EDITOR'S VIEWPORT TOOLS, OFF THE PLAY BOOT. Scene.svelte runs on both pages and used to import
// the element snap engine, the terrain sculpt brush and the scatter instance editor statically, so /play booted them
// (~48 KB raw, ~12 KB gz with terrainPaint, meshCommit and the scatter helpers) although no player can start them.
//
// THE CONTRACT: each of those modules hands its own namespace in here at the end of its evaluation (adoptEditorTool),
// and the editor boots them (src/lib/editorTools.js, imported by App.svelte), so in the editor every accessor below
// answers before Scene mounts: the same modules at the same moments as before. On /play nothing imports them, the
// accessors answer null and the stand-in stores stay empty: every viewport branch that needs a tool already waits on
// an editor mode (a sculpt session, a snap-anchor pick, a gizmo drag, the measure tool) that /play never enters.
// Any other way in (a lazy panel, debugHooks, an agent tool) adopts the same way, so the accessors follow it.
import { readable } from 'svelte/store';

/** @type {{ snap: typeof import('./snapEngine') | null, sculpt: typeof import('./terrainSculpt') | null, scatter: typeof import('./scatterEdit') | null }} */
const tools = { snap: null, sculpt: null, scatter: null };

/** @param {'snap' | 'sculpt' | 'scatter'} name @param {any} ns the module namespace */
export function adoptEditorTool(name, ns) {
	tools[name] = ns;
}

/** snapEngine.js, or null (not loaded: /play) */
export const snapTool = () => tools.snap;
/** terrainSculpt.js, or null */
export const sculptTool = () => tools.sculpt;
/** scatterEdit.js, or null */
export const scatterTool = () => tools.scatter;

/** the sculpt brush's lazy SpatialHash (terrainSculpt's sculptHashReady). The import() stays in this boot module so the
 * chunk grouping keeps the hash with the other small lazy leaves of the boot group, as before (no build file of its own). */
export const loadSculptHash = () => import('./sculptHash.js');

const NONE = readable(null);
const OFF = readable(false);
/** the sculpt session store (terrainSculpt's sculptObject), or an empty stand-in. Read it after boot (a component's
 * init, a handler): the editor has adopted by then. */
export const sculptObjectStore = () => tools.sculpt?.sculptObject ?? NONE;
/** the snap-anchor pick mode store (snapEngine's snapAnchorPicking), or an off stand-in */
export const snapAnchorPickingStore = () => tools.snap?.snapAnchorPicking ?? OFF;
