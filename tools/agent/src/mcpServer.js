// MCP mode (roadmap 10 B5 → 55 A3): a stdio MCP server whose scene tools are the HOST'S.
//
// With the browser engine the tool list is generated from `tpAgent.tools()` once the agent page
// is up (never a hardcoded catalog: it is the live app's set, physics and mesh gen included
// when the host offers them) and re-read on a poll and after every call, so a host that turns
// a provider on, or a role change, reaches the client as `notifications/tools/list_changed`.
// Beside them sit the bridge's own four: connect, status, screenshot, wait_for_edit — and (roadmap 56,
// browser engine) the chat: wait_for_message, reply, ask, get_thread (./chat.js), so people can type to the
// agent in the app's AI assistant window while the terminal stays a second window onto the same thread.
//
// The server answers IMMEDIATELY and connects in the background: approval is a human's, so no
// tool registration ever waits on it — scene tools refuse with "not in the session yet" until
// the host lets the agent in. stdout is the protocol, so nothing else may write to it.
import { readFileSync } from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { bridgeTools, connectorOnlyTools, mapHostTools, toolSignature, textResult, resultIsError } from './mcpTools.js';
import { chatTools, waitMs, ImageSpool, messageContent, withImportPath, execBridged } from './chat.js';
import { parseLink } from './link.js';

export const PKG_VERSION = (() => {
	try {
		return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version || '0.0.0';
	} catch {
		return '0.0.0';
	}
})();

const INSTRUCTIONS = [
	'theprototype.app session bridge: you are a peer in a live, shared 3D scene. Everything you change replicates to everyone in the session, with undo.',
	'Start with status (or connect with the session link the host gave you). The scene tools are the host app\'s own and appear once you are in;',
	'call list_scene first so you use real uuids and batch many objects into one call. Check an edit by its answer: the changed block says what moved, from where to where, sizes and counts;',
	'take a screenshot when the look matters (screenshot {words: true} reads the frame without a picture). wait_for_edit waits for the humans.',
	'People can also TYPE TO YOU in the app\'s AI assistant window: when the user asks you to listen (e.g. "listen to my theprototype session"), loop',
	'wait_for_message → act → reply({text, final: true}) → wait_for_message (null = nobody wrote yet: wait again). Respect each message\'s role (viewers may not edit).',
	'When the user talks to you in this terminal while you are in a session, echo it: reply({prompt: <their words>, text: <your answer>, final: true}), so the app\'s thread is complete.'
].join(' ');

const CONNECT_WAIT_MS = 45000;
const WAIT_EDIT_MAX_MS = 120000;

/** @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 56 C19: the host tools of the generated catalog, for a client that reads tools/list once and ignores
 * list_changed (claude.ai's custom connector). The live list replaces them once joined.
 * @returns {any[]}
 */
export function catalogHostTools() {
	const catalog = JSON.parse(readFileSync(new URL('../catalog.json', import.meta.url), 'utf8'));
	const skip = new Set(connectorOnlyTools().map((t) => t.name));
	return catalog.tools.filter((/** @type {{name: string}} */ t) => !skip.has(t.name));
}

/**
 * The server, engine-agnostic (tests drive it with a fake engine over an in-memory transport).
 * @param {Object} opts
 * @param {'browser'|'wire'} opts.kind
 * @param {(link: string) => any} opts.createEngine
 * @param {any[]} [opts.staticTools] host tools known before connecting (the wire engine's catalog)
 * @param {number} [opts.pollMs] how often to re-read the host's tool list (default 5000)
 * @param {number} [opts.connectWaitMs]
 * @param {ImageSpool | null} [opts.spool] where chat images are written (null = no temp files)
 * @param {(m: string) => void} [opts.log]
 * @param {boolean | string} [opts.watch] 113 row 2: serve `theprototype-agent watch` (a label for its list)
 */
export function createBridgeServer(opts) {
	const log = opts.log || (() => {});
	const builtins = [...bridgeTools(opts.kind), ...(opts.kind === 'browser' ? chatTools() : [])];
	const spool = opts.spool === undefined ? new ImageSpool() : opts.spool;
	const reserved = builtins.map((t) => t.name);
	/** @type {any} */
	let engine = null;
	/** @type {Promise<any> | null} */
	let starting = null;
	/** @type {any[]} */
	let hostTools = [];
	/** @type {string[]} */
	let dropped = [];
	let signature = '';
	let wasJoined = false;
	/** @type {ReturnType<typeof setInterval> | null} */
	let poll = null;
	let closed = false;

	if (opts.staticTools) {
		const m = mapHostTools(opts.staticTools, reserved);
		hostTools = m.tools.map(withImportPath);
		dropped = m.dropped;
		signature = toolSignature(hostTools);
	}

	const server = new Server(
		{ name: 'theprototype', version: PKG_VERSION },
		{ capabilities: { tools: { listChanged: true } }, instructions: INSTRUCTIONS }
	);

	const notifyChanged = () => {
		server.sendToolListChanged().catch(() => {}); // before the client initializes there is nobody to tell
	};

	// 113 row 2: `theprototype-agent watch inbox | file <path>` reaches this bridge's page through a local socket
	const hub = opts.watch
		? import('./watch.js')
				.then((w) => w.startWatchHub({ engine: () => engine, label: opts.watch === true ? '' : String(opts.watch), log }))
				.catch((/** @type {any} */ e) => (log('watch is off: ' + e.message), null))
		: null;
	const engineReady = () => !!engine && (engine.kind === 'wire' ? !!engine.bridge : engine.state === 'ready');

	/** Re-read the host's tools; tell the client when the list it sees changed. */
	async function refreshTools() {
		if (closed || !engine) return;
		if (!engineReady()) return;
		let raw;
		try {
			raw = await engine.tools();
		} catch (e) {
			log('tools() failed: ' + /** @type {any} */ (e).message);
			return;
		}
		const m = mapHostTools(raw, reserved);
		const mapped = m.tools.map(withImportPath);
		const sig = toolSignature(mapped);
		if (sig !== signature) {
			signature = sig;
			hostTools = mapped;
			dropped = m.dropped;
			log('host tool list: ' + hostTools.length + ' tools');
			notifyChanged();
		}
		// a join (or a role change that comes with it) can change what the host offers
		const j = await engine.joined().catch(() => false);
		if (j !== wasJoined) {
			wasJoined = j;
			log(j ? 'in the session' : 'not in the session');
		}
	}

	/**
	 * Is `link` the session the live engine is already in (or joining)? A bare id or `#id` names no origin, so it
	 * means the origin we are on: read with the production default, a bridge started on a dev or local link tore
	 * down its joined engine and every later scene call answered "not in the session yet" (agent-connect-rejoin).
	 * @param {string} link
	 */
	function sameSession(link) {
		if (!engine || ['failed', 'closed'].includes(engine.state)) return false;
		const here = parseLink(link, { defaultOrigin: engine.link.origin });
		return engine.hostId === here.peerId && engine.link.origin === here.origin;
	}

	/** @param {string} link */
	async function connect(link) {
		parseLink(link); // throws a readable error on a bad link
		if (sameSession(link)) return starting;
		if (engine) {
			const old = engine;
			engine = null;
			await old.close().catch(() => {});
			if (!opts.staticTools && hostTools.length) {
				hostTools = [];
				signature = toolSignature(hostTools);
				notifyChanged();
			}
		}
		engine = opts.createEngine(link);
		wasJoined = false;
		const mine = engine;
		starting = engine
			.start()
			.then(() => {
				// 56: the window labels the agent "via MCP" (an older page has no chat: fine)
				if (engine === mine && mine.kind === 'browser') mine.chat?.('chatStatus', null, { mode: 'mcp' }).catch(() => {});
				if (engine === mine) hub?.then((h) => h?.rearm());
				return refreshTools();
			})
			.catch((/** @type {any} */ e) => log('connect failed: ' + e.message));
		if (!poll) {
			poll = setInterval(() => refreshTools().catch(() => {}), opts.pollMs ?? 5000);
			poll.unref?.();
		}
		mine.on?.('closed', () => {
			if (engine === mine && !opts.staticTools && hostTools.length) {
				hostTools = [];
				signature = toolSignature(hostTools);
				notifyChanged();
			}
		});
		return starting;
	}

	async function statusInfo() {
		if (!engine) return { state: 'idle', note: 'not connected: call connect with the session link (https://theprototype.app/#<id>)' };
		/** @type {any} */
		const out = { ...engine.describe() };
		let joined = false;
		if (engineReady()) {
			try {
				// joined FIRST, the snapshot after: read the other way round, `joined` could be newer than
				// `session` and say true beside the role from a moment before (role:"viewer" — the owner's flash)
				joined = await engine.joined();
				out.session = await engine.status();
			} catch (e) {
				out.sessionError = /** @type {any} */ (e).message;
			}
		}
		out.joined = joined;
		// fw-mcp-enhance E: the names are the tool list the client already holds (1.6 KB in every status); the count says they are there
		out.toolCount = hostTools.length;
		if (dropped.length) out.toolsNotOffered = dropped;
		const role = out.session && out.session.role;
		if (out.state === 'failed') out.note = 'the agent could not start: ' + (out.error || 'unknown error');
		else if (!engineReady()) out.note = 'starting the agent (' + out.state + ')…';
		else if (!joined) out.note = 'waiting for the host to let you in: ask them to Approve the join, or to send an invite link.';
		else if (role === 'viewer') out.note = 'you are a VIEWER: your edits stay on your side. Ask the host for edit access or an Edit invite.';
		else if (out.session && out.session.withHost === false)
			out.note = 'the host is in another scene (' + JSON.stringify(out.session.hostScene || '') + ')' + (out.session.following ? ' — following them there; edits wait until you arrive.' : ' and edits would not reach them — wait for withHost, or ask the host.');
		else out.note = 'in the session — the scene tools are live.';
		return out;
	}

	server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [...builtins, ...hostTools] }));

	server.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
		const name = req.params.name;
		const a = /** @type {any} */ (req.params.arguments || {});
		try {
			if (name === 'connect') {
				const link = a.link || a.peer_id || a.url;
				if (!link) return textResult({ error: 'pass the session link: connect({ link: "https://theprototype.app/#F0FD3" })' }, true);
				// the same session again (a client that calls connect twice) answers what it has and changes nothing
				const again = sameSession(String(link));
				const p = connect(String(link));
				await Promise.race([p, sleep(opts.connectWaitMs ?? CONNECT_WAIT_MS)]);
				const st = await statusInfo();
				if (again) st.already = true;
				if (engineReady()) {
					const guide = await engine.systemPrompt().catch(() => '');
					if (guide) st.guide = guide;
				}
				return textResult(st, st.state === 'failed');
			}
			if (name === 'status' && (a.name !== undefined || a.task !== undefined || a.model !== undefined)) {
				// 113 row 4: status {name, task, model} — the page owns the rule (own name only, the id fixed)
				if (!engineReady()) return textResult({ error: 'the agent page is not up yet' }, true);
				const r = await engine.chat('identity', { name: a.name, task: a.task, model: a.model });
				if (!r?.ok) return textResult(r, true);
				return textResult({ ...(await statusInfo()), identity: r });
			}
			if (name === 'status' || (name === 'get_status' && opts.kind === 'wire')) return textResult(await statusInfo());
			if (!engine) return textResult({ error: 'not connected — join first', note: 'call connect with the session link first' }, true);
			if (name === 'screenshot' && reserved.includes('screenshot')) {
				if (!engineReady()) return textResult({ error: 'the agent page is not up yet (' + engine.state + ')' }, true);
				const { view, uuid, uuids, from, camera, aspect, zoom, margin, size, subject } = a;
				const postEffects = a.postEffects === true ? true : undefined;
				// 108 V1: view uv takes uv {slot, show}
				// 110: the picture fallbacks ride as they are (the page checks them and says what is wrong)
				/** @type {Record<string, any>} */
				const extra = { ...(a.hud === true ? { hud: true } : {}), ...(typeof a.avatars === 'boolean' ? { avatars: a.avatars } : {}), ...(a.uv && typeof a.uv === 'object' ? { uv: a.uv } : {}), ...(a.bones === true ? { bones: true } : {}), ...(typeof a.weights === 'string' && a.weights.trim() ? { weights: a.weights.trim().slice(0, 120) } : {}), ...(a.shading !== undefined ? { shading: a.shading } : {}), ...(a.projection !== undefined ? { projection: a.projection } : {}), ...(a.dims === true ? { dims: true } : {}), ...(a.selection === true ? { selection: true } : {}), ...(a.only !== undefined ? { only: a.only } : {}), ...(a.compare !== undefined ? { compare: a.compare } : {}), ...(a.words !== undefined ? { words: a.words } : {}) };
				// 110 row 1: a reference image's picture (alone, or in the frame) and the answer plumbing of its question
				if (typeof a.reference === 'string' || (a.reference && typeof a.reference === 'object')) extra.reference = a.reference;
				if (a.references === true) extra.references = true;
				if (typeof a.confirmId === 'string') extra.confirmId = a.confirmId;
				if (a.wait !== undefined) extra.wait = a.wait;
				const shot = await engine.screenshot({ view, uuid, uuids, from, camera, aspect, zoom, margin, size, subject, ...(postEffects ? { postEffects } : {}), ...extra, ...(a.suggest !== undefined ? { suggest: a.suggest } : {}) });
				if ('error' in shot) return textResult({ error: shot.error }, true);
				// 110 row 1: no picture yet, the holder of the reference image is being asked (or said no): the answer, with its confirmId
				if ('answer' in shot) return textResult(shot.answer, resultIsError(shot.answer));
				if ('suggest' in shot) return textResult(shot.suggest);
				// 110 (110-data-eyes-2): words = the frame as rows, and no picture
				if (a.words === true && shot.camera?.words) {
					const { words, frame, compare, dims, selection, position, target, view, subject } = shot.camera;
					return textResult({ words, camera: { position, target, view, subject }, ...(frame ? { frame } : {}), ...(compare ? { compare } : {}), ...(dims ? { dims } : {}), ...(selection ? { selection } : {}) });
				}
				/** @type {any[]} */
				const content = [{ type: 'image', data: shot.data, mimeType: shot.mimeType || 'image/png' }];
				if (shot.note) content.push({ type: 'text', text: shot.note });
				if (shot.camera?.uv) content.push({ type: 'text', text: JSON.stringify({ uv: shot.camera.uv }) });
				else if (shot.camera?.reference) content.push({ type: 'text', text: JSON.stringify({ reference: shot.camera.reference }) });
				else if (shot.camera) {
					// mcp-diorama2: the post stack's verdict rides beside the camera (lastShot carries both)
					const { postEffects: pe, reason, detail, how, rig, ...cam } = shot.camera;
					content.push({ type: 'text', text: JSON.stringify({ camera: cam, ...(postEffects && pe ? { postEffects: pe, ...(reason ? { reason } : {}), ...(detail ? { detail } : {}), ...(how ? { how } : {}) } : {}), ...(rig ? { rig } : {}) }) });
				}
				return { content };
			}
			if (name === 'wait_for_edit' && reserved.includes('wait_for_edit')) {
				// 113 row 4: a Library file is watched in a person's own tab (files lives there); this page has none of theirs
				if (typeof a.path === 'string' && a.path.trim())
					return textResult({ error: 'wait_for_edit path: a Library file is watched in the person\'s own tab, through the theprototype connector, where files works; this agent page has no Library of theirs. Wait for the scene (no path) or for a message (wait_for_message).' }, true);
				if (!engineReady()) return textResult({ error: 'the agent page is not up yet (' + engine.state + ')' }, true);
				const ms = Math.max(1000, Math.min(WAIT_EDIT_MAX_MS, Number(a.timeout_ms) || 30000));
				const r = await engine.waitForEdit(ms);
				return textResult(r, resultIsError(r));
			}
			if (name === 'wait_for_message' || name === 'reply' || name === 'ask' || name === 'get_thread') {
				if (!engineReady()) return textResult({ error: 'the agent page is not up yet (' + engine.state + ')' }, true);
				return await chatCall(name, a, extra?.signal);
			}
			if (!hostTools.some((t) => t.name === name)) {
				return textResult({ error: 'unknown tool: ' + name, note: engineReady() ? 'call status for the tools this session offers' : 'the scene tools appear once connected' }, true);
			}
			if (!engineReady() || !(await engine.joined())) {
				return textResult(
					{
						error: 'not in the session yet',
						state: engine.state,
						note: 'ask the host to Approve the join (or send an invite link), then retry; status says when you are in.'
					},
					true
				);
			}
			const r = await execBridged(engine, name, a);
			refreshTools().catch(() => {});
			if (r && r.__missing) return textResult({ error: 'this app build has no exec()' }, true);
			return textResult(r, resultIsError(r));
		} catch (e) {
			return textResult({ error: String(/** @type {any} */ (e).message || e).split('\n')[0] }, true);
		}
	});

	/**
	 * 56: the chat tools. wait_for_message long-polls the page's inbox; if the client gives up on the call
	 * (cancel / timeout) the page's wait is released, and a message that arrived in that instant goes back.
	 * @param {string} name @param {any} a @param {AbortSignal | undefined} signal
	 */
	async function chatCall(name, a, signal) {
		const e = engine;
		if (name === 'wait_for_message') {
			const token = 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
			const release = () => e.chat('abortWait', token).catch(() => {});
			signal?.addEventListener('abort', release, { once: true });
			try {
				const msg = await e.chat('nextMessage', waitMs(a.timeoutS ?? a.timeout_s), token);
				if (!msg) return textResult(null);
				if (signal?.aborted) {
					await e.chat('requeue', msg).catch(() => {});
					return textResult({ error: 'cancelled' }, true);
				}
				return { content: messageContent(msg, spool) };
			} finally {
				signal?.removeEventListener('abort', release);
			}
		}
		if (name === 'reply') {
			const r = await e.chat('reply', { text: a.text, final: a.final, to: a.to, chatId: a.chatId ?? a.chat_id, prompt: a.prompt, replyTo: a.replyTo });
			return textResult(r, !r?.ok);
		}
		if (name === 'ask') {
			const r = await e.chat('ask', { question: a.question, options: a.options, to: a.to, chatId: a.chatId ?? a.chat_id });
			return textResult(r, !r?.ok);
		}
		const r = await e.chat('thread', { chatId: a.chatId ?? a.chat_id, before: a.before, limit: a.limit });
		return textResult(r);
	}

	async function shutdown() {
		if (closed) return;
		closed = true;
		spool?.cleanup();
		if (poll) clearInterval(poll);
		await hub?.then((h) => h?.close()).catch(() => {});
		const e = engine;
		engine = null;
		if (e) await Promise.race([e.close().catch(() => {}), sleep(4000)]);
	}

	return {
		server,
		connect,
		refreshTools,
		statusInfo,
		shutdown,
		get engine() {
			return engine;
		},
		get hostTools() {
			return hostTools;
		}
	};
}

/** A display name from the MCP client's own (`claude-code` → "Claude"). @param {any} info */
export function nameFromClient(info) {
	const n = String((info && info.name) || '').trim();
	if (!n) return 'AI agent';
	if (/claude/i.test(n)) return 'Claude';
	const words = n.replace(/[-_]+/g, ' ').replace(/\b(mcp|client)\b/gi, '').trim();
	return (words ? words.replace(/\b\w/g, (c) => c.toUpperCase()) : 'AI agent').slice(0, 32);
}

/**
 * stdio entry point.
 * @param {Record<string, any>} args parsed CLI flags
 * @param {{ kind: 'browser'|'wire', link: string | null, makeEngine: (link: string, name: string) => any, staticTools?: any[] }} deps
 */
export async function runMcp(args, deps) {
	// stdout is the protocol: anything a dependency prints goes to stderr instead
	console.log = (...m) => console.error(...m);
	console.info = (...m) => console.error(...m);
	const log = (/** @type {string} */ m) => console.error('[agent] ' + m);
	let name = args.name || null;
	const bridge = createBridgeServer({
		kind: deps.kind,
		staticTools: deps.staticTools,
		createEngine: (link) => deps.makeEngine(link, name || nameFromClient(bridge.server.getClientVersion())),
		log: args.verbose ? log : () => {},
		watch: args['no-watch'] ? false : 'mcp'
	});

	let exiting = false;
	const exit = async (/** @type {string} */ why) => {
		if (exiting) return;
		exiting = true;
		log('leaving the session (' + why + ')');
		await bridge.shutdown();
		process.exit(0);
	};
	for (const sig of /** @type {const} */ (['SIGINT', 'SIGTERM', 'SIGHUP'])) process.on(sig, () => exit(sig));
	process.stdin.on('end', () => exit('client closed stdin'));

	// the first connect waits for initialize, so the agent can carry the client's name
	bridge.server.oninitialized = () => {
		if (deps.link) bridge.connect(deps.link).catch((e) => log('connect failed: ' + e.message));
	};
	bridge.server.onclose = () => exit('transport closed');
	await bridge.server.connect(new StdioServerTransport());
	log('MCP stdio server ready (' + deps.kind + ' engine' + (deps.link ? ', joining as soon as the client initializes' : ', call connect to join a session') + ')');
	return bridge;
}
