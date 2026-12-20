// 116 (community library): a kit's readme, written by a stranger, shown on its listing.
//
// Text in, a TOKEN LIST out. In the app the tokens become DOM NODES through createElement and
// textContent only: no HTML string exists at any step, so nothing in a readme can be markup,
// and a tag typed into it is shown as the characters it is. The dialect is small on purpose:
// headings, paragraphs, lists, code (inline and fenced), bold, italic, links. No HTML, no
// pictures, no other link schemes. A link is kept only when new URL() reads it and its scheme
// is https:, and it is shown with its host, so a label cannot pass for another site.
//
// NO IMPORTS: the community pages keep a copy of parseReadme / readmeHref and run the same
// vectors (tests/unit/fixtures/readme-vectors.json).

/** @typedef {{t: 'text'|'b'|'i'|'code'|'a', v: string, href?: string, host?: string}} ReadmeSpan */
/** @typedef {{t: 'p'|'h'|'li'|'oli'|'pre', level?: number, spans: ReadmeSpan[], text?: string}} ReadmeBlock */

/** Longest readme that is parsed (the format's limit); the rest is not shown. */
export const README_MAX = 20000;
const MAX_BLOCKS = 600;

/**
 * A link target a readme may use, as {href, host}, or null. https only; a target with a
 * user name or password in it is refused (it reads as one site and opens another).
 * @param {unknown} raw @returns {{href: string, host: string} | null}
 */
export function readmeHref(raw) {
	if (typeof raw !== 'string' || !raw || raw.length > 2000) return null;
	if (!/^https:\/\//i.test(raw)) return null;
	try {
		const u = new URL(raw);
		if (u.protocol !== 'https:' || !u.hostname || u.username || u.password) return null;
		return { href: u.href, host: u.host };
	} catch {
		return null;
	}
}

const RULES = [
	{ t: 'code', re: /^`([^`]+)`/ },
	{ t: 'b', re: /^\*\*([^*]+)\*\*/ },
	{ t: 'b', re: /^__([^_]+)__/ },
	{ t: 'i', re: /^\*([^*]+)\*/ },
	{ t: 'i', re: /^_([^_]+)_/ },
	// bounded label and target: a wall of open brackets must not cost a scan to the end each time
	{ t: 'a', re: /^\[([^\]]{1,300})\]\(([^)\s]{1,2000})\)/ }
];

/** One line of prose -> spans. Spans do not nest. @param {string} text @returns {ReadmeSpan[]} */
export function parseReadmeInline(text) {
	/** @type {ReadmeSpan[]} */
	const out = [];
	let rest = String(text ?? '');
	/** @param {string} v */
	const pushText = (v) => {
		if (!v) return;
		const last = out[out.length - 1];
		if (last && last.t === 'text') last.v += v;
		else out.push({ t: 'text', v });
	};
	while (rest) {
		let matched = false;
		for (const rule of RULES) {
			const m = rule.re.exec(rest);
			if (!m) continue;
			matched = true;
			rest = rest.slice(m[0].length);
			if (rule.t === 'a') {
				const link = readmeHref(m[2]);
				if (link) out.push({ t: 'a', v: m[1], href: link.href, host: link.host });
				else pushText(m[1]);
			} else out.push({ t: /** @type {'b'} */ (rule.t), v: m[1] });
			break;
		}
		if (matched) continue;
		// a plain run up to the next character that could open a span
		const next = rest.slice(1).search(/[`*_[]/);
		const take = next < 0 ? rest.length : next + 1;
		pushText(rest.slice(0, take));
		rest = rest.slice(take);
	}
	return out;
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
	let para = [];
	/** @type {string[] | null} */
	let fence = null;
	const flush = () => {
		if (para.length) out.push({ t: 'p', spans: parseReadmeInline(para.join(' ')) });
		para = [];
	};
	for (const raw of src.split('\n')) {
		if (out.length >= MAX_BLOCKS) break;
		const mark = /^\s{0,3}(```|~~~)/.test(raw);
		if (fence) {
			if (mark) {
				out.push({ t: 'pre', spans: [], text: fence.join('\n') });
				fence = null;
			} else fence.push(raw);
			continue;
		}
		if (mark) {
			flush();
			fence = [];
			continue;
		}
		const line = raw.trim();
		let m;
		if (!line) flush();
		else if ((m = /^(#{1,3})\s+(.*)$/.exec(line))) {
			flush();
			out.push({ t: 'h', level: m[1].length, spans: parseReadmeInline(m[2]) });
		} else if ((m = /^[-*+]\s+(.*)$/.exec(line))) {
			flush();
			out.push({ t: 'li', spans: parseReadmeInline(m[1]) });
		} else if ((m = /^\d{1,9}[.)]\s+(.*)$/.exec(line))) {
			flush();
			out.push({ t: 'oli', spans: parseReadmeInline(m[1]) });
		} else para.push(line);
	}
	// a fence that never closes is still code: its lines are never read as markdown
	if (fence) out.push({ t: 'pre', spans: [], text: fence.join('\n') });
	flush();
	return out.slice(0, MAX_BLOCKS);
}

const SPAN_TAG = { b: 'strong', i: 'em', code: 'code' };

/** @param {any} doc @param {any} parent @param {ReadmeSpan[]} spans */
function spansInto(doc, parent, spans) {
	for (const s of Array.isArray(spans) ? spans : []) {
		const v = String(s?.v ?? '');
		// a link is checked again at the last step, whatever built the token
		const link = s?.t === 'a' ? readmeHref(s.href) : null;
		if (link) {
			const a = doc.createElement('a');
			a.setAttribute('href', link.href);
			a.setAttribute('target', '_blank');
			a.setAttribute('rel', 'nofollow ugc noopener');
			a.textContent = v;
			parent.appendChild(a);
			// the label is the author's; the host is where the link really goes
			parent.appendChild(doc.createTextNode(' (' + link.host + ')'));
			continue;
		}
		const tag = Object.prototype.hasOwnProperty.call(SPAN_TAG, s?.t) ? SPAN_TAG[/** @type {'b'} */ (s.t)] : '';
		if (tag) {
			const el = doc.createElement(tag);
			el.textContent = v;
			parent.appendChild(el);
		} else parent.appendChild(doc.createTextNode(v));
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
	for (const b of Array.isArray(blocks) ? blocks.slice(0, MAX_BLOCKS) : []) {
		if (b?.t === 'li' || b?.t === 'oli') {
			const kind = b.t === 'li' ? 'ul' : 'ol';
			if (!list || listKind !== kind) {
				list = doc.createElement(kind);
				listKind = kind;
				frag.appendChild(list);
			}
			const li = doc.createElement('li');
			spansInto(doc, li, b.spans);
			list.appendChild(li);
			continue;
		}
		list = null;
		/** @type {any} */
		let el;
		if (b?.t === 'pre') {
			el = doc.createElement('pre');
			const code = doc.createElement('code');
			code.textContent = String(b.text ?? '');
			el.appendChild(code);
		} else {
			const level = Math.min(5, Math.max(3, (Number(b?.level) || 1) + 2));
			el = doc.createElement(b?.t === 'h' ? 'h' + level : 'p');
			spansInto(doc, el, b?.spans);
		}
		frag.appendChild(el);
	}
	return frag;
}
