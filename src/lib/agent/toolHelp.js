// Roadmap 107 T0 — `what_can_you_do {tool, action}`: the FULL description and fields of one tool. The claude.ai
// connector lists a short form of every tool (tools/agent/src/listingDiet.js: what it is for, the one rule, every
// field with its type), because the list is sent at the start of every chat; the text it leaves out is this
// answer, one call away. The source is what THIS page answers (its own tools, full text), so the help can never
// describe a tool the page does not have. Imports NOTHING but the family table (unit-tested).
import { FAMILY_ACTIONS } from './toolFamilies.js';

/** tools a page answers outside its own tool list, with their full text (the connector's status, screenshot, where_are_users) */
/** @type {Map<string, {name: string, description: string, parameters: any}>} */
const more = new Map();

/** the connector hands in the tools its dispatcher answers itself @param {{name: string, description: string, parameters: any}[]} list */
export function registerHelpTools(list) {
	for (const t of list) more.set(t.name, t);
}

/** @returns {{name: string, description: string, parameters: any}[]} */
export const helpTools = () => [...more.values()];

/** the first sentence of a description @param {string} text */
function firstSentence(text) {
	const t = String(text ?? '').replace(/\s+/g, ' ').trim();
	const m = /^.*?[.!?](?=\s+[A-Z"'`([{])/.exec(t);
	return m ? m[0] : t;
}

/**
 * The part of a description about one action: from "<action> = " to the next "; x = " or ". x = " clause, or ''.
 * @param {string} text @param {string} action
 */
export function actionPart(text, action) {
	if (!/^[a-z_]+$/.test(action)) return '';
	const m = new RegExp('(^|[;.] )' + action + ' = ').exec(text);
	if (!m) return '';
	const start = m.index + m[1].length;
	const rest = text.slice(start + action.length + 3);
	const end = /[;.] (?=[a-z_]+ = )/.exec(rest);
	return text.slice(start, end ? start + action.length + 3 + end.index + 1 : undefined).trim();
}

/** @param {any} t a tool in the page's shape (OpenAI `{type: 'function', function}` or plain) */
function plain(t) {
	const fn = t?.type === 'function' && t.function ? t.function : t;
	return { name: String(fn?.name ?? ''), description: String(fn?.description ?? ''), parameters: fn?.parameters ?? fn?.inputSchema ?? { type: 'object', properties: {} } };
}

/**
 * fw-mcp-enhance M2: which tool a help call names, however the agent wrote it. `what_can_you_do {name: "rig"}` or
 * {tool: "create_shape.tube"} used to fall through to the spoken summary, so the full text looked unreachable.
 * @param {any} args @returns {{tool: string, action: string} | null} null = the summary was asked for
 */
export function helpArgs(args) {
	if (!args || typeof args !== 'object') return null;
	let tool = '';
	for (const k of ['tool', 'name', 'tool_name', 'toolName', 'family']) {
		if (typeof args[k] === 'string' && args[k].trim()) {
			tool = args[k].trim();
			break;
		}
	}
	if (!tool) return null;
	let action = typeof args.action === 'string' ? args.action.trim() : '';
	const m = /^([A-Za-z_]+)\s*[.:/ ]\s*([A-Za-z_]+)$/.exec(tool);
	if (m && !action) [, tool, action] = m;
	return { tool, action };
}

/**
 * @param {any[]} tools what this page answers (each with name, description, parameters)
 * @param {{tool?: unknown, action?: unknown}} args `tool` = a listed name (a family such as set_look, or a tool's own
 *   name such as set_material); `action` = one action of a family
 * @param {Record<string, Readonly<Record<string, string>>>} [families]
 * @param {string[]} [whole] tools the page answers outside its own list (status, screenshot …): listed with their whole text
 * @returns {Record<string, any>} {tool, action?, help, fields, note?} · {tool, actions, note} for a family with no action · {error}
 */
export function toolHelp(tools, args, families = FAMILY_ACTIONS, whole = []) {
	const byName = new Map(tools.map(plain).map((t) => [t.name, t]));
	const tool = String(args?.tool ?? '').trim();
	const action = typeof args?.action === 'string' ? args.action.trim() : '';
	const family = Object.prototype.hasOwnProperty.call(families, tool) ? families[tool] : null;
	const one = (/** @type {string} */ name) => {
		const t = byName.get(name);
		return t ? { help: t.description, fields: t.parameters } : null;
	};
	if (family) {
		const have = Object.entries(family).filter(([, fine]) => byName.has(fine));
		if (action) {
			const fine = Object.prototype.hasOwnProperty.call(family, action) ? family[action] : '';
			const got = fine ? one(fine) : null;
			if (!got) return { error: tool + ' has no action "' + action + '". Its actions: ' + have.map(([a]) => a).join(', ') + '.' };
			return { tool, action, ...got, note: 'Call it as {"action": "' + action + '", "' + action + '": {…these fields…}}.' };
		}
		return {
			tool,
			actions: Object.fromEntries(have.map(([a, fine]) => [a, firstSentence(byName.get(fine)?.description ?? '')])),
			note: 'Ask again with an action for its full fields, limits and examples: what_can_you_do {"tool": "' + tool + '", "action": "' + (have[0]?.[0] ?? '') + '"}.'
		};
	}
	const got = one(tool);
	// 2.0 AGEN-04: a tool that keeps each action's fields in an object of that name (show) answers that object and the
	// fields beside action only, not every other action's
	const ownFields = (/** @type {any} */ f, /** @type {string} */ a) => {
		const p = f?.properties;
		if (!p?.action?.enum?.includes(a) || !Object.keys(p).some((k) => k !== a && p.action.enum.includes(k))) return f;
		return { ...f, properties: Object.fromEntries(Object.entries(p).filter(([k]) => k === a || !p.action.enum.includes(k))) };
	};
	// 114: one action of a single tool whose text is written as "<action> = …" clauses (show): that action's part
	if (got && action) {
		const part = actionPart(got.help, action);
		if (part) return { tool, action, help: part, fields: ownFields(got.fields, action) };
	}
	if (got) return { tool, ...got };
	if (whole.includes(tool)) return { tool, note: 'The tool list already carries all of ' + tool + ': its description and fields there are complete.' };
	const inFamily = new Set(Object.values(families).flatMap((f) => Object.values(f)));
	const names = [...Object.keys(families).filter((f) => Object.values(families[f]).some((fine) => byName.has(fine))), ...[...byName.keys()].filter((n) => !inFamily.has(n)), ...whole];
	return { error: 'No tool "' + tool + '" here. Ask for one of: ' + [...new Set(names)].sort().join(', ') + '.' };
}
