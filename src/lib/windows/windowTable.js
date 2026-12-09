// @ts-check
// 2.0 EDIT-07: THE WINDOW REGISTRY, the pure half (a LEAF: imports nothing, so node, the unit tests, the docs
// script and the play page can all read it). ONE row per window of the app: its key, the title on its tab, its
// icon, where it lives (the bottom dock, a hosted dock tab, a phone tab, a pop-out), how its body loads, and what
// the connected AI may do with it. Every other list is DERIVED from this table:
//   bottomDock.js        DOCK_TITLES, DOCK_ICONS, FLOW_FAMILY, DOCK_FAMILY, PHONE_DOCK_TABS, HOSTED_DOCK_TABS
//   panelToggles.js      the panels a toggle opens (drag key, stored docked flag)
//   dockHost.js          the hosted windows (element, stored docked flag)
//   windows/panelRegistry.js  the panels that pop out, and every window's open state (the bound half)
//   lazyPanels.js + editors/LazyDockWindow.svelte  the dock windows that load on first open (size, place)
//   ai/panelsCore.js     the panels `show` names (id, title, tier here; description, aliases, panes in windowAiText.js)
//
// TO ADD A WINDOW: one row here, its open store in panelRegistry.js WINDOW_STATE (or ai/panels.js DIALOGS for a
// dialog whose module must stay off the boot), and tests/unit/windowTable.test.js tells you what is missing.
//
// A KEY NEVER CHANGES: saved layouts, tab groups and the stored docked flags hold it (if one ever must, the layout
// reader maps old -> new on read).
//
// THE AI TIERS (owner, 1 Dec 2026):
//   free     an editing window: `show` opens, closes, focuses and (where it docks) moves it
//   prepare  the AI may OPEN it; every button inside that sends work out, replaces the scene, installs code or
//            deletes many is the person's own press. `show` only opens and closes it and says so in its answer
//   (no `ai` at all = never named: sign-in, account, consent, connected apps, payment, settings; panelsCore BLOCKED
//    names each one with its reason)
// Moving a window to a freer tier needs a security read.

/**
 * @typedef {'toggle' | 'hosted' | 'inspector' | 'scene' | 'chat' | 'debugger' | 'dialog'} WindowVia
 * @typedef {'free' | 'prepare'} AiTier
 * @typedef {{ id: string, title: string, via: WindowVia, tier: AiTier, readOnly?: boolean }} WindowAi (its words: windowAiText.js)
 * @typedef {{
 *   key: string,
 *   title: string,
 *   icon: string,
 *   dock?: 'flow' | 'dock',
 *   phone?: boolean,
 *   hosted?: { sel: string, ls: string },
 *   toggle?: { drag: string | null, ls: string, floats?: boolean },
 *   pop?: boolean,
 *   legacy?: boolean,
 *   lazy?: { w: number, h: number, left: number, top: number, flow?: boolean },
 *   ai?: WindowAi[]
 * }} WindowRow
 *   dock    a bottom-dock view with its own docked layout: 'flow' = the node-editor family, 'dock' = the rest
 *   phone   a tab of the phone's dock (PHONE_TABS gives the order)
 *   hosted  a floating window the dock can host: its element and its stored docked flag
 *   toggle  panelToggles opens it: its dragWindow key and its stored docked flag (`floats` = floats by default)
 *   pop     it can pop out into its own browser window
 *   lazy    its body loads on first open: the placeholder's default size and place (`flow` = it needs the flow provider)
 *   legacy  no window of its own any more: a key that stored layouts and tab orders may still hold (its title and icon stay)
 *   ai      the panel(s) `show` names for it (the Chat window holds two)
 */

/** @type {WindowRow[]} */
export const WINDOWS = [
	{ key: 'flow', title: 'Node editor', icon: 'workflow', dock: 'flow', toggle: { drag: 'flowWin', ls: 'flowDocked' }, pop: true,
		ai: [
			{ id: 'flow', title: 'Flow editor', via: 'toggle', tier: 'free' }
		]
	},
	{ key: 'flowcode', title: 'Flow Code', icon: 'code', dock: 'flow' },
	{ key: 'animation', title: 'Animation', icon: 'clapperboard', dock: 'flow', toggle: { drag: 'animation', ls: 'animationDocked' }, pop: true, lazy: { w: 660, h: 460, left: 200, top: 120 },
		ai: [
			{ id: 'animation', title: 'Animation', via: 'toggle', tier: 'free' }
		]
	},
	{ key: 'uv', title: 'UV editor', icon: 'grid-3x3', dock: 'flow', toggle: { drag: 'uv', ls: 'uvDocked' }, pop: true, lazy: { w: 640, h: 460, left: 220, top: 140 },
		ai: [
			{ id: 'uv', title: 'UV editor', via: 'toggle', tier: 'free' }
		]
	},
	{ key: 'shader', title: 'Shader editor', icon: 'sparkles', dock: 'flow', toggle: { drag: 'shader', ls: 'shaderDocked' }, pop: true, lazy: { w: 720, h: 480, left: 240, top: 150, flow: true },
		ai: [
			{ id: 'shader', title: 'Shader editor', via: 'toggle', tier: 'free' }
		]
	},
	{ key: 'hud', title: 'HUD editor', icon: 'app-window', dock: 'flow', toggle: { drag: 'hud', ls: 'hudDocked' }, pop: true, lazy: { w: 680, h: 480, left: 240, top: 150 },
		ai: [
			{ id: 'hud', title: 'HUD editor', via: 'toggle', tier: 'free' }
		]
	},
	{ key: 'timeline', title: 'Timeline', icon: 'video', dock: 'flow', toggle: { drag: 'timeline', ls: 'timelineDocked' }, pop: true, lazy: { w: 760, h: 380, left: 220, top: 170 },
		ai: [
			{ id: 'timeline', title: 'Timeline', via: 'toggle', tier: 'free' }
		]
	},
	{ key: 'explorer', title: 'Explorer', icon: 'folder-open', dock: 'dock', toggle: { drag: 'explorerWin', ls: 'explorerDocked' }, pop: true,
		ai: [
			{ id: 'explorer', title: 'Explorer', via: 'toggle', tier: 'free' }
		]
	},
	{ key: 'profiler', title: 'Profiler', icon: 'activity', dock: 'dock', toggle: { drag: 'profilerWin', ls: 'profilerDocked' }, pop: true,
		ai: [
			{ id: 'profiler', title: 'Profiler', via: 'toggle', tier: 'free', readOnly: true }
		]
	},
	{ key: 'code', title: 'Code', icon: 'code', dock: 'dock', toggle: { drag: 'codeWin', ls: 'codeDocked' }, pop: true,
		ai: [
			{ id: 'code', title: 'Code', via: 'toggle', tier: 'free' }
		]
	},
	{ key: 'inspector', title: 'Inspector', icon: 'sliders-horizontal', pop: true,
		ai: [
			{ id: 'inspector', title: 'Inspector', via: 'inspector', tier: 'free' }
		]
	},
	{ key: 'properties', title: 'Properties', icon: 'sliders-horizontal', phone: true },
	{ key: 'scene', title: 'Configure Scene', icon: 'sun', phone: true,
		ai: [
			{ id: 'scene', title: 'Configure Scene', via: 'scene', tier: 'free' }
		]
	},
	{ key: 'debugger', title: 'Debugger', icon: 'bug', pop: true,
		ai: [
			{ id: 'debugger', title: 'Debugger', via: 'debugger', tier: 'free' }
		]
	},
	{ key: 'objects', title: 'Objects', icon: 'list', phone: true, hosted: { sel: '#object-list', ls: 'objectListDocked' }, toggle: { drag: null, ls: 'objectListDocked', floats: true },
		ai: [
			{ id: 'objects', title: 'Objects', via: 'toggle', tier: 'free' }
		]
	},
	{ key: 'stats', title: 'Statistics', icon: 'gauge', phone: true, hosted: { sel: '#stats-window', ls: 'statsDocked' },
		ai: [
			{ id: 'stats', title: 'Statistics', via: 'hosted', tier: 'free', readOnly: true }
		]
	},
	{ key: 'chat', title: 'Chat', icon: 'message-square', phone: true, hosted: { sel: '#chat-window', ls: 'chatDocked' }, pop: true,
		ai: [
			{ id: 'chat', title: 'Chat', via: 'chat', tier: 'free' },
			{ id: 'assistant', title: 'Assistant', via: 'chat', tier: 'free' }
		]
	},
	{ key: 'assets', title: 'Free assets', icon: 'package-open', phone: true, hosted: { sel: '#asset-browser-window', ls: 'assetBrowserDocked' },
		ai: [
			{ id: 'assets', title: 'Free assets', via: 'hosted', tier: 'free' }
		]
	},
	{ key: 'preview', title: 'Preview', icon: 'eye', hosted: { sel: '#image-preview-window', ls: 'previewDocked' },
		ai: [
			{ id: 'preview', title: 'Preview', via: 'hosted', tier: 'free' }
		]
	},
	{ key: 'meshGen', title: 'Generate 3D', icon: 'wand-sparkles', hosted: { sel: '#mesh-gen-window', ls: 'meshGenDocked' } },
	{ key: 'notes', title: 'Notes', icon: 'sticky-note', phone: true,
		ai: [
			{ id: 'notes', title: 'Notes', via: 'dialog', tier: 'free' }
		]
	},
	{ key: 'layouts', title: 'Layouts', icon: 'panels-top-left', phone: true,
		ai: [
			{ id: 'layouts', title: 'Layouts', via: 'dialog', tier: 'free' }
		]
	},
	{ key: 'imageEditor', title: 'Image editor', icon: 'image', legacy: true },
	{ key: 'aiAssistant', title: 'AI assistant', icon: 'sparkles', legacy: true },
	{ key: 'film', title: 'Film mode', icon: 'video',
		ai: [
			{ id: 'film', title: 'Film mode', via: 'dialog', tier: 'free' }
		]
	},
	{ key: 'photo', title: 'Photo', icon: 'camera',
		ai: [
			{ id: 'photo', title: 'Photo', via: 'dialog', tier: 'free' }
		]
	},
	{ key: 'layers', title: 'Layers', icon: 'layers',
		ai: [
			{ id: 'layers', title: 'Layers', via: 'dialog', tier: 'free' }
		]
	},
	{ key: 'checkpoints', title: 'Checkpoints', icon: 'history',
		ai: [
			{ id: 'checkpoints', title: 'Checkpoints', via: 'dialog', tier: 'prepare' }
		]
	},
	{ key: 'templates', title: 'Templates', icon: 'layout-template',
		ai: [
			{ id: 'templates', title: 'Templates', via: 'dialog', tier: 'prepare' }
		]
	},
	{ key: 'modules', title: 'Modules', icon: 'puzzle',
		ai: [
			{ id: 'modules', title: 'Modules', via: 'dialog', tier: 'prepare' }
		]
	},
	{ key: 'sessions', title: 'Sessions', icon: 'folder-open',
		ai: [
			{ id: 'sessions', title: 'Sessions', via: 'dialog', tier: 'prepare' }
		]
	},
	{ key: 'storage', title: 'Storage', icon: 'hard-drive',
		ai: [
			{ id: 'storage', title: 'Storage', via: 'dialog', tier: 'prepare' }
		]
	},
	{ key: 'publish', title: 'Publish / Export', icon: 'upload',
		ai: [
			{ id: 'publish', title: 'Publish / Export', via: 'dialog', tier: 'prepare' }
		]
	}
];

/** key -> row */
export const WINDOW_BY_KEY = /** @type {Record<string, WindowRow>} */ (Object.fromEntries(WINDOWS.map((w) => [w.key, w])));

/** the phone dock's tabs, in their order */
export const PHONE_TABS = ['properties', 'objects', 'notes', 'layouts', 'scene', 'stats', 'chat', 'assets'];

/** @param {(w: WindowRow) => unknown} pick @returns {string[]} the keys of the rows that have it, in table order */
export const keysWith = (pick) => WINDOWS.filter((w) => pick(w)).map((w) => w.key);

/** @template T @param {(w: WindowRow) => T} pick @returns {Record<string, T>} key -> a field, for every row */
export const byKey = (pick) => Object.fromEntries(WINDOWS.map((w) => [w.key, pick(w)]));
