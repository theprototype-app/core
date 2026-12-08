// 197-chat-actions — what fills the figures behind a chat message's action row: the size of a request by part,
// the request as plain JSON without keys or pictures, thinking tokens and cost from `usage`, the tool calls in
// order; and where Resend / Retry cut the conversation. Pure (no DOM, no stores). Imported by the chat client
// ONLY (client.js hands the assistant what it needs), so it rides the client's lazy file and adds none.
import { thinkingLevel } from './chatWaitCore.js';

/** raw request JSON kept per prompt (characters): the message list, and the tool schemas */
export const RAW_REQUEST_CAP = 400_000;
/** prompts that keep their raw request in memory (older ones keep every figure, not the JSON) */
export const RAW_KEEP_PROMPTS = 6;
/** tool calls listed by name in Details */
export const TOOL_LIST_CAP = 60;

/** @param {number} n */
const thousands = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** @param {number} n @param {string} one @param {string} many */
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
/** four characters a token: the same rough rule as the large-request note @param {number} chars */
const est = (chars) => Math.round(chars / 4);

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
