// 2.0 AGEN-03 — THE LISTED FORM OF A TOOL: what an agent's tool list carries at the start of every turn. The app
// keeps every tool's full text and full schema (calls are checked against them, and `what_can_you_do {tool, action}`
// answers them); the list carries the short text the app writes itself (toolBriefs.js) and, for a tool that would
// still weigh more than TOOL_CAP bytes, shorter field texts. Nothing is removed from a schema but prose, except that
// the heaviest fields of an over-weight tool are listed by their names (leanSchema). Consent sentences
// (needsConfirm / confirmId) are never shortened. Pure: imports only the package's schema helpers and the briefs.
import { consentSentences, dietSchema, leanSchema } from '../../../tools/agent/src/listingDiet.js';
import { TOOL_BRIEF } from './toolBriefs.js';

/** no tool in the list weighs more than this ({name, description, inputSchema} as JSON, in bytes); the package's
 * catalog test holds the published tool (title and annotations included) to 6,000 */
export const TOOL_CAP = 5700;

/** field-text budgets tried in turn on a tool over the cap: [a field's text, a field's own fields' text] */
const STEPS = /** @type {const} */ ([[200, 100], [140, 64], [100, 40], [100, 0]]);
/** and after the heaviest fields went to names only */
const LAST = /** @type {const} */ ([[64, 0], [40, 0], [0, 0]]);

const enc = new TextEncoder();
/** @param {string} name @param {string} description @param {any} inputSchema */
const weight = (name, description, inputSchema) => enc.encode(JSON.stringify({ name, description, inputSchema })).length;

/** the call that answers a tool's full text @param {string} name */
export const helpPointer = (name) => 'More: what_can_you_do {"tool": "' + name + '"}.';

/**
 * @param {string} name @param {string} description @param {any} full the tool's own schema
 * @returns {any} the schema under the cap, or its smallest form
 */
function fitSchema(name, description, full) {
	const fits = (/** @type {any} */ s) => weight(name, description, s) <= TOOL_CAP;
	if (fits(full)) return full;
	let s = full;
	for (const [max, inner] of STEPS) {
		s = dietSchema(full, max, '', inner);
		if (fits(s)) return s;
	}
	// the heaviest fields by their names only, heaviest first, while the tool is still over
	const size = (/** @type {any} */ v) => JSON.stringify(v).length;
	const props = Object.entries(s.properties ?? {})
		.filter(([, v]) => v && typeof v === 'object' && size(v) > 400 && size(leanSchema(v)) < size(v))
		.sort((a, b) => size(b[1]) - size(a[1]));
	for (const [key] of props) {
		s = { ...s, properties: { ...s.properties, [key]: leanSchema(full.properties[key]) } };
		if (fits(s)) return s;
	}
	const lean = new Set(props.map(([key]) => key));
	for (const [max, inner] of LAST) {
		const d = dietSchema(full, max, '', inner);
		s = { ...d, properties: Object.fromEntries(Object.entries(d.properties ?? {}).map(([k, v]) => [k, lean.has(k) ? leanSchema(full.properties[k]) : v])) };
		if (fits(s)) return s;
	}
	return s;
}

/**
 * One tool as the list carries it. A tool with no written brief and under the cap comes back as it is.
 * @param {any} t OpenAI `{type: 'function', function: {name, description, parameters}}`
 * @param {Readonly<Record<string, string>>} [briefs]
 * @returns {any}
 */
export function listedTool(t, briefs = TOOL_BRIEF) {
	const fn = t?.function;
	if (!fn || typeof fn.name !== 'string') return t;
	const own = String(fn.description ?? '');
	const written = Object.prototype.hasOwnProperty.call(briefs, fn.name) ? briefs[fn.name] : '';
	const pointer = helpPointer(fn.name);
	let description = own;
	if (written) {
		const consent = consentSentences(own).filter((s) => !written.includes(s));
		description = [written, ...consent].join(' ');
	}
	const full = fn.parameters ?? { type: 'object', properties: {} };
	// the pointer is part of the weight: measure with it
	const parameters = fitSchema(fn.name, description + ' ' + pointer, full);
	if (parameters === full && description === own) return t;
	if (!description.includes('what_can_you_do {"tool": "' + fn.name + '"')) description += ' ' + pointer;
	return { ...t, function: { ...fn, description, parameters } };
}

/** @param {any[]} list @param {Readonly<Record<string, string>>} [briefs] @returns {any[]} */
export const listedTools = (list, briefs = TOOL_BRIEF) => (list ?? []).map((t) => listedTool(t, briefs));
