// 116 (community library): a kit's readme, written by a stranger, shown on its listing.
//
// Text in, a TOKEN LIST out, and the tokens become DOM NODES through createElement and
// textContent only. No HTML string exists at any step, so nothing in a readme can be markup:
// a tag typed into it is shown as the characters it is. The dialect is noteMarkdown's
// (headings, lists, quotes, bold, italic, code, strike, links) plus fenced code blocks.
// Links are stricter than a note's: https only, read through new URL(), no sign-in part.
// Pictures are not part of the dialect (a listing's pictures are server fields).

import { parseNote } from '../noteMarkdown.js';

/** @typedef {import('../noteMarkdown.js').Span} Span */
/** @typedef {{t: 'p'|'h'|'li'|'oli'|'quote'|'hr'|'pre', level?: number, n?: number, spans: Span[], text?: string}} ReadmeBlock */

/** Longest readme that is parsed; the rest is not shown. */
export const README_MAX = 20000;
const CHUNK = 6000; // parseNote reads 8000 characters a call
const MAX_BLOCKS = 600;

/**
 * A link target a readme may use, normalised, or null. https only; a target with a user
 * name or password in it is refused (it reads as one site and opens another).
 * @param {unknown} raw @returns {string | null}
 */
export function readmeHref(raw) {
	if (typeof raw !== 'string' || !raw || raw.length > 2000) return null;
	if (!/^https:\/\//i.test(raw)) return null;
	try {
		const u = new URL(raw);
		if (u.protocol !== 'https:' || !u.hostname || u.username || u.password) return null;
		return u.href;
	} catch {
		return null;
	}
}

/** @param {Span[]} spans @returns {Span[]} */
function strictLinks(spans) {
	return spans.map((s) => {
		if (s.t !== 'a') return s;
		const href = readmeHref(s.href);
		return href ? { t: 'a', v: s.v, href } : { t: 'text', v: s.v };
	});
}

/** @param {string} text @param {ReadmeBlock[]} out */
function proseInto(text, out) {
	// parseNote caps its input, so long prose goes in pieces cut at blank lines
	let piece = '';
	const flush = () => {
		if (piece.trim()) for (const b of parseNote(piece)) out.push({ ...b, spans: strictLinks(b.spans) });
		piece = '';
	};
	for (const para of text.split(/\n{2,}/)) {
		// one paragraph longer than a piece is cut, so no text is dropped
		for (let at = 0; at < para.length || at === 0; at += CHUNK) {
			const part = para.slice(at, at + CHUNK);
			if (piece.length + part.length + 2 > CHUNK) flush();
			piece += (piece ? '\n\n' : '') + part;
		}
	}
	flush();
}

/**
 * Readme text -> blocks. Never throws; anything that is not the dialect stays plain text.
 * @param {unknown} text @returns {ReadmeBlock[]}
 */
export function parseReadme(text) {
	const src = (typeof text === 'string' ? text : '').slice(0, README_MAX).replace(/\r\n?/g, '\n');
	/** @type {ReadmeBlock[]} */
	const out = [];
	/** @type {string[]} */
	let prose = [];
	/** @type {string[] | null} */
	let fence = null;
	const flushProse = () => {
		if (prose.length) proseInto(prose.join('\n'), out);
		prose = [];
	};
	for (const line of src.split('\n')) {
		const mark = /^\s{0,3}(```|~~~)/.test(line);
		if (fence) {
			if (mark) {
				out.push({ t: 'pre', spans: [], text: fence.join('\n') });
				fence = null;
			} else fence.push(line);
		} else if (mark) {
			flushProse();
			fence = [];
		} else prose.push(line);
	}
	// a fence that never closes is still code: its lines are never read as markdown
	if (fence) out.push({ t: 'pre', spans: [], text: fence.join('\n') });
	flushProse();
	return out.slice(0, MAX_BLOCKS);
}

/** @param {any} doc @param {any} parent @param {Span[]} spans */
function spansInto(doc, parent, spans) {
	const TAG = { b: 'strong', i: 'em', code: 'code', s: 's' };
	for (const s of spans) {
		if (s.t === 'a' && s.href) {
			const href = readmeHref(s.href); // checked again at the last step, whatever built the token
			if (href) {
				const a = doc.createElement('a');
				a.setAttribute('href', href);
				a.setAttribute('target', '_blank');
				a.setAttribute('rel', 'noopener noreferrer nofollow');
				a.setAttribute('title', href); // the label is the author's; the real target shows on hover
				a.textContent = String(s.v ?? '');
				parent.appendChild(a);
				continue;
			}
		}
		const tag = Object.prototype.hasOwnProperty.call(TAG, s.t) ? TAG[/** @type {'b'} */ (s.t)] : '';
		if (tag) {
			const el = doc.createElement(tag);
			el.textContent = String(s.v ?? '');
			parent.appendChild(el);
		} else parent.appendChild(doc.createTextNode(String(s.v ?? '')));
	}
}

/**
 * Blocks -> a DocumentFragment of plain elements. Headings start at h3 (the listing owns
 * h2). The caller appends the fragment; nothing here reads or writes innerHTML.
 * @param {ReadmeBlock[]} blocks @param {any} [doc] @returns {any}
 */
export function renderReadme(blocks, doc = globalThis.document) {
	const frag = doc.createDocumentFragment();
	/** @type {any} */
	let list = null;
	let listKind = '';
	for (const b of Array.isArray(blocks) ? blocks : []) {
		if (b.t === 'li' || b.t === 'oli') {
			const kind = b.t === 'li' ? 'ul' : 'ol';
			if (!list || listKind !== kind) {
				list = doc.createElement(kind);
				listKind = kind;
				frag.appendChild(list);
			}
			const li = doc.createElement('li');
			spansInto(doc, li, b.spans || []);
			list.appendChild(li);
			continue;
		}
		list = null;
		/** @type {any} */
		let el;
		if (b.t === 'pre') {
			el = doc.createElement('pre');
			const code = doc.createElement('code');
			code.textContent = String(b.text ?? '');
			el.appendChild(code);
		} else if (b.t === 'hr') el = doc.createElement('hr');
		else {
			const level = Math.min(6, Math.max(3, (Number(b.level) || 1) + 2));
			el = doc.createElement(b.t === 'h' ? 'h' + level : b.t === 'quote' ? 'blockquote' : 'p');
			spansInto(doc, el, b.spans || []);
		}
		frag.appendChild(el);
	}
	return frag;
}
