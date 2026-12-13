// Roadmap 55 A2 — `window.tpAgent`, the supported in-page agent API (contract: ./contract.js, behaviour:
// ./agentCore.js). Reached ONLY by the dynamic import in App.svelte when agentMode.js says the page asked
// for it, so a normal session carries none of this — and it is never on `window.__stores`.
//
// This file is the WIRING: the real stores behind each dependency agentCore takes, the agent-only tools,
// and QUIET MODE (T7) — an agent page is nobody's screen, so the prompts a person would answer are
// either answered "not now" (nudges) or kept as offers the agent can read and press (questions).

import { loadBehaviours, behavioursLoading } from '../behaviours/load.js'; // 102-boot-diet (a leaf)
import { get } from 'svelte/store';
import { createAgentCore, missingModulesFrom, viewerRefusal } from './agentCore.js';
import { getAiTools, executeAiTool, buildSystemPrompt, summarizeScene, repairToolCall, MESH_TOOL } from '$lib/ai/tools.js';
import { IMPORT_MODEL_TOOL } from '$lib/ai/importModel.js'; // 56 C9
import { IMPORT_SHAPE_TOOL } from '$lib/ai/importShape.js'; // diorama2 item 9
import { UPLOAD_ASSET_TOOL } from '$lib/ai/uploadAsset.js'; // diorama2 items 16 + 24
import { IMPORT_FILE_TOOL } from '$lib/ai/importFile.js'; // 66 S4b
import { PERSON_AI_TOOLS, runPersonTool, personToolEdits, watchLibraryFile } from '$lib/ai/personTools.js'; // 104 C1-C3; 107b F1: personToolEdits
import { physicsToolsEnabled, forcePhysicsTools } from '$lib/ai/flowTools.js';
import { meshGenReady } from '$lib/ai/meshProviders.js';
import { behaviourHost } from '$lib/ai/aiExtensions.js';
import { missingToolsFor } from './toolPolicy.js';
import { whatCanYouDo, WHAT_CAN_YOU_DO_SCHEMA } from './voiceHelp.js';
import { toolHelp, helpTools, helpArgs } from './toolHelp.js'; // 107 T0
import { setCallerListing, sayTool } from './toolFamilies.js'; // result-hints-profile
import { CONNECTOR_BLOCKED_TOOLS } from '$lib/connector/protocol.js'; // 107 T0: no help for a tool the connector never runs
import { peerMeshReady, askMeshState, requestHostMesh, requestHostSim } from './hostRelay.js';
import { takeScreenshot, lastShot, shotAnswer, shotPhoto } from './screenshot.js';
import { isPhotoShot } from './contract.js';
import { answerAlways } from '../ai/toolAnswer.js';
import { referencePicture, referenceShotGate, wantsReferencePicture } from '$lib/ai/referenceTools.js'; // 110 row 1: a reference image's picture, behind its gate
import { uvPicture } from '$lib/ai/lookTools.js'; // 108 V1: screenshot view uv (already in this graph through tools.js)
import { lastChange } from '$lib/ai/changedProbe.js'; // 110: screenshot compare "undo" (already in this graph through tools.js)
import { agentInbox, setAgentToolNames, arrivalEvent, viaHostAgents } from './agentInbox.js';
import { agentChatState, agentNameOf } from '../agentChat.js';
import { RENAMES_MAX, TASK_MAX } from '../agentChatCore.js';
import { beginHistoryBatch, endHistoryBatch, undoStack, writerTurn, writersNow, ASSISTANT_WRITER, otherWriterWords } from '$lib/history';
import { changesSince as changesSinceCore } from '$lib/historyWords.js'; // 107b H1 (pure)
import { peerEditLog } from '$lib/peerFacts.js';
import { peers, userdata, waitingForApproval, toastStore, dismissToastById, loading, loadingcount, agentMayAnswer } from '../../stores/appStore.js';
import { sceneLoad } from '$lib/sceneLoader.js';
import { globalRenderer, objectsGroup, lockedObjects } from '../../stores/sceneStore.js';
import { agentBudgetReport } from '$lib/sceneBudget';
import { recentLogs } from '$lib/ai/runtimeTools.js'; // 85b R3
import { simulating, remoteSimulating } from '$lib/physics.js'; // fw-mcp-enhance M6 (in this graph through tools.js)
import { callerAges } from '$lib/ai/sceneSince.js';
import { scriptErrors } from '../../stores/flowStore';
import { sessionHost, snapshotPending, peerJoinedAt } from '$lib/connectionState';
import { firstArrived } from '$lib/rosterTrust'; // 80a R3
import { isAgentPeer } from '$lib/inviteStore';
import { pingLog } from '$lib/pingLog.js';
import { describePing, peerContext } from '$lib/connector/whereAreUsers.js';
import { requestConnect } from '$lib/peerApproval';
import { rolesInfo } from '$lib/cloudHooks';
import { dirtyPulse, dismissRestore, restoreAvailable } from '$lib/autosave';
import { welcomeOpen, whatsNewOpen, markWhatsNewSeen } from '$lib/whatsNew';
import { peerModuleVersions, moduleVersions } from '$lib/moduleSDK';
import { safeStorage } from '$lib/safeStorage';
import { APP_VERSION } from '$lib/version.js';
import { peerScenes, myScene, amPrivate, elsewhereThan, PRIVATE_SCENE } from '$lib/peerScenes';
import { currentLevel } from '$lib/levels';
import { answerableOfferKind } from './offerKinds.js';

/** Sticky cards that only NUDGE a person (save your scene, send perf reports): answered "not now". */
export const NUDGE_TOAST_IDS = new Set(['shared-library-offer', 'perf-reports-offer']);

/** Keys a person's first visit sets by clicking; an agent page sets them up front (survives reloads). */
const QUIET_KEYS = /** @type {[string, string][]} */ ([
	['hasSeenDisclaimer', 'true'],
	['hasSeenWelcome', 'true'],
	['perfReports:offered', 'no']
]);

/** the peer link's own object (null before the app built it) */
function link() {
	return /** @type {any} */ (get(peers));
}

/** @returns {string|null} */
/** how long a joiner waits for the host's roles map before its role counts as final anyway */
const ROLES_SETTLE_MS = 10000;

function myPeerId() {
	const p = link();
	return p?.peer?.id ?? p?.myId ?? null;
}

/** @returns {string[]} */
function openPeerIds() {
	const set = link()?.openedPeers;
	return set ? [...set] : [];
}

/** a live link to this peer (the mesh's own opened set — a silently closed tab leaves it) @param {string} id */
function hostLinked(id) {
	return openPeerIds().includes(id);
}

/** @param {string} id */
function nameOf(id) {
	const row = (/** @type {any[]} */ (get(userdata)) ?? []).find((u) => Array.isArray(u) && u[0] === id);
	return row?.[1] ? String(row[1]) : '';
}

/** @returns {Promise<{id: string, ok: boolean, error?: string}[]>} */
async function installModules(/** @type {any} */ args) {
	const [{ loadModuleGallery, galleryModules, galleryInstallUrl }, { installModuleJob }] = await Promise.all([
		import('$lib/moduleGallery'),
		import('$lib/moduleInstallJobs')
	]);
	const missing = missingModulesFrom(get(peerModuleVersions), openPeerIds(), moduleVersions());
	const wanted = Array.isArray(args?.ids) && args.ids.length ? args.ids.map(String) : missing.map((m) => m.id);
	if (!wanted.length) return [];
	await loadModuleGallery();
	const gallery = /** @type {any[]} */ (get(galleryModules)) ?? [];
	const results = [];
	for (const id of wanted) {
		const entry = gallery.find((g) => g?.id === id);
		if (!entry) {
			results.push({ id, ok: false, error: 'not in the module gallery — ask the host to share it, or install it by URL in Modules' });
			continue;
		}
		const ok = await installModuleJob(id, galleryInstallUrl(entry)).catch(() => false);
		results.push(ok ? { id, ok: true } : { id, ok: false, error: 'the install failed (see Modules ▸ User)' });
	}
	return results;
}

// ---- 55 owner finding 1: an agent goes where its host goes ------------------------------------------
// A host's Save as (or opening another scene) moves the HOST to a new room; a person left behind sees
// it in Users, an agent page saw nothing, kept building in the room the host had left, and status()
// still said joined. Now: status() says where both are, edits are refused while apart, and the agent
// FOLLOWS — it travels to the host's scene the way Go to would (hash first), with no dialog (an agent
// page is nobody's screen, and the world it holds is the room the host just left).

/** set while a follow travel runs */
let following = false;
/** how long a follow may take before the agent stops waiting on it (a big scene over a slow link) */
const FOLLOW_GIVE_UP_MS = 90000;

/** our room vs the host's. Null = no host (we host, or are alone): nothing to follow */
function roomState() {
	const host = get(sessionHost);
	if (!host) return null;
	const map = get(peerScenes);
	const mine = amPrivate() ? '' : myScene()?.scene ?? '';
	const row = map?.[host];
	const away = elsewhereThan(map, mine, host, host);
	return {
		scene: mine,
		hostScene: row?.private ? PRIVATE_SCENE : String(row?.scene ?? ''),
		withHost: !away && !following,
		following,
		/** where to travel: the host's named, shared scene (a private one cannot be followed) */
		target: away && row && !row.private && String(row.scene ?? '').trim() ? { scene: String(row.scene).trim(), hash: String(row.hash ?? '') } : null
	};
}

/** @param {ReturnType<typeof createAgentCore>} core */
function startFollow(core) {
	/** @type {string} the last target we set out for (one try per target; a new host move retries) */
	let lastTry = '';
	/** @type {any} */
	let timer = null;
	const check = () => {
		timer = null;
		const st = roomState();
		if (!st || following) return;
		if (!st.target) {
			if (st.withHost) lastTry = '';
			return;
		}
		const key = st.target.scene + '#' + st.target.hash;
		if (key === lastTry) return;
		lastTry = key;
		following = true;
		core.notice('The host moved to "' + st.target.scene + '" — following them there.');
		// 41's P0: the agent's old world can no longer reach the host's scene — an agent page answers no
		// full-state request (peerHandler AGENT_UNANSWERED), and the hop replaces its world locally. (A
		// separate empty apply before the hop was tried: its load job raced the hop's and stalled the follow.)
		// a hop that never settles (a file that never arrives) must not hold the agent forever: after
		// FOLLOW_GIVE_UP_MS it stops waiting, says so, and the next change of the host's row retries
		let settled = false;
		const giveUp = setTimeout(() => {
			if (settled) return;
			settled = true;
			following = false;
			lastTry = '';
			core.notice('Still could not open "' + st.target?.scene + '"; edits stay refused until this agent is with the host.');
			schedule();
		}, FOLLOW_GIVE_UP_MS);
		import('$lib/levels')
			.then((m) => (st.target?.hash ? m.travelToLevel(st.target.hash, st.target.scene) : m.travelToScene(st.target?.scene ?? '')))
			.then((landed) => {
				if (landed === false && !settled) core.notice('Could not open "' + st.target?.scene + '" yet; edits stay refused until this agent is with the host.');
			})
			.catch((e) => core.notice('Following the host failed: ' + String(e?.message ?? e).slice(0, 120)))
			.finally(() => {
				clearTimeout(giveUp);
				if (settled) return;
				settled = true;
				following = false;
				schedule();
			});
	};
	// settle a burst (a save writes the level, then the row) before deciding
	const schedule = () => {
		if (!timer) timer = setTimeout(check, 800);
	};
	peerScenes.subscribe(schedule);
	sessionHost.subscribe(schedule);
	currentLevel.subscribe(schedule);
}

// ---- 55 (41's 3-peer test): the host LEAVES ---------------------------------------------------------
// The mobile host left; the agent went to host:null, joined:false beside a live person, and with nobody
// to answer to it would have built alone (exec only checked the role). Now:
//   · a PERSON remains → the agent continues with the room's successor: with roles, the person the
//     room's authority makes admin (the cloud plugin's pickSuccessor, which never picks an agent), else
//     the person whose link to this page opened first (80a R3). No new invite: it is already connected to them.
//   · NOBODY remains → paused: edits refused, status().hostAway says so and until when (10 min, or
//     `agentHostAwayMin`), and it knocks on the host's door now and then — the host decides whether it
//     comes back (the ordinary card). It never hosts (no auto-admit) and never saves (publish guard).

/** how long a host-less agent waits for its host @returns {number} ms */
function hostAwayMs() {
	const min = Number(safeStorage.getItem('agentHostAwayMin'));
	return (Number.isFinite(min) && min > 0 ? Math.min(min, 120) : 10) * 60 * 1000;
}
/** how often a waiting agent knocks */
const HOST_KNOCK_MS = 30000;
/** a host named but with no open link this long is gone (a closed tab sends no goodbye); short blips heal */
const HOST_GONE_MS = 8000;

/** the host we answered to, and when it left (0 = it has not) */
let lastHost = '';
let awaySince = 0;
let awayUntil = 0;

/** the person who takes over when our host left, or '' when none is here @param {string} gone */
function successorOf(gone) {
	const people = openPeerIds().filter((id) => id !== gone && !isAgentPeer(id));
	if (!people.length) return '';
	const ri = /** @type {any} */ (get(rolesInfo));
	if (ri && typeof ri.roleOf === 'function') {
		const role = (/** @type {string} */ id) => {
			try {
				return String(ri.roleOf(id));
			} catch {
				return '';
			}
		};
		return people.find((id) => role(id) === 'admin') ?? people.find((id) => role(id) === 'editor') ?? '';
	}
	return firstArrived(people, get(peerJoinedAt));
}


/** status().hostAway, or null while a host is here */
function hostAwayState() {
	if (!awaySince || get(sessionHost)) return null;
	return { host: lastHost, since: awaySince, until: awayUntil, expired: Date.now() > awayUntil };
}

/** @param {ReturnType<typeof createAgentCore>} core */
function startHostWatch(core) {
	/** @type {any} */
	let knock = null;
	const stopKnocking = () => {
		if (knock) clearInterval(knock);
		knock = null;
	};
	/** @type {any} */
	let goneTimer = null;
	/** the host we last SAW linked — only a host that was here can leave */
	let seenHost = '';
	const settle = () => {
		const host = get(sessionHost);
		if (host && hostLinked(host)) seenHost = host;
		// 55 (41's round 5): a host whose tab simply CLOSED can stay named as the host with its link gone
		// (no goodbye nulls it) — the agent sat at joined:false while its edits still reached the others.
		// Named, once seen linked, then absent for HOST_GONE_MS = gone: the same successor/pause path as a
		// host that left. (A join names the host before its link settles — that is not a departure.)
		if (host && host === seenHost && !hostLinked(host)) {
			if (!goneTimer)
				goneTimer = setTimeout(() => {
					goneTimer = null;
					if (get(sessionHost) === host && !hostLinked(host)) {
						lastHost = host;
						sessionHost.set(null); // → settle: successor, else pause
					}
				}, HOST_GONE_MS);
			return;
		}
		if (goneTimer) {
			clearTimeout(goneTimer);
			goneTimer = null;
		}
		if (host) {
			if (awaySince) core.notice('Back with the host ' + host.slice(0, 6).toUpperCase() + ' — edits reach the room again.');
			lastHost = host;
			awaySince = 0;
			stopKnocking();
			return;
		}
		if (!lastHost) return; // never joined anybody: nothing left us
		const next = successorOf(lastHost);
		if (next) {
			core.notice('The host left — continuing with ' + (nameOf(next) || next.slice(0, 6).toUpperCase()) + ', who now leads the room.');
			sessionHost.set(next); // → settle again with a host
			return;
		}
		if (awaySince) return;
		awaySince = Date.now();
		awayUntil = awaySince + hostAwayMs();
		core.notice('The host left and nobody else is here: paused (read-only). Waiting up to ' + Math.round(hostAwayMs() / 60000) + ' minutes for them to come back.');
		stopKnocking();
		knock = setInterval(() => {
			if (get(sessionHost) || !awaySince) return stopKnocking();
			if (Date.now() > awayUntil) {
				stopKnocking();
				core.notice('The host did not come back within ' + Math.round(hostAwayMs() / 60000) + ' minutes. This agent stays paused: leave(), or join again with a new invite.');
				return;
			}
			// a person joined us meanwhile (a mesh dial): they lead
			const next = successorOf(lastHost);
			if (next) return sessionHost.set(next);
			const waiting = (/** @type {any[]} */ (get(waitingForApproval)) ?? []).some((w) => Array.isArray(w) && w[0] === lastHost && w[1] === 'pending');
			if (!waiting && !openPeerIds().includes(lastHost)) void requestConnect(lastHost);
		}, HOST_KNOCK_MS);
	};
	sessionHost.subscribe(() => queueMicrotask(settle));
	peers.subscribe(() => queueMicrotask(settle));
	// a link closing does not always publish a store change — look again now and then
	setInterval(settle, 2000);
}

/** C12: the schema of save_scene (an agent-only tool: the assistant in the app has its own Save) */
const SAVE_SCENE_SCHEMA = {
	description:
		'Save the open scene as a new version in the person\'s Library, the same save as Ctrl+S; Version history can restore older ones. In someone else\'s session it saves on the host. Viewers cannot save, and a private scene cannot be saved this way.',
	parameters: {
		type: 'object',
		properties: {
			name: { type: 'string', description: 'scene name; omit to keep the open scene\'s name. Ignored when saving on a host.' },
			folder: { type: 'string', description: 'Library folder name or id; omit for the Library root. Ignored when saving on a host.' }
		}
	}
};
/** one save at a time, at most one every few seconds, whoever calls @type {number} */
let lastAgentSaveAt = 0;
const SAVE_SCENE_GAP_MS = 5000;

/**
 * save_scene: on this machine when it hosts (or is alone), else on the host through the session volume. Extra tools
 * skip agentCore's role check, so a viewer is refused here; a guest's request is checked again by the host.
 * @param {any} args @param {string|null} role @param {string} by the fixed name a toast shows
 */
async function saveSceneTool(args, role, by) {
	if (role === 'viewer') return { error: viewerRefusal(myPeerId()), refused: true, role: 'viewer' };
	const now = Date.now();
	if (now - lastAgentSaveAt < SAVE_SCENE_GAP_MS) return { error: 'a save just ran: wait a few seconds before saving again' };
	lastAgentSaveAt = now;
	// the gap counts from the END of a save: a big scene's own save can take longer than the gap
	const hold = setInterval(() => (lastAgentSaveAt = Date.now()), 1000);
	try {
		const r = await runSaveScene(args, by);
		// 63-publish: the publish check rides a successful save as data (the same rows as the Publish
		// tab), so an agent can tell the person what a visitor would hit; it never publishes itself
		if (r?.saved) {
			try {
				const { publishCheckData } = await import('../export/publishCheckData.js');
				return { ...r, publishCheck: await publishCheckData() };
			} catch {
				/* a check that cannot run leaves the save's answer as it was */
			}
		}
		return r;
	} finally {
		clearInterval(hold);
		lastAgentSaveAt = Date.now();
	}
}

/** @param {any} args @param {string} by */
async function runSaveScene(args, by) {
	const host = get(sessionHost);
	if (!host) {
		const { saveSceneOnHost } = await import('../hostSave');
		const r = await saveSceneOnHost({ name: args?.name, folder: args?.folder }, { by, agent: true });
		return r.ok ? { saved: true, name: r.name, file: r.file, onHost: false } : { error: r.error ?? 'the save failed' };
	}
	const { saveOnHost, sessionVolumes } = await import('../sessionVolumes');
	const volume = /** @type {any[]} */ (get(sessionVolumes) ?? []).find((v) => v.peerId === host);
	if (!volume) return { error: 'the host does not offer saving on it yet: the session is still connecting, or the host runs an older app' };
	const r = await saveOnHost(volume.id, { quiet: true });
	return r.ok ? { saved: true, name: r.name, onHost: true } : { error: r.error ?? 'the save failed on the host' };
}

/** 67: the panel host, loaded on first use (a page that never opens a panel never loads it) */
const panels = () => import('../agentPanels.js'); // one lazy chunk for both sides (build file ceiling)

/** the panel spec, as the model reads it (agentPanelCore.js is the authority) */
const PANEL_SPEC_HELP =
	'spec = {title, icon?, toolId?, size?: {w}, controls: [...]} (or sections: [{title, controls}] / tabs: [{title, sections}]). ' +
	'A control is {type, id, label, …}: slider {min, max, step, value, unit?} · number {min?, max?, step?, value} · select {options: [string|{value,label}], value} · ' +
	'toggle {value} · colour {value: "#rrggbb"} · text {value, placeholder?} · textarea {value, rows?} · button {label, variant?: "primary"} · ' +
	'image {src: "data:image/png;base64,…", alt, pixelated?, frames?: {cols, rows, fps}} · files {items: [{name}]} · progress {value 0..1 or null, text?} · ' +
	'status {text, tone?: info|ok|warn|error} · table {columns, rows}. Labels are plain text; no password / key / card fields; at most 60 controls, 4 images.';

/** agent-only tools for panels: run locally on this page, never batched (a panel is not scene state) */
const PANEL_TOOLS = {
	panels: {
		schema: {
			description:
				'Your own tool panels in the app, for the person you are working for (sliders, selects, buttons, an image preview…). action = open (a new panel from a spec) | update (change an open one: a new preview image, progress, a status line, a value; every copy redraws) | close (for everyone who has a copy) | list (your open panels: id, title, owner, shared, current values, control ids). The person\'s changes and button presses come back through wait_for_message as messages of kind "panel" (event change / press, control, value, values); answer with panels {action: "update"} and your normal tool calls. The panel never acts by itself. ' +
				PANEL_SPEC_HELP,
			parameters: {
				type: 'object',
				properties: {
					action: { type: 'string', enum: ['open', 'update', 'close', 'list'] },
					spec: { type: 'object', description: 'open: the panel spec (see the tool description)' },
					owner: { type: 'string', description: 'open: peer id of the person it is for (default: whoever you are working for, else the host)' },
					panelId: { type: 'string', description: 'update / close: the panel (from open or list)' },
					values: { type: 'object', description: 'open: starting values by control id (optional); update: values to set, {id: value}' },
					controls: { type: 'object', description: 'update: control id -> the fields to change ({label?, src?, options?, text?, value?, disabled?, …})' },
					title: { type: 'string', description: 'update: a new title' }
				},
				required: ['action']
			}
		},
		run: (/** @type {any} */ args) =>
			panels().then((m) => {
				const { action, panelId, panel_id, spec, owner, ...patch } = args ?? {};
				const id = panelId ?? panel_id;
				if (action === 'open') return m.panelHost().open(spec, { owner, values: patch.values });
				if (action === 'update') return m.panelHost().update(id, patch);
				if (action === 'close') return m.panelHost().close(id);
				if (action === 'list') return { panels: m.panelHost().list(), tools: m.panelHost().tools() };
				return { error: 'panels: action is open, update, close or list' };
			})
	}
};

/** A6: is the HOST's mesh provider ready (what it last said through the relay)? */
function hostMeshReady() {
	const host = get(sessionHost);
	return !!host && get(peerMeshReady)[host] === true;
}

/** A6: the tool list an agent session gets — the assistant's own (physics forced on) + generate_mesh
 * when only the HOST can run it @param {{physics?: boolean}} [opts] */
function agentTools(opts) {
	const list = getAiTools(opts);
	if (!meshGenReady() && hostMeshReady() && !list.some((t) => t?.function?.name === 'generate_mesh')) list.push(MESH_TOOL);
	list.push(IMPORT_MODEL_TOOL); // 56 C9: a GLB built outside the app (the bridge maps a local `path` to `data`)
	list.push(IMPORT_FILE_TOOL); // 66 S4b: a sheet + spec / JSON / .tpanim from a local tool (same `path` mapping)
	list.push(UPLOAD_ASSET_TOOL); // diorama2 items 16 + 24: a sound or an HDR sky as bytes (the connector's assets upload)
	list.push(IMPORT_SHAPE_TOOL); // diorama2 item 9: glTF / GLB / OBJ by data, chunks or https url (the connector's create_shape import)
	return list;
}

/** A6: generate_mesh goes to the host's provider when this page has none
 * @param {string} name @param {any} args @param {{physics?: boolean, localSim?: boolean, by?: string, owner?: string, personTab?: boolean}} [opts]
 *   `personTab` (110-mesh-session): a connector call, run in the person's own tab. `owner`: who the call is (a connector call's "connector:<grant>"): it goes on with the call, or the call's gates and
 *   questions would take it for this tab's own assistant */
async function agentRun(name, args, opts) {
	const real = repairToolCall(name, args).name;
	if (real === 'generate_mesh' && !meshGenReady()) {
		const host = get(sessionHost);
		if (!host || !hostMeshReady())
			return { error: 'no mesh-generation provider: neither this page nor the host has one ready (status().missingTools)' };
		const prompt = String(args?.prompt ?? '').trim();
		if (!prompt) return { error: 'prompt required' };
		const answer = await requestHostMesh(host, { prompt, name: args?.name, position: args?.position });
		if (!answer.ok) return { error: 'the host refused: ' + (answer.error ?? 'no reason given') };
		const [listTool, meshTool] = [sayTool('list_scene'), sayTool('generate_mesh')]; // said for the caller's list
		return {
			started: true,
			onHost: true,
			note: 'Generating "' + prompt.slice(0, 60) + '" with the provider of the host. It appears in the scene in ~1-3 minutes (waitForEdit / ' + listTool + '). Do not call ' + meshTool + ' again for the same request.'
		};

	}
	// 55 (41's physics research): the simulation runs on the HOST — an agent page never steps the world.
	// 86-fix B2: a person's tab (the connector) is a full-speed page: it runs the tool itself, as its own
	// Play button would — as the host, alone, or as a guest (the host refuses a relay from a non-agent page)
	if (real === 'control_simulation' && !opts?.localSim) {
		const host = get(sessionHost);
		if (!host) return { error: 'no host to run the simulation — an agent page never simulates (status().host)' };
		return requestHostSim(host, String(repairToolCall(name, args).args?.action ?? ''));
	}
	return executeAiTool(name, args, { physics: opts?.physics, by: opts?.by, ...(opts?.owner ? { owner: opts.owner } : {}), ...(opts?.personTab ? { personTab: true } : {}) });
}

/**
 * Build the wired agent.
 * @param {{screenshot?: (opts: any) => Promise<string|null>, missingTools?: () => {name: string, reason: string}[],
 *   deps?: Partial<import('./agentCore.js').AgentDeps>, physics?: boolean, localSim?: boolean, connector?: boolean, saveLabel?: string | (() => string),
 *   who?: () => string, holdsBatch?: () => boolean, handOver?: boolean}} [extra] `deps` override
 *   the agent-page wiring (86: the connector); `physics` offers + runs the physics tools for THIS agent only (86-fix B1:
 *   never the page-wide forcePhysicsTools, which would flip the person's own assistant); `localSim` runs
 *   control_simulation on this page instead of relaying it to the host (86-fix B2); `connector` = a person's own tab:
 *   no agent-page tools (the person keeps those buttons), and it counts its own session as one
 */
export function createTpAgent(extra = {}) {
	// 102-boot-diet: behaviours load on demand; an agent may create one on an empty scene, and its tool
	// list offers the behaviour tools once their host has registered, so start loading them with the agent
	loadBehaviours();
	/** @type {{physics: boolean, localSim: boolean, by?: string}} */
	const toolOpts = { physics: !!extra.physics, localSim: !!extra.localSim };
	// 89 x 104: the connector names the AI app at work ("ChatGPT moved your view · Back"), read per call; 'Claude' before 89's Worker
	const by = () => (typeof extra.who === 'function' && extra.who()) || 'Claude';
	if (extra.connector) Object.defineProperty(toolOpts, 'by', { get: by, enumerable: true });
	/** the app a call acts for: the call's OWN (its context, handed in with it), else this agent's default
	 * @param {import('./agentCore.js').AgentCall} [call] */
	const byOf = (call) => (typeof call?.who === 'string' && call.who) || by();
	/** @param {import('./agentCore.js').AgentCall} [call] the label of this call's lines and steps */
	const labelOf = (call) => (typeof call?.label === 'string' && call.label) || (typeof extra.saveLabel === 'function' ? String(extra.saveLabel()) : extra.saveLabel);
	/** whose the questions of a call are: the call's own identity; a connector call without one is the link's (never this
	 * tab's own assistant's) @param {import('./agentCore.js').AgentCall} [call] */
	const ownerOfCall = (call) => (typeof call?.owner === 'string' && call.owner) || (extra.connector ? 'connector:' : undefined);
	/** the tool options for one call: its own `by` and owner @param {import('./agentCore.js').AgentCall} [call] */
	// 110-mesh-session: personTab = the call runs in a person's own tab (edit_mesh {session} opens THEIR Edit Mesh)
	const optsFor = (call) => (extra.connector ? { physics: toolOpts.physics, localSim: toolOpts.localSim, by: byOf(call), owner: ownerOfCall(call), personTab: true } : toolOpts);
	/** @type {ReturnType<typeof createAgentCore>} */
	let core;
	const inbox = agentInbox();
	let unsettledSince = 0;
	/** 104 C1-C3: the person's own tools (their Explorer, interface, scenes) — a person's tab only, so a
	 * headless agent page never lists them. They gate themselves (a viewer may list and read files)
	 * @returns {Record<string, any>} */
	const personTools = () =>
		Object.fromEntries(
			PERSON_AI_TOOLS.map((t) => [
				t.function.name,
				{
					schema: { description: t.function.description, parameters: t.function.parameters },
					run: (/** @type {any} */ args, /** @type {import('./agentCore.js').AgentCall | undefined} */ call) =>
						personToolEdits(t.function.name, args) ? personSceneEdit(t.function.name, args, call) : runPersonTool(t.function.name, args, { by: byOf(call), owner: ownerOfCall(call) })
				}
			])
		);
	/** 107b F1: a person-tool call that makes a SCENE undo step (files {replace}) runs as every other connector edit does:
	 * inside one history batch and under the action log's observer, so undo_last takes it back and sees it as the agent's
	 * own step (an unobserved entry read as "the person at this tab changed it" and blocked undoing the call before it)
	 * @param {string} name @param {any} args @param {import('./agentCore.js').AgentCall} [call] the call's own app (1.88.1: by + owner per call) */
	const personSceneEdit = async (name, args, /** @type {import('./agentCore.js').AgentCall | undefined} */ call) => {
		const opts = { person: true, by: byOf(call), ...(ownerOfCall(call) ? { owner: ownerOfCall(call) } : {}) };
		// 108 A1: inside a hand-over the run's own batch holds this edit (a second batch would flush it)
		if (extra.holdsBatch?.()) return executeAiTool(name, args, opts);
		beginHistoryBatch();
		try {
			return await executeAiTool(name, args, opts);
		} finally {
			endHistoryBatch(String(labelOf(call) ?? 'Agent') + ': ' + name, ownerOfCall(call));
		}
	};
	/** the tools only an agent page has @returns {Record<string, any>} */
	const agentPageTools = () => ({
			install_modules: {
				schema: {
					description:
						'Install the modules the other peers in this session run and this page lacks (status().missingModules), from the module gallery. Local to this page; omit ids to install every missing one.',
					parameters: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' }, description: 'module ids; omit for all missing' } } }
				},
				run: (/** @type {any} */ args) => installModules(args).then((installed) => ({ installed }))
			},
			pending_offers: {
				schema: {
					description:
						'List the questions the app is asking this page. The ones meant for you (a role offered to you, "share or stash your scene", a proposal to load a session) are answerable: true and list their buttons: answer one with accept_offer. Any other question is answerable: false: it is for a person and stays in the app.',
					parameters: { type: 'object', properties: {} }
				},
				run: () => ({ offers: core.agent.pendingOffers() })
			},
			// 67 P1/P2: agent panels — a small tool window for the person you work for (agentPanelCore.js has the schema)
			...PANEL_TOOLS,
			accept_offer: {
				schema: {
					description: 'Press a button on a pending offer that is answerable: true (see pending_offers). action = the button label; omit for the first button. A question that is not meant for you is refused.',
					parameters: { type: 'object', properties: { id: { type: 'string' }, action: { type: 'string' } }, required: ['id'] }
				},
				run: (/** @type {any} */ args) => core.agent.accept(String(args?.id ?? ''), args?.action)
			}
	});
	core = createAgentCore({
		appVersion: APP_VERSION,
		gate: async (/** @type {string} */ name, /** @type {boolean} */ isEdit, /** @type {any} */ args) => {
			const held = inbox.gate(name, isEdit, args);
			if (!held?.relayConfirm) return held;
			// team-demo-fixes (Team demo 3 step 9): another agent or an AI app asked for something destructive — the
			// owner answers on their screen (Allow once / No) before it runs; a No answers the asker plainly
			const [{ askRelayOwner }, { relayRemoveWords, grantRelayPress }] = await Promise.all([import('./confirmGate.js'), import('../ai/planTurn.js')]);
			// #870 x #866 (decided by claude:2, 7 Dec): the card names the size, as #866's card did ("delete 300 objects")
			const sized = relayRemoveWords(name, args);
			if (sized) held.summary = sized;
			const ans = await askRelayOwner({ tool: name, summary: held.summary, asker: held.asker, requestId: held.requestId, call: held.call });
			if (ans.status === 'allowed') {
				inbox.relayAnswer(held.requestId, true, { call: held.call });
				// ...and that Allow once is the call's press: #866's card does not ask the same host again
				if (ans.by) grantRelayPress(name, args, ans.by);
				return null;
			}
			if (ans.status === 'pending')
				return { needsConfirm: true, pending: true, note: 'Waiting for ' + ans.ownerName + ' to answer on their screen (Allow once / No) before you ' + held.summary + '. Call the same tool again to keep waiting; do not do it another way.' };
			const told = inbox.relayAnswer(held.requestId, false, { owner: ans.ownerName, summary: held.summary, unasked: ans.status !== 'denied' });
			const why = ans.status === 'nobody' ? ans.ownerName + ' is not connected, so nobody can allow it' : ans.status === 'denied' ? ans.ownerName + ' said no' : 'nobody answered in time';
			return { error: 'refused: ' + why + ' — it was not done. ' + held.asker + (told.told ? ' has been told: "' : told.held ? ' will be told as soon as its link is back: "' : ' could not be told: "') + (told.text ?? '') + '" Do not do it another way.', told: !!told.told, refused: true, denied: true };
		},
		getTools: () => agentTools(toolOpts),
		runTool: (name, args, call) => agentRun(name, args, optsFor(call)),
		resolveName: (name, args) => repairToolCall(name, args),
		systemPrompt: () => buildSystemPrompt(toolOpts),
		summarize: (cap) => summarizeScene(cap),
		beginBatch: () => beginHistoryBatch(),
		endBatch: (label, call) => endHistoryBatch(label, ownerOfCall(call)),
		peerId: myPeerId,
		// the LIVE role: `myRole` is a snapshot the plugin republishes on its next change, so in the moment
		// a join lands it can still hold the fresh tab's own "admin" (alone = owner of its own room);
		// `roleOf` asks the plugin now, with the host we just joined as the authority
		role: () => {
			const ri = /** @type {any} */ (get(rolesInfo));
			if (!ri) return null;
			const id = myPeerId();
			return (id && typeof ri.roleOf === 'function' ? ri.roleOf(id) : null) ?? ri.myRole ?? null;
		},
		// a roles plugin's `synced()`: the host's map has reached us (absent = an older plugin, settled). Ten
		// seconds unsettled while in counts as settled, so a host that never sends a map cannot hang an agent.
		rolesSettled: () => {
			const ri = /** @type {any} */ (get(rolesInfo));
			if (!ri || typeof ri.synced !== 'function' || ri.synced()) return !(unsettledSince = 0);
			if (!unsettledSince) unsettledSince = Date.now();
			return Date.now() - unsettledSince > ROLES_SETTLE_MS;
		},
		host: () => get(sessionHost),
		behaviourErrors: () => /** @type {any} */ (behaviourHost())?.errors?.() ?? [],
		sceneBudget: () => agentBudgetReport(), // mcp-shapes
		recentLogs: () => recentLogs(), // 85b R3
		simulating: () => !!get(simulating) || !!get(remoteSimulating), // fw-mcp-enhance M6
		agents: () => callerAges(),
		scriptErrors: () => Object.entries(/** @type {Record<string, string>} */ (get(scriptErrors))).slice(0, 20).map(([node, message]) => ({ node: node.slice(0, 64), message: String(message).slice(0, 200) })),
		hostAway: () => hostAwayState(),
		// 1.2: a scene still arriving — the join snapshot (the uuids the sender announced and we lack) or a
		// scene load in progress (a travel, a follow)
		loading: () => {
			const left = (/** @type {string[]} */ (get(loading)) ?? []).length;
			if (left) {
				const total = Math.max(Number(get(loadingcount)) || 0, left);
				return { arrived: total - left, total };
			}
			const job = get(sceneLoad);
			if (job) return { arrived: Math.max(0, job.done | 0), total: Math.max(0, job.total | 0) };
			// asked for the scene, no answer yet (the sender announces its batch ~0.5 s+ later)
			return snapshotPending() ? { arrived: 0, total: 0 } : null;
		},
		room: () => {
			const st = roomState();
			return st ? { scene: st.scene, hostScene: st.hostScene, withHost: st.withHost, following: st.following } : null;
		},
		waiting: () => (/** @type {any[]} */ (get(waitingForApproval)) ?? []).some((w) => Array.isArray(w) && w[1] === 'pending'),
		// 110: each PERSON's selection and newest ping, so "this", "these five", "that wall" resolve (read-only)
		openPeers: () => {
			const ctx = peerContext();
			// 113 row 3: an agent's row says it is one, its chosen name, task line, tools and what it holds
			const rows = /** @type {any[]} */ (get(userdata)) ?? [];
			const chat = get(agentChatState);
			const locks = /** @type {any[]} */ (get(lockedObjects)) ?? [];
			// agentchat-via-host: an agent the session lists that this page has no link to is reachable through the host
			const far = viaHostAgents();
			return [...openPeerIds(), ...far].map((id) => {
				if (!far.includes(id) && !isAgentPeer(id)) return { id, name: nameOf(id), ...ctx(id) };
				const st = /** @type {any} */ (Object.entries(chat.agents).find(([k]) => k.toLowerCase() === id.toLowerCase())?.[1]);
				/** @type {any} */
				// owner rule (4 Dec): the id is the address and the identity; the label is display only
				const row = { id, kind: 'agent', label: agentNameOf(rows, chat, id) };
				if (far.includes(id)) row.via = 'host';
				if (st?.model) row.model = st.model; // self-reported (owner add 4 Dec): a label, never a right
				if (st?.task) row.task = st.task;
				if (st?.status) row.status = st.status;
				if (st?.tools?.length) row.tools = st.tools;
				const holds = locks.filter((l) => Array.isArray(l) && l[0] === id).map((l) => String(l[1]));
				if (holds.length) row.holds = holds.slice(0, 50);
				return row;
			});
		},
		inVR: () => !!(/** @type {any} */ (get(globalRenderer))?.xr?.isPresenting),
		missingTools: () =>
			extra.missingTools?.() ??
			missingToolsFor({
				physics: toolOpts.physics || physicsToolsEnabled(),
				meshLocal: meshGenReady(),
				meshHost: hostMeshReady(),
				hostKnown: !!get(sessionHost),
				behaviours: !!behaviourHost(),
				behavioursLoading: !behaviourHost() && behavioursLoading(),
				personTab: !!extra.connector
			}),
		missingModules: () => missingModulesFrom(get(peerModuleVersions), openPeerIds(), moduleVersions()),
		onSceneChange: (cb) => dirtyPulse.subscribe(() => cb()),
		// 107b H1: wait_for_edit says who changed what — other people (what reached this tab) and the person here;
		// this agent's own steps are left out (its batches carry its label: "Claude (connector)" / "an agent")
		changesSince: (since, call) => {
			const own = new Set(['an agent', String(labelOf(call) ?? '')]);
			/** @param {string} uuid */
			const nameOf = (uuid) => String(/** @type {any} */ (get(objectsGroup))?.getObjectByProperty?.('uuid', uuid)?.name ?? '');
			/** @param {string} id */
			const peerName = (id) => {
				const row = (/** @type {any[]} */ (get(userdata)) ?? []).find((r) => Array.isArray(r) && r[0] === id);
				return (row && row[1]) || 'someone (' + String(id).slice(0, 5).toUpperCase() + ')';
			};
			// 110-defects (9): on an agent page (not a person's tab) every local step is the agent's own
			const mine = extra.connector ? get(undoStack).filter((e) => !own.has(String(e?.by ?? ''))) : [];
			return changesSinceCore(since, peerEditLog(), mine, { nameOf, peerName });
		},
		// mcp-diorama2 (19): a person's new ping wakes wait_for_edit, said the way where_are_users says it
		onPing: (cb) => {
			const seen = new Set((/** @type {any[]} */ (get(pingLog)) ?? []).map((p) => p.id));
			const me = String(/** @type {any} */ (get(peers))?.peer?.id ?? '');
			return pingLog.subscribe((log) => {
				for (const rec of /** @type {any[]} */ (log ?? [])) {
					if (seen.has(rec.id)) continue;
					seen.add(rec.id);
					if (isAgentPeer(rec.peer) || (!extra.connector && rec.peer === me)) continue;
					const group = /** @type {any} */ (get(objectsGroup));
					cb(group ? describePing(rec, group, Date.now()) : { id: rec.id, by: rec.peer });
				}
			});
		},
		// 110 row 1: a reference image's picture passes the picture gate HERE, the one place the connector's tab and the agent
		// page share, with the call's own identity (which app asks). Refused or still asked = no picture, and the answer is
		// left where a shot's reason is read (lastShot)
		screenshot: (opts, call) =>
			(extra.screenshot ??
				(async (/** @type {any} */ o) => {
					// 2.0 (AGEN-15): mode photo / video = the old take_photo, with the call's own identity and the tools' time limit.
					// The picture is the URL; its facts, or an answer with no picture (a film, a question, a refusal), ride lastShot
					if (isPhotoShot(o)) {
						const r = await answerAlways('screenshot', async () => (await import('../ai/runtimeTools.js')).photoTool(o, optsFor(call)));
						if (r && typeof r === 'object' && typeof r.image_url === 'string' && r.image_url) {
							const { image_url, ...facts } = r;
							shotPhoto(facts);
							return image_url;
						}
						shotAnswer(r && typeof r === 'object' ? r : { error: 'No photo was made.' });
						return null;
					}
					if (!wantsReferencePicture(o)) return takeScreenshot(o, { uvPicture, lastChange });
					const gate = await referenceShotGate(o, optsFor(call));
					if ('answer' in gate) {
						shotAnswer(gate.answer);
						return null;
					}
					return takeScreenshot(o, 'one' in gate ? { uvPicture, referencePicture, lastChange } : { uvPicture, references: gate.references, lastChange });
				}))(opts),
		lastShot: () => lastShot,
		shotAnswer,
		leave: async () => {
			// a goodbye of our own is not the host leaving us
			lastHost = '';
			awaySince = 0;
			try {
				link()?.leaveSession?.();
			} catch {}
		},
		extraTools: {
			...(extra.connector ? personTools() : agentPageTools()),
			// 86 T3: "what can you do here?" for a voice conversation (the connector, serve)
			what_can_you_do: {
				schema: WHAT_CAN_YOU_DO_SCHEMA,
				run: (args) =>
					// 107 T0: {tool, action} = that tool's full text (the connector lists a short form of every tool)
					helpArgs(args)
						? toolHelp(extra.connector ? [...core.agent.tools().filter((/** @type {any} */ t) => !CONNECTOR_BLOCKED_TOOLS.has(t?.function?.name ?? t?.name)), ...helpTools()] : core.agent.tools(), helpArgs(args) ?? args, undefined, ['status', 'screenshot', 'wait_for_edit', ...(extra.connector ? ['where_are_users', 'join_session'] : [])])
						: whatCanYouDo({
						status: core.agent.status(),
						// 108 A1: the dispatcher's own hand-over, so the answer says when to hand over and when to act directly
						tools: [...core.agent.tools().map((/** @type {any} */ t) => t?.function?.name ?? t?.name), 'screenshot', ...(extra.connector ? ['where_are_users'] : []), ...(extra.handOver ? ['assistant_task'] : [])]
					})
			},
			// 56 C12: keep this scene (the person's Library; a guest's goes to the host's)
			save_scene: {
				schema: SAVE_SCENE_SCHEMA,
				run: (args, call) => saveSceneTool(args, /** @type {any} */ (core.agent.status()).role, labelOf(call) ?? 'An agent')
			}
		},
		...(extra.deps ?? {})
	});
	return core;
}

/** 86 B3: what the connector's edits are called in the A8 log and on the undo stack — FIXED words, never
 * the OAuth client's own name (dynamic registration makes that attacker-chosen text) */
export const CONNECTOR_LABEL = 'Claude (connector)';

/**
 * 86 B3 — THE CLAUDE CONNECTOR's agent: the same tpAgent behaviour (tools, exec's role gate + one undo step
 * per call, snapshot, waitForEdit, screenshot) wired for a PERSON's own tab, which is not an agent page:
 *   · in its session already — as host, alone, or joined (its host link open); no admission wait;
 *   · no follow-the-host, no host-away pause, no quiet mode: the person is at the screen and decides where
 *     they stand, and Claude acts where they are;
 *   · no agent-page tools (install_modules, pending/accept offers): the person keeps those buttons.
 * Never installed on `window`: the connector (src/lib/connector/) holds it.
 */
/** 89: `label` names the app on the other end per call ("ChatGPT (connector)"); it defaults to the fixed words.
 * `who` is the bare name ("ChatGPT") the person's own lines use (104 files / show / scene, the scene panel's edit mark).
 * 108 A1: `opts.holdsBatch` = a hand-over run holds ONE history batch for its whole run, so while it is true a call opens
 * no batch of its own (beginHistoryBatch would flush the run's); `opts.handOver` = this tab answers run {assistant}.
 * @param {() => string} [label] @param {() => string} [who] @param {{holdsBatch?: () => boolean, handOver?: boolean}} [opts] */
export function createConnectorAgent(label = () => CONNECTOR_LABEL, who = () => 'Claude', opts = {}) {
	const held = () => !!opts.holdsBatch?.();
	return createTpAgent({
		who,
		holdsBatch: held,
		handOver: !!opts.handOver,
		// 86-fix B1/B2: physics tools on for the connector's own list (the person's "Physics tools" checkbox is
		// for their assistant), and the simulation runs in this full-speed tab
		physics: true,
		localSim: true,
		connector: true,
		saveLabel: label,
		deps: {
			inSession: () => {
				const host = get(sessionHost);
				return !host || hostLinked(host);
			},
			hostAway: () => null,
			room: () => null,
			beginBatch: () => {
				if (!held()) beginHistoryBatch();
			},
			// two-writers: the person's Assistant may be in the middle of a prompt in this tab: one call at a time
			turn: (call, tool, fn) =>
				writerTurn(connectorWriter(call), fn, {
					busy: (other) => ({ error: 'busy: ' + otherWriterWords(other) + ' is still in the middle of a step, so ' + tool + ' was not run and nothing was changed. status.writers says who is writing; call it again in a moment.', refused: true, busy: true })
				}),
			writers: () => {
				const w = writersNow();
				if (!w.turn && !w.waiting.length) return null;
				const word = (/** @type {string} */ id) => (id === ASSISTANT_WRITER ? 'assistant' : 'app');
				return { writing: w.turn ? word(w.turn) : null, waiting: w.waiting.map(word), ...(w.waiting.length ? { note: 'waiting for the other writer' } : {}) };
			},
			// the step carries the app of the call it belongs to (its own context), not whichever app called last
			endBatch: (batch, call) => {
				// mesh-undo-agents: the step's actor in the shared undo budget is the call's own owner (one per connection)
				if (!held()) return endHistoryBatch(String(batch).replace(/^Agent:/, ((typeof call?.label === 'string' && call.label) || label()) + ':'), (typeof call?.owner === 'string' && call.owner) || 'connector:');
				return undefined;
			}
		}
	});
}

/** two-writers: the writer a connector call is (its own connection: two apps are two writers) @param {any} call */
const connectorWriter = (call) => (typeof call?.owner === 'string' && call.owner) || 'connector:';

/**
 * T7 QUIET MODE: answer the nudges, keep the questions. Returns a stop function.
 * @param {ReturnType<typeof createAgentCore>} core
 */
export function startQuiet(core) {
	for (const [k, v] of QUIET_KEYS) {
		try {
			if (safeStorage.getItem(k) == null) safeStorage.setItem(k, v);
		} catch {}
	}
	try {
		markWhatsNewSeen();
	} catch {}
	/** writes go through a microtask: never write a store from inside its own subscriber */
	const later = (/** @type {() => void} */ fn) => queueMicrotask(fn);
	const offs = [
		welcomeOpen.subscribe((open) => open && later(() => welcomeOpen.set(false))),
		whatsNewOpen.subscribe((open) => open && later(() => whatsNewOpen.set(false))),
		restoreAvailable.subscribe((r) => r && later(() => dismissRestore()))
	];
	/** id'd cards seen on the last pass, so a card the app withdrew withdraws its offer */
	/** @type {Set<string>} */
	let seenIds = new Set();
	/** @type {Set<any>} */
	let seenEntries = new Set();
	offs.push(
		toastStore.subscribe((list) => {
			/** @type {Set<string>} */
			const ids = new Set();
			/** @type {Set<any>} */
			const entries = new Set();
			for (const entry of /** @type {any[]} */ (list ?? [])) {
				entries.add(entry);
				const fresh = !seenEntries.has(entry);
				if (typeof entry === 'string') {
					if (fresh) core.notice(entry);
					continue;
				}
				if (!entry || typeof entry !== 'object') continue;
				const text = String(entry.text ?? '');
				const actions = Array.isArray(entry.actions) ? entry.actions.filter((/** @type {any} */ a) => a && typeof a.action === 'function') : [];
				if (entry.id != null) ids.add(entry.id);
				if (entry.id != null && NUDGE_TOAST_IDS.has(entry.id)) {
					// "Not now": the card's own dismiss side effect (it latches), then remove it
					later(() => {
						try {
							entry.onDismiss?.();
						} catch {}
						dismissToastById(entry.id);
					});
					continue;
				}
				// a version/module mismatch card whose only button opens the Modules window is a
				// notice for an agent (status().missingModules + install_modules answer it)
				const onlyOpensModules = actions.length > 0 && actions.every((/** @type {any} */ a) => a.label === 'Modules');
				// decision-toasts-sweep (claude:9): a sticky ask (appStore.showAskToast) is the person's to answer; it is
				// never an offer an agent can press, only a notice
				if (!actions.length || onlyOpensModules || !agentMayAnswer(entry)) {
					if (fresh) core.notice(text);
					continue;
				}
				if (!fresh && entry.id == null) continue;
				const key = entry.id != null ? 'toast:' + entry.id : entry;
				// answerable only with an explicit offer kind from the allow-list (offerKinds.js); any other
				// question is listed for the agent with no button to press and stays in the app for a person
				const kind = answerableOfferKind(entry);
				core.offers.put(
					key,
					text,
					kind ? actions : [],
					() => {
						if (entry.id != null) dismissToastById(entry.id);
						else toastStore.update((l) => l.filter((e) => e !== entry));
					},
					kind
				);
			}
			for (const id of seenIds) if (!ids.has(id)) core.offers.withdraw('toast:' + id);
			seenIds = ids;
			seenEntries = entries;
		})
	);
	return () => offs.forEach((off) => off());
}

/** A6: keep asking the host whether its mesh provider is ready (on join, then every 15 s — cheap,
 * and a provider set up mid-session shows up without a reload) */
function startMeshAsk() {
	const ask = () => {
		const host = get(sessionHost);
		if (host && openPeerIds().includes(host)) askMeshState(host);
	};
	sessionHost.subscribe((host) => host && setTimeout(ask, 1500));
	setInterval(ask, 15000);
}

/**
 * Install `window.tpAgent` (idempotent).
 * @param {Parameters<typeof createTpAgent>[0]} [extra]
 */
export function installTpAgent(extra) {
	if (typeof window === 'undefined') return null;
	/** @type {any} */
	const w = window;
	if (w.tpAgent) return w.tpAgent;
	forcePhysicsTools(true);
	const core = createTpAgent(extra);
	startQuiet(core);
	startMeshAsk();
	startFollow(core);
	startHostWatch(core);
	const inbox = agentInbox();
	/** 113 row 2: the bridge's watches on this page, by id → stop @type {Map<string, () => void>} */
	const watches = new Map();
	// 113 row 3: the tools this agent has, in its status row (people and other agents read them)
	setAgentToolNames(() => core.agent.tools().map((/** @type {any} */ t) => String(t?.function?.name ?? t?.name ?? '')).filter(Boolean));
	w.tpAgent = Object.freeze({
		...core.agent,
		// 1.1.0 (roadmap 56): the chat
		nextMessage: (/** @type {number} */ ms, /** @type {string} */ token) => inbox.next(ms, token),
		abortWait: (/** @type {string} */ token) => inbox.abortWait(token),
		requeue: (/** @type {any} */ msg) => inbox.requeue(msg),
		reply: (/** @type {any} */ o) => inbox.reply(o),
		ask: (/** @type {any} */ o) => inbox.ask(o),
		chatStatus: (/** @type {any} */ s, /** @type {any} */ meta) => inbox.setStatus(s, meta),
		thread: (/** @type {any} */ o) => inbox.thread(o),
		// 113 row 4: status {name, task} — own name only, the peer id fixed
		identity: (/** @type {any} */ o) => inbox.setIdentity(o, { max: RENAMES_MAX, taskMax: TASK_MAX }),
		// 113 row 2: `theprototype-agent watch inbox | file <path>` — the bridge hears each event; an arrival is never
		// consumed (wait_for_message takes it), a file event never carries the text (files read has it)
		onArrive: (/** @type {(m: any) => void} */ fn) => inbox.onArrive(fn),
		watch: async (/** @type {string} */ id, /** @type {string} */ kind, /** @type {string} */ path, /** @type {(ev: any) => void} */ emit) => {
			watches.get(id)?.();
			if (kind === 'inbox') watches.set(id, inbox.onArrive((m) => emit(arrivalEvent(m))));
			else if (kind === 'file' && typeof path === 'string' && path.trim()) watches.set(id, await watchLibraryFile(path.trim(), emit));
			else return { error: 'watch inbox, or watch file <a Library path>' };
			return { ok: true };
		},
		unwatch: (/** @type {string} */ id) => {
			watches.get(id)?.();
			return watches.delete(id);
		},
		// 1.21.0 (roadmap 67): the bridge names its machine for the panel header, and declares local tools (P6)
		panelIdentity: (/** @type {any} */ o) => panels().then((m) => m.setPanelIdentity(o)),
		declareTool: (/** @type {any} */ manifest) => panels().then((m) => m.panelHost().declareTool(manifest)),
		// 1.22.0 (result-hints-profile): the agent package's listed names (--tools basic / compact), once at connect
		setListing: (/** @type {any} */ l) => setCallerListing(l),
		status: () => ({ ...core.agent.status(), chat: inbox.state() })
	});
	return w.tpAgent;
}
