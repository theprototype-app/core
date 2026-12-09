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

// the near-name and argument readings live in callRepair.js (AGEN-06: one module for the app and the package)
export { nearestTool, coerceArgs } from './callRepair.js';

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
