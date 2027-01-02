// boot-room-3: WHAT ONLY THE EDITOR CAN RUN, CALLED FROM CODE A PLAY PAGE ALSO STARTS WITH. The shortcut table
// (shortcuts.js) and the Add menu's rows (addObjects.js) are loaded by /play too, but their panel keys, the quick AI
// prompt key and the Generate row run in the editor alone. Importing what those call (the window code, the tool registry
// with the AI provider lists) put ~25 KB gz on every player's start. Now they ask this leaf, and the editor's App
// imports editorDoorParts.js, which fills it before anything can be pressed. The calls stay synchronous: no import() on
// a key press, so no wait and nothing that can fail to load. Keep this file free of imports.

/** @typedef {typeof import('./editorDoorParts.js').parts} EditorParts */

/** @type {EditorParts | null} */
let parts = null;

/** called once, by editorDoorParts.js @param {EditorParts} p */
export function fillEditorDoor(p) {
	parts = p;
}

/** The editor's own functions. Only code the editor alone runs may ask. @returns {EditorParts} */
export function editorDoor() {
	if (!parts) throw new Error('editorDoor: this runs in the editor only (App.svelte imports editorDoorParts.js)');
	return parts;
}
