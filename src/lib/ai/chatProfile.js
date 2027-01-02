// 197 chat-compact — the in-app assistant's tool list, per provider. The full list is 112 tools, ~279 KB, ~77.5k
// prompt tokens on EVERY turn: no free chat tier accepts it (a tokens-per-minute limit of ~8k refuses the first
// request). The compact profile lists the everyday tools short (the catalog's everyday marks, read through toolProfile.js) and
// one help tool; every other tool is named in one line of the instructions and stays usable:
//   what_can_you_do {"tool": "<name>"}  answers that tool's text and fields, and puts it in the list for the turns
//                                         that follow, so a provider that refuses a call to an unlisted tool takes it
//   a call to an unlisted tool           runs anyway (the app checks every call the same way in both profiles); when
//                                         it fails, its fields come with the answer
// The profile shortens the LIST only, never what may run or what asks the person first.
// Pure: no stores, no DOM (unit-tested; scripts/chat-turn-size.cjs measures the turn).
import {
	EVERYDAY_TOOLS,
	namesLine,
	nearestTool,
	fieldsOf
} from '../../../tools/agent/src/toolProfile.js';
import { brief, dietSchema } from '../../../tools/agent/src/listingDiet.js';
// the per-provider choice lives in url.js (a leaf the settings panel already loads), so this module stays in the
// assistant's own chunk and adds no build file
export { TOOL_LIST_SETTINGS, toolListSetting, chatProfileFor } from './url.js';

/** @typedef {'full' | 'compact'} ChatProfile */
/** @typedef {{type: 'function', function: {name: string, description: string, parameters: any}}} ChatTool */

export const CHAT_PROFILES = /** @type {readonly ChatProfile[]} */ (
	Object.freeze(['full', 'compact'])
);
/** the budget scripts/chat-turn-size.cjs --check holds the compact first turn to (estimated tokens) */
export const COMPACT_FIRST_TURN_TOKENS = 7000;
export const HELP_TOOL = 'what_can_you_do';
/** tools asked about stay listed (short) for the conversation; the oldest leaves after this many */
export const MAX_REVEALED = 6;

/** the rarely used, deeply nested fields of a listed tool, listed as their bare kind (an array, an object); their
 * shape is the help tool's answer for that tool (as the connector lists create_objects: catalog.js LEAN_FIELDS) */
const BARE_FIELDS = /** @type {Record<string, string[]>} */ (
	Object.freeze({
		create_objects: ['groups', 'rig', 'clip'],
		history: ['plan'],
		set_material: ['maps', 'noise'],
		list_scene: ['near', 'bounds']
	})
);

/** listed on top of the everyday list when the assistant has them: the tools the core prompt itself tells the model to
 * call (generate_mesh exists only while a mesh provider is set up; its line of the prompt names it) */
const ALSO_LISTED = Object.freeze(['generate_mesh']);

/** everyday tools a first request rarely needs (they check work, they do not make it): named under "More tools" and
 * looked up like the rest, which keeps a first turn under ~7k tokens with room for a scene */
// 2.0 AGEN-14: `scene` is basic for its save action (an agent page's list); the app's own chat has the person's Save,
// so here it stays a looked-up tool as before
const LOOKED_UP = Object.freeze(['probe', 'check_shapes', 'scene']);

/** @param {any} t @returns {string} */
const nameOf = (t) => String(t?.function?.name ?? '');

/** the names the compact list shows before anything is asked about @param {any[]} all @returns {string[]} */
export function compactNames(all) {
	return all
		.map(nameOf)
		.filter(
			(n) =>
				(EVERYDAY_TOOLS.includes(n) || ALSO_LISTED.includes(n)) &&
				!LOOKED_UP.includes(n) &&
				n !== HELP_TOOL
		);
}

/** one tool as the compact list carries it: its first sentences, top-level field notes, every name, type, enum and limit
 * @param {any} t @param {number} [text] @param {number} [field] @returns {ChatTool} */
function shortTool(t, text = 200, field = 60) {
	const f = t.function;
	const parameters = dietSchema(f.parameters ?? { type: 'object', properties: {} }, field, '', 0);
	const bare = BARE_FIELDS[f.name];
	if (bare && parameters.properties) {
		for (const k of bare) {
			const p = parameters.properties[k];
			if (!p) continue;
			const kind = Array.isArray(p.enum) ? { enum: p.enum } : { type: p.type };
			parameters.properties[k] = p.description ? { ...kind, description: p.description } : kind;
		}
	}
	return {
		type: 'function',
		function: { name: f.name, description: brief(f.description, text), parameters }
	};
}

/** @returns {ChatTool} */
function helpTool() {
	return {
		type: 'function',
		function: {
			name: HELP_TOOL,
			description:
				'The text and fields of one tool that is not in this list (the instructions name them under "More tools"), and adds it to this list so you can call it next. Give a word instead of a name (water, sound, score) to find the tools about it.',
			parameters: {
				type: 'object',
				properties: {
					tool: { type: 'string', description: 'a tool name, or a word to search for' },
					recipe: RECIPE_FIELD
				}
			}
		}
	};
}

/** AGEN-31: the worked builds, where they are asked for */
const RECIPE_FIELD = { type: 'string', description: 'instead of tool: a worked build as tool calls to send ("pause-key", "pickup", "zone-damage", "library-value" …); "" lists them' };

/** AGEN-31: the full list has every tool, so its lookup answers recipes only @returns {ChatTool} */
function recipeTool() {
	return {
		type: 'function',
		function: {
			name: HELP_TOOL,
			description: 'Worked builds, step by step, as the tool calls to send: a pause key, a shared toggle, a pickup, once per round, zone damage, state a late joiner sees, library nodes. Changes nothing.',
			parameters: { type: 'object', properties: { recipe: RECIPE_FIELD }, required: ['recipe'] }
		}
	};
}

/**
 * The tool list one request carries. full = the list as it is. compact = the everyday tools short, the help tool,
 * then the tools asked about in this conversation (short as well: their full text was the help answer).
 * @param {any[]} all the assistant's whole list (getAiTools) @param {ChatProfile} profile
 * @param {readonly string[]} [revealed] names asked about, oldest first
 * @returns {any[]}
 */
export function chatTools(all, profile, revealed = []) {
	if (profile !== 'compact') return [...all, recipeTool()];
	const shown = new Set(compactNames(all));
	const extra = revealed.filter((n) => !shown.has(n));
	return [
		...all.filter((t) => shown.has(nameOf(t))).map((t) => shortTool(t)),
		helpTool(),
		// in the order they were asked about: a new one lands at the END, so the list before it stays the same bytes
		// (providers cache a request's start; a tool inserted mid-list would cost the whole list again)
		...extra.map((n) => all.find((t) => nameOf(t) === n)).filter(Boolean).map((t) => shortTool(t, 120, 0))
	];
}

/** what the compact instructions add to the core prompt @param {any[]} all */
function compactGuide(all) {
	const shown = new Set(compactNames(all));
	return [
		'',
		'Tool list: only the everyday tools are listed with their fields. Every tool named under "More tools" exists',
		'too (motion and behaviours, physics, shapes, materials, terrain and water, sound, HUD, game setup, timeline, files).',
		'To use one, FIRST call ' +
			HELP_TOOL +
			' {"tool": "<name>"}: it answers the fields and adds the tool to your list;',
		'then call it by its name. Never guess the fields of a tool you have not been shown.',
		namesLine(all.map(nameOf).filter((n) => n && !shown.has(n)))
	].join('\n');
}

/**
 * @param {string} prompt the system prompt for this profile (buildSystemPrompt; its core only for compact)
 * @param {any[]} all @param {ChatProfile} profile @returns {string}
 */
export function chatSystemPrompt(prompt, all, profile) {
	return profile === 'compact' ? prompt + '\n' + compactGuide(all) : prompt;
}

/** the most recent names last, at most MAX_REVEALED @param {readonly string[]} revealed @param {string} name @returns {string[]} */
export function revealTool(revealed, name) {
	return [...revealed.filter((n) => n !== name), name].slice(-MAX_REVEALED);
}

/**
 * The help tool's answer. A name (or a near spelling of one) answers that tool and reveals it; any other word
 * answers the tools whose name or text has it.
 * @param {any[]} all @param {any} args
 * @returns {{answer: Record<string, any>, reveal: string | null}}
 */
export function chatHelp(all, args) {
	const names = all.map(nameOf).filter(Boolean);
	const asked = String(args?.tool ?? args?.name ?? '').trim();
	const shown = compactNames(all);
	const line = (/** @type {any} */ t) => brief(t.function.description, 90);
	if (!asked)
		return {
			answer: {
				error: 'Give a tool name or a word: ' + HELP_TOOL + ' {"tool": "<name>"}.',
				tools: names.filter((n) => !shown.includes(n))
			},
			reveal: null
		};
	const name = names.includes(asked) ? asked : nearestTool(asked, names);
	if (name) {
		const t = all.find((x) => nameOf(x) === name);
		return {
			answer: {
				tool: name,
				help: brief(t.function.description, 900),
				fields: dietSchema(t.function.parameters ?? { type: 'object', properties: {} }, 160),
				note: 'It is in your tool list now: call ' + name + ' by its name.'
			},
			reveal: shown.includes(name) ? null : name
		};
	}
	const word = asked.toLowerCase();
	const hits = all
		.filter(
			(t) =>
				nameOf(t).includes(word.replace(/\s+/g, '_')) ||
				String(t.function.description).toLowerCase().includes(word)
		)
		.slice(0, 12);
	if (!hits.length)
		return {
			answer: {
				error:
					'No tool is named or described with "' +
					asked +
					'". The names are in the instructions under "More tools".'
			},
			reveal: null
		};
	return {
		answer: {
			tools: Object.fromEntries(hits.map((t) => [nameOf(t), line(t)])),
			note: 'Ask again with one of these names for its fields.'
		},
		reveal: null
	};
}

/**
 * A failed call to a tool the list did not show: its fields come with the error, so the next try is informed.
 * @param {any[]} all @param {readonly string[]} listed the names the request listed @param {string} name @param {any} result
 * @returns {any} the result, with `fields` when it is an error of an unlisted tool
 */
export function withFields(all, listed, name, result) {
	if (!result || typeof result !== 'object' || !result.error || listed.includes(name))
		return result;
	const t = all.find((x) => nameOf(x) === name);
	return t ? { ...result, fields: fieldsOf(t.function.parameters) } : result;
}
