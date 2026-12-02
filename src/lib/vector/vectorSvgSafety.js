// 64-vector: an imported SVG is UNTRUSTED. This leaf (imports NOTHING) decides, on the TEXT, before
// any parser sees it, whether it may be read — and hands the reader a copy with everything that could
// run or fetch taken out. The parse after it (DOMParser inside three's SVGLoader) is already inert
// (no browsing context: no script runs, no subresource loads); this gate is the second wall, and the
// one a unit test can hold to account:
//   - REFUSED (a plain sentence): larger than MAX_SVG_BYTES; an XML entity declaration (`<!ENTITY`,
//     the billion-laughs shape); more than MAX_SVG_ELEMENTS drawable elements; anything banned that
//     survives the strip below (a malformed or nested trick).
//   - STRIPPED: <script>, <foreignObject>, and every element that embeds or fetches (image, iframe,
//     object, embed, audio, video, animation that can retarget hrefs); `on*=` handlers; any href /
//     xlink:href that is not a same-document `#id`; `url(...)` that is not `url(#id)`; CSS @import;
//     xml-stylesheet processing instructions.
// The record cap is the reader's: cleanVector keeps MAX_NODES per shape, and placeSvg refuses more
// than MAX_SVG_SHAPES shapes or MAX_SVG_NODES points in all.

export const MAX_SVG_BYTES = 2 * 1024 * 1024;
export const MAX_SVG_ELEMENTS = 5000;
export const MAX_SVG_SHAPES = 500;
export const MAX_SVG_NODES = 40000;

/** elements removed with everything inside them (an optional namespace prefix, any case) */
const STRIP_ELEMENTS = [
	'script',
	'foreignObject',
	'image',
	'iframe',
	'object',
	'embed',
	'audio',
	'video',
	'animate',
	'set',
	'animateMotion',
	'animateTransform',
	'handler',
	'listener'
];
/** after the strip, any of these left means the text is not what it looks like: refuse */
const BANNED =
	/<\s*(?:[\w.-]+:)?(?:script|foreignobject|iframe|object|embed|image|handler|listener)\b/i;
const DRAWABLE =
	/<\s*(?:[\w.-]+:)?(?:path|rect|circle|ellipse|line|polyline|polygon|use|text|g)\b/gi;

/** @param {string} name */
const tag = (name) => `(?:[\\w.-]+:)?${name}`;

/**
 * Drop each whole run of white space that is followed by `tail` (a sticky regex), together with that tail.
 * The same result as `/(?<!\s)\s+<tail>/gi` without a lookbehind (a parse error on Safari before 16.4, which
 * would take this whole chunk down): one sticky try at the end of each run, so it stays linear.
 * @param {string} s @param {RegExp} tail sticky (y) and case-insensitive
 */
function stripAfterSpace(s, tail) {
	const runs = /\s+/g;
	let out = '';
	let from = 0;
	for (let m = runs.exec(s); m; m = runs.exec(s)) {
		tail.lastIndex = runs.lastIndex;
		const t = tail.exec(s);
		if (!t) continue;
		out += s.slice(from, m.index);
		from = runs.lastIndex = tail.lastIndex;
	}
	return from ? out + s.slice(from) : s;
}

/**
 * @param {unknown} text
 * @returns {{ok: true, text: string, stripped: string[]} | {ok: false, reason: string}}
 */
export function checkSvgText(text) {
	if (typeof text !== 'string')
		return { ok: false, reason: 'That file is not text, so it is not an SVG' };
	// bytes, not characters: a multi-byte file is measured as what it weighs
	const bytes =
		typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(text).length : text.length;
	if (bytes > MAX_SVG_BYTES)
		return {
			ok: false,
			reason: `That SVG is ${(bytes / 1048576).toFixed(1)} MB; the limit is ${MAX_SVG_BYTES / 1048576} MB`
		};
	if (/<!ENTITY/i.test(text))
		return { ok: false, reason: 'That SVG declares XML entities, which are not read' };
	if (!/<\s*(?:[\w.-]+:)?svg\b/i.test(text))
		return { ok: false, reason: 'No <svg> element in that file' };
	/** @type {string[]} */
	const stripped = [];
	let out = text;
	/** @param {RegExp | ((s: string) => string)} re @param {string} what @param {string} [by] */
	const strip = (re, what, by = '') => {
		const next = typeof re === 'function' ? re(out) : out.replace(re, by);
		if (next !== out) stripped.push(what);
		out = next;
	};
	// mac-81-svg-3 (claude:9 on #765): every strip below is linear in the text. The lazy-span regexes they
	// replace were retried at every opening, each scanning to the end (a 2 MB `<script>` flood took minutes);
	// the scans find exactly what those regexes found, and stop once no later opening can match.
	// a DOCTYPE without entities is harmless, but nothing here needs it
	strip(stripDoctype, 'doctype');
	strip(
		(s) => stripSpans(s, /<\?xml-stylesheet/gi, (from) => s.indexOf('?>', from), 2),
		'stylesheet'
	);
	for (const name of STRIP_ELEMENTS) {
		strip((s) => stripSelfClosed(s, name), name);
		strip((s) => stripPaired(s, name), name);
	}
	// event handlers, quoted or not: tried once per run of white space, not at each space in it
	strip((s) => stripAfterSpace(s, /on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/iy), 'handler');
	// an href that leaves the document (anything but #id) is dropped; #id stays (SVGLoader's <use>)
	strip(
		(s) => stripAfterSpace(s, /(?:[\w.-]+:)?href\s*=\s*(?:"(?!\s*#)[^"]*"|'(?!\s*#)[^']*'|(?![#"'])[^\s>]+)/iy),
		'external link'
	);
	// url(...) that is not url(#id): a fill / filter / mask pointing off the document
	strip(stripUrls, 'external url');
	strip(/@import[^;]*;?/gi, 'css import');
	if (BANNED.test(out))
		return {
			ok: false,
			reason:
				'That SVG has scripted or embedded content that could not be taken out, so it was not imported'
		};
	const elements = out.match(DRAWABLE)?.length ?? 0;
	if (elements > MAX_SVG_ELEMENTS)
		return {
			ok: false,
			reason: `That SVG has ${elements} elements; the limit is ${MAX_SVG_ELEMENTS}`
		};
	return { ok: true, text: out, stripped: [...new Set(stripped)] };
}

const WS = /\s/;

/**
 * Cut every `open ... close` span, left to right: the span ends at `closeAt(from) + closeLen`, where `from` is
 * the opening's end (closeAt -1: no close). No close after one opening means none after any later one: stop.
 * @param {string} s @param {RegExp} open (global) @param {(from: number) => number} closeAt @param {number} closeLen
 */
function stripSpans(s, open, closeAt, closeLen) {
	let res = '';
	let last = 0;
	open.lastIndex = 0;
	for (let m = open.exec(s); m; m = open.exec(s)) {
		const c = closeAt(open.lastIndex);
		if (c < 0) break;
		res += s.slice(last, m.index);
		last = open.lastIndex = c + closeLen;
	}
	return last ? res + s.slice(last) : s;
}

/** `<!DOCTYPE[^>[]*(\[[\s\S]*?\])?\s*>`, linear @param {string} s */
function stripDoctype(s) {
	const open = /<!DOCTYPE/gi;
	const stop = /[>[]/g;
	const end = /\]\s*>/g;
	let res = '';
	let last = 0;
	let noEndFrom = Infinity; // no `]\s*>` at or after this
	for (let m = open.exec(s); m; m = open.exec(s)) {
		stop.lastIndex = open.lastIndex;
		const k = stop.exec(s);
		if (!k) break;
		let to = -1;
		if (k[0] === '>') to = k.index + 1;
		else if (k.index + 1 < noEndFrom) {
			end.lastIndex = k.index + 1;
			if (end.exec(s)) to = end.lastIndex;
			else noEndFrom = k.index + 1;
		}
		// an opening before k reaches the same k: none of them matches either
		if (to < 0) {
			open.lastIndex = k.index + 1;
			continue;
		}
		res += s.slice(last, m.index);
		last = open.lastIndex = to;
	}
	return last ? res + s.slice(last) : s;
}

/** `<tag\b[^>]*\/\s*>`, linear @param {string} s @param {string} name */
function stripSelfClosed(s, name) {
	const open = new RegExp(`<\\s*${tag(name)}\\b`, 'gi');
	let res = '';
	let last = 0;
	for (let m = open.exec(s); m; m = open.exec(s)) {
		const from = open.lastIndex;
		const gt = s.indexOf('>', from);
		if (gt < 0) break;
		let k = gt - 1;
		while (k >= from && WS.test(s[k])) k--;
		if (k >= from && s[k] === '/') {
			res += s.slice(last, m.index);
			last = gt + 1;
		}
		// an opening before gt ends at the same '>': it matches only if this one did
		open.lastIndex = gt + 1;
	}
	return last ? res + s.slice(last) : s;
}

/** `<tag\b[^>]*>[\s\S]*?<\/tag\s*>`, linear @param {string} s @param {string} name */
function stripPaired(s, name) {
	const close = new RegExp(`<\\s*\\/\\s*${tag(name)}\\s*>`, 'gi');
	return stripSpans(
		s,
		new RegExp(`<\\s*${tag(name)}\\b`, 'gi'),
		(from) => {
			const gt = s.indexOf('>', from);
			if (gt < 0) return -1;
			close.lastIndex = gt + 1;
			const c = close.exec(s);
			// the span ends where the close ends (closeLen 0)
			return c ? close.lastIndex : -1;
		},
		0
	);
}

/** `url\(\s*(?!['"]?\s*#)[^)]*\)` -> `none`, linear @param {string} s */
function stripUrls(s) {
	const open = /url\(/gi;
	let res = '';
	let last = 0;
	let close = -1; // the first ')' at or after the last opening
	for (let m = open.exec(s); m; m = open.exec(s)) {
		let i = open.lastIndex;
		if (close < i) close = s.indexOf(')', i);
		if (close < 0) break;
		while (i < close && WS.test(s[i])) i++;
		if (s[i] === '"' || s[i] === "'") i++;
		while (i < close && WS.test(s[i])) i++;
		if (i < close && s[i] === '#') continue; // url(#id) stays; an opening inside it is still tried
		res += s.slice(last, m.index) + 'none';
		last = open.lastIndex = close + 1;
	}
	return last ? res + s.slice(last) : s;
}

/**
 * The reader's caps on what came out (shapes and points in all). @param {{params: any, fitted?: {before: number}}[]} items
 * @returns {string | null} the refusal, or null
 */
export function svgItemsVerdict(items) {
	if (items.length > MAX_SVG_SHAPES)
		return `That SVG has ${items.length} shapes; the limit is ${MAX_SVG_SHAPES}`;
	let nodes = 0;
	for (const it of items) {
		// a path the importer simplified to fit counts the points the FILE had (64-int Q1)
		const before = /** @type {any} */ (it).fitted?.before;
		if (Number.isFinite(before)) nodes += before;
		else for (const sub of it.params?.paths ?? []) nodes += sub?.nodes?.length ?? 0;
	}
	if (nodes > MAX_SVG_NODES) return `That SVG has ${nodes} points; the limit is ${MAX_SVG_NODES}`;
	return null;
}

/**
 * 64-int (QUESTIONS-64-int Q1): a shape keeps at most `max` nodes — cleanVector's MAX_NODES cuts the rest
 * off, and a long closed path then ends in a straight chord across the drawing. A path over it is SIMPLIFIED
 * to fit before it is placed: the nodes whose removal changes the outline least go first (Visvalingam: the
 * triangle a node makes with its live neighbours), never an open path's two ends, never below 3 nodes on a
 * closed one. Pure and deterministic (ties go by index). The caps stay what they are: the record rides the wire.
 * @template {{params: any, name?: string}} T @param {T[]} items @param {number} max
 * @returns {{items: T[], simplified: {name: string, before: number, after: number}[]}}
 */
export function fitSvgItems(items, max) {
	/** @type {{name: string, before: number, after: number}[]} */
	const simplified = [];
	const out = items.map((it) => {
		const paths = it.params?.paths;
		if (!Array.isArray(paths)) return it;
		const sizes = paths.map((s) => (Array.isArray(s?.nodes) ? s.nodes.length : 0));
		const total = sizes.reduce((a, b) => a + b, 0);
		if (total <= max) return it;
		const budgets = paths.map((s, i) =>
			Math.min(sizes[i], Math.max(s?.closed ? 3 : 2, Math.floor((sizes[i] * max) / total)))
		);
		let sum = budgets.reduce((a, b) => a + b, 0);
		while (sum > max) {
			let k = 0;
			for (let i = 1; i < budgets.length; i++) if (budgets[i] > budgets[k]) k = i;
			if (budgets[k] <= 3) break;
			budgets[k]--;
			sum--;
		}
		const next = paths.map((s, i) =>
			sizes[i] > budgets[i] ? { ...s, nodes: thinNodes(s.nodes, budgets[i], !!s.closed) } : s
		);
		const after = next.reduce((n, s) => n + (Array.isArray(s?.nodes) ? s.nodes.length : 0), 0);
		simplified.push({ name: it.name ?? '', before: total, after });
		return { ...it, params: { ...it.params, paths: next } };
	});
	return { items: out, simplified };
}

/** keep `keep` of a subpath's nodes, dropping the least significant first @param {any[]} nodes @param {number} keep @param {boolean} closed */
function thinNodes(nodes, keep, closed) {
	const n = nodes.length;
	keep = Math.max(keep, closed ? 3 : 2);
	if (n <= keep) return nodes;
	const prev = new Int32Array(n);
	const next = new Int32Array(n);
	for (let i = 0; i < n; i++) {
		prev[i] = i === 0 ? (closed ? n - 1 : -1) : i - 1;
		next[i] = i === n - 1 ? (closed ? 0 : -1) : i + 1;
	}
	const alive = new Uint8Array(n).fill(1);
	let live = n;
	const xy = (/** @type {number} */ i) => [Number(nodes[i]?.x) || 0, Number(nodes[i]?.y) || 0];
	while (live > keep) {
		/** @type {[number, number][]} */
		const scored = [];
		for (let i = 0; i < n; i++) {
			if (!alive[i] || prev[i] < 0 || next[i] < 0) continue;
			const [ax, ay] = xy(prev[i]);
			const [px, py] = xy(i);
			const [bx, by] = xy(next[i]);
			scored.push([Math.abs((px - ax) * (by - ay) - (py - ay) * (bx - ax)), i]);
		}
		if (!scored.length) break;
		scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
		// a pass drops at most a third of what is live, never two neighbours (their areas changed)
		let quota = Math.min(live - keep, Math.max(1, Math.floor(live / 3)));
		const touched = new Uint8Array(n);
		for (const [, i] of scored) {
			if (quota <= 0) break;
			if (touched[i]) continue;
			alive[i] = 0;
			live--;
			quota--;
			const a = prev[i];
			const b = next[i];
			next[a] = b;
			prev[b] = a;
			touched[a] = touched[b] = 1;
		}
	}
	return nodes.filter((_, i) => alive[i]);
}
