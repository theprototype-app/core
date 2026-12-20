import { get } from 'svelte/store';
import { HELPER_LAYER } from './helperLayer'; // 60 Q5
import { showToast, apiToast, appNotice, peers, cloudIdentity, userdata, waitingForApproval } from '../stores/appStore';
import { globalScene, globalCamera, globalRenderer, orbitControls, cameraClaim, isLocked, isVRMode } from '../stores/sceneStore';
import { requestConnect } from './peerApproval';
import { removePeer } from './peerModeration'; // 71 TR7
import { sessionHost } from './connectionState';
import { VIEWER_FLOOR } from './testPlayers/roles.js'; // NET-22: the viewer floor is one list
// 55 A4: invite grants for the roles plugin (store-only)
import { inviteGrantFor, onInvitesChange, isAgentPeer, joinedVia } from './inviteStore';
import {
	setCapabilityProvider,
	setPlayGuestPolicy,
	setAuthProvider,
	getAuthProvider,
	setMessageHandler,
	connectSlot,
	usersSlot,
	profileSlot,
	settingsSlots,
	SETTINGS_SLOT_KEYS,
	drawerSlot,
	rolesInfo,
	scenePresence,
	CLOUD_HOOKS_VERSION,
	cloudPluginInfo,
	sidebarSlot,
	setCommunityProvider,
	setLibraryProvider,
	settleRoles
} from './cloudHooks';
import { notifyOn } from './notifyPrefs';
import { openSettingsAt } from './settings/openSettingsAt.js'; // uir-account: cloudApi.openSettings
// 21-G5 (F7): the two reads a rooms roster wants — which scene this session is in,
// and who is playing. Both leaves (levels reaches sessions, but nothing on the
// cloudPlugin path is in history's import subtree — App alone imports this module).
import { currentLevel } from './levels';
import { myPlayMode, peerPlayModes } from './gamePresence';
import { onPlayOrigin, playUrl } from './playOrigin.js';
import { safeStorage, storageIsolated } from './safeStorage'; // 61 G3: storageIsolated
import { setLockMode, lockMode } from './lockMode'; // 80a K15
// v3.1 (roadmap 29 G-3): the hosted-AI preset seam. Both provider modules are LEAVES
// (svelte/store + safeStorage), so a static edge from here closes nothing.
import { meshJobStatus, onExportBuilt, onTemplateOpen, onFunnelEvent, onPlayStats, setSceneHeart, problemReporter, setWhatsNewCloud, setConnectBadge, setPeerMenuItems, setConnectorProvider, connectorSignInSlot, setRoomAccess, setMyNodesProvider, setLibraryProvider } from './cloudHooks';
// 36-community (C4): a leaf (svelte/store only) — safe as a static edge
import { gameIdentity, ensureGameId, forkGameId } from './gameIdentity.js';
import { exportMode } from './export/exportBoot.js';
// 94 SP1: the play entry (`/play`) loads the play-side plugin build and says so (a leaf)
import { playEntry } from './play/playEntry.js';
import { publishSlot, publishedLink, openPublishExport, publishDraft } from './export/exportStores.js';
// CL-5 (37-continuity): a zero-import leaf — the scene-change feed over autosave's dirtyPulse
import { sceneChangeFeed } from './sceneChangeFeed.js';
import { holdCapture } from './captureHold.js'; // 1.92 int: room thumbnails draw the saved shape mid-play

// 28-A (roadmap #28, publish · play · remix): the seams below reach cycle-sensitive
// modules — sessions is history-family, cameraBookmarks imports objectActions, playMode is
// imported from shortcuts — so none of them may be a STATIC edge from here (the moduleSDK
// rule: assume a static edge into those consumers closes a cycle). The two that need a
// SYNCHRONOUS surface (camera.bookmarks/recall, startPlay/stopPlay) read PRIMED dynamic
// imports resolved before register() runs; the async ones (buildSceneBundle,
// loadRemoteScene) import inline, the sceneTemplates.loadRemoteScene idiom.
/** @type {any} */
let cameraBookmarksLib = null;
/** @type {any} */
let playModeLib = null;
/** CL-5: autosave is history-family (it imports the whole snapshot machinery), so its `dirtyPulse`
 *  arrives through the same primed dynamic import as the two above. App already loaded it at boot.
 *  @type {any} */
let autosaveLib = null;
/** 94 SP1 (94-routes Q2 F2): the aiPresets seam's provider stores, PRIMED rather than static — a static
 * edge put the AI provider tables (and their imports) in every shared play link's boot. The editor has
 * them in its own boot anyway, so the prime resolves at once there and the seam stays synchronous;
 * the play entry never loads them and offers no aiPresets (plugins typeof-probe it). */
/** @type {any} */ let aiLib = null;
/** @type {any} */ let meshLib = null;
const aiReady = playEntry
	? Promise.resolve()
	: Promise.all([import('./ai/providers'), import('./ai/meshProviders')]).then(([a, m]) => {
			aiLib = a;
			meshLib = m;
		});
async function primeSeams() {
	await aiReady;
	[cameraBookmarksLib, playModeLib, autosaveLib] = await Promise.all([import('./cameraBookmarks'), import('./playMode'), import('./autosave')]);
}
/** CL-5: `sceneRevision()` / `onSceneChange(fn)` — nothing subscribes until a plugin asks */
const sceneFeed = sceneChangeFeed(() => autosaveLib?.dirtyPulse ?? null);

/**
 * Open-core plugin loader (roadmap #13 batch M1). At boot, if a cloud plugin URL is
 * configured, dynamic-`import()` it and hand it the cloud API. With nothing
 * configured this is a no-op, so the OSS build is unchanged.
 *
 * Config (first match wins):
 *   - `VITE_CLOUD_PLUGIN` build env — the production cloud deploy bakes in its URL.
 *   - `localStorage.cloudPluginUrl` — a dev override to load a local plugin build
 *     against a stock OSS app (the CL-1 dev loop).
 *
 * DYNAMIC import only (a static edge would drag the closed plugin into the OSS
 * bundle and can close a module cycle — the moduleSDK rule).
 */
export async function startCloudPlugin() {
	// 36-export: an exported game is the OSS runtime alone — the hosted tier never loads there
	if (exportMode) return settleRoles();
	// 61 G3: nor does a "Test with players" bot frame
	if (storageIsolated) return settleRoles();
	let url = '';
	try {
		url = pluginUrl();
	} catch {
		url = '';
	}
	if (!url) return settleRoles();

	// Held messages must not wait on a load that never ends. A plugin that arrives after this takes over.
	const tooLong = setTimeout(() => {
		withoutRoles('The cloud plugin is taking too long to load: guests are view-only for now.');
	}, Number(safeStorage.getItem('cloudPluginWaitMs')) || PLUGIN_WAIT_MS);
	try {
		const mod = await import(/* @vite-ignore */ url);
		// V2 fail-closed gate: a plugin may declare the hooks contract it NEEDS.
		// Strictly `>`, never `!==` — new-app + old-plugin is blessed (hooks stay
		// inert); only old-app + new-plugin refuses to register.
		const needs = Number(mod.compatibleHooks ?? (mod.default && mod.default.compatibleHooks));
		if (Number.isFinite(needs) && needs > CLOUD_HOOKS_VERSION) {
			withoutRoles('Cloud plugin requires a newer app version. Running in local mode, guests are view-only.');
			return;
		}
		const register = mod.register || (mod.default && (mod.default.register || mod.default));
		if (typeof register !== 'function') {
			withoutRoles('Cloud plugin loaded but exports no register(). Ignoring, guests are view-only.');
			return;
		}
		await primeSeams();
		await register(makeCloudApi());
		console.log('cloud plugin registered:', url);
		settleRoles();
	} catch (e) {
		console.error('cloud plugin failed to load:', e);
		withoutRoles('Cloud plugin failed to load. Running in local mode, guests are view-only.');
	} finally {
		clearTimeout(tooLong);
	}
}

/**
 * Which plugin build this page loads. 94 SP1 (agreed with 94-routes, A1): the play entry asks for the
 * PLAY-SIDE build first (`VITE_CLOUD_PLAY_PLUGIN`, dev override `cloudPlayPluginUrl`) and falls back to
 * the editor's, so nothing breaks before a play build is deployed. Same register/compatibleHooks contract.
 * @returns {string}
 */
export function pluginUrl() {
	const ls = (/** @type {string} */ k) => (typeof localStorage !== 'undefined' && safeStorage.getItem(k)) || '';
	const editor = import.meta.env.VITE_CLOUD_PLUGIN || ls('cloudPluginUrl') || '';
	if (!playEntry) return editor;
	return import.meta.env.VITE_CLOUD_PLAY_PLUGIN || ls('cloudPlayPluginUrl') || editor;
}

/** how long messages may wait for the plugin (`localStorage.cloudPluginWaitMs`: the dev override, as `cloudPluginUrl`) */
const PLUGIN_WAIT_MS = 30000;

/** What a peer may still do when a build meant to have roles has none: what a viewer may (the plugin's
 * own list), so people still see and hear each other. */
const NO_ROLES_ALLOWED = new Set(VIEWER_FLOOR);

/**
 * This build has roles and the plugin did not come: nobody's role is known, so nobody gets more than a
 * viewer does, except the host we joined (it holds the room's scene, and a joiner must receive it).
 * @param {string} message
 */
function withoutRoles(message) {
	showToast(message);
	setCapabilityProvider(
		(peerId, msgType) =>
			NO_ROLES_ALLOWED.has(msgType) ||
			peerId === get(sessionHost) ||
			/** @type {any[]} */ (get(waitingForApproval) ?? []).some((w) => w?.[0] === peerId)
	);
	settleRoles();
}

/**
 * v3.1 (roadmap 29 G-3, hosted AI) — ONE plugin-managed provider preset, in BOTH
 * provider lists. Core keeps ownership of the stores: the plugin describes one entry
 * per domain and never sees the others' keys. `tag` marks the plugin's own entry
 * (`managedBy` on the config), so a user-created provider — which carries no tag — is
 * untouchable by construction rather than by care.
 *
 * ACTIVATION takes TWO guards, both required: `activate.<domain>` (the caller's
 * permission — the plugin passes !userHas) AND the slot being empty or already ours.
 * Either alone leaves a hole: the first misses "they have a provider but it is not the
 * selected one", the second misses "they just deleted the selected one". And one
 * trap the lane brief spelled out: `addAiProvider`/`addMeshProvider` make the FIRST
 * provider active whenever the slot is empty, so a seed that is NOT allowed to
 * activate has to put the previous pointer back, or guard 1 leaks through the add.
 *
 * `enable: true` also flips the master aiEnabled / meshGenEnabled, and ONLY when our
 * entry is the active one (the plugin gates that to once per device on its side).
 * Switching a feature on for somebody is a bigger liberty than offering them a row.
 *
 * `null` for `ai` or `mesh` REMOVES that entry (the store's own remove re-points the
 * active slot at the first remaining provider, exactly as a user delete does).
 */
function aiNotReady() {
	if (!aiLib || !meshLib) throw new Error('aiPresets: the AI provider stores are not loaded yet (a register() runs after them)');
}
const aiPresets = {
	/** does the user have a provider of their OWN (the tagged entry excluded)?
	 *  @param {string} tag @returns {{ai: boolean, mesh: boolean}} */
	userHas: (tag) => (aiNotReady(), {
		ai: get(aiLib.aiProviders).some((/** @type {any} */ p) => p.managedBy !== tag),
		mesh: get(meshLib.meshProviders).some((/** @type {any} */ p) => p.managedBy !== tag)
	}),
	/**
	 * Create / update / remove the managed entry in aiProviders + meshProviders.
	 * @param {string} tag
	 * @param {{ai?: any, mesh?: any, activate?: {ai?: boolean, mesh?: boolean}, enable?: boolean}} opts
	 * @returns {{ai: {id: string, active: boolean}, mesh: {id: string, active: boolean}, enabled: {ai: boolean, mesh: boolean}}}
	 */
	seed(tag, { ai, mesh, activate, enable } = {}) {
		aiNotReady();
		if (typeof tag !== 'string' || !tag) throw new Error('aiPresets.seed: a non-empty tag is required');
		const mayActivate = { ai: activate?.ai !== false, mesh: activate?.mesh !== false };
		const out = { ai: { id: '', active: false }, mesh: { id: '', active: false }, enabled: { ai: false, mesh: false } };

		out.ai.id = seedOne(tag, ai, mayActivate.ai, {
			list: aiLib.aiProviders,
			active: aiLib.aiActiveProvider,
			add: (/** @type {any} */ cfg) => aiLib.addAiProvider({ ...cfg, preset: 'custom' }),
			update: aiLib.updateAiProvider,
			remove: aiLib.removeAiProvider,
			setActive: aiLib.setAiActiveProvider
		});
		out.ai.active = !!out.ai.id && get(aiLib.aiActiveProvider) === out.ai.id;
		if (enable && out.ai.active && !get(aiLib.aiEnabled)) {
			aiLib.setAiEnabled(true);
			out.enabled.ai = true;
		}

		out.mesh.id = seedOne(tag, mesh, mayActivate.mesh, {
			list: meshLib.meshProviders,
			active: meshLib.meshActiveProvider,
			add: (/** @type {any} */ cfg) => meshLib.addMeshProvider({ kind: 'comfyui', ...cfg }),
			update: meshLib.updateMeshProvider,
			remove: meshLib.removeMeshProvider,
			setActive: meshLib.setMeshActiveProvider
		});
		out.mesh.active = !!out.mesh.id && get(meshLib.meshActiveProvider) === out.mesh.id;
		if (enable && out.mesh.active && !get(meshLib.meshGenEnabled)) {
			meshLib.setMeshGenEnabled(true);
			out.enabled.mesh = true;
		}
		return out;
	}
};

/**
 * One domain of `aiPresets.seed`. Returns the managed entry's id, or '' when there is
 * none (removed, or nothing offered). @param {string} tag @param {any} cfg
 * @param {boolean} mayActivate @param {any} s the domain's store + writers
 * @returns {string}
 */
function seedOne(tag, cfg, mayActivate, s) {
	const existing = get(s.list).find((/** @type {any} */ p) => p.managedBy === tag) || null;
	if (!cfg || typeof cfg !== 'object') {
		if (existing) s.remove(existing.id);
		return '';
	}
	// the plugin describes FIELDS; the identity (id) and the ownership (managedBy) are
	// core's to assign, so a config carrying either cannot re-point an entry
	const fields = { ...cfg };
	delete fields.id;
	delete fields.managedBy;
	let id = existing?.id || '';
	if (existing) {
		s.update(id, { ...fields, managedBy: tag });
	} else {
		const before = get(s.active);
		id = s.add({ ...fields, managedBy: tag });
		// the store activates a first provider on its own — undo that when the caller
		// may not activate (guard 1 would otherwise leak through the add)
		if (!mayActivate && get(s.active) !== before) s.setActive(before);
	}
	const active = get(s.active);
	if (mayActivate && (!active || active === id)) s.setActive(id);
	return id;
}

/**
 * The API surface handed to a cloud plugin's `register(api)`. Deliberately small
 * and stable: peer hooks, UI mount points, and a couple of context accessors.
 * @returns {any}
 */
export function makeCloudApi() {
	return {
		/** contract version — bump when the surface changes incompatibly.
		 *  v2 (roadmap #14 PM): + mountProfile, mountConnectDrawer.
		 *  v2.3 (versioning): + setPluginInfo (plugin-side typeof probe).
		 *  v3 (roadmap #28-A): + buildSceneBundle, loadRemoteScene, camera, startPlay,
		 *  stopPlay, mountSidebar, setCommunityProvider — the publish · play · remix seams. */
		version: CLOUD_HOOKS_VERSION,

		/** V2: publish the loaded plugin's identity for Settings ▸ About.
		 *  @param {any} info `{name, version}` (null clears) */
		setPluginInfo: (info) =>
			cloudPluginInfo.set(
				info ? { name: String(info.name || 'cloud'), version: String(info.version || '') } : null
			),

		// --- peer hooks ---
		/** install the receive-side capability gate (roles enforcement) */
		setCapabilityProvider,
		/** name the peers that may play as guests while this peer is in Play (probe: typeof) */
		setPlayGuestPolicy,
		/** install the identity/auth provider (pre-approve known peers) */
		setAuthProvider,
		getAuthProvider,

		// --- shared state ---
		/** the first-run notice banner store — rebrand or clear (set null) it */
		appNotice,
		/** push the signed-in account's {username, avatar, email} (or null on sign-out)
		 *  — core uses it as the default collaborative identity + menu display (v2) */
		setAccountIdentity: (/** @type {any} */ id) => cloudIdentity.set(id || null),

		// --- context accessors ---
		/** the live PeerConnection (id, connections, send…), or null before connect */
		getPeers: () => get(peers),
		/** the id of the peer whose session we joined, or null when WE are the host —
		 *  lets the plugin make the session host the roles authority (admin) — v2.1 */
		sessionHost: () => get(sessionHost),
		/** dial a peer through the normal request flow (join a room) — v2. 29: an optional
		 *  `cloudMeta` (plain JSON, ≤ 1 KB) rides the join dial to the host's auth hook
		 *  (`decide(peerId, cloudMeta)`) — a knock's name, a room-code proof. */
		connectToPeer: (/** @type {string} */ peerId, /** @type {any} */ cloudMeta) => requestConnect(peerId, cloudMeta),
		/** 29: this engine carries `cloudMeta` on dials and consults `authProvider.decide`
		 *  (admit / deny / knock-with-label). Absent on older engines — probe it. */
		dialMeta: true,
		/** 55 A4 — INVITE LINKS, host-side (additive, typeof-probed like `dialMeta`). Core
		 *  checks every invite proof itself (`inviteStore.verifyInviteDial`) and admits; the
		 *  roles plugin grants EDIT only from `grantFor(peerId)` = `{meta, record, role}` —
		 *  the dial's own proof and the record it named (with the KEY, host-only) — and
		 *  re-verifies the proof itself (the roomAccess pattern). Null = not an invite join.
		 *  `onChange(fn) -> off` fires on any create/use/revoke; `isAgent(peerId)` is the
		 *  self-declared `kind: "agent"`; `joinedVia(peerId)` = 'invite'|'approval'|'guest'. */
		invites: {
			grantFor: (/** @type {string} */ peerId) => inviteGrantFor(peerId),
			onChange: (/** @type {() => void} */ fn) => onInvitesChange(fn),
			isAgent: (/** @type {string} */ peerId) => isAgentPeer(peerId),
			joinedVia: (/** @type {string} */ peerId) => joinedVia(peerId)
		},
		/** 69 T4: this page is served from the separate PLAY origin (`VITE_PLAY_ORIGIN`): player-only,
		 *  and nothing that signs anyone in belongs here (a token on this origin is what the split
		 *  exists to avoid). Absent on older engines — probe it; false on the app origin. */
		playOrigin: onPlayOrigin,
		/** 94 SP1 (A2): this page is the slim play entry (`/play`) — editor slots never render here;
		 *  `mountProfile` mounts into the play start card's `#play-account-slot` */
		playEntry,
		/** 69 T4: an absolute play / embed URL — on the play origin when one is configured, else here.
		 *  @param {string} path e.g. `/?s=<id>&play=1&embed=1` */
		playUrl: (/** @type {string} */ path) => playUrl(String(path ?? '/')),

		// --- plugin message channel (replicate the plugin's own state) ---
		/** broadcast a cloud message to all peers (roles, room announces) */
		sendCloud: (/** @type {any} */ payload) => {
			const p = get(peers);
			if (p && typeof p.send === 'function') p.send({ type: 'cloud', payload });
		},
		/** receive inbound cloud messages: handler(peerId, payload) */
		onCloudMessage: (/** @type {any} */ fn) => setMessageHandler(fn),

		// --- UI mount points (mount fn: (el) => cleanup) ---
		/** render into the Connect pill (login / Browse Rooms) */
		mountConnect: (/** @type {any} */ mountFn) =>
			connectSlot.set(typeof mountFn === 'function' ? mountFn : null),
		/** render into the Users popover (roles section) */
		mountUsersSection: (/** @type {any} */ mountFn) =>
			usersSlot.set(typeof mountFn === 'function' ? mountFn : null),
		/** render into the profile dropdown (login / account / preferences) — v2 */
		mountProfile: (/** @type {any} */ mountFn) =>
			profileSlot.set(typeof mountFn === 'function' ? mountFn : null),
		/** profile-notify: may the plugin show this kind of automatic notification? The per-device switches in
		 *  Settings ▸ Interface ▸ Notifications; the plugin's kinds are `roomInvites` and `contests`. Unknown = true.
		 *  @param {string} kind */
		notificationOn: (/** @type {string} */ kind) => notifyOn(String(kind)),
		/** profile-notify: fill a Settings section — only `'account'` (Settings ▸ Account) so far. The section exists
		 *  only while mounted; pass a non-function to remove it. Additive (no version bump): plugins typeof-probe it.
		 *  @param {string} key @param {any} mountFn `(el) => cleanup` */
		mountSettingsSection: (/** @type {string} */ key, /** @type {any} */ mountFn) => {
			if (!SETTINGS_SLOT_KEYS.includes(key)) return false;
			settingsSlots.update((m) => {
				const next = { ...m };
				if (typeof mountFn === 'function') next[key] = mountFn;
				else delete next[key];
				return next;
			});
			return true;
		},
		/** uir-account: open Settings on a page (a deep-link key: 'account', 'interface'…) and, optionally, at an element
		 *  of it (an id the page — or the plugin's own section — renders). Returns false for a malformed request. Additive
		 *  (no version bump): probe with typeof. @param {string} section @param {string} [anchor] */
		openSettings: (/** @type {string} */ section, /** @type {string | undefined} */ anchor) => openSettingsAt(String(section ?? ''), anchor ?? null),
		/** render into the Connect info drawer (room / host settings) — v2 */
		mountConnectDrawer: (/** @type {any} */ mountFn) =>
			drawerSlot.set(typeof mountFn === 'function' ? mountFn : null),
		/** publish the live roles so core can render per-peer role controls + gate
		 *  viewer actions (2026-07-25). Pass null to clear. */
		setRolesInfo: (/** @type {any} */ info) => rolesInfo.set(info || null),

		// --- 80a K15: the room's lock mode, for the room settings (additive; typeof-probe it) ---
		/** 'select' (lock while selected, default) | 'edit' (lock only while editing); false = not
		 *  ours to set (host or admin only). Everyone follows the host's value. */
		setLockMode: (/** @type {any} */ mode) => setLockMode(mode),
		/** the current mode, and a subscription to it: {mode, at} */
		lockMode: { get: () => get(lockMode).mode, subscribe: (/** @type {any} */ fn) => lockMode.subscribe(fn) },

		// --- 21-G5 (F7): cross-scene presence, v2.4 --------------------------------
		/** publish who is in the project's OTHER rooms/scenes (the rolesInfo bridge
		 *  shape — see cloudHooks.scenePresence for the document). Null clears. */
		setScenePresence: (/** @type {any} */ data) => scenePresence.set(data || null),
		/** the scene THIS session is in (the manifest name set by save/travel), or
		 *  null before the project machinery is used — what a room's heartbeat
		 *  publishes as its `scene` */
		currentScene: () => get(currentLevel)?.name ?? null,
		/** who is playing: my own mode plus every peer's (absent = editor) — what a
		 *  room's heartbeat publishes as its members' `mode` chips */
		playModes: () => ({ mine: myPlayMode(), peers: { ...get(peerPlayModes) } }),
		/** the display roster `[[peerId, name], …]` (self first, the userdata shape) —
		 *  what a room's heartbeat publishes as its members' names */
		peerRoster: () => (/** @type {any[]} */ (get(userdata)) ?? []).map((u) => [u[0], u[1] || '']),
		/** capture a downscaled JPEG Blob of the current viewport (room thumbnails) —
		 *  renders a fresh frame then reads the canvas synchronously so it works without
		 *  preserveDrawingBuffer. Returns null in VR / before the renderer exists. v2.2 */
		captureThumbnail: async (/** @type {number} */ maxW = 480) => {
			const r = /** @type {any} */ (get(globalRenderer));
			const scene = get(globalScene);
			const cam = get(globalCamera);
			if (!r || !scene || !cam || r.xr?.isPresenting) return null;
			// 60 Q5: no editor scaffolding (light helpers, reference images) in a room/publish picture
			const mask = /** @type {any} */ (cam).layers?.mask;
			// 1.92 int (device-lab-192 r1920-01 r2): a room/publish picture taken mid-play draws the saved shape, not the tween
			const releaseCapture = holdCapture();
			try {
				/** @type {any} */ (cam).layers?.disable(HELPER_LAYER);
				r.render(scene, cam);
				const src = r.domElement;
				const sw = src.width || maxW;
				const scale = Math.min(1, maxW / sw);
				const w = Math.max(1, Math.round(sw * scale));
				const h = Math.max(1, Math.round((src.height || maxW) * scale));
				const c = document.createElement('canvas');
				c.width = w;
				c.height = h;
				const ctx = c.getContext('2d');
				if (!ctx) return null;
				ctx.drawImage(src, 0, 0, w, h);
				releaseCapture();
				// fix-autosave-stamp-2: the editor camera gets its helper layer back BEFORE the encode
				// await (the picture is already in `c`), so no frame drawn meanwhile loses the helpers
				if (/** @type {any} */ (cam).layers && mask != null) /** @type {any} */ (cam).layers.mask = mask;
				return await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.6));
			} catch (e) {
				console.warn('thumbnail capture failed', e);
				return null;
			} finally {
				releaseCapture();
				if (/** @type {any} */ (cam).layers && mask != null) /** @type {any} */ (cam).layers.mask = mask;
			}
		},

		// --- 28-A (roadmap #28): publish · play · remix, cloudApi v3 ----------------------
		/**
		 * A1: the open scene as a publishable `.tpscene` bundle plus the facts a card says.
		 * Backed by the SAME payload builder and zip writer Save uses (buildSessionPayload →
		 * exportSessionZip), so a published file is exactly a saved one. NEVER saves, names
		 * or renames anything locally — publish is a COPY OUT, and the "a save names the
		 * room" rules (rounds 34/35) are untouched. `name` is the file's own name only; it
		 * defaults to the open scene's name, else 'Untitled'. `packs` are never bundled.
		 * @param {{assets?: boolean, flow?: boolean, name?: string, signature?: boolean, chats?: 'all' | 'published'}} [opts]
		 *   56 C10: `chats` — 'published' (default: only chats with "Include when publishing") | 'all' (a room's own save)
		 * @returns {Promise<{blob: Blob, meta: {objectCount: number, hasFlow: boolean, hasAudio: boolean,
		 *   hasGame: boolean, modules: {id: string, version: string}[], appVersion: string, bytes: number,
		 *   camera: {position: number[], target: number[]} | null, duration: number | null, files: any[],
		 *   signature?: string}}>} (`signature` = CL-5's content identity, only with `signature: true`)
		 */
		/**
		 * 102 M2 (additive, typeof-probed — no CLOUD_HOOKS_VERSION bump): the open scene as a
		 * USDZ for AR Quick Look, so a publish can store it beside the .tpscene and the scene's
		 * page can offer "View in your room" (`<a rel="ar" href="….usdz">` — iOS / iPadOS only,
		 * the page decides where it shows). Every visible mesh, world-posed, floor-anchored,
		 * textures capped at 2048 px. Null for a scene with no meshes. Lazy: the exporter loads
		 * on the first call.
		 * @returns {Promise<{blob: Blob, bytes: number} | null>}
		 */
		buildArModel: async () => {
			const m = await import('./export3d/export3dAction.js');
			if (!m.collectParts(null).length) return null;
			const bytes = await m.usdzBytes(null);
			return { blob: new Blob([/** @type {any} */ (bytes)], { type: 'model/vnd.usdz+zip' }), bytes: bytes.byteLength };
		},
		buildSceneBundle: async ({ assets = true, flow = true, name = '', signature = false, chats = 'published' } = {}) => {
			const { buildSessionPayload, exportSessionZip, sessionFileList } = await import('./sessions');
			// 36-community (C4): a published file carries the scene's permanent game id
			const { ensureGameId } = await import('./gameIdentity.js');
			ensureGameId();
			// fix-batch-2 (1.45.1): local objects are drafts — a published scene carries what peers see
			const { withoutLocalObjects, noteLocalObjectsExcluded } = await import('./objectPermissions');
			const { result: payload, excluded } = withoutLocalObjects(() =>
				buildSessionPayload(String(name || get(currentLevel)?.name || 'Untitled'))
			);
			noteLocalObjectsExcluded(excluded);
			// 67 S5 R2: a published copy carries no scene panels (scripts, typed values); a room keeper's own save does
			if (chats !== 'all' && payload) delete payload.scenePanels;
			// 56 C10 (fork F5): a PUBLISHED file carries only the chats switched to "Include when publishing";
			// a room keeper's save (continuity) asks for `chats: 'all'` — the room's own save keeps them
			const zip = await exportSessionZip(payload, { assets: assets !== false, flow: flow !== false, packs: false, chats: chats === 'all' ? 'all' : 'published' });
			const blob = new Blob([/** @type {BlobPart} */ (zip)], { type: 'application/zip' });
			const meta = await bundleMeta(payload, { flow: flow !== false, bytes: blob.size, files: sessionFileList(payload) });
			// CL-5 (37-continuity): ADDITIVE, opt-in — the content signature of what was just bundled (see
			// sceneSignature below). Opt-in because it is one more pass over the whole payload: a publish of a
			// big kit scene must not pay for what only a room keeper reads.
			return { blob, meta: signature === true ? { ...meta, signature: await contentSignature(payload) } : meta };
		},

		/**
		 * A2: fetch a remote `.tpscene` and load it through the existing session path —
		 * the viewer gate, the format confirm, the "Backup before <name>" stash, the
		 * replicated clear+rebuild and the peer-consent proposal all come with it. This is
		 * "Open in ThePrototype" and "Remix": a remix is a LOCAL load, nothing new on the
		 * wire. Resolves true when the scene was applied, false when refused/declined/failed
		 * (the user already saw why, as a toast or a confirm).
		 * @param {{sceneUrl: string, title?: string, slug?: string, modules?: {id: string, version: string}[], keepGameId?: boolean}} entry
		 * @returns {Promise<boolean>}
		 */
		loadRemoteScene: async ({ sceneUrl, title = '', slug = '', modules = [], keepGameId = false } = /** @type {any} */ ({})) => {
			if (!sceneUrl) return false;
			const { loadRemoteScene } = await import('./sceneTemplates');
			// 36-community (C4): a published scene opened by someone else is a REMIX (it forks its game
			// id at the first save); `keepGameId` = the owner opening their own scene, which keeps it
			return loadRemoteScene(
				{
					sceneUrl: String(sceneUrl),
					title: String(title || slug || 'Scene'),
					slug: String(slug || title || 'scene'),
					modules: Array.isArray(modules) ? modules : []
				},
				{ origin: 'community', keepGameId: keepGameId === true }
			);
		},

		/**
		 * A3: the editor camera, for the hero shot (recall a bookmark → captureThumbnail →
		 * restore the pose) and for storing the pose ON the published record — bookmarks live
		 * in localStorage only and never travel with the file. Every call answers null/false
		 * before the renderer exists and in VR (the headset owns that camera).
		 */
		camera: {
			/** the current view. `fov` is additive: a caller reading only
			 *  `{position, target}` is unaffected, and one that hands the whole object back to
			 *  `setPose` restores the lens a `recall` may have changed.
			 *  @returns {{position: number[], target: number[], fov: number | null} | null} */
			pose: () => {
				/** @type {any} */
				const camera = get(globalCamera);
				/** @type {any} */
				const controls = get(orbitControls);
				if (!camera || !controls || get(isVRMode)) return null;
				return {
					position: camera.position.toArray(),
					target: controls.target.toArray(),
					fov: typeof camera.fov === 'number' ? camera.fov : null
				};
			},
			/** move the editor camera INSTANTLY (no tween — a capture may follow on the very
			 *  next frame). Writes BOTH ends and runs the controls' update, because
			 *  OrbitControls re-derives the position from its own spherical state and a
			 *  position written alone is reverted a frame later. Bumps `cameraClaim` so a
			 *  note-follow or any other continuous driver steps aside (flyTo's rule).
			 *  @param {{position: number[], target: number[], fov?: number | null}} pose
			 *  @returns {boolean} false when the camera is not ours to move */
			setPose: (pose) => setCameraPose(pose),
			/** the saved views, id + name only — what a "Camera" dropdown lists
			 *  @returns {{id: string, name: string}[]} */
			bookmarks: () =>
				(cameraBookmarksLib ? /** @type {any[]} */ (get(cameraBookmarksLib.bookmarks)) : []).map((b) => ({
					id: String(b.id),
					name: String(b.name)
				})),
			/** jump to a saved view: position, target and the saved FOV. The saved clip planes
			 *  are left alone on purpose — they are a persisted local preference and a
			 *  capture cannot see them. Returns FALSE when the bookmark is gone (deleted since
			 *  the dropdown rendered); the caller then falls back to the current view.
			 *  @param {string} id @returns {boolean} */
			recall: (id) => {
				if (!cameraBookmarksLib) return false;
				const bookmark = /** @type {any[]} */ (get(cameraBookmarksLib.bookmarks)).find((b) => b.id === id);
				if (!bookmark) return false;
				return setCameraPose({ position: bookmark.position, target: bookmark.target, fov: bookmark.lens?.fov ?? null });
			}
		},

		/**
		 * A4: enter play mode — the same press the Controls button makes (requestPlay), so
		 * the XR branch, the rejoin queue and sim-on-play all still decide. What a
		 * `/?s=<id>&play=1` link needs after its load lands. NOTE: browsers grant a pointer
		 * LOCK only inside a user gesture; called from a boot deep link the mode still
		 * holds (a refused lock never exits play) and the pointer locks on the player's
		 * first click. Returns false only before the seam is primed (never after boot).
		 * fix-play-link: it is an AUTOPLAY (no gesture) and goes through `autoPlay` — flat on a
		 * screen, and none at all on an XR-capable device, where the start card's Enter VR must stay
		 * reachable (the only caller is the `play=1` deep link).
		 * @returns {boolean}
		 */
		startPlay: () => {
			if (!playModeLib) return false;
			void playModeLib.autoPlay();
			return true;
		},
		/** A4: leave play mode — the canonical exit (Escape / the touch ✕ / a HUD quit).
		 *  Returns true when we WERE playing. @returns {boolean} */
		stopPlay: () => {
			if (!playModeLib) return false;
			const was = get(isLocked) === true;
			playModeLib.exitPlay();
			return was;
		},

		/** A5: render a ROW directly under the Save row's format segment in the logo menu
		 *  (the Publish row must sit beside Save or nobody finds it). Mount fn: (el) =>
		 *  cleanup. Render your own `<button class="side-row"><span class="side-ico">…</span>
		 *  …</button>` — the sidebar's row look reaches the slot. Null unmounts. */
		mountSidebar: (/** @type {any} */ mountFn) =>
			sidebarSlot.set(typeof mountFn === 'function' ? mountFn : null),

		// --- 36-export (U4): the Publish / Export modal — ADDITIVE, typeof-probed, no bump ---
		/** Mount the plugin's Publish flow as the modal's Publish TAB. Mount fn: (el) => cleanup
		 *  (the CloudSlot shape); null unmounts. A plugin that finds this seam should NOT also
		 *  mount a `mountSidebar` row — core draws the one "Publish / Export" burger item. */
		mountPublish: (/** @type {any} */ mountFn) => publishSlot.set(typeof mountFn === 'function' ? mountFn : null),
		/** Open the modal on a tab ('publish' | 'export' | 'gallery' | 'settings'; default: Publish
		 *  when a plugin mounted it, else Export). */
		openPublishExport: (/** @type {string | undefined} */ tab) => openPublishExport(tab),
		/** 36-share (B13): the community-gallery submission zip in the repo's own shape —
		 *  `<slug>/scene.tpscene + thumb + entry.json` + `gallery-row.json` + HOW-TO-SUBMIT.txt —
		 *  so the plugin's GitHub destination and core's Gallery tab build the SAME files.
		 *  `{title, author, license, description?, tags?, slug?, thumb?: {blob, name}}` →
		 *  `{ok: true, blob, fileName, slug, entry, row, rowText, uploadUrl, …} | {ok: false, errors}`.
		 *  It sends nothing; `uploadUrl` is GitHub's upload page for the person to open. */
		buildGallerySubmission: async (/** @type {any} */ meta) => (await import('./export/gallerySubmit.js')).buildGallerySubmission(meta),
		/** 63-publish (row 13) — ADDITIVE, typeof-probed: the publish check as DATA, the same rows the
		 *  Publish tab lists (`{target, summary, problems: [{id, severity, title, detail?, items?, fix?,
		 *  fixLabel?}], fixes, note}`). Warnings never block: `summary.blocking` is 0 for 'publish'.
		 *  `{bundle: true}` also measures the bundle against the publish limit (slower). Reads only. */
		publishCheck: async (/** @type {any} */ opts) => (await import('./export/publishCheckData.js')).publishCheckData({ ...(opts && typeof opts === 'object' ? opts : {}) }),
		/** 102b-publish — ADDITIVE, typeof-probed: what a connected app typed into the Publish form (`show
		 *  {action: 'publish'}`), a readable store of `{title?, summary?, tags?, by, at} | null`. Seed the form
		 *  from it, keep a field the person typed in, say "Filled in by <by>". Publish stays the person's press. */
		publishDraft: { subscribe: publishDraft.subscribe },
		/** 102b-publish: forget the draft (after a publish, or the person's Clear). */
		clearPublishDraft: () => publishDraft.set(null),
		/** What the plugin just published from this scene — `{id, title, playUrl, pageUrl}` — so
		 *  the Export tab's Embed preset can point its iframe at the play link. Null clears. */
		setPublishedLink: (/** @type {any} */ info) =>
			publishedLink.set(
				info && typeof info === 'object' && typeof info.playUrl === 'string'
					? { id: String(info.id || ''), title: String(info.title || ''), playUrl: String(info.playUrl), pageUrl: String(info.pageUrl || '') }
					: null
			),

		/** A6: swap the Templates modal's Community source. Pass
		 *  `{ list(opts), load(entry), notice?(), submit? }` (see cloudHooks.communityProvider
		 *  and OPEN-CORE.md for the exact shape) — or null to restore the GitHub gallery
		 *  (logout). Core never learns what is behind the provider. */
		setCommunityProvider: (/** @type {any} */ provider) => setCommunityProvider(provider),
		/** 116: the community library (kits). Pass `{ search, get, versions, fetchBundle, publish?, report?, mine?,
		 *  canPublish? }` (cloudHooks.libraryProvider, OPEN-CORE.md) or null (logout, switch off). ADDITIVE and
		 *  typeof-probed, no bump: an older engine has no library and the plugin simply does not offer one. */
		setLibraryProvider: (/** @type {any} */ provider) => setLibraryProvider(provider),

		// --- v3.1 (roadmap 29 G-3): hosted AI ---
		/** ONE plugin-managed provider preset in Settings ▸ AI — `userHas(tag)` +
		 *  `seed(tag, {ai, mesh, activate, enable})`; see `aiPresets` above. Additive and
		 *  typeof-probed: no CLOUD_HOOKS_VERSION bump, an older engine simply has none. */
		aiPresets: playEntry ? undefined : aiPresets,
		/** an extra status line under each mesh-job card ("You are #3 in queue"). Pass
		 *  `fn() → string | null` (null renders nothing) or null to remove it; call it
		 *  again whenever the line may have changed — every set is a poke. */
		setMeshJobStatus: (/** @type {any} */ fn) => meshJobStatus.set(typeof fn === 'function' ? fn : null),
		/** 37 R20: "Report a problem" — `{submit(report), account()}` (see cloudHooks.problemReporter)
		 *  or null. ADDITIVE and typeof-probed: an older engine has no Send, only "Save". */
		setProblemReporter: (/** @type {any} */ r) => problemReporter.set(r && typeof r.submit === 'function' ? r : null),
		/** 37-fx: the cloud's section in What's New — `{title, markdown}` (an escaped markdown
		 * subset: headings, bullets, **bold**, `code`, https links) or null to remove it.
		 * Additive and typeof-probed, like setMeshJobStatus. */
		setWhatsNewSection: (/** @type {any} */ section) => setWhatsNewCloud(section),

		// --- 36-community (C4/C2/C6): ADDITIVE, typeof-probed, no bump ---
		/** The open scene's GAME identity (the scene file's permanent `gameId`). `current()` →
		 *  `{gameId, parentGameId, template, pendingFork}` or null; `ensure()` mints one (or forks a
		 *  pending remix) and returns it; `fork()` gives the scene a NEW id whose parent is the old
		 *  one — the answer when the server says the id belongs to another account. */
		game: {
			current: () => {
				const g = get(gameIdentity);
				return g ? { ...g } : null;
			},
			ensure: () => ensureGameId(),
			fork: () => forkGameId()
		},
		/** An export zip was built: `fn({gameId, buildId, preset, title, template, parentGameId,
		 *  appVersion})`. Returns `off`. */
		onExportBuilt: (/** @type {any} */ fn) => onExportBuilt(fn),
		/** A Games-tab template was started: `fn(slug)`. Returns `off`. */
		onTemplateOpen: (/** @type {any} */ fn) => onTemplateOpen(fn),
		/** 76 FW2: an anonymous first-visit funnel event `fn({e, c, b, d, x})` — closed fields only,
		 *  already past core's once-per-browser / DNT / GPC rules. Returns `off`. Probe with typeof. */
		onFunnelEvent: (/** @type {any} */ fn) => onFunnelEvent(fn),
		/** 102 M4: an anonymous play-statistics beacon `fn({v, s, d, e})` for the published scene on
		 *  screen — already past DNT / GPC / Settings ▸ Privacy / the under-test guard. Send it
		 *  synchronously (pagehide) and return true when it went out. Returns `off`. Probe with typeof. */
		onPlayStats: (/** @type {any} */ fn) => onPlayStats(fn),
		/** 76 FW2: the plugin's own funnel event, through the same rules. Only `ob_waitlist` (a
		 *  feature-update opt-in) is accepted; anything else is ignored. Returns whether it went out. */
		funnelEvent: async (/** @type {any} */ name) => (String(name) === 'ob_waitlist' ? (await import('./onboarding/funnel.js')).funnelEvent('ob_waitlist') : false),
		/** C6: the heart for the scene on screen (play-link start card + pause menu):
		 *  `{count, liked, toggle() → Promise<{liked, count} | null>}`, or null to remove it. */
		setSceneHeart: (/** @type {any} */ info) => setSceneHeart(info),
		/** F-5 (fix-live): a small badge on the Connect pill for a standing setting the host
		 *  should never forget ({text, title?, onClick?}; null hides). Probe with typeof. */
		setConnectBadge: (/** @type {any} */ badge) => setConnectBadge(badge),
		/** fix-live: entries for the Users peer menu, `[{id, label, run(peerId, {name})}]` (≤ 8;
		 *  [] clears) — the cloud's "Report…". Probe with typeof. */
		setPeerMenuItems: (/** @type {any} */ items) => setPeerMenuItems(items),
		/** 71 TR7: remove someone from this session, the Users menu's own action (`{block: true}` keeps them
		 *  out for the session). Under the same rule as that menu: false, with a toast, if you may not. Probe with typeof. */
		removePeer: (/** @type {string} */ peerId, /** @type {{block?: boolean}} */ opts) => removePeer(peerId, opts),
		/** 71 AS3: the room-access fixes the block toast offers for a guest — `{isGuest(peerId), requireApproval(),
		 *  signedInOnly(), state()}`, all optional (see cloudHooks.roomAccess); null removes. Probe with typeof. */
		setRoomAccess: (/** @type {any} */ p) => setRoomAccess(p),
		/** 86 B1/B5: the Claude connector's account half — `{pair({resume}), connections(), revoke(id),
		 *  revokeAll(), account()}` (see cloudHooks.connectorProvider) or null. Core shows Connect Claude
		 *  and Settings ▸ Account ▸ Connected apps only while one is installed. Probe with typeof. */
		setConnectorProvider: (/** @type {any} */ provider) => setConnectorProvider(provider),
		/** LIB-04: the person's My nodes (list + save a new version; null on sign-out). See cloudHooks.myNodesProvider. */
		setMyNodesProvider: (/** @type {any} */ provider) => setMyNodesProvider(provider),
		/** plan 116: the community library (kits); null takes it away */
		setLibraryProvider: (/** @type {any} */ provider) => setLibraryProvider(provider),
		/** 86-fix N1: a `(el) => cleanup` "Sign in to connect" for the AI window's welcome while the connector is
		 *  built in and nobody is signed in; null removes it. Probe with typeof. */
		mountConnectorSignIn: (/** @type {any} */ mountFn) => connectorSignInSlot.set(typeof mountFn === 'function' ? mountFn : null),

		// --- CL-5 continuity (roadmap 37 / R13, 37-continuity): ADDITIVE, typeof-probed, no bump ---
		/** A counter that moves on EVERY scene change — objects, graphs, animation, looks, sky, physics,
		 *  music, HUD, game state; local or replicated from a peer (autosave's own dirty signal). Compare
		 *  two reads to know whether anything changed in between. 0 before boot. @returns {number} */
		sceneRevision: () => sceneFeed.revision(),
		/** `fn(revision)` after every scene change from now on (never for the current value). Returns
		 *  `off`. What a room keeper autosaves from. @param {(revision: number) => void} fn */
		onSceneChange: (/** @type {any} */ fn) => sceneFeed.onChange(fn),
		/** The CONTENT identity of the open scene — a short hash over the meaningful fields only (levels'
		 *  sceneSignature: no uuid/createdAt/thumbnail, no latest-wins stamps, no game state). The revision
		 *  counter above moves on every internal refresh too, so "did the scene really change since the
		 *  version I saved / loaded?" is answered by comparing two of these, never two revisions.
		 *  `buildSceneBundle({signature: true})` returns the same string as `meta.signature`. One
		 *  serialization per call.
		 *  @returns {Promise<string>} */
		sceneSignature: async () => {
			const { buildSessionPayload } = await import('./sessions');
			// fix-batch-2: the same objects buildSceneBundle publishes, so the two signatures agree
			const { withoutLocalObjects } = await import('./objectPermissions');
			return contentSignature(withoutLocalObjects(() => buildSessionPayload(String(get(currentLevel)?.name || 'Untitled'))).result);
		},
		/** The whole PROJECT as a `.tp` — the Explorer's own "Export project" bytes (exportProject: the
		 *  manifest, every scene and library item; the stored "include versions" preference unless
		 *  `versions` says otherwise). Never downloads, names or changes anything locally.
		 *  56 C10: scene files drop their private AI chats unless `chats: 'all'` (a room keeper's own save).
		 *  @param {{versions?: boolean, chats?: 'all' | 'published'}} [opts]
		 *  @returns {Promise<{blob: Blob, meta: {name: string, scenes: number, assets: number, items: number, bytes: number, appVersion: string}}>} */
		buildProjectBundle: async ({ versions, chats } = {}) => {
			const { exportProject } = await import('./projectFile');
			const { projectName } = await import('./projectManifest');
			const { APP_VERSION } = await import('./version.js');
			// 56 C10: `chats: 'all'` = a room keeper's own save of the project; absent = private chats left out
			const r = await exportProject({ ...(typeof versions === 'boolean' ? { versions } : {}), ...(chats === 'all' ? { chats: 'all' } : {}) });
			const blob = new Blob([/** @type {BlobPart} */ (r.bytes)], { type: 'application/zip' });
			return {
				blob,
				meta: { name: String(projectName() || ''), scenes: r.scenes, assets: r.assets, items: r.items, bytes: blob.size, appVersion: String(APP_VERSION) }
			};
		},
		/** Fetch a remote `.tp` and OPEN it through core's own path — its format gate and its "This
		 *  replaces your current project" confirm (openProject). Viewer-gated like loadRemoteScene.
		 *  Resolves the open's counts, or null when refused / declined / failed (the user saw why).
		 *  @param {{url: string, title?: string}} entry
		 *  @returns {Promise<{scenes: number, assets: number, items: number} | null>} */
		openRemoteProject: async ({ url, title = '' } = /** @type {any} */ ({})) => {
			if (!url) return null;
			const { isViewer, warnViewerReadOnly } = await import('./objectPermissions');
			if (isViewer()) {
				warnViewerReadOnly('View-only. Ask an editor to open a project.');
				return null;
			}
			try {
				const res = await fetch(String(url));
				if (!res.ok) {
					showToast(`Could not fetch "${title || 'the project'}" (${res.status})`);
					return null;
				}
				const { openProject } = await import('./projectFile');
				return await openProject(await res.arrayBuffer());
			} catch {
				showToast(`Could not open "${title || 'the project'}". Check your connection`);
				return null;
			}
		},

		// --- utilities ---
		/** toast(message, actions?, {keep?, play?}) — fix-live F-2: `keep: true` leaves the buttons on the
		 *  notification-history entry until one is pressed (e.g. a role offer). mac-play-notices: `play: true`
		 *  = a PLAYER must see it too — toasts are hidden in Play — e.g. "your role changed". mac-play-notices-2: in Play
		 *  it is drawn as the plugin's (setPluginInfo's name as a source line, plain, at most one plain button).
		 *  mac-play-notices-3: in the editor too it names the plugin, every button shown plain */
		toast: apiToast(() => ({ kind: 'plugin', name: get(cloudPluginInfo)?.name || 'cloud' }))
	};
}

// --- 28-A helpers -------------------------------------------------------------------

/**
 * A3: the one camera write. See `camera.setPose` for the two rules it keeps (both ends +
 * update; a claim bump). Refuses in VR — the XR rig owns that camera — and before the
 * editor camera/controls exist.
 * @param {{position: number[], target: number[], fov?: number | null}} pose
 * @returns {boolean}
 */
function setCameraPose(pose) {
	/** @type {any} */
	const camera = get(globalCamera);
	/** @type {any} */
	const controls = get(orbitControls);
	if (!camera || !controls || get(isVRMode)) return false;
	const position = pose?.position;
	const target = pose?.target;
	if (!Array.isArray(position) || position.length < 3 || !Array.isArray(target) || target.length < 3) return false;
	camera.position.fromArray(position);
	controls.target.fromArray(target);
	const fov = pose?.fov;
	if (typeof fov === 'number' && Number.isFinite(fov) && typeof camera.fov === 'number') {
		camera.fov = fov;
		camera.updateProjectionMatrix();
	}
	controls.update();
	cameraClaim.update((n) => n + 1);
	return true;
}

/** CL-5: fingerprint(sceneSignature(payload)) — both reached dynamically (levels is history-family)
 * @param {any} payload @returns {Promise<string>} */
async function contentSignature(payload) {
	const [{ sceneSignature }, { fingerprint }] = await Promise.all([import('./levels'), import('./checkpointsCore')]);
	return fingerprint(sceneSignature(payload));
}

/**
 * A1: the card facts, read OUT of the payload the bundle was built from — every one is
 * already in there (the roadmap's finding), this derives nothing new. Two rules:
 *   · `hasFlow` is "any graph has NODES", never "a graph exists" — every scene carries an
 *     empty `graphs.scene`.
 *   · read against the include-options the zip applied: a bundle built with `flow:false`
 *     has its graphs AND its module list stripped (exportSessionZip's rule), so its meta
 *     must not claim either.
 * The audio node family is READ from the catalog, not hard-coded: the Music group's types
 * plus `sound` (which lives in Effects); a node added to that group later counts without
 * a change here. A cable patch (`payload.patch`) is audio evidence too.
 * @param {any} payload @param {{flow: boolean, bytes: number, files: any[]}} ctx
 */
async function bundleMeta(payload, ctx) {
	const graphs = ctx.flow ? payload?.graphs ?? {} : {};
	/** @type {any[]} */
	const nodes = Object.values(graphs).flatMap((/** @type {any} */ g) => (Array.isArray(g?.nodes) ? g.nodes : []));
	const { nodeCatalog } = await import('./nodeCatalog');
	const audioTypes = new Set(['sound']);
	for (const group of nodeCatalog) if (group.group === 'Music') for (const item of group.items) audioTypes.add(item.type);
	return {
		objectCount: Number(payload?.count) || 0,
		hasFlow: nodes.length > 0,
		hasAudio: !!payload?.music || !!payload?.patch || nodes.some((n) => audioTypes.has(n?.type)),
		hasGame: !!payload?.game,
		modules: ctx.flow && Array.isArray(payload?.modules) ? payload.modules : [],
		appVersion: String(payload?.appVersion ?? ''),
		bytes: ctx.bytes,
		camera: payload?.camera ?? null,
		duration: await bundleDuration(payload),
		files: ctx.files
	};
}

/**
 * A1: how long the scene "plays" — the music track's duration when it has one, else the
 * longest authored clip, else null (optional on the record, the roadmap's finding 6).
 * The track's length is read from its bytes through an <audio> element's metadata (no
 * decode of the whole file, and the music chain's own decoded buffer is private to it);
 * a track this machine does not hold yet falls through to the clips.
 * @param {any} payload @returns {Promise<number | null>}
 */
async function bundleDuration(payload) {
	const hash = payload?.music?.hash;
	if (hash) {
		try {
			const { itemByHash, itemBlob } = await import('./explorer');
			const item = /** @type {any} */ (itemByHash(hash));
			const blob = item ? await itemBlob(item.id) : null;
			if (blob) {
				const seconds = await mediaDuration(blob);
				if (seconds != null) return seconds;
			}
		} catch {
			/* fall through to the clips */
		}
	}
	let longest = 0;
	for (const set of Object.values(payload?.animations ?? {}))
		for (const clip of Object.values(/** @type {any} */ (set)?.clips ?? {}))
			longest = Math.max(longest, Number(/** @type {any} */ (clip)?.duration) || 0);
	return longest > 0 ? longest : null;
}

/** duration of a media blob via <audio> metadata, null on any failure/timeout
 * @param {Blob} blob @returns {Promise<number | null>} */
function mediaDuration(blob) {
	return new Promise((resolve) => {
		let url = '';
		const done = (/** @type {number | null} */ v) => {
			clearTimeout(timer);
			if (url) URL.revokeObjectURL(url);
			resolve(v);
		};
		const timer = setTimeout(() => done(null), 3000);
		try {
			url = URL.createObjectURL(blob);
			const el = document.createElement('audio');
			el.preload = 'metadata';
			el.onloadedmetadata = () => done(Number.isFinite(el.duration) ? el.duration : null);
			el.onerror = () => done(null);
			el.src = url;
		} catch {
			done(null);
		}
	});
}
