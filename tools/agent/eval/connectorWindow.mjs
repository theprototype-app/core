// CONNECTOR MODE of the results eval (2.0, connector bench): the agent is a fresh interactive Claude Code session
// on the person's own plan, whose only connector is the app's (the preview Worker or the live one); the checks are
// the same ones (tasks.mjs + player.mjs), played by a page that JOINS the session the connector builds in.
//
// No print mode (`claude -p`), no API key, no sign-in token read, copied or set: `claude` is started in a tmux
// window the way a person starts it. Tokens come from the session's own transcript (one usage per message.id).
// The session to join comes from the environment (TP_EVAL_SESSION) and nowhere else: never an argument, never
// printed, and cut out of every file this mode writes (`scrub`). Pictures mask the connect bar.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (/** @type {string[]} */ ...a) => execFileSync('tmux', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

// TP_EVAL_INVITE = an invite link of the session (`…#<host>&invite=<token>`): the page joins with it and the host
// is not asked. It names the session too, so TP_EVAL_SESSION is not needed beside it.
const INVITE_HASH = ((process.env.TP_EVAL_INVITE || '').trim().split('#')[1] || '').trim();
const INVITE_TOKEN = (/(?:^|&)invite=([^&~]*)/i.exec(INVITE_HASH) || [])[1] || '';
export const SESSION = ((process.env.TP_EVAL_SESSION || '').trim() || (INVITE_TOKEN ? INVITE_HASH.split(/[&~]/)[0] : '')).toLowerCase();
delete process.env.TP_EVAL_SESSION; // not inherited by a browser or an agent window
delete process.env.TP_EVAL_INVITE;
/** addresses that may not reach a file or a log: the session, its invite, and each joined page's own */
const secrets = new Set([INVITE_HASH, INVITE_TOKEN, SESSION].filter(Boolean));
const escapeRe = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const scrub = (/** @type {any} */ text) => {
	let t = String(text);
	for (const id of secrets) t = t.replace(new RegExp(escapeRe(id), 'gi'), '<peer>');
	return t;
};

/** part of the yardstick: what the window is told before the task (the claude.ai framing of the API runs) */
export const PREFACE =
	'You are connected to the ThePrototype app through its connector, and the person has the app open with AI building switched on. ' +
	'Work only through that connector\'s tools: no files, no shell, no web, no sub-agents. ' +
	'Do what the person asks, then answer in one or two short sentences. The person will judge the result by pressing Play and trying it; ' +
	'they are not available for questions, so where something is unclear choose the sensible option and build it.\n\nThe person says: ';

/** @param {string} sessionId */
function transcriptOf(sessionId) {
	const root = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
	if (!fs.existsSync(root)) return null;
	for (const d of fs.readdirSync(root)) {
		const f = path.join(root, d, sessionId + '.jsonl');
		if (fs.existsSync(f)) return f;
	}
	return null;
}

/** @param {string} file */
const linesOf = (file) =>
	fs
		.readFileSync(file, 'utf8')
		.split('\n')
		.filter(Boolean)
		.map((l) => {
			try {
				return JSON.parse(l);
			} catch {
				return null;
			}
		})
		.filter((l) => l && !l.isSidechain && l.message);

/** is the main thread at rest (its last model line ended the turn, no tool call waiting)? @param {string} file */
function atRest(file) {
	let stop = '';
	let n = 0;
	for (const l of linesOf(file)) {
		if (l.type === 'assistant' && l.message.model !== '<synthetic>') {
			n++;
			stop = l.message.stop_reason || stop;
		} else if (l.type === 'user' && Array.isArray(l.message.content) && l.message.content.some((/** @type {any} */ b) => b?.type === 'tool_result')) stop = '';
	}
	return n > 0 && stop === 'end_turn';
}

/** a connector answer that is an error object @param {any} content */
function answersError(content) {
	const text = (typeof content === 'string' ? content : (content || []).filter((/** @type {any} */ b) => b?.type === 'text').map((/** @type {any} */ b) => b.text).join('')).trim();
	if (!text.startsWith('{')) return false;
	try {
		return !!JSON.parse(text)?.error;
	} catch {
		return /^\{\s*"error"\s*:/.test(text);
	}
}

/**
 * What one session spent and called. One model call is several lines with one message.id: one usage per id (the
 * largest value of each field), then summed. `calls` keeps the connector calls in order: tool, args, error.
 * @param {string} file @param {string} [server] text the connector's server name holds
 */
export function readTranscript(file, server = 'prototype') {
	/** @type {Map<string, any>} */
	const usage = new Map();
	/** @type {any[]} */
	const calls = [];
	/** @type {Map<string, any>} */
	const byId = new Map();
	const models = new Set();
	const efforts = new Set();
	let first = '';
	let last = '';
	let said = '';
	let other = 0;
	let version = '';
	for (const l of linesOf(file)) {
		if (l.version) version = l.version;
		if (l.type === 'user') {
			if (!first && !Array.isArray(l.message.content)) first = l.timestamp;
			if (Array.isArray(l.message.content))
				for (const b of l.message.content) {
					if (!first && b?.type === 'text') first = l.timestamp;
					const c = b?.type === 'tool_result' ? byId.get(b.tool_use_id) : null;
					if (c && (b.is_error || answersError(b.content))) c.error = 'refused';
				}
			continue;
		}
		if (l.type !== 'assistant' || l.message.model === '<synthetic>') continue;
		last = l.timestamp;
		if (l.message.model) models.add(l.message.model);
		if (l.effort) efforts.add(String(l.effort));
		const u = l.message.usage || {};
		const c = usage.get(l.message.id) || { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
		c.input = Math.max(c.input, u.input_tokens || 0);
		c.cacheRead = Math.max(c.cacheRead, u.cache_read_input_tokens || 0);
		c.cacheWrite = Math.max(c.cacheWrite, u.cache_creation_input_tokens || 0);
		c.output = Math.max(c.output, u.output_tokens || 0);
		usage.set(l.message.id, c);
		for (const b of l.message.content || []) {
			if (b?.type === 'text' && b.text) said = b.text;
			if (b?.type !== 'tool_use' || byId.has(b.id)) continue;
			const m = /^mcp__(.+?)__(.+)$/.exec(b.name || '');
			if (m && m[1].toLowerCase().includes(server.toLowerCase())) {
				const call = { tool: m[2], action: typeof b.input?.action === 'string' ? b.input.action : undefined, args: b.input, error: undefined };
				byId.set(b.id, call);
				calls.push(call);
			} else {
				byId.set(b.id, null);
				other++;
			}
		}
	}
	const sum = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
	for (const c of usage.values()) for (const k of /** @type {(keyof typeof sum)[]} */ (Object.keys(sum))) sum[k] += c[k];
	return {
		calls,
		otherToolCalls: other,
		said,
		models: [...models],
		effort: [...efforts],
		claudeCode: version,
		wallS: first && last ? Math.round((Date.parse(last) - Date.parse(first)) / 100) / 10 : 0,
		tokens: {
			...sum,
			total: sum.input + sum.cacheWrite + sum.cacheRead + sum.output,
			uncached: sum.input + sum.cacheWrite + sum.output,
			costUsd: 0,
			turns: usage.size
		}
	};
}

/**
 * One fresh interactive session for one request, in its own tmux window; closed when its turn has ended.
 * @param {{dir: string, prompt: string, model?: string, effort?: string, args?: string[], timeoutS?: number, name?: string}} o
 */
export async function runWindow(o) {
	const id = crypto.randomUUID();
	const q = (/** @type {string} */ s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
	const cmd =
		[process.env.CLAUDE_BIN || 'claude', '--session-id', id, ...(o.model ? ['--model', o.model] : []), ...(o.effort ? ['--effort', o.effort] : []), ...(o.args || [])].map(q).join(' ') +
		' -- "$EVAL_PROMPT"';
	const session = 'agent-eval';
	try {
		tmux('has-session', '-t', session);
	} catch {
		tmux('new-session', '-d', '-s', session, '-x', '200', '-y', '50', '-c', o.dir, 'sleep 86400');
	}
	const target = tmux('new-window', '-d', '-P', '-F', '#{window_id}', '-t', session + ':', '-n', (o.name || 'eval') + '-' + id.slice(0, 4), '-c', o.dir, '-e', 'EVAL_PROMPT=' + o.prompt, cmd).trim();
	const screen = () => {
		try {
			return tmux('capture-pane', '-p', '-t', target);
		} catch {
			return null;
		}
	};
	const t0 = Date.now();
	const until = t0 + (o.timeoutS ?? 1200) * 1000;
	let file = null;
	let problem = '';
	let timedOut = false;
	let size = -1;
	let quiet = 0;
	try {
		for (;;) {
			await sleep(2000);
			const s = screen();
			if (s == null) {
				problem = 'the window closed by itself';
				break;
			}
			file = file || transcriptOf(id);
			if (!file) {
				// a folder's first start: yes to the folder (it is ours), no to rule files imported from outside it
				if (/Yes, I trust this folder/.test(s)) {
					tmux('send-keys', '-t', target, 'Down');
					await sleep(500);
					tmux('send-keys', '-t', target, 'Enter');
				} else if (/No, disable external imports/.test(s)) tmux('send-keys', '-t', target, 'Enter');
				if (Date.now() - t0 > 120000) {
					problem = 'no transcript after 120 s';
					break;
				}
				continue;
			}
			if (/Do you want to (proceed|allow)|Allow this tool/i.test(s)) {
				problem = 'the session asks for a permission (allow the connector in the folder settings)';
				break;
			}
			const now = fs.statSync(file).size;
			if (now !== size) {
				size = now;
				quiet = Date.now();
			}
			if (atRest(file) && Date.now() - quiet > 6000) break;
			if (Date.now() > until) {
				timedOut = true;
				tmux('send-keys', '-t', target, 'Escape');
				await sleep(3000);
				break;
			}
		}
	} finally {
		try {
			tmux('send-keys', '-t', target, 'C-c');
			tmux('send-keys', '-t', target, 'C-c');
		} catch {}
		await sleep(1500);
		try {
			tmux('kill-window', '-t', target);
		} catch {}
	}
	return { transcript: file, problem, timedOut, windowS: Math.round((Date.now() - t0) / 1000) };
}

const LINK = (/** @type {string} */ id) =>
	new Promise((r) =>
		/** @type {any} */ (window).__tp.test.v1.peers.subscribe((/** @type {any} */ p) =>
			r(Object.entries(p?.connections ?? {}).some(([k, c]) => k.toLowerCase() === id && /** @type {any} */ (c)?.open))
		)()
	);

/** is the page linked to the session? @param {any} page */
export const linked = (page) => page.evaluate(LINK, SESSION).catch(() => false);

/**
 * Dial the session from a page and wait until the host has let it in (a person's press on the host device, once
 * per page; a reload may ask again).
 * @param {any} page @param {number} [waitS]
 */
export async function join(page, waitS = 600) {
	if (!SESSION) throw new Error('TP_EVAL_SESSION or TP_EVAL_INVITE is not set (environment only)');
	const own = await page
		.waitForFunction(
			() => {
				/** @type {any} */ let p;
				/** @type {any} */ (window).__tp.test.v1.peers.subscribe((/** @type {any} */ v) => (p = v))();
				return p?.peer?.open && p.peer.id ? p.peer.id : false;
			},
			null,
			{ timeout: 60000 }
		)
		.then((/** @type {any} */ r) => r.jsonValue());
	secrets.add(own);
	if (await linked(page)) return;
	if (INVITE_TOKEN) {
		// the link, as a person pastes it into the address bar: the app takes the token out of the URL at once
		await page.evaluate((h) => void (location.hash = h), INVITE_HASH);
		console.log('JOIN-INVITE: dialled with the invite link');
		for (const end = Date.now() + 120000; Date.now() < end && !(await linked(page)); ) await sleep(1000);
		if (!(await linked(page))) throw new Error('the invite did not let the page in within 120 s (used up, expired or revoked?)');
		console.log('JOINED');
		await sleep(6000);
		return;
	}
	const field = page.locator('input[placeholder="Enter peer ID to connect"]');
	for (const end = Date.now() + 30000; Date.now() < end && !(await field.isVisible().catch(() => false)); await sleep(250))
		for (const sel of ['#connect-squeeze-dot', '#connect-join'])
			if (await page.locator(sel).isVisible().catch(() => false)) await page.locator(sel).click().catch(() => {});
	await field.fill(SESSION);
	await page.getByRole('button', { name: 'Connect', exact: true }).click({ timeout: 90000 });
	console.log('JOIN-ASKED: the host device shows a request for this page; let it in with edit rights');
	for (const end = Date.now() + waitS * 1000; Date.now() < end && !(await linked(page)); ) await sleep(1000);
	if (!(await linked(page))) throw new Error('the host did not let the page in within ' + waitS + ' s');
	console.log('JOINED');
	await sleep(6000);
}

/** a tool call made in the joined page, in the answer shape the relay gives; like the connector's own calls it may
 * use the physics tools whatever this page's provider setting says @param {any} page */
export const pageCall = (page) => async (/** @type {string} */ tool, /** @type {any} */ args) => {
	const result = await page
		.evaluate(([t, a]) => /** @type {any} */ (window).__tp.test.v1.aiTools.executeAiTool(t, a, { physics: true }).catch((/** @type {any} */ e) => ({ error: String(e) })), [tool, args ?? {}])
		.catch((/** @type {any} */ e) => ({ error: String(e?.message ?? e) }));
	return { type: 'result', result };
};

const LOOSE = () =>
	new Promise((r) =>
		/** @type {any} */ (window).__tp.test.v1.objectsGroup.subscribe((/** @type {any} */ g) =>
			r(g ? g.children.filter((/** @type {any} */ o) => !(o.userData?.helper || o.userData?.internal) && !String(o.name || '').startsWith('__')).map((/** @type {any} */ o) => o.uuid) : [])
		)()
	);

/** an empty scene between two tasks, made by the joined page (a person's page may clear) @param {any} page @returns {Promise<number>} what is left */
export async function emptyScene(page) {
	const call = pageCall(page);
	await call('clear_scene', {});
	await sleep(2500);
	let left = /** @type {string[]} */ (await page.evaluate(LOOSE));
	for (let i = 0; i < left.length; i += 8) await call('delete_objects', { uuids: left.slice(i, i + 8) });
	if (left.length) {
		await sleep(2500);
		left = /** @type {string[]} */ (await page.evaluate(LOOSE));
	}
	return left.length;
}

/** a picture without the connect bar (it can name the session) @param {any} page @param {string} file */
export const shot = (page, file) =>
	page.screenshot({ path: file, mask: [page.locator('.connect-pill'), page.locator('#connect-group'), page.locator('input[placeholder="Enter peer ID to connect"]')] }).catch(() => {});
