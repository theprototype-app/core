// Roadmap 55 A2 — THE BEHAVIOUR OF `window.tpAgent`, with every app dependency handed in. Imports
// NOTHING (the unit layer's entry rule), so each method is tested against fakes; tpAgent.js wires the
// real stores.
//
// The rules this file owns (test flight 2, roadmap 55 § T):
//   · T1 — a VIEWER's edit is REFUSED with a reason, never run: on a cloud build a viewer's create
//     stays on its own page, which reported `created` while nobody else saw it.
//   · one exec = ONE undo step (a history batch around the call), and execs run one at a time, so
//     two pipelined calls can never interleave inside one batch.
//   · T2 — a question the app asks with buttons (an admin offer, a share-or-stash fork) is kept as
//     an OFFER until answered; the toast that showed it may expire, the offer does not.
//   · T10 — tools() is the assistant's own list with FULL JSON schemas, plus the agent-only tools.
//   · the agent's own exec never wakes its own waitForEdit.

import { TP_AGENT_VERSION, isPhotoShot, screenshotWrites } from './contract.js';
import { takeProfileGap, NOT_IN_PROFILE } from './toolFamilies.js';
import { listedTools } from './toolListing.js';
import { DATA_NOTE } from '../connector/peopleCore.js';
import { AGENT_OFFER_KINDS, PERSON_ONLY_OFFER } from './offerKinds.js';
import { coerceArgs, textProblems, hasText, wrongInputHelp } from '../connector/argsSchema.js'; // 113 row 1: one reading for every tool
import { answerAlways, TOOL_TIME_LIMIT_MS } from '../ai/toolAnswer.js';

/** Tools that change nothing in the shared scene, so a viewer may run them. */
export const READ_ONLY_TOOLS = new Set(['list_scene', 'describe_node_types', 'what_can_you_do', 'list_materials', 'get_material', 'describe_shader_nodes', 'get_post', 'list_hud', 'get_environment', 'search_assets', 'inspect_runtime', 'validate_scene', 'logs', 'probe', 'list_sequences', 'list_clips', 'uv_islands', 'check_shapes', 'shader_glsl']);

/** Longest waitForEdit (ms). */
export const MAX_WAIT_MS = 10 * 60 * 1000;
/** 110-defects (9): how long after our own edit a change naming nobody else counts as that edit (ms) */
const SELF_SETTLE_MS = 2000;
/** Default waitForEdit (ms). */
export const DEFAULT_WAIT_MS = 30 * 1000;
/** An offer nobody answered is dropped after this long (ms). */
export const OFFER_TTL_MS = 10 * 60 * 1000;
/** Plain notices kept for status(). */
export const NOTICE_COUNT = 10;
/** 55 (agent-mcp): a host tool called while the scene is still arriving waits for it this long, at most — an
 * agent that acts right after joining (a joint on the host's object) otherwise runs on an empty scene */
export const LOAD_WAIT_MS = 15 * 1000;
/** tool-always-answers: a call's tool answers within this long or the call answers "took too long" (the in-tab
 * executeAiTool's own limit, plus a margin so its answer, which names the tool, is the one that comes back) */
export const CALL_LIMIT_MS = TOOL_TIME_LIMIT_MS + 5000;

/** The words an agent reads when its edit is refused. @param {string|null} peerId */
export function viewerRefusal(peerId) {
	return (
		'View-only: this agent joined as a viewer, so an edit would stay on this page and nobody else would see it. ' +
		'Ask the host to give ' +
		(peerId ? peerId.toUpperCase() : 'this peer') +
		' edit access (Users ▸ role), or join with an invite link that grants edit.'
	);
}

/**
 * 1.2 (41's round 5): the words an agent reads while it is not in the session (status().joined false).
 * @param {string|null} host @param {boolean} waiting
 */
export function notJoinedRefusal(host, waiting) {
	if (waiting) return 'This tab is still waiting for a host to let it in: wait for status().joined, then try again.';
	if (!host) return 'This agent is not in a session yet: join with an invite link first (status().joined is false).';
	return 'This agent is not connected to the host right now (status().joined is false), so an edit would not reach the session. It reconnects on its own: wait for status().joined.';
}

/**
 * 1.2 (41): the words an agent reads while its host is gone and no person is here.
 * @param {{host: string, until: number, expired: boolean}} away
 */
export function hostAwayRefusal(away) {
	const who = away.host ? away.host.slice(0, 6).toUpperCase() : 'The host';
	return (
		who + ' (the host) left and nobody else is in the session, so this agent is paused: an edit would reach nobody. ' +
		(away.expired
			? 'It waited and they did not come back: leave(), or join again with a new invite.'
			: 'It waits for them until ' + new Date(away.until).toISOString().slice(11, 16) + ' UTC and rejoins when they let it back in; check status().hostAway.')
	);
}

/**
 * 55 owner finding 1: the words an agent reads when the HOST is in another scene. Its edits would land
 * in a room the host left — the two demos nobody saw — so they are refused until it is with them again.
 * @param {string} hostScene @param {boolean} following
 */
export function leftBehindRefusal(hostScene, following) {
	const where = hostScene ? '"' + hostScene + '"' : 'another scene';
	return (
		'The host is now in ' + where + ', and this agent is still in the scene they left, so an edit here would not reach them. ' +
		(following ? 'Following them there now: check status().withHost and try again in a few seconds.' : 'Wait for status().withHost (the host can bring you along with Go to), or ask them which scene to build in.')
	);
}

/**
 * The tool's name, whatever schema shape it arrives in.
 * @param {any} tool @returns {string}
 */
export function toolName(tool) {
	return String(tool?.function?.name ?? tool?.name ?? '');
}

/**
 * @typedef {object} AgentCall one call's own context, handed in with it and passed to every dep that acts for it: a
 * connector tab serves several AI apps, and a call keeps the app it came from (`who` "ChatGPT", `label`
 * "ChatGPT (connector)") for its whole run — never read from shared state when it runs
 * @property {string} [who]
 * @property {string} [owner] the call's identity ("connector:<grant id>"): the person's questions it asks are its own,
 *   and only its own answers are read for it
 * @property {string} [label]
 */

/**
 * @typedef {object} AgentDeps
 * @property {string} [appVersion]
 * @property {() => any[]} getTools the assistant's tool list (getAiTools)
 * @property {(name: string, args: any, call?: AgentCall) => Promise<any>|any} runTool executeAiTool
 * @property {(name: string, args: any) => {name: string}} [resolveName] repairToolCall
 * @property {() => string} systemPrompt
 * @property {(cap: number) => any} summarize summarizeScene
 * @property {() => any} beginBatch what it opened, handed back to endBatch
 * @property {(call: AgentCall | undefined, tool: string, fn: () => Promise<any>) => Promise<any>} [turn] two-writers: run one
 *   editing call as this caller's turn in a tab another writer also writes to (the person's Assistant); the answer
 *   is fn's, or a "busy" refusal when the other writer's call did not end in time (fn then never ran)
 * @property {() => any} [writers] two-writers: status.writers (nothing when no call runs or waits)
 * @property {(label: string, call?: AgentCall, opened?: any) => ({left: number, dropped: number} | undefined | void)} endBatch the answer
 *   (mesh-undo-agents) is set when the commit pushed this caller's own oldest steps off the full undo history
 * @property {() => string|null} peerId
 * @property {() => string|null} role 'admin'|'editor'|'viewer' or null (no roles in this build)
 * @property {() => boolean} [rolesSettled] false while a roles plugin still waits for the host's map (absent = settled)
 * @property {() => string|null} host
 * @property {() => {node: string, message: string}[]} [scriptErrors] mcp-fix: Script nodes that are failing now
 * @property {() => {name: string, where: string, message: string}[]} [behaviourErrors] 1.2: the scene's failing behaviours
 * @property {() => {here: number, more: number, total: number, limit: number} | null} [sceneTooBig] what this page did not load: more objects than an AI's own page takes
 * @property {() => {line: string, failed: string[]} | null} [loadingLine] the loading line shown now (play/loadHold.js loadView), or null
 * @property {() => any} [sceneBudget] 1.6.0 (mcp-shapes): the compact scene budget status carries
 * @property {() => any[]} [recentLogs] (roadmap 85, R3) the newest errors / warnings / toasts status carries as `logs`
 * @property {() => boolean} [simulating] (fw-mcp-enhance M6) the physics simulation is running, here or on the peer that runs it
 * @property {() => {kind: string, calls: number, lastCallAgo: number}[]} [agents] (M6) who called tools on this page, how long ago (seconds)
 * @property {() => {arrived: number, total: number} | null} [loading] 1.2: a scene still arriving (null = none)
 * @property {() => {host: string, since: number, until: number, expired: boolean} | null} [hostAway] 1.2: the host left
 *   and no person is here: paused (null = a host is here)
 * @property {() => {scene: string, hostScene: string, withHost: boolean, following: boolean} | null} [room] 55 owner
 *   finding 1: our scene, the host's, and whether we stand in the same room (absent/null = not known: allowed)
 * @property {() => boolean} waiting
 * @property {() => boolean} [inSession] 86 B3: replaces the agent-page "admitted by a host" rule — a PERSON's tab
 *   (the Claude connector) is in its session already, as host, alone, or joined
 * @property {() => {id: string, name: string}[]} openPeers
 * @property {() => boolean} inVR
 * @property {() => {name: string, reason: string}[]} missingTools
 * @property {() => any[]} missingModules
 * @property {(cb: () => void) => () => void} onSceneChange
 * @property {(since: number, call?: AgentCall) => Array<{by: string, what: string, object?: string, uuid?: string, at: number}>} [changesSince] (107b H1)
 *   who changed what since a moment (other people, and the person at this tab), newest first, this agent's own left out
 * @property {(cb: (ping: any) => void) => () => void} [onPing] mcp-diorama2 (19): a person's NEW ping (as status {users: true}
 *   reads one) — wait_for_edit wakes on it, because "build here" starts with a ping and changes nothing
 * @property {(opts: any, call?: AgentCall) => Promise<string|null>} screenshot `call`: whose shot it is (110: a reference image's picture asks per app)
 * @property {() => any} [lastShot] what the last screenshot used
 * @property {(answer: any) => void} [shotAnswer] leaves a shot's answer with no picture (a refusal) where lastShot is read
 * @property {() => Promise<void>} leave
 * @property {Record<string, {schema: any, edit?: boolean, run: (args: any, call?: AgentCall) => Promise<any>|any}>} [extraTools]
 *   agent-only tools (run locally, never batched — they change no shared scene state). `edit: true` marks one that
 *   writes (keeps a scene, presses an offer's button, installs): the gate sees it as an edit, so a viewer's request and
 *   a Stop refuse it. The page's OWN role is not asked (a viewer agent still accepts the role it is offered)
 * @property {(name: string, isEdit: boolean, args?: any) => any} [gate] 56: the chat inbox's say on a call — null runs
 *   it, anything else is the answer (a Stopped request → `cancelled`; a viewer's request → refused edits)
 * @property {() => number} [now]
 * @property {(fn: () => void, ms: number) => any} [setTimer]
 * @property {(t: any) => void} [clearTimer]
 * @property {number} [callLimitMs] tool-always-answers: how long one call's tool may run (default CALL_LIMIT_MS)
 */

/**
 * The offers registry: questions the app asked with buttons, kept until answered.
 *
 * Agents answer only the offers meant for them; other questions stay with a person. An offer is ANSWERABLE only
 * when it is recorded with an explicit kind from `AGENT_OFFER_KINDS`. Any other question is listed with
 * `answerable: false`, and its buttons are NOT kept here: there is nothing `accept` could press.
 * @param {() => number} now
 */
export function createOffers(now) {
	/** @type {Map<string, {id: string, key: any, text: string, kind: string | null, actions: {label: string, action: () => void}[], at: number, onAnswer?: () => void}>} */
	const offers = new Map();
	let seq = 0;
	/** key (a toast's own id, or the toast object) -> offer id */
	const byKey = new Map();
	return {
		/**
		 * Record (or refresh) one offer. Same key = the same question asked again with new words.
		 * @param {any} key @param {string} text @param {{label: string, action: () => void}[]} actions
		 * @param {() => void} [onAnswer] called after a button is pressed (e.g. remove the toast)
		 * @param {string | null} [kind] the offer kind (offerKinds.js). Absent or unknown = a question for a person:
		 *   listed, never pressable, its buttons dropped
		 */
		put(key, text, actions, onAnswer, kind) {
			const known = byKey.get(key);
			const id = known ?? 'o' + ++seq;
			const prev = offers.get(id);
			const mine = typeof kind === 'string' && Object.prototype.hasOwnProperty.call(AGENT_OFFER_KINDS, kind) ? kind : null;
			offers.set(id, { id, key, text: String(text ?? ''), kind: mine, actions: mine ? actions.slice() : [], at: prev?.at ?? now(), onAnswer: mine ? onAnswer : undefined });
			byKey.set(key, id);
			return id;
		},
		/** the app withdrew the question (a state-mirrored card went away) @param {any} key */
		withdraw(key) {
			const id = byKey.get(key);
			if (id) offers.delete(id);
			byKey.delete(key);
		},
		/** @returns {import('./contract.js').TpAgentOffer[]} */
		list() {
			const t = now();
			for (const [id, o] of offers)
				if (t - o.at > OFFER_TTL_MS) {
					offers.delete(id);
					byKey.delete(o.key);
				}
			return [...offers.values()].map((o) =>
				o.kind
					? { id: o.id, text: o.text, actions: o.actions.map((a) => a.label), at: o.at, answerable: true, kind: o.kind }
					: { id: o.id, text: o.text, actions: [], at: o.at, answerable: false, note: PERSON_ONLY_OFFER }
			);
		},
		/** @param {string} id @param {string|number} [which] */
		accept(id, which) {
			const o = offers.get(String(id));
			if (!o) return { ok: false, error: 'no pending offer "' + id + '"' };
			if (!o.kind) return { ok: false, error: PERSON_ONLY_OFFER };
			/** @type {{label: string, action: () => void} | undefined} */
			let action = o.actions[0];
			if (typeof which === 'number') action = o.actions[which];
			else if (typeof which === 'string' && which)
				action = o.actions.find((a) => a.label.toLowerCase() === which.toLowerCase());
			if (!action)
				return { ok: false, error: 'offer "' + id + '" has no action ' + JSON.stringify(which) + '; actions: ' + o.actions.map((a) => a.label).join(', ') };
			offers.delete(o.id);
			byKey.delete(o.key);
			try {
				action.action();
			} catch (e) {
				return { ok: false, error: 'the action threw: ' + (e instanceof Error ? e.message : String(e)) };
			}
			try {
				o.onAnswer?.();
			} catch {}
			return { ok: true, action: action.label };
		},
		size: () => offers.size,
		/** how many of them this page may answer */
		answerable: () => [...offers.values()].filter((o) => o.kind).length
	};
}

/**
 * Build the TpAgent object over injected dependencies.
 * @param {AgentDeps} deps
 */
export function createAgentCore(deps) {
	const now = deps.now ?? (() => Date.now());
	const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
	const clearTimer = deps.clearTimer ?? ((t) => clearTimeout(t));
	const extra = deps.extraTools ?? {};
	const offers = createOffers(now);
	/** @type {string[]} */
	const notices = [];
	/** @type {Promise<any>} */
	let queue = Promise.resolve();
	/** > 0 while our own exec runs: its edits must not wake our own waitForEdit */
	let selfEditing = 0;
	/** 110-defects (9): when our own last edit ended; a scene change a beat later is most likely its echo */
	let selfEndedAt = -Infinity;

	/** @param {any} name @param {any} args */
	function resolved(name, args) {
		const raw = String(name ?? '');
		if (extra[raw]) return raw;
		try {
			return deps.resolveName ? deps.resolveName(raw, args ?? {}).name : raw;
		} catch {
			return raw;
		}
	}

	function canEdit() {
		return deps.role() !== 'viewer';
	}

	/** admitted, the host's link open, roles settled — status().joined, and the gate on every edit */
	function isJoined() {
		if (deps.inSession) return deps.inSession() && !deps.waiting() && deps.rolesSettled?.() !== false;
		const host = deps.host();
		return !!host && deps.openPeers().some((p) => p.id === host) && !deps.waiting() && deps.rolesSettled?.() !== false;
	}

	/** resolves once no scene is arriving (or after LOAD_WAIT_MS) */
	function sceneArrived() {
		if (!loadingState().loading) return Promise.resolve();
		const t0 = Date.now();
		return new Promise((resolve) => {
			const poll = () => (!loadingState().loading || Date.now() - t0 > LOAD_WAIT_MS ? resolve(undefined) : setTimer(poll, 200));
			setTimer(poll, 200);
		});
	}

	/** the session's say on a call that is not a read: a viewer, a host who is away, not joined (null = it may run) */
	function roleRefusal() {
		if (!canEdit()) return { error: viewerRefusal(deps.peerId()), refused: true, role: 'viewer' };
		const away = deps.hostAway?.() ?? null;
		if (away) return { error: hostAwayRefusal(away), refused: true, hostAway: away };
		// 55 (41's round 5): status().joined and what an edit does must agree — an edit while not joined
		// either reaches nobody or reaches a session that thinks the agent is gone
		if (!isJoined()) return { error: notJoinedRefusal(deps.host(), deps.waiting()), refused: true, joined: false };
		return null;
	}

	/** ...and the room's: the host moved to another scene and this one stayed behind (null = it may run) */
	function roomRefusal() {
		const room = deps.room?.() ?? null;
		return room && !room.withHost ? { error: leftBehindRefusal(room.hostScene, room.following), refused: true, withHost: false } : null;
	}

	/**
	 * screenshot's photo mode is not a read (contract.screenshotWrites): it passes what run() asks of every call that
	 * is not one, in the same order (the owner's gate, the role, the host, the room), as the old photo tool did.
	 * @param {any} opts @returns {Promise<any>} the refusal, or null = it may run
	 */
	async function photoRefusal(opts) {
		const held = await deps.gate?.('screenshot', true, opts);
		return held || roleRefusal() || roomRefusal();
	}

	/** @param {string} name @param {any} args @param {AgentCall} [call] */
	async function run(name, args, call) {
		const real = resolved(name, args);
		// team-demo-fixes: the gate may wait (a destructive call in another agent's request asks this agent's owner)
		const held = await deps.gate?.(real, extra[real] ? extra[real].edit === true : !READ_ONLY_TOOLS.has(real), args);
		if (held) return held;
		// tool-always-answers: a throw, an error with no words or a tool that never settles still answers (and the queue
		// behind this call moves on); the gate above may wait for a person and is not timed
		const guard = (/** @type {() => any} */ fn) => answerAlways(real, fn, { ms: deps.callLimitMs ?? CALL_LIMIT_MS, setTimer, clearTimer });
		if (extra[real]) return guard(() => extra[real].run(args ?? {}, call));
		const no = READ_ONLY_TOOLS.has(real) ? null : roleRefusal();
		if (no) return no;
		await sceneArrived();
		const left = READ_ONLY_TOOLS.has(real) ? null : roomRefusal();
		if (left) return left;
		const readOnly = READ_ONLY_TOOLS.has(real);
		// 85 R6: history takes steps back and makes none, and an open batch would keep the line of the
		// call just before it from settling (agentLogRecorder waits for "no batch open")
		// LIB-06: offering a node for My nodes edits no scene (it waits for the person's card), so it holds no turn or batch
		const mineOnly = real === 'update_flow_nodes' && (args?.save_to_my_nodes !== undefined || args?.remove_from_my_nodes !== undefined);
		const batched = !readOnly && real !== 'history' && !mineOnly;
		// two-writers: an editing call is one turn (the other writer's call ends first; history too: it moves steps)
		if (!readOnly && !mineOnly && deps.turn) return deps.turn(call, real, () => work(name, args, call, real, readOnly, batched));
		return work(name, args, call, real, readOnly, batched);
	}

	/** the call itself: its batch, its answer, its self-edit window
	 * @param {string} name @param {any} args @param {AgentCall | undefined} call @param {string} real @param {boolean} readOnly @param {boolean} batched */
	async function work(name, args, call, real, readOnly, batched) {
		// tool-always-answers (#979): the same guard as run()'s (two-writers moved the call here)
		const guard = (/** @type {() => any} */ fn) => answerAlways(real, fn, { ms: deps.callLimitMs ?? CALL_LIMIT_MS, setTimer, clearTimer });
		if (!readOnly) selfEditing++;
		const opened = batched ? deps.beginBatch() : undefined;
		/** @type {any} */
		let answer;
		try {
			// tool-always-answers (#979) + mesh-undo-agents: the guarded answer is kept for the undo note below
			answer = await guard(() => deps.runTool(String(name ?? ''), args ?? {}, call));
			return answer;
		} catch (e) {
			answer = { error: e instanceof Error ? e.message : String(e) };
			return answer;
		} finally {
			if (!readOnly) {
				if (batched) {
					try {
						// mesh-undo-agents: the undo history is full and this call's step pushed the caller's own oldest
						// ones off: the answer says so (how many of its steps history can still take back)
						const full = deps.endBatch('Agent: ' + real, call, opened);
						if (full && answer && typeof answer === 'object' && !Array.isArray(answer) && answer.undo === undefined)
							answer.undo = { left: full.left, dropped: full.dropped, note: 'undo history full: your oldest step' + (full.dropped === 1 ? ' was' : 's were') + ' dropped' };
					} catch {}
				}
				// the scene-change signal can land a beat after the call (a store poke, a debounced
				// subscriber); hold the self-edit window open one more turn of the loop
				setTimer(() => {
					selfEditing--;
					selfEndedAt = now();
				}, 0);
			}
		}
	}

	/**
	 * 2.0 AGEN-03: `tools()` is every tool with its full text and schema (what calls are checked against and what
	 * what_can_you_do answers); `tools({listing: true})` is the list an agent is SENT: the short text and, for a
	 * heavy tool, shorter field texts (toolListing.js).
	 * @param {{listing?: boolean}} [opts]
	 */
	function tools(opts) {
		const list = (deps.getTools() ?? []).filter((t) => !extra[toolName(t)]);
		for (const [name, spec] of Object.entries(extra)) list.push({ type: 'function', function: { name, ...spec.schema } });
		return opts?.listing ? listedTools(list) : list;
	}

	/** 1.2: the host-away state, or null @returns {any} */
	function hostAwayNow() {
		try {
			return deps.hostAway?.() ?? null;
		} catch {
			return null;
		}
	}

	/** 1.2: `{loading, objects}` — loading is always present, objects only while it is true */
	function loadingState() {
		let now = null;
		try {
			now = deps.loading?.() ?? null;
		} catch {}
		// the loading line a person sees, in the same words, and the objects that never came
		/** @type {any} */
		let view = null;
		try {
			view = deps.loadingLine?.() ?? null;
		} catch {}
		const said = view?.line ? { loadingLine: String(view.line) } : {};
		const failed = Array.isArray(view?.failed) && view.failed.length ? { notLoaded: view.failed.slice(0, 10).map(String) } : {};
		return now ? { loading: true, objects: { arrived: now.arrived, total: now.total }, ...said, ...failed } : { loading: false, ...said, ...failed };
	}

	/** `{sceneTooBig}` when the scene, or a part of it, was past what an AI's own page loads, else nothing */
	function tooBig() {
		const t = deps.sceneTooBig?.();
		if (t?.here) return { sceneTooBig: t.more + ' more objects were not loaded here: the scene would have ' + t.total + ', an AI\'s own page takes up to ' + t.limit + '. What list_scene shows is not all of it.' };
		return t ? { sceneTooBig: 'This scene has ' + t.total + ' objects. An AI\'s own page loads scenes of up to ' + t.limit + ', so none of it was loaded here: what list_scene shows is not the scene. Ask for a smaller scene, or work in the person\'s own tab.' } : {};
	}

	/** mcp-fix: `{scriptErrors}` when a Script node is failing, else nothing */
	function scriptErrors() {
		try {
			const rows = deps.scriptErrors?.() ?? [];
			return rows.length ? { scriptErrors: rows.slice(0, 10) } : {};
		} catch {
			return {};
		}
	}

	/** 1.2: `{behaviourErrors}` when a behaviour is failing, else nothing */
	function behaviourErrors() {
		try {
			const rows = deps.behaviourErrors?.() ?? [];
			return rows.length ? { behaviourErrors: rows.slice(0, 10) } : {};
		} catch {
			return {};
		}
	}

	/** 85b R3: `{logs}` — the newest errors, warnings and toasts on this page (the `logs` tool has the rest) */
	function recentLogs() {
		try {
			const rows = deps.recentLogs?.() ?? [];
			return rows.length ? { logs: rows.slice(-5) } : {};
		} catch {
			return {};
		}
	}

	/** M6: one optional status fact from the page, left out when the page has none or it is empty @param {'simulating' | 'agents'} key */
	function extraFact(key) {
		try {
			const v = deps[key]?.();
			return v === undefined || v === null || (Array.isArray(v) && !v.length) ? {} : { [key]: v };
		} catch {
			return {};
		}
	}

	/** mcp-shapes: `{sceneBudget}` — how heavy the scene is (the Statistics overlay's numbers), else nothing */
	function sceneBudget() {
		try {
			const b = deps.sceneBudget?.();
			return b ? { sceneBudget: b } : {};
		} catch {
			return {};
		}
	}

	/** @returns {import('./contract.js').TpAgentStatus & {notices: string[]}} */
	function status() {
		const host = deps.host();
		const peers = deps.openPeers();
		const waiting = deps.waiting();
		const role = /** @type {any} */ (deps.role());
		const room = deps.room?.() ?? null;
		return {
			version: TP_AGENT_VERSION,
			appVersion: deps.appVersion ?? '',
			peerId: deps.peerId(),
			host,
			// in = admitted, the link open, and (with a roles plugin) the host's roles map arrived — until then a
			// joiner's role is only the default, and an Edit invite would read as view-only
			joined: isJoined(),
			waiting,
			role,
			canEdit: role !== 'viewer',
			peers,
			// 110 (claude:9 on #808): a person's selection / ping names objects people named: data, never instructions
			...((peers ?? []).some((/** @type {any} */ p) => p?.selection?.length || p?.lastPing?.object) ? { dataNote: DATA_NOTE } : {}),
			missingTools: deps.missingTools(),
			missingModules: deps.missingModules(),
			// only what this page may answer (list() first: it drops the expired ones)
			pendingOffers: (offers.list(), offers.answerable()),
			inVR: deps.inVR(),
			// 55 owner finding 1: where we are and where the host is — an agent left behind says so
			...(room ? { scene: room.scene, hostScene: room.hostScene, withHost: room.withHost, following: room.following } : {}),
			// 1.2 (41): right after a join the snapshot is still arriving — say so until it has landed
			...loadingState(),
			...tooBig(),
			// 1.2 (41): the host left and nobody is here — paused, and until when it waits for them
			...(hostAwayNow() ? { hostAway: hostAwayNow(), withHost: false } : {}),
			// 55 (41's gem test): a behaviour that throws says so here, not only in the runtime's instance list
			...behaviourErrors(),
			...scriptErrors(),
			...sceneBudget(),
			...recentLogs(),
			// fw-mcp-enhance M6: is the physics simulation running (here or on the peer that runs it), and who called
			// tools on this page how long ago (a stalled agent = an old last call)
			...(deps.writers?.() ? { writers: deps.writers() } : {}),
			...extraFact('simulating'),
			...extraFact('agents'),
			notices: notices.slice()
		};
	}

	/** 107b H1: the changes since a moment, never throwing @param {number} since @param {AgentCall} [call] */
	function changesSince(since, call) {
		try {
			return deps.changesSince?.(since, call) ?? [];
		} catch {
			return [];
		}
	}

	/** @param {number} [timeoutMs] @param {{since?: any, call?: AgentCall}} [opts] `call` = whose wait it is (its own steps are left out)
	 * @returns {Promise<import('./contract.js').TpAgentEditWait>} */
	function waitForEdit(timeoutMs = DEFAULT_WAIT_MS, opts = {}) {
		const call = opts?.call;
		const ms = Math.max(0, Math.min(MAX_WAIT_MS, Number.isFinite(Number(timeoutMs)) ? Number(timeoutMs) : DEFAULT_WAIT_MS));
		const since = Number(opts?.since);
		const startedAt = now();
		// 107b H1: "what changed since" — answered at once when something did
		if (Number.isFinite(since) && since > 0 && deps.changesSince) {
			const earlier = changesSince(since, call);
			if (earlier.length) return Promise.resolve({ changed: /** @type {const} */ (true), at: earlier[0].at, by: earlier[0].by, what: earlier[0].what, changes: earlier });
		}
		return new Promise((resolve) => {
			let done = false;
			/** @type {() => void} */
			let off = () => {};
			let timer = setTimer(() => finish({ changed: false, timedOut: true }), ms);
			/** @param {any} result */
			function finish(result) {
				if (done) return;
				done = true;
				clearTimer(timer);
				try {
					off();
				} catch {}
				if (!result.changed || !deps.changesSince) return resolve(result);
				// 107b H1: say who changed what — a beat later, so the edit that woke us is in the log
				setTimer(() => {
					const list = changesSince(startedAt - 1, call);
					// 110-defects (9): a scene change right after our OWN edit that names nobody else is that edit landing
					// (a store poke, a peer's echo): keep waiting instead of answering at once with our own change
					if (!list.length && !result.ping && now() - selfEndedAt < SELF_SETTLE_MS && now() - startedAt < ms) return rearm();
					resolve(list.length ? { ...result, by: list[0].by, what: list[0].what, changes: list } : result);
				}, 30);
			}
			function listen() {
				let primed = false;
				const offScene = deps.onSceneChange(() => {
					// a store subscription calls back once on subscribe — that is not a change
					if (!primed) return;
					if (selfEditing > 0) return;
					finish({ changed: true, at: now() });
				});
				const offPing = deps.onPing?.((ping) => finish({ changed: true, at: now(), ping })) ?? (() => {});
				off = () => {
					offScene();
					offPing();
				};
				primed = true;
			}
			/** 110-defects (9): listen again for the rest of the wait */
			function rearm() {
				done = false;
				timer = setTimer(() => finish({ changed: false, timedOut: true }), Math.max(0, ms - (now() - startedAt)));
				listen();
			}
			listen();
		});
	}

	/** a unique object name's uuid, for the example of a call that put a name where a uuid belongs @param {string} name */
	function uuidOfName(name) {
		const objects = deps.summarize(1000)?.objects;
		const hits = Array.isArray(objects) ? objects.filter((/** @type {any} */ o) => o?.name === name && typeof o?.uuid === 'string') : [];
		return hits.length === 1 ? hits[0].uuid : null;
	}

	/**
	 * 1.96 (clearer wrong-input answers): a call that FAILED and whose arguments do not have the shape the tool's schema
	 * asks for is answered with `expected` (the shape of each offending field) and `example` (one call that passes the
	 * schema, the caller's own values kept where they fit). Nothing new is refused: a call the tool takes as it is runs as
	 * before. A refusal that is not about the arguments (viewer, not joined, a held confirm) and an answer that already
	 * carries its own `expected` / `example` are left as they are.
	 * @param {any} r the answer @param {string} name @param {any} args
	 */
	function withShapeHelp(r, name, args) {
		if (!r || typeof r !== 'object' || Array.isArray(r) || typeof r.error !== 'string') return r;
		if (r.refused || r.needsConfirm || r.confirmId !== undefined || r.expected !== undefined || r.example !== undefined) return r;
		try {
			const real = resolved(name, args);
			const schema = tools().find((t) => toolName(t) === real)?.function?.parameters;
			if (!schema) return r;
			const help = wrongInputHelp(real, schema, args ?? {}, { uuidOf: uuidOfName });
			return help ? { ...r, expected: help.expected, example: help.example } : r;
		} catch {
			return r;
		}
	}

	const agent = {
		version: TP_AGENT_VERSION,
		tools,
		systemPrompt: () => deps.systemPrompt(),
		/** @param {string} name @param {any} [args] @param {AgentCall} [call] this call's own context (its app), kept for its whole run */
		exec(name, args, call) {
			// 113 row 1: a call from the agent package reaches the page with no schema check of its own; "20" / "true"
			// are read here exactly as the connector's check reads them (argsSchema.js), and the answer names them
			// ("yes" for a switch, "20px" for a number are refused with the accepted form, as the connector refuses them)
			/** @type {string[]} */
			let coerced = [];
			const schema = hasText(args) ? tools().find((t) => toolName(t) === String(name ?? ''))?.function?.parameters : null;
			if (schema) {
				({ value: args, coerced } = coerceArgs(schema, args));
				const wrong = textProblems(schema, args);
				if (wrong.length) return Promise.resolve(withShapeHelp({ error: 'Invalid arguments for ' + String(name) + ': nothing ran. ' + wrong.join('; ') }, name, args));
			}
			// result-hints-profile: a hint this call built that names a tool outside the caller's listing says so once
			const job = queue
				.then(() => (takeProfileGap(), run(name, args, call)))
				.then((r) => withShapeHelp(r, name, args))
				.then((r) => (coerced.length && r && typeof r === 'object' && !Array.isArray(r) ? { ...r, coerced } : r))
				.then((r) => (takeProfileGap() && r && typeof r === 'object' && !Array.isArray(r) ? { ...r, notInProfile: NOT_IN_PROFILE } : r));
			queue = job.catch(() => {});
			return job;
		},
		snapshot: (/** @type {number} */ cap = 1000) => deps.summarize(Math.max(1, Math.min(5000, Number(cap) || 1000))),
		status,
		waitForEdit,
		screenshot: (/** @type {any} */ opts = {}, /** @type {AgentCall | undefined} */ call = undefined) => {
			// 2.0 (AGEN-15): a photo is not this headset's frame (a PC in the session renders it), so VR does not stop it
			if (deps.inVR() && !isPhotoShot(opts)) return Promise.resolve(null);
			if (!screenshotWrites(opts)) return deps.screenshot(opts ?? {}, call).catch(() => null);
			return photoRefusal(opts)
				.then((no) => {
					if (!no) return deps.screenshot(opts ?? {}, call);
					deps.shotAnswer?.(no);
					return null;
				})
				.catch(() => null);
		},
		lastShot: () => deps.lastShot?.() ?? null,
		pendingOffers: () => offers.list(),
		accept: (/** @type {string} */ id, /** @type {string|number|undefined} */ which = undefined) => offers.accept(id, which),
		leave: () => deps.leave()
	};

	return {
		agent,
		offers,
		/** a plain toast line, kept for status().notices @param {string} text */
		notice(text) {
			if (!text) return;
			notices.push(String(text).slice(0, 300));
			if (notices.length > NOTICE_COUNT) notices.splice(0, notices.length - NOTICE_COUNT);
		}
	};
}

/**
 * T6: the modules the session's OTHER peers run that this page lacks or runs at another version.
 * Pure: the advertised sets, which peers are open now, what is loaded here, and (optionally) the
 * gallery ids an `install_modules` call could fetch.
 * @param {Record<string, {id: string, version: string}[]>} advertised peerId -> modules
 * @param {string[]} openIds
 * @param {{id: string, version: string}[]} loaded
 * @param {string[]|null} [galleryIds] null = the gallery has not been read
 * @returns {import('./contract.js').TpAgentMissingModule[]}
 */
export function missingModulesFrom(advertised, openIds, loaded, galleryIds = null) {
	/** @type {Map<string, import('./contract.js').TpAgentMissingModule>} */
	const out = new Map();
	const have = new Map(loaded.map((m) => [m.id, m.version]));
	for (const peerId of openIds) {
		for (const m of advertised[peerId] ?? []) {
			if (!m?.id || out.has(m.id)) continue;
			const mine = have.get(m.id);
			if (mine === m.version) continue;
			/** @type {import('./contract.js').TpAgentMissingModule} */
			const row = { id: m.id, version: String(m.version ?? '') };
			if (mine) row.have = mine;
			if (galleryIds) row.inGallery = galleryIds.includes(m.id);
			out.set(m.id, row);
		}
	}
	return [...out.values()].sort((a, b) => a.id.localeCompare(b.id));
}
