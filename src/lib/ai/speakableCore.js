// Spoken replies (lane fw-voice-replies): the PURE half. It turns an assistant's reply into words worth saying
// out loud, cuts a STREAMED reply into sentences as they complete, and picks the language and the voice.
// A LEAF: imports nothing (unit-tested in tests/unit/speakable.test.js). tts.js holds the config and the
// engines, ttsPlayback.js the one queue.
//
// The rules, in one place:
//   - never spoken: code blocks, JSON, ids (uuids, long hex), URLs, tables, tool-call text, markdown marks, emoji;
//   - one sentence = one utterance / one request (Chrome cuts a long utterance at about 15 s, and a short one
//     stops at once), so a sentence longer than SENTENCE_MAX is cut at a comma or a space;
//   - a streamed reply speaks at its FIRST complete sentence: a sentence is complete when its end mark is followed
//     by white space (so "0.8" and "v1.92" never end one) or when the reply is final;
//   - 'short' says the first two sentences, 'full' the whole reply up to a cap: nobody is read a page.

/** how much of one reply is spoken, by the setting's two choices */
export const SPEAK_LIMITS = Object.freeze({
	short: Object.freeze({ sentences: 2, chars: 320 }),
	full: Object.freeze({ sentences: 40, chars: 1500 })
});
/** a sentence shorter than this joins the next one ("OK." is not worth its own request) */
export const SENTENCE_MIN = 12;
/** a sentence longer than this is cut at a comma or a space */
export const SENTENCE_MAX = 220;
/** the languages a voice is chosen for; anything else is 'other' (spoken only by a browser voice of its own) */
export const VOICE_LANGS = /** @type {const} */ (['en', 'ru']);

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
/** an id nobody says: 10+ characters of hex or of mixed letters and digits with no vowel pattern (a hash, a key) */
const LONG_HEX = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{10,}\b/gi;
const URL = /\b(?:https?:\/\/|www\.)[^\s<>()]*[^\s<>().,;:!?'"»]/gi;
const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]/gu;
/** tool-call markup a model may leak into its text (ai/toolCallText.js strips the app's own; these are the usual others) */
const TOOL_BLOCK = /<(tool_call|tool_use|function_call|function|invoke|thinking|think)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi;
const TAG = /<\/?[a-z][a-z0-9_-]*(?:\s[^<>]*)?>/gi;

/** a line that is data, not speech: JSON, a table row, a rule, a tool activity line @param {string} line */
function dataLine(line) {
	const t = line.trim();
	if (!t) return false;
	if (/^[[{]/.test(t) && /["':]|[\]}],?$/.test(t)) return true; // JSON that starts a line
	if (/^[\]}]+,?$/.test(t)) return true;
	if (/^"[^"]*"\s*:/.test(t)) return true; // a JSON member on its own line
	if (/^\|.*\|$/.test(t) || /^[|:\-\s]{3,}$/.test(t)) return true; // a table row, a rule
	if (/^[=*_~-]{3,}$/.test(t)) return true;
	if (/^[\u2699\u{1F527}▶→]/u.test(t)) return true; // a tool activity line (a gear, a wrench, an arrow)
	return false;
}

/**
 * The words of a reply worth saying. Line ends are kept (each is a sentence end for the cutter).
 * While a reply still streams, an unclosed code fence hides everything after it.
 * @param {unknown} text @returns {string}
 */
export function speakableText(text) {
	return cleanReply(text).text;
}

/**
 * speakableText plus `closed`: the source went on after the last line worth saying (a line end, a code fence, data),
 * so that line is complete even while the reply still streams.
 * @param {unknown} text @returns {{text: string, closed: boolean}}
 */
export function cleanReply(text) {
	let s = String(text ?? '').replace(/\r\n?/g, '\n');
	// code fences: closed ones go, an open one takes the rest (its end has not arrived yet)
	s = s.replace(/(^|\n)[ \t]*(```|~~~)[^\n]*\n[\s\S]*?(?:\n[ \t]*\2[ \t]*(?=\n|$)|$)/g, '$1');
	s = s.replace(TOOL_BLOCK, ' ').replace(TAG, ' ');
	// inline JSON objects: {"a": 1}
	s = s.replace(/\{[^{}\n]*"[^{}\n]*:[^{}\n]*\}/g, ' ');
	s = s
		.split('\n')
		.filter((line) => !dataLine(line))
		.map((line) =>
			line
				.replace(/^\s{0,3}#{1,6}\s+/, '') // heading
				.replace(/^\s*>+\s?/, '') // quote
				.replace(/^\s*(?:[-*+•]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?/, '') // list marker, task box
		)
		.join('\n');
	s = s.replace(/!\[[^\]\n]*\]\([^)\n]*\)?/g, ' '); // image
	s = s.replace(/\[([^\]\n]*)\]\([^)\n]*\)?/g, '$1'); // link: its text
	s = s.replace(URL, ' ');
	// inline code: a plain word or two stays ("the `speed` field"), anything with symbols goes
	s = s.replace(/`([^`\n]*)`/g, (_, code) => (/^[\p{L}\p{N}][\p{L}\p{N} _-]{0,30}$/u.test(code) ? code.replace(/_/g, ' ') : ' '));
	s = s.replace(UUID, ' ').replace(LONG_HEX, ' ');
	s = s.replace(EMOJI, '');
	s = s.replace(/(\*\*|__|~~|\*|`)/g, '').replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,;:!?]|$)/g, '$1$2');
	s = s.replace(/[[\]{}<>|\\^]/g, ' ');
	// what the removals left behind: empty brackets, a space before a mark, doubled marks
	s = s.replace(/\(\s*\)/g, ' ').replace(/[ \t]+([.,;:!?…])/g, '$1').replace(/([,;:])(?:\s*[,;:])+/g, '$1');
	const lines = s.split('\n').map((line) => line.replace(/[ \t]+/g, ' ').trim());
	const worth = lines.map((line) => /[\p{L}\p{N}]/u.test(line));
	return { text: lines.filter((_, i) => worth[i]).join('\n'), closed: worth.lastIndexOf(true) < lines.length - 1 };
}

/** words whose full stop does not end a sentence (compared lower case, without the stop) */
const ABBREVIATIONS = new Set(['e.g', 'i.e', 'eg', 'ie', 'etc', 'vs', 'mr', 'mrs', 'ms', 'dr', 'prof', 'st', 'no', 'fig', 'approx', 'т.е', 'т.к', 'т.д', 'т.п', 'т', 'д', 'п', 'напр', 'см', 'рис', 'г', 'гг', 'ул', 'им', 'др', 'пр', 'руб', 'тыс', 'млн']);

/** does the full stop at `at` end a sentence? @param {string} s @param {number} at */
function stopEnds(s, at) {
	const before = s.slice(Math.max(0, at - 12), at);
	const word = (/[\p{L}.]+$/u.exec(before)?.[0] ?? '').toLowerCase();
	if (!word) return true; // "… 5." ends one (a list number never reaches here: its marker is stripped)
	if (ABBREVIATIONS.has(word)) return false;
	if (/^\p{L}$/u.test(word)) return false; // an initial: "A. Smith", "А. Пушкин"
	return true;
}

/** cut one long sentence at commas or spaces, every piece at most SENTENCE_MAX @param {string} sentence @returns {string[]} */
function cutLong(sentence) {
	/** @type {string[]} */
	const out = [];
	let rest = sentence;
	while (rest.length > SENTENCE_MAX) {
		const head = rest.slice(0, SENTENCE_MAX);
		let at = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; '), head.lastIndexOf(': '), head.lastIndexOf(' — '), head.lastIndexOf(' - '));
		if (at < SENTENCE_MAX * 0.4) at = head.lastIndexOf(' ');
		if (at < 1) at = SENTENCE_MAX - 1;
		out.push(rest.slice(0, at + 1).trim());
		rest = rest.slice(at + 1).trim();
	}
	if (rest) out.push(rest);
	return out;
}

/**
 * The complete sentences of a (cleaned) text. While `final` is false the unfinished tail is held back: a
 * sentence counts only once white space follows its end mark, and the last line only once its line end has arrived.
 * @param {string} clean a speakableText() result @param {boolean} [final]
 * @returns {string[]}
 */
export function splitSentences(clean, final = true) {
	/** @type {string[]} */
	const out = [];
	let held = '';
	/** @param {string} piece @param {boolean} [flush] */
	const take = (piece, flush = false) => {
		const text = (held ? held + ' ' : '') + piece.trim();
		if (!text) return;
		if (text.length < SENTENCE_MIN && !flush) {
			held = text; // too short alone: it joins what follows
			return;
		}
		held = '';
		out.push(...cutLong(text));
	};
	const lines = clean.split('\n');
	for (let n = 0; n < lines.length; n++) {
		const line = lines[n];
		const lastLine = n === lines.length - 1;
		let start = 0;
		for (let i = 0; i < line.length; i++) {
			const c = line[i];
			if (c !== '.' && c !== '!' && c !== '?' && c !== '…') continue;
			let end = i + 1;
			while (end < line.length && /[.!?…]/.test(line[end])) end++;
			while (end < line.length && /["'»”’)]/.test(line[end])) end++;
			if (end < line.length && !/\s/.test(line[end])) continue; // "0.8", "v1.92", "file.js"
			if (end >= line.length && lastLine && !final) break; // the stream may still add "5" to "1."
			if (c === '.' && end === i + 1 && !stopEnds(line, i)) continue;
			take(line.slice(start, end));
			start = end;
			i = end - 1;
		}
		const tail = line.slice(start).trim();
		// a line end is a sentence end, except on the last line of a reply that still streams
		if (tail && (!lastLine || final)) take(tail);
	}
	if (held && final) {
		// the reply ended on a short piece: it joins the sentence before it, or stands alone
		if (out.length && out[out.length - 1].length + held.length < SENTENCE_MAX) out[out.length - 1] += ' ' + held;
		else out.push(held);
	}
	return out;
}

/**
 * One reply's cutter: feed it the FULL text so far each time the stream grows; it answers the sentences that
 * became complete since the last call, until the limit of `mode` is reached. A lost partial is harmless.
 * @param {{mode?: 'short' | 'full'}} [opts]
 */
export function createReplyCutter(opts = {}) {
	const limit = SPEAK_LIMITS[opts.mode === 'full' ? 'full' : 'short'];
	let given = 0;
	let chars = 0;
	let done = false;
	return {
		/** nothing more will be spoken of this reply */
		get done() {
			return done;
		},
		/** @param {unknown} fullText @param {boolean} [final] @returns {string[]} */
		feed(fullText, final = false) {
			if (done) return [];
			const clean = cleanReply(fullText);
			const all = splitSentences(clean.text + (clean.closed ? '\n' : ''), final);
			/** @type {string[]} */
			const fresh = [];
			while (given < all.length) {
				const sentence = all[given];
				// the first sentence is always said (cutLong keeps it under SENTENCE_MAX); later ones must fit the cap
				if (given >= limit.sentences || (given > 0 && chars + sentence.length > limit.chars)) {
					done = true;
					break;
				}
				fresh.push(sentence);
				chars += sentence.length;
				given++;
			}
			if (final) done = true;
			return fresh;
		}
	};
}

/**
 * The language a text is spoken in, by its script: 'ru' when more than 30% of its letters are Cyrillic, 'en' when
 * Latin letters lead, 'other' for any other script, '' when it has no letters ("42.").
 * @param {unknown} text @returns {'en' | 'ru' | 'other' | ''}
 */
export function detectLang(text) {
	const s = String(text ?? '');
	const letters = (s.match(/\p{L}/gu) ?? []).length;
	if (!letters) return '';
	const cyrillic = (s.match(/[Ѐ-ӿ]/g) ?? []).length;
	if (cyrillic / letters > 0.3) return 'ru';
	const latin = (s.match(/[A-Za-zÀ-ɏ]/g) ?? []).length;
	return latin >= letters - latin - cyrillic ? 'en' : 'other';
}

/** 'ru-RU', 'ru_RU' (Android), 'RU' -> 'ru' @param {unknown} tag */
export const langOf = (tag) =>
	String(tag ?? '')
		.toLowerCase()
		.split(/[-_]/)[0];

/**
 * The browser voice for a language. A chosen voice (by its voiceURI or name) wins when the device still has it AND
 * it speaks that language; otherwise the device's default voice for the language, then an on-device one, then the
 * first. null = this device has no voice for the language (the caller stays silent and says so in the hint).
 * @template {{voiceURI?: string, name?: string, lang?: string, localService?: boolean, default?: boolean}} V
 * @param {readonly V[]} voices @param {string} lang 'en' | 'ru' | … @param {string} [chosen] @returns {V | null}
 */
export function pickVoice(voices, lang, chosen = '') {
	const mine = (voices ?? []).filter((v) => langOf(v.lang) === lang);
	if (!mine.length) return null;
	if (chosen) {
		const hit = mine.find((v) => v.voiceURI === chosen || v.name === chosen);
		if (hit) return hit;
	}
	return mine.find((v) => v.default) ?? mine.find((v) => v.localService) ?? mine[0];
}

/**
 * The names a speech server offers, from whatever its list looks like: OpenAI's `{data: [{id}]}`, Kokoro-FastAPI's
 * `{voices: ["af_heart", …]}`, `[{voice_id | id | name}]`. Sorted, unique, at most 400, each at most 80 characters.
 * @param {any} body @returns {string[]}
 */
export function namesFromList(body) {
	const list = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : Array.isArray(body?.voices) ? body.voices : Array.isArray(body?.models) ? body.models : [];
	/** @type {Set<string>} */
	const names = new Set();
	for (const item of list) {
		const name = typeof item === 'string' ? item : (item?.id ?? item?.voice_id ?? item?.name ?? '');
		if (typeof name === 'string' && name.trim() && name.length <= 80) names.add(name.trim());
		if (names.size >= 400) break;
	}
	return [...names].sort((a, b) => a.localeCompare(b));
}
