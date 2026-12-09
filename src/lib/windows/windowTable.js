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
//   ai/panelsCore.js     the panels `show` names (id, title, aliases, panes, tier)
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
 * @typedef {{ id: string, title: string, via: WindowVia, tier: AiTier, readOnly?: boolean, description: string, aliases?: string[], panes?: Record<string, string> }} WindowAi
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
			{ id: 'flow', title: 'Flow editor', via: 'toggle', tier: 'free', description: 'The node editor: an object\'s or the scene\'s behaviour as a node graph', aliases: ['node editor', 'flow', 'nodes', 'flow graph', 'behaviours', 'graph editor'] }
		]
	},
	{ key: 'flowcode', title: 'Flow Code', icon: 'code', dock: 'flow' },
	{ key: 'animation', title: 'Animation', icon: 'clapperboard', dock: 'flow', toggle: { drag: 'animation', ls: 'animationDocked' }, pop: true, lazy: { w: 660, h: 460, left: 200, top: 120 },
		ai: [
			{ id: 'animation', title: 'Animation', via: 'toggle', tier: 'free', description: 'The Animation editor: keyframes and clips for the selected object (its own moves, not the Timeline\'s shots)', aliases: ['animation editor', 'animator', 'keyframes', 'dope sheet'] }
		]
	},
	{ key: 'uv', title: 'UV editor', icon: 'grid-3x3', dock: 'flow', toggle: { drag: 'uv', ls: 'uvDocked' }, pop: true, lazy: { w: 640, h: 460, left: 220, top: 140 },
		ai: [
			{ id: 'uv', title: 'UV editor', via: 'toggle', tier: 'free', description: 'The selected mesh\'s UV map over its texture, with paint and UV tools', aliases: ['uv', 'uvs', 'uv map', 'texture editor'], panes: { materials: 'the materials list (left)', tools: 'the Tool and Settings sidebar (right)' } }
		]
	},
	{ key: 'shader', title: 'Shader editor', icon: 'sparkles', dock: 'flow', toggle: { drag: 'shader', ls: 'shaderDocked' }, pop: true, lazy: { w: 720, h: 480, left: 240, top: 150, flow: true },
		ai: [
			{ id: 'shader', title: 'Shader editor', via: 'toggle', tier: 'free', description: 'A material\'s shader as a node graph', aliases: ['shader', 'shader graph', 'shaders', 'material graph'] }
		]
	},
	{ key: 'hud', title: 'HUD editor', icon: 'app-window', dock: 'flow', toggle: { drag: 'hud', ls: 'hudDocked' }, pop: true, lazy: { w: 680, h: 480, left: 240, top: 150 },
		ai: [
			{ id: 'hud', title: 'HUD editor', via: 'toggle', tier: 'free', description: 'The on-screen HUD (buttons, text, bars) the scene shows while it plays, screen by screen', aliases: ['hud', 'ui editor', 'hud screens'], panes: { screens: 'the screens list (left)', properties: 'the selected element\'s properties (right)' } }
		]
	},
	{ key: 'timeline', title: 'Timeline', icon: 'video', dock: 'flow', toggle: { drag: 'timeline', ls: 'timelineDocked' }, pop: true, lazy: { w: 760, h: 380, left: 220, top: 170 },
		ai: [
			{ id: 'timeline', title: 'Timeline', via: 'toggle', tier: 'free', description: 'The Timeline: cutscene sequences of camera shots, clips, audio and events', aliases: ['sequencer', 'sequences', 'cutscenes'], panes: { sequences: 'the sequences list (left)', details: 'the selected track\'s details (right)' } }
		]
	},
	{ key: 'explorer', title: 'Explorer', icon: 'folder-open', dock: 'dock', toggle: { drag: 'explorerWin', ls: 'explorerDocked' }, pop: true,
		ai: [
			{ id: 'explorer', title: 'Explorer', via: 'toggle', tier: 'free', description: 'The Library: the person\'s files and folders as a folder tree and a file list', aliases: ['library', 'files', 'file explorer', 'file browser'], panes: { tree: 'the folder tree (left)', details: 'the file details and settings sidebar (right)' } }
		]
	},
	{ key: 'profiler', title: 'Profiler', icon: 'activity', dock: 'dock', toggle: { drag: 'profilerWin', ls: 'profilerDocked' }, pop: true,
		ai: [
			{ id: 'profiler', title: 'Profiler', via: 'toggle', tier: 'free', readOnly: true, description: 'Read-only: frame time and draw calls over time, recordings, and what draws most', aliases: ['performance', 'frame profiler', 'live profiler'], panes: { recordings: 'the recordings list (left)', details: 'the selected frame\'s details (right)' } }
		]
	},
	{ key: 'code', title: 'Code', icon: 'code', dock: 'dock', toggle: { drag: 'codeWin', ls: 'codeDocked' }, pop: true,
		ai: [
			{ id: 'code', title: 'Code', via: 'toggle', tier: 'free', description: 'The Code workspace: scripts, behaviours, flow code and graph JSON in tabs', aliases: ['code editor', 'code workspace', 'scripts', 'script editor'], panes: { files: 'Open editors and Project (left)', tools: 'Outline, Problems, Bound nodes, Find in files (right)' } }
		]
	},
	{ key: 'inspector', title: 'Inspector', icon: 'sliders-horizontal', pop: true,
		ai: [
			{ id: 'inspector', title: 'Inspector', via: 'inspector', tier: 'free', description: 'The selected object\'s properties (the Properties tab: transform, look, physics, lights, cameras)', aliases: ['properties', 'properties panel', 'object properties'] }
		]
	},
	{ key: 'properties', title: 'Properties', icon: 'sliders-horizontal', phone: true },
	{ key: 'scene', title: 'Configure Scene', icon: 'sun', phone: true,
		ai: [
			{ id: 'scene', title: 'Configure Scene', via: 'scene', tier: 'free', description: 'The scene\'s own setup: sky, light, fog, physics, grid (the Inspector\'s other tab)', aliases: ['configure scene', 'scene settings', 'scene setup', 'scene config', 'scene configuration', 'environment', 'sky'] }
		]
	},
	{ key: 'debugger', title: 'Debugger', icon: 'bug', pop: true,
		ai: [
			{ id: 'debugger', title: 'Debugger', via: 'debugger', tier: 'free', description: 'The flow Debugger: breakpoints and the values flowing through nodes while the scene plays', aliases: ['flow debugger', 'debug'] }
		]
	},
	{ key: 'objects', title: 'Objects', icon: 'list', phone: true, hosted: { sel: '#object-list', ls: 'objectListDocked' }, toggle: { drag: null, ls: 'objectListDocked', floats: true },
		ai: [
			{ id: 'objects', title: 'Objects', via: 'toggle', tier: 'free', description: 'Every object in the scene as a tree (the outliner)', aliases: ['outliner', 'object list', 'hierarchy', 'scene tree'] }
		]
	},
	{ key: 'stats', title: 'Statistics', icon: 'gauge', phone: true, hosted: { sel: '#stats-window', ls: 'statsDocked' },
		ai: [
			{ id: 'stats', title: 'Statistics', via: 'hosted', tier: 'free', readOnly: true, description: 'Read-only: the scene budget (draw calls, triangles, textures, memory) against the device profile', aliases: ['stats', 'scene budget', 'scene statistics', 'budget'] }
		]
	},
	{ key: 'chat', title: 'Chat', icon: 'message-square', phone: true, hosted: { sel: '#chat-window', ls: 'chatDocked' }, pop: true,
		ai: [
			{ id: 'chat', title: 'Chat', via: 'chat', tier: 'free', description: 'The session Chat: messages with the people in this session', aliases: ['session chat', 'messages'] },
			{ id: 'assistant', title: 'Assistant', via: 'chat', tier: 'free', description: 'The in-app AI assistant (the Chat window\'s Assistant tab)', aliases: ['ai assistant', 'ai'] }
		]
	},
	{ key: 'assets', title: 'Free assets', icon: 'package-open', phone: true, hosted: { sel: '#asset-browser-window', ls: 'assetBrowserDocked' },
		ai: [
			{ id: 'assets', title: 'Free assets', via: 'hosted', tier: 'free', description: 'The free CC0 asset browser (Poly Haven, ambientCG): models, skies and materials to add', aliases: ['assets', 'asset browser', 'cc0 assets', 'free models'] }
		]
	},
	{ key: 'preview', title: 'Preview', icon: 'eye', hosted: { sel: '#image-preview-window', ls: 'previewDocked' },
		ai: [
			{ id: 'preview', title: 'Preview', via: 'hosted', tier: 'free', description: 'A preview of the file selected in the Explorer (an image, model, sound or video); empty until a file is selected', aliases: ['file preview', 'image preview', 'model preview'] }
		]
	},
	{ key: 'meshGen', title: 'Generate 3D', icon: 'wand-sparkles', hosted: { sel: '#mesh-gen-window', ls: 'meshGenDocked' } },
	{ key: 'notes', title: 'Notes', icon: 'sticky-note', phone: true,
		ai: [
			{ id: 'notes', title: 'Notes', via: 'dialog', tier: 'free', description: 'Scene notes: the notes pinned in the scene, as a list', aliases: ['scene notes', 'annotations', 'notes drawer'] }
		]
	},
	{ key: 'layouts', title: 'Layouts', icon: 'panels-top-left', phone: true,
		ai: [
			{ id: 'layouts', title: 'Layouts', via: 'dialog', tier: 'free', description: 'The Layouts menu: the named window layouts of this device', aliases: ['layouts menu', 'workspace layouts', 'window layouts'] }
		]
	},
	{ key: 'imageEditor', title: 'Image editor', icon: 'image', legacy: true },
	{ key: 'aiAssistant', title: 'AI assistant', icon: 'sparkles', legacy: true },
	{ key: 'film', title: 'Film mode', icon: 'video',
		ai: [
			{ id: 'film', title: 'Film mode', via: 'dialog', tier: 'free', description: 'Film mode: look through a scene camera and record its move', aliases: ['film', 'filming', 'camera film'] }
		]
	},
	{ key: 'photo', title: 'Photo', icon: 'camera',
		ai: [
			{ id: 'photo', title: 'Photo', via: 'dialog', tier: 'free', description: 'The Photo window: a path-traced picture of the view, with its quality settings', aliases: ['photo mode', 'render photo', 'path traced photo'] }
		]
	},
	{ key: 'layers', title: 'Layers', icon: 'layers',
		ai: [
			{ id: 'layers', title: 'Layers', via: 'dialog', tier: 'free', description: 'The 2D layers of the scene: order, lock and hide', aliases: ['2d layers', 'sprite layers'] }
		]
	},
	{ key: 'checkpoints', title: 'Checkpoints', icon: 'history',
		ai: [
			{ id: 'checkpoints', title: 'Checkpoints', via: 'dialog', tier: 'prepare', description: 'The saved checkpoints of this scene. You open it; restoring or deleting one is the person\'s own press', aliases: ['history', 'versions', 'scene history'] }
		]
	},
	{ key: 'templates', title: 'Templates', icon: 'layout-template',
		ai: [
			{ id: 'templates', title: 'Templates', via: 'dialog', tier: 'prepare', description: 'The templates a new scene can start from. You open it; starting one (it replaces the scene) is the person\'s own press', aliases: ['template picker', 'starter scenes', 'new from template'] }
		]
	},
	{ key: 'modules', title: 'Modules', icon: 'puzzle',
		ai: [
			{ id: 'modules', title: 'Modules', via: 'dialog', tier: 'prepare', description: 'The Modules manager: the node modules this scene uses. You open it; installing, updating or removing one is the person\'s own press', aliases: ['modules manager', 'module manager', 'plugins'] }
		]
	},
	{ key: 'sessions', title: 'Sessions', icon: 'folder-open',
		ai: [
			{ id: 'sessions', title: 'Sessions', via: 'dialog', tier: 'prepare', description: 'The saved sessions on this device. You open it; opening or deleting one is the person\'s own press', aliases: ['sessions manager', 'saved sessions', 'projects'] }
		]
	},
	{ key: 'storage', title: 'Storage', icon: 'hard-drive',
		ai: [
			{ id: 'storage', title: 'Storage', via: 'dialog', tier: 'prepare', description: 'What this device stores for the app, by size. You open it; freeing space (it deletes files) is the person\'s own press', aliases: ['storage usage', 'disk usage', 'free up space'] }
		]
	},
	{ key: 'publish', title: 'Publish / Export', icon: 'upload',
		ai: [
			{ id: 'publish', title: 'Publish / Export', via: 'dialog', tier: 'prepare', description: 'Publish / Export: the checks and the export formats. You open it; publishing or exporting (it sends the work out of the app) is the person\'s own press', aliases: ['publish', 'publishing', 'export', 'publish export', 'export for 3d printing', 'export for ar', 'export 3d', 'publish your game'] }
		]
	}
];

/** key -> row */
export const WINDOW_BY_KEY = /** @type {Record<string, WindowRow>} */ (Object.fromEntries(WINDOWS.map((w) => [w.key, w])));

/** the phone dock's tabs, in their order */
export const PHONE_TABS = ['properties', 'objects', 'notes', 'layouts', 'scene', 'stats', 'chat', 'assets'];

/** the order `show` lists its panels in (the order a person meets them), by AI id; ids not named here follow in table order */
export const AI_ORDER = ['explorer', 'objects', 'inspector', 'scene', 'flow', 'animation', 'timeline', 'uv', 'shader', 'hud', 'code', 'profiler', 'stats', 'assets', 'preview', 'debugger', 'chat', 'assistant'];

/** @param {(w: WindowRow) => unknown} pick @returns {string[]} the keys of the rows that have it, in table order */
export const keysWith = (pick) => WINDOWS.filter((w) => pick(w)).map((w) => w.key);

/** @template T @param {(w: WindowRow) => T} pick @returns {Record<string, T>} key -> a field, for every row */
export const byKey = (pick) => Object.fromEntries(WINDOWS.map((w) => [w.key, pick(w)]));

/** every panel `show` names, in AI order: the row's AI entry with the window key it belongs to @returns {(WindowAi & {key: string})[]} */
export function aiPanels() {
	const all = WINDOWS.flatMap((w) => (w.ai ?? []).map((a) => ({ ...a, key: w.key })));
	const rank = (/** @type {string} */ id) => (AI_ORDER.includes(id) ? AI_ORDER.indexOf(id) : AI_ORDER.length);
	return all.map((a, i) => ({ a, i })).sort((x, y) => rank(x.a.id) - rank(y.a.id) || x.i - y.i).map((x) => x.a);
}
