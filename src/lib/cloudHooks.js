import { writable, get } from 'svelte/store';
import { safeStorage, storageIsolated } from './safeStorage';
import { exportMode } from './export/exportBoot.js';
import { playEntry } from './play/playEntry.js';

/**
 * Open-core extension points (roadmap #13 batch M1). These seams are INERT in the
 * open-source build — with no cloud plugin loaded they change nothing — but let a
 * closed "cloud" plugin (loaded via cloudPlugin.js) layer identity, roles and rooms
 * on top of the engine WITHOUT the OSS repo carrying any of that code.
 *
 * LEAF module (svelte/store and two zero-import leaves) so it can be imported by
 * peerHandler + UI without closing a module cycle — the peerApproval.js precedent.
 */

// --- Capability gate (receive-side) -----------------------------------------

/**
 * Message types that must ALWAYS be applied regardless of any capability provider:
 * dropping them would break the connection / handshake / mesh itself, not just a
 * feature. A capability provider only ever gates CONTENT/MUTATION messages ON TOP
 * of this floor. Keep this list to structurally-required protocol messages.
 */
const ALWAYS_ALLOWED = new Set([
	'hosts', // mesh peer discovery
	'userdata', // whitelist sync
	'cloud', // the plugin's OWN control channel (roles, room announces) — never gate it
	'locked', // lock-state restore on handshake
	'ratelimited', // 71 TR7: "some of yours were dropped" — a notice, no content; a viewer can still be the one saying it
	// late-joiner full-state REQUESTS (answering them is how a peer ever syncs)
	'getobjects',
	'getmissed', // the same ask, for what one other person made while we were joining
	// the `getstate` feature: one ask that stands for the requests below. On the floor because it only asks; each
	// kind is then checked on its own (peerHandler APPLY.getstate), and every reply stays gateable
	'getstate',
	'getnodes',
	'getannotations',
	'getmodulestate',
	'getjoints',
	'getchat', // 37 R15: the chat-history REQUEST (its reply stays gateable, the getnodes rule)
	// 60 Q2: "I opened the fast movement channel on this connection" — transport, no content. A
	// gated hello would leave a viewer's avatar on the slow channel while the host thinks it is fast
	'fastchan',
	// fix-agenttest 4: "my page went hidden / is back" — transport about the link itself, the
	// fastchan rule: gated for a viewer, a backgrounded phone would be dropped as a ghost again
	'linkaway',
	// A1/A2: WHERE A PEER IS STANDING. On the floor because it is the ROOM GATE'S OWN
	// EVIDENCE - a plugin that gated `atscene` would silently switch off scene adoption
	// AND every room gate built on it (`canApplyByRoom` reads no evidence, so it allows
	// everything), i.e. it would relax the gate by tightening one message. It is presence
	// besides, which is this floor's own family.
	'atscene',
	// 77 C3: live-subtitle consent ("caption my voice") is presence about the SENDER, like atscene;
	// a plugin that gated it for a viewer would silently never caption that viewer. Lines ride it too
	// and every receiver re-checks them (consenting speaker + the elected transcriber or the speaker).
	'livecap',
	// 25-E: the session clock's round trip. Protocol, not content — a plugin that gated it
	// for a viewer would leave that viewer stamping on its own machine's clock, so every
	// latest-wins write it made would sort wrongly against the room's.
	'clockping',
	'clockpong',
	// 25-F: whether a join was approved, declined or refused as full. Protocol about the
	// connection itself, sent before any content — gating it would put a joiner back to
	// waiting out a 90 s window for an answer that already arrived.
	'joinresult',
	// DEVX #18: the flow trigger log. On the floor beside `getnodes` for the same reason
	// the list gives — answering a full-state REQUEST is how a peer ever syncs, and this
	// one decides whether a joiner sees a collected world or a reset one. The `triggers`
	// REPLY is deliberately NOT here: a reply is content, and every other domain leaves
	// its content gateable (`getnodes` is on the floor, `nodes` is not).
	'gettriggers',
	// 56 C5: the agent chat. A VIEWER may ask an agent (the release proof: "a viewer's message is delivered
	// with role viewer and an edit request is refused") — a plugin that dropped a viewer's unknown types
	// would make the agent deaf to them instead. It is text and protocol, never a scene mutation: the
	// agent page reads the sender's role from rolesInfo and gates what the request may do, and only the
	// host/an admin's `mute` is obeyed there.
	'agentchat',
	// 48 S2: the Timeline's sequences REQUEST, the `getnodes` rule again (the `seqs` reply stays
	// gateable). Off the floor, a cloud build's just-approved joiner reads as a viewer until its
	// role grant lands, its handshake `getseqs` was dropped, and a late joiner never got the
	// room's sequences (48-int, preview-1-39 proof: timeline "a late joiner gets the sequence")
	'getseqs',
	// 49 J1: the rest of `requestFullState`'s burst, the same rule for the older domains. Off
	// the floor since 1.38, a just-approved cloud joiner (a viewer until its grant) got no HUD,
	// HUD values, shader graphs, authored animation, scene look or room anchor from the host.
	// Their REPLIES (`huds`, `hudvalues`, `shadergraphs`, `animations`, `scenepost`,
	// `roomanchor`) stay gateable.
	'gethuds',
	'gethudvalues',
	'getshadergraphs',
	'getanim',
	'getscenepost',
	// 98 P1: the bake REQUEST (its `scenebake` reply stays gateable)
	'getscenebake',
	'getroomanchor',
	// 50 Y1: "send me the shared buffer of this code tab" — the getnodes rule: a REQUEST is
	// floor (a just-approved viewer must still see the text everyone is typing), its `ytext`
	// reply and every update stay gateable, which is what keeps a viewer read-only.
	'getytext',
	// 56 C10: the scene chats REQUEST (its `tpchats` reply stays gateable)
	'gettpchats',
	// 60 Q5: the shared reference images REQUEST (the `underlay` replies stay gateable)
	'getunderlays',
	// fix-live (plans review #5, roadmap 49 follow-up): the last three `get*` requests off the
	// floor. A viewer asking for the project manifest, a missing asset's bytes (or thumbnail) or
	// one big material preset was DROPPED, so a cloud viewer's Explorer never filled in and a
	// shared texture or preset stayed missing. Each only asks; the answerer sends what it already
	// shares, and the replies (`manifest`, `assetfile`/`assetstart`/`assetchunk`/`assetmissing`,
	// `matpresetpart`) stay gateable.
	'getproject',
	'getasset',
	'getmatpreset',
	// 60-int: "the link you are sending on is dead at my end — use this conn". Transport, no
	// content: a gated relink leaves a viewer's host talking into a closed link after a drop
	'relink',
	// 56 C13: a session-volume byte REQUEST. A viewer may browse and copy (Open / Copy to my library), and
	// the host answers it only for a hash inside the share scope it sent that peer (sessionVolumes.js);
	// and its CANCEL, which only ever stops bytes flowing to the sender itself
	'volget',
	'volresolve',
	'volcancel'
]);

/** @type {((peerId: string, msgType: string) => boolean) | null} */
let capabilityProvider = null;

// --- Waiting for the plugin ---------------------------------------------------
//
// A build that loads a cloud plugin has roles, but only once the plugin has registered. Until then nobody
// can say what a peer may do, so everything above the floor waits: it is held in arrival order and goes
// through the whole dispatch chain, gate included, the moment the plugin has spoken. startCloudPlugin ends
// the wait every way it can end (registered, refused, failed, took too long, nothing to load).

/** Does this build or device load a cloud plugin? (startCloudPlugin reads the same two) */
export function cloudPluginExpected() {
	// 61 G3: a "Test with players" bot never loads the hosted tier (it would sign in as the host's account)
	if (exportMode || storageIsolated) return false;
	if (import.meta.env?.VITE_CLOUD_PLUGIN || safeStorage.getItem('cloudPluginUrl')) return true;
	// the play entry may name its own build (cloudPlugin.pluginUrl): that alone is a plugin to wait for
	return !!(playEntry && (import.meta.env?.VITE_CLOUD_PLAY_PLUGIN || safeStorage.getItem('cloudPlayPluginUrl')));
}

let rolesSettled = false;

/** Is the plugin still to speak? (A message above the floor waits while this is true.) */
export function rolesPending() {
	return !rolesSettled && cloudPluginExpected();
}

/** who waits for the plugin to speak (whenRolesSettled) @type {(() => void)[]} */
let settleWaiters = [];

/** Resolves once the plugin has spoken: at once when it already has, or when none is to come. @returns {Promise<void>} */
export function whenRolesSettled() {
	return rolesPending() ? new Promise((resolve) => settleWaiters.push(resolve)) : Promise.resolve();
}

/** tests only */
export const rolesDebug = {
	reset() {
		rolesSettled = false;
	}
};

/** @param {string} msgType @returns {boolean} on the floor: applied whatever anybody's role is */
export function isFloorMessage(msgType) {
	return ALWAYS_ALLOWED.has(msgType);
}

/** what the wait may hold, per peer and in all: a stuck load must not become a memory leak */
const HELD_PER_PEER = 2000;
const HELD_BYTES_PER_PEER = 64 * 1024 * 1024;
const HELD_BYTES_ALL = 128 * 1024 * 1024;
const HELD_ALL = 8000;

/** About what one held message weighs: its text, and the binary parts text does not show. @param {any} data */
function heldSize(data) {
	let bytes = Number(data?.buffer?.byteLength) || 0;
	if (Array.isArray(data?.items)) for (const item of data.items) bytes += Number(item?.buffer?.byteLength) || 0;
	try {
		bytes += JSON.stringify(data)?.length ?? 0;
	} catch {
		// not text: the count limits still hold it
	}
	return bytes;
}
/** @type {{peerId: string, run: () => void, bytes: number}[]} */
let held = [];
/** @type {Map<string, {count: number, bytes: number}>} */
const heldBy = new Map();
let heldBytes = 0;

/**
 * Hold one message until the plugin has spoken.
 * @param {string} peerId @param {any} data only its size is read @param {() => void} run applies it later
 * @returns {boolean} false = over the limits, the message is dropped
 */
export function holdUntilRoles(peerId, data, run) {
	const bytes = heldSize(data);
	const mine = heldBy.get(peerId) ?? { count: 0, bytes: 0 };
	if (held.length >= HELD_ALL || mine.count >= HELD_PER_PEER || mine.bytes + bytes > HELD_BYTES_PER_PEER || heldBytes + bytes > HELD_BYTES_ALL) return false;
	mine.count++;
	mine.bytes += bytes;
	heldBy.set(peerId, mine);
	heldBytes += bytes;
	held.push({ peerId, run, bytes });
	return true;
}

/** The plugin has spoken, whatever it said: apply what waited, in order, and stop waiting. */
export function settleRoles() {
	if (rolesSettled) return;
	rolesSettled = true;
	const waiters = settleWaiters;
	settleWaiters = [];
	for (const resolve of waiters) resolve();
	const due = held;
	held = [];
	heldBy.clear();
	heldBytes = 0;
	for (const message of due) {
		try {
			message.run();
		} catch (e) {
			console.error('held message threw:', e);
		}
	}
}

/**
 * The role a peer has for a decision made HERE about something it asked for. `null` = this build has no roles.
 * A build meant to have roles that does not have them (yet, or the plugin failed) answers viewer.
 * @param {string} peerId @returns {string | null}
 */
export function knownRoleOf(peerId) {
	/** @type {any} */
	const roles = get(rolesInfo);
	if (typeof roles?.roleOf === 'function') {
		try {
			return roles.roleOf(peerId) ?? null;
		} catch {
			return cloudPluginExpected() ? 'viewer' : null;
		}
	}
	return !roles && cloudPluginExpected() ? 'viewer' : null;
}

/**
 * Install (or clear) the capability provider. A cloud plugin sets this to enforce
 * roles: e.g. return false for a viewer-role peer's mutating message types.
 * @param {((peerId: string, msgType: string) => boolean) | null} fn
 */
export function setCapabilityProvider(fn) {
	capabilityProvider = typeof fn === 'function' ? fn : null;
}

/** play-viewer-plays: which peers may PLAY as a guest (a roles plugin names its viewers) @type {((peerId: string) => boolean) | null} */
let playGuestPolicyFn = null;
/**
 * Install (or clear) the play-guest policy. It never widens `canApply`: a guest's messages stay refused
 * there, and while THIS peer is in Play the refused play messages get one second look (playGuestGate.js).
 * @param {((peerId: string) => boolean) | null} fn
 */
export function setPlayGuestPolicy(fn) {
	playGuestPolicyFn = typeof fn === 'function' ? fn : null;
	playGuestPolicyInstalled.set(!!playGuestPolicyFn);
}
/** is a play-guest policy installed? playGuest.js loads the gate when one is and THIS peer is in Play */
export const playGuestPolicyInstalled = writable(false);
/** Is this peer a play guest? No policy, or one that throws, means no. @param {string} peerId @returns {boolean} */
export function playGuestPolicy(peerId) {
	if (!playGuestPolicyFn) return false;
	try {
		return playGuestPolicyFn(peerId) === true;
	} catch {
		return false;
	}
}

/** 61 G3: the test-players role gate, checked AFTER the plugin's (it can only refuse more) @type {((peerId: string, msgType: string) => boolean) | null} */
let testGate = null;
/** 61 G3: install (or clear) the gate "Test with players" uses for its bots' roles. @param {((peerId: string, msgType: string) => boolean) | null} fn */
export function setTestPlayersGate(fn) {
	testGate = typeof fn === 'function' ? fn : null;
}

/**
 * The ONE receive-side choke point (peerHandler `conn.on('data')`): may a message
 * of `msgType` from `peerId` be applied locally? Default — no provider and no plugin
 * expected — allows everything, so the OSS build is byte-identical to today. Above the
 * floor, nothing is allowed while the plugin is still to speak. A throwing provider is
 * treated as allow, so a buggy plugin can never brick the mesh.
 * @param {string} peerId @param {string} msgType @returns {boolean}
 */
export function canApply(peerId, msgType) {
	if (ALWAYS_ALLOWED.has(msgType)) return true;
	if (testGate) {
		try {
			if (testGate(peerId, msgType) === false) return false;
		} catch {
			/* a broken test gate refuses nothing */
		}
	}
	if (!capabilityProvider) return !rolesPending();
	try {
		return capabilityProvider(peerId, msgType) !== false;
	} catch {
		return true;
	}
}

/** True when a capability provider is installed (a cloud plugin is gating). */
export function hasCapabilityProvider() {
	return !!capabilityProvider;
}

// --- Identity / auth hook ----------------------------------------------------

/**
 * Auth provider consulted at connect/approve time. Optional methods:
 *   authorize(peerId): boolean  — pre-approve a known/authenticated peer without a
 *     manual Approve (the provider maintains its own async login state; this call
 *     is a synchronous lookup against it). Returns false/undefined = defer to the
 *     normal whitelist+approval flow.
 *   onPeerConnect(peerId): void — observe accepted connections (identity binding).
 *   decide(peerId, cloudMeta): 'admit' | 'deny' | {label} — 29 (rooms access). When
 *     present it replaces `authorize`: `cloudMeta` is the joiner's dial data
 *     (cloudApi.connectToPeer's 2nd arg, null when absent); 'deny' refuses with no
 *     approval card; an object is the normal card, carrying `label`.
 *   admitNotice(peerId, cloudMeta): {text?, turnOff?, turnOffLabel?} | null — F-5 (fix-live,
 *     optional). Core tells the HOST about EVERY automatic admission (toast + notification
 *     history, with Remove); the provider says WHY in `text` and may offer `turnOff()` (e.g.
 *     switch "Allow guests to join automatically" off). Null/absent = the generic notice.
 * @type {any}
 */
let authProvider = null;

/** @param {any} provider */
export function setAuthProvider(provider) {
	authProvider = provider || null;
}

/** @returns {any} the installed auth provider, or null */
export function getAuthProvider() {
	return authProvider;
}

// --- Plugin message channel --------------------------------------------------
//
// The plugin is a separate build with no access to the engine's stores, so this is
// its ONLY way to replicate its own state across the mesh (roles, room announces).
// Core routes inbound `{ type: 'cloud', payload }` messages to the handler; the
// plugin broadcasts with cloudApi.sendCloud(payload). 'cloud' is in ALWAYS_ALLOWED
// so a plugin's own capability gate can never drop its control channel.

/** @type {((peerId: string, payload: any) => void) | null} */
let messageHandler = null;

/** @param {((peerId: string, payload: any) => void) | null} fn */
export function setMessageHandler(fn) {
	messageHandler = typeof fn === 'function' ? fn : null;
}

/** Core → plugin: deliver an inbound cloud message. @param {string} peerId @param {any} payload */
export function dispatchCloudMessage(peerId, payload) {
	if (!messageHandler) return;
	try {
		messageHandler(peerId, payload);
	} catch (e) {
		console.error('cloud message handler threw:', e);
	}
}

// --- UI mount points ---------------------------------------------------------
//
// A cloud plugin renders its own UI (login, Browse Rooms, roles) into these slots
// WITHOUT the OSS build importing any plugin component. Each slot holds a MOUNT
// FUNCTION `(targetElement) => cleanupFn`, so the plugin can be a separate build
// (its own framework/version) — core just hands it a DOM node (see CloudSlot).

/** @type {import('svelte/store').Writable<((el: HTMLElement) => (() => void) | void) | null>} */
export const connectSlot = writable(null);

/** @type {import('svelte/store').Writable<((el: HTMLElement) => (() => void) | void) | null>} */
export const usersSlot = writable(null);

/** Connect info-drawer section (CN, roadmap #14) — room/host settings render here.
 * @type {import('svelte/store').Writable<((el: HTMLElement) => (() => void) | void) | null>} */
export const drawerSlot = writable(null);

/** Profile dropdown section (PM, roadmap #14) — the cloud login / account UI renders
 * here (moved out of the Connect pill).
 * @type {import('svelte/store').Writable<((el: HTMLElement) => (() => void) | void) | null>} */
export const profileSlot = writable(null);

/** profile-notify (the profile-menu review's direction C seam): Settings sections a cloud plugin fills, keyed by
 * section. Only `account` exists — Settings ▸ Account: the plugin's Email, Sign-in methods and Devices groups
 * (uir-account moved the last two out of the profile menu), then core's Connected apps. Core draws the page (title,
 * nav row, search) only while a plugin has mounted into it or a connector provider is installed, so the OSS Settings
 * has no Account page.
 * @type {import('svelte/store').Writable<Record<string, (el: HTMLElement) => (() => void) | void>>} */
export const settingsSlots = writable({});
/** the section keys `mountSettingsSection` accepts */
export const SETTINGS_SLOT_KEYS = ['account'];

/** 28-A5 (roadmap #28, publish · play · remix): THE SAVE ROW'S NEIGHBOUR. Rendered
 * directly under the Save row's format segment in the logo menu (Sidebar.svelte),
 * because a Publish row anywhere else is a row nobody finds. The plugin renders its
 * own `.side-row`-styled element; Sidebar republishes the row look under the slot so
 * a foreign button reads as a native row. Null without a plugin = the row does not
 * exist, so the OSS menu is byte-identical.
 * @type {import('svelte/store').Writable<((el: HTMLElement) => (() => void) | void) | null>} */
export const sidebarSlot = writable(null);

/** Roles bridge (2026-07-25): the cloud plugin publishes the live roles so CORE can
 * render a per-peer role control next to Watch, gate viewer actions, etc. Shape:
 * `{ myId, myRole, amAdmin, order:[…], roleOf(id), setRole(id,role) }` or null (no
 * plugin). Kept a plain object so a separately-built plugin owns the logic.
 * @type {import('svelte/store').Writable<any>} */
export const rolesInfo = writable(null);

/** V2 (versioning): the hooks-contract version a plugin can require via its
 * `compatibleHooks` export — a plugin needing a NEWER contract fails closed
 * (cloudPlugin.startCloudPlugin). Additive members keep using plugin-side typeof
 * probes; bump only on incompatible surface changes.
 *
 * v3 (roadmap #28-A, 2026-09): + buildSceneBundle / loadRemoteScene / camera.* /
 * startPlay / stopPlay / mountSidebar / setCommunityProvider. Every member is
 * additive and typeof-probed, but the plugin that USES them declares
 * `compatibleHooks = 3` and must fail closed on a v2 engine — which is what the bump
 * buys (MAINTAINING.md, "coupled change": the plugin deploys AFTER the core deploy). */
export const CLOUD_HOOKS_VERSION = 3;

/** V2: `{name, version}` published by the loaded plugin via api.setPluginInfo —
 * Settings ▸ About renders it as a "Cloud plugin x.y.z" row. Null without a plugin.
 * @type {import('svelte/store').Writable<{name: string, version: string} | null>} */
export const cloudPluginInfo = writable(null);

/**
 * v3.1 (roadmap 29 G-3, hosted AI): ONE extra status line under each mesh-job card,
 * e.g. "You are #3 in queue for the hosted AI". The plugin installs a FUNCTION
 * (`api.setMeshJobStatus(fn)`); `fn()` → string | null, null renders nothing. It is a
 * function rather than a string so the plugin owns the wording and the moment: core
 * re-reads it whenever the store is SET (a function is never `===` its last value in
 * svelte's equality check, so setting the same fn again is a poke) and whenever the
 * job list changes. Null = no plugin, the card is byte-identical.
 * @type {import('svelte/store').Writable<(() => string | null) | null>} */
export const meshJobStatus = writable(null);

/**
 * 37 R20 — "REPORT A PROBLEM": where a finished report goes. The plugin installs
 * `{submit(report) → Promise<{ok, id?, reason?, error?}>, account() → {signedIn, name?}}`
 * (`api.setProblemReporter`); core draws the whole report — screenshot, boxes, note,
 * consent — and calls `submit` only when the person presses Send with the box ticked.
 * `report` = `{note, marks: [{x,y,w,h}] (fractions of the picture), meta, perf | null,
 * shot: Blob | null}`. Null = no plugin: the report is saved on this device instead.
 * @type {import('svelte/store').Writable<{submit: (report: any) => Promise<any>, account?: () => any} | null>} */
export const problemReporter = writable(null);

/**
 * 37-fx (R19): the CLOUD's own "what's new". Core's What's New window reads the bundled
 * CHANGELOG.md, which knows nothing about the hosted service (rooms, publishing, sign-in…);
 * the plugin publishes one section `{title, markdown}` and the window draws it above the
 * releases, through the same escaped markdown subset as the changelog (so the plugin cannot
 * inject markup). NULL without a plugin — the OSS window is byte-identical.
 * @type {import('svelte/store').Writable<{title: string, markdown: string} | null>} */
export const whatsNewCloud = writable(null);

export const WHATS_NEW_CLOUD_MAX = 20000; // characters of markdown

/** Validate + publish (or clear with null) the cloud section. @param {any} section */
export function setWhatsNewCloud(section) {
	if (!section || typeof section.markdown !== 'string' || !section.markdown.trim()) {
		whatsNewCloud.set(null);
		return false;
	}
	const title = typeof section.title === 'string' && section.title.trim() ? section.title.trim().slice(0, 80) : 'Cloud';
	whatsNewCloud.set({ title, markdown: section.markdown.slice(0, WHATS_NEW_CLOUD_MAX) });
	return true;
}

/**
 * 21-G5 (F7): CROSS-SCENE PRESENCE, the rolesInfo-bridge shape one domain over. The
 * rooms plugin publishes who is in the project's OTHER rooms/scenes and core renders
 * it in the Users popover — chips, a Watch that says WHY it cannot reach them (a peer
 * outside your mesh is unreachable by design), and an Invite whose transport belongs
 * entirely to the plugin. NULL without a plugin, and every reader treats null as
 * "render nothing" — the OSS build is byte-identical (the open-core rule).
 *
 * Shape (loose on purpose; core reads defensively):
 *   { myRoomId: string|null,
 *     rooms: [{ id, name, scene, hostPeerId, members: [{peerId, name, mode}] }],
 *     invite?: (peerId, room) => void }
 * @type {import('svelte/store').Writable<any>} */
export const scenePresence = writable(null);

/**
 * R22-R1: WHO OWNS A SHARED FILE, the `rolesInfo` bridge shape one domain over. A
 * shared-library row carries an owner so the Explorer can say who put it there, and
 * "who" has three tiers the app can actually distinguish:
 *
 *   · the peer ID          — always available, and all an anonymous peer has
 *   · a nickname           — `userdata` slot 1, already replicated, still unverified
 *   · an ACCOUNT username  — only a logged-in user has one, and only the cloud plugin
 *     knows it, which is why this is a bridge and not a store core writes
 *
 * The third tier is the one that earns a checkmark: core renders it as verified
 * because an authenticated plugin vouched for it, and renders nothing at all without
 * a plugin. NULL is the OSS state and every reader treats it as "no account" — never
 * as "not logged in", which is a claim core is in no position to make.
 *
 * Shape (loose on purpose; core reads defensively):
 *   { username: string, verified?: boolean }
 * @type {import('svelte/store').Writable<any>} */
export const cloudIdentity = writable(null);

/** Plugin seam for the above (cloudApi). Passing null clears it — a logout must be
 * able to take the checkmark back. @param {any} info */
export function setCloudIdentity(info) {
	cloudIdentity.set(info && typeof info === 'object' && info.username ? info : null);
}

/**
 * 28-A6: THE COMMUNITY SOURCE, as a provider the plugin installs. The Templates modal's
 * Community tab reads the PR-gated GitHub gallery in the OSS build; a cloud plugin swaps
 * the source by publishing an object here, and `sceneTemplates.loadCommunityGallery`
 * consults it FIRST. Core never learns what is behind it (open-core: no PocketBase, no
 * URLs, no product copy here). NULL is the OSS state and RESTORES the GitHub source — a
 * logout must be able to take the swap back, the `setCloudIdentity(null)` precedent.
 *
 * Shape (the plugin owns the logic; core reads defensively — see OPEN-CORE.md):
 *   { list(opts: {force?: boolean}) → Promise<entry[]>   // gallery-shaped rows
 *     load(entry) → Promise<boolean>                      // a card click; true = applied
 *     notice?() → {text: string, href?: string} | null   // ONE row above the grid
 *     submit?: {label: string, href?: string, action?: () => void} }
 *                                                         // replaces "Submit yours on GitHub"
 * @type {import('svelte/store').Writable<any>} */
export const communityProvider = writable(null);

/** Plugin seam for the above (cloudApi.setCommunityProvider). Anything without a
 * `list` function reads as null — a half-built provider must not blank the tab.
 * @param {any} provider */
export function setCommunityProvider(provider) {
	communityProvider.set(
		provider && typeof provider === 'object' && typeof provider.list === 'function' ? provider : null
	);
}

/**
 * LIB-04: "My nodes", a person's own node({...}) modules kept in their account. Set by the cloud plugin while someone
 * is signed in (cloudApi.setMyNodesProvider); NULL is the OSS state and a signed-out tab (the palette then has no My
 * nodes and the agent is told nobody is signed in). Core never learns where the rows live.
 *
 * Shape (core reads defensively, and re-checks every row: a row's text is parsed and hashed here, never trusted):
 *   { list() -> Promise<{ lib: string, version: string, code: string }[]>   // the account's rows, every version or the newest
 *     save(row: { lib, version, name, code, hash }) -> Promise<{ ok: true } | { ok: false, error: string }>
 *                                                                          // one NEW version; never overwrites a saved one
 *     remove?(lib: string) -> Promise<void> }                              // the person's own Delete (never the AI)
 * @type {import('svelte/store').Writable<any>} */
export const myNodesProvider = writable(null);

/** Plugin seam for the above. Anything without `list` and `save` reads as null. @param {any} provider */
export function setMyNodesProvider(provider) {
	myNodesProvider.set(
		provider && typeof provider === 'object' && typeof provider.list === 'function' && typeof provider.save === 'function' ? provider : null
	);
}

/**
 * 116: THE COMMUNITY LIBRARY (kits: a node, a system, a scene), as a provider the cloud plugin installs
 * (cloudApi.setLibraryProvider). NULL is the OSS state: core alone has no library, so no kind chips, no palette
 * group and no listing view show. Core never learns where the rows live, and it trusts nothing a row says: every
 * field is shown as text, picture addresses must be https, and kit bytes are checked against the version's digest
 * by the install path before anything is written (OPEN-CORE.md has the row shapes).
 *
 * Shape:
 *   { search({q, kind, sort, page}) -> Promise<{ items: row[], more?: boolean }>   // kind: 'node' | 'system' | 'scene'
 *     get(itemId) -> Promise<listing | null>
 *     versions(itemId) -> Promise<version[]>                  // newest first
 *     fetchBundle(versionId) -> Promise<Uint8Array>           // the .tpkit bytes; only the install path calls it
 *     publish?(draft), report?(itemId, reason, text), mine?(), canPublish?(),
 *     denylist?() -> Promise<{digests: string[], pieces: string[]}> }   // read at scene open, join and on play pages
 * @type {import('svelte/store').Writable<any>} */
export const libraryProvider = writable(null);

/** Plugin seam for the above. Anything without `search`, `get`, `versions` and `fetchBundle` reads as null: a
 * half-built provider must not put an empty library in the app. @param {any} provider */
export function setLibraryProvider(provider) {
	const ok = provider && typeof provider === 'object' && ['search', 'get', 'versions', 'fetchBundle'].every((k) => typeof provider[k] === 'function');
	libraryProvider.set(ok ? provider : null);
}

/**
 * Plan 116: the install path's own entry for a proposal (communityInstall.js registers it when it loads). It takes
 * ids only, shows the person's install card and resolves with what THEY pressed. NULL = this build has no install
 * path, and a proposal is refused. `refused` is a CODE (mismatch, removed, newer, modules, full), never words: no text
 * of a kit comes back through this seam.
 * @typedef {(p: {item: string, version: string, by: string}) => Promise<'added' | 'declined' | 'busy' | {refused: string}>} KitProposer */
/** @type {KitProposer | null} */
let kitProposer = null;
/** @param {KitProposer | null} fn */
export function setKitProposer(fn) {
	kitProposer = typeof fn === 'function' ? fn : null;
}
export function getKitProposer() {
	return kitProposer;
}

/**
 * R22-R1: the owner stamp for a row WE publish. Three tiers, best first, and the
 * `account` key is present ONLY when a plugin vouched for one — its absence is what
 * makes the Explorer's checkmark mean something.
 * @param {string} peerId @param {string} name
 * @returns {{id: string, name: string, account?: string}}
 */
export function ownerStamp(peerId, name) {
	const id = String(peerId ?? '');
	const who = get(cloudIdentity);
	/** @type {any} */
	const out = { id, name: String(name ?? '') };
	if (who?.username) out.account = String(who.username);
	return out;
}

// --- 36-community (C4/C2/C6): game identity events + hearts --------------------------------
//
// All ADDITIVE and typeof-probed (no CLOUD_HOOKS_VERSION bump): without a plugin nothing
// listens, both stores stay null, and every reader renders nothing — the OSS build is
// byte-identical (the open-core rule).

/** @typedef {{ gameId: string, buildId: string, preset: string, title: string, template: string,
 *   parentGameId: string, appVersion: string }} ExportBuilt */

/** @type {Set<(info: ExportBuilt) => void>} */
const exportBuiltListeners = new Set();
/** @type {Set<(slug: string) => void>} */
const templateOpenListeners = new Set();

/** cloudApi `onExportBuilt(fn)` — an export zip was built (a signed-in plugin registers the build).
 *  @param {(info: ExportBuilt) => void} fn @returns {() => void} off */
export function onExportBuilt(fn) {
	if (typeof fn !== 'function') return () => {};
	exportBuiltListeners.add(fn);
	return () => exportBuiltListeners.delete(fn);
}
/** core → plugin: the exporter's last step. A throwing listener never fails an export.
 *  @param {ExportBuilt} info */
export function notifyExportBuilt(info) {
	for (const fn of exportBuiltListeners) {
		try {
			fn({ ...info });
		} catch (e) {
			console.error('export-built listener threw:', e);
		}
	}
}

/** cloudApi `onTemplateOpen(fn)` — a Games-tab template was started (C2's "template opens").
 *  @param {(slug: string) => void} fn @returns {() => void} off */
export function onTemplateOpen(fn) {
	if (typeof fn !== 'function') return () => {};
	templateOpenListeners.add(fn);
	return () => templateOpenListeners.delete(fn);
}
/** core → plugin: the Games tab started `slug` @param {string} slug */
export function notifyTemplateOpen(slug) {
	for (const fn of templateOpenListeners) {
		try {
			fn(String(slug));
		} catch (e) {
			console.error('template-open listener threw:', e);
		}
	}
}

/** @typedef {{ e: string, c: string, b: string, d: string, x: string }} FunnelEvent */

/** @type {Set<(ev: FunnelEvent) => void>} */
const funnelListeners = new Set();
/** 76 FW2: events from before the plugin registered (ob_view fires at boot); flushed to the first
 *  listener, capped — an engine with no plugin keeps at most this many and sends nothing
 *  @type {FunnelEvent[]} */
const funnelQueue = [];
const FUNNEL_QUEUE_MAX = 20;
/** something listens (a plugin that counts) — Settings ▸ Privacy offers its switch only then */
export const funnelListening = writable(false);

/** cloudApi `onFunnelEvent(fn)` — 76 FW2: one anonymous first-visit funnel event (onboarding/
 *  funnel.js decided it may be counted). Only closed-vocabulary fields, never an id.
 *  @param {(ev: FunnelEvent) => void} fn @returns {() => void} off */
export function onFunnelEvent(fn) {
	if (typeof fn !== 'function') return () => {};
	funnelListeners.add(fn);
	funnelListening.set(true);
	for (const ev of funnelQueue.splice(0)) {
		try {
			fn({ ...ev });
		} catch (e) {
			console.error('funnel listener threw:', e);
		}
	}
	return () => funnelListeners.delete(fn);
}
/** core → plugin @param {FunnelEvent} ev */
export function notifyFunnelEvent(ev) {
	if (!funnelListeners.size) {
		if (funnelQueue.length < FUNNEL_QUEUE_MAX) funnelQueue.push({ ...ev });
		return;
	}
	for (const fn of funnelListeners) {
		try {
			fn({ ...ev });
		} catch (e) {
			console.error('funnel listener threw:', e);
		}
	}
}

/** @typedef {{ v: 1, s: string, d: string, e: any[] }} PlayStatsBeacon */
/** @type {Set<(b: PlayStatsBeacon) => boolean | void>} */
const playStatsListeners = new Set();
/** 102 M4: something sends play statistics (a plugin that counts) — without it core collects nothing */
export const playStatsListening = writable(false);

/** cloudApi `onPlayStats(fn)` — 102 M4: one anonymous play-statistics beacon for the published scene
 *  on screen (play/playStats.js decided it may be counted). `fn` must send it SYNCHRONOUSLY (it is
 *  called from pagehide) and return true when it went out. Closed vocabularies + the scene id the
 *  page was opened with; never a player id. No queue: a beacon nobody takes is simply not sent.
 *  @param {(b: PlayStatsBeacon) => boolean | void} fn @returns {() => void} off */
export function onPlayStats(fn) {
	if (typeof fn !== 'function') return () => {};
	playStatsListeners.add(fn);
	playStatsListening.set(true);
	return () => {
		playStatsListeners.delete(fn);
		playStatsListening.set(playStatsListeners.size > 0);
	};
}
/** core → plugin; true when a listener says it went out @param {PlayStatsBeacon} b */
export function notifyPlayStats(b) {
	let sent = false;
	for (const fn of playStatsListeners) {
		try {
			if (fn(JSON.parse(JSON.stringify(b))) === true) sent = true;
		} catch (e) {
			console.error('play stats listener threw:', e);
		}
	}
	return sent;
}

/**
 * C6: THE HEART FOR THE SCENE ON SCREEN — the play-link start card and a published game's pause
 * menu render a heart toggle while this is set. The plugin sets it after loading a published
 * scene and clears it when the scene is replaced. Shape (the plugin owns the logic):
 *   { count: number, liked: boolean, toggle(): Promise<{liked: boolean, count: number} | null> }
 * `toggle` resolving null = refused (signed out → the plugin already asked to sign in; a failed
 * write) and the button rolls its optimistic flip back.
 * @type {import('svelte/store').Writable<any>} */
export const sceneHeart = writable(null);

/** Plugin seam for the above (cloudApi.setSceneHeart). Anything without a `toggle` reads as null.
 * @param {any} info */
export function setSceneHeart(info) {
	sceneHeart.set(info && typeof info === 'object' && typeof info.toggle === 'function' ? info : null);
}

/**
 * F-5 (fix-live): A STANDING SETTING THAT IS NEVER INVISIBLE — a small badge on the Connect
 * pill, e.g. "Public · guests join" while a listed room auto-admits guests. The plugin sets it
 * (cloudApi.setConnectBadge) whenever the setting changes; null hides it. Shape:
 *   { text: string (≤ 32 chars), title?: string (tooltip, ≤ 200), onClick?: () => void }
 * @type {import('svelte/store').Writable<{text: string, title: string, onClick: (() => void) | null} | null>} */
export const connectBadge = writable(null);

/** @param {any} badge */
export function setConnectBadge(badge) {
	const text = badge && typeof badge === 'object' ? String(badge.text ?? '').trim().slice(0, 32) : '';
	connectBadge.set(
		text
			? {
					text,
					title: String(badge.title ?? '').slice(0, 200),
					onClick: typeof badge.onClick === 'function' ? badge.onClick : null
				}
			: null
	);
}

/**
 * fix-live (reports): entries a plugin adds to the Users PEER menu (right-click a peer), under
 * core's own. `run(peerId, {name})` gets the peer's session id and the name the roster shows.
 * The cloud plugin's "Report…" lives here. Set via cloudApi.setPeerMenuItems; [] clears.
 * @type {import('svelte/store').Writable<{id: string, label: string, run: (peerId: string, info: {name: string}) => void}[]>} */
export const peerMenuItems = writable([]);

/** @param {any} items */
export function setPeerMenuItems(items) {
	const list = Array.isArray(items) ? items : [];
	peerMenuItems.set(
		list
			.filter((i) => i && typeof i.run === 'function' && String(i.label ?? '').trim())
			.slice(0, 8)
			.map((i, n) => ({ id: String(i.id ?? 'item-' + n).slice(0, 40), label: String(i.label).trim().slice(0, 40), run: i.run }))
	);
}

/**
 * 71 AS3: the ROOM-ACCESS fixes the block toast offers. A session block holds a PEER ID, and a guest
 * (not signed in) comes back with a fresh one, so blocking a guest offers the real fix in the same
 * toast. Core owns "Require approval to join" for this session (every automatic join, invite links
 * included, becomes the approval card); a plugin adds what only it can do. Shape, all optional:
 *   { isGuest(peerId) → boolean | null   false = signed in: the account block list already holds,
 *                                         so the toast stays the plain one; null/absent = unknown (guest)
 *     requireApproval() → void|Promise   also make the ROOM ask (the cloud's "Require approval to join")
 *     signedInOnly() → void|Promise      offered as "Signed-in people only" only when present
 *     state() → {gated?, signedInOnly?}  what is on already (that button is then left out) }
 * Null = the OSS state: the toast offers Require approval only. Set via cloudApi.setRoomAccess.
 * @type {import('svelte/store').Writable<any>} */
export const roomAccess = writable(null);
/** @param {any} p */
export function setRoomAccess(p) {
	roomAccess.set(p && typeof p === 'object' ? p : null);
}

/**
 * Roadmap 86 B1/B5: THE CLAUDE CONNECTOR's account half, as a provider the cloud plugin installs. A person
 * presses Connect Claude in their own tab; the PLUGIN (signed in) asks the connector service for a
 * single-use pairing and lists / revokes the account's connected apps. Core draws every button and runs
 * every relayed call (src/lib/connector/). NULL is the OSS state: no Connect Claude button anywhere, no
 * Settings ▸ Account ▸ Connected apps — the OSS build points to the local `serve` instead.
 *
 * Shape (the plugin owns the logic; core reads defensively):
 *   { pair({resume}) → Promise<{wsUrl, pairingToken, expiresAt?, replaces?, connections?}>
 *        // rejects with `{code: 'signin'}` when nobody is signed in
 *     connections() → Promise<{connections: {id, client, redirectHost?, scopes, created?, lastUsed?}[], tab?: {linked, since, visible}}>
 *     revoke(id) → Promise<void>          // one connected app
 *     revokeAll() → Promise<void>         // every connected app + this tab's link
 *     account() → {signedIn: boolean, name?: string} }
 * @type {import('svelte/store').Writable<any>} */
export const connectorProvider = writable(null);

/** 86-fix N1: set by the plugin while the connector is built in and nobody is signed in
 * (cloudApi.mountConnectorSignIn). FW-AI (76): core only reads whether it is set and draws "Sign in to connect"
 * itself, which opens the profile pop-up (the one sign-in place); the mount is not rendered. Once signed in the
 * plugin installs the provider and passes null. Null (the OSS build, or signed in) = nothing.
 * @type {import('svelte/store').Writable<any>} */
export const connectorSignInSlot = writable(null);

/** Plugin seam for the above (cloudApi.setConnectorProvider). Anything without `pair` reads as null.
 * @param {any} provider */
export function setConnectorProvider(provider) {
	connectorProvider.set(
		provider && typeof provider === 'object' && typeof provider.pair === 'function' ? provider : null
	);
}
