// @ts-check
// 2.0 EDIT-07: THE WINDOW REGISTRY, the open state of the windows the boot knows: key -> the store that says
// whether the window is open, how to read it, and how to open and close it. The rows (title, icon, where a window
// docks, the AI tier) are windows/windowTable.js; this module binds the stores to them. panelToggles (the toggle
// tree), dockHost (the hosted dock tabs) and windows/panelRegistry (the pop-outs) all read THIS map, so a window's
// store is named once.
//
// Static imports only, and no component loader: the play page reaches this module. The Debugger's state is bound
// in panelRegistry.js (its module is the editor's), and the dialogs' in ai/panels.js DIALOGS (their modules load on
// use); tests/unit/windowTable.test.js checks that every row of the table is bound in one of the three.
import {
	flowGraphClose,
	animationClose,
	uvEditorClose,
	shaderEditorClose,
	hudEditorClose,
	timelineClose,
	explorerClose,
	profilerClose,
	codeWorkspaceClose,
	inspectorClose,
	objectListClose,
	chatHidden,
	meshGenModalOpen
} from '../../stores/appStore';
import { statsOpen } from '../sceneBudget';
import { assetBrowserOpen } from '../cc0/assetBrowserState.js';
import { previewWindows, openPinnedPreview, closePinnedPreview } from '../fileWindows';

/** @typedef {{store: import('svelte/store').Writable<any>, isOpen: (v: any) => boolean, open: () => void, close: () => void}} WindowState */

/** a window whose store is an inverted `...Close` flag @param {import('svelte/store').Writable<boolean>} store @returns {WindowState} */
const closeFlag = (store) => ({ store, isOpen: (v) => !v, open: () => store.set(false), close: () => store.set(true) });
/** a window whose store is an `...Open` flag @param {import('svelte/store').Writable<any>} store @returns {WindowState} */
const openFlag = (store) => ({ store, isOpen: (v) => !!v, open: () => store.set(true), close: () => store.set(false) });

/** @type {Record<string, WindowState>} */
export const WINDOW_STATE = {
	flow: closeFlag(flowGraphClose),
	animation: closeFlag(animationClose),
	uv: closeFlag(uvEditorClose),
	shader: closeFlag(shaderEditorClose),
	hud: closeFlag(hudEditorClose),
	timeline: closeFlag(timelineClose),
	explorer: closeFlag(explorerClose),
	profiler: closeFlag(profilerClose),
	code: closeFlag(codeWorkspaceClose),
	inspector: closeFlag(inspectorClose),
	objects: closeFlag(objectListClose),
	stats: openFlag(statsOpen),
	// uir-chat: the AI assistant is the Assistant tab of this one window (no key of its own any more)
	chat: { store: chatHidden, isOpen: (v) => v === '', open: () => chatHidden.set(''), close: () => chatHidden.set('hidden') },
	// 47-cc0: the free CC0 asset browser
	assets: openFlag(assetBrowserOpen),
	// uir-preview: THE Preview tab, the FIRST preview window (#image-preview-window), pinned so it follows the
	// Explorer selection; its close asks before dropping unsaved image edits
	preview: { store: previewWindows, isOpen: (v) => Array.isArray(v) && v.length > 0, open: openPinnedPreview, close: closePinnedPreview },
	// uir-timeline: the Generate window (its store keeps the modal's name; a value = open, seeded)
	meshGen: { store: meshGenModalOpen, isOpen: (v) => !!v, open: () => meshGenModalOpen.update((v) => v ?? {}), close: () => meshGenModalOpen.set(null) }
};
