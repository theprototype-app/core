// Minimal OpenAI-compatible client for the REPL (roadmap #10 B4 → 56 C3), tool-call loop. Node 20 has
// global fetch. With `onDelta` it streams (SSE, `stream: true`) so the app's AI assistant window watches the
// reply grow; an endpoint that answers a stream request with plain JSON still works.

import { keyedFetch } from './keyedFetch.js';

/**
 * Read an SSE body into one assistant message, calling onDelta per content chunk.
 * @param {any} res @param {(t: string) => void} onDelta
 * @returns {Promise<{content: string, toolCalls: any[]}>}
 */
async function readStream(res, onDelta) {
	let content = '';
	/** index -> {id, type, function: {name, arguments}} @type {Map<number, any>} */
	const calls = new Map();
	const decoder = new TextDecoder();
	let buf = '';
	/** @param {string} line */
	const take = (line) => {
		const t = line.trim();
		if (!t.startsWith('data:')) return;
		const data = t.slice(5).trim();
		if (!data || data === '[DONE]') return;
		let j;
		try {
			j = JSON.parse(data);
		} catch {
			return;
		}
		const d = j.choices?.[0]?.delta ?? j.choices?.[0]?.message;
		if (!d) return;
		if (typeof d.content === 'string' && d.content) {
			content += d.content;
			onDelta(d.content);
		}
		for (const tc of d.tool_calls ?? []) {
			const i = Number.isInteger(tc.index) ? tc.index : calls.size;
			const c = calls.get(i) ?? { id: '', type: 'function', function: { name: '', arguments: '' } };
			if (tc.id) c.id = tc.id;
			if (tc.function?.name) c.function.name += tc.function.name;
			if (tc.function?.arguments) c.function.arguments += tc.function.arguments;
			calls.set(i, c);
		}
	};
	for await (const chunk of res.body) {
		buf += decoder.decode(chunk, { stream: true });
		let nl;
		while ((nl = buf.indexOf('\n')) >= 0) {
			take(buf.slice(0, nl));
			buf = buf.slice(nl + 1);
		}
	}
	if (buf) take(buf);
	const toolCalls = [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([i, c]) => ({ ...c, id: c.id || 'call_' + i }));
	return { content, toolCalls };
}

/**
 * @param {Object} cfg @param {string} cfg.apiUrl @param {string} cfg.apiKey @param {string} cfg.model
 * @param {any[]} messages @param {any[]} tools
 * @param {((t: string) => void) | undefined} [onDelta] stream, calling this per content chunk
 * @returns {Promise<{content:string, toolCalls:any[]}>}
 */
export async function chatOnce(cfg, messages, tools, onDelta) {
	const base = cfg.apiUrl.replace(/\/+$/, '');
	const res = await keyedFetch(base + '/chat/completions', {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			...(cfg.apiKey ? { Authorization: 'Bearer ' + cfg.apiKey } : {})
		},
		body: JSON.stringify({
			model: cfg.model,
			messages,
			tools: tools && tools.length ? tools.map((t) => ({ type: 'function', function: t })) : undefined,
			tool_choice: tools && tools.length ? 'auto' : undefined,
			stream: onDelta ? true : undefined
		})
	});
	if (!res.ok) {
		const body = await res.text().catch(() => '');
		throw new Error('API ' + res.status + ': ' + body.slice(0, 300));
	}
	if (onDelta && /text\/event-stream/i.test(res.headers.get('content-type') || '')) return readStream(res, onDelta);
	const json = await res.json();
	const msg = json.choices && json.choices[0] && json.choices[0].message;
	const content = (msg && msg.content) || '';
	if (onDelta && content) onDelta(content);
	return { content, toolCalls: (msg && msg.tool_calls) || [] };
}

/** A tool result that carries pictures: `{ [TOOL_IMAGES]: [{data, mimeType}], text }` (the repl's screenshot). */
export const TOOL_IMAGES = Symbol('toolImages');
/** the text that heads the user message a tool's pictures ride in (chat tool messages carry text only) */
export const SHOT_LEAD = '[screenshot] the picture your screenshot call returned';

/** Does an endpoint error say the model refused image input? @param {string} msg */
export function isImageRefusal(msg) {
	return /image|vision|content/i.test(msg) && !/^API 401/.test(msg);
}

/**
 * Tool-call agent loop.
 * @param {Object} opts
 * @param {any} opts.cfg
 * @param {any[]} opts.messages   mutated with the turn
 * @param {any[]} opts.tools
 * @param {(name:string, args:any)=>any} opts.executeTool may return a Promise
 * @param {(name:string, args:any)=>void} [opts.onTool]
 * @param {(t: string, round: number) => void} [opts.onDelta] stream the reply (round = which model call)
 * @param {(result: any) => boolean} [opts.stopOn] a tool result that ends the turn (56 C6: Stop → cancelled)
 * @param {number} [opts.maxIterations] model calls in this turn (default 12)
 * @param {(n: number) => void} [opts.onCap] the turn ran out of model calls with the model still calling tools
 * @param {(msg: string) => any[] | void} [opts.onImagesRefused] the endpoint refused the pictures tool results
 *   carried: they are replaced by a line of text and the call is made again once; may answer the tools to use next
 * @returns {Promise<string>}
 */
export async function runChat({ cfg, messages, tools, executeTool, onTool, onDelta, stopOn, maxIterations = 12, onCap, onImagesRefused }) {
	let final = '';
	let capped = true;
	let tried = false;
	for (let i = 0; i < maxIterations; i++) {
		let reply;
		try {
			reply = await chatOnce(cfg, messages, tools, onDelta ? (t) => onDelta(t, i) : undefined);
		} catch (e) {
			const msg = String(/** @type {any} */ (e).message || e);
			if (tried || !isImageRefusal(msg) || !dropToolImages(messages)) throw e;
			tried = true;
			tools = (onImagesRefused && onImagesRefused(msg)) || tools;
			reply = await chatOnce(cfg, messages, tools, onDelta ? (t) => onDelta(t, i) : undefined);
		}
		const { content, toolCalls } = reply;
		final = content;
		if (!toolCalls.length) {
			if (content) messages.push({ role: 'assistant', content });
			capped = false;
			break;
		}
		messages.push({ role: 'assistant', content: content || null, tool_calls: toolCalls });
		let stopped = false;
		/** @type {any[]} pictures from this round's tools: they follow the tool messages as one user message */
		const pictures = [];
		for (const call of toolCalls) {
			if (stopped) {
				messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ error: 'cancelled', cancelled: true }) });
				continue;
			}
			let args = {};
			try {
				args = call.function.arguments ? JSON.parse(call.function.arguments) : {};
			} catch {
				messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ error: 'invalid JSON arguments' }) });
				continue;
			}
			if (onTool) onTool(call.function.name, args);
			let result;
			try {
				result = await executeTool(call.function.name, args);
			} catch (e) {
				result = { error: /** @type {any} */ (e).message };
			}
			if (result && Array.isArray(result[TOOL_IMAGES])) {
				for (const im of result[TOOL_IMAGES]) pictures.push({ type: 'image_url', image_url: { url: 'data:' + (im.mimeType || 'image/png') + ';base64,' + im.data } });
				messages.push({ role: 'tool', tool_call_id: call.id, content: String(result.text ?? '') });
			} else messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result ?? { ok: true }) });
			if (stopOn && stopOn(result)) stopped = true;
		}
		if (pictures.length) messages.push({ role: 'user', content: [{ type: 'text', text: SHOT_LEAD + (pictures.length > 1 ? 's (' + pictures.length + ')' : '') + '.' }, ...pictures] });
		if (stopped) {
			final = '';
			capped = false;
			break;
		}
	}
	if (capped && onCap) onCap(maxIterations);
	return final;
}

/**
 * Replace the pictures tool results put into the transcript with a line of text (a model that cannot see).
 * @param {any[]} messages @returns {boolean} whether there were any
 */
export function dropToolImages(messages) {
	let any = false;
	for (const m of messages) {
		if (m.role !== 'user' || !Array.isArray(m.content) || m.content[0]?.text?.startsWith(SHOT_LEAD) !== true) continue;
		m.content = '[screenshot] a picture was taken here, but this model cannot see images: use the camera and frame text of the screenshot answer, or list_scene';
		any = true;
	}
	return any;
}

/**
 * Does the endpoint's model take images? Asked once at repl start, from what the endpoint says about the model:
 * OpenRouter-style `architecture.input_modalities` / `input_modalities` / `modalities` and `capabilities` on
 * GET /models, LM Studio's `type: "vlm"` (GET /api/v0/models), Ollama's `capabilities` (POST /api/show) and
 * llama.cpp's `modalities.vision` (GET /props). An endpoint that says nothing is `null`: unknown.
 * @param {{apiUrl: string, apiKey?: string, model: string}} cfg
 * @param {{fetch?: typeof fetch, timeoutMs?: number}} [io]
 * @returns {Promise<{images: boolean | null, why: string}>}
 */
export async function modelTakesImages(cfg, io = {}) {
	const f = io.fetch ?? fetch;
	const ms = io.timeoutMs ?? 3000;
	const base = cfg.apiUrl.replace(/\/+$/, '');
	const root = base.replace(/\/v1$/, '');
	const headers = { 'Content-Type': 'application/json', ...(cfg.apiKey ? { Authorization: 'Bearer ' + cfg.apiKey } : {}) };
	/** @param {string} url @param {any} [body] */
	const get = async (url, body) => {
		try {
			const res = await keyedFetch(url, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(ms) }, f);
			return res.ok ? await res.json() : null;
		} catch {
			return null;
		}
	};
	/** @param {any} m @returns {boolean | null} */
	const fromEntry = (m) => {
		if (!m || typeof m !== 'object') return null;
		const mods = m.architecture?.input_modalities ?? m.input_modalities ?? m.modalities?.input ?? m.modalities;
		if (Array.isArray(mods)) return mods.some((x) => /image|vision/i.test(String(x)));
		if (Array.isArray(m.capabilities)) return m.capabilities.some((x) => /vision|image/i.test(String(x)));
		if (m.capabilities && typeof m.capabilities === 'object') {
			const c = m.capabilities;
			if (typeof c.vision === 'boolean') return c.vision;
			if (typeof c.image_input === 'boolean') return c.image_input;
		}
		if (typeof m.type === 'string' && /^(vlm|llm)$/i.test(m.type)) return /^vlm$/i.test(m.type);
		return null;
	};
	/** @param {any} list */
	const find = (list) => (Array.isArray(list?.data) ? list.data : Array.isArray(list) ? list : []).find((/** @type {any} */ m) => m && (m.id === cfg.model || m.name === cfg.model || m.model === cfg.model));
	const say = (/** @type {boolean} */ yes, /** @type {string} */ src) => ({ images: yes, why: cfg.model + (yes ? ' takes images' : ' does not take images') + ' (' + src + ')' });

	let v = fromEntry(find(await get(base + '/models')));
	if (v !== null) return say(v, 'the endpoint\'s model list');
	v = fromEntry(find(await get(root + '/api/v0/models')));
	if (v !== null) return say(v, 'LM Studio\'s model list');
	const show = await get(root + '/api/show', { model: cfg.model });
	if (show && Array.isArray(show.capabilities)) return say(show.capabilities.includes('vision'), 'Ollama\'s model card');
	const props = await get(root + '/props');
	if (props && props.modalities && typeof props.modalities.vision === 'boolean') return say(props.modalities.vision, 'llama.cpp\'s props');
	return { images: null, why: 'the endpoint does not say whether ' + cfg.model + ' takes images' };
}
