// Theme token values: what a custom theme may put into a CSS variable.
//
// A custom theme (a .theme.json file, a settings file, or the saved list) is
// DATA from outside: its values land in CSS variables on :root, and the app's
// styles use those in `background:` and friends. So a value is accepted only
// when it is of its token's type — a colour, a number triplet, a length, a
// number or a font name — and everything else is left out. No value may carry
// an address, a string (font names aside), an escape or an at-rule.
//
// Pure (no store, no DOM): themes.js and settings/settingsFile.js both use it.

export const MAX_TOKEN_VALUE_CHARS = 200;

// functions a colour value may use; var() only points at another variable
const COLOUR_FUNCTIONS = new Set([
	'rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'color', 'color-mix', 'light-dark', 'var'
]);
const GENERIC_FONTS = new Set([
	'system-ui', 'sans-serif', 'serif', 'monospace', 'cursive', 'fantasy', 'emoji', 'math',
	'ui-sans-serif', 'ui-serif', 'ui-monospace', 'ui-rounded'
]);
const NUM = '[+-]?(?:\\d{1,7}(?:\\.\\d{1,6})?|\\.\\d{1,6})';
const RE_NUMBER = new RegExp(`^${NUM}$`);
const RE_LENGTH = new RegExp(`^${NUM}(?:px|rem|em|ch|ex|vh|vw|vmin|vmax|pt|%)?$`);
const RE_TRIPLET = /^\d{1,3}(?:\.\d{1,3})?(?:\s*,\s*|\s+)\d{1,3}(?:\.\d{1,3})?(?:\s*,\s*|\s+)\d{1,3}(?:\.\d{1,3})?$/;
const RE_HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RE_COLOUR_NAME = /^[a-z]{3,24}$/i;
const RE_COLOUR_CHARS = /^[a-z0-9#.,%/+\- ()]+$/i;
const RE_QUOTED_FONT = /^(["'])[a-z0-9][a-z0-9 _-]{0,39}\1$/i;

/** the type of a token's value @param {string} token @returns {'colour'|'triplet'|'length'|'number'|'font'} */
export function tokenType(token) {
	if (/-rgb$/.test(token)) return 'triplet';
	if (/^--font(-|$)/.test(token)) return 'font';
	if (/^--(radius|space|size)(-|$)/.test(token)) return 'length';
	if (/^--(opacity|weight)(-|$)/.test(token)) return 'number';
	return 'colour';
}

/** @param {string} v */
function isColour(v) {
	if (RE_HEX.test(v)) return true;
	if (RE_COLOUR_NAME.test(v)) return true; // a named colour; an unknown name paints nothing
	if (!RE_COLOUR_CHARS.test(v) || !v.endsWith(')')) return false;
	// one function call, every nested call from the list, brackets balanced
	let depth = 0;
	for (let i = 0; i < v.length; i++) {
		const c = v[i];
		if (c === '(') {
			const name = /[a-z-]+$/i.exec(v.slice(0, i))?.[0]?.toLowerCase() ?? '';
			if (!COLOUR_FUNCTIONS.has(name)) return false;
			if (depth === 0 && i !== name.length) return false; // something before the call
			if (++depth > 4) return false;
		} else if (c === ')') {
			if (--depth < 0) return false;
			if (depth === 0 && i !== v.length - 1) return false; // something after the call
		}
	}
	return depth === 0;
}

/** @param {string} v */
function isFont(v) {
	const parts = v.split(',').map((p) => p.trim());
	return parts.length <= 8 && parts.every((p) => GENERIC_FONTS.has(p.toLowerCase()) || RE_QUOTED_FONT.test(p));
}

/**
 * The value as it may be set, or null when it is not of the token's type.
 * @param {string} token @param {unknown} value @returns {string | null}
 */
export function cleanTokenValue(token, value) {
	if (typeof value !== 'string') return null;
	if (value.length > MAX_TOKEN_VALUE_CHARS) return null;
	// never, whatever the type: escapes, control characters, comments, at-rules, addresses
	// eslint-disable-next-line no-control-regex
	if (/[\\\u0000-\u001f\u007f-\u009f\u2028\u2029;{}@<>!:]|\/\*|\/\//.test(value)) return null;
	const v = value.trim();
	if (!v) return null;
	const type = tokenType(token);
	const ok =
		type === 'colour' ? isColour(v)
		: type === 'triplet' ? RE_TRIPLET.test(v)
		: type === 'length' ? RE_LENGTH.test(v)
		: type === 'number' ? RE_NUMBER.test(v)
		: isFont(v);
	return ok ? v : null;
}

/**
 * Keep a theme's known tokens whose values pass. → the kept tokens and the names left out.
 * known = null (the settings file, which has no token list): any --name is looked at.
 * @param {unknown} tokens @param {readonly string[] | null} known @returns {{tokens: Record<string,string>, dropped: string[]}}
 */
export function cleanThemeTokens(tokens, known) {
	/** @type {Record<string,string>} */
	const out = {};
	/** @type {string[]} */
	const dropped = [];
	if (!tokens || typeof tokens !== 'object' || Array.isArray(tokens)) return { tokens: out, dropped };
	for (const [key, value] of Object.entries(tokens)) {
		if (known ? !known.includes(key) : !/^--[a-z0-9-]{1,60}$/.test(key)) continue; // unknown names were always ignored, silently
		const v = cleanTokenValue(key, value);
		if (v === null) dropped.push(key);
		else out[key] = v;
	}
	return { tokens: out, dropped };
}

/**
 * A saved custom-theme list, made safe: entries that are not themes go, values that do not
 * pass go. → the list and how many values were left out.
 * @param {unknown} list @param {readonly string[] | null} known @returns {{list: {id: string, name: string, tokens: Record<string,string>}[], dropped: number}}
 */
export function cleanThemeList(list, known) {
	/** @type {{id: string, name: string, tokens: Record<string,string>}[]} */
	const out = [];
	let dropped = 0;
	if (!Array.isArray(list)) return { list: out, dropped };
	for (const t of list.slice(0, 200)) {
		if (!t || typeof t !== 'object' || typeof t.id !== 'string' || !/^[a-z0-9_-]{1,64}$/i.test(t.id)) continue;
		const r = cleanThemeTokens(t.tokens, known);
		dropped += r.dropped.length;
		out.push({ id: t.id, name: String(typeof t.name === 'string' ? t.name : t.id).slice(0, 60), tokens: r.tokens });
	}
	return { list: out, dropped };
}
