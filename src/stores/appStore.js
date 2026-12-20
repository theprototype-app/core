import { writable, derived, get } from 'svelte/store';
import { safeStorage } from '../lib/safeStorage';
import { notifyOn } from '../lib/notifyPrefs';
import { mentionsIn, mergeChat, cleanAgentMark } from '../lib/chatTokens'; // 37 R15 (a zero-import leaf)
import { migrateChatKeys } from '../lib/chat/chatKeys.js'; // uir-chat (a zero-import leaf)
import { queuePlayNotice, dropPlayNotice, apiSource, apiSourceLine } from '../lib/play/playNotices.js'; // mac-play-notices (a svelte/store leaf)
import { apiOfferKind, answerableOfferKind } from '../lib/agent/offerKinds.js'; // a zero-import leaf
import { keyText } from '../lib/keyLabel.js'; // mac-shortcut-labels (a zero-import leaf): "Ctrl+Z" reads "Cmd+Z" on a Mac

/** @type {import('svelte/store').Writable<any>} */
export const settingsOpen = writable(null);
// section to expand when the settings modal opens (e.g. 'shortcuts' via Ctrl+/)
/** @type {import('svelte/store').Writable<any>} */
export const settingsSection = writable(null);
/** 38 R8 (NOTES-38 #14): text to put in Settings' own search when it opens (the command
 *  palette's settings rows); Settings takes it once and clears it. */
export const settingsSearchSeed = writable('');
/** uir-account: an element id inside the page `settingsSection` opens (e.g. 'connected-apps-settings'): Settings scrolls
 *  it into view once it renders (a plugin's rows arrive after an await) and clears it. Set through
 *  $lib/settings/openSettingsAt.js. @type {import('svelte/store').Writable<string | null>} */
export const settingsAnchor = writable(/** @type {string | null} */ (null));
/** 38 R8 (NOTES-38 #14): the Ctrl+K command palette (CommandPalette.svelte) */
// keyboard-nav: the object the palette's highlighted row points at; the 3D view outlines it, nothing is selected
/** @type {import('svelte/store').Writable<string | null>} */
export const paletteGlow = writable(null);
/** ai-marks: the objects a guide mark's glow outlines (guideMarks.js sets it, its life clears it); this tab only */
/** @type {import('svelte/store').Writable<string[]>} */
export const aiGlow = writable([]);
export const commandPaletteOpen = writable(false);
// unified inspector (phase 64): one drawer serves the selection (mesh/light/
// group) and the scene. `inspectorKind` picks the content, `inspectorClose`
// the visibility — the legacy per-panel flags collapsed into this pair.
export const inspectorClose = writable(true);
/** @type {import('svelte/store').Writable<'selection'|'scene'|'file'>} */
export const inspectorKind = writable('selection');
/**
 * 15-O: PIN the properties sidebar. Unpinned (default) a click just SELECTS —
 * properties open on double-click, the context-menu "Properties" entry or the
 * object-list ⓘ. Pinned, the panel stays up and follows you: object selected →
 * its properties, nothing selected → the scene's (deselecting no longer closes
 * it). LOCAL preference.
 */
export const inspectorPinned = writable(false);
// uir-polish E1 (owner 2026-11-11): the pin button is GONE from every surface, so the flag is no longer a
// preference — it stays a runtime switch (default off) for the suites that drive the old "follow every
// selection" posture through __stores, and the value an older build saved is dropped once.
try {
	if (typeof localStorage !== 'undefined') safeStorage.removeItem('inspectorPinned');
} catch {}
export const flowGraphClose = writable(true);
// Flow Code: an editable JSON view of the flow graph (roadmap 9). Added via the
// Flow tab "+"; a standalone floating window that can tab-group with Flow.
export const flowCodeClose = writable(true);
// Animation window (author + preview LOCAL transform movements) — Flow "+" menu.
export const animationClose = writable(true);
/** 108 clip-keys: a clip was just opened on a model (clipAssets.openClipOn) — the Animation window shows its clip pane
 * (the clip tools, Edit as keys) at any width. A timestamp, so a window that mounts later reacts only to a fresh one. */
export const animationRevealClips = writable(0);
// UV editor (see and edit the selected mesh's texture coordinates) — Flow "+" menu.
export const uvEditorClose = writable(true);
export const shaderEditorClose = writable(true);
// A4: the HUD editor, the 6th FLOW_FAMILY dock tab
export const hudEditorClose = writable(true);
// 48 S1: the Timeline (cutscene sequencer), the 7th FLOW_FAMILY dock tab
export const timelineClose = writable(true);
// 34 PF: the Profiler — recordings, timeline, who draws most (a dock tab, Explorer-like: not a Flow-family view)
export const profilerClose = writable(true);
// 36-code: the code workspace (plan 75) — tabs of scripts, behaviours, files, graph JSON
export const codeWorkspaceClose = writable(true);

/**
 * 21-D7: DEEP LINK into a flow node — "show me the node that drives this HUD element".
 * The inspectorScrollTo shape: a write-once request that the consumer (Nodes.svelte)
 * acts on and CLEARS, so it cannot re-fire on the next unrelated render. Holds a node id.
 * @type {import('svelte/store').Writable<string|null>}
 */
export const flowFocus = writable(null);

/** Open the node editor and centre a node. The openShaderEditor seam, one domain over:
 * dynamic imports, so a store module never pulls in UI chrome. @param {string} nodeId */
export async function focusFlowNode(nodeId) {
	const dock = await import('$lib/bottomDock');
	flowGraphClose.set(false);
	dock.activateDock('flow');
	// after the dock has had a frame to mount, or fitView measures a pane that is not there
	setTimeout(() => flowFocus.set(nodeId), 160);
}
// Explorer asset browser (95) — folder hud button toggles it
export const explorerClose = writable(true);
/**
 * 21-H1 (locked answer 5) — the ARM seam for "open the Explorer and start naming a
 * scene". The Explorer's inline editor is component state inside a panel, so a lib
 * module (projectFile's empty-library bootstrap) cannot reach it directly; a write-once
 * store is the seam that needs nothing handed back — the `hudPickArm`/`hudPickResult`
 * shape, one domain over. The Explorer CONSUMES it (clears it) as it acts, so a stale
 * request can never re-open an input the next time the panel mounts.
 *
 * `{ token, folderId }`: the token makes two consecutive requests distinguishable (two
 * identical objects are `===` different, but a number bumped per arm is what a `$effect`
 * can key on); `folderId` is where the save should land, or null for the root.
 *
 * R22 round 33 adds `consent`: does this save also CONSENT to publishing the scene to the
 * session (C4's `noteSceneOpened`)? True for every save a person means as a save — which
 * is why it is only ever false when a caller says so. The connect decision's "Save scene &
 * connect" saves in order to LEAVE a scene behind, and leaving is not publishing.
 * @type {import('svelte/store').Writable<{token: number, folderId: string|null,
 *   consent: boolean}|null>}
 */
export const explorerSceneSaveArm = writable(null);
let sceneSaveArmToken = 0;
/** @param {string|null} folderId @param {{consent?: boolean}} [opts] */
export function armExplorerSceneSave(folderId = null, opts = {}) {
	explorerSceneSaveArm.set({
		token: ++sceneSaveArmToken,
		folderId: folderId ?? null,
		consent: opts.consent !== false
	});
}
/**
 * R22 round 32 — the same seam for "open the Explorer AND show me this scene's version
 * history". The divergence dialog lives in projectManifest, a LEAF that must not import
 * a component, so the request travels as a write-once store the Explorer consumes
 * exactly the way it consumes the save arm above.
 *
 * `{ token, name, hash }`: the scene NAME is what the manifest is keyed by and the only
 * thing that is always resolvable; `hash` is the version the message was ABOUT, which
 * may be one this machine does not hold — the consumer decides what to do with that.
 * @type {import('svelte/store').Writable<{token: number, name: string, hash: string}|null>}
 */
export const explorerRevealArm = writable(null);
let revealArmToken = 0;
/** @param {string} name @param {string} [hash] */
export function revealExplorerItem(name, hash = '') {
	explorerRevealArm.set({ token: ++revealArmToken, name, hash: hash ?? '' });
}
// 4b had an Explorer-ONLY twin of the arm above ("open the Explorer as a dock tab / as
// a floating window", from the Controls toolbar). W5 generalised it to every dock tab —
// the tab strip's context menu can undock any of them — and it moved in with the rest of
// the dock bookkeeping: `dockModeArm` / `armDockMode(key, docked)` in $lib/bottomDock.
export const objectListClose = writable(true);
// uir-chat: Chat and the AI assistant are ONE window (#chat-window) with two tabs, Session and
// Assistant. `chatHidden` is the WINDOW's open state ('' open, 'hidden' closed) — the dock, the
// sidebars and the layouts open and close the window with it; `chatTab` is the tab it shows.
export const chatHidden = writable('hidden');
/** @typedef {'session' | 'assistant' | 'activity'} ChatTab */
// old saved state that named the assistant's own window ('aiAssistant') is read as this window
// (chatKeys.js), BEFORE any window module reads its stored place
const chatKeyMigration = migrateChatKeys(
	(k) => safeStorage.getItem(k),
	(k, v) => safeStorage.setItem(k, v),
	(k) => safeStorage.removeItem(k)
);
/** @type {import('svelte/store').Writable<ChatTab>} */
export const chatTab = writable(chatKeyMigration.assistant || safeStorage.getItem('chat:tab') === 'assistant' ? 'assistant' : 'session');
chatTab.subscribe((v) => safeStorage.setItem('chat:tab', v));
// AI assistant (roadmap #10): an ALIAS since uir-chat — '' while the one window is open ON the
// Assistant tab. set('') opens the window on that tab (every "open the assistant" caller keeps
// working unchanged); set('hidden') closes the window only while the Assistant tab is what it shows.
const aiAssistantView = derived([chatHidden, chatTab], ([$hidden, $tab]) => ($hidden === '' && $tab === 'assistant' ? '' : 'hidden'));
/** @param {string} v */
function setAiAssistantHidden(v) {
	if (v === '') {
		chatTab.set('assistant');
		chatHidden.set('');
	} else if (get(aiAssistantView) === '') chatHidden.set('hidden');
}
/** @type {import('svelte/store').Writable<string>} */
export const aiAssistantHidden = {
	subscribe: aiAssistantView.subscribe,
	set: setAiAssistantHidden,
	update: (fn) => setAiAssistantHidden(fn(get(aiAssistantView)))
};
// 67: how many agent panels this screen shows (agentPanels.js keeps it); App.svelte mounts the lazy
// panel layer while it is above 0, so a session without agent panels loads none of it.
export const agentPanelsLive = writable(0);
/** 67 P6: tools each agent declared (agentId lowercase -> [{id, name, panel}]) — here, not in the lazy agentPanels.js,
 * because the Users menu lists them without loading the panel code @type {import('svelte/store').Writable<Record<string, {id: string, name: string, panel: boolean}[]>>} */
export const agentTools = writable({});
// Quick prompt pill — toggled by the backquote shortcut; session-only (not persisted).
export const aiPromptBarOpen = writable(false);
// Mesh-generation modal (roadmap #11): { position: number[]|null } when open, else null.
/** @type {import('svelte/store').Writable<any>} */
export const meshGenModalOpen = writable(null);
export const libraryClose = writable(true);
export const userdata = writable([]);
/** @type {import('svelte/store').Writable<any>} */
export const username = writable(null);

// local player's avatar configuration (userdata slot 5, replicated to peers)
const storedAvatarConfig =
	typeof localStorage !== 'undefined' ? safeStorage.getItem('avatarConfig') : null;
/** @type {import('svelte/store').Writable<{body: string, hat: string, face: string}>} */
export const avatarConfig = writable(
	storedAvatarConfig ? JSON.parse(storedAvatarConfig) : { body: '#4f83cc', hat: 'none', face: 'label' }
);
export const characterModalOpen = writable(false);
/** Profile Settings modal open state (shared so the logo/menu can close it). */
export const profileSettingsOpen = writable(false);
/** FW-AI (76): set true to open the top-right profile pop-up from elsewhere (the AI window's "Sign in to connect");
 * Users.svelte opens it and sets this back. */
export const profileMenuRequest = writable(false);
/** @type {import('svelte/store').Writable<any>} */
export const peers = writable(null);
export const toggleExpand = writable(null);
/** 24-B2: which object-list rows are EXPANDED, lifted out of the row component so
 * the keyboard walker (visibleObjectRows) can see the visible order, and so expansion
 * survives a re-mount. @type {import('svelte/store').Writable<Set<string>>} */
export const expandedObjects = writable(new Set());
export const closeMenu = writable(true);
export const specatorMode = writable(false);

/**
 * 41b H1 — on a phone the Inspector is two DOCK TABS (Properties, Configure Scene), and an open
 * one can be covered by another tab. `$lib/phoneDock` registers this: asked for a kind that is
 * already open, it brings that tab to the front and answers true (it was covered), so the ask is
 * a reveal rather than a no-op — or, for Configure Scene's toggle, rather than a close.
 * @type {((kind: string) => boolean) | null}
 */
let revealInspector = null;
/** @param {((kind: string) => boolean) | null} fn */
export function setInspectorRevealer(fn) {
	revealInspector = fn;
}
/** 42 I3 — on a desktop sidebar the Inspector is a TAB of its side's column and can be covered by
 *  another tab (the Objects list docked to the same side). `$lib/sidebars` registers this: an explicit
 *  open of an Inspector that is already open brings its tab to the front, answering true when it
 *  WAS covered (so Configure Scene's toggle reveals a covered tab rather than closing it).
 * @type {(() => boolean) | null} */
let focusInspector = null;
/** @param {(() => boolean) | null} fn */
export function setInspectorFocuser(fn) {
	focusInspector = fn;
}
const focusCovered = () => !!focusInspector?.();
/** 41b H1 — told when hidePanels()/restorePanels() hide and bring back the panels (the phone dock
 *  puts back the tab that was in front, not whichever reopened last)
 * @type {((phase: 'hide' | 'restore') => void) | null} */
let panelsHook = null;
/** @param {((phase: 'hide' | 'restore') => void) | null} fn */
export function setPanelsHook(fn) {
	panelsHook = fn;
}

// update the sidebar visibility
/**
 * @param {'properties'|'lightProperties'|'scene'|'library'} store
 * @param {{focus?: boolean}} [opts] 42 I3: `focus: false` = follow the selection without pulling a
 *   covered Properties tab to the front (a PINNED panel following a click in the Objects list that
 *   shares its column must not take the list away). Default: an explicit open focuses.
 */
export function showSidebar(store, { focus = true } = {}) {
	if (store === 'library') {
		// Library TOGGLES: a second click closes it
		if (!get(libraryClose)) {
			libraryClose.set(true);
			return;
		}
		inspectorClose.set(true);
		// The delay adds cool effect
		setTimeout(() => libraryClose.set(false), 50);
		return;
	}
	// 'properties' and 'lightProperties' are both selection targets now —
	// the inspector derives its sections from the selected object itself
	const kind = store === 'scene' ? 'scene' : 'selection';
	const open = !get(inspectorClose);
	// Configure Scene TOGGLES; selection stays open-only (clicks must never close it)
	if (store === 'scene' && open && get(inspectorKind) === 'scene') {
		if (revealInspector?.('scene')) return; // a covered phone tab comes to the front instead
		if (focusCovered()) return; // ...and a covered desktop sidebar tab (42 I3)
		inspectorClose.set(true);
		return;
	}
	libraryClose.set(true);
	if (open && get(inspectorKind) === kind) {
		// uir-polish E4: a selection (focus: false) leaves a covered Properties tab covered on the phone too
		if (focus) {
			revealInspector?.(kind);
			focusInspector?.();
		}
		return; // already showing this target
	}
	// 42 I4: an OPEN panel swaps its content in place. Closing it and reopening 50 ms later
	// replayed the fly-in on every select after a deselect (Scene -> Properties) — the pinned
	// sidebar "shook". The slide belongs to a panel opening from CLOSED, never to a swap.
	if (open) {
		inspectorKind.set(kind);
		if (focus) {
			revealInspector?.(kind);
			focusInspector?.();
		}
		return;
	}
	inspectorClose.set(true);
	// The delay adds cool effect
	setTimeout(() => {
		inspectorKind.set(kind);
		inspectorClose.set(false);
	}, 50);
}

/**
 * 16-Q2: DEEP LINK into a Configure Scene section ("More snapping settings…",
 * "Grid & axes settings…", "Manage saved views…"). Deliberately NOT showSidebar:
 * that TOGGLES the scene view, so clicking a deep link while the panel was already
 * open used to CLOSE it. This only ever opens, then names the section to expand +
 * scroll to (Section.svelte watches the store and clears it).
 * @param {string} label the Section label to reveal
 */
export function openSceneSection(label) {
	libraryClose.set(true);
	const wasOpen = !get(inspectorClose) && get(inspectorKind) === 'scene';
	if (wasOpen) revealInspector?.('scene');
	focusInspector?.();
	inspectorKind.set('scene');
	inspectorClose.set(false);
	// let the panel mount before asking a section to scroll (it may not exist yet)
	setTimeout(() => inspectorScrollTo.set(label), wasOpen ? 0 : 140);
}

/**
 * Close the inspector only when it shows the selection — deselect, lock and
 * delete paths must not close an open scene view.
 */
export function closeSelectionInspector() {
	if (get(inspectorKind) !== 'selection') return;
	// 15-O: a PINNED panel never closes itself — with nothing selected there is
	// still something to show, so it falls back to the scene's settings.
	if (get(inspectorPinned) && !get(inspectorClose)) {
		inspectorKind.set('scene');
		return;
	}
	inspectorClose.set(true);
}

// Snapshot/restore of panel visibility, used when opening Settings or entering
// spectate mode. A single snapshot slot: hidePanels() while already hidden is a
// no-op, so nested calls (settings during spectate) don't clobber the snapshot.
/** @type {any} */
let panelSnapshot = null;

/** @param {string[]} keep - panel keys to leave untouched: 'menu' | 'library' | 'inspector' | 'flow' | 'objectList' | 'chat' */
export function hidePanels(keep = []) {
	if (panelSnapshot) return;
	panelsHook?.('hide');
	panelSnapshot = {
		menu: get(closeMenu),
		library: get(libraryClose),
		inspector: get(inspectorClose),
		inspectorKind: get(inspectorKind),
		flow: get(flowGraphClose),
		objectList: get(objectListClose),
		chat: get(chatHidden)
	};
	if (!keep.includes('menu')) closeMenu.set(true);
	if (!keep.includes('library')) libraryClose.set(true);
	if (!keep.includes('inspector')) inspectorClose.set(true);
	if (!keep.includes('flow')) flowGraphClose.set(true);
	if (!keep.includes('objectList')) objectListClose.set(true);
	if (!keep.includes('chat')) chatHidden.set('hidden');
}

export function restorePanels() {
	if (!panelSnapshot) return;
	closeMenu.set(panelSnapshot.menu);
	libraryClose.set(panelSnapshot.library);
	inspectorKind.set(panelSnapshot.inspectorKind);
	inspectorClose.set(panelSnapshot.inspector);
	flowGraphClose.set(panelSnapshot.flow);
	objectListClose.set(panelSnapshot.objectList);
	chatHidden.set(panelSnapshot.chat);
	panelSnapshot = null;
	panelsHook?.('restore');
}

// context menu state for the object list: { x, y, uuid, locked } | null
/** @type {import('svelte/store').Writable<any>} */
export const objectContextMenu = writable(null);
// uuid of the object being renamed inline in the object list
/** @type {import('svelte/store').Writable<any>} */
export const renamingObject = writable(null);

export const fixLight = writable(false);
/** connection requests awaiting the host's answer: `{peerId, hearsNo?, label?, status?, at?}` per
 * row (29: `label` is a cloud plugin's knock line, see peerHandler's decide branch).
 * @type {import('svelte/store').Writable<any[]>} */
export const pendingApprovals = writable([]);
export const waitingForApproval = writable([]);
/** @type {import('svelte/store').Writable<any[]>} strings or {text, actions} */
export const toastStore = writable([]);

// On an official/hosted domain (theprototype.app/.io, *.pages.dev) the "local
// version" banner text is wrong, so it defaults to null there (the cloud plugin can
// still set its own). Elsewhere (localhost/self-host) it shows the local notice.
const isHostedDomain =
	typeof location !== 'undefined' && /(theprototype\.(app|io)|\.pages\.dev)$/i.test(location.hostname);
/**
 * First-run info banner (Toasts.svelte), dismissed once via the `hasSeenDisclaimer`
 * flag. Open-core seam (roadmap #13 batch M): the cloud plugin loaded via
 * `VITE_CLOUD_PLUGIN` can `appNotice.set(null)` to remove the banner, or set its own
 * `{ text, ctaLabel?, ctaUrl? }` to rebrand it. `null` => no banner.
 * @type {import('svelte/store').Writable<{ text: string, ctaLabel?: string, ctaUrl?: string } | null>}
 */
export const appNotice = writable(
	isHostedDomain
		? null
		: {
				text: 'You are running the local, open-source version of theprototype.',
				ctaLabel: 'Source',
				ctaUrl: 'https://github.com/theprototype-app/core'
			}
);

/**
 * Cloud account identity pushed by the plugin (cloudApi.setAccountIdentity) — used as
 * the DEFAULT collaborative username/avatar (and shown in the profile menu) when the
 * user hasn't set a custom one. null = signed out. (roadmap #14 profile-fixes)
 * @type {import('svelte/store').Writable<{ username?: string, avatar?: string, email?: string } | null>}
 */
export const cloudIdentity = writable(null);

// modules manager modal
export const modulesOpen = writable(false);

// sessions manager modal (50)
export const sessionsOpen = writable(false);

// 36 B14: the checkpoint timeline + the "Save checkpoint…" dialog (lib/checkpoints.js)
export const checkpointsOpen = writable(false);
export const checkpointSaveOpen = writable(false);

// templates modal ("Templates" sidebar row: General / Examples / Community tabs)
export const templatesModalOpen = writable(false);
/** 31 K3: which tab the templates modal opens on next (read once, then cleared) — the game
 * shell's Main menu lands on Games. @type {import('svelte/store').Writable<string | null>} */
export const templatesModalTab = writable(null);

/** 116: what the community library browser (Templates > Community) shows next: `{kind?, item?}`. Read once by the
 * Templates modal, then cleared. @type {import('svelte/store').Writable<{kind?: string, item?: string} | null>} */
export const libraryBrowse = writable(null);
/** Open the library browser on a kind ('node' | 'system' | 'scene') or on one listing (an item id). The node
 * palette's Community group, a `#kit=` link and "View listing" call this. It only SHOWS: opening a listing never
 * adds anything, Add is the person's press there. @param {{kind?: string, item?: string}} [target] */
export function openLibraryBrowser(target = {}) {
	libraryBrowse.set({ kind: typeof target.kind === 'string' ? target.kind : undefined, item: typeof target.item === 'string' ? target.item : undefined });
	// the modal picks the Community tab itself when it reads the target (templatesModalTab would reset the listing)
	templatesModalOpen.set(true);
}
/** 116: a `#kit=<itemId>@<version>` link. It only OPENS the listing (never the install card: Add is the person's
 * press there); the hash is dropped from the URL first, so it is never read as an invite id. Returns whether the hash
 * was a kit link. @param {string} hash */
export function openKitLink(hash) {
	const h = String(hash ?? '');
	if (!/^#kit=/i.test(h)) return false;
	try {
		history.replaceState(history.state, '', location.pathname + location.search);
	} catch {
		location.hash = '';
	}
	const m = /^#kit=([A-Za-z0-9_-]{1,64})(?:@(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5}))?$/.exec(h);
	if (m) openLibraryBrowser({ item: m[1] });
	return true;
}
/** 116: the community install card's chunk is wanted (an AI proposal, a kit arriving from a peer): Menu.svelte loads
 * the editor's modal chunk, which holds the card and the install path. @type {import('svelte/store').Writable<boolean>} */
export const kitInstallWanted = writable(false);
/** 116: community kits a peer just added, waiting for this device's own toast: `{peer, from}` rows, the tag as it
 * arrived (display only; the card chunk verifies it against the library before naming anything). Capped at 8.
 * @type {import('svelte/store').Writable<{peer: string, from: any}[]>} */
export const communityArrivals = writable(/** @type {{peer: string, from: any}[]} */ ([]));
/** @param {string} peer @param {any} from */
export function noteCommunityArrival(peer, from) {
	communityArrivals.update((rows) => (rows.length >= 8 ? rows : [...rows, { peer: String(peer ?? ''), from }]));
	kitInstallWanted.set(true);
}

/**
 * 15-B6: is ANY app modal open? App modals are non-modal native `<dialog>`s
 * (they must stay non-modal so body-portalled dropdowns/toasts keep working),
 * which means the page behind them is NOT inert and window key handlers still
 * fire — WASD flew the camera while Settings was open. One derived signal, so
 * shortcuts.js / editorNavigation.js / inputRuntime.js all gate the same way.
 * Drawers, floating windows and menus are deliberately NOT included (they're
 * meant to coexist with viewport work).
 */
// uir-timeline: the Generate window (meshGenModalOpen) is a floating / docked window now, not a modal
export const anyModalOpen = derived(
	[settingsOpen, sessionsOpen, modulesOpen, characterModalOpen, profileSettingsOpen, templatesModalOpen, checkpointsOpen, checkpointSaveOpen],
	([$settings, $sessions, $modules, $character, $profile, $templates, $checkpoints, $checkpointSave]) =>
		!!$settings || !!$sessions || !!$modules || !!$character || !!$profile || !!$templates || !!$checkpoints || !!$checkpointSave
);

// viewport right-click menu (77): { x, y, point: [x,y,z] } | null — rendered
// by ViewportMenu; Scene routes right-taps here (or to objectContextMenu)
/** @type {import('svelte/store').Writable<any>} */
export const viewportMenu = writable(null);
// Add-object SEARCH popover (77): { x, y, point: [x,y,z] | null } | null
/** @type {import('svelte/store').Writable<any>} */
export const addMenu = writable(null);
// Scene publishes an opener that anchors the Add-search popover to the CURRENT
// pointer and resolves the world point under it (object hit, else the ground
// plane) — so Shift+A spawns where you are looking, exactly like the right-click
// Add menu does. Scene owns the raycaster, so the ray logic stays there.
// Signature: () => boolean (false = no pointer seen yet, caller should fall back)
/** @type {import('svelte/store').Writable<null | (() => boolean)>} */
export const addMenuOpener = writable(null);

// Scene registers its context-menu opener here so touch/HUD (the mobile "+"
// button, a canvas long-press) can open the same viewport/object menu without a
// right-click. Signature: (clientX, clientY, forceEmpty?, menuX?, menuY?) => void
// — the ray casts from clientX/Y; menuX/Y (default to clientX/Y) position the menu
// so a HUD button can anchor the menu to itself while raying from screen-centre.
/** @type {import('svelte/store').Writable<((x: number, y: number, forceEmpty?: boolean, menuX?: number, menuY?: number) => void) | null>} */
export const viewportMenuOpener = writable(null);

// viewport object SEARCH popover (125): { x, y } | null — find + focus a scene
// object. Opt-in via a setting; the viewport menu entry hides when off.
/** @type {import('svelte/store').Writable<any>} */
export const objectSearch = writable(null);
export const objectSearchEnabled = writable(
	typeof localStorage !== 'undefined' && safeStorage.getItem('objectSearchEnabled') === 'true'
);
objectSearchEnabled.subscribe((on) => {
	if (typeof localStorage !== 'undefined') safeStorage.setItem('objectSearchEnabled', String(on));
});

// advanced mode: reveals system objects (module content, environment rig)
// in the object list behind a System filter chip
export const advancedMode = writable(
	typeof localStorage !== 'undefined' && safeStorage.getItem('advancedMode') === 'true'
);
advancedMode.subscribe((on) => {
	if (typeof localStorage !== 'undefined') safeStorage.setItem('advancedMode', String(on));
});

// object list: reveal the environment group behind an Environment chip (70.4)
export const showEnvInList = writable(
	typeof localStorage !== 'undefined' && safeStorage.getItem('showEnvInList') === 'true'
);
showEnvInList.subscribe((on) => {
	if (typeof localStorage !== 'undefined') safeStorage.setItem('showEnvInList', String(on));
});

// A3 (roadmap #13): show the physics simulation transport (SimControls HUD).
// Default OFF — the standalone ▶/⏸/⏹ HUD confuses with the main play button in
// Controls; the P shortcut still starts/stops the sim when this is hidden.
export const showSimControls = writable(
	typeof localStorage !== 'undefined' && safeStorage.getItem('showSimControls') === 'true'
);
showSimControls.subscribe((on) => {
	if (typeof localStorage !== 'undefined') safeStorage.setItem('showSimControls', String(on));
});

// N4: Explorer 3D model preview — a rotatable inline preview in Properties + a
// popup on open. Global (all of Explorer), persisted; off by default.
export const enable3dPreview = writable(
	typeof localStorage !== 'undefined' && safeStorage.getItem('enable3dPreview') === 'true'
);
enable3dPreview.subscribe((on) => {
	if (typeof localStorage !== 'undefined') safeStorage.setItem('enable3dPreview', String(on));
});

// 21-H3: dropping a MULTI-selection into the viewport. OFF = the N objects SPREAD in
// a small square grid at the drop point, which is the default because a drop you can
// see is the one you meant; ON = every one lands on the same spot, for a deliberate
// stack. A LOCAL pref like every other Explorer setting — `explorerDrop` reads it and
// nothing about it goes on the wire (each placement replicates through its own path).
export const stackOnDrop = writable(
	typeof localStorage !== 'undefined' && safeStorage.getItem('explorerStackOnDrop') === 'true'
);
stackOnDrop.subscribe((on) => {
	if (typeof localStorage !== 'undefined') safeStorage.setItem('explorerStackOnDrop', String(on));
});

// 21-I3 (locked answer 6): "Update from selection" REPLACES a prefab's bytes instantly
// and reports with an Undo toast. This restores the old confirm prompt for people who
// want to be asked. Default OFF — the whole point of the change is that a replace you
// can undo does not need a dialog in front of it, and the Undo is the safety net. A
// LOCAL pref like every other Explorer setting; nothing about it goes on the wire.
export const confirmPrefabUpdate = writable(
	typeof localStorage !== 'undefined' && safeStorage.getItem('confirmPrefabUpdate') === 'true'
);
confirmPrefabUpdate.subscribe((on) => {
	if (typeof localStorage !== 'undefined') safeStorage.setItem('confirmPrefabUpdate', String(on));
});

// Shift+A quick-add (the cursor-anchored Add popover). Opt-in, persisted; OFF by
// default — Shift is a camera-strafe modifier in fly mode, so the shortcut only
// exists for users who ask for it in Settings.
export const enableShiftAdd = writable(
	typeof localStorage !== 'undefined' && safeStorage.getItem('enableShiftAdd') === 'true'
);
enableShiftAdd.subscribe((on) => {
	if (typeof localStorage !== 'undefined') safeStorage.setItem('enableShiftAdd', String(on));
});

/**
 * 15-H11: with this on, a single click on a note marker — and stepping through a
 * label group with the drawer's ‹ › arrows — only FLIES the camera to the note;
 * the card opens on a DOUBLE click. Reading a scene full of notes then becomes
 * pure navigation, with no card in the way. LOCAL pref, OFF by default so the
 * click behaviour everyone already knows is unchanged.
 */
// #20 P4: TOUCH TOOLS — a round Undo / Redo / Multi-select cluster beside the logo.
//
// Touch has no keyboard and no right-click, so the two things a desktop user reaches
// for reflexively (Ctrl+Z and Shift-click) have no equivalent at all on a phone or a
// tablet. DEFAULT ON where that is true — a coarse primary pointer or a narrow
// viewport — and resolved ONCE, then remembered, so a desktop user who switches it on
// keeps it and a phone user who switches it off keeps that too.
export const touchTools = writable(
	(() => {
		if (typeof localStorage === 'undefined') return false;
		const stored = safeStorage.getItem('touchTools');
		if (stored !== null) return stored === 'true';
		const coarse =
			typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
		const narrow = typeof window !== 'undefined' && window.innerWidth <= 820;
		return coarse || narrow;
	})()
);
touchTools.subscribe((on) => {
	if (typeof localStorage !== 'undefined') safeStorage.setItem('touchTools', String(on));
});

// The sticky additive-selection MODE the cluster toggles. Touch cannot hold a modifier,
// so the standard tablet answer is a mode rather than a chord: while it is on, a tap
// ADDS to the selection and a drag on empty space draws the marquee that Shift-drag
// draws on desktop. Session-only on purpose — a selection mode that survived a reload
// would silently change what the next tap does.
export const multiSelectMode = writable(false);

// #20 P1: what a duplicate CARRIES. A duplicate is a working copy of everything
// that belongs to the object (the DCC convention: Blender copies the action,
// Maya copies the inputs), so both default ON — these exist because the user
// asked for an opt-out, not because sharing is the sane default. LOCAL prefs:
// what MY copy command does is not scene data.
export const duplicateCarriesAnimation = writable(
	typeof localStorage === 'undefined' ||
		safeStorage.getItem('duplicateCarriesAnimation') !== 'false'
);
duplicateCarriesAnimation.subscribe((on) => {
	if (typeof localStorage !== 'undefined')
		safeStorage.setItem('duplicateCarriesAnimation', String(on));
});
export const duplicateCarriesFlow = writable(
	typeof localStorage === 'undefined' || safeStorage.getItem('duplicateCarriesFlow') !== 'false'
);
duplicateCarriesFlow.subscribe((on) => {
	if (typeof localStorage !== 'undefined') safeStorage.setItem('duplicateCarriesFlow', String(on));
});
export const duplicateCarriesShader = writable(
	typeof localStorage === 'undefined' || safeStorage.getItem('duplicateCarriesShader') !== 'false'
);
duplicateCarriesShader.subscribe((on) => {
	if (typeof localStorage !== 'undefined')
		safeStorage.setItem('duplicateCarriesShader', String(on));
});

export const noteDoubleClickToOpen = writable(
	typeof localStorage !== 'undefined' && safeStorage.getItem('noteDoubleClickToOpen') === 'true'
);
noteDoubleClickToOpen.subscribe((on) => {
	if (typeof localStorage !== 'undefined')
		safeStorage.setItem('noteDoubleClickToOpen', String(on));
});

// E1 (roadmap #13): notification center — a persisted history of everything that
// flashed as a toast, so a message missed (or dismissed while a modal was open) is
// still recoverable. The bell + panel live in NotificationCenter.svelte.
/** @type {import('svelte/store').Writable<any[]>} */
export const notifications = writable(
  (() => {
    if (typeof localStorage === 'undefined') return [];
    try {
      return JSON.parse(safeStorage.getItem('notifications') || '[]');
    } catch {
      return [];
    }
  })()
);
notifications.subscribe((list) => {
  if (typeof localStorage === 'undefined') return;
  try {
    safeStorage.setItem('notifications', JSON.stringify(list.slice(-50)));
  } catch {
    /* storage full / disabled */
  }
});
/** count of notifications arrived since the center was last opened */
export const notificationsUnread = writable(0);
/** Inspector property search (PFX-C follow-up): non-empty = Sections filter
 * themselves by their rendered text (Section.svelte reads this). LOCAL. */
export const inspectorFilter = writable('');
/** 16-Q2: a Section LABEL to expand + scroll into view (set by `openSceneSection`,
 * consumed and cleared by the matching Section).
 * @type {import('svelte/store').Writable<string|null>} */
export const inspectorScrollTo = writable(null);
/** the notification center panel open state */
export const notificationCenterOpen = writable(false);
/** 41b H15: the connected-peers panel (top bar, beside the bell) — a store, not component state, so the
 * phone shell can frame it as a drawer the way it frames the notification centre */
export const peersPanelOpen = writable(false);
/**
 * 1.92.1 (owner, C): what the peer list should pick out when it opens: one peer's row (`id`, an agent icon on the
 * Connect bar) or the Agents section (`section: 'agents'`, the bar's +N). `at` makes a second press of the same
 * icon a new request. The list clears it once shown.
 * @type {import('svelte/store').Writable<null | { id?: string, section?: 'agents', at: number }>}
 */
export const peerListFocus = writable(null);
/** E2: the scene-notes drawer (lists every annotation) open state */
export const notesDrawerOpen = writable(false);

// CN drawer redesign (2026-07-25): the chevron under the Connect pill opens ONE
// tabbed drawer — Info (connection/server), Rooms (cloud plugin), Toasts (a view of
// the notifications feed). Shared so Toasts.svelte can suppress live pop-ups while
// the Toasts tab is open, and so a Rooms shortcut button can open it on that tab.
export const connectDrawerOpen = writable(false);
/** @type {import('svelte/store').Writable<'info'|'rooms'|'toasts'>} */
export const connectDrawerTab = writable('info');
/** DOCKED: Connect.svelte measures whether the centred pill would overlap the corner
 * chrome (logo left, peers/profile right). When it would, the pill snaps to a
 * full-width top bar ("docked") — the Rooms shortcut hides, and the logo/profile
 * chrome shifts DOWN by `connectBarHeight` so it clears the bar (and its tab strip
 * when pinned). Runtime-only (no persistence). */
export const connectDocked = writable(false);
/** Height (px) the docked Connect bar occupies at the top — pill height plus its tab
 * strip when the drawer is pinned/open. Chrome offsets its top by this so nothing
 * overlaps. 0 when not docked. */
export const connectBarHeight = writable(0);

/** Allow undocking Flow/Explorer on touch/limited-width devices. Default OFF — floating
 * windows have no room on a phone, so those panels stay docked and the undock button is
 * hidden. Toggle in Settings; a `.allow-undock` root class drives the CSS, and the
 * panels read this to decide whether to force-dock on load. Persisted. */
export const mobileUndockAllowed = writable(
  typeof localStorage !== 'undefined' ? safeStorage.getItem('mobileUndockAllowed') === 'true' : false
);
if (typeof localStorage !== 'undefined') {
  mobileUndockAllowed.subscribe((v) => {
    try { safeStorage.setItem('mobileUndockAllowed', v ? 'true' : 'false'); } catch { /* */ }
    if (typeof document !== 'undefined') document.documentElement.classList.toggle('allow-undock', !!v);
  });
}
/** W2: FLOATING TOOLBAR — GEOMETRY. With this ON the Controls pill (and the play FAB
 * inside its well) anchors on `--bottom-inset`, so it rides in the band just above an
 * open bottom dock. OFF, the pill stays pinned 16px off the viewport floor and an open
 * dock passes over that band, exactly like the chat / AI / sim-controls buttons beside
 * it. LOCAL pref — where one person's toolbar sits is not scene data, so it never
 * replicates and never rides a workspace snapshot. Persisted.
 *
 * W8a FLIPPED THE DEFAULT BACK TO ON, which is a change to the STORED SHAPE and not
 * just to the seed: the reader has to become `!== 'false'` rather than `=== 'true'`, or
 * every existing user — who has a literal `'false'` on disk from the moment the pref
 * shipped default-off, because the subscriber writes on the first flush — would be
 * pinned OFF forever with no way to tell that from never having chosen. Absent = ON. */
export const floatingToolbar = writable(
  typeof localStorage !== 'undefined' ? safeStorage.getItem('floatingToolbar') !== 'false' : true
);
if (typeof localStorage !== 'undefined') {
  floatingToolbar.subscribe((v) => {
    try { safeStorage.setItem('floatingToolbar', v ? 'true' : 'false'); } catch { /* */ }
  });
}

/** W8a: TOOLBAR ALWAYS ON TOP — Z-ORDER, and deliberately a SECOND pref rather than a
 * second meaning for `floatingToolbar`. That one answers "where does the bar SIT"
 * (does it lift onto `--bottom-inset` when a dock opens); this one answers "who wins
 * the pixel" (does the bar paint over the panels or under them). They were one flag
 * until the on-device pass, which is why a user who wanted the bar to lift also had to
 * accept it painting over every floating window.
 *   ON           — `--z-hud` (45): above the dock (35) AND above floating windows (40).
 *   OFF (default) — `--z-chrome` (30): windows and the dock cover it.
 * They compose. The DEFAULT combination is floating ON + this OFF: the bar lifts clear
 * of an opening dock (so the two rarely overlap at all), but a floating window dragged
 * over it covers it — the bar moves out of the way rather than fighting. Turning this
 * ON is one right-click away (the toolbar tail carries an "Always on top" row) as well
 * as a Settings row.
 * LOCAL, persisted, absent = OFF — read as `=== 'true'`. THE KEY IS RENAMED
 * (`toolbarOnTop`, was `toolbarAlwaysOnTop`) because the default flipped OFF after the
 * subscriber below had already written a literal 'true' onto every machine that ran
 * the branch — a value the FIRST FLUSH wrote, not a choice anyone made. Reading the
 * old key would pin those machines ON with no way to tell that from having chosen; a
 * fresh key makes absent mean "never chose" again. The pref never shipped in a tagged
 * release, so there is nothing real to migrate. */
export const toolbarAlwaysOnTop = writable(
  typeof localStorage !== 'undefined' ? safeStorage.getItem('toolbarOnTop') === 'true' : false
);
if (typeof localStorage !== 'undefined') {
  toolbarAlwaysOnTop.subscribe((v) => {
    try { safeStorage.setItem('toolbarOnTop', v ? 'true' : 'false'); } catch { /* */ }
  });
}

/** 42 I10: LIFT THE CORNER BUTTONS ABOVE DOCKED PANELS — `floatingToolbar`'s question asked of
 * the two round-button STACKS (bottom-left / bottom-right, Controls.svelte). ON, each stack sits
 * on `--bottom-inset` (the open bottom dock's height) so a docked Node editor / Explorer no
 * longer covers it; OFF (the DEFAULT, the user's ask) they stay on the viewport floor under the
 * dock tier, exactly as before. Root class `hud-stacks-lifted` (hud.css) carries it, so the opt-in
 * sim transport above the right stack rides up with it. LOCAL, persisted, absent = OFF. */
export const hudStackLift = writable(
  typeof localStorage !== 'undefined' ? safeStorage.getItem('hudStackLift') === 'true' : false
);
if (typeof localStorage !== 'undefined') {
  hudStackLift.subscribe((v) => {
    try { safeStorage.setItem('hudStackLift', v ? 'true' : 'false'); } catch { /* */ }
    if (typeof document !== 'undefined') document.documentElement.classList.toggle('hud-stacks-lifted', !!v);
  });
}

/** PINNED: keep the drawer's tab bar (+ status) visible even when the body is
 * collapsed, so it acts as a persistent mini-bar under the pill. Persisted. */
export const connectDrawerPinned = writable(
  typeof localStorage !== 'undefined' ? safeStorage.getItem('connectDrawerPinned') === 'true' : false
);
/** Route toasts into the drawer's Toasts tab only — hide the viewport pop-ups even
 * when the drawer is closed (they still live in the Toasts tab + notification bell).
 * Persisted. */
export const toastsInDrawerOnly = writable(
  typeof localStorage !== 'undefined' ? safeStorage.getItem('toastsInDrawerOnly') === 'true' : false
);
if (typeof localStorage !== 'undefined') {
  connectDrawerPinned.subscribe((v) => {
    try { safeStorage.setItem('connectDrawerPinned', v ? 'true' : 'false'); } catch { /* */ }
  });
  toastsInDrawerOnly.subscribe((v) => {
    try { safeStorage.setItem('toastsInDrawerOnly', v ? 'true' : 'false'); } catch { /* */ }
  });
}
/** Show the "Local objects" section in the object list (viewer WIP / editor-shareable
 * objects). OFF by default — auto-enabled when the first local object is made; also
 * togglable under the object-list filter cog. Persisted. */
export const showLocalObjects = writable(
  typeof localStorage !== 'undefined' ? safeStorage.getItem('showLocalObjects') === 'true' : false
);
if (typeof localStorage !== 'undefined') {
  showLocalObjects.subscribe((v) => {
    try {
      safeStorage.setItem('showLocalObjects', v ? 'true' : 'false');
    } catch {
      /* storage disabled */
    }
  });
}

/** Show the "Rooms" shortcut button in the Connect pill (only meaningful when the
 * cloud plugin is present). Default ON for discoverability; users can hide it and
 * still reach rooms via the chevron drawer's Rooms tab. Persisted. */
export const showRoomsButton = writable(
  typeof localStorage !== 'undefined' ? safeStorage.getItem('showRoomsButton') !== 'false' : true
);
if (typeof localStorage !== 'undefined') {
  showRoomsButton.subscribe((v) => {
    try {
      safeStorage.setItem('showRoomsButton', v ? 'true' : 'false');
    } catch {
      /* storage disabled */
    }
  });
}
/** mac-play-notices: `play: true`, or the lucide name of the notice's icon (`play: 'wifi-off'`)
 * @param {{play?: boolean | string} | undefined} opts */
const playIcon = (opts) => (typeof opts?.play === 'string' ? opts.play : undefined);
/** mac-play-notices-2: the source of an API toast rides here — a module-private key, so no caller can forge it */
const API_SOURCE = Symbol('playNoticeSource');
/** what a `play` toast queues besides its words: the core icon, or (an API toast) the source from the record
 * @param {any} opts */
const playFrom = (opts) => (opts?.[API_SOURCE] ? { source: opts[API_SOURCE] } : { icon: playIcon(opts) });

/** mac-play-notices-3: how many notices ONE module / plugin / scene keeps in the editor's toast stack; an older one
 * leaves the stack (it is already in the notification history) */
export const API_TOAST_PER_SOURCE = 3;
/** @param {{kind: string, name: string}} s */
const sourceId = (s) => s.kind + '\u0000' + s.name;
/** the stack after an API row joined it: that source's oldest rows beyond API_TOAST_PER_SOURCE leave it
 * @param {any[]} list @param {{kind: string, name: string} | undefined} source */
function capPerSource(list, source) {
  if (!source) return list;
  const id = sourceId(source);
  const mine = list.filter((t) => t?.source && sourceId(t.source) === id);
  const over = mine.length - API_TOAST_PER_SOURCE;
  if (over <= 0) return list;
  const gone = new Set(mine.slice(0, over));
  return list.filter((t) => !gone.has(t));
}

let _notifId = 0;
/**
 * Append a notification to the history + bump the unread badge.
 * @param {string} text @param {string} [kind]
 * @param {string} [source] mac-play-notices-3: a module's / plugin's / scene script's line ("Module · Pong")
 * @param {string} [sub] a muted second line under the text (a decision card's peer code)
 */
export function pushNotification(text, kind = 'info', source, sub) {
  if (!text) return;
  // `sub`: a muted second line under the text (a decision card's peer code)
  const entry = { id: `n${Date.now()}_${++_notifId}`, text, ts: Date.now(), kind, ...(source ? { source } : {}), ...(sub ? { sub } : {}) };
  notifications.update((list) => [...list, entry].slice(-50));
  notificationsUnread.update((c) => c + 1);
  return entry.id;
}

/** F-5 (fix-live): the buttons a notification-history entry KEEPS until one is pressed,
 * keyed by entry id. Runtime only — a function cannot be persisted, so after a reload the
 * entry is plain text again (the decision it offered belonged to that session anyway).
 * @type {import('svelte/store').Writable<Record<string, {label: string, action: () => void}[]>>} */
export const notificationActions = writable({});

/** A toast row's `offer`: the explicit kind an agent page may answer (lib/agent/offerKinds.js). A toast with no
 * kind is a question for a person. @param {any} row @param {any} opts @returns {any} the row */
const withOffer = (row, opts) => {
  if (row && typeof row === 'object' && typeof opts?.offer === 'string' && opts.offer) row.offer = opts.offer;
  return row;
};

/**
 * F-5: a decision toast whose buttons ALSO live on its notification-history entry, so a
 * notice missed while the toast was up can still be acted on from the bell. Pressing a
 * button in either place answers both (the history entry loses its buttons).
 * @param {string} message @param {{label: string, action: () => void}[]} actions
 * @param {{play?: boolean | string, offer?: string, sub?: string, holds?: string}=} [opts] mac-play-notices: `play` = also a Play notice (see showToast);
 *   `offer` = the explicit kind an agent page may answer (see withOffer)
 * @returns {string} the history entry id
 */
export function showLastingToast(message, actions, opts) {
  message = keyText(message);
  /** @type {string} */
  let id = '';
  const answer = () => notificationActions.update((m) => {
    if (!(id in m)) return m;
    const next = { ...m };
    delete next[id];
    return next;
  });
  const wrapped = actions.map((a) => ({ ...a, action: () => { answer(); a.action(); } }));
  /** @type {any} */
  const source = /** @type {any} */ (opts)?.[API_SOURCE];
  const base = source ? { text: message, actions: wrapped, source } : { text: message, actions: wrapped };
  const row = withOffer(opts?.sub ? { ...base, sub: String(opts.sub) } : base, opts);
  // agent-status-rows: `holds` = who waits on this card (the Activity tab's "waiting for you" row)
  if (opts?.holds) /** @type {any} */ (row).holds = String(opts.holds);
  toastStore.update((toast) => capPerSource([...toast, row], source));
  // mac-play-notices: a line a player must see is also queued for Play (the toast lives in #editor-chrome)
  if (opts?.play) queuePlayNotice({ key: 'lasting:' + message, text: message, actions: wrapped, row, ...playFrom(opts) });
  id = pushNotification(message, 'action', source && apiSourceLine(source), opts?.sub && String(opts.sub)) || '';
  if (id) notificationActions.update((m) => ({ ...m, [id]: wrapped }));
  return id;
}

/**
 * Plain string = 3s info toast. Pass `actions` ([{label, action}]) for a
 * sticky decision toast (15s) with buttons.
 * fix-live F-2: `opts.keep` = the buttons ALSO stay on the notification-history entry until one
 * is pressed (a decision someone may only see later — a role offer). See showLastingToast.
 * @param {string} message @param {{label: string, action: () => void}[]=} actions
 * mac-play-notices: `opts.play` = a line a PLAYER must see (connection, removal, a held world, a failed save,
 * an error that stopped the game, a question that blocks play): it is ALSO queued for the Play notice surface
 * (lib/play/playNotices), since every toast lives in #editor-chrome, which Play hides. The toast and the
 * history are unchanged. Editor hints, offers and update notes never pass it.
 * `opts.offer` = the explicit kind an agent page may answer (lib/agent/offerKinds.js); absent = a question for a person.
 * @param {{keep?: boolean, play?: boolean | string, offer?: string, sub?: string, holds?: string}=} opts
 * @returns {string | undefined} with `keep`: the history entry that holds the buttons (1.92.1: the confirm gate watches it)
 */
export function showToast(message, actions, opts) {
  message = keyText(message);
  if (actions?.length && opts?.keep) {
    return showLastingToast(message, actions, opts);
  }
  // mac-play-notices-3: a module's / plugin's / scene script's toast is a row that carries its source (apiToast)
  /** @type {any} */
  const source = /** @type {any} */ (opts)?.[API_SOURCE];
  const row = source ? withOffer({ text: message, actions: actions ?? [], source }, opts) : actions ? withOffer({ text: message, actions }, opts) : message;
  toastStore.update((toast) => {
    // U-3: collapse duplicate plain-string toasts so a repeated message can't
    // spam the stack (action toasts are always distinct, never deduped)
    if (!actions && !source && toast.some((entry) => entry === message)) return toast;
    // mac-play-notices-3: the same for a source's plain line (same source, same words)
    if (source && !actions?.length && toast.some((t) => t?.source && sourceId(t.source) === sourceId(source) && t.text === message && !t.actions?.length)) return toast;
    return capPerSource([...toast, row], source);
  });
  // mac-play-notices: `opts.play` = a player must see this too (Play hides every toast) — PlayNotices draws it
  if (opts?.play) queuePlayNotice({ key: actions ? 'action:' + message : message, text: message, actions: actions ?? [], row, ...playFrom(opts) });
  // E1: every toast also lands in the notification history
  pushNotification(message, actions ? 'action' : 'info', source && apiSourceLine(source));
}

/** @typedef {{kind: 'module' | 'plugin' | 'script', name: string}} ApiSource */
/** @param {ApiSource | (() => ApiSource)} source the record's, read at call time */
const readSource = (source) => apiSource(typeof source === 'function' ? source() : source);

/**
 * mac-play-notices-2: the toast handed to a module (`api.toast`, sdk/core.js), the cloud plugin (cloudPlugin.js) and
 * the installed-module load failure (userModules). It carries `source` — read from the registered record, never from
 * the caller. The caller's icon and any other option are not passed on.
 * - mac-play-notices-3, the editor: the toast names its source ("Module · Pong") above the words, with the kind's icon;
 *   EVERY button the caller passes shows with its label, drawn plain; the history entry names the source too; one
 *   source keeps at most API_TOAST_PER_SOURCE toasts in the stack (older ones stay in the history).
 * - Play (`play` set): an API notice (lib/play/playNotices) — the source line, plain, at most one plain button,
 *   behind every app notice, capped.
 * @param {ApiSource | (() => ApiSource)} source
 * - `offer`: kept only from the plugin and only for a kind the table gives it (apiOfferKind); a module's or a script's is dropped.
 * @returns {(message: string, actions?: {label: string, action: () => void}[], opts?: {keep?: boolean, play?: boolean | string, offer?: string}) => void}
 */
export function apiToast(source) {
  return (message, actions, opts) => {
    const src = readSource(source);
    showToast(message, actions, /** @type {any} */ ({ keep: !!opts?.keep, play: !!opts?.play, offer: apiOfferKind(src, opts?.offer), [API_SOURCE]: src }));
  };
}

/**
 * mac-play-notices-3: ONE live line per `lineId` (a scene's Script node): while its toast is up, a new message
 * replaces the words in place — in the stack and in its history entry — instead of stacking a copy. Otherwise as
 * apiToast without buttons (the source line; the per-source cap; `play` = an API notice in Play).
 * @param {ApiSource | (() => ApiSource)} source
 * @returns {(lineId: string, message: string, opts?: {play?: boolean}) => void}
 */
export function apiToastLine(source) {
  return (lineId, message, opts) => {
    if (!message) return;
    const src = readSource(source);
    const id = 'api-line:' + lineId;
    /** @type {any} */
    const up = get(toastStore).find((t) => t && typeof t === 'object' && t.id === id);
    let historyId = up?.historyId;
    if (historyId && get(notifications).some((n) => n.id === historyId))
      notifications.update((list) => list.map((n) => (n.id === historyId ? { ...n, text: message, ts: Date.now(), source: apiSourceLine(src) } : n)));
    else historyId = pushNotification(message, 'info', apiSourceLine(src));
    const row = { id, text: message, actions: [], source: src, historyId };
    toastStore.update((list) => {
      const at = list.findIndex((t) => t && typeof t === 'object' && t.id === id);
      if (at === -1) return capPerSource([...list, row], src);
      const next = [...list];
      next[at] = row;
      return next;
    });
    if (opts?.play) queuePlayNotice({ key: id, text: message, actions: [], row, source: src });
  };
}

/**
 * 42 I12: a transient toast that is ONE card per `id` — a second call while it is still up
 * replaces its text and buttons IN PLACE (the stack keys an id'd card by its id, so it neither
 * re-mounts nor stacks a twin) and restarts its timer. For a source that can speak several
 * times in a row about one subject: the auto-quality notice used to stack a second "Lowered …"
 * card a few seconds after the first. Every call still lands in the notification history.
 * @param {string} id @param {string} message @param {{label: string, action: () => void}[]=} actions
 * @param {{play?: boolean | string, offer?: string}=} opts mac-play-notices: `play` = also a Play notice (see showToast); `offer` see showToast
 */
export function showToastById(id, message, actions, opts) {
  message = keyText(message);
  const row = withOffer({ id, text: message, actions: actions ?? [] }, opts);
  if (opts?.play) queuePlayNotice({ key: id, text: message, actions: actions ?? [], row, icon: playIcon(opts) });
  toastStore.update((list) => {
    const at = list.findIndex((entry) => entry && typeof entry === 'object' && entry.id === id);
    if (at === -1) return [...list, row];
    const next = [...list];
    next[at] = row;
    return next;
  });
  pushNotification(message, actions?.length ? 'action' : 'info');
}

export function clearToast(toast) {
  toastStore.update((toast) => []);
}

/**
 * 15-L: a STICKY INFO toast — informational, visually distinct (blue accent),
 * never auto-dismissed, and identified by `id` so a state-driven source can
 * add/remove exactly its own entry. This is how the restore-session prompt and
 * the first-run notice ride the normal toast pipeline: they get the shared card
 * chrome AND show up in the Connect drawer's Toasts tab, which hand-rolled
 * blocks never did.
 * @param {string} id stable key (also dedupes re-adds)
 * @param {string} text
 * @param {{label: string, action: () => void, keepOpen?: boolean}[]=} actions R22
 *   round 7: `keepOpen` leaves the card up after the press, which is what an INLINE
 *   CONFIRM needs — a button that arms a second press must not close the card it arms
 * @param {(() => void)=} onDismiss side effect for the ✕ (e.g. persist "seen")
 * @param {boolean=} noClose 15-P2: a genuine FORK renders no ✕ at all — a
 *   dismiss that silently picks one branch is the auto-decide trap in
 *   miniature; the user must click one of the actions (share-or-stash)
 * @param {{play?: boolean | string, offer?: string}=} opts mac-play-notices: `play` = mirrored into Play while the card is up; `offer` see showToast
 */
export function showInfoToast(id, text, actions, onDismiss, noClose, opts) {
  const row = withOffer({ id, text, actions: actions ?? [], kind: 'info', sticky: true, onDismiss, noClose: !!noClose }, opts);
  // mac-play-notices: a sticky that a player must see mirrors into Play for as long as the card is up
  if (opts?.play) queuePlayNotice({ key: id, text, actions: actions ?? [], sticky: true, noClose: !!noClose, onDismiss, row, icon: playIcon(opts) });
  toastStore.update((list) => {
    // R22 round 8: UPDATE IN PLACE rather than returning early. These cards are mirrors
    // of state, so a card that can never change its own text or buttons cannot carry an
    // inline confirm — the first press armed the flag, the effect re-ran, and the label
    // stayed put, which is exactly "the button does nothing".
    const at = list.findIndex((entry) => entry && entry.id === id);
    if (at === -1) return [...list, row];
    const next = [...list];
    next[at] = row;
    return next;
  });
}

/** Remove a toast by its `id` (no-op when absent). @param {string} id */
export function dismissToastById(id) {
  dropPlayNotice(id); // mac-play-notices: its Play half goes with it (a no-op when it has none)
  toastStore.update((list) => list.filter((entry) => !(entry && entry.id === id)));
}

// decision-toasts-sweep: A DECISION SOMEBODY ELSE WAITS ON (another device, an agent, the connector). A plain action
// toast closes itself after 15 s (Toasts.svelte autoDismiss), which left the waiting side with nobody able to answer
// (#768-3, the session proposal). An ask is one STICKY card per ask id (a second ask under the same id replaces it in
// place) whose buttons also stay on its notification-history entry; only the answer (a press in either place) or the
// asking side's withdrawal (withdrawAskToast) takes it away. The row carries `ask: true`: it is a person's, never an
// agent offer (tpAgent passes it on as a notice), unless the call names an explicit kind (`offer`) that offerKinds.js
// lists and tests/unit/decisionToasts.test.js allows (claude:9, #776 follow-up). That test keeps every ask on it.
/** @type {Map<string, string>} ask id -> its notification-history entry id */
const askEntries = new Map();
/** @param {string} id */
function dropAskButtons(id) {
  const entry = askEntries.get(id);
  if (!entry) return;
  askEntries.delete(id);
  notificationActions.update((m) => {
    if (!(entry in m)) return m;
    const next = { ...m };
    delete next[entry];
    return next;
  });
}
/** 114 (114-allow-all): the "allow everything" question's card, or null (allowAll.presentAllowAll writes it; AllowAllCard
 * renders it; not a toast, so "Toasts in drawer only" cannot hide it) @type {import('svelte/store').Writable<{id: string, prompt: string, choices: {label: string, press: () => void}[]} | null>} */
export const allowAllCard = writable(null);

/**
 * @param {string} id the ask's own id (one card per ask)
 * @param {string} text @param {{label: string, action: () => void}[]} actions
 * @param {(() => void)=} onDismiss the card's close (also runs on a press); the history buttons stay after a bare close
 * @param {{play?: boolean | string, sub?: string, holds?: string, offer?: string}=} opts mac-play-notices: `play` = mirrored into Play while the card is up;
 *   `sub` = a muted second line under the text (the asking peer's code); `holds` = who waits on the answer (Activity tab);
 *   `offer` = the explicit kind an agent page may answer (offerKinds.js); without it the ask is a person's
 */
export function showAskToast(id, text, actions, onDismiss, opts) {
  dropAskButtons(id);
  const wrapped = actions.map((a) => ({
    ...a,
    action: () => {
      dropAskButtons(id);
      dismissToastById(id);
      a.action();
    }
  }));
  // ONE write, with the `ask` mark (and an explicit `offer` kind, if any) already on the row: tpAgent's toast subscriber
  // reads an action card on the first write it sees, and an unmarked ask is the person's, never an agent's (claude:9)
  const row = withOffer({ id, text, actions: wrapped, kind: 'info', sticky: true, ask: true, onDismiss, noClose: false, ...(opts?.sub ? { sub: String(opts.sub) } : {}), ...(opts?.holds ? { holds: String(opts.holds) } : {}) }, opts);
  if (opts?.play) queuePlayNotice({ key: id, text, actions: wrapped, sticky: true, noClose: false, onDismiss, row, icon: playIcon(opts) });
  toastStore.update((list) => {
    const at = list.findIndex((e) => e && e.id === id);
    if (at === -1) return [...list, row];
    const next = [...list];
    next[at] = row;
    return next;
  });
  const entry = pushNotification(text, 'action', undefined, opts?.sub && String(opts.sub));
  if (entry) {
    askEntries.set(id, entry);
    notificationActions.update((m) => ({ ...m, [entry]: wrapped }));
  }
}
/** The asking side withdrew the ask (it stopped, left, expired, or the subject is gone): the card and its history
 * buttons go, and `notice` (when given) says why as an ordinary toast. @param {string} id @param {string=} notice */
export function withdrawAskToast(id, notice) {
  dropAskButtons(id);
  dismissToastById(id);
  if (notice) showToast(notice);
}
/** May an agent page answer this toast row as an offer (tpAgent's pending_offers / accept_offer)? A sticky ask only
 * when it names an explicit kind from offerKinds.js; an unmarked ask is the person's (claude:9). @param {any} entry a toastStore row */
export function agentMayAnswer(entry) {
  if (!(entry && typeof entry === 'object' && entry.ask === true)) return true;
  return answerableOfferKind(entry) !== null;
}

/** 26-B: the uuids of an inbound object batch still outstanding. Typed, because it is
 * now WRITTEN as an array (the old code spliced in place and re-assigned), and
 * `writable([])` alone infers `never[]`. */
/** @type {import('svelte/store').Writable<string[]>} */
export const loading = writable([]);
/** How many the batch announced. It was initialised to `[]` and only ever held a
 * number; `[] > 0` is false and `[] - n` is `-n`, so 0 reads identically. */
/** @type {import('svelte/store').Writable<number>} */
export const loadingcount = writable(0);
export const loadingFile = writable([]);

/** @type {import('svelte/store').Writable<any[]>} */
export const messages = writable([]);

// 37 R15: every chat line has a STABLE id. It used to be `messages.length` — the length of
// the STORE OBJECT (undefined), so every message shared one key and nothing could tell two
// apart. A peer's line keeps the id it was sent with, which is what lets a joiner's history
// merge without duplicates; a local line (a system note, an older peer's message) mints one.
let chatSeq = 0;

/** @param {{message: string, type: string, sender: any, id?: string, at?: number, agent?: string}} newMessage @param {string} [type] unused @param {any} [sender] unused */
export function addMessage(newMessage, type, sender) {
	const ts = Date.now(); // local receive time — the bubble's clock
	const id = typeof newMessage.id === 'string' && newMessage.id ? newMessage.id : 'local-' + ++chatSeq + '-' + ts;
	const at = typeof newMessage.at === 'number' && Number.isFinite(newMessage.at) ? newMessage.at : ts;
	let added = false;
	messages.update((currentMessages) => {
		if (newMessage.id && currentMessages.some((m) => m.id === newMessage.id)) return currentMessages;
		added = true;
		// every chat view renders from here: a line is text, at most the history's 4000 characters
		const text = String(newMessage.message ?? '').slice(0, 4000);
		// 113-consent row 5: a line an agent posted carries its name (the bubble says "<name> (agent)")
		const agent = cleanAgentMark(newMessage.agent);
		return [...currentMessages, { id, text, sender: newMessage.sender, type: newMessage.type, ts, at, ...(agent ? { agent } : {}) }];
	});
	if (added && newMessage.type === 'received') noteUnreadChat(String(newMessage.message ?? ''));
}

/** 37 R15: the people a chat line may @mention — the roster plus us */
export function chatPeople() {
	/** @type {any} */
	const peer = get(peers);
	const me = peer?.peer?.id;
	/** @type {{id: string, name?: string}[]} */
	const out = [];
	for (const row of get(userdata) ?? []) if (Array.isArray(row) && row[0]) out.push({ id: String(row[0]), name: row[1] ? String(row[1]) : undefined });
	if (me && !out.some((p) => p.id === me)) out.push({ id: me, name: get(username) ?? undefined });
	return out;
}

/** 37 R15: chat lines that arrived while the chat window was closed (the toolbar badge) */
export const chatUnread = writable(0);
/** …and whether one of them @mentioned us (the badge turns to the mention colour) */
export const chatMentioned = writable(false);
/** @param {string} text */
function noteUnreadChat(text) {
	// uir-chat: read = the one window open on its Session tab
	if (get(chatHidden) === '' && get(chatTab) === 'session') return;
	if (!notifyOn('chat')) return; // profile-notify: the Chat badge switch (Settings ▸ Interface ▸ Notifications)
	chatUnread.update((n) => n + 1);
	/** @type {any} */
	const peer = get(peers);
	const me = peer?.peer?.id;
	if (me && mentionsIn(text, chatPeople()).includes(me)) chatMentioned.set(true);
}
// opening the chat reads it (chatHidden is declared above: the module-level subscribe rule)
derived([chatHidden, chatTab], ([$hidden, $tab]) => $hidden === '' && $tab === 'session').subscribe((reading) => {
	if (!reading) return;
	chatUnread.set(0);
	chatMentioned.set(false);
});

/** the chat lines worth keeping — what people said, not system notes — as plain records
 * (the joiner reply and the session save) @param {number} [cap] */
export function chatHistory(cap = 200) {
	return get(messages)
		.filter((/** @type {any} */ m) => (m.type === 'sent' || m.type === 'received') && typeof m.text === 'string')
		.slice(-cap)
		.map((/** @type {any} */ m) => ({ id: String(m.id), text: m.text, sender: String(m.sender ?? ''), at: m.at ?? m.ts, ...(m.agent ? { agent: m.agent } : {}) }));
}

/** Merge a history (a peer's reply, a loaded session) into ours, by id. Nothing in it counts
 * as unread: it is the past, not news. @param {any[]} list */
export function mergeChatHistory(list) {
	if (!Array.isArray(list) || !list.length) return 0;
	/** @type {any} */
	const peer = get(peers);
	const me = peer?.peer?.id;
	const incoming = list
		.filter((m) => m && typeof m.text === 'string' && typeof m.id === 'string' && m.id && m.text.length <= 4000)
		.map((m) => ({
			id: m.id,
			text: m.text,
			sender: String(m.sender ?? ''),
			type: m.sender && m.sender === me ? 'sent' : 'received',
			ts: Date.now(),
			at: Number.isFinite(m.at) ? m.at : Date.now(),
			past: true,
			// 113-consent row 5: a late joiner sees an agent's line marked too
			...(cleanAgentMark(m.agent) ? { agent: cleanAgentMark(m.agent) } : {})
		}));
	let added = 0;
	messages.update((current) => {
		const next = mergeChat(current, incoming);
		added = next.length - current.length;
		return next;
	});
	return added;
}

/** REMOTE peers only, `peerId -> 'editor' | 'playing'` (gamePresence.js owns the writes and re-exports it; it
 * lives here so the module SDK's api.players()[].playing reads it without gamePresence's graph). An absent peer
 * is an editor — that is the whole compatibility story, so nothing writes 'editor' defensively.
 * @type {import('svelte/store').Writable<Record<string, string>>} */
export const peerPlayModes = writable({});

/** 114 (114-settings-map, flag ai-prepare-card): the "prepared a change" card, or null (prepareCard.js writes it;
 * PrepareCard renders it; not a toast, so "Toasts in drawer only" cannot hide it)
 * @type {import('svelte/store').Writable<{id: string, text: string, apply: string, notNow: string, press: (apply: boolean) => void, armMs?: number} | null>} */
export const preparedCard = writable(null);

/** Plan 116: the open library question ("Let <app> search the community library?"), or null. community/libraryAi.js
 * writes it and nothing else may; LibraryQuestion renders it. `press(yes, event)` is the ONLY way it is answered: it
 * takes the button's own event and drops one that is not a real press, and any press before the buttons armed.
 * @type {import('svelte/store').Writable<null | {id: string, title: string, body: string, session: string, notNow: string, armMs: number, press: (yes: boolean, event: Event) => void}>} */
export const libraryQuestion = writable(null);

/** Plan 116: the apps that may search the community library on this page, as the Settings rows show them
 * (libraryAi.js writes the list with its words; empty until an app was allowed)
 * @type {import('svelte/store').Writable<{key: string, app: string, label: string, desc: string}[]>} */
export const libraryGrantRows = writable([]);

/** @type {null | ((key?: string) => void)} */
let libraryRevoker = null;
/** libraryAi.js hands in its Revoke, once: a later call changes nothing @param {(key?: string) => void} fn */
export function setLibraryRevoker(fn) {
	if (!libraryRevoker && typeof fn === 'function') libraryRevoker = fn;
}
/** the person's Revoke (one row, or every row with no key): that app asks again @param {string} [key] */
export function revokeLibraryGrant(key) {
	libraryRevoker?.(key);
}
