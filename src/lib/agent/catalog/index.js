// 2.0 D0, the one tool catalog: every tool the app answers is defined ONCE, in this folder, as plain data.
// One module per family (its actions nested, `full` = the tool's own name) and one per group of standalone tools.
// The code keeps only the handlers. The app's list (aiTool), the family table, the audience and permission marks
// and the short listing text are all read from here; `npm run catalog` writes tools/agent/catalog.json from it.
// Rule (tests/unit/toolCatalog.test.js): this folder loads in plain Node and imports nothing outside itself.
//
// One entry: { name, brief?, description, parameters, audience?, permission?, when?, was? }
//   brief        the short text an agent's list carries (the full description stays behind what_can_you_do)
//   audience     who else than the connector it is for ('agent page', 'local'); absent = everyone
//   permission   what a call needs from the person: 'free' (absent), 'ask once', 'prepare only', or { default, cases }
//   when         listed only when the page has it: 'physics', 'behaviours', 'mesh provider'
//   was          2.0 renames: the names this tool or action had before. Feeds the changelog table and the
//                codemod (npm run catalog:codemod). Never a run-time alias.
//   defined      (tools-bridge only) the tool's text lives in the agent package for now
//   title, marks the human title and the MCP hints: { read } or { destructive, openWorld }. No marks = an edit that may
//                overwrite (fail closed)
//   connectorBrief  the short text the connector's list carries for a tool it lists on its own
//   actionBrief  the one line a family's description carries for this action
//   standalone   the connector lists it on its own, outside the families
//   everyday     in the in-app assistant's short list (chatProfile.js)
//   helped       its full text sits behind what_can_you_do in the bridge's list too
//   lean         fields the lean list leaves out; bridgeOnlyFields: fields only the local bridge takes
// guidance.js holds the lines about several tools at once.
import createShape from './create_shape.js';
import editShape from './edit_shape.js';
import setLook from './set_look.js';
import inspect from './inspect.js';
import play from './play.js';
import assets from './assets.js';
import effects from './effects.js';
import hud from './hud.js';
import gameSetup from './game_setup.js';
import timeline from './timeline.js';
import scene from './tools-scene.js';
import session from './tools-session.js';
import flow from './tools-flow.js';
import physics from './tools-physics.js';
import person from './tools-person.js';
import bridge from './tools-bridge.js';
import order from './order.js';
import guidance from './guidance.js';

/** @typedef {{name: string, family?: string, action?: string, title?: string, marks?: any, connectorBrief?: string, actionBrief?: string, standalone?: boolean, everyday?: boolean, helped?: boolean, lean?: string[], bridgeOnlyFields?: string[], brief?: string, description?: string, parameters?: any, audience?: string, permission?: any, when?: string, was?: string[], defined?: string}} CatalogEntry */

const freeze = (/** @type {any} */ o) => {
	if (o && typeof o === 'object' && !Object.isFrozen(o)) {
		Object.freeze(o);
		for (const v of Object.values(o)) freeze(v);
	}
	return o;
};

/** the families, in listing order @type {readonly any[]} */
export const FAMILIES = freeze([createShape, editShape, setLook, inspect, play, assets, effects, hud, gameSetup, timeline]);
/** the standalone groups @type {readonly CatalogEntry[][]} */
export const STANDALONE = freeze([scene, session, flow, physics, person, bridge]);

const entries = /** @type {Map<string, CatalogEntry>} */ (new Map());
for (const f of FAMILIES) {
	for (const [action, a] of Object.entries(/** @type {Record<string, any>} */ (f.actions))) {
		const { full, ...rest } = a;
		// a second action of the same tool carries only `full` (and its own actionBrief): the first one is the entry
		if (!entries.has(full)) entries.set(full, Object.freeze({ name: full, family: f.family, action, ...rest }));
	}
}
for (const g of STANDALONE) for (const e of g) entries.set(e.name, e);

/** every entry, by the tool's own name */
export const CATALOG = entries;
/** the order of the tools in every list */
export const TOOL_ORDER = order;
/** @param {string} name */
export const toolEntry = (name) => entries.get(name);

const clone = (/** @type {any} */ v) => JSON.parse(JSON.stringify(v));

/**
 * One tool as the app's lists carry it. A fresh copy each call, so a caller may add to it.
 * @param {string} name
 */
export function aiTool(name) {
	const e = entries.get(name);
	if (!e || e.description === undefined) throw new Error('no catalog entry for the tool ' + name + ' (src/lib/agent/catalog)');
	return { type: 'function', function: { name, description: e.description, parameters: clone(e.parameters) } };
}
/** @param {string[]} names */
export const aiTools = (names) => names.map(aiTool);

const table = (/** @type {(e: CatalogEntry) => any} */ pick) => {
	const out = /** @type {Record<string, any>} */ ({});
	for (const e of entries.values()) {
		const v = pick(e);
		if (v !== undefined) out[e.name] = v;
	}
	return freeze(out);
};

/** family -> action -> the tool's own name */
export const FAMILY_ACTIONS = freeze(Object.fromEntries(FAMILIES.map((f) => [f.family, Object.fromEntries(Object.entries(/** @type {Record<string, any>} */ (f.actions)).map(([a, e]) => [a, e.full]))])));
/** family -> the field that takes a list of calls */
export const FAMILY_BATCH = freeze(Object.fromEntries(FAMILIES.filter((f) => /** @type {any} */ (f).batch).map((f) => [f.family, /** @type {any} */ (f).batch])));
export const TOOL_AUDIENCE = table((e) => e.audience);
export const TOOL_PERMISSION = table((e) => e.permission);
export const TOOL_BRIEF = table((e) => e.brief);
/**
 * old name -> new name, from the `was` fields (2.0 renames; empty until the first one lands). Never a run-time alias:
 * it feeds the catalog's `renamed` table, the changelog table, the name scan and `npm run catalog:codemod`.
 *   a tool or an action entry `was: ['old_tool']`             the tool's own name changed
 *   a family `was: ['old_family']`                             the family's name changed
 *   an action `wasAction: ['old']` or `['other_family.old']`   the action's name changed, or it moved here
 *   a tool with its own `action` field `wasActions: {say: ['family.old']}`   a family's action became this tool's action
 */
export const RENAMED = freeze(
	Object.fromEntries(
		[
			...[...entries.values()].flatMap((e) => (e.was ?? []).map((old) => [old, e.name])),
			...[...entries.values()].flatMap((e) =>
				Object.entries(/** @type {Record<string, string[]>} */ (/** @type {any} */ (e).wasActions ?? {})).flatMap(([action, olds]) => olds.map((o) => [o, e.name + '.' + action]))
			),
			...FAMILIES.flatMap((f) => (/** @type {any} */ (f).was ?? []).map((/** @type {string} */ old) => [old, f.family])),
			...FAMILIES.flatMap((f) =>
				Object.entries(/** @type {Record<string, any>} */ (f.actions)).flatMap(([action, a]) =>
					(a.wasAction ?? []).map((/** @type {string} */ old) => [old.includes('.') ? old : f.family + '.' + old, f.family + '.' + action])
				)
			)
		].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
	)
);

/**
 * 2.0 AGEN-01: the views a tool list has, and the ONE default every host lists (the agent package's `--tools`, the
 * connector). compact = each family as one tool ({action, <action>: {…}}), full text one what_can_you_do call away;
 * full = every tool on its own with its whole text. Every tool runs in both.
 */
export const LIST_VIEWS = freeze(['compact', 'full']);
export const DEFAULT_LIST_VIEW = 'compact';

/** the lines about several tools at once (see guidance.js) */
export const GUIDANCE = freeze(guidance);

/**
 * The tables the agent package reads, made from the entries. `npm run catalog` writes them to
 * tools/agent/src/catalogTables.js: the package ships to npm on its own and cannot import this folder.
 */
export function packageTables() {
	const all = [...entries.values()];
	const names = (/** @type {(e: CatalogEntry) => any} */ pick) => all.filter(pick).map((e) => e.name);
	const pairs = (/** @type {(e: CatalogEntry) => any} */ pick) => Object.fromEntries(all.filter((e) => pick(e) !== undefined).map((e) => [e.name, pick(e)]));
	const actionBrief = /** @type {Record<string, string>} */ ({});
	for (const f of FAMILIES) {
		for (const [action, a] of Object.entries(/** @type {Record<string, any>} */ (f.actions))) {
			if (a.actionBrief === undefined) continue;
			const own = entries.get(a.full);
			actionBrief[own?.family === f.family && own?.action === action ? a.full : f.family + '.' + action] = a.actionBrief;
		}
	}
	for (const g of STANDALONE) for (const e of g) if (e.actionBrief !== undefined) actionBrief[e.name] = e.actionBrief;
	return clone({
		TOOL_ANNOTATIONS: pairs((e) => (e.title === undefined ? undefined : { title: e.title, ...e.marks })),
		GUIDANCE: guidance,
		CONNECTOR_STANDALONE: names((e) => e.standalone),
		HELPED: names((e) => e.helped),
		BRIDGE_ONLY_FIELDS: pairs((e) => e.bridgeOnlyFields),
		LEAN_FIELDS: pairs((e) => e.lean),
		CONNECTOR_BRIEF: pairs((e) => e.connectorBrief),
		ACTION_BRIEF: actionBrief,
		EVERYDAY_TOOLS: names((e) => e.everyday),
		LIST_VIEWS,
		DEFAULT_LIST_VIEW
	});
}
