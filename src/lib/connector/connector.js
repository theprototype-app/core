// Roadmap 86 — THE CLAUDE CONNECTOR, WIRED. Loaded by the first Connect Claude press (connectorStore.js),
// so nobody else's boot carries it. Ties the pure parts to the page:
//
//   cloud plugin pair() ─▶ relayClient (the socket to this person's Durable Object)
//                              │ call frames
//                              ▼
//                         dispatcher (allow-list, schema check, scope, hidden rule, cancel)
//                              │
//                              ▼
//                         createConnectorAgent().exec  — tpAgent with THIS person's role; one undo step;
//                                                        A8 lines "Claude (connector)" with per-line Undo
//
// Nothing here evaluates code, fetches URLs or reaches a store tpAgent does not already reach (B5).

import { get } from 'svelte/store';
import { createRelayClient } from './relayClient.js';
import { createDispatcher } from './dispatcher.js';
import { HIDDEN_THROTTLE_MS, MAX_IMAGE_BASE64 } from './protocol.js';
import { connectorState, CONNECTOR_IDLE } from './connectorStore.js';
import { connectorProvider } from '../cloudHooks.js';
import { createConnectorAgent } from '../agent/tpAgent.js';
import { registerHelpTools } from '../agent/toolHelp.js'; // 107 T0
import { BRIDGE_HELP } from './bridgeHelp.js';
import { BRIDGE_SCHEMAS, CONNECTOR_SCHEMAS } from './dispatcher.js';
import { callAppOf, connectorLabelFor } from './appName.js';
import { startAgentRecorder, stopAgentRecorder } from '../agentLogRecorder.js';
import { showToast, userdata, username } from '../../stores/appStore.js';
import { joinSession, lastJoinResult } from './joinSession.js';
import { metPeerIds } from '../connectionState.js';
import { whereAreUsers } from './whereAreUsers.js';
import { APP_VERSION } from '../version.js';
import { createHandOver } from './handover.js'; // 108 A1

/** @type {ReturnType<typeof createConnectorAgent> | null} */
let core = null;
/** @type {ReturnType<typeof createDispatcher> | null} */
let dispatcher = null;
/** @type {ReturnType<typeof createRelayClient> | null} */
let client = null;
/** > 0 while a relayed call runs: the A8 recorder labels only those */
let relaying = 0;
/** the context of each relayed call running now ({who, label, owner}: ITS app), newest last — scene calls run one at a time */
/** @type {{who: string, label: string, owner: string}[]} */
const running = [];
// 85 rule 7: a scene-wide look change from the connector asks in this tab (agent/confirmGate.js), as the app of the
// call that is running (its own context), never the app whose frame arrived last
import('$lib/agent/confirmGate.js').then((m) => m.setConnectorCallProbe(() => running[running.length - 1] ?? relaying > 0)).catch(() => {});
// ai-trust-toast: a level (Settings ▸ AI) is the app's whose call is running with this owner (its own connection), never the
// app whose frame arrived last; an owner with no running call has no app here, and its questions are put as before
import('$lib/ai/trustLevel.js')
	.then((m) => {
		m.setTrustAppResolver((owner) => [...running].reverse().find((r) => r.owner === owner)?.who ?? '');
		// ai-trust-toast-3: while an outside app's call runs, the in-app Assistant's level answers nothing
		m.setTrustConnectorBusy(() => running.length > 0 || relaying > 0);
	})
	.catch(() => {});
/** @type {any} */
let throttleTimer = null;

const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

/** @param {Partial<import('./connectorStore.js').ConnectorView>} patch */
const view = (patch) => connectorState.update((s) => ({ ...s, ...patch }));
/** 89: the app of the call that STARTED last (its grant id): the tab-wide name on screen (status line, toasts). A call's
 * own permissions, lines and undo step never read it — each call carries its own app (`appOf`, below) */
let shownGrant = /** @type {string | null} */ (null);
/** 89: who the tab is talking to now ("Claude", "ChatGPT", "AI app") */
const who = () => callAppOf(client?.state(), shownGrant);
/** @type {ReturnType<typeof createHandOver> | null} */
let handOver = null;
/** 89: the label of the connector's lines and undo steps, per app */
const label = () => connectorLabelFor(who());
/** whose a call's questions are: its own connection (a frame without one = the link's) @param {string | null | undefined} connection */
const ownerFor = (connection) => 'connector:' + (typeof connection === 'string' ? connection : '');
/** one call's own app, from the grant id its frame carried @param {string | null | undefined} connection
 * @returns {{who: string, label: string, owner: string}} */
const appOf = (connection) => {
	const app = callAppOf(client?.state(), connection ?? null);
	return { who: app, label: connectorLabelFor(app), owner: ownerFor(connection) };
};

/**
 * The screenshot as the Worker wants it: a JPEG (a PNG of a lit scene is 5-10x bigger), base64, with
 * its size, under the Worker's image cap — a busy frame steps down in quality, then in size, until it
 * fits. The frame itself is tpAgent's (55 A5): a temporary camera, nobody's view moves.
 * @param {string} dataUrl
 */
async function encodeShot(dataUrl) {
	const img = new Image();
	img.src = dataUrl;
	await img.decode();
	let scale = 1;
	for (let tries = 0; tries < 6; tries++) {
		const c = document.createElement('canvas');
		c.width = Math.max(1, Math.round(img.naturalWidth * scale));
		c.height = Math.max(1, Math.round(img.naturalHeight * scale));
		const ctx = c.getContext('2d');
		if (!ctx) return null;
		ctx.drawImage(img, 0, 0, c.width, c.height);
		for (const q of [0.85, 0.7, 0.55]) {
			const jpeg = c.toDataURL('image/jpeg', q);
			const data = jpeg.slice(jpeg.indexOf(',') + 1);
			if (data.length <= MAX_IMAGE_BASE64) return { image: { mimeType: 'image/jpeg', data }, width: c.width, height: c.height };
		}
		scale *= 0.7;
	}
	return null;
}

function onVisibility() {
	const v = visible();
	client?.setVisible(v);
	view({ hidden: !v, ...(v ? {} : { throttled: false }) });
	if (throttleTimer) clearTimeout(throttleTimer);
	throttleTimer = null;
	if (!v && client?.state().phase === 'connected')
		throttleTimer = setTimeout(() => {
			throttleTimer = null;
			if (visible() || client?.state().phase !== 'connected') return;
			view({ throttled: true });
			// lands in the notification history, so the person sees it on their way back
			showToast(who() + ': this tab has been in the background for a while, so the browser slows it down. ' + who() + '’s calls may lag and screenshots are refused. Bring the tab back to the front.');
		}, HIDDEN_THROTTLE_MS);
}

/**
 * 86-fix: the person this tab belongs to, as Claude (acting as them) should see them. host = this tab hosts
 * (no session host above it); a joined tab is its roles-plugin role, or a plain guest without one.
 * @param {any} st the agent's status @returns {{peerId: string|null, name: string, role: 'host'|'guest'|'editor'|'viewer', inVR: boolean}}
 */
export function youOf(st) {
	const id = st?.peerId ?? null;
	const row = (/** @type {any[]} */ (get(userdata)) ?? []).find((u) => Array.isArray(u) && u[0] === id);
	const name = row?.[1] ? String(row[1]) : String(get(username) ?? '');
	const role = !st?.host ? 'host' : st.role === 'viewer' ? 'viewer' : st.role ? 'editor' : 'guest';
	return { peerId: id, name, role, inVR: !!st?.inVR };
}

function setup() {
	if (client) return client;
	// 108 A1: the hand-over (show {action: "assistant"}): the app of ITS OWN frame. Nothing is pinned tab-wide: the
	// dispatcher hands that frame's connection into exec with every inner call of the run (claude:9 review, change 1)
	handOver = createHandOver({
		appOf: (connection) => appOf(connection || null).who,
		ownerOf: (connection) => ownerFor(connection || null),
		viewer: () => youOf(core?.agent.status()).role === 'viewer',
		visible,
		label: (connection) => appOf(connection || null).label,
		systemPrompt: () => String(core?.agent.systemPrompt() ?? ''),
		scene: () => JSON.stringify(core?.agent.snapshot(400) ?? {})
	});
	const ho = handOver;
	core = createConnectorAgent(label, who, { holdsBatch: () => ho.holdsBatch(), handOver: true });
	// 107 T0: what_can_you_do {tool} answers the long text of the dispatcher's own tools too
	registerHelpTools(Object.entries(BRIDGE_HELP).map(([name, description]) => ({ name, description, parameters: BRIDGE_SCHEMAS[name] ?? CONNECTOR_SCHEMAS[name] ?? { type: 'object', properties: {} } })));
	const agent = core.agent;
	/** answers that finished during a blip @type {string[]} */
	const unsent = [];
	dispatcher = createDispatcher({
		agent: {
			tools: () => agent.tools(),
			// the call's app came with it (the dispatcher read it from the call's own frame when it was queued): its
			// grants, its undo step, its log line and the look gate all use it for the whole run
			exec: async (name, args, call) => {
				const app = appOf(call?.connection);
				shownGrant = call?.connection ?? null;
				view({ who: app.who });
				relaying++;
				running.push(app);
				try {
					return await agent.exec(name, args, app);
				} finally {
					relaying--;
					running.splice(running.lastIndexOf(app), 1);
				}
			},
			status: () => agent.status(),
			waitForEdit: (ms, opts) => agent.waitForEdit(ms, { since: opts?.since, call: appOf(opts?.connection) }),
			// 110: the shot carries its call's app too (a reference image's picture is asked for per app)
			screenshot: (opts, call) => agent.screenshot(opts, /** @type {any} */ ({ ...appOf(call?.connection), ...(call?.stop ? { stop: call.stop } : {}) })),
			lastShot: () => agent.lastShot()
		},
		send: (text) => {
			if (client?.send(text)) return;
			// mcp-fix: mid-blip. The answer waits for the link (a call that ran must not read as lost and run twice)
			if (client?.state().phase === 'reconnecting' && unsent.length < 32) unsent.push(text);
		},
		visible,
		encodeShot: (url) => encodeShot(url).catch(() => null),
		// 86-fix N2: the person confirms on a Join / Cancel card in this tab
		joinSession: (args, ctx) => joinSession(args, { ...ctx, app: appOf(ctx?.connection).who }),
		lastJoinResult: () => lastJoinResult(),
		// 107b G1: the questions still open on this screen (scene-wide Allow / Deny and the person's own cards) that THIS
		// call's app asked: another app's are never listed to it
		openQuestions: async (connection) => {
			const [g, p] = await Promise.all([import('$lib/agent/confirmGate.js'), import('$lib/ai/personAsk.js')]);
			const owner = ownerFor(connection);
			return [...g.openQuestions(owner), ...p.openPersonQuestions(owner)];
		},
		// plan 90 A1: status {delegated: taskId}, read for the app that handed the task over (its grant is the owner)
		delegated: async (taskId, connection) => (await import('$lib/ai/showTool.js')).delegatedRead(taskId, { owner: ownerFor(connection) }),
		// 86-fix: where the people are (85 S1), and who "you" are — the person this tab belongs to
		whereAreUsers: (/** @type {any} */ a) => whereAreUsers(a),
		toolCode: { animate_parts: () => import('$lib/tpanim/animateParts.js') },
		you: () => youOf(agent.status()),
		// 107-int (claude:9): the other people in the session, so an error said to the AI app names none of them
		others: () => {
			const me = youOf(agent.status()).peerId;
			return (/** @type {any[]} */ (get(userdata)) ?? []).filter((u) => Array.isArray(u) && u[0] !== me).map((u) => ({ peerId: String(u[0] ?? ''), name: String(u[1] ?? '') }));
		},
		// 107b-int-3: everyone this tab has had a link to, so a look-only reply names none of them (dispatcher)
		metPeerIds: () => metPeerIds(),
		handOver: ho,
		onCallStart: () => view({ busy: dispatcher?.inFlight() ?? 0 }),
		onCallEnd: ({ tool, ok }) => view({ busy: dispatcher?.inFlight() ?? 0, lastCall: { tool, at: Date.now(), ok } })
	});
	client = createRelayClient({
		pair: async (resume) => {
			const p = /** @type {any} */ (get(connectorProvider));
			if (!p) throw Object.assign(new Error('This build has no connector service.'), { code: 'signin' });
			return p.pair({ resume });
		},
		openSocket: (url) => /** @type {any} */ (new WebSocket(url)),
		appVersion: APP_VERSION,
		toolNames: () => dispatcher?.toolNames() ?? [],
		// the frame's own `connection` names its app; the dispatcher carries it with the call (nothing shared is set here)
		onCall: (f) => dispatcher?.handle(f),
		onCancel: (id) => dispatcher?.cancel(id),
		// the link went down for good (Disconnect, revoke, replaced): nothing pending may run or answer.
		// mcp-fix: a blip is not that: the same tab pairs again and its calls go on (the Worker holds them for a moment)
		onDown: () => {
			if (client?.state().phase === 'reconnecting') return;
			unsent.length = 0;
			dispatcher?.cancelAll();
			handOver?.stop();
		},
		// ai-window-wording (claude:9 STEP 0 ruling): no modal. Another tab holds the link → this tab stays off and the card
		// says 'On in another tab' with [Use this tab]; that press (takeOverAt) is the person's confirm: the newest tab wins.
		// M1 (claude:9 read): that press answers ONE question, of its own attempt, within TAKE_OVER_MS; a later pairing asks again
		confirmReplace: async () => {
			const ok = takeOverAt > 0 && Date.now() - takeOverAt <= TAKE_OVER_MS;
			takeOverAt = 0;
			if (ok) return true;
			view({ elsewhere: true });
			return false;
		},
		visible,
		onState: (s) => {
			view({ phase: s.phase, reason: s.reason, message: s.message, connections: s.connections, retryAt: s.retryAt, who: callAppOf(s, shownGrant) });
			// M1: the attempt [Use this tab] started is over (it connected, stopped or failed): its yes is spent
			if (s.phase === 'connected' || s.phase === 'idle' || s.phase === 'closed' || s.phase === 'error') takeOverAt = 0;
			if (s.phase === 'connected') {
				// a line is named by the app of ITS call (the call's own `by`), read when the call starts
				// a line is the connector's when ITS call says so (a connector call's options carry its owner), never because a
				// connector call happens to be running beside the person's own assistant
				startAgentRecorder({ name: (by) => connectorLabelFor(by || who()), accept: (_by, owner) => typeof owner === 'string' && owner.startsWith('connector:') });
				for (const text of unsent.splice(0)) client?.send(text);
			}
			if (s.phase === 'idle' || s.phase === 'closed' || s.phase === 'error') {
				unsent.length = 0;
				dispatcher?.cancelAll();
				handOver?.stop();
				// the link is gone: a grant of its calls names nothing on the next link (that link's own app does)
				shownGrant = null;
				view({ busy: 0, who: callAppOf(s, null) });
			}
		}
	});
	document.addEventListener('visibilitychange', onVisibility);
	return client;
}

/** [Use this tab] pressed (ms, 0 = not): THIS attempt's pairing may move the link here from another tab (the person's
 * own press). One-shot (M1): spent by the question, cleared when the attempt ends, never older than TAKE_OVER_MS. */
let takeOverAt = 0;
export const TAKE_OVER_MS = 30_000;

/** the AI building switch turned on, or [Use this tab] (`take`) @param {boolean} [take] */
export function connect(take = false) {
	takeOverAt = take ? Date.now() : 0;
	view({ hidden: !visible(), throttled: false, elsewhere: false });
	setup().connect();
}

/** the kill switch */
export function disconnect() {
	takeOverAt = 0;
	dispatcher?.cancelAll();
	handOver?.stop(); // 108 A1: the kill switch stops a handed-over run too (what it did stays one undo step)
	client?.disconnect();
	if (throttleTimer) clearTimeout(throttleTimer);
	throttleTimer = null;
	// the lines already written stay undoable (the recorder keeps their history); new calls cannot come
	stopAgentRecorder();
	connectorState.set({ ...CONNECTOR_IDLE });
}

/** e2e / debug: the live pieces (reached through $lib/debugHooks only) */
export function connectorForTest() {
	return { client, dispatcher, core, handOver };
}
