// REPL mode (roadmap 10 B4 → 55 A3 → 56 C3/C4): your own OpenAI-compatible model drives the scene. Either
// engine: the browser engine hands the model the host app's own tools and system prompt; the wire engine its
// fixed object catalog. Slash commands: /status /tools /raw <tool> <json> /quit.
//
// 56: the bridge owns the model loop here, so a message typed in the app's AI assistant window goes STRAIGHT
// IN as a user turn — no terminal needed after launch. Terminal lines and app messages share ONE transcript,
// run one at a time; the reply streams into the window (and the terminal), terminal turns show "via
// terminal", and Stop in the window ends the turn (the page answers `cancelled` to the next tool call).
//
// agent-repl-eyes-steps: a model that takes images gets the SAME screenshot tool MCP mode lists, answered by the
// same engine.screenshot path (one path to pixels: every gate and refusal the page has applies); one that does
// not is told nothing and the terminal says why once. --max-steps (AGENT_MAX_STEPS) sets the model calls a turn
// may make (default 12); at the cap the turn says so, and `continue` goes on.
import readline from 'node:readline';
import { runChat, modelTakesImages, TOOL_IMAGES } from './llmClient.js';
import { mapHostTools, screenshotTool, screenshotRequest, screenshotContent } from './mcpTools.js';
import { redactLink, redactText } from './link.js';
import { execBridged, createPathPolicy, SESSION_NOTE } from './chat.js';
import { panelEventText, announcePanels, machineName, readToolManifests } from './panels.js';

/** how often a streamed reply is pushed to the window (each push carries the full text so far) */
const FLUSH_MS = 250;
/** how long one app wait lasts before it re-arms */
const APP_WAIT_MS = 25000;
/** model calls in one turn unless --max-steps / AGENT_MAX_STEPS says otherwise */
export const DEFAULT_MAX_STEPS = 12;
const MAX_STEPS_LIMIT = 1000;

/**
 * --max-steps / AGENT_MAX_STEPS → a whole number of model calls per turn (default 12).
 * @param {any} v @returns {number}
 */
export function parseMaxSteps(v) {
	if (v === undefined || v === null || v === '') return DEFAULT_MAX_STEPS;
	const n = Number(v);
	if (!Number.isInteger(n) || n < 1 || n > MAX_STEPS_LIMIT) throw new Error('--max-steps takes a whole number from 1 to ' + MAX_STEPS_LIMIT + ' (got ' + JSON.stringify(String(v)) + ')');
	return n;
}

/**
 * Whether to offer the model the screenshot tool: only on an engine with eyes, and only when the model takes
 * images (--vision on|off overrides what the endpoint says; auto asks it).
 * @param {any} engine @param {{apiUrl: string, apiKey: string, model: string}} cfg @param {any} [vision] 'on' | 'off' | 'auto'
 * @param {{fetch?: typeof fetch}} [io]
 * @returns {Promise<{on: boolean, why: string}>}
 */
export async function decideEyes(engine, cfg, vision, io) {
	if (engine.kind !== 'browser' || typeof engine.screenshot !== 'function') return { on: false, why: 'the ' + engine.kind + ' engine has no eyes (use --engine browser)' };
	const v = String(vision ?? 'auto').toLowerCase();
	if (v === 'off' || v === 'no' || v === 'false') return { on: false, why: '--vision off' };
	if (v === 'on' || v === 'yes' || v === 'true') return { on: true, why: '--vision on' };
	const r = await modelTakesImages(cfg, io);
	if (r.images === true) return { on: true, why: r.why };
	return { on: false, why: r.images === false ? r.why : r.why + ' (pass --vision on if it does)' };
}

/**
 * One REPL conversation over an engine. Exported for the tests (a fake engine + a stub endpoint).
 * @param {Object} o
 * @param {any} o.engine
 * @param {{apiUrl: string, apiKey: string, model: string}} o.cfg
 * @param {(s: string) => void} [o.out] terminal output
 * @param {(s: string) => void} [o.log] stderr notes
 * @param {number} [o.flushMs]
 * @param {number} [o.appWaitMs]
 * @param {number} [o.maxSteps] model calls per turn (default 12)
 * @param {{on: boolean, why: string}} [o.eyes] offer the screenshot tool (decideEyes); said once in the log
 * @param {string[]} [o.allowDirs] folders (beyond the working directory) a terminal request's local `path`s may be in
 */
export function createReplSession(o) {
	const { engine, cfg } = o;
	const pathPolicy = createPathPolicy({ allowDirs: o.allowDirs });
	const out = o.out ?? ((s) => process.stdout.write(s));
	const log = o.log ?? ((s) => console.error('[agent] ' + redactText(s)));
	const flushMs = o.flushMs ?? FLUSH_MS;
	const maxSteps = o.maxSteps ?? DEFAULT_MAX_STEPS;
	let eyes = !!o.eyes?.on;
	if (o.eyes) log((eyes ? 'screenshot offered: ' : 'screenshot not offered: ') + o.eyes.why);
	/** does this page take app messages? (browser engine on tpAgent 1.1.0) */
	let chatOn = engine.kind === 'browser' && typeof engine.chat === 'function';
	/** @type {any[]} */
	const history = [];
	/** @type {Promise<any>} */
	let busy = Promise.resolve();
	let pendingTerminal = 0;
	let closed = false;
	/** @type {string | null} */
	let waitToken = null;

	const toolsFor = async () => {
		const host = mapHostTools(await engine.tools(), ['screenshot']).tools;
		const shot = eyes ? screenshotTool() : null;
		return [...host, ...(shot ? [shot] : [])].map((t) => ({ name: t.name, description: t.description, parameters: t.inputSchema }));
	};

	/** The model's screenshot call: MCP mode's own request and answer; the picture rides beside the text. @param {any} a */
	async function screenshot(a) {
		const req = screenshotRequest(a);
		const shot = await engine.screenshot(req);
		if (!shot || 'error' in shot) return { error: shot?.error ?? 'no picture' };
		// 110: a question pending, a suggestion, or the frame as words: no picture, the answer as it is
		if ('answer' in shot) return shot.answer;
		if ('suggest' in shot) return shot.suggest;
		if (a?.words === true && shot.camera?.words) return { words: shot.camera.words, ...(shot.camera.frame ? { frame: shot.camera.frame } : {}) };
		const content = screenshotContent(shot, req.postEffects === true);
		const images = content.filter((c) => c.type === 'image').map((c) => ({ data: c.data, mimeType: c.mimeType }));
		const text = content.filter((c) => c.type === 'text').map((c) => c.text);
		return { [TOOL_IMAGES]: images, text: [...text, '(the picture follows as the next message)'].join('\n') };
	}

	/** @param {string} method @param {...any} args */
	const chat = (method, ...args) => (chatOn ? engine.chat(method, ...args) : Promise.resolve(null));

	/** @param {() => Promise<any>} fn */
	function enqueue(fn) {
		const job = busy.then(fn);
		busy = job.catch(() => {});
		return job;
	}

	/**
	 * A streamed reply into the window: deltas batched every flushMs, the last push final.
	 * @param {any} ids replyTo/to/chatId for an app request, or {via:'cli'} for a terminal turn
	 */
	function streamer(ids) {
		let pending = '';
		let any = false;
		let lastRound = 0;
		/** @type {ReturnType<typeof setTimeout> | null} */
		let timer = null;
		let sending = Promise.resolve();
		const push = (/** @type {boolean} */ final) => {
			const delta = pending;
			pending = '';
			if (ids.quiet) return sending; // a panel turn: the terminal shows the words, the app's thread does not
			sending = sending.then(() => chat('reply', { ...ids, delta, final }).catch(() => null));
			return sending;
		};
		return {
			/** @param {string} t @param {number} round */
			delta(t, round) {
				if (any && round !== lastRound) {
					pending += '\n\n';
					out('\n\n');
				}
				lastRound = round;
				any = true;
				pending += t;
				out(t);
				if (!timer) timer = setTimeout(() => ((timer = null), push(false)), flushMs);
			},
			/** @param {string} [tail] */
			async end(tail) {
				if (timer) clearTimeout(timer);
				timer = null;
				if (tail) {
					pending += (any ? '\n\n' : '') + tail;
					out((any ? '\n\n' : '') + tail);
				}
				out('\n');
				return push(true);
			}
		};
	}

	/**
	 * Run one turn of the model with streaming. Returns 'done' | 'stopped'.
	 * @param {any} user the user message (text or content parts) @param {any} ids
	 */
	async function turn(user, ids) {
		if (!history.length) history.push({ role: 'system', content: await engine.systemPrompt() });
		history.push({ role: 'user', content: user });
		const s = streamer(ids);
		let stopped = false;
		let capped = 0;
		const tools = await toolsFor();
		try {
			await runChat({
				cfg,
				messages: history,
				tools,
				// local `path`s for import_model / import_file: a terminal request only (A1); a request typed in the
				// app comes from a session member, and the bridge reads no local file for it
				maxIterations: maxSteps,
				onCap: (n) => (capped = n),
				onImagesRefused: (msg) => {
					eyes = false;
					log('this model refused the screenshot picture (' + msg.slice(0, 80) + '); screenshot is no longer offered');
					return tools.filter((t) => t.name !== 'screenshot');
				},
				executeTool: (name, a) => (name === 'screenshot' && eyes ? screenshot(a) : execBridged(engine, name, a, ids?.via === 'cli' ? pathPolicy : SESSION_PATHS)),
				onTool: (name, a) => out('\n  · ' + name + ' ' + summarizeArgs(a) + '\n'),
				onDelta: (t, round) => s.delta(t, round),
				stopOn: (r) => {
					if (r && r.cancelled) stopped = true;
					return stopped;
				}
			});
		} catch (e) {
			const msg = String(/** @type {any} */ (e).message || e).split('\n')[0];
			// an endpoint without vision: say so once and go on in text
			if (Array.isArray(user) && /image|vision|content/i.test(msg) && !/^API 401/.test(msg)) {
				history.pop();
				const text = user.filter((p) => p.type === 'text').map((p) => p.text).join('\n');
				log('this model refused the images (' + msg.slice(0, 80) + '); retrying without them');
				return turn(text + '\n(The person attached images, but this model cannot see images.)', ids);
			}
			await s.end('Error: ' + msg);
			throw e;
		}
		await s.end(stopped ? '(stopped)' : capped ? capLine(capped) : undefined);
		if (stopped) history.push({ role: 'system', content: 'The person pressed Stop: that request was cancelled. Do not continue it.' });
		return stopped ? 'stopped' : 'done';
	}

	/** A line typed in the terminal: echoed into the app's thread as "via terminal", then answered. @param {string} text */
	function terminal(text) {
		pendingTerminal++;
		if (waitToken) chat('abortWait', waitToken).catch(() => {});
		return enqueue(async () => {
			try {
				await chat('reply', { prompt: text, via: 'cli' }).catch(() => null);
				return await turn(text, { via: 'cli' });
			} finally {
				pendingTerminal--;
			}
		});
	}

	/** A message typed in the app's window, as a user turn. @param {any} msg */
	function appTurn(msg) {
		// 67 P2: a person used one of the agent's panels — a turn too, but its answer is tool calls, not a chat reply
		if (msg.kind === 'panel')
			return enqueue(async () => {
				const text = panelEventText(msg);
				out('\n[panel] ' + text + '\n');
				return turn(text, { quiet: true }).catch((e) => log('turn failed: ' + e.message));
			});
		return enqueue(async () => {
			const who = (msg.name || String(msg.from || '').toUpperCase() || 'someone') + ' (' + (msg.role || 'editor') + ')';
			out('\n[app] ' + who + ': ' + (msg.text || '') + (msg.images?.length ? ' [' + msg.images.length + ' image' + (msg.images.length > 1 ? 's' : '') + ']' : '') + '\n');
			if (msg.history?.length) {
				const lines = msg.history.map((/** @type {any} */ h) => (h.name || h.from) + (h.via === 'cli' ? ' (terminal)' : '') + ': ' + String(h.text || '').slice(0, 400));
				history.push({ role: 'system', content: 'Earlier in this chat (' + msg.chatId + '). ' + (msg.summary || '') + '\n' + lines.join('\n') });
			}
			let text = '[' + who + ' in the app' + (msg.answers ? ', answering your question' : '') + ']: ' + (msg.text || '');
			text += '\n(' + SESSION_NOTE + ')';
			if (msg.role === 'viewer') text += '\n(This person is a VIEWER: answer, but do not change the scene for them — edits are refused.)';
			const user = msg.images?.length
				? [{ type: 'text', text }, ...msg.images.map((/** @type {any} */ im) => ({ type: 'image_url', image_url: { url: 'data:' + im.mimeType + ';base64,' + im.data } }))]
				: text;
			return turn(user, { replyTo: msg.id, to: msg.from, chatId: msg.chatId }).catch((e) => log('turn failed: ' + e.message));
		});
	}

	/** Pick up app messages until stopped (each one waits for the turn before it). */
	async function appLoop() {
		if (!chatOn) return;
		await chat('chatStatus', null, { mode: 'repl', model: cfg.model }).catch(() => {});
		while (!closed) {
			await busy;
			if (closed) break;
			const token = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
			waitToken = token;
			let msg;
			try {
				msg = await engine.chat('nextMessage', o.appWaitMs ?? APP_WAIT_MS, token);
			} catch (e) {
				waitToken = null;
				if (/no agent chat/.test(String(/** @type {any} */ (e).message))) {
					log('this app build has no agent chat: only the terminal talks to the model');
					chatOn = false;
					return;
				}
				await new Promise((r) => setTimeout(r, 1000));
				continue;
			}
			waitToken = null;
			if (!msg) continue;
			if (pendingTerminal > 0) {
				// a terminal line got in first: this one goes back and waits its turn
				await chat('requeue', msg).catch(() => {});
				continue;
			}
			appTurn(msg);
		}
	}

	return {
		history,
		terminal,
		appTurn,
		appLoop,
		toolsFor,
		get busy() {
			return busy;
		},
		get eyes() {
			return eyes;
		},
		get chatOn() {
			return chatOn;
		},
		stop() {
			closed = true;
			if (waitToken) chat('abortWait', waitToken).catch(() => {});
		}
	};
}

/**
 * @param {Record<string, any>} args
 * @param {string} link
 * @param {(link: string) => any} makeEngine
 */
export async function runRepl(args, link, makeEngine) {
	const cfg = {
		apiUrl: args['api-url'] || process.env.AGENT_API_URL,
		apiKey: args['api-key'] || process.env.AGENT_API_KEY || '',
		model: args.model || process.env.AGENT_MODEL
	};
	if (!cfg.apiUrl || !cfg.model) throw new Error('repl needs --api-url and --model (or env AGENT_API_URL / AGENT_MODEL)');
	const maxSteps = parseMaxSteps(args['max-steps'] ?? process.env.AGENT_MAX_STEPS);

	const engine = makeEngine(link);
	/** @type {ReturnType<typeof createReplSession> | null} */
	let session = null;
	const quit = async (/** @type {number} */ code) => {
		session?.stop();
		await engine.close().catch(() => {});
		process.exit(code);
	};
	process.on('SIGINT', () => quit(0));
	process.on('SIGTERM', () => quit(0));
	console.error('[agent] joining ' + redactLink(link) + ' (' + engine.kind + ' engine)…');
	await engine.start();
	console.error('[agent] waiting for the host to let us in (Approve, or an invite link)…');
	const t0 = Date.now();
	while (!(await engine.joined())) {
		if (Date.now() - t0 > (Number(args['approval-timeout']) || 120) * 1000) {
			console.error('[agent] not let in within the approval timeout');
			return quit(1);
		}
		await new Promise((r) => setTimeout(r, 500));
	}
	// 67: the machine for the panel header, and the declared tools (P6)
	if (engine.kind === 'browser')
		await announcePanels(engine, { machine: machineName(args), tools: readToolManifests(args['tools-dir'] || process.env.TP_AGENT_TOOLS, { log: (m) => console.error('[agent] ' + m) }) }).catch(() => {});
	session = createReplSession({ engine, cfg, maxSteps, eyes: await decideEyes(engine, cfg, args.vision ?? process.env.AGENT_VISION), allowDirs: listArg(args['allow-dir']) });
	const s = session;
	console.error(
		'[agent] in the session. Type a request, or /help. Ctrl+C to quit.' +
			(s.chatOn ? ' People can also type to ' + cfg.model + ' in the app\'s AI assistant window.' : '') +
			'\n'
	);

	const interactive = !!process.stdin.isTTY;
	const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: 'scene> ', terminal: interactive });
	s.appLoop().catch((e) => console.error('[agent] app messages stopped: ' + redactText(e.message)));
	rl.prompt();

	rl.on('line', async (line) => {
		const text = line.trim();
		if (!text) return rl.prompt();
		try {
			if (text.startsWith('/')) {
				if ((await handleSlash(text, engine, s.toolsFor)) === 'quit') return quit(0);
			}
			else await s.terminal(text);
		} catch (e) {
			console.error('[agent] error: ' + /** @type {any} */ (e).message + '\n');
		}
		rl.prompt();
	});
	endOnInputClose(rl, quit);
}

/**
 * A closed stdin ends the agent, chat on or not (A8): with nobody left at the terminal, app messages would
 * keep spending the model's credit with no one to stop it.
 * @param {{on: (ev: 'close', fn: () => void) => any}} rl @param {(code: number) => any} quit
 */
export function endOnInputClose(rl, quit) {
	rl.on('close', () => quit(0));
}

/** the policy for a request typed in the app: no local file at all */
const SESSION_PATHS = {
	resolve(/** @type {string} */ _p, /** @type {string} */ tool) {
		throw new Error(tool + ': a request from the session cannot read local files; ask the person at the terminal');
	}
};

/** a repeatable flag → its values @param {any} v @returns {string[]} */
function listArg(v) {
	return (Array.isArray(v) ? v : v == null || v === true ? [] : [v]).map(String).filter(Boolean);
}

/** The plain line a turn ends with at the cap. @param {number} n */
export function capLine(n) {
	return '(Stopped at the step cap: ' + n + ' model calls this turn. Type continue to go on, or start the repl with --max-steps <n> for longer turns.)';
}

/** @param {any} a */
function summarizeArgs(a) {
	for (const k of ['objects', 'updates', 'uuids', 'nodes']) if (Array.isArray(a?.[k])) return '(' + a[k].length + ' ' + k + ')';
	return '';
}

/** @param {string} text @param {any} engine @param {() => Promise<any[]>} toolsFor @returns {Promise<'quit' | void>} */
async function handleSlash(text, engine, toolsFor) {
	const [cmd, ...rest] = text.slice(1).split(/\s+/);
	if (cmd === 'quit' || cmd === 'q' || cmd === 'exit') return 'quit';
	if (cmd === 'status') console.log(JSON.stringify({ ...engine.describe(), session: await engine.status() }, null, 2));
	else if (cmd === 'tools') for (const t of await toolsFor()) console.log('  ' + t.name);
	else if (cmd === 'raw') {
		const [name, ...json] = rest;
		try {
			console.log(JSON.stringify(await engine.exec(name, json.length ? JSON.parse(json.join(' ')) : {}), null, 2));
		} catch (e) {
			console.log('bad call: ' + /** @type {any} */ (e).message);
		}
	} else if (cmd === 'help') console.log('/status  /tools  /raw <tool> <json>  /quit — anything else is a request for the model');
	else console.log('unknown command /' + cmd + ' (try /help)');
}
