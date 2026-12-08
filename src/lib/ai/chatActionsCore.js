// 197-chat-actions — the action row under each chat message (Copy, Details, Raw, Resend / Retry): the pure part.
// What one request weighed (an estimate by part), the request as plain JSON without keys or pictures, the words of
// the Details panels and of the one-line summary, and where a resend cuts the conversation. A leaf: no DOM, no
// stores, nothing imported but the wait core's level names (the redactor is handed in: its tables stay off the
// boot path).
import { thinkingLevel } from './chatWaitCore.js';

/** raw request JSON kept per prompt (characters): the message list, and the tool schemas */
export const RAW_REQUEST_CAP = 400_000;
/** prompts that keep their raw request in memory (older ones keep every figure, not the JSON) */
export const RAW_KEEP_PROMPTS = 6;
/** tool calls listed by name in Details */
export const TOOL_LIST_CAP = 60;

/** 312 -> "312", 78412 -> "78.4k", 1234567 -> "1.23M" @param {number} n */
export function compactCount(n) {
	const v = Math.max(0, Math.round(Number(n) || 0));
	if (v < 1000) return String(v);
	if (v < 99950) return (v / 1000).toFixed(1) + 'k';
	if (v < 999500) return Math.round(v / 1000) + 'k';
	return (v / 1e6).toFixed(2) + 'M';
}
/** @param {number} n */
const thousands = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** @param {number} ms */
const seconds = (ms) => (ms < 9950 ? (ms / 1000).toFixed(1) : String(Math.round(ms / 1000))) + ' s';
/** @param {number} n @param {string} one @param {string} many */
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
/** four characters a token: the same rough rule as the large-request note @param {number} chars */
const est = (chars) => Math.round(chars / 4);

/** @param {string} text */
export function countWords(text) {
	const m = String(text ?? '')
		.trim()
		.match(/\S+/g);
	return m ? m.length : 0;
}

/**
 * @typedef {object} SentParts what the prompt's FIRST request weighed, in estimated tokens (characters / 4)
 * @property {number} system
 * @property {number} tools the tool schemas
 * @property {number} toolCount
 * @property {number} history every earlier turn
 * @property {number} scene the scene summary sent with this message
 * @property {number} message the person's own words
 * @property {number} pictures how many pictures ride this request (their tokens are the provider's count: not in total)
 * @property {number} pictureBytes
 * @property {number} total system + tools + history + scene + message
 */

/** @param {any} content @returns {{chars: number, pictures: number, bytes: number}} */
function weigh(content) {
	if (typeof content === 'string') return { chars: content.length, pictures: 0, bytes: 0 };
	const out = { chars: 0, pictures: 0, bytes: 0 };
	if (!Array.isArray(content)) return out;
	for (const part of content) {
		if (part?.type === 'image_url') {
			out.pictures++;
			const url = String(part.image_url?.url ?? '');
			const at = url.indexOf('base64,');
			out.bytes += at >= 0 ? Math.round(((url.length - at - 7) * 3) / 4) : 0;
		} else if (typeof part?.text === 'string') out.chars += part.text.length;
	}
	return out;
}

/**
 * The size of one chat request by part. The LAST user message is "this message": `sceneChars` of it are the scene
 * summary the app put in front of the person's words.
 * @param {{messages?: any[], tools?: any[]}} body @param {number} [sceneChars] @returns {SentParts}
 */
export function requestParts(body, sceneChars = 0) {
	const messages = Array.isArray(body?.messages) ? body.messages : [];
	let lastUser = -1;
	for (let i = messages.length - 1; i >= 0; i--)
		if (messages[i]?.role === 'user') {
			lastUser = i;
			break;
		}
	let system = 0,
		history = 0,
		scene = 0,
		message = 0,
		pictures = 0,
		pictureBytes = 0;
	messages.forEach((m, i) => {
		const w = weigh(m?.content);
		// a tool turn's calls are part of what is sent
		const calls = m?.tool_calls ? JSON.stringify(m.tool_calls).length : 0;
		pictures += w.pictures;
		pictureBytes += w.bytes;
		if (m?.role === 'system') system += w.chars;
		else if (i === lastUser) {
			scene = Math.max(0, Math.min(w.chars, Math.round(sceneChars) || 0));
			message = w.chars - scene;
		} else history += w.chars + calls;
	});
	const tools =
		Array.isArray(body?.tools) && body.tools.length ? JSON.stringify(body.tools).length : 0;
	const p = {
		system: est(system),
		tools: est(tools),
		toolCount: Array.isArray(body?.tools) ? body.tools.length : 0,
		history: est(history),
		scene: est(scene),
		message: est(message),
		pictures,
		pictureBytes,
		total: 0
	};
	p.total = p.system + p.tools + p.history + p.scene + p.message;
	return p;
}

/** @type {any[]|null} */
let toolsSeen = null;
let toolsText = '';

/**
 * The request as plain JSON for the Raw panel. Headers are never part of it (the key travels there); a key-like
 * field or token inside the body is redacted; a picture is its size, not its bytes; the tool schemas come apart
 * so the panel can fold them.
 * @param {any} body @param {(raw: any, cap?: number) => string} redact errorMap.redactRaw
 * @returns {{request: string, tools: string}}
 */
export function rawRequest(body, redact) {
	const { tools, ...rest } = body ?? {};
	const shown = {
		...rest,
		messages: (Array.isArray(rest.messages) ? rest.messages : []).map((/** @type {any} */ m) =>
			Array.isArray(m?.content)
				? {
						...m,
						content: m.content.map((/** @type {any} */ part) =>
							part?.type === 'image_url'
								? {
										type: 'image_url',
										image_url: {
											url:
												'[picture, ' +
												Math.max(1, Math.round(weigh([part]).bytes / 1024)) +
												' KB, not shown]'
										}
									}
								: part
						)
					}
				: m
		),
		...(Array.isArray(tools) && tools.length
			? { tools: '[' + plural(tools.length, 'tool schema', 'tool schemas') + ', listed apart]' }
			: {})
	};
	if (Array.isArray(tools) && tools.length) {
		// the same list for every request of a prompt: one string for all of them
		if (tools !== toolsSeen) {
			toolsSeen = tools;
			toolsText = redact(tools, RAW_REQUEST_CAP);
		}
	}
	return {
		request: redact(shown, RAW_REQUEST_CAP),
		tools: Array.isArray(tools) && tools.length ? toolsText : ''
	};
}

/** "Thinking" as the provider row has it @param {{thinking?: string, thinkingBudget?: number}|null|undefined} config */
export function thinkingLabel(config) {
	const level = thinkingLevel(config?.thinking);
	const b = config?.thinkingBudget;
	const budget =
		typeof b === 'number' && Number.isFinite(b) && b > 0
			? ' · budget ' + thousands(b) + ' tokens'
			: '';
	return (level === 'default' ? 'provider default' : level) + budget;
}

/** tokens a second while the answer was arriving (null: not streamed, or too short to say) @param {any} s */
export function tokensPerSecond(s) {
	if (!s || !s.outTokens || !s.streamMs || s.streamMs < 250) return null;
	return s.outTokens / (s.streamMs / 1000);
}

/** tokens in, as the line says them: the provider's count, else the estimate with a "~" @param {any} s */
function tokensIn(s) {
	if (s.inTokens !== null && s.inTokens !== undefined) return compactCount(s.inTokens);
	return s.sent ? '~' + compactCount(s.sent.total) : null;
}

/**
 * The one-line summary under a reply: "78.4k in / 312 out · 12.1 s · 3 tools".
 * @param {any} s ReplyStats @returns {string}
 */
export function summaryLine(s) {
	if (!s) return '';
	const parts = [];
	const i = tokensIn(s);
	if (i !== null || s.outTokens != null)
		parts.push(
			(i ?? '?') + ' in / ' + (s.outTokens != null ? compactCount(s.outTokens) : '?') + ' out'
		);
	parts.push(seconds(s.totalMs || 0));
	if (s.toolCalls) parts.push(plural(s.toolCalls, 'tool', 'tools'));
	if (s.retries) parts.push(plural(s.retries, 'retry', 'retries'));
	if (s.end === 'stopped') parts.push('stopped');
	else if (s.end === 'error') parts.push('error');
	return parts.join(' · ');
}

/** The one-line summary under a sent message: "12 words · 78.4k tokens sent". @param {any} s @param {string} text */
export function sentSummary(s, text) {
	const parts = [plural(countWords(text), 'word', 'words')];
	const i = s ? tokensIn(s) : null;
	if (i !== null) parts.push(i + ' tokens sent');
	return parts.join(' · ');
}

/** @typedef {[string, string]} DetailRow a label and its value (the value may hold line breaks) */

/**
 * Details of a SENT message.
 * @param {any} s ReplyStats of its prompt (null: a message from a saved chat, or one still running)
 * @param {string} text @param {number} [pictures] @returns {DetailRow[]}
 */
export function sentDetails(s, text, pictures = 0) {
	const t = String(text ?? '');
	/** @type {DetailRow[]} */
	const rows = [
		[
			'Message',
			plural(countWords(t), 'word', 'words') +
				' · ' +
				plural(t.length, 'character', 'characters') +
				(pictures ? ' · ' + plural(pictures, 'picture', 'pictures') : '')
		]
	];
	if (!s) return rows;
	rows.push([
		'Tokens sent',
		s.inTokens != null
			? thousands(s.inTokens) +
				(s.requests > 1 ? ' over ' + s.requests + ' requests' : '') +
				' (the provider’s count)'
			: 'not reported by the provider'
	]);
	const p = s.sent;
	if (p) {
		rows.push([
			'Estimate',
			'~' +
				compactCount(p.total) +
				' in the first request: system ' +
				compactCount(p.system) +
				' · tools ' +
				compactCount(p.tools) +
				' (' +
				p.toolCount +
				')' +
				' · history ' +
				compactCount(p.history) +
				' · scene ' +
				compactCount(p.scene) +
				' · message ' +
				compactCount(p.message)
		]);
		if (p.pictures)
			rows.push([
				'Attachments',
				plural(p.pictures, 'picture', 'pictures') +
					', ' +
					Math.max(1, Math.round(p.pictureBytes / 1024)) +
					' KB (the provider counts their tokens; not in the estimate)'
			]);
	}
	rows.push(['Model', s.model ? s.provider + ' · ' + s.model : s.provider]);
	if (s.host) rows.push(['Endpoint', s.host]);
	if (s.thinking) rows.push(['Thinking', s.thinking]);
	return rows;
}

/** @param {string|null|undefined} finish @param {any} s */
function stopReason(finish, s) {
	if (s.end === 'stopped') return 'stopped by you';
	if (s.end === 'error')
		return (
			'error' +
			(s.status ? ' (' + s.status + ')' : '') +
			(finish ? ', finish reason ' + finish : '')
		);
	return finish || 'not given';
}

/** Details of a REPLY (or of the error / stop line that ended it). @param {any} s ReplyStats @returns {DetailRow[]} */
export function replyDetails(s) {
	if (!s) return [];
	/** @type {DetailRow[]} */
	const rows = [];
	rows.push([
		'Tokens out',
		s.outTokens != null
			? thousands(s.outTokens) +
				(s.thinkTokens ? ' (thinking ' + thousands(s.thinkTokens) + ')' : '')
			: 'not reported by the provider'
	]);
	if (s.firstMs != null) rows.push(['First token', seconds(s.firstMs)]);
	rows.push(['Total time', seconds(s.totalMs || 0)]);
	const tps = tokensPerSecond(s);
	if (tps !== null)
		rows.push([
			'Speed',
			(tps < 10 ? tps.toFixed(1) : String(Math.round(tps))) + ' tokens/s while it wrote'
		]);
	if (s.toolCalls) {
		const list = Array.isArray(s.tools) ? s.tools : [];
		const lines = list.map(
			(/** @type {any} */ c) =>
				c.name + ' · ' + (c.ok ? 'ok' : 'failed') + ' · ' + seconds(c.ms || 0)
		);
		if (s.toolCalls > list.length && list.length)
			lines.push('… and ' + (s.toolCalls - list.length) + ' more');
		rows.push(['Tool calls', String(s.toolCalls) + (lines.length ? '\n' + lines.join('\n') : '')]);
	}
	if (s.retries) rows.push(['Retries', String(s.retries)]);
	if (s.errors) rows.push(['Errors', String(s.errors)]);
	rows.push(['Stop reason', stopReason(s.finish, s)]);
	if (typeof s.cost === 'number' && Number.isFinite(s.cost) && s.cost > 0)
		rows.push([
			'Cost',
			'$' +
				(s.cost < 0.01 ? s.cost.toFixed(4) : s.cost.toFixed(2)) +
				' (as the provider reports it)'
		]);
	return rows;
}

/** the Details panel as text, for its Copy button @param {DetailRow[]} rows @param {string} [head] */
export function detailsText(rows, head = '') {
	return (
		(head ? head + '\n' : '') +
		rows.map(([k, v]) => k + ': ' + String(v).replace(/\n/g, '\n  ')).join('\n')
	);
}

/** the Raw panel as text, for its Copy button: a sent message shows the request, a reply the response or error
 * @param {any} s ReplyStats @param {boolean} sent */
export function rawText(s, sent) {
	if (!s) return '';
	if (!sent) return String(s.raw ?? '');
	return [
		s.rawRequest ? '// request\n' + s.rawRequest : '',
		s.rawTools ? '// tools\n' + s.rawTools : ''
	]
		.filter(Boolean)
		.join('\n\n');
}

/** add what one response's `usage` says beyond the two counts: thinking tokens, and a cost where the provider
 * sends one @param {any} stats @param {any} usage */
export function addUsageExtras(stats, usage) {
	if (!stats || !usage || typeof usage !== 'object') return;
	const think = Number(
		usage.completion_tokens_details?.reasoning_tokens ??
			usage.output_tokens_details?.reasoning_tokens
	);
	if (Number.isFinite(think) && think > 0) stats.thinkTokens = (stats.thinkTokens ?? 0) + think;
	const cost = Number(usage.cost);
	if (typeof usage.cost === 'number' && Number.isFinite(cost) && cost > 0)
		stats.cost = (stats.cost ?? 0) + cost;
}

/** one finished tool call for the Details list @param {any} stats @param {string} name @param {boolean} ok @param {number} ms */
export function addToolRun(stats, name, ok, ms) {
	if (!stats) return;
	if (!Array.isArray(stats.tools)) stats.tools = [];
	if (stats.tools.length < TOOL_LIST_CAP)
		stats.tools.push({ name: String(name), ok: !!ok, ms: Math.max(0, Math.round(ms)) });
}

/** the row of the sent message a row belongs to (-1: none) @param {{role: string}[]} list @param {number} index */
export function sentRowOf(list, index) {
	for (let i = Math.min(index, list.length - 1); i >= 0; i--)
		if (list[i]?.role === 'user') return i;
	return -1;
}

/**
 * Cut the API transcript for a resend: drop the `nth` user turn from the end (1 = the newest) and all after it.
 * A turn older than the transcript's window is not in it any more: the model then starts from an empty transcript
 * (the window keeps its earlier rows).
 * @param {any[]} history @param {number} nth @returns {any[]}
 */
export function cutTranscript(history, nth) {
	let seen = 0;
	for (let i = history.length - 1; i >= 0; i--) {
		if (history[i]?.role !== 'user') continue;
		if (++seen === nth) return history.slice(0, i);
	}
	return [];
}

/**
 * Raw request JSON is big: only the newest prompts keep theirs. Rows of one prompt share one stats object, and
 * still do afterwards.
 * @template {{stats?: any}} T @param {T[]} list @param {number} [keep] @returns {T[]}
 */
export function trimRawRequests(list, keep = RAW_KEEP_PROMPTS) {
	const seen = new Map();
	let changed = false;
	for (let i = list.length - 1; i >= 0; i--) {
		const s = list[i]?.stats;
		if (!s || seen.has(s)) continue;
		if (seen.size >= keep && (s.rawRequest || s.rawTools)) {
			const { rawRequest: _r, rawTools: _t, ...rest } = s;
			seen.set(s, rest);
			changed = true;
		} else seen.set(s, s);
	}
	return changed
		? list.map((m) =>
				m?.stats && seen.get(m.stats) !== m.stats ? { ...m, stats: seen.get(m.stats) } : m
			)
		: list;
}

/** a chat row's pictures back in the composer's shape (only those still held as data on this row)
 * @param {{images?: {url?: string, name?: string}[]}|null|undefined} row
 * @returns {{mimeType: string, data: string, name: string}[]} */
export function rowPictures(row) {
	const out = [];
	for (const p of row?.images ?? []) {
		const m = /^data:([^;,]+);base64,(.+)$/s.exec(String(p?.url ?? ''));
		if (m) out.push({ mimeType: m[1], data: m[2], name: String(p?.name ?? 'picture') });
	}
	return out;
}
