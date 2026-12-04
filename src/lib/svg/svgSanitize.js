// 81 X2 - THE SVG SANITISER. A leaf: imports NOTHING, needs no DOM, synchronous and pure, so the
// same function runs on import, on bytes a peer sent, at every place a library SVG is drawn, and
// in a unit test.
//
// An SVG is a document that can carry script, embedded HTML, links and fetches. THE RULE HERE IS
// THAT THE OUTPUT IS BUILT, NEVER FILTERED: the input is read into a small tree by a strict
// tokenizer, and a new document is written from that tree using
//   - element names that are string literals in ELEMENTS below,
//   - attribute names that are string literals in the tables below,
//   - attribute values that passed the validator named for that attribute (each returns the
//     canonical value it accepts, or null),
//   - text (inside text / tspan / title / desc only) and values written through `esc`.
// No byte of the input reaches the output any other way. So nothing has to be "caught": a
// <script>, a <foreignObject>, an on* handler, an href that leaves the document, a `javascript:`
// URL, a `data:` URL, CSS, a comment, a processing instruction, a DOCTYPE or an entity cannot be
// written because nothing here knows how to write one.
//
// WHAT IS DROPPED, and how: an element that is not in ELEMENTS goes WITH ITS WHOLE SUBTREE (never
// unwrapped: its children are not hoisted into the parent). Two wrappers, `switch` and `a`, are
// written as a plain <g> with <g>'s attributes. An attribute that is not named for its element, or
// whose value its validator refuses, is left out. A <style> element and `style` / `class`
// attributes are RESOLVED (simple selectors only) into the presentation attributes they set, each
// through the same validators, and then not written: the output holds no CSS at all.
//
// WHAT IS REFUSED (the whole file, with a plain sentence): over SVG_MAX_BYTES; text that is not
// well-formed enough to read (an unclosed tag, an unquoted attribute, a mismatched end tag); a
// DOCTYPE with an internal subset (where entities are declared); an entity that is not one of
// XML's five; more than SVG_MAX_DEPTH levels; more than SVG_MAX_PARSED elements read or
// SVG_MAX_ELEMENTS kept; a drawing that would EXPAND past SVG_MAX_EXPANDED elements through
// <use>, mask and clip-path references (a few nested references can ask for 2^n copies); a
// reference chain deeper than SVG_MAX_REF_DEPTH; a top element that is not <svg>.
//
// CANONICAL FORM: sanitising the output again gives the same bytes (`isSanitisedSvg`). The
// library keeps a record as kind `svg` only when its bytes are that fixed point.

export const SVG_MAX_BYTES = 2 * 1024 * 1024;
/** elements read from the file, kept or not */
export const SVG_MAX_PARSED = 20000;
/** elements written */
export const SVG_MAX_ELEMENTS = 5000;
/** elements drawn once every <use> / mask / clip-path reference is followed */
export const SVG_MAX_EXPANDED = 50000;
export const SVG_MAX_DEPTH = 64;
export const SVG_MAX_REF_DEPTH = 16;
/** characters of CSS (all <style> text together) read; more refuses the file */
export const SVG_MAX_CSS = 256 * 1024;
/** the size written on the root when the file gives none (the browsers' own default) */
const DEFAULT_SIZE = [300, 150];
const MAX_SIDE = 16384;

/** @param {Record<string, string>} rows @returns {Map<string, string>} */
const table = (rows) => new Map(Object.entries(rows));

// ---- values ---------------------------------------------------------------------------------

const ID = '[A-Za-z_][A-Za-z0-9_.-]{0,63}';
const NUM = '[-+]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][-+]?\\d+)?';
const RE_ID = new RegExp(`^${ID}$`);
const RE_NUMBER = new RegExp(`^${NUM}$`);
const RE_LENGTH = new RegExp(`^${NUM}(?:px|pt|pc|mm|cm|in|em|ex|rem|%)?$`);
// inside a value, white space is the plain space: tabs and line breaks were made spaces on the way in
const RE_URL_ID = new RegExp(`^url\\( *(?:" *#(${ID}) *"|' *#(${ID}) *'|#(${ID})) *\\)$`);
const RE_COLOR = /^(?:#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,24}|(?:rgb|rgba|hsl|hsla)\([0-9.,% /+-]{1,60}\))$/;
const RE_KEYWORD = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,39}$/;
const RE_WORDS = /^[a-zA-Z]{1,20}(?: [a-zA-Z]{1,20}){0,3}$/;
const RE_FAMILY = /^[A-Za-z0-9 ,'"_-]{1,200}$/;
const RE_PATH = /^[MmZzLlHhVvCcSsQqTtAa0-9eE+\-., ]*$/;
const RE_POINTS = /^[0-9eE+\-., ]*$/;
const RE_TRANSFORM = /^ *(?:(?:matrix|translate|scale|rotate|skewX|skewY) *\([0-9eE+\-., ]*\)[ ,]*)*$/;

/** the id inside `url(#id)`, or null @param {string} v */
function urlId(v) {
	if (v.length > 100) return null;
	const m = RE_URL_ID.exec(v);
	return m ? (m[1] ?? m[2] ?? m[3]) : null;
}

/**
 * One validator per value TYPE. Each takes the decoded attribute value and returns the canonical
 * value to write, or null to leave the attribute out.
 * @type {Map<string, (v: string) => string | null>}
 */
const TYPES = new Map(
	Object.entries({
		id: (/** @type {string} */ v) => (RE_ID.test(v) ? v : null),
		// a reference stays INSIDE the document: `#id` and nothing else
		href: (/** @type {string} */ v) => {
			const t = v.trim();
			return t[0] === '#' && RE_ID.test(t.slice(1)) ? t : null;
		},
		urlref: (/** @type {string} */ v) => {
			const t = v.trim();
			if (t === 'none') return t;
			const id = urlId(t);
			return id ? `url(#${id})` : null;
		},
		color: (/** @type {string} */ v) => {
			const t = v.trim();
			return RE_COLOR.test(t) ? t : null;
		},
		// a colour, or `url(#id)` with an optional fallback colour
		paint: (/** @type {string} */ v) => {
			const t = v.trim();
			if (t.length > 160) return null;
			if (RE_COLOR.test(t)) return t;
			const close = t.indexOf(')');
			if (close < 0) return null;
			const id = urlId(t.slice(0, close + 1));
			if (!id) return null;
			const fallback = t.slice(close + 1).trim();
			return fallback && RE_COLOR.test(fallback) ? `url(#${id}) ${fallback}` : `url(#${id})`;
		},
		number: (/** @type {string} */ v) => {
			const t = v.trim();
			return t.length <= 40 && RE_NUMBER.test(t) ? t : null;
		},
		length: (/** @type {string} */ v) => {
			const t = v.trim();
			return t.length <= 40 && RE_LENGTH.test(t) ? t : null;
		},
		size: (/** @type {string} */ v) => {
			const t = v.trim();
			return t.length <= 40 && (RE_LENGTH.test(t) || RE_KEYWORD.test(t)) ? t : null;
		},
		lengths: (/** @type {string} */ v) => {
			const t = v.trim();
			if (t === 'none') return t;
			if (!t || t.length > 2000) return null;
			const parts = t.split(/[ ,]+/).filter(Boolean);
			return parts.length <= 128 && parts.every((p) => p.length <= 40 && RE_LENGTH.test(p)) ? parts.join(' ') : null;
		},
		viewbox: (/** @type {string} */ v) => {
			const box = readViewBox(v);
			return box ? box.join(' ') : null;
		},
		keyword: (/** @type {string} */ v) => {
			const t = v.trim();
			return RE_KEYWORD.test(t) ? t : null;
		},
		words: (/** @type {string} */ v) => {
			const t = v.trim();
			return RE_WORDS.test(t) ? t : null;
		},
		family: (/** @type {string} */ v) => {
			const t = v.trim();
			return RE_FAMILY.test(t) ? t : null;
		},
		path: (/** @type {string} */ v) => (RE_PATH.test(v) ? v.trim() : null),
		points: (/** @type {string} */ v) => (RE_POINTS.test(v) ? v.trim() : null),
		transform: (/** @type {string} */ v) => (v.length <= 2000 && RE_TRANSFORM.test(v) ? v.trim() : null),
		// our own exporter's marker and record (vectorSvg.js): written escaped, read back with JSON.parse
		flag: (/** @type {string} */ v) => (v === '1' ? v : null),
		record: (/** @type {string} */ v) => (v.length <= 400000 ? v : null)
	})
);

/** four finite numbers with a positive size, or null @param {string} v @returns {number[] | null} */
function readViewBox(v) {
	const t = v.trim();
	if (t.length > 200) return null;
	const parts = t.split(/[ ,]+/).filter(Boolean);
	if (parts.length !== 4 || !parts.every((p) => RE_NUMBER.test(p))) return null;
	const box = parts.map(Number);
	return box.every(Number.isFinite) && box[2] > 0 && box[3] > 0 ? box : null;
}

// ---- names ----------------------------------------------------------------------------------

/** on every element, as attributes or from CSS: property -> value type */
const PRESENTATION = table({
	fill: 'paint',
	'fill-opacity': 'length',
	'fill-rule': 'keyword',
	stroke: 'paint',
	'stroke-width': 'length',
	'stroke-opacity': 'length',
	'stroke-linecap': 'keyword',
	'stroke-linejoin': 'keyword',
	'stroke-miterlimit': 'number',
	'stroke-dasharray': 'lengths',
	'stroke-dashoffset': 'length',
	opacity: 'length',
	color: 'color',
	'stop-color': 'color',
	'stop-opacity': 'length',
	'clip-path': 'urlref',
	'clip-rule': 'keyword',
	mask: 'urlref',
	display: 'keyword',
	visibility: 'keyword',
	'paint-order': 'words',
	'vector-effect': 'keyword',
	'font-family': 'family',
	'font-size': 'size',
	'font-weight': 'keyword',
	'font-style': 'keyword',
	'text-anchor': 'keyword'
});

const GRADIENT = { gradientUnits: 'keyword', gradientTransform: 'transform', spreadMethod: 'keyword', href: 'href' };

/** every element that can be written, with the attributes of its own: name -> value type */
const ELEMENTS = new Map(
	Object.entries({
		svg: table({ 'data-tp-vector': 'flag', viewBox: 'viewbox', width: 'length', height: 'length', preserveAspectRatio: 'words' }),
		g: table({}),
		defs: table({}),
		title: table({}),
		desc: table({}),
		path: table({ d: 'path', 'data-tp': 'record' }),
		rect: table({ x: 'length', y: 'length', width: 'length', height: 'length', rx: 'length', ry: 'length' }),
		circle: table({ cx: 'length', cy: 'length', r: 'length' }),
		ellipse: table({ cx: 'length', cy: 'length', rx: 'length', ry: 'length' }),
		line: table({ x1: 'length', y1: 'length', x2: 'length', y2: 'length' }),
		polyline: table({ points: 'points' }),
		polygon: table({ points: 'points' }),
		linearGradient: table({ x1: 'length', y1: 'length', x2: 'length', y2: 'length', ...GRADIENT }),
		radialGradient: table({ cx: 'length', cy: 'length', r: 'length', fx: 'length', fy: 'length', fr: 'length', ...GRADIENT }),
		stop: table({ offset: 'length' }),
		clipPath: table({ clipPathUnits: 'keyword' }),
		mask: table({ x: 'length', y: 'length', width: 'length', height: 'length', maskUnits: 'keyword', maskContentUnits: 'keyword' }),
		symbol: table({ viewBox: 'viewbox', preserveAspectRatio: 'words' }),
		use: table({ href: 'href', x: 'length', y: 'length', width: 'length', height: 'length' }),
		text: table({ x: 'lengths', y: 'lengths', dx: 'lengths', dy: 'lengths' }),
		tspan: table({ x: 'lengths', y: 'lengths', dx: 'lengths', dy: 'lengths' })
	})
);

/** containers written as a plain <g> (their own attributes are not kept) */
const WRAPPERS = new Set(['switch', 'a']);
/** the only elements whose text is written */
const TEXT_HOLDERS = new Set(['text', 'tspan', 'title', 'desc']);
/** the attributes that point at another element, whose target is drawn again */
const EXPANDING = ['href', 'mask', 'clip-path'];

const XMLNS = 'http://www.w3.org/2000/svg';
const XLINK = 'http://www.w3.org/1999/xlink';

// ---- text -----------------------------------------------------------------------------------

class Refusal extends Error {}
/** @param {string} reason @returns {never} */
function refuse(reason) {
	throw new Refusal(reason);
}

const ENTITIES = table({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" });
/** everything XML 1.0 does not allow in a document (control characters, lone surrogates, U+FFFE/F) */
const ILLEGAL = /[^\x09\x0A\x0D\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;

/** entity and character references -> characters; an entity XML does not define refuses the file @param {string} raw */
function decode(raw) {
	if (!raw.includes('&')) return raw;
	return raw.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[A-Za-z][A-Za-z0-9]{0,31});/g, (_, ref) => {
		if (ref[0] !== '#') return ENTITIES.get(ref) ?? refuse('That SVG uses an entity (&' + ref + ';) that is not defined, so it was not read');
		const code = ref[1] === 'x' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
		return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
	});
}

/** the ONE way a value or text reaches the output @param {string} s */
function esc(s) {
	return s.replace(ILLEGAL, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ---- reading --------------------------------------------------------------------------------

/**
 * @typedef {{source: string, name: string, own: Map<string, string>, attrs: Map<string, string>,
 *   inline: Map<string, string> | null, classes: string[], children: (SvgNode | string)[]}} SvgNode
 * `source` is the name in the file (CSS matches on it), `name` the literal that is written.
 */

// XML's white space is these four characters and no others (`\s` would also take a no-break space)
const RE_OPEN = /<([A-Za-z_][\w.:-]*)/y;
const RE_ATTR = /[ \t\r\n]+([A-Za-z_][\w.:-]*)[ \t\r\n]*=[ \t\r\n]*(?:"([^"]*)"|'([^']*)')/y;
const RE_OPEN_END = /[ \t\r\n]*(\/?)>/y;
const RE_CLOSE = /<\/([A-Za-z_][\w.:-]*)[ \t\r\n]*>/y;

/** `name: value; ...` -> the presentation properties that pass their validators @param {string} text */
function readDeclarations(text) {
	/** @type {Map<string, string>} */
	const out = new Map();
	for (const part of text.split(';')) {
		const colon = part.indexOf(':');
		if (colon < 1) continue;
		const name = part.slice(0, colon).trim().toLowerCase();
		const type = PRESENTATION.get(name);
		if (!type) continue;
		const raw = part.slice(colon + 1).replace(/[\t\n\r]/g, ' ').replace(/! *important *$/i, '');
		const value = /** @type {(v: string) => string | null} */ (TYPES.get(type))(raw);
		if (value !== null) out.set(name, value);
	}
	return out;
}

/**
 * The file as a tree of the elements that may be written, plus its CSS text and what was left out.
 * @param {string} s
 */
function read(s) {
	/** @type {{name: string, node: SvgNode | null, css: boolean}[]} */
	const stack = [];
	/** @type {SvgNode | null} */
	let root = null;
	let css = '';
	let parsed = 0;
	let kept = 0;
	/** @type {Set<string>} */
	const droppedElements = new Set();
	/** @type {Set<string>} */
	const droppedAttributes = new Set();
	/** @param {Set<string>} set @param {string} name */
	const note = (set, name) => {
		if (set.size < 24) set.add(name.slice(0, 40));
	};
	/** @param {string} chunk already decoded */
	const addText = (chunk) => {
		const top = stack[stack.length - 1];
		if (!top) return;
		if (top.css) {
			// every loop over the CSS below is linear, and this keeps their input small as well
			if (css.length + chunk.length > SVG_MAX_CSS) refuse(`That SVG has more than ${SVG_MAX_CSS / 1024} KB of style sheet`);
			css += chunk;
		}
		else if (top.node && TEXT_HOLDERS.has(top.node.name)) top.node.children.push(chunk.replace(/\r\n?/g, '\n'));
	};
	const n = s.length;
	let i = 0;
	let done = false;
	while (i < n && !done) {
		const lt = s.indexOf('<', i);
		if (lt < 0) break;
		if (lt > i) addText(decode(s.slice(i, lt)));
		i = lt;
		if (s.startsWith('<!--', i)) {
			const end = s.indexOf('-->', i + 4);
			if (end < 0) refuse('That SVG has a comment that never ends');
			i = end + 3;
			continue;
		}
		if (s.startsWith('<![CDATA[', i)) {
			const end = s.indexOf(']]>', i + 9);
			if (end < 0) refuse('That SVG has a CDATA section that never ends');
			addText(s.slice(i + 9, end));
			i = end + 3;
			continue;
		}
		if (s.startsWith('<?', i)) {
			const end = s.indexOf('?>', i + 2);
			if (end < 0) refuse('That SVG has a processing instruction that never ends');
			i = end + 2;
			continue;
		}
		if (s.startsWith('<!', i)) {
			// a DOCTYPE is read past; one with an internal subset (where entities are declared) is refused
			if (!/^<!DOCTYPE\s/i.test(s.slice(i, i + 10))) refuse('That SVG has a declaration that could not be read');
			let j = i + 9;
			let quote = '';
			for (; j < n; j++) {
				const c = s[j];
				if (quote) {
					if (c === quote) quote = '';
				} else if (c === '"' || c === "'") quote = c;
				else if (c === '[') refuse('That SVG declares XML entities, which are not read');
				else if (c === '>') break;
			}
			if (j >= n) refuse('That SVG has a DOCTYPE that never ends');
			i = j + 1;
			continue;
		}
		if (s[i + 1] === '/') {
			RE_CLOSE.lastIndex = i;
			const m = RE_CLOSE.exec(s);
			const top = stack.pop();
			if (!m || !top || top.name !== m[1]) refuse('That SVG is not well-formed (an end tag does not match)');
			i = RE_CLOSE.lastIndex;
			if (!stack.length) done = true; // the root closed: nothing after it is read
			continue;
		}
		RE_OPEN.lastIndex = i;
		const open = RE_OPEN.exec(s);
		if (!open) refuse('That SVG is not well-formed (a "<" that starts no tag)');
		const source = /** @type {RegExpExecArray} */ (open)[1];
		i = RE_OPEN.lastIndex;
		/** @type {[string, string][]} */
		const raw = [];
		for (;;) {
			RE_ATTR.lastIndex = i;
			const m = RE_ATTR.exec(s);
			if (!m) break;
			raw.push([m[1], m[2] ?? m[3]]);
			i = RE_ATTR.lastIndex;
		}
		RE_OPEN_END.lastIndex = i;
		const close = RE_OPEN_END.exec(s);
		if (!close) refuse('That SVG is not well-formed (a tag or an attribute that does not end)');
		i = RE_OPEN_END.lastIndex;
		const selfClosing = /** @type {RegExpExecArray} */ (close)[1] === '/';
		if (++parsed > SVG_MAX_PARSED) refuse(`That SVG has more than ${SVG_MAX_PARSED} elements`);
		if (stack.length >= SVG_MAX_DEPTH) refuse(`That SVG nests elements more than ${SVG_MAX_DEPTH} deep`);

		const parent = stack[stack.length - 1];
		/** @type {SvgNode | null} */
		let node = null;
		let isCss = false;
		if (!parent) {
			if (source !== 'svg') refuse('No <svg> element at the top of that file');
			node = makeNode(source, 'svg');
			root = node;
		} else if (parent.node) {
			// inside an element that is kept: the name decides, and an unknown one takes its subtree with it
			if (source === 'style') isCss = true;
			else if (source !== 'svg' && ELEMENTS.has(source)) node = makeNode(source, source);
			else if (WRAPPERS.has(source)) node = makeNode(source, 'g');
			else note(droppedElements, source);
			if (node) parent.node.children.push(node);
		}
		if (node) {
			if (++kept > SVG_MAX_ELEMENTS) refuse(`That SVG has more than ${SVG_MAX_ELEMENTS} elements`);
			const own = /** @type {Map<string, string>} */ (ELEMENTS.get(node.name));
			const wrapper = node.name !== source;
			/** @type {Set<string>} */
			const seen = new Set();
			for (const [rawName, rawValue] of raw) {
				const key = rawName === 'xlink:href' ? 'href' : rawName;
				if (seen.has(key)) continue; // the first one counts
				seen.add(key);
				if (key === 'xmlns' || key.startsWith('xmlns:')) continue; // the namespaces written are our own
				// XML attribute-value normalisation: a literal tab or line break is a space
				const value = decode(rawValue).replace(/[\t\n\r]/g, ' ');
				if (key === 'class') {
					node.classes = value.split(' ').filter(Boolean).slice(0, 32);
					continue;
				}
				if (key === 'style') {
					node.inline = readDeclarations(value);
					continue;
				}
				const ownType = key === 'id' ? 'id' : key === 'transform' ? 'transform' : wrapper ? undefined : own.get(key);
				const type = ownType ?? PRESENTATION.get(key);
				const checked = type ? /** @type {(v: string) => string | null} */ (TYPES.get(type))(value) : null;
				if (checked === null) note(droppedAttributes, rawName);
				else (ownType ? node.own : node.attrs).set(key, checked);
			}
		}
		if (!selfClosing) stack.push({ name: source, node, css: isCss });
		else if (!stack.length) done = true;
	}
	if (stack.length) refuse('That SVG is not well-formed (an element is never closed)');
	if (!root) refuse('No <svg> element in that file');
	return { root: /** @type {SvgNode} */ (root), css, droppedElements, droppedAttributes };
}

/** @param {string} source @param {string} name @returns {SvgNode} */
function makeNode(source, name) {
	return { source, name, own: new Map(), attrs: new Map(), inline: null, classes: [], children: [] };
}

// ---- CSS: resolved into attributes, never written ---------------------------------------------

const MAX_RULES = 1000;
/** turns of the rule loop, rule or not (an at-rule statement or an empty block adds none) */
const MAX_RULE_TURNS = 4 * MAX_RULES;
/** the cascade's work over all elements: candidate rules looked at + properties written */
const MAX_CASCADE = 400000;

/**
 * CSS comments out, in one pass: each `/*` finds its end once. A comment that never ends takes the
 * rest of the text with it (as in CSS). @param {string} css
 */
function stripComments(css) {
	/** @type {string[]} */
	const parts = [];
	let i = 0;
	for (;;) {
		const open = css.indexOf('/*', i);
		if (open < 0) {
			parts.push(css.slice(i));
			break;
		}
		parts.push(css.slice(i, open), ' ');
		const close = css.indexOf('*/', open + 2);
		if (close < 0) break;
		i = close + 2;
	}
	return parts.join('');
}
const RE_SELECTOR = /^(\*|[A-Za-z][A-Za-z0-9_-]*)?((?:\.[A-Za-z_][A-Za-z0-9_-]*)*)(#[A-Za-z_][A-Za-z0-9_.-]*)?$/;

/**
 * The top-level rules of a stylesheet whose selectors are simple (`tag`, `.class`, `tag.class`, `#id`,
 * `*`, and comma lists of those). At-rules and anything else are passed over.
 * @param {string} css
 * @returns {{tag: string, classes: string[], id: string, weight: number, decls: Map<string, string>}[]}
 */
function readRules(css) {
	/** @type {{tag: string, classes: string[], id: string, weight: number, decls: Map<string, string>}[]} */
	const rules = [];
	const s = stripComments(css).replace(/<!--|-->/g, ' ');
	// each search is remembered until `i` passes it, so the text is searched for each once (-1 = none
	// after here, which stays true)
	let brace = -2;
	let semi = -2;
	let i = 0;
	let turns = 0;
	while (i < s.length && rules.length < MAX_RULES && turns++ < MAX_RULE_TURNS) {
		if (brace !== -1 && brace < i) brace = s.indexOf('{', i);
		if (brace < 0) break;
		if (semi !== -1 && semi < i) semi = s.indexOf(';', i);
		if (semi >= 0 && semi < brace) {
			i = semi + 1; // an at-rule statement (@import ...;) is passed over
			continue;
		}
		// the block, to its matching brace
		let depth = 1;
		let j = brace + 1;
		for (; j < s.length && depth; j++) {
			if (s[j] === '{') depth++;
			else if (s[j] === '}') depth--;
		}
		const prelude = s.slice(i, brace).trim();
		const body = s.slice(brace + 1, j - 1);
		i = j;
		if (prelude[0] === '@' || body.includes('{')) continue; // @media, @font-face, nested blocks
		const decls = readDeclarations(body);
		if (!decls.size) continue;
		for (const one of prelude.split(',', MAX_RULES - rules.length)) {
			const m = RE_SELECTOR.exec(one.trim());
			if (!m || !m[0]) continue;
			const tag = m[1] && m[1] !== '*' ? m[1] : '';
			const classes = m[2] ? m[2].slice(1).split('.') : [];
			if (classes.length > 4) continue;
			const id = m[3] ? m[3].slice(1) : '';
			rules.push({ tag, classes, id, weight: (id ? 10000 : 0) + classes.length * 100 + (tag ? 1 : 0), decls });
		}
	}
	return rules;
}

/**
 * Presentation attributes < stylesheet rules (by weight, then order) < the style attribute: the
 * cascade, written back as presentation attributes.
 * @param {SvgNode} root @param {string} css
 */
function resolveStyles(root, css) {
	// in cascade order once (weight, then order: Array.prototype.sort is stable); an element's
	// candidates are put back in that order by their index
	const rules = (css.trim() ? readRules(css) : []).sort((a, b) => a.weight - b.weight);
	// each rule filed under ONE key it needs (its id, else its first class, else its tag, else `*`), so
	// an element looks only at the rules that could match it, not at all of them
	/** @type {Map<string, number[]>} */
	const filed = new Map();
	rules.forEach((rule, k) => {
		const key = rule.id ? '#' + rule.id : rule.classes.length ? '.' + rule.classes[0] : rule.tag ? rule.tag : '*';
		const list = filed.get(key);
		if (list) list.push(k);
		else filed.set(key, [k]);
	});
	// every candidate looked at and every property written counts: no stylesheet makes this
	// elements x rules
	let work = 0;
	/** @type {SvgNode[]} */
	const todo = [root];
	while (todo.length) {
		const node = /** @type {SvgNode} */ (todo.pop());
		if (rules.length) {
			const id = node.own.get('id') ?? '';
			const classes = new Set(node.classes);
			/** @type {number[]} */
			const candidates = [];
			for (const key of ['*', node.source, ...(id ? ['#' + id] : []), ...[...classes].map((c) => '.' + c)]) {
				const list = filed.get(key);
				if (list) for (const k of list) candidates.push(k);
			}
			work += candidates.length;
			if (candidates.length > 1) candidates.sort((a, b) => a - b);
			for (const k of candidates) {
				const rule = rules[k];
				if ((rule.tag && rule.tag !== node.source) || (rule.id && rule.id !== id) || !rule.classes.every((c) => classes.has(c))) continue;
				work += rule.decls.size;
				if (work > MAX_CASCADE) break;
				for (const [name, value] of rule.decls) node.attrs.set(name, value);
			}
			if (work > MAX_CASCADE) refuse('That SVG has a style sheet that sets too much on too many elements');
		}
		if (node.inline) for (const [k, v] of node.inline) node.attrs.set(k, v);
		for (const child of node.children) if (typeof child !== 'string') todo.push(child);
	}
}

// ---- references: no cycle, no explosion -----------------------------------------------------

/**
 * How many elements drawing this tree draws, following <use>, mask and clip-path. A reference that
 * closes a cycle is taken off; a chain deeper than SVG_MAX_REF_DEPTH or a total over
 * SVG_MAX_EXPANDED refuses the file.
 * @param {SvgNode} root
 */
function boundExpansion(root) {
	/** @type {Map<string, SvgNode>} */
	const byId = new Map();
	/** @type {SvgNode[]} */
	const all = [];
	/** @type {SvgNode[]} */
	const walk = [root];
	while (walk.length) {
		const node = /** @type {SvgNode} */ (walk.pop());
		all.push(node);
		const id = node.own.get('id');
		if (id !== undefined) {
			if (byId.has(id)) node.own.delete('id'); // a second element with one id: the first keeps it
			else byId.set(id, node);
		}
		for (let k = node.children.length - 1; k >= 0; k--) {
			const child = node.children[k];
			if (typeof child !== 'string') walk.push(child);
		}
	}
	/** @param {SvgNode} node @param {string} key @returns {SvgNode | undefined} */
	const targetOf = (node, key) => {
		const value = key === 'href' ? (node.name === 'use' ? node.own.get('href') : undefined) : node.attrs.get(key);
		if (!value || value === 'none') return undefined;
		return byId.get(key === 'href' ? value.slice(1) : value.slice(5, -1));
	};
	/** @type {Map<SvgNode, number>} */
	const weights = new Map();
	/** @type {Set<SvgNode>} */
	const open = new Set();
	/** @param {SvgNode} node @param {number} hops @returns {number} */
	const weigh = (node, hops) => {
		const known = weights.get(node);
		if (known !== undefined) return known;
		open.add(node);
		let total = 1;
		for (const key of EXPANDING) {
			const target = targetOf(node, key);
			if (!target) continue;
			if (open.has(target)) {
				// the reference points back into what is being drawn: it is taken off
				(key === 'href' ? node.own : node.attrs).delete(key);
				continue;
			}
			if (hops >= SVG_MAX_REF_DEPTH) refuse(`That SVG chains references more than ${SVG_MAX_REF_DEPTH} deep`);
			total += weigh(target, hops + 1);
		}
		for (const child of node.children) if (typeof child !== 'string') total += weigh(child, hops);
		open.delete(node);
		if (total > SVG_MAX_EXPANDED) refuse(`That SVG would draw more than ${SVG_MAX_EXPANDED} elements once its references are followed`);
		weights.set(node, total);
		return total;
	};
	weigh(root, 0);
	return all.length;
}

// ---- writing --------------------------------------------------------------------------------

/** CSS pixels per absolute unit (96 per inch) */
const UNIT_PX = table({ '': '1', px: '1', pt: String(4 / 3), pc: '16', mm: String(96 / 25.4), cm: String(96 / 2.54), in: '96' });

/** a root width / height in px, or null when it is relative (%, em) or not positive @param {string | undefined} v */
function pixels(v) {
	if (v === undefined) return null;
	const m = /^(.*?)([a-z]*)$/.exec(v);
	const factor = m ? UNIT_PX.get(m[2]) : undefined;
	const value = m && factor !== undefined && RE_NUMBER.test(m[1]) ? Number(m[1]) * Number(factor) : NaN;
	return Number.isFinite(value) && value > 0 ? value : null;
}

/** @param {number} v */
const side = (v) => Math.min(MAX_SIDE, Math.max(1, Math.round(v * 1e4) / 1e4));

/** The root always states a size and a viewBox, so an <img> of it has one in every browser. @param {SvgNode} root */
function settleRootSize(root) {
	const box = root.own.has('viewBox') ? readViewBox(/** @type {string} */ (root.own.get('viewBox'))) : null;
	let width = pixels(root.own.get('width'));
	let height = pixels(root.own.get('height'));
	if (width === null && height === null) [width, height] = box ? [box[2], box[3]] : DEFAULT_SIZE;
	else if (width === null) width = box ? (/** @type {number} */ (height) * box[2]) / box[3] : DEFAULT_SIZE[0];
	else if (height === null) height = box ? (width * box[3]) / box[2] : DEFAULT_SIZE[1];
	const w = side(/** @type {number} */ (width));
	const h = side(/** @type {number} */ (height));
	root.own.set('width', String(w));
	root.own.set('height', String(h));
	if (!box) root.own.set('viewBox', `0 0 ${w} ${h}`);
	return { width: w, height: h };
}

/** @param {SvgNode} node @param {string[]} out @param {boolean} isRoot */
function write(node, out, isRoot) {
	// node.name is a key of ELEMENTS; every attribute name below is a key of a table in this file
	out.push('<', node.name);
	if (isRoot) out.push(' xmlns="', XMLNS, '" xmlns:xlink="', XLINK, '"');
	const id = node.own.get('id');
	if (id !== undefined) out.push(' id="', esc(id), '"');
	for (const key of /** @type {Map<string, string>} */ (ELEMENTS.get(node.name)).keys()) {
		const value = node.own.get(key);
		if (value !== undefined) out.push(' ', key === 'href' ? 'xlink:href' : key, '="', esc(value), '"');
	}
	const transform = node.own.get('transform');
	if (transform !== undefined) out.push(' transform="', esc(transform), '"');
	for (const key of PRESENTATION.keys()) {
		const value = node.attrs.get(key);
		if (value !== undefined) out.push(' ', key, '="', esc(value), '"');
	}
	if (!node.children.length) {
		out.push('/>');
		return;
	}
	out.push('>');
	for (const child of node.children) {
		if (typeof child === 'string') out.push(esc(child));
		else write(child, out, false);
	}
	out.push('</', node.name, '>');
}

// ---- the three entry points -----------------------------------------------------------------

/**
 * Bytes -> text. UTF-8 unless a UTF-16 byte-order mark says otherwise.
 * @param {ArrayBuffer | Uint8Array} input
 */
function textOf(input) {
	const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
	if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
	if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
	return new TextDecoder('utf-8').decode(bytes);
}

/**
 * Sanitise an SVG. The `text` returned is the ONLY form of the file anything else may use.
 * @param {string | ArrayBuffer | Uint8Array} input
 * @returns {{ok: true, text: string, width: number, height: number, elements: number,
 *   dropped: {elements: string[], attributes: string[]}} | {ok: false, reason: string}}
 */
export function sanitizeSvg(input) {
	try {
		const isText = typeof input === 'string';
		if (!isText && !(input instanceof ArrayBuffer) && !(input instanceof Uint8Array)) return { ok: false, reason: 'That file is not text, so it is not an SVG' };
		const size = isText ? new TextEncoder().encode(input).length : input.byteLength;
		if (size > SVG_MAX_BYTES) return { ok: false, reason: `That SVG is ${(size / 1048576).toFixed(1)} MB; the limit is ${SVG_MAX_BYTES / 1048576} MB` };
		let text = isText ? input : textOf(input);
		if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
		const { root, css, droppedElements, droppedAttributes } = read(text);
		resolveStyles(root, css);
		const elements = boundExpansion(root);
		const { width, height } = settleRootSize(root);
		/** @type {string[]} */
		const out = [];
		write(root, out, true);
		const clean = out.join('');
		// escaping can make the output larger than the file (a `"` is written as six characters); output
		// over the cap would not be its own fixed point, so it is refused here, not on the next reading
		if (clean.length > SVG_MAX_BYTES / 3 && svgBytes(clean).length > SVG_MAX_BYTES)
			return { ok: false, reason: `That SVG would be over ${SVG_MAX_BYTES / 1048576} MB once cleaned, so it was not kept` };
		return { ok: true, text: clean, width, height, elements, dropped: { elements: [...droppedElements], attributes: [...droppedAttributes] } };
	} catch (error) {
		if (error instanceof Refusal) return { ok: false, reason: error.message };
		// a bug here must never let a file through: anything unexpected is a refusal
		return { ok: false, reason: 'That SVG could not be read' };
	}
}

/** the sanitised text as the bytes that are stored and sent @param {string} text */
export function svgBytes(text) {
	return new TextEncoder().encode(text);
}

/**
 * Are these bytes exactly what the sanitiser writes for them? True only for a file that already
 * went through it: the test a peer's bytes take before they are kept as an SVG.
 * @param {ArrayBuffer | Uint8Array} input
 */
export function isSanitisedSvg(input) {
	const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
	const result = sanitizeSvg(bytes);
	if (!result.ok) return false;
	const clean = svgBytes(result.text);
	if (clean.length !== bytes.length) return false;
	for (let i = 0; i < clean.length; i++) if (clean[i] !== bytes[i]) return false;
	return true;
}

/** the names in this file's allow-list, for a test that holds the list to account */
export const SVG_ALLOWED = {
	elements: [...ELEMENTS.keys()],
	wrappers: [...WRAPPERS],
	presentation: [...PRESENTATION.keys()],
	own: Object.fromEntries([...ELEMENTS].map(([name, own]) => [name, [...own.keys()]]))
};
