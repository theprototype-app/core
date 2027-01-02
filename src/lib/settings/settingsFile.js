// settings-export-import (1.96) — THE SETTINGS FILE: Settings ▸ Account ▸ Export / Import of every setting.
// PURE: imports only themeTokenValues.js (pure as well), so the unit layer drives it with a Map and Node's WebCrypto. The Account card
// (SettingsBackupCard.svelte) and its dialog load it lazily on first use, never on the boot path.
//
// WHAT IS IN A FILE. An ALLOW-LIST, never a localStorage dump: each SECTION names the exact keys (or key
// prefixes) it carries, read and written through safeStorage under the very keys the stores persist, as
// the stores' own strings — so an import is a reload away from every store reading it back. A key in no
// section is not exported, and a file's key in no section is ignored (with a note), never written.
// docs/settings-inventory.md § Export / import holds the row-by-row coverage and the exclusion reasons;
// tests/unit/settingsFile.test.js holds every storage key in src to SECTIONS ∪ EXCLUDED.
//
// SECURITY (sec-settings-export reads here):
//   - NEVER_EXPORT (below) is checked twice: buildSettingsFile drops it whatever a section says, and
//     applyImport refuses it whatever a file says. Sign-in, invites, rejoin/session/guest ids, connector
//     and AI-permission grants, consent and privacy answers, the cloud plugin URL and report endpoints.
//   - KEYS (AI provider / mesh / voice keys, the signaling key and TURN password) are split out of their
//     JSON values by SECRET_FIELDS. Default: not in the file at all (the file says only "had a key: yes").
//     With them: `keys.plain`, or `keys.encrypted` = AES-256-GCM under PBKDF2-SHA-256 (random 16-byte salt
//     + 12-byte IV per file, iterations in the file, clamped on read). The password is never stored.
//   - A provider a cloud plugin manages (`managedBy`) holds a cloud token: it is never exported or imported.
//   - Wrong password = decryptKeys throws before anything is written: apply is all-or-nothing.
//   - customThemes: a theme's values become CSS variables, so the file's list is cleaned on read
//     (themeTokenValues.js: colours only); what is left out is counted in a preview note.

import { cleanThemeList } from '../themeTokenValues.js';

/**
 * The file's customThemes string with only values of each token's type. A string that is not a
 * list stays as it is: the theme loader reads that as "no themes".
 * @param {string} raw @param {(n: number) => void} count
 */
function cleanThemesValue(raw, count) {
	try {
		const parsed = JSON.parse(raw);
		if (!Array.isArray(parsed)) return '[]';
		const { list, dropped } = cleanThemeList(parsed, null);
		count(dropped);
		return JSON.stringify(list);
	} catch {
		return '[]';
	}
}

export const FORMAT = 'theprototype-settings';
export const FORMAT_VERSION = 1;
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_VALUE_CHARS = 256 * 1024;
export const PBKDF2_ITERATIONS = 600000;
const MIN_ITERATIONS = 100000;
const MAX_ITERATIONS = 5000000;
/** where the pre-import settings are kept for "Undo import" (in no section, never exported) */
export const BACKUP_KEY = 'settings:importBackup';
/** the Undo import backup is dropped after this many days (App.svelte and the Account card apply the same rule) */
export const BACKUP_DAYS = 7;

/**
 * @typedef {{id: string, label: string, device?: boolean, keys: string[], prefixes?: string[], note?: string}} SettingsSection
 * `device`: true = this device's own hardware or screen (quality, audio devices, window places) — unticked
 * on import by default.
 * @type {SettingsSection[]}
 */
export const SECTIONS = [
	{
		id: 'interface',
		label: 'Interface',
		keys: [
			'theme', 'customThemes', 'ui:density', 'allowTextSelection', 'avatars:peersClassic', 'avatars:knockedAfter',
			'game:soundVolume', 'game:worldSoundVolume', 'game:musicVolume', 'showWelcomeOnStart', 'showWhatsNewNotice', 'toastsInDrawerOnly',
			'toursAutoStart', 'xrOfferSession', 'hudStackLift', 'toolbarOnTop', 'floatingToolbar', 'touchTools',
			'mobileUndockAllowed', 'advancedMode', 'showEnvInList', 'showLocalObjects', 'objectSearchEnabled',
			'perfStats:show', 'viewPrefs', 'showRoomsButton', 'notifyPrefs', 'ui:projectActions', 'chromeButtons',
			'panelsButton', 'sidebarHandles', 'sidebarHandles:dim', 'sidebarHandles:menuBottom', 'phoneBar',
			'phoneBarSlots', 'phoneBarPlayAt', 'uiLayouts', 'uiLayouts:active', 'controlsLayout', 'hiddenListChips',
			'enable3dPreview', 'explorerStackOnDrop', 'inspectorPinned', 'tipsDismissed', 'sessions:view',
			'sessions:pickerView', 'peers:view', 'chat:historyFilter', 'agents:cameraMarker'
		]
	},
	{
		id: 'accessibility',
		label: 'Accessibility',
		keys: ['ui:scale', 'ui:motion', 'ui:flash', 'ui:captions', 'captions:engine', 'captions:language', 'captions:liveShow', 'captions:liveTranscribe']
	},
	{
		id: 'controls',
		label: 'Controls and input',
		keys: [
			'enableShiftAdd', 'helpersInPlay', 'noteDoubleClickToOpen', 'trackpadMode', 'trackpadPanEnabled', 'trackpadReversePan',
			'trackpadPinchZoom', 'allowBrowserZoom', 'orbitPrefs', 'penOnlyDraws', 'brushPinchZoom', 'hairBrush', 'gamepadPrefs', 'flow:mouseBindings', 'flow:opens',
			'flowEdgeStyle', 'flowPaletteSide', 'flow:animateInEditor', 'film:speed', 'film:zoomSpeed', 'film:smoothing',
			'film:horizonLock', 'film:motion', 'film:walkScale', 'film:countdown', 'film:mask', 'film:overlays', 'film:help',
			'film:passthrough'
		]
	},
	{
		id: 'touch',
		label: 'Touch controls',
		keys: ['touchControlsPrefs', 'touchLookSpeed', 'touchControlsLayouts', 'touchControlsTextures', 'ui:touchFeedback']
	},
	{ id: 'shortcuts', label: 'Shortcuts', keys: ['shortcutOverrides', 'keymapPreset'] },
	{
		id: 'scene',
		label: 'Scene and editing',
		keys: [
			'showGrid', 'lightHelperLength', 'showSimControls', 'syncedAnimations', 'pingColor', 'pingSound', 'autosave', 'autoRestore',
			'checkpoints:auto', 'checkpoints:every', 'checkpoints:capMb', 'checkpoints:autoLarge', 'scenes:modulesOnOpen',
			'doubleClickAction', 'lengthUnit', 'angleUnit', 'duplicateCarriesAnimation', 'duplicateCarriesFlow',
			'duplicateCarriesShader', 'shareDuplicatedMaterials', 'placeholderStyle', 'placeholderStyleChosen', 'placeholderGrid',
			'placeholderStuckSeconds', 'gridSettings', 'meshEditTriWire', 'meshEditWireframe', 'meshEditOutline', 'meshEditHotkeys',
			'meshGizmoEnabled', 'faceGizmoSpace', 'vertexHandleScale', 'vertexHandleAdaptive', 'snapEnabled', 'snapSettings',
			'snapTargets', 'surfaceSnap', 'pivotMode', 'proportionalRadius', 'measure:snap', 'subdivCageOnly', 'showLightHelpers',
			'showCameraFrustums', 'showColliders', 'showCables', 'showNotePins', 'noteStatusFilter', 'showOnionSkin', 'gizmoHide', 'viewMode',
			'confirmPrefabUpdate', 'colliderDecomposePieces', 'cameraNear', 'cameraFar', 'disabledNodeTypes', 'disabledModules',
			'uvFaceFilter', 'uvPenPressure', 'animationFps', 'animationSnap', 'animationMarquee', 'timelineSnap', 'hud:snapGrid',
			'hud:snapOn', 'hud:snapThreshold', 'hudPreviewInViewport', 'code:applyLive', 'code:findCase', 'code:findModules',
			'code:findRegex', 'code:findWord', 'navigation:enemy', 'tp-play-start-at'
		]
	},
	{
		id: 'files',
		label: 'Explorer and files',
		keys: [
			'shared:autoDownload', 'shared:unshareAuthority', 'shared:keepRecycleBin',
			'shared:deleteNoConfirm', 'shared:recycleBin', 'shared:deletedLog', 'connect:mergeOnConnect', 'project:keepVersions',
			'importDuplicateMode', 'saveNameTemplate', 'explorerSingleClickOpen', 'explorerHideBuiltinPacks', 'explorerHiddenPacks',
			'explorerBreadcrumb', 'explorer:viewMode', 'explorer:sort', 'explorer:columns', 'explorer:columnOrder',
			'explorer:columnWidths', 'explorer:columnsSeen', 'explorer:thumbs', 'explorer:binLayout', 'explorer:binShowSpent',
			'explorer:deletedGroup', 'objects:moduleContent'
		]
	},
	{
		id: 'importexport',
		label: 'Import, export and saving',
		keys: [
			'import:settings', 'export:prefs', 'exportPreset', 'saveFormat', 'showGltfFormat', 'showJsonFormat', 'gltfBakeConstraints', 'gltfBakeLooks', 'gltfBakeLookSize',
			'tpsceneAssets', 'tpsceneFlow', 'tpscenePacks', 'tpProjectChats', 'saveManyLibraries', 'photo:prefs', 'recording:prefs', 'moment:quality',
			'moment:logo', 'moment:record', 'moment:lastSeconds', 'gallery:license', 'gallery:author', 'chat:keepSentPictures'
		]
	},
	{
		id: 'vr',
		label: 'VR',
		keys: [
			'vrOverride', 'vrSmoothTurn', 'vrSnapAngle', 'vrSnapAngleLast', 'vrSmoothTurnSpeed', 'vrMirrorSnapTurn', 'vrComfortVignette',
			'vrTeleportEnabled', 'vrFlying', 'vrStance', 'vrHeightOffset', 'vrMenuHand', 'vrMenuPlace', 'vrMenuHold', 'vrBindings', 'vrOneHandedMenuPrev',
			'vrGrabStyle', 'vrStats', 'peerHandStyle', 'vrPassthrough', 'vrWireframe', 'vr:hudPlacement', 'vr:hudSize', 'vr:hudHints',
			'vr:gameStrip', 'vrSnapMode', 'vrVertexHold', 'vrSleeveEnabled', 'vrsleeve-slots-v1', 'myHandModel', 'colocatedGhostHands'
		]
	},
	{
		id: 'ai',
		label: 'AI',
		keys: [
			'aiEnabled', 'aiProviders', 'aiActiveProvider', 'aiAutoUnwrap', 'aiSpeak', 'aiReplyStats', 'aiTts', 'aiStt', 'meshGenEnabled',
			'meshProviders', 'meshActiveProvider', 'ai:peerMeshLimit', 'tools:blender', 'tp:ai:camera-speed', 'tp:ai:show-pace'
		]
	},
	{ id: 'connection', label: 'Connection', keys: ['connect:softPeerCap', 'peerServerConfig', 'connect:rateLimits'] },
	{
		id: 'quality',
		label: 'Graphics quality (this device)',
		device: true,
		keys: [
			'autoQuality', 'shadowQuality', 'quality:preset', 'water:quality', 'hdri:quality', 'lodEnabled', 'kitInstancing',
			'contactShadows', 'bakeQuality', 'bakeProbes', 'budgetTarget', 'fluid:gpu', 'scatterDetail', 'cinematicView', 'postEnabledLocal',
			'viewportOverrides', 'vrTargetHz', 'vrFaceCap', 'vrVertexCap', 'vrPostEnabled', 'assetCache:capMB'
		]
	},
	{
		id: 'audio',
		label: 'Microphone, headphones and MIDI (this device)',
		device: true,
		keys: ['spatialVoice', 'aiHandsFree', 'midiInput', 'musicLocalVolume', 'musicMuted']
	},
	{
		id: 'layout',
		label: 'Window places and sizes (this device)',
		device: true,
		keys: [
			'animations:layout', 'dockedWindows', 'dockUndockMode', 'windows:layouts', 'windows:sceneLayouts', 'windows:alwaysStrip', 'windowTabGroups',
			'vrWindowPoses', 'objectListRect', 'inspectorSheetH', 'notesSheetH', 'phoneSheetDetents', 'connectDrawerPinned',
			'explorerDocked', 'explorerExpanded', 'explorerHeight', 'explorerRootsH', 'explorerPacksExpanded', 'explorerSceneExpanded',
			'explorerWinW', 'explorerWinH', 'flowDocked', 'flowWinW', 'flowWinH', 'animationDocked', 'animationWinW', 'animationWinH',
			'animationClipsH', 'codeDocked', 'codeWinW', 'codeWinH', 'code:rightPanel', 'shaderDocked', 'shaderWinW', 'shaderWinH',
			'shaderCodeTab', 'hudDocked', 'hudWinW', 'hudWinH', 'hudScreens:h', 'timelineDocked', 'timelineWinW', 'timelineWinH',
			'uvDocked', 'uvWinW', 'uvWinH', 'profilerDocked', 'profilerDockSized', 'profilerWinW', 'profilerWinH', 'profilerTab',
			'profilerRecMode', 'profilerDetailedSecs', 'profiler:prefs', 'imageEditorDocked', 'previewDocked', 'cameraPip:height',
			'viewportPip:size', 'viewportPip:closed', 'characterDrawer:size', 'paneLocks', 'chat:tab', 'meshGen:tab',
			'sidebar:active:left', 'sidebar:active:right', 'sidebar:full:left', 'sidebar:full:right', 'sidebar:inspectorSide',
			'sidebar:sceneSide', 'modelPreviewWin', 'phoneDockTabs'
		],
		prefixes: ['win:', 'dockWidth:', 'sidebarWidth:', 'sidebar:active:', 'sidebar:mode:', 'sidebar:order:']
	}
];

/** key → why it is NEVER in a file and never written from one (checked on build AND on apply) */
export const NEVER_EXPORT = {
	'tp:embedPagesAllowedHere': 'the pages this device allowed to embed the app (a trust answer, 1.96 embed)',
	codeMadeHere: 'the code this device wrote (a trust answer, 116): a file must never mark code as made here',
	codeAppShipped: 'hashes of code inside the scenes the app itself ships, met on this device (a trust answer): a file must never make code the app\'s own',
	codeKits: 'the kits this device added and their code hashes (a trust answer, 116): a file must never give code a kit slot',
	scenePanelsMine: 'the scene panels this device made or allowed to run (a trust answer, 67): a file must never mark a panel trusted',
	'tp:rejoin': 'rejoin ticket for a session (sign-in/session)',
	'tp:hostrejoin': 'host rejoin ticket (session)',
	'tp:invites': 'invite links',
	'tp:invites:gone': 'invite links that were removed',
	'tp:inviteMints': 'invite links',
	'tp:access:last': 'player access grant (session)',
	'session:shareScope': 'session state',
	'tp:export:identities': 'signing identities of exported games',
	'noteAuthorKey': 'author identity key of notes',
	'username': 'guest identity (name tied to this browser’s peer)',
	'usernameCustom': 'guest identity',
	'joinName:e2e': 'guest identity (tests)',
	'agentApi': 'turns this page into an AI agent’s page',
	'agentHostAwayMin': 'AI agent session behaviour',
	'connect:agentsAsGuests': 'who may join: connected apps / permissions',
	'tp:officialModulesAuto': 'this device may load official modules without a question (a trust answer)',
	'show:grants': 'AI app permissions (consent)',
	'show:marks': 'AI app permissions (consent)',
	'show:all-rows': 'AI app permissions (consent)',
	'flag:ai-allow-all': 'AI app permissions (consent)',
	'ai:trust-levels': 'AI app trust levels (consent): a Bypass never comes in from a file',
	'ai:trust-badge': 'the badge that shows an AI app on Bypass (consent display, set on each device)',
	'ai:trust-all': 'the one AI trust level for every AI, its Safety rows and the per-app switch (consent): never from a file',
	'ai:trust-assistant': 'the in-app Assistant\'s trust level and Safety rows (consent): a Bypass never comes in from a file',
	'reference:pictureGrants': 'picture permissions (consent)',
	'captions:liveConsent': 'consent answer',
	'onboard.funnelConsent': 'consent answer',
	'errorReports:send': 'privacy answer (asked on each device)',
	'errorReports:url': 'report endpoint: a file must never redirect reports',
	'perfReports:send': 'privacy answer (asked on each device)',
	'perfReports:url': 'report endpoint: a file must never redirect reports',
	'perfReports:offered': 'privacy question state',
	'hideMyIp': 'privacy setting (asked on each device)',
	'people:presence': 'privacy: what others see of you',
	'people:presenceValue': 'privacy: what others see of you',
	'shared:shareNewFiles': 'privacy: which of your files others get (chosen on each device)',
	'shared:autoShareAll': 'privacy: which of your files others get (chosen on each device)',
	'cloudPluginUrl': 'loads code into the app: never from a file',
	'cloudPlayPluginUrl': 'loads code into the app: never from a file',
	'cloudPluginWaitMs': 'cloud plugin loading',
	'tp-ai-building-setup-done': 'connected AI apps',
	[BACKUP_KEY]: 'the import backup itself'
};
/** prefixes never exported (whole families) */
export const NEVER_EXPORT_PREFIXES = ['session:', 'tp:flag:', 'tp:export:', 'flag:'];

/** stored keys that are deliberately NOT settings: data, one-time hints, caches, debug and test hooks */
export const EXCLUDED = {
	// data (scenes, libraries, history) — the project / library export carries it, not settings
	'aichat:active': 'data: the open chat',
	'aichat:gone': 'data: chats deleted on this device',
	avatar: 'data: your character (exported with the character, not settings)',
	avatarConfig: 'data: your character',
	avatarReset: 'one-time state',
	'tp-envpreset-kept-told': 'one-time state: the old-looks migration note was shown',
	cameraBookmarks: 'data: per-scene camera bookmarks',
	'checkpoint:': 'data: checkpoints',
	'checkpoints:index': 'data: checkpoints',
	'colocation-anchors-v1': 'data: room anchors of this headset',
	'colocation-nudge-v1': 'data: room anchors of this headset',
	'colocation-wants-anchor': 'data: room anchors of this headset',
	'room-scan-wanted': 'data: this headset scans its room',
	'arprobe-anchor-v1': 'data: AR probe',
	'arprobe-findings-v1': 'data: AR probe',
	environment: 'data: the open scene’s sky',
	'envpreset:': 'data: saved sky presets',
	'matpreset:': 'data: saved material presets',
	'water:userPresets': 'data: saved water presets',
	musicPresets: 'data: saved music presets',
	'musicPresets:gone': 'which rows were removed, for the other tabs',
	'customThemes:gone': 'which rows were removed, for the other tabs',
	'uiLayouts:gone': 'which rows were removed, for the other tabs',
	'aiProviders:gone': 'which rows were removed, for the other tabs',
	'meshProviders:gone': 'which rows were removed, for the other tabs',
	installedPacks: 'data: installed packs (re-installed from the library)',
	packTitles: 'cache',
	packThumbCache: 'cache',
	'pack:dims-v1': 'cache',
	'gh:stars:core': 'cache',
	meshPivots: 'data: per-object pivots',
	'meshGen:history': 'data: generation history',
	'meshGen:jobs': 'data: running generation jobs',
	nodeClipboard: 'data: clipboard',
	notifications: 'data: the notification list',
	'prefabs-v1': 'data: prefabs',
	'prefab-folders-v1': 'data: prefabs',
	'user-modules-v1': 'data: your modules',
	tpProjectVersions: 'data: project versions',
	tpProjectChatIds: 'data: chat ids of this device',
	'project:manifest': 'data: project',
	'underlays:v1': 'data: reference underlays',
	'shared:appliedDeletes': 'data: sync bookkeeping',
	'explorer:index': 'data: file index',
	'explorer:mounts': 'data: mounted folders (browser permissions)',
	'explorer:blob:': 'data: files',
	'explorer:recentPicks': 'history',
	shaderCodeJournal: 'data: shader code journal',
	shaderCodeMine: 'data: shader code',
	shaderCodeBlocked: 'safety state of shader code on this device',
	customShadersQuest: 'safety state of shader code on this device',
	'meshGen': 'data: open generation form',
	'perf:index': 'data: recordings',
	cinematicCosts: 'measured on this device (cache)',
	contactShadowsCost: 'measured on this device (cache)',
	'fluid:gpuBench': 'measured on this device (cache)',
	deviceClass: 'detected on this device',
	'quality:announced': 'one-time notice',
	'assetCache:persistAsked': 'browser permission state',
	'windows:screenDetails': 'browser permission state (window placement)',
	'budget:judgeFor': 'measured on this device',
	'budget:thisAuto': 'measured on this device',
	restoreArmed: 'autosave bookkeeping',
	autosaveChangedAt: 'autosave bookkeeping (when the last change was made)',
	autosaveEarlierSeen: 'autosave bookkeeping (which earlier restore copy was already offered)',
	'settings:section': 'last opened Settings page',
	'onboard.funnel': 'analytics state',
	'onboard.choice': 'onboarding state',
	'onboard.simple': 'onboarding state',
	cc0Proxy: 'network endpoint: never from a file',
	fastChannel: 'experimental transport switch',
	// one-time hints, notices and "seen" flags
	envNoticeDismissed: 'one-time notice', systemNoticeDismissed: 'one-time notice', localPeerNoticeSeen: 'one-time notice',
	hasSeenDisclaimer: 'one-time notice', hasSeenWelcome: 'one-time notice', lastSeenVersion: 'one-time notice',
	updateToastShown: 'one-time notice', playCarryHintSeen: 'one-time hint', simHudHintSeen: 'one-time hint',
	wheelHintSeen: 'one-time hint', 'hint:selectBehind': 'one-time hint', 'hint:vrSelectScenery': 'one-time hint',
	'cinematic:hintSeen': 'one-time hint', 'moment:hintSeen': 'one-time hint', 'tp:chat-hint': 'one-time hint',
	'tp:dialogue-hint': 'one-time hint', 'tp:menus-hint:title': 'one-time hint', phoneBarMoreHint: 'one-time hint',
	'chatHint:e2e': 'test hook', xrOfferDeclined: 'one-time answer', 'characterStudio:inScene': 'transient state',
	'tp-play-start-from': 'transient state', 'tp-play-here-from': 'transient state', 'tp-never': 'transient state',
	// debug and test hooks
	debugCinematicNoHairLines: 'debug', debugCinematicNoWater: 'debug', debugCinematicSoftware: 'debug', debugFirstUse: 'debug', debugLazyPanels: 'debug',
	debugNoGenPrune: 'debug', debugPanelPrefetch: 'debug', debugSeqCold: 'debug', debugStores: 'debug', debugWireProto: 'debug',
	funnelUnderTest: 'test hook', playStatsUnderTest: 'test hook', toursUnderTest: 'test hook', 'tp.flowDebug': 'debug', 'tp.testRun': 'test hook',
	'tp.modulesAnyway': 'debug', 'tp.errorReports.alive': 'report bookkeeping', 'tp.errorReports.count': 'report bookkeeping',
	'tp.errorReports.seen': 'report bookkeeping', tourControllerFamily: 'detected device',
	latest: 'data: saved session (IndexedDB)'
};
/** prefixes of excluded families */
export const EXCLUDED_PREFIXES = ['checkpoint:', 'envpreset:', 'matpreset:', 'explorer:blob:', 'tp.errorReports.'];

const SECTION_OF = new Map();
for (const s of SECTIONS) for (const k of s.keys) SECTION_OF.set(k, s.id);

/** @param {string} key */
export function isNeverExport(key) {
	return Object.prototype.hasOwnProperty.call(NEVER_EXPORT, key) || NEVER_EXPORT_PREFIXES.some((p) => key.startsWith(p));
}

/** the section a stored key belongs to, or null (not exported) @param {string} key */
export function sectionOfKey(key) {
	if (isNeverExport(key)) return null;
	const exact = SECTION_OF.get(key);
	if (exact) return exact;
	for (const s of SECTIONS) if (s.prefixes?.some((p) => key.startsWith(p) && key.length > p.length)) return s.id;
	return null;
}

// ---------- keys (secrets) inside JSON values ----------
// key name → how its secrets sit: 'list' = an array of {id, apiKey} (managedBy entries dropped whole),
// 'object' = {apiKey}, 'peer' = {custom: {key, turnCredential}}
/** @type {Record<string, 'list'|'object'|'peer'>} */
const SECRET_FIELDS = { aiProviders: 'list', meshProviders: 'list', aiTts: 'object', aiStt: 'object', peerServerConfig: 'peer' };
const PEER_SECRETS = ['key', 'turnCredential'];
/** fields of a provider entry the stores and Settings read as text */
const TEXT_FIELDS = ['label', 'preset', 'kind', 'baseUrl', 'model', 'mode', 'assetProxy'];

/** @param {string} raw */
function parseJson(raw) {
	try {
		return JSON.parse(raw);
	} catch {
		return undefined;
	}
}

/**
 * Takes the keys out of one stored value. → {value: the string with every secret blanked (null = leave the value out), secrets: {path: secret}}
 * @param {string} key @param {string} raw
 */
export function splitSecrets(key, raw) {
	const kind = SECRET_FIELDS[key];
	/** @type {Record<string, string>} */
	const secrets = {};
	if (!kind) return { value: raw, secrets };
	const v = parseJson(raw);
	// not the shape the store writes: left out of the file (null), never copied as it is
	if (v === undefined || v === null || typeof v !== 'object') return { value: null, secrets };
	if (kind === 'list') {
		if (!Array.isArray(v)) return { value: '[]', secrets };
		const out = [];
		for (const p of v) {
			if (!p || typeof p !== 'object' || p.managedBy) continue; // a cloud-managed provider holds a cloud token
			const { apiKey, ...rest } = p;
			if (typeof apiKey === 'string' && apiKey) secrets[`${key}/${p.id}`] = apiKey;
			out.push({ ...rest, apiKey: '' });
		}
		return { value: JSON.stringify(out), secrets };
	}
	if (kind === 'object') {
		if (Array.isArray(v)) return { value: null, secrets };
		if (typeof v.apiKey === 'string' && v.apiKey) secrets[key] = v.apiKey;
		return { value: JSON.stringify({ ...v, apiKey: '' }), secrets };
	}
	// peer
	if (Array.isArray(v)) return { value: null, secrets };
	const custom = { ...(v.custom && typeof v.custom === 'object' ? v.custom : {}) };
	for (const f of PEER_SECRETS) {
		if (typeof custom[f] === 'string' && custom[f]) secrets[`${key}/${f}`] = custom[f];
		if (f in custom) custom[f] = '';
	}
	return { value: JSON.stringify({ ...v, custom }), secrets };
}

/**
 * Puts keys back into a value from a file. `current` = this device's value: a provider the file carries
 * without a key keeps this device's key for the same id AND the same endpoint (so importing a file without keys
 * never wipes them, and a file can never point an existing key at another server), and this device's
 * cloud-managed providers are kept.
 * @param {string} key @param {string} raw @param {Record<string,string>|null} secrets @param {string|null} current
 */
export function joinSecrets(key, raw, secrets, current) {
	const kind = SECRET_FIELDS[key];
	if (!kind) return raw;
	const v = parseJson(raw);
	if (v === undefined || v === null) return raw;
	const cur = current ? parseJson(current) : undefined;
	const s = secrets || {};
	if (kind === 'list') {
		if (!Array.isArray(v)) return raw;
		const curList = Array.isArray(cur) ? cur : [];
		const keep = curList.filter((p) => p && p.managedBy);
		const list = v
			.filter((p) => p && typeof p === 'object' && !Array.isArray(p) && !p.managedBy && typeof p.id === 'string' && p.id)
			.map((raw) => {
				const p = { ...raw };
				delete p.managedBy;
				for (const f of TEXT_FIELDS) if (f in p && typeof p[f] !== 'string') p[f] = String(p[f] ?? '');
				const fromFile = s[`${key}/${p.id}`];
				const mine = curList.find((c) => c && c.id === p.id && !c.managedBy && sameEndpoint(c.baseUrl, p.baseUrl))?.apiKey;
				return { ...p, apiKey: typeof fromFile === 'string' && fromFile ? fromFile : typeof mine === 'string' ? mine : '' };
			});
		return JSON.stringify([...list, ...keep]);
	}
	if (kind === 'object') {
		if (typeof v !== 'object' || Array.isArray(v)) return raw;
		const fromFile = s[key];
		const same = cur && typeof cur === 'object' && sameEndpoint(cur.baseUrl, v.baseUrl) && String(cur.preset ?? '') === String(v.preset ?? '');
		const mine = same && typeof cur.apiKey === 'string' ? cur.apiKey : '';
		return JSON.stringify({ ...v, apiKey: (typeof fromFile === 'string' && fromFile) || mine || '' });
	}
	if (typeof v !== 'object' || Array.isArray(v)) return raw;
	const custom = { ...(v.custom && typeof v.custom === 'object' ? v.custom : {}) };
	const curCustom = (cur && typeof cur === 'object' && cur.custom) || {};
	const sameServer = sameEndpoint(curCustom.host, custom.host) && String(curCustom.port ?? '') === String(custom.port ?? '');
	const sameTurn = sameEndpoint(curCustom.turnUrls, custom.turnUrls) && String(curCustom.turnUsername ?? '') === String(custom.turnUsername ?? '');
	custom.key = s[`${key}/key`] || (sameServer ? curCustom.key : '') || '';
	custom.turnCredential = s[`${key}/turnCredential`] || (sameTurn ? curCustom.turnCredential : '') || '';
	return JSON.stringify({ ...v, custom });
}

/** the same server (a kept key never follows a file to another one) @param {any} a @param {any} b */
function sameEndpoint(a, b) {
	const norm = (/** @type {any} */ u) => String(u ?? '').trim().replace(/\/+$/, '').toLowerCase();
	return norm(a) === norm(b);
}

/** every stored key the registry exports, by section @param {{getItem: (k: string) => string|null, keys: () => string[]}} storage */
function collect(storage) {
	/** @type {Record<string, Record<string, string>>} */
	const out = {};
	const all = storage.keys();
	for (const s of SECTIONS) {
		/** @type {Record<string, string>} */
		const vals = {};
		const names = new Set(s.keys);
		for (const k of all) if (s.prefixes?.some((p) => k.startsWith(p) && k.length > p.length)) names.add(k);
		for (const k of names) {
			if (isNeverExport(k)) continue;
			const v = storage.getItem(k);
			if (typeof v === 'string') vals[k] = v;
		}
		out[s.id] = vals;
	}
	return out;
}

/**
 * THE EXPORT. → the file object (no keys unless includeKeys; then `keys.plain` — encryptKeys swaps it).
 * @param {{getItem: (k: string) => string|null, keys: () => string[]}} storage
 * @param {{appVersion: string, now?: Date, includeKeys?: boolean}} opts
 */
export function buildSettingsFile(storage, { appVersion, now = new Date(), includeKeys = false }) {
	const raw = collect(storage);
	/** @type {Record<string, Record<string, string>>} */
	const sections = {};
	/** @type {Record<string, string>} */
	const secrets = {};
	/** @type {string[]} */
	const hadKeys = [];
	for (const [id, vals] of Object.entries(raw)) {
		/** @type {Record<string, string>} */
		const clean = {};
		for (const [k, v] of Object.entries(vals)) {
			const split = splitSecrets(k, v);
			if (split.value === null) continue;
			clean[k] = split.value;
			for (const [path, val] of Object.entries(split.secrets)) {
				hadKeys.push(path);
				if (includeKeys) secrets[path] = val;
			}
		}
		if (Object.keys(clean).length) sections[id] = clean;
	}
	return {
		format: FORMAT,
		version: FORMAT_VERSION,
		app: String(appVersion || ''),
		created: now.toISOString(),
		sections,
		keysIn: hadKeys.sort(),
		keys: includeKeys && hadKeys.length ? { plain: secrets } : null
	};
}

// ---------- crypto (WebCrypto: the browser's, or Node's in the unit layer) ----------
/** @param {Uint8Array} bytes */
function b64(bytes) {
	let s = '';
	for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
	return btoa(s);
}
/** @param {string} str */
function unb64(str) {
	const s = atob(String(str));
	const out = new Uint8Array(s.length);
	for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
	return out;
}
/**
 * The additional data of the lock: the key-bearing values (provider lists, voice, connection) exactly as
 * the file carries them. A file whose entries were edited after export no longer unlocks, so a locked key
 * can only ever land in the entry (and the server address) it was exported with.
 * @param {any} file
 */
function lockData(file) {
	/** @type {[string, string|null][]} */
	const rows = [];
	for (const k of Object.keys(SECRET_FIELDS).sort()) {
		const sec = file?.sections?.[SECTION_OF.get(k)];
		const v = sec && Object.prototype.hasOwnProperty.call(sec, k) ? sec[k] : null;
		rows.push([k, typeof v === 'string' ? v : null]);
	}
	return new TextEncoder().encode(`${FORMAT}/keys\n` + JSON.stringify(rows));
}

export class WrongPasswordError extends Error {
	constructor() {
		super('Wrong password, or the file was changed after it was exported: the keys in this file could not be unlocked. Nothing was changed.');
		this.name = 'WrongPasswordError';
	}
}

/** @param {Crypto} c @param {string} password @param {Uint8Array} salt @param {number} iterations */
async function deriveKey(c, password, salt, iterations) {
	const base = await c.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
	return c.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: /** @type {BufferSource} */ (salt), iterations }, base, { name: 'AES-GCM', length: 256 }, false, [
		'encrypt',
		'decrypt'
	]);
}

/**
 * Locks `keys.plain` with a password. A new random salt + IV every call; the password is not kept.
 * @param {any} file @param {string} password @param {{crypto?: Crypto, iterations?: number}} [opts]
 */
export async function encryptKeys(file, password, { crypto: c = globalThis.crypto, iterations = PBKDF2_ITERATIONS } = {}) {
	if (!file?.keys?.plain) return file;
	if (!password) throw new Error('A password is needed to protect the keys.');
	const salt = c.getRandomValues(new Uint8Array(16));
	const iv = c.getRandomValues(new Uint8Array(12));
	const key = await deriveKey(c, password, salt, iterations);
	const data = new Uint8Array(
		await c.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: lockData(file) }, key, new TextEncoder().encode(JSON.stringify(file.keys.plain)))
	);
	return {
		...file,
		keys: { encrypted: { alg: 'AES-256-GCM', kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: b64(salt) }, iv: b64(iv), data: b64(data) } }
	};
}

/**
 * → the keys as {path: value}. Throws WrongPasswordError (wrong password or a changed file) — before any write.
 * @param {any} file @param {string} password @param {{crypto?: Crypto}} [opts]
 */
export async function decryptKeys(file, password, { crypto: c = globalThis.crypto } = {}) {
	const k = file?.keys;
	if (!k) return null;
	if (k.plain) return { ...k.plain };
	const e = k.encrypted;
	if (!e || e.kdf?.name !== 'PBKDF2' || e.kdf?.hash !== 'SHA-256') throw new Error('The keys in this file use a lock this version cannot open.');
	const iterations = Math.round(Number(e.kdf.iterations));
	if (!(iterations >= MIN_ITERATIONS && iterations <= MAX_ITERATIONS)) throw new Error('The keys in this file use a lock this version cannot open.');
	try {
		const key = await deriveKey(c, String(password ?? ''), unb64(e.kdf.salt), iterations);
		const plain = await c.subtle.decrypt({ name: 'AES-GCM', iv: unb64(e.iv), additionalData: lockData(file) }, key, unb64(e.data));
		const obj = JSON.parse(new TextDecoder().decode(plain));
		if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('bad');
		/** @type {Record<string,string>} */
		const out = {};
		for (const [p, v] of Object.entries(obj)) if (typeof v === 'string') out[p] = v;
		return out;
	} catch {
		throw new WrongPasswordError();
	}
}

// ---------- validate ----------
/** '1.96.0' → [1, 96, 0] @param {string} v */
function semver(v) {
	const m = String(v || '').match(/^(\d+)\.(\d+)\.(\d+)/);
	return m ? [+m[1], +m[2], +m[3]] : null;
}
/** @param {string} a @param {string} b → a > b */
function newerThan(a, b) {
	const x = semver(a), y = semver(b);
	if (!x || !y) return false;
	for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
	return false;
}

/**
 * Reads a file's text. → {ok: true, file, notes, newer, encrypted, plainKeys} | {ok: false, error}
 * The returned `file` holds only known sections, known keys and string values; everything else is a note.
 * @param {string} text @param {{appVersion: string}} opts
 */
export function validateSettingsFile(text, { appVersion }) {
	if (typeof text !== 'string' || !text.trim()) return { ok: false, error: 'The file is empty.' };
	if (text.length > MAX_FILE_BYTES) return { ok: false, error: 'The file is too big to be a settings file.' };
	const obj = parseJson(text);
	if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, error: 'This is not a settings file (it is not JSON).' };
	if (obj.format !== FORMAT) return { ok: false, error: 'This is not a ThePrototype settings file.' };
	const version = Number(obj.version);
	if (!Number.isInteger(version) || version < 1) return { ok: false, error: 'The settings file has no format version.' };
	if (version > FORMAT_VERSION) {
		return { ok: false, error: `This file was made by a newer version of the app (${String(obj.app || '?')}). Update the app, then import it.` };
	}
	/** @type {string[]} */
	const notes = [];
	/** @type {Record<string, Record<string, string>>} */
	const sections = {};
	const src = obj.sections && typeof obj.sections === 'object' ? obj.sections : {};
	let unknownKeys = 0;
	let refused = 0;
	let themeValues = 0;
	for (const [id, vals] of Object.entries(src)) {
		const sec = SECTIONS.find((s) => s.id === id);
		if (!sec) {
			notes.push(`Section “${id}” is not known to this version: ignored.`);
			continue;
		}
		if (!vals || typeof vals !== 'object') continue;
		/** @type {Record<string, string>} */
		const ok = {};
		for (const [k, v] of Object.entries(vals)) {
			if (isNeverExport(k)) {
				refused++;
				continue;
			}
			if (sectionOfKey(k) !== id || typeof v !== 'string' || v.length > MAX_VALUE_CHARS) {
				unknownKeys++;
				continue;
			}
			ok[k] = k === 'customThemes' ? cleanThemesValue(v, (n) => (themeValues += n)) : v;
		}
		sections[id] = ok;
	}
	if (unknownKeys) notes.push(`${unknownKeys} setting${unknownKeys === 1 ? '' : 's'} this version does not know: ignored.`);
	if (themeValues) notes.push(`${themeValues} custom theme value${themeValues === 1 ? ' is' : 's are'} not a colour: left out.`);
	if (refused) notes.push(`${refused} sign-in, permission or privacy entr${refused === 1 ? 'y' : 'ies'}: never imported.`);
	const newer = newerThan(String(obj.app || ''), appVersion);
	if (newer) notes.push(`Made by a newer version (${obj.app}); this version (${appVersion}) imports what it knows.`);
	const k = obj.keys;
	const encrypted = !!(k && k.encrypted && typeof k.encrypted === 'object');
	const plainKeys = !!(k && !encrypted && k.plain && typeof k.plain === 'object');
	const keysIn = Array.isArray(obj.keysIn) ? obj.keysIn.filter((/** @type {any} */ p) => typeof p === 'string') : [];
	return {
		ok: true,
		newer,
		encrypted,
		plainKeys,
		notes,
		file: {
			format: FORMAT,
			version,
			app: String(obj.app || ''),
			created: String(obj.created || ''),
			sections,
			keysIn,
			keys: encrypted ? { encrypted: k.encrypted } : plainKeys ? { plain: Object.fromEntries(Object.entries(k.plain).filter(([, v]) => typeof v === 'string')) } : null
		}
	};
}

// ---------- preview ----------
/** text from a file, safe to show: no control or direction characters, cut short @param {any} t @param {number} [max] */
function shown(t, max = 40) {
	const c = String(t ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, '').trim();
	return c.length > max ? c.slice(0, max) + '…' : c;
}
/** the host of a server address, as shown in the preview @param {any} url */
function hostOf(url) {
	const raw = Array.isArray(url) ? url.join(', ') : String(url ?? '').trim();
	if (!raw) return '';
	for (const u of [raw, 'https://' + raw]) {
		try {
			const h = new URL(u).host;
			if (h) return shown(h, 80);
		} catch {
			/* next form */
		}
	}
	return shown(raw, 80);
}

/**
 * The servers a key-bearing value connects to. → [{id, name, url, host}]
 * @param {string} key @param {string|null} raw
 */
function endpointsOf(key, raw) {
	const kind = SECRET_FIELDS[key];
	const v = raw ? parseJson(raw) : undefined;
	/** @type {{id: string, name: string, url: string, host: string}[]} */
	const out = [];
	if (!kind || !v || typeof v !== 'object') return out;
	const add = (/** @type {string} */ id, /** @type {string} */ name, /** @type {any} */ url) => {
		const u = Array.isArray(url) ? url.join(',') : String(url ?? '').trim();
		out.push({ id, name, url: u, host: hostOf(url) });
	};
	if (kind === 'list') {
		if (!Array.isArray(v)) return out;
		for (const p of v) {
			if (!p || typeof p !== 'object' || p.managedBy || typeof p.id !== 'string') continue;
			add(p.id, shown(p.label || p.preset || p.kind || p.id || '?'), p.baseUrl);
			if (p.assetProxy) add(p.id + '/assetProxy', shown(p.label || p.kind || p.id) + ' download proxy', p.assetProxy);
		}
	} else if (kind === 'object') {
		if (!Array.isArray(v) && v.baseUrl) add(key, key === 'aiTts' ? 'Voice: speaking' : 'Voice: listening', v.baseUrl);
	} else if (!Array.isArray(v)) {
		const c = v.custom && typeof v.custom === 'object' ? v.custom : {};
		if (c.host) add('server', 'Session server', String(c.host) + (c.port ? ':' + c.port : ''));
		if (c.stunUrls) add('stun', 'STUN server', c.stunUrls);
		if (c.turnUrls) add('turn', 'TURN relay', c.turnUrls);
	}
	return out;
}

/**
 * What an import would change, per section — counts, provider names and "keys: yes/no", never a value.
 * @param {any} file a validated file @param {{getItem: (k: string) => string|null, keys: () => string[]}} storage
 */
export function previewImport(file, storage) {
	const keysIn = new Set(file.keysIn || []);
	return SECTIONS.filter((s) => file.sections[s.id]).map((s) => {
		const vals = file.sections[s.id];
		let changes = 0;
		for (const [k, v] of Object.entries(vals)) {
			const mine = storage.getItem(k);
			const mineClean = mine === null ? null : splitSecrets(k, mine).value;
			if (mineClean !== v) changes++;
		}
		// where the file's entries connect: `changed` = this device has the same entry at another address
		/** @type {{name: string, host: string, change: 'new'|'same'|'changed', was: string}[]} */
		const endpoints = [];
		for (const k of Object.keys(SECRET_FIELDS)) {
			if (typeof vals[k] !== 'string') continue;
			const mineE = endpointsOf(k, storage.getItem(k));
			for (const e of endpointsOf(k, vals[k])) {
				const m = mineE.find((x) => x.id === e.id);
				endpoints.push({ name: e.name, host: e.host, change: !m ? 'new' : sameEndpoint(m.url, e.url) ? 'same' : 'changed', was: m ? m.host : '' });
			}
		}
		const endpointChanged = endpoints.some((e) => e.change === 'changed');
		const providers = endpoints.map((e) => e.name + (e.host ? ` (${e.host})` : ''));
		const keys = [...keysIn].filter((p) => sectionOfKey(p.split('/')[0]) === s.id);
		return { id: s.id, label: s.label, device: !!s.device, defaultOn: !s.device && !endpointChanged, count: Object.keys(vals).length, changes, providers, endpoints, endpointChanged, keys: keys.length };
	});
}

// ---------- apply / backup / undo ----------
/** the entries of a provider list a cloud plugin owns (they hold a cloud token) @param {string|null} raw @returns {any[]} */
function managedOf(raw) {
	const v = raw ? parseJson(raw) : undefined;
	return Array.isArray(v) ? v.filter((p) => p && typeof p === 'object' && p.managedBy) : [];
}
/** a provider list without them @param {string} raw */
function withoutManaged(raw) {
	const v = parseJson(raw);
	return Array.isArray(v) ? JSON.stringify(v.filter((p) => !(p && typeof p === 'object' && p.managedBy))) : raw;
}

/** this device's values of every registered key (the person's own keys included — the backup stays on this
 * device, for BACKUP_DAYS at most; cloud-managed provider entries are NOT in it: Undo never writes them)
 * @param {{getItem: (k: string) => string|null, keys: () => string[]}} storage */
export function snapshotSettings(storage) {
	/** @type {Record<string, string>} */
	const values = {};
	for (const vals of Object.values(collect(storage))) Object.assign(values, vals);
	for (const k of Object.keys(values)) if (SECRET_FIELDS[k] === 'list') values[k] = withoutManaged(values[k]);
	return values;
}

/** the lists every tab merges (localList.js): a row the file brings back was put back on purpose, so an earlier removal
 * does not take it away again */
const MERGED_LISTS = ['customThemes', 'uiLayouts', 'aiProviders', 'meshProviders'];
/** @param {{getItem: (k: string) => string|null, setItem: (k: string, v: string) => any}} storage @param {string} key @param {string} text @param {number} now */
function putBack(storage, key, text, now) {
	if (!MERGED_LISTS.includes(key)) return;
	const gone = parseJson(storage.getItem(key + ':gone') || '');
	const rows = parseJson(text);
	if (!gone || typeof gone !== 'object' || !Array.isArray(rows)) return;
	let news = false;
	for (const r of rows) if (gone[r?.id] > 0) (gone[r.id] = -Math.max(now, gone[r.id] + 1)), (news = true);
	if (news) storage.setItem(key + ':gone', JSON.stringify(gone));
}

/**
 * THE IMPORT. Writes the ticked sections; returns the backup (also stored under BACKUP_KEY) for Undo import.
 * merge: keys in the file are written, the rest stay. replace: a ticked section's keys not in the file are
 * removed (back to their defaults). `secrets` = decryptKeys' result, or null (no keys: each provider keeps
 * this device's key for the same id). Call decryptKeys FIRST: a wrong password must throw before this runs.
 * All or nothing: when the backup or a value does not fit in storage, everything is put back and it throws.
 * @param {any} file @param {{getItem: (k: string) => string|null, setItem: (k: string, v: string) => any, removeItem: (k: string) => void, keys: () => string[]}} storage
 * @param {{sections: string[], mode?: 'merge'|'replace', secrets?: Record<string,string>|null, now?: Date, name?: string}} opts
 */
export function applyImport(file, storage, { sections, mode = 'merge', secrets = null, now = new Date(), name = '' }) {
	const ticked = new Set(sections);
	const backup = { created: now.toISOString(), name: String(name || ''), values: snapshotSettings(storage) };
	/** @type {[string, string|null][]} */
	const writes = [];
	for (const s of SECTIONS) {
		if (!ticked.has(s.id) || !file.sections[s.id]) continue;
		const vals = file.sections[s.id];
		for (const [k, v] of Object.entries(vals)) {
			if (isNeverExport(k) || sectionOfKey(k) !== s.id || typeof v !== 'string') continue;
			writes.push([k, joinSecrets(k, v, secrets, storage.getItem(k))]);
		}
		if (mode === 'replace') {
			for (const k of Object.keys(collect(storage)[s.id] || {})) {
				if (Object.prototype.hasOwnProperty.call(vals, k)) continue;
				const managed = SECRET_FIELDS[k] === 'list' ? managedOf(storage.getItem(k)) : [];
				writes.push([k, managed.length ? JSON.stringify(managed) : null]);
			}
		}
	}
	// the backup first, and it must really be stored (false = storage is full or blocked): no backup, no import
	if (storage.setItem(BACKUP_KEY, JSON.stringify(backup)) === false) {
		storage.removeItem(BACKUP_KEY);
		throw new Error('There is no room to keep your current settings for Undo import, so nothing was changed.');
	}
	let fit = true;
	for (const [k, v] of writes) {
		if (v === null) storage.removeItem(k);
		else {
			putBack(storage, k, v, now.getTime());
			if (storage.setItem(k, v) === false) fit = false;
		}
	}
	if (!fit) {
		undoImport(storage, now);
		throw new Error('The settings in this file do not fit in this browser’s storage. Nothing was changed.');
	}
	return { backup, written: writes.length };
}

/** the stored backup, or null. A backup older than BACKUP_DAYS (or without a date) is removed here.
 * @param {{getItem: (k: string) => string|null, removeItem?: (k: string) => void}} storage @param {Date} [now] */
export function readBackup(storage, now = new Date()) {
	const raw = storage.getItem(BACKUP_KEY);
	if (raw === null) return null;
	const b = parseJson(raw || '');
	const ok = b && typeof b === 'object' && b.values && typeof b.values === 'object';
	const age = ok ? now.getTime() - Date.parse(String(b.created)) : NaN;
	if (!ok || !(age < BACKUP_DAYS * 864e5)) {
		storage.removeItem?.(BACKUP_KEY);
		return null;
	}
	return b;
}

/**
 * UNDO IMPORT: every registered key back to the backup (keys the backup lacks are removed), then the backup goes.
 * Provider entries a cloud plugin manages stay as they are NOW (the backup never held them).
 * @param {{getItem: (k: string) => string|null, setItem: (k: string, v: string) => any, removeItem: (k: string) => void, keys: () => string[]}} storage
 * @param {Date} [now]
 */
export function undoImport(storage, now = new Date()) {
	const b = readBackup(storage, now);
	if (!b) return false;
	const has = (/** @type {string} */ k) => Object.prototype.hasOwnProperty.call(b.values, k);
	/** @param {string} k @param {string|null} v the person's own value from the backup */
	const put = (k, v) => {
		const managed = SECRET_FIELDS[k] === 'list' ? managedOf(storage.getItem(k)) : [];
		if (managed.length) {
			const own = v === null ? [] : parseJson(withoutManaged(v));
			v = JSON.stringify([...(Array.isArray(own) ? own : []), ...managed]);
		}
		if (v === null) return storage.removeItem(k);
		putBack(storage, k, v, now.getTime());
		storage.setItem(k, v);
	};
	for (const k of Object.keys(snapshotSettings(storage))) if (!has(k)) put(k, null);
	for (const [k, v] of Object.entries(b.values)) if (typeof v === 'string' && sectionOfKey(k)) put(k, v);
	storage.removeItem(BACKUP_KEY);
	return true;
}

/** a file name: theprototype-settings-2026-12-07.json @param {Date} [now] */
export function settingsFileName(now = new Date()) {
	return `theprototype-settings-${now.toISOString().slice(0, 10)}.json`;
}
