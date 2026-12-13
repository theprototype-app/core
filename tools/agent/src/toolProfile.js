// The bridge's tool list views (2.0 AGEN-01, 02). The catalog names them and the default (src/lib/agent/catalog:
// LIST_VIEWS, DEFAULT_LIST_VIEW): `compact`, the default, lists each family as one tool, the short list the claude.ai
// connector shows; `full` lists every tool on its own with its whole text.
//   - A view shortens the LIST only, never what may run: every tool stays callable by its own name with the same
//     checks (the tab checks each call; consent asks the person the same way).
//   - A tool the list did not show that fails answers with its fields, so the next try is informed without a help call.
//   - A name the session does not have answers with the one real name to use, in one line.
//   - Arguments a schema says are a list, an object, a number or a boolean, sent as a string of exactly that,
//     are read as what they say ("[[0,0,0],[1,0,0]]" for a list); one word where a list of words is wanted is
//     a list of that word. A string field is never touched.
import { leanSchema } from './listingDiet.js';
import { EVERYDAY_TOOLS, LIST_VIEWS, DEFAULT_LIST_VIEW } from './catalogTables.js';

/** the everyday tools the in-app assistant's short list shows (src/lib/ai/chatProfile.js) */
export { EVERYDAY_TOOLS };

export const PROFILES = LIST_VIEWS;
export const DEFAULT_PROFILE = /** @type {'compact' | 'full'} */ (DEFAULT_LIST_VIEW);

/** @param {any} v @returns {'compact' | 'full'} */
export function parseProfile(v) {
	if (v === undefined || v === null || v === true || v === '') return DEFAULT_PROFILE;
	if (PROFILES.includes(v)) return v;
	throw new Error('--tools is ' + DEFAULT_PROFILE + ' (the default) or ' + PROFILES.filter((p) => p !== DEFAULT_PROFILE).join(', '));
}

/** the one line naming the tools a short list leaves out @param {string[]} hidden */
export function namesLine(hidden) {
	if (!hidden.length) return '';
	return 'More tools, not listed, called the same way (what_can_you_do {"tool": "<name>"} gives the fields): ' + hidden.join(', ') + '.';
}

// the near-name and argument readings live in callRepair.js (AGEN-06: one module for the app and the package)
export { nearestTool, coerceArgs } from './callRepair.js';

/** an unlisted tool's fields, the way the listing's rarer actions carry them (names, lists / objects, enums, required) @param {any} schema */
export function fieldsOf(schema) {
	return leanSchema(schema || { type: 'object', properties: {} });
}
