// 2.0 EDIT-07: the rows (key, title, icon, `pop`) are the window table's (windowTable.js) and the open state is
// windowState.js's; this module adds what only the editor may hold: the component loaders and the Debugger's state.
//
// 70 W2 — THE PANELS THAT CAN POP OUT, as data: what each is called, its icon, how its component
// loads, and the store that says (and sets) whether it is open. $lib/windows/panelHost mounts a
// registered panel in a pop-out window with `popped: true`; every component listed here takes that
// prop (it forces the floating layout and skips the main window's chrome duties: the dock slot,
// layout restore, the dock-mode arm, sidebar membership).
//
// Not here, on purpose: the Objects list (it lives inside the toolbar's Controls component), the
// phone content tabs, file previews and the Image editor (one per opened file) — they stay in the
// main window.
import { derived, get } from 'svelte/store';
import { debugOpen, setDebugOpen } from '../flowDebug';
import { DOCK_TITLES } from '../bottomDock';
import { inspectorPanelTitle } from '../sidebars';
import { LOADERS as LAZY } from '../lazyPanels.js';
import { WINDOWS, WINDOW_BY_KEY } from './windowTable.js';
import { WINDOW_STATE } from './windowState.js';

/**
 * @typedef {{
 *   key: string,
 *   title: () => string,
 *   icon: string,
 *   load: () => Promise<any>,
 *   wrap?: 'flow',
 *   isOpen: import('svelte/store').Readable<boolean>,
 *   open: () => void,
 *   close: () => void
 * }} PanelEntry
 */

/** how each pop-out's component loads. The dock windows that load on first open share lazyPanels' loaders (one
 * import() per body); the rest are named here, where only the editor reaches them.
 * @type {Record<string, () => Promise<any>>} */
const LOADERS = {
	...LAZY,
	flow: () => import('../../components/Flow.svelte'),
	explorer: () => import('../../components/editors/Explorer.svelte'),
	profiler: () => import('../../components/editors/Profiler.svelte'),
	code: () => import('../../components/editors/CodeWorkspace.svelte'),
	inspector: () => import('../../components/menu/Inspector.svelte'),
	debugger: () => import('../../components/editors/FlowDebugger.svelte'),
	chat: () => import('../../components/menu/chat/Chat.svelte') // uir-chat: Session | Assistant
};

/** the open state of a pop-out: windowState's, and the Debugger's own @param {string} key */
function stateOf(key) {
	if (key === 'debugger') return { isOpen: debugOpen, open: () => setDebugOpen(true), close: () => setDebugOpen(false) };
	const st = WINDOW_STATE[key];
	return { isOpen: derived(st.store, (v) => st.isOpen(v)), open: st.open, close: st.close };
}

/** @type {PanelEntry[]} */
const ENTRIES = WINDOWS.filter((w) => w.pop).map((w) => ({
	key: w.key,
	// the Inspector's name is live (Properties / Configure Scene / File)
	title: w.key === 'inspector' ? () => get(inspectorPanelTitle) : () => w.title,
	icon: w.icon,
	load: LOADERS[w.key],
	...(w.lazy?.flow ? { wrap: /** @type {'flow'} */ ('flow') } : {}),
	...stateOf(w.key)
}));

/** key -> entry */
export const PANELS = /** @type {Record<string, PanelEntry>} */ (Object.fromEntries(ENTRIES.map((e) => [e.key, e])));
/** every poppable key, in menu order */
export const POPPABLE = ENTRIES.map((e) => e.key);

/** @param {string} key */
export function isPoppable(key) {
	return Object.hasOwn(PANELS, key);
}

/** every panel's name, live (the Inspector's is Properties / Configure Scene / File): the window chrome
 * and the popups' document titles follow it */
export const panelTitles = derived(inspectorPanelTitle, () => /** @type {Record<string, string>} */ (Object.fromEntries(ENTRIES.map((e) => [e.key, e.title()]))));

/** the panel's name (a tab label, a window title) @param {string} key */
export function panelTitle(key) {
	return PANELS[key]?.title() ?? DOCK_TITLES[key] ?? WINDOW_BY_KEY[key]?.title ?? key;
}

/** is the panel open (anywhere)? @param {string} key */
export function panelIsOpen(key) {
	const e = PANELS[key];
	return !!e && get(e.isOpen);
}
