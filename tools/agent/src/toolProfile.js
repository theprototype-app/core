// basic-profile-fix (6 Dec 2026): a short tool list for small local models, and the bridge's answers to the calls
// those models make anyway. Measured (tool-map rerun, 84 cases, qwen38 / qwen36): with the 16-tool list a model
// calls a tool it was not shown in 21-39 runs, guesses `where_are_users` in every tree, and spends its turns
// re-sending a hidden tool's lists as JSON strings it never saw a schema for.
//   - The profile shortens the LIST only, never what may run: every tool stays callable with the same checks
//     the full list has (the tab checks each call; consent asks the person the same way).
//   - A hidden tool that fails answers with its fields, so the next try is informed without a help call.
//   - A name the session does not have answers with the one real name to use, in one line.
//   - Arguments a schema says are a list, an object, a number or a boolean, sent as a string of exactly that,
//     are read as what they say ("[[0,0,0],[1,0,0]]" for a list); one word where a list of words is wanted is
//     a list of that word. A string field is never touched.
import { leanSchema } from './listingDiet.js';

/**
 * the basic profile: the 16 of lane local-tool-profile (1 Dec; the fw-mcp-local-map suite's BASIC) + key_object
 * (agent-tool-gaps, 7 Dec: with no animation tool listed, "animate it / make it slower" was 1 of 8 done in basic vs
 * 8 of 8 in full; the models reached for animate_parts, which needs parts)
 */
export const BASIC_TOOLS = Object.freeze([
	'create_objects',
	'update_objects',
	'delete_objects',
	'group_objects',
	'duplicate',
	'align_objects',
	'list_scene',
	'probe',
	'check_shapes',
	'set_geometry',
	'set_material',
	'set_light',
	'set_sky',
	'key_object',
	'undo_last',
	'save_scene',
	'what_can_you_do'
]);

/** bridge tools the basic profile keeps listed (the others stay callable) */
export const BASIC_BRIDGE = Object.freeze(['connect', 'status']);

export const PROFILES = Object.freeze(['full', 'basic']);

/** @param {any} v @returns {'full' | 'compact' | 'basic'} */
export function parseProfile(v) {
	if (v === undefined || v === null || v === true || v === '' || v === 'full') return 'full';
	if (v === 'basic') return 'basic';
	if (v === 'compact') return 'compact'; // 194-int: 1.93's family view (mcpServer), listed whole
	throw new Error('--tools is full, compact or basic');
}

/**
 * The tools a profile lists, in their order. @param {any[]} tools {name} @param {string} profile
 * @param {readonly string[]} [keep] names kept on top of BASIC_TOOLS
 */
export function listed(tools, profile, keep = BASIC_BRIDGE) {
	if (profile !== 'basic') return tools;
	return tools.filter((t) => BASIC_TOOLS.includes(t.name) || keep.includes(t.name));
}

/** the one line naming what the basic list leaves out @param {string[]} hidden */
export function namesLine(hidden) {
	if (!hidden.length) return '';
	return 'More tools, not listed, called the same way (what_can_you_do {"tool": "<name>"} gives the fields): ' + hidden.join(', ') + '.';
}

/** Levenshtein distance, capped (names are short) @param {string} a @param {string} b */
function distance(a, b) {
	const d = Array.from({ length: b.length + 1 }, (_, j) => j);
	for (let i = 1; i <= a.length; i++) {
		let prev = d[0];
		d[0] = i;
		for (let j = 1; j <= b.length; j++) {
			const t = d[j];
			d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
			prev = t;
		}
	}
	return d[b.length];
}

/**
 * The real tool a made-up name most likely means, or null. Case and separators, a singular / plural, a
 * `functions.` prefix, then the closest spelling (at most a quarter of the name off) or the one name that holds all
 * of its words. @param {string} name @param {string[]} names the session's tools
 */
export function nearestTool(name, names) {
	const key = (String(name || '')
		.split(/[.:]/)
		.pop() ?? '')
		.replace(/([a-z0-9])([A-Z])/g, '$1_$2')
		.toLowerCase()
		.replace(/[\s-]+/g, '_');
	if (!key) return null;
	for (const k of [key, key + 's', key.replace(/s$/, ''), key.replace(/es$/, '')]) if (names.includes(k)) return k;
	let best = null;
	let bestD = Infinity;
	for (const n of names) {
		const d = distance(key, n);
		if (d < bestD) (best = n), (bestD = d);
	}
	if (best && bestD <= Math.max(1, Math.floor(key.length / 4))) return best;
	const words = key.split('_').filter((w) => w.length > 2);
	const holders = names.filter((n) => words.length > 1 && words.every((w) => n.includes(w)));
	return holders.length === 1 ? holders[0] : null;
}

/** @param {any} s @returns {string[]} */
const typesOf = (s) => (!s || typeof s !== 'object' ? [] : Array.isArray(s.type) ? s.type : typeof s.type === 'string' ? [s.type] : []);

/**
 * A value sent as a string where the schema has no string: the list or object the string spells,
 * else the value as it was. @param {any} v @param {any} schema @returns {any}
 */
function fromString(v, schema) {
	const types = typesOf(schema);
	if (!types.length || types.includes('string')) return v;
	const s = v.trim();
	if ((types.includes('array') && s.startsWith('[')) || (types.includes('object') && s.startsWith('{'))) {
		try {
			const p = JSON.parse(s);
			if ((Array.isArray(p) && types.includes('array')) || (p && typeof p === 'object' && !Array.isArray(p) && types.includes('object'))) return p;
		} catch {
			/* not JSON: the tab says what is wrong */
		}
		return v;
	}
	// one word where the schema wants a list of words ("model" for kinds: ["model"])
	if (types.includes('array') && typesOf(schema.items).includes('string') && s && !s.startsWith('[')) return [v];
	// a number or a switch as text ("20", "true") is left to the app: it reads them in one place for every tool,
	// names each reading in the answer's `coerced`, and refuses the ambiguous ones (" 20", "yes") with the accepted form (113)
	return v;
}

/**
 * Arguments read the way the tool's schema says (see the header). Returns the same object when nothing changed.
 * @param {any} args @param {any} schema the tool's inputSchema @param {number} [depth]
 * @returns {{ args: any, fixed: string[] }} fixed = the fields read from a string
 */
export function coerceArgs(args, schema, depth = 0) {
	/** @type {string[]} */
	const fixed = [];
	/** @param {any} v @param {any} s @param {string} path @param {number} d @returns {any} */
	const walk = (v, s, path, d) => {
		if (!s || typeof s !== 'object' || d > 4) return v;
		if (typeof v === 'string') {
			const out = fromString(v, s);
			if (out !== v) {
				fixed.push(path);
				return walk(out, s, path, d + 1);
			}
			return v;
		}
		if (Array.isArray(v) && s.items && typeof s.items === 'object') {
			let changed = false;
			const out = v.map((x, i) => {
				const y = walk(x, s.items, path + '[' + i + ']', d + 1);
				if (y !== x) changed = true;
				return y;
			});
			return changed ? out : v;
		}
		if (v && typeof v === 'object' && !Array.isArray(v) && s.properties && typeof s.properties === 'object') {
			/** @type {Record<string, any> | null} */
			let out = null;
			for (const [k, sub] of Object.entries(s.properties)) {
				if (!(k in v)) continue;
				const y = walk(v[k], sub, path ? path + '.' + k : k, d + 1);
				if (y !== v[k]) (out ??= { ...v })[k] = y;
			}
			return out ?? v;
		}
		return v;
	};
	const out = walk(args, schema, '', depth);
	return { args: out, fixed };
}

/** a hidden tool's fields, the way the listing's rarer actions carry them (names, lists / objects, enums, required) @param {any} schema */
export function fieldsOf(schema) {
	return leanSchema(schema || { type: 'object', properties: {} });
}

// basic-hints-926 (7 Dec 2026): a listed tool's text must name only tools the profile lists. The texts are written
// for the full list (screenshot, list_materials, where_are_users ...); in basic the bridge says what the person
// can do instead, once per text, and never names a tool the model was not shown.
/** bare words that are also tool names: only these count as a tool name without an underscore */
const BARE_NAMES = ['screenshot', 'scatter'];
/** the listed tool that answers where an unlisted one is named (else: not in this profile) */
const ALTERNATIVE = Object.freeze({ where_are_users: 'status (its peers: name, selection, latest ping)' });
export const NOT_IN_PROFILE = 'not in this profile: ask the person to connect with --tools full';

/** the tool names a text mentions that the profile does not list @param {string} text @param {Iterable<string>} all @param {Set<string>} shown */
export function unlistedMentions(text, all, shown) {
	const out = [];
	for (const n of all) {
		if (shown.has(n) || !(n.includes('_') || BARE_NAMES.includes(n))) continue;
		if (new RegExp('(?<![A-Za-z0-9_])' + n + '(?![A-Za-z0-9_])').test(text)) out.push(n);
	}
	return out;
}

/**
 * The text with each unlisted tool name replaced by its listed alternative, or by "a tool that is not in this profile",
 * and one closing sentence saying so. @param {string} text @param {Iterable<string>} all @param {Set<string>} shown
 */
export function basicText(text, all, shown) {
	const hit = unlistedMentions(text, all, shown);
	if (!hit.length) return text;
	let out = text;
	let gap = false;
	for (const n of hit) {
		const alt = /** @type {Record<string, string>} */ (ALTERNATIVE)[n];
		if (!alt) gap = true;
		out = out.replace(new RegExp('(?<![A-Za-z0-9_])' + n + '(?![A-Za-z0-9_])', 'g'), alt || 'a tool that is not in this profile');
	}
	return gap ? out + ' (Tools named "not in this profile": ' + NOT_IN_PROFILE + '.)' : out;
}

/** every string inside a listing entry, rewritten @param {any} v @param {(s: string) => string} fn @returns {any} */
export function mapStrings(v, fn) {
	if (typeof v === 'string') return fn(v);
	if (Array.isArray(v)) return v.map((x) => mapStrings(x, fn));
	if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'name' || k === 'enum' || k === 'required' ? x : mapStrings(x, fn)]));
	return v;
}
