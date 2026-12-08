// 197-chat-actions — the action row under each chat message (Copy, Details, Raw, Resend / Retry): the WORDS.
// The Details panels, the one-line summary, the text behind Copy details and Copy raw. A leaf with no imports at
// all, read by the chat window only (so it rides the window's own file). What fills the figures, and where a
// resend cuts the conversation, is chatActionsRun.js (the chat client's side).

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
