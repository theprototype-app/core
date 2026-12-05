// Roadmap 55 A6 — generate_mesh FOR AN AGENT, ON THE HOST'S PROVIDER. An agent page has no keys and
// must never be handed any; the person hosting the session may have a mesh provider set up. This
// relays the call: the agent asks, the HOST runs its own mesh job (the same job card a person sees,
// with its Cancel), and the finished model arrives through the ordinary import + replication path.
//
// Three messages, all small, all lazy — peerHandler loads this module only when one arrives, so a
// session with no agent never fetches it:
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

/** longest prompt the host will run */
export const MAX_PROMPT = 500;
/** how long an agent waits for the host's answer (ms) */
export const ACK_TIMEOUT_MS = 20000;
/** how long a request waits for the host's Allow (ms): the card is up this long */
export const ALLOW_WAIT_MS = 120000;

/** peerId -> what that peer last said about its provider @type {import('svelte/store').Writable<Record<string, boolean>>} */
export const peerMeshReady = writable({});

/** requests this page is waiting on: id -> resolve @type {Map<string, (r: any) => void>} */
const pending = new Map();
/** their timers, so a `waiting` answer can give the host's card its time @type {Map<string, ReturnType<typeof setTimeout>>} */
const timers = new Map();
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
		conn.send(msg);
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
 * Dispatch one relay message (peerHandler, lazily). Never throws.
 * @param {string} from @param {any} data
 */
export async function handleMeshRelay(from, data) {
	note('in ' + data.type + ' from ' + from + (data.id ? ' id ' + data.id : ''));
	try {
		if (data.type === 'meshgenask') {
			sendTo(from, { type: 'meshgenstate', ready: meshGenReady() });
			// an agent is here: warm the sim relay (its control_simulation runs on this page)
			import('./simRelay.js').catch(() => {});
		} else if (data.type === 'meshgenstate') {
			peerMeshReady.update((m) => ({ ...m, [from]: data.ready === true }));
		} else if (data.type === 'meshgenack') {
			const key = String(data.id);
			const done = pending.get(key);
			if (!done) return;
			// the host put up its Allow card: wait for that answer instead of the short ack timeout
			if (data.waiting === true && data.ok !== true) {
				clearTimeout(timers.get(key));
				timers.set(key, setTimeout(() => settle(key, { ok: false, error: 'the host did not answer the Allow card' }), ALLOW_WAIT_MS + 5000));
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
	if (!sendTo(host, msg))
		return Promise.resolve({ ok: false, error: 'the host is not connected' });
	return new Promise((resolve) => {
		pending.set(id, resolve);
		timers.set(id, setTimeout(() => settle(id, { ok: false, error: 'the host did not answer (an older app version, or the link dropped)' }), ACK_TIMEOUT_MS));
	});
}

/** resolve one waiting request once @param {string} id @param {{ok: boolean, error?: string}} r */
function settle(id, r) {
	const done = pending.get(id);
	clearTimeout(timers.get(id));
	timers.delete(id);
	if (!done) return;
	pending.delete(id);
	done(r);
}
