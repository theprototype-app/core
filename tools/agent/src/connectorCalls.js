// 2.0 AGEN-41 — THE CONNECTOR'S CALL HALF, IN ONE IMPORT-FREE FILE: a family call turned back into the fine tool
// (resolveFamilyCall), and a fine tool name in a text said the listing's way (sayToolNames). Whatever relays connector
// calls needs exactly these and the catalog's data (connector.families), and nothing else of this package: a runtime
// that cannot import the package copies THIS FILE byte for byte and checks the copy, as it does catalog.json.
// Keep it free of imports, of node APIs and of module state. catalog.js re-exports every name.

/** the call that answers a tool's full text (107 T0) @param {string} tool @param {string} [action] */
export const helpCall = (tool, action) => 'what_can_you_do {"tool": "' + tool + '"' + (action ? ', "action": "' + action + '"' : '') + '}';

/**
 * mcp-diorama2 (item 4) — THE ONE REWRITE RULE for "a fine tool name in a text → the connector's family wording",
 * shared by the catalog (descriptions) and the Worker (tool results; cloud worker-mcp/src/catalog.js keeps a copy and
 * a test pins the two). The 1.60 rewrite replaced every WORD that is also a tool name, so status answered a key named
 * "inspect {action: 'logs'}" and a tip said "a campfire with inspect {action: 'logs'}". It touches TOOL REFERENCES only:
 *   - a name with an underscore (set_geometry, create_mesh) is an identifier, never English — rewritten in prose;
 *   - a one-word name (logs, scatter, terrain, water, prefab) is rewritten only written as code: `logs`;
 *   - never a JSON key ("logs": …) and never a JSON string that IS the name ("tool": "create_mesh" is data).
 * @param {string} text @param {Map<string, string>} say fine name → wording
 */
export function sayToolNames(text, say) {
	if (!say.size) return text;
	const re = new RegExp('\\b(' + [...say.keys()].sort((a, b) => b.length - a.length).join('|') + ')\\b', 'g');
	return text.replace(re, (m, _name, at, whole) => {
		const before = whole[at - 1];
		const after = whole[at + m.length];
		if (before === '"' && after === '"') return m; // a JSON key or a value that is exactly the name: data
		if (!m.includes('_') && !(before === '`' && after === '`')) return m; // an English word
		return say.get(m) ?? m;
	});
}

/**
 * mcp-diorama2 (item 17) — the question's fields travel with the action's object: an agent repeats
 * {action: 'sky', sky: {…}, confirmId, wait} as the needsConfirm note says, and keeping only `sky` dropped the
 * confirmId, so every repeat opened a NEW question and the host's Allow never reached the call.
 * @param {any} inner @param {any} args
 */
export function withAnswerFields(inner, args) {
	const out = { ...inner };
	// fw-mcp-enhance M1: `verbose` (the full changed block) is written beside the action too
	for (const k of ['confirmId', 'wait', 'verbose']) if (args?.[k] !== undefined && out[k] === undefined) out[k] = args[k];
	return out;
}

/** 2.0 arg-coerce (TEST-21): some models write a list or an object argument as the JSON text that spells it
 * (hud {action: "create", create: "{\"screens\": [...]}"}). The list (`open` "[") or object ("{") such a text spells, read
 * by JSON.parse alone; anything else (other text, another kind, over the tab's string cap) is returned as it came.
 * @param {any} v @param {'[' | '{'} open @returns {any} */
function spelled(v, open) {
	if (typeof v !== 'string' || v.length > 200000) return v;
	const s = v.trim();
	if (s[0] !== open) return v;
	try {
		const p = JSON.parse(s);
		return (open === '[' ? Array.isArray(p) : p && typeof p === 'object' && !Array.isArray(p)) ? p : v;
	} catch {
		return v;
	}
}

/**
 * A family call → the fine tool
 * and its arguments. A missing per-action object falls back to the call's other fields (a model that flattened them).
 * @param {Record<string, Record<string, string>>} families @param {string} name @param {any} args
 * @param {Record<string, string>} [batch] family -> its batch key: a list sent with no action, never an action (2.0 AGEN-18)
 * @returns {{tool: string, args: any} | {error: string} | null} null = not a family
 */
export function resolveFamilyCall(families, name, args, batch = {}) {
	const actions = families?.[name];
	if (!actions) return null;
	// mcp-shapes: a batch is called with its list and no action (create_shape {shapes: [...]})
	// 2.0 arg-coerce: a batch list or an action's fields written as the JSON text that spells them are read as meant
	const batchKey = typeof args?.action !== 'string' ? Object.keys(actions).find((k) => Array.isArray(spelled(args?.[k], '['))) : undefined;
	if (batchKey) return { tool: actions[batchKey], args: { [batchKey]: spelled(args[batchKey], '['), ...(args.verbose === true ? { verbose: true } : {}) } };
	const action = typeof args?.action === 'string' ? args.action : '';
	const listKey = batch?.[name];
	// 2.0 D9 (round 4): a batch key (shapes) is its list, never an action, also when the caller passed no batch map and the
	// list rides beside the action: the Worker's words (worker-mcp/src/catalog.js), so both runtimes answer the same
	if (action && (action === listKey || (Object.hasOwn(actions, action) && Array.isArray(args?.[action]))))
		return { error: action + ' is not an action of ' + name + ': send the list as {"' + action + '": [...]} with no action. Its actions in full: ' + helpCall(name) + '.' };
	const tool = actions[action];
	// 107-int-2 (claude:9 Q5): the refusal names the help call
	if (!tool) return { error: name + ' needs an action: one of ' + Object.keys(actions).filter((k) => k !== listKey).join(', ') + '. Its actions in full: ' + helpCall(name) + '.' };
	const inner = spelled(args[action], '{');
	if (inner && typeof inner === 'object' && !Array.isArray(inner)) return { tool, args: withAnswerFields(inner, args) };
	const { action: _a, ...rest } = args;
	for (const a of Object.keys(actions)) delete rest[a];
	return { tool, args: rest };
}

/**
 * 2.0 AGEN-42 — who a tool is for, from the catalog's `audience`: `connector` (no row), `agent page` or `local`.
 * @param {{audience?: Record<string, string>}} catalog @param {string} tool
 */
export const audienceOf = (catalog, tool) => catalog?.audience?.[tool] ?? 'connector';

/**
 * 2.0 AGEN-49 — what a call needs from the person, from the catalog's `permission`: `free` (no row), `ask once` or
 * `prepare only`. A family is asked with its action (set_look + quality = set_quality's tier); a tool whose calls
 * differ is asked with the case's first words (show + publish), else it answers its default.
 * @param {{permission?: Record<string, any>, connector?: {families?: Record<string, Record<string, string>>}}} catalog
 * @param {string} name a tool or a family @param {string} [when] a family's action, or the start of a case
 * @returns {string}
 */
export function permissionOf(catalog, name, when) {
	const fine = catalog?.connector?.families?.[name]?.[when ?? ''];
	const row = catalog?.permission?.[fine ?? name];
	if (!row) return 'free';
	if (typeof row === 'string') return row;
	const hit = when && !fine ? Object.keys(row.cases ?? {}).find((c) => c.startsWith(when)) : undefined;
	return hit ? row.cases[hit] : row.default;
}
