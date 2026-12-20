// 2.0 NET-19 — AN AGENT ASKS THE HOST: ONE MODULE. Two things an agent's page cannot do for itself run on
// the host's page: a mesh job on the host's provider (55 A6) and the simulation (55, 41's physics research).
// They were two modules with their own send, pending table, timers and refusal shape; here they share them:
//   sendTo        one send down the link to a peer (logged for the debug hook)
//   ask / settle  ONE pending table (id -> who waits + its timer); an unanswered request resolves a refusal
//   refusal       ONE shape for "no": {ok: false, error}; each tool maps it to its own result at its boundary
//   handleHostRelay  ONE entry for the dispatcher (the registry's agent kinds `mesh.*` and `sim.*`)
// The pending table is this module's own until the shared ask() lands (NET-16, 2.2). The third relay, an
// agent's chat passed on by the host (agentChatRelay.js), is pure and stays where the shape tests read it;
// its refusal is a message of its own (`agentchat {refused}`).
// Lazy: peerHandler loads this module only when one of the six messages arrives, so a session with no agent
// never fetches it. The wire messages and every sentence are the ones the two modules had.
//
// Roadmap 55 A6 — generate_mesh FOR AN AGENT, ON THE HOST'S PROVIDER. An agent page has no keys and
// must never be handed any; the person hosting the session may have a mesh provider set up. This
// relays the call: the agent asks, the HOST runs its own mesh job (the same job card a person sees,
// with its Cancel), and the finished model arrives through the ordinary import + replication path.
//
// Four messages, all small:
//   meshgenask  agent -> host   "is your provider ready?"
//   meshgenstate host -> agent  {ready}
//   meshgenreq  agent -> host   {id, prompt, name?, position?}   -> meshgenack {id, ok, error?}
//
// The host decides, never the asker: a request is refused unless the host's provider is ready, the
// asker may edit (a viewer is refused on cloud builds), the asker has no job already running, the
// prompt is sane and the session's count (Settings ▸ AI, default 5) is not spent. The host ALLOWS each
// asker once per session before its first job runs (meshgenack {waiting: true} keeps the asker waiting
// while the card is up). Every accepted request is announced on the host ("<name> asked for a mesh").

import { get, writable } from 'svelte/store';
import { peers, userdata, showToast, showAskToast, withdrawAskToast } from '../../stores/appStore.js';
import { knownRoleOf } from '$lib/cloudHooks';
import { meshGenReady, peerMeshLimit } from '$lib/ai/meshProviders.js';
import { registerDebugHook } from '$lib/debugHookRegistry.js';
import { peerFacts } from '$lib/inviteStore';
import { cleanListing } from '$lib/wireValidate';
import { callListing, noteProfileGap, callerListing } from './toolFamilies.js';
import { sendToPeer } from '../wire/send.js';

/** longest prompt the host will run */
export const MAX_PROMPT = 500;
/** how long an agent waits for the host's answer (ms) */
export const ACK_TIMEOUT_MS = 20000;
/** how long a request waits for the host's Allow (ms): the card is up this long */
export const ALLOW_WAIT_MS = 120000;

/** peerId -> what that peer last said about its provider @type {import('svelte/store').Writable<Record<string, boolean>>} */
export const peerMeshReady = writable({});

/** THE pending table: requests this page is waiting on, mesh and simulation alike. id -> who waits + its timer
 * (kept, so a `waiting` answer can give the host's card its time)
 * @type {Map<string, {done: (r: any) => void, timer: ReturnType<typeof setTimeout>}>} */
const pending = new Map();
/** host side, per hosting session (a new peer id = a new session): jobs run for guests, who was allowed,
 * whose card is up @type {{host: string, used: number, allowed: Set<string>, asking: Set<string>}} */
let relaySession = { host: '', used: 0, allowed: new Set(), asking: new Set() };
function hostSession() {
	/** @type {any} */
	const peer = get(peers);
	const id = String(peer?.peer?.id ?? '');
	if (relaySession.host !== id) relaySession = { host: id, used: 0, allowed: new Set(), asking: new Set() };
	return relaySession;
}
/** host side: requester -> its running job count @type {Map<string, number>} */
const running = new Map();
let seq = 0;
/** the last relay events, newest last (the e2e reads them through the debug hook) @type {string[]} */
const relayLog = [];
/** @param {string} line */
function note(line) {
	relayLog.push(line);
	if (relayLog.length > 40) relayLog.shift();
}
registerDebugHook('meshRelay', { relayLog, peerMeshReady, refuseReason });

/** @param {string} peerId @param {any} msg @returns {boolean} */
function sendTo(peerId, msg) {
	/** @type {any} */
	const peer = get(peers);
	const conn = peer?.connections?.[peerId];
	note('out ' + msg.type + ' to ' + peerId + (conn?.open ? '' : ' (NO OPEN CONN)') + (msg.error ? ': ' + msg.error : ''));
	if (!conn || !conn.open) return false;
	try {
		sendToPeer(conn, msg);
		return true;
	} catch {
		return false;
	}
}

/** @param {string} peerId */
function nameOf(peerId) {
	const row = (/** @type {any[]} */ (get(userdata)) ?? []).find((u) => Array.isArray(u) && u[0] === peerId);
	return row?.[1] ? String(row[1]) : String(peerId).toUpperCase();
}

/**
 * The host's verdict on a request. Pure over its inputs; exported for the unit-free e2e and reading.
 * `used` / `limit` = guests' jobs this session and the host's count (absent = not counted: older callers).
 * @param {{ready: boolean, role: string|null, runningForAsker: number, prompt: string, used?: number, limit?: number}} facts
 * @returns {string|null} the refusal, or null to run it
 */
export function refuseReason(facts) {
	if (!facts.ready) return 'the host has no mesh-generation provider ready';
	if (facts.role === 'viewer') return 'view-only peers cannot generate meshes in this session';
	if (facts.limit === 0) return 'the host does not let guests generate meshes with their provider (Settings ▸ AI)';
	if (typeof facts.limit === 'number' && (facts.used ?? 0) >= facts.limit)
		return 'this session has used the ' + facts.limit + ' mesh' + (facts.limit === 1 ? '' : 'es') + ' the host allows guests (Settings ▸ AI)';
	if (facts.runningForAsker > 0) return 'a mesh you asked for is still generating — wait for it to land';
	const p = String(facts.prompt ?? '').trim();
	if (!p) return 'prompt required';
	if (p.length > MAX_PROMPT) return 'prompt too long (max ' + MAX_PROMPT + ' characters)';
	return null;
}

/** a host card's muted second line for a named peer: its short id (names are self-chosen; '' when the name IS the id)
 * @param {string} peerId */
function cardCode(peerId) {
	return nameOf(peerId) === String(peerId).toUpperCase() ? '' : String(peerId).slice(0, 6).toUpperCase();
}

/** host side: the facts for one request now @param {string} from @param {any} prompt */
function verdict(from, prompt) {
	const s = hostSession();
	return refuseReason({ ready: meshGenReady(), role: knownRoleOf(from), runningForAsker: running.get(from) ?? 0, prompt, used: s.used, limit: get(peerMeshLimit) });
}

/** host side: run one allowed request @param {string} from @param {string} id @param {any} data */
async function runJob(from, id, data) {
	const prompt = String(data.prompt).trim();
	hostSession().used++;
	running.set(from, (running.get(from) ?? 0) + 1);
	showToast(nameOf(from) + ' asked for a mesh: "' + prompt.slice(0, 60) + '" — it is generating with your provider (cancel it on the progress card).');
	sendTo(from, { type: 'meshgenack', id, ok: true });
	const position = Array.isArray(data.position) && data.position.length === 3 && data.position.every(Number.isFinite) ? data.position : undefined;
	const { generateMesh } = await import('$lib/ai/meshJobs');
	generateMesh({ prompt, name: typeof data.name === 'string' ? data.name.slice(0, 80) : undefined, position })
		.catch(() => {})
		.finally(() => running.set(from, Math.max(0, (running.get(from) ?? 1) - 1)));
}

/**
 * host side: the Allow card for a peer's first request this session. The asker hears `waiting` at once
 * (its wait grows to ALLOW_WAIT_MS), then the job's ack, or the refusal.
 * @param {string} from @param {string} id @param {any} data
 */
function askHost(from, id, data) {
	const s = hostSession();
	if (s.asking.has(from)) {
		sendTo(from, { type: 'meshgenack', id, ok: false, error: 'the host is still being asked about your earlier mesh request' });
		return;
	}
	s.asking.add(from);
	sendTo(from, { type: 'meshgenack', id, ok: false, waiting: true, error: 'waiting for the host to allow mesh generation' });
	let done = false;
	const askId = 'mesh-ask-' + from + '\n' + id;
	/** @param {boolean} allow @param {string} [withdrawn] set = the wait ran out: withdraw the card ('' = no notice) */
	const finish = (allow, withdrawn) => {
		if (done) return;
		done = true;
		s.asking.delete(from);
		if (withdrawn !== undefined) withdrawAskToast(askId, withdrawn || undefined);
		if (!allow) return void sendTo(from, { type: 'meshgenack', id, ok: false, error: 'the host did not allow mesh generation' });
		s.allowed.add(from);
		const no = verdict(from, data.prompt);
		if (no) return void sendTo(from, { type: 'meshgenack', id, ok: false, error: no });
		void runJob(from, id, data);
	};
	// no answer in time: the card goes (its history buttons too) and the asker hears no
	setTimeout(() => finish(false, ''), ALLOW_WAIT_MS);
	const prompt = String(data.prompt).trim().slice(0, 60);
	// one ask card per request (#776): its buttons stay on the history entry until pressed or withdrawn
	showAskToast(
		askId,
		nameOf(from) + ' wants to generate a mesh with your provider: "' + prompt + '". Allow for this session (up to ' + get(peerMeshLimit) + ' meshes, Settings ▸ AI)?',
		[
			{ label: 'Allow', action: () => finish(true) },
			{ label: 'Deny', action: () => finish(false) }
		],
		undefined,
		{ sub: cardCode(from) }
	);
	note('asked the host about ' + from);
}

/**
 * One mesh relay message. Never throws.
 * @param {string} from @param {any} data
 */
async function handleMeshRelay(from, data) {
	note('in ' + data.type + ' from ' + from + (data.id ? ' id ' + data.id : ''));
	try {
		if (data.type === 'meshgenask') {
			sendTo(from, { type: 'meshgenstate', ready: meshGenReady() });
			// an agent is here: warm the simulation tools (its control_simulation runs on this page)
			warmSim();
		} else if (data.type === 'meshgenstate') {
			peerMeshReady.update((m) => ({ ...m, [from]: data.ready === true }));
		} else if (data.type === 'meshgenack') {
			const key = String(data.id);
			if (!pending.has(key)) return;
			// the host put up its Allow card: wait for that answer instead of the short ack timeout
			if (data.waiting === true && data.ok !== true) {
				keepWaiting(key, ALLOW_WAIT_MS + 5000, refusal('the host did not answer the Allow card'));
				return;
			}
			settle(key, { ok: data.ok === true, ...(typeof data.error === 'string' ? { error: data.error } : {}) });
		} else if (data.type === 'meshgenreq') {
			const id = String(data.id ?? '');
			const refusal = verdict(from, data.prompt);
			if (refusal) {
				sendTo(from, { type: 'meshgenack', id, ok: false, error: refusal });
				return;
			}
			// the host allows each asker once per session before anything runs on its provider
			if (!hostSession().allowed.has(from)) return askHost(from, id, data);
			await runJob(from, id, data);
		}
	} catch (e) {
		note('threw ' + (e instanceof Error ? e.message : String(e)));
		console.warn('mesh relay', e);
	}
}

/** agent side: ask a peer whether its provider is ready (the answer lands in peerMeshReady) @param {string} peerId */
export function askMeshState(peerId) {
	return sendTo(peerId, { type: 'meshgenask' });
}

/**
 * agent side: ask the host to generate. Resolves the host's answer.
 * @param {string} host @param {{prompt: string, name?: string, position?: number[]}} args
 * @returns {Promise<{ok: boolean, error?: string}>}
 */
export function requestHostMesh(host, args) {
	const id = 'm' + Date.now().toString(36) + '-' + ++seq;
	// absent fields are OMITTED: binarypack turns an `undefined` into a null on the wire
	/** @type {any} */
	const msg = { type: 'meshgenreq', id, prompt: String(args.prompt ?? '') };
	if (typeof args.name === 'string') msg.name = args.name;
	if (Array.isArray(args.position)) msg.position = args.position;
	if (!sendTo(host, msg)) return Promise.resolve(refusal('the host is not connected'));
	return waitFor(id, ACK_TIMEOUT_MS);
}

/** the one shape of "no" @param {string} error @returns {{ok: false, error: string}} */
const refusal = (error) => ({ ok: false, error });

/** wait for the answer to a request already sent; no answer in time resolves a refusal @param {string} id @param {number} ms @returns {Promise<any>} */
function waitFor(id, ms) {
	return new Promise((resolve) => {
		pending.set(id, { done: resolve, timer: setTimeout(() => settle(id, refusal('the host did not answer (an older app version, or the link dropped)')), ms) });
	});
}

/** give a waiting request more time (the host's Allow card is up) @param {string} id @param {number} ms @param {any} late what it resolves if that passes too */
function keepWaiting(id, ms, late) {
	const p = pending.get(id);
	if (!p) return;
	clearTimeout(p.timer);
	p.timer = setTimeout(() => settle(id, late), ms);
}

/** resolve one waiting request once @param {string} id @param {any} r */
function settle(id, r) {
	const p = pending.get(id);
	if (!p) return;
	clearTimeout(p.timer);
	pending.delete(id);
	p.done(r);
}

// ── THE SIMULATION, ON THE HOST ────────────────────────────────────────────────────────────────
// 55 (41's physics research) — control_simulation FOR AN AGENT, ON THE HOST. A headless agent page
// renders at ~2 fps, and the peer that starts the simulation STEPS the world for everyone: physics.js
// feeds at most 0.25 s of sim time per frame (8 substeps, the backlog dropped), so a session simulated
// by an agent ran 4-6x slow (a ball took 4.5 s to fall 3 m). And the stepping peer is the kit's
// authority candidate. So an agent page never simulates (physics.toggleSimulation refuses there); its
// control_simulation travels to the host, which runs the very same tool on its own page.
//
// Two small messages, mesh-wide:
//   agentsimreq  agent -> host  {id, action, listing?}   listing = the caller's short tool list (relay-hints-profile)
//   agentsimack  host -> agent  {id, ok, result?, error?, gap?}   gap = the answer said "not in this profile"
//
// The host decides: only an AI agent's page may ask (a person runs the sim themselves), and a viewer
// is refused on builds with roles.

/** the simulation tools, loaded when an agent first asks the host anything (the mesh relay's `meshgenask`), so
 * the tool's module graph is ready before the first control_simulation; a cold dev server took longer than
 * the agent waited @type {Promise<any> | null} */
let flowTools = null;
const warmSim = () => (flowTools ??= import('$lib/ai/flowTools').catch(() => null));

/** how long an agent waits for the host's answer (ms) — a start warms the physics engine up first,
 * which on a busy machine takes a while */
export const SIM_ACK_TIMEOUT_MS = 60000;
/** the actions the tool knows */
export const SIM_ACTIONS = ['start', 'stop', 'pause', 'resume', 'reset'];

/**
 * The host's verdict on a request. Pure; exported for the unit test.
 * @param {{agent: boolean, role: string|null, action: string}} facts
 * @returns {string|null} the refusal, or null to run it
 */
export function simRefusal(facts) {
	if (!facts.agent) return 'only an AI agent\'s page relays the simulation';
	if (facts.role === 'viewer') return 'view-only peers cannot run the simulation in this session';
	if (!SIM_ACTIONS.includes(facts.action)) return 'unknown action "' + facts.action + '" — start | stop | pause | resume | reset';
	return null;
}

/** plain JSON of a tool result (the wire carries no functions/undefined) @param {any} r */
function plain(r) {
	try {
		return JSON.parse(JSON.stringify(r ?? {}));
	} catch {
		return {};
	}
}

/**
 * One simulation relay message. Never throws.
 * @param {string} from @param {any} data
 */
async function handleSimRelay(from, data) {
	try {
		if (data.type === 'agentsimack') {
			const key = String(data.id);
			if (!pending.has(key)) return;
			if (data.gap === true) noteProfileGap();
			settle(key, data.ok === true ? { ...plain(data.result), onHost: true } : refusal('the host refused: ' + String(data.error ?? 'no reason given')));
		} else if (data.type === 'agentsimreq') {
			const id = String(data.id ?? '');
			const action = String(data.action ?? '').toLowerCase();
			const role = knownRoleOf(from);
			const refusal = simRefusal({ agent: peerFacts.isAgent(from), role, action });
			if (refusal) {
				sendTo(from, { type: 'agentsimack', id, ok: false, error: refusal });
				return;
			}
			const tools = await warmSim();
			if (!tools) {
				sendTo(from, { type: 'agentsimack', id, ok: false, error: 'the simulation tools did not load on the host' });
				return;
			}
			// the hints in the answer are said for the asker's own tool list (strictly read; none = full wording)
			// relay-listing-percall: the asker's listing travels WITH the call (never swapped into shared state)
			const ctx = callListing(cleanListing(data.listing));
			const result = plain(await tools.controlSimulationTool({ action }, ctx));
			const g = ctx.gap() ? { gap: true } : {};
			if (result.error) sendTo(from, { type: 'agentsimack', id, ok: false, error: String(result.error), ...g });
			else sendTo(from, { type: 'agentsimack', id, ok: true, result, ...g });
		}
	} catch (e) {
		console.warn('sim relay', e);
	}
}

/**
 * agent side: ask the host to run control_simulation. Resolves the tool's result as the host saw it
 * (a refusal becomes the tool's own `{error}`).
 * @param {string} host @param {string} action @returns {Promise<any>}
 */
export function requestHostSim(host, action) {
	const id = 's' + Date.now().toString(36) + '-' + ++seq;
	const l = callerListing();
	/** @type {any} */
	const msg = { type: 'agentsimreq', id, action: String(action ?? '') };
	if (l) msg.listing = { profile: l.profile, tools: [...l.tools] };
	const answer = sendTo(host, msg) ? waitFor(id, SIM_ACK_TIMEOUT_MS) : Promise.resolve(refusal('the host is not connected'));
	return answer.then((r) => (r && r.ok === false ? { error: r.error } : r));
}

/**
 * THE ENTRY: dispatch one relay message (peerHandler, lazily). Never throws.
 * @param {string} from @param {any} data
 */
export function handleHostRelay(from, data) {
	return data.type === 'agentsimreq' || data.type === 'agentsimack' ? handleSimRelay(from, data) : handleMeshRelay(from, data);
}
