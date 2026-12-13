// Roadmap 86 T4 (+ 56 C19) — THE STATIC TOOL CATALOG, one builder for every MCP surface that must list
// tools before a page is up: the Claude connector's Worker (claude.ai reads tools/list ONCE, at chat
// start, and ignores list_changed) and `serve --static-tools`. Pure: no SDK, no browser.
//
// The host half is whatever the app's `tpAgent.tools()` answers (core `scripts/agent-tool-catalog.mjs`
// loads the app's own modules to get it), mapped by mcpTools.js exactly as a live session maps it, plus
// the bridge tools a tab answers itself. Nobody hand-writes a tool. The instructions (86 T3) are built
// from the same list, so a line about a tool appears only while that tool exists.

import { readFileSync } from 'node:fs';
import { helpCall, sayToolNames, withAnswerFields, resolveFamilyCall, audienceOf, permissionOf } from './connectorCalls.js';
import { mapHostTools, bridgeTools, connectorOnlyTools, BRIDGE_TOOL_NAMES } from './mcpTools.js';
import { DIET, withoutDefaults, askFirstSchema, bareRepeats, brief, consentSentences, dietSchema, impliedObjects, leanSchema, shareFields, slimSchema } from './listingDiet.js';
import { CONNECTOR_BRIEF, ACTION_BRIEF, DESCRIBED_ACTIONS, FIELDS_KEPT, ASKED_FIRST, WHOLE_FIELDS, NO_DEFAULTS } from './listingBriefs.js';
import { TOOL_ANNOTATIONS, GUIDANCE, CONNECTOR_STANDALONE, HELPED, BRIDGE_ONLY_FIELDS, LEAN_FIELDS } from './catalogTables.js';

/** Bump when the catalog's SHAPE changes (not when tools change). 2 = titles + annotations. */
// 2.0 AGEN-41: the call resolver and the name rewrite live in connectorCalls.js (import-free, so another runtime can
// take the file as it is); the names stay exported here
export { helpCall, sayToolNames, withAnswerFields, resolveFamilyCall, audienceOf, permissionOf };

export const CATALOG_FORMAT = 2;

/** @typedef {Readonly<Record<string, {title: string, summary: string, actions: Record<string, string>, batch?: {key: string, tool: string}}>>} FamilyTable */

/**
 * Per tool: a human title, whether it only reads, and whether an edit may overwrite or remove what is
 * there (MCP `destructiveHint`; false = only adds). The Claude connector directory requires a title and
 * a read-only / destructive hint on EVERY tool. Everything an agent does is undoable, but the hints say
 * what a call does, not whether it can be taken back. A tool missing here is treated as a destructive
 * edit (fail closed) with a title made from its name.
 */
export { TOOL_ANNOTATIONS };

/** a title from a tool name: `create_objects` → `Create objects` @param {string} name */
const titleOf = (name) => (name.charAt(0).toUpperCase() + name.slice(1)).replace(/_/g, ' ');

/**
 * A catalog tool with `title` + `annotations` (MCP 2025-06-18 shapes).
 * @param {{name: string, description: string, inputSchema: any}} t
 */
export function annotate(t) {
	const a = TOOL_ANNOTATIONS[t.name];
	const title = a?.title ?? titleOf(t.name);
	/** @type {Record<string, any>} */
	const annotations = { title, readOnlyHint: !!a?.read };
	if (!a?.read) annotations.destructiveHint = a?.destructive ?? true;
	annotations.openWorldHint = !!a?.openWorld;
	return { name: t.name, title, description: t.description, inputSchema: t.inputSchema, annotations };
}

/** every edit tool: the catalog's non-read tools @type {'EDITS'} */
const EDITS = 'EDITS';

/**
 * 86-fix B4 — THE GUIDANCE, ONE TABLE. claude.ai drops a server's `instructions`, so every line that matters
 * lives in the DESCRIPTION of the tools it is about (`on`); the instructions are the same lines for the
 * clients that do read them. `when` = the tool that must exist for the line to appear at all (default: the
 * first of `on`). `guidanceGaps` (catalog:agent --check, the unit test) fails on an instruction line no
 * description carries.
 * 107 T0: `standing` = a line that holds for the whole conversation; the connector's instructions are those lines only.
 * @type {{line: string, on: (string|'EDITS')[], when?: string, standing?: true}[]}
 */
export { GUIDANCE };

/** @param {{line: string, on: string[], when?: string, standing?: true}} g @param {Set<string>} has */
function applies(g, has) {
	const when = g.when ?? g.on.find((n) => n !== EDITS) ?? '';
	return when.startsWith('!') ? has.has(g.on[0]) && !has.has(when.slice(1)) : has.has(when);
}

/**
 * The server instructions for a voice-first client (claude.ai chat, phone and voice mode). Short,
 * spoken-style, and only about tools in `names` — the GUIDANCE lines, verbatim.
 * @param {string[]} names the tool names the client will see
 * @param {boolean} [standing] 107 T0: only the lines that hold for the whole conversation (whose tab this is, voice,
 *   status first, undo, who "you" is); a line about how to use ONE tool is in that tool's description already
 * @returns {string}
 */
export function connectorInstructions(names, standing = false) {
	const has = new Set(names);
	return GUIDANCE.filter((g) => applies(g, has) && (!standing || g.standing))
		.map((g) => g.line)
		.join('\n');
}

/**
 * The GUIDANCE lines appended to each tool's description (86-fix B4: claude.ai reads descriptions, not
 * instructions). A tool's own text comes first; each line once.
 * @template {{name: string, description: string, annotations?: any}} T @param {T[]} tools @returns {T[]}
 */
export function withGuidance(tools) {
	const has = new Set(tools.map((t) => t.name));
	return tools.map((t) => {
		const isEdit = !(t.annotations?.readOnlyHint === true);
		const lines = GUIDANCE.filter((g) => applies(g, has) && (g.on.includes(t.name) || (isEdit && g.on.includes(EDITS)))).map((g) => g.line);
		const own = String(t.description ?? '').trim();
		return lines.length ? { ...t, description: [own, ...lines.filter((l) => !own.includes(l))].filter(Boolean).join('\n') } : t;
	});
}

/**
 * Instruction lines no tool description carries — the check `catalog:agent --check` runs (86-fix B4).
 * @param {{instructions?: string, tools: {description: string}[]}} catalog @returns {string[]}
 */
export function guidanceGaps(catalog) {
	const lines = String(catalog.instructions ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
	return lines.filter((l) => !catalog.tools.some((t) => String(t.description ?? '').includes(l)));
}

/** a mark table in name order; with `known`, a row for a tool the catalog does not have fails the generator
 * @param {Record<string, any>} marks @param {Set<string> | null} known */
function sortedMarks(marks, known) {
	const stray = known ? Object.keys(marks).filter((n) => !known.has(n)) : [];
	if (stray.length) throw new Error('a permission row for a tool that does not exist (src/lib/agent/toolMarks.js): ' + stray.join(', '));
	return Object.fromEntries(Object.keys(marks).sort().map((n) => [n, marks[n]]));
}

/**
 * Host tools (tpAgent.tools()'s shape) → the static catalog.
 * @param {any[]} hostTools
 * @param {{provenance?: Record<string, any>, connectorExcluded?: string[], listedTools?: any[], families?: Record<string, Record<string, string>>, batch?: Record<string, string>, audience?: Record<string, string>, permission?: Record<string, any>}} [opts]
 * families + batch = the app's own table (src/lib/agent/toolFamilies.js; AGEN-40), else the committed catalog's
 * @returns {{format: number, generator: Record<string, any>, instructions: string, tools: {name: string, title: string, description: string, inputSchema: any, annotations: Record<string, any>}[]}}
 */
export function buildCatalog(hostTools, opts = {}) {
	if (!Array.isArray(hostTools) || !hostTools.length) throw new Error('the host tool list is empty');
	if (opts.listedTools && opts.listedTools.length !== hostTools.length) throw new Error('listedTools and the host tools differ in number');
	const mapped = mapHostTools(hostTools);
	// the bridge tools a page answers itself; `connect` is the agent CLI's (the Worker drops it, serve keeps it)
	const own = bridgeTools('browser');
	const plain = [...mapped.tools, ...own, ...connectorOnlyTools()].map(annotate);
	const tools = withGuidance(plain);
	// 2.0 AGEN-03: `tools` stays each tool's FULL text and fields (what a call is checked against, and what
	// what_can_you_do answers). opts.listedTools = the same tools as an agent's list carries them (the app's short
	// text, no tool over TOOL_CAP): the catalog keeps the ones that differ under `listed`, and the connector's view
	// takes the app's short text while its fields are cut from the full schemas by the connector's own diet.
	const short = opts.listedTools ? withGuidance([...mapHostTools(opts.listedTools).tools, ...listedBridgeTools(own), ...connectorOnlyTools()].map(annotate)) : undefined;
	const listed = short ? Object.fromEntries(short.filter((t, i) => JSON.stringify(t) !== JSON.stringify(tools[i])).map((t) => [t.name, { description: t.description, inputSchema: t.inputSchema }])) : undefined;
	const texts = opts.listedTools ? appTexts([...mapHostTools(opts.listedTools).tools], plain) : undefined;
	const connector = opts.connectorExcluded ? connectorView(plain, opts.connectorExcluded, opts.families ? familyTable(opts.families, opts.batch) : CONNECTOR_FAMILIES, texts) : undefined;
	return {
		format: CATALOG_FORMAT,
		generator: {
			source: 'tpAgent.tools() via core scripts/agent-tool-catalog.cjs, mapped by tools/agent/src/catalog.js',
			hostTools: hostTools.length,
			dropped: mapped.dropped,
			...(opts.provenance ?? {})
		},
		instructions: connectorInstructions(tools.map((t) => t.name)),
		// mcp-fix: what the connector leaves out, on purpose (core's CONNECTOR_BLOCKED_TOOLS); the Worker checks against it
		...(opts.connectorExcluded ? { connectorExcluded: [...opts.connectorExcluded].sort() } : {}),
		// 2.0 AGEN-42: who each tool is for, when not the connector (`agent page`, `local`); the app's toolMarks.js
		...(opts.audience ? { audience: sortedMarks(opts.audience, null) } : {}),
		// 2.0 AGEN-49: what a call needs from the person, when not `free` (`ask once`, `prepare only`, or {default, cases})
		...(opts.permission ? { permission: sortedMarks(opts.permission, new Set(tools.map((t) => t.name))) } : {}),
		tools,
		// 2.0 AGEN-03: the tools an agent's list carries in a shorter form than `tools` (listedCatalogTools applies it)
		...(listed ? { listed } : {}),
		// 85a TB: what the claude.ai connector lists — the same tools, with the 85 ones grouped into families
		...(connector ? { connector } : {})
	};
}

/**
 * 85a TB — THE CONNECTOR'S TOOL FAMILIES (owner tool budget 2026-11-01, roadmap 85's table). The claude.ai
 * connector stays at about 40 tools and its 22 published tools never change, so new work joins as ONE tool per
 * family with an `action` field. Grouping happens ONLY here (and in the Worker, which turns `{action, <action>:
 * {...}}` back into the fine tool before relaying): the tab, local agents and `serve` keep the fine names.
 * `actions` maps an action to the fine tool it runs. The action's fields go in an object named after the action,
 * which carries the fine tool's own schema and description, so nothing about a tool is lost by grouping it.
 * mcp-shapes: a family may also have a BATCH — `batch: {key, tool}` — called as `{<key>: [...]}` with no action
 * (create_shape {shapes: [{action, mesh: {...}}, ...]}); the families map carries it as action `<key>`.
 * 85b built edit_shape `update` (G6b update_mesh), assets search / place / prefab and the effects family (85-world),
 * set_look sky / light / environment (environment = the read), hud and game_setup (85-scene). Reserved, not built
 * yet: none (110 row 3 built create_shape from_image = create_vector {trace}: the app follows a reference image's edge; 73's
 * image-to-3D is generate_mesh, which the connector leaves out).
 * The table below holds each family's title and summary; its actions come from the app (familyTable).
 */
const FAMILY_TEXT = /** @type {Readonly<Record<string, {title: string, summary: string}>>} */ (Object.freeze({
	create_shape: {
		title: 'Make a shape',
		summary:
			'Make shapes the basic objects cannot: lathe (round, turned from a profile: a vase), tube (a round pipe through 3D points), extrude (a solid from a 2D outline), mesh (your own raw vertices and faces), text (3D), path (a route to patrol, not a shape), vector (flat 2D or SVG), loft (a profile swept along a path, or a surface through sections), import (a glTF / GLB / OBJ model).'
	},
	edit_shape: {
		title: 'Reshape or model objects',
		summary:
			'Change the shape of objects that exist: resize or retype in place, model faces and vertices, replace mesh data, copy or mirror, set the point an object turns about, lower the triangle count, align, boolean, merge into one mesh; check = a build in words (floating, buried, open, out of scale); deform = reshape with a lattice (the mesh stays), form = named shapes to blend.',
		// 102 M1: simplify; 107b-small (S1): align / distribute, boolean, convert to mesh
	},
	set_look: {
		title: 'Materials, shaders, sky, light and post effects',
		summary:
			'How things look: materials and textures, node shaders, the sky, fog and lights, the scene\'s post effects, texture mapping and tiling, a pro look in one step, baked light; sky, light and post change the whole scene, so the host is asked first; quality = ask the person to raise THIS device\'s quality.'
	},
	// 85b R1-R4 (lane 85-runtime): playtest is agent-page only (B4b), so the connector's `run` has no playtest;
	// play / stop stay control_simulation's (K1: start Play only when the person asks)
	run: {
		title: 'See and check what the game does',
		summary:
			"What the game does when it runs (inspect, validate, logs), a path-traced photo of the person's view, and what the person's own screen shows: ui = what their tab shows (read-only), stats = their Statistics and Profiler numbers, debug = their node Debugger; play = start / stop Play on their screen, press = press a HUD control or click an object as a player, with the nodes that fired; record = Profiler recordings of their device; assistant = hand a task to the person's own Assistant (their AI provider), the reply as data.",
		// 107-ui-state: ui / stats are new ACTIONS on run, no new connector tool name
		// 107b-nodes: debug = the person's node Debugger (breakpoints, step, watches); 107b-play: play / press; 107b-perf: record; 108 U1: tree / point
		// 108 A1: assistant = the dispatcher's own assistant_task (a connector tab answers it)
		// 113-consent row 5: say {to: "chat", text} = one line in the session's Chat (flag ai-together-3; the `chat` kind)
	},
	assets: {
		title: 'Images and assets',
		summary:
			'Assets to build with: search models, prefabs, sounds, images, CC0 materials and HDRIs by words, place one, keep objects as a prefab, put an image, a sound or an HDR sky into the library, list the fonts.',
		// 110 reference-trace: reference = edit_reference (a reference image's place, scale and level; no new tool name)
	},
	// 85b (1.60, the tool budget's effects row)
	effects: {
		title: 'Terrain, scatter, water, particles and sound',
		summary:
			'The world around the build: terrain, scatter (many trees, rocks or flowers over a terrain or mesh), water, particles (fire, smoke, rain … by preset), a positional sound, the scene\'s background music.'
	},
	// 85-scene (85b): 85 H1 / H2 + the panel shape 67's scene panels reuse
	hud: {
		title: 'Game HUD',
		summary:
			'The game\'s 2D screen overlay: screens of elements (timer, score text, bars, buttons, images) and panels (a menu, a scoreboard). Bind live values with hudtext / hudbar / hudtimer flow nodes whose element is an id. select = the person\'s HUD Editor on a screen.',
		// 107b-nodes: select = the person's HUD Editor on a screen with elements picked
	},
	// 85-scene (85b): 85 H3 + H6; levels / portal / loading / checkpoint join with 91 / 93
	game_setup: {
		title: 'Game setup: spawn, play camera, levels, portals, checkpoints, loading, enemies, title screen, pause, saves, dialogue',
		summary:
			'How the game starts and runs: where Play starts, the play camera and the editor\'s opening view, the Levels table, portals, checkpoints, the loading screen, enemies, dialogue, the title screen, the pause menu, save slots.'
	},
	// 107b-timeline (roadmap 107 part 2 T1, owner-approved name; + owner 29 Nov: .tpanim viewing and editing, custom
	// animations by tool). One new connector name; every action is the editor's own setter, one undo step a call.
	timeline: {
		title: 'Timeline, clips and keys',
		summary:
			"Cutscenes, keys with easing on a whole object, its clips, .tpanim files; open = the person's screen."
	}
}));

/**
 * 2.0 AGEN-40 — ONE FAMILY TABLE, THE APP'S. Which action runs which tool is written once, in the app
 * (src/lib/agent/toolFamilies.js FAMILY_ACTIONS + FAMILY_BATCH: the app owns the tools). The generator hands that
 * map to buildCatalog, which writes it into catalog.json (connector.families, connector.batch); this package, and
 * the Worker, read it there. Only the words a family is listed with (FAMILY_TEXT) are written in this file.
 * @param {Record<string, Record<string, string>>} families family → action → fine tool (a batch key is one of them)
 * @param {Record<string, string>} [batch] family → its batch key
 * @returns {Readonly<Record<string, {title: string, summary: string, actions: Record<string, string>, batch?: {key: string, tool: string}}>>}
 */
export function familyTable(families, batch = {}) {
	/** @type {Record<string, any>} */
	const out = {};
	for (const [family, all] of Object.entries(families ?? {})) {
		const text = FAMILY_TEXT[family];
		if (!text) throw new Error('family ' + family + ' has no title and summary (tools/agent/src/catalog.js FAMILY_TEXT)');
		const key = batch?.[family];
		const actions = Object.fromEntries(Object.entries(all).filter(([action]) => action !== key));
		out[family] = Object.freeze({ ...text, actions: Object.freeze(actions), ...(key && all[key] ? { batch: Object.freeze({ key, tool: all[key] }) } : {}) });
	}
	return Object.freeze(out);
}

/** the committed catalog's table (this file's neighbour; a checkout whose catalog is not generated yet has none) */
function committedTable() {
	try {
		const c = JSON.parse(readFileSync(new URL('../catalog.json', import.meta.url), 'utf8'));
		return familyTable(c?.connector?.families ?? {}, c?.connector?.batch ?? {});
	} catch {
		return familyTable({});
	}
}

/** The connector's families as the committed catalog has them: title, summary, actions, batch. */
export const CONNECTOR_FAMILIES = committedTable();

/** Connector tools that are not in a family: the 22 published ones + undo_last (1.56). A tool in none of these,
 * no family and not left out on purpose fails the generator: a new connector name needs an owner row. */
export { CONNECTOR_STANDALONE };

/** fine tool → `family {action}` wording, for text the connector's model reads @param {FamilyTable} [table] @returns {Map<string, string>} */
export function familyNames(table = CONNECTOR_FAMILIES) {
	const out = new Map();
	for (const [family, f] of Object.entries(table)) {
		// 110 row 3: from_image is a second action of create_vector; a tool's name in a text says its FIRST action (vector)
		for (const [action, tool] of Object.entries(f.actions)) if (!out.has(tool)) out.set(tool, family + " {action: '" + action + "'}");
		if (f.batch) out.set(f.batch.tool, family + ' {' + f.batch.key + ': […]}');
	}
	return out;
}

/** a text with every fine family-member name said the connector's way @param {string} text @param {FamilyTable} [table] */
export function sayFamilyNames(text, table = CONNECTOR_FAMILIES) {
	return sayToolNames(String(text), familyNames(table));
}

/**
 * The connector's view of the catalog: standalone tools as they are, family members replaced by their family
 * (at the first member's place). Throws when a tool is in no list — the budget rule.
 * @param {{name: string, title: string, description: string, inputSchema: any, annotations: Record<string, any>}[]} plain annotated, before guidance
 * @param {string[]} excluded core's CONNECTOR_BLOCKED_TOOLS
 * @param {FamilyTable} [table] the families (the generator's come from the app; else the committed catalog's)
 * @param {Map<string, string>} [texts] the app's short text by tool (appTexts)
 */
export function connectorView(plain, excluded, table = CONNECTOR_FAMILIES, texts) {
	const byName = new Map(plain.map((t) => [t.name, t]));
	const familyOf = new Map();
	const say = (/** @type {string} */ text) => sayFamilyNames(text, table);
	for (const [family, f] of Object.entries(table)) for (const tool of [...Object.values(f.actions), ...(f.batch ? [f.batch.tool] : [])]) familyOf.set(tool, family);
	const stray = plain.map((t) => t.name).filter((n) => !CONNECTOR_STANDALONE.includes(n) && !familyOf.has(n) && !excluded.includes(n));
	if (stray.length)
		throw new Error('tools with no place in the connector (in core src/lib/agent/catalog: an action of a family, `standalone: true`, or an audience): ' + stray.join(', '));
	/** @type {any[]} */
	const list = [];
	/** @type {Record<string, Record<string, string>>} */
	const families = {};
	/** @type {Record<string, string>} family → its batch key (AGEN-40: told apart from the actions) */
	const batches = {};
	let placed = false;
	for (const t of plain) {
		if (!familyOf.has(t.name)) {
			list.push(listedTool(t, texts?.get(t.name)));
			continue;
		}
		if (placed) continue;
		// every family at the place of the first member, in the table's order
		placed = true;
		for (const [family, f] of Object.entries(table)) {
			const actions = Object.entries(f.actions).filter(([, tool]) => byName.has(tool));
			if (!actions.length) continue;
			const batch = f.batch && byName.has(f.batch.tool) ? f.batch : null;
			families[family] = { ...Object.fromEntries(actions), ...(batch ? { [batch.key]: batch.tool } : {}) };
			if (batch) batches[family] = batch.key;
			list.push(
				familyTool(
					family,
					f,
					actions.map(([action, tool]) => [action, /** @type {any} */ (byName.get(tool))]),
					batch ? { key: batch.key, tool: /** @type {any} */ (byName.get(batch.tool)) } : null,
					say
				)
			);
		}
	}
	// listing-diet (1.95): a nested object's `properties` say it is one (impliedObjects); the root keeps its type
	const tools = withGuidance(withoutRepeats(list.map((t) => ({ ...t, inputSchema: impliedObjects(t.inputSchema) }))));
	return { instructions: connectorInstructions(tools.map((t) => t.name), true), families, batch: batches, tools };
}

/** listing-headroom (1.95): a standalone tool whose fields are the same as another tool's (same name, same text)
 * lists them bare; its text says where they are written (update_objects: "as in create_objects"; edit_behaviour:
 * "Same format as create_behaviour") */
export const LIKE_FIELDS = Object.freeze({ update_objects: 'create_objects', edit_behaviour: 'create_behaviour' });

/** listing-headroom: every listed tool with its repeated field texts listed bare (bareRepeats) @param {any[]} list */
function withoutRepeats(list) {
	const byName = new Map(list.map((t) => [t.name, t]));
	return list.map((t) => {
		/** @type {Map<string, Set<string>>} */
		const seen = new Map();
		const like = byName.get(/** @type {Record<string, string>} */ (LIKE_FIELDS)[t.name]);
		if (like) bareRepeats(like.inputSchema, seen);
		return { ...t, inputSchema: bareRepeats(t.inputSchema, seen) };
	});
}

/**
 * local-tool-compact (Q22): the agent bridge's `--tools compact` profile — the connector's short family list built from
 * the host tools the bridge holds (live or the static catalog). Every host tool stays reachable: a tool in no connector
 * list (the ones the connector leaves out, a newer host's tool) is listed on its own, shortened like any standalone.
 * Calls to a family go back to the fine tool through resolveFamilyCall, as in the Worker.
 * @param {{name: string, description: string, inputSchema: any}[]} fine the host tools, mapped
 * @returns {{tools: any[], families: Record<string, Record<string, string>>}}
 */
export function compactView(fine) {
	const plain = fine.map(annotate);
	const member = new Set(Object.values(CONNECTOR_FAMILIES).flatMap((f) => [...Object.values(f.actions), ...(f.batch ? [f.batch.tool] : [])]));
	const loose = plain.map((t) => t.name).filter((n) => !member.has(n) && !CONNECTOR_STANDALONE.includes(n));
	const v = connectorView(plain, loose);
	return { tools: v.tools, families: v.families };
}

/**
 * 107 T0 — consent sentences are never shortened: every sentence of a tool's own description that tells the agent
 * how a question to a person is answered (needsConfirm / confirmId) is in its listing word for word.
 * @param {string} full the tool's own description @param {string} listed its short form @returns {string}
 */
export function withConsent(full, listed) {
	const keep = consentSentences(String(full ?? '')).filter((s) => !listed.includes(s));
	return keep.length ? [listed, ...keep].join(' ') : listed;
}

/** tools whose whole description is about what the person is asked and decides (opening a scene over unsaved
 * changes): consent text is not shortened, so they are listed as they are */
export const CONSENT_TOOLS = Object.freeze(['scene']);

/** the dispatcher's own tools whose long text the app keeps a copy of (src/lib/connector/bridgeHelp.js), so they may be listed short */
export { HELPED };

/** the other tools the tab's dispatcher answers itself (wait_for_edit, join_session …): the tab has no other text of
 * them to hand back, so their listing stays whole */
const WHOLE = new Set([...BRIDGE_TOOL_NAMES, ...connectorOnlyTools().map((t) => t.name), 'what_can_you_do'].filter((n) => !HELPED.includes(n)));

/** 113: fields only an agent of its own (the bridge) serves: the AI in a person's tab IS that person, so it has no
 * label, task line or model of its own to set */
export { BRIDGE_ONLY_FIELDS };

/** @template {{name: string, inputSchema: any}} T @param {T} t @returns {T} */
function withoutBridgeFields(t) {
	const drop = /** @type {Record<string, string[]>} */ (BRIDGE_ONLY_FIELDS)[t.name];
	if (!drop || !t.inputSchema?.properties) return t;
	const properties = Object.fromEntries(Object.entries(t.inputSchema.properties).filter(([k]) => !drop.includes(k)));
	return { ...t, inputSchema: { ...t.inputSchema, properties } };
}

/** build-one-call: fields a standalone tool LISTS as their bare kind only (an array, an object, an enum); the item shapes
 * are other tools' listed shapes (rig set's constraints, animate_parts' fields) and the brief says so; the full schema
 * is what_can_you_do {tool} */
export { LEAN_FIELDS };

/** @param {string} name @param {any} schema */
function leanFields(name, schema) {
	const lean = LEAN_FIELDS[name];
	if (!lean || !schema?.properties) return schema;
	const properties = { ...schema.properties };
	const bare = (/** @type {any} */ p) => (Array.isArray(p.enum) ? { enum: p.enum } : { type: p.type });
	for (const f of lean) {
		// 2.0 AGEN-04: "action.field" names a field inside an action's own object (show)
		const [own, inner] = f.split('.');
		const p = properties[own];
		if (!p) continue;
		if (inner === undefined) properties[own] = bare(p);
		else if (p.properties?.[inner]) properties[own] = { ...p, properties: { ...p.properties, [inner]: bare(p.properties[inner]) } };
	}
	return { ...schema, properties };
}

/** 2.0 AGEN-03: no tool in a tool list weighs more than this ({name, title, description, inputSchema, annotations} as
 * JSON, UTF-8 bytes). The app holds its own tools to a little less (src/lib/agent/toolListing.js TOOL_CAP). */
export const TOOL_CAP = 6000;

/**
 * The bridge's own tools as its list carries them: one over TOOL_CAP (screenshot) is listed in its short form, and
 * the bridge answers its full text itself (bridgeHelp).
 * @template {{name: string, description: string, inputSchema: any}} T @param {T[]} tools @returns {T[]}
 */
export function listedBridgeTools(tools) {
	const enc = new TextEncoder();
	return tools.map((t) => (enc.encode(JSON.stringify(annotate(/** @type {any} */ (t)))).length > TOOL_CAP ? listedTool(t) : t));
}

/**
 * what_can_you_do {tool} for one of the bridge's own tools that is listed short: its full text and fields, in the
 * shape the app's own answer has. null = not one of those (the page answers).
 * @param {any} args @param {{name: string, description: string, inputSchema: any}[]} full @param {{name: string, description: string}[]} shown
 * @returns {{tool: string, help: string, fields: any} | null}
 */
export function bridgeHelp(args, full, shown) {
	const tool = typeof args?.tool === 'string' ? args.tool.trim() : '';
	const t = full.find((x) => x.name === tool);
	if (!t || shown.find((x) => x.name === tool)?.description === t.description) return null;
	return { tool, help: t.description, fields: t.inputSchema };
}

/**
 * The catalog's tools as an agent's list carries them: `tools`, with the shorter forms of `listed` in place.
 * @param {{tools: any[], listed?: Record<string, {description: string, inputSchema: any}>}} catalog @returns {any[]}
 */
export function listedCatalogTools(catalog) {
	const listed = catalog.listed ?? {};
	return catalog.tools.map((t) => (Object.prototype.hasOwnProperty.call(listed, t.name) ? { ...t, ...listed[t.name] } : t));
}

/** a text that already names the tool's own help call (with or without an action) @param {string} name @param {string} text */
const carriesHelp = (name, text) => text.includes(helpCall(name).slice(0, -1));

/**
 * 2.0 AGEN-03 — the short text the app wrote for a tool: the listed description where it differs from the full one.
 * @param {{name: string, description: string}[]} listed @param {{name: string, description: string}[]} full
 * @returns {Map<string, string>}
 */
export function appTexts(listed, full) {
	const own = new Map(full.map((t) => [t.name, t.description]));
	return new Map(listed.filter((t) => own.has(t.name) && own.get(t.name) !== t.description).map((t) => [t.name, t.description]));
}

/**
 * 107 T0 — a standalone tool as the connector lists it: its written brief (listingBriefs.js), or its own text when
 * that is short, else its first sentences; field descriptions shortened; and where anything was shortened, the call
 * that answers the full text.
 * @template {{name: string, description: string, inputSchema: any}} T @param {T} t @param {string} [appText] @returns {T}
 */
export function listedTool(t, appText) {
	t = withoutBridgeFields(t);
	if (WHOLE.has(t.name) || CONSENT_TOOLS.includes(t.name)) return t;
	const own = String(t.description ?? '').trim();
	const size = new TextEncoder().encode(own).length;
	// the package's own tools are written here; an app tool's short text is the app's (2.0 AGEN-03): handed in, or
	// already the description when the list came from a page (it then names its own help call) and is kept whole
	const written = /** @type {Record<string, string>} */ (CONNECTOR_BRIEF)[t.name] ?? appText ?? (carriesHelp(t.name, own) ? own : undefined);
	const short = withConsent(own, written ?? (size <= DIET.tool ? own : brief(own, DIET.tool - 80)));
	const whole = new Set([...WHOLE_FIELDS].filter((f) => f.startsWith(t.name + '.')).map((f) => f.slice(t.name.length + 1)));
	const inputSchema = leanFields(t.name, slimSchema(dietSchema(NO_DEFAULTS.has(t.name) ? withoutDefaults(t.inputSchema) : t.inputSchema, DIET.ownField, '', DIET.inner, whole)));
	const cut = short !== own || JSON.stringify(inputSchema) !== JSON.stringify(t.inputSchema);
	const pointer = 'More: ' + helpCall(t.name) + '.';
	return { ...t, description: cut && !carriesHelp(t.name, short) ? short + ' ' + pointer : short, inputSchema };
}

/**
 * The DETAIL LEVEL of a family action in the connector listing (2.0 AGEN-49: "tier" now means only the permission
 * tier, catalog.json `permission`): 1 = its fields with short text (DESCRIBED_ACTIONS), 2 = field
 * names, structure, enums only (leanSchema), 3 = no fields (askFirstSchema) when the names alone would cost
 * DIET.askFirst bytes or more and FIELDS_KEPT does not hold it at level 2 (107b-tier3, the lane's name then).
 * @param {{name: string, inputSchema: any}} t the fine tool @returns {1 | 2 | 3}
 */
export function actionDetailLevel(t) {
	if (DESCRIBED_ACTIONS.has(t.name)) return 1;
	if (FIELDS_KEPT.has(t.name)) return 2;
	if (ASKED_FIRST.has(t.name)) return 3;
	const cost = (/** @type {any} */ x) => new TextEncoder().encode(JSON.stringify(x)).length;
	return cost(leanSchema(t.inputSchema)) - cost(askFirstSchema(t.inputSchema)) >= DIET.askFirst ? 3 : 2;
}

/** the name this had through 1.97, kept so nothing that imports it breaks */
export const actionTier = actionDetailLevel;

/** a family action's schema in the listing, by its detail level @param {{name: string, inputSchema: any}} t */
function listedActionSchema(t) {
	const level = actionDetailLevel(t);
	return level === 1 ? slimSchema(dietSchema(t.inputSchema, DIET.field, '', DIET.inner)) : level === 2 ? leanSchema(t.inputSchema) : askFirstSchema(t.inputSchema);
}

/**
 * One family as one MCP tool. `{action, <action>: {...}}`; the per-action object has the fine tool's own schema.
 * A batch (mcp-shapes) adds its list at the top level — `{<key>: [...]}`, no action — so `action` is then optional.
 * @param {string} family @param {{title: string, summary: string}} f @param {[string, any][]} actions
 * @param {{key: string, tool: any} | null} [batch] @param {(text: string) => string} [say] fine names said the listing's way
 */
function familyTool(family, f, actions, batch = null, say = sayFamilyNames) {
	/** @type {Record<string, any>} */
	const properties = {
		// 110: no description here; the family's own text says it once ("Call it as {"action": …, "<action>": {…}}")
		action: { type: 'string', enum: actions.map(([a]) => a) }
	};
	// 107 T0: each action's object carries ONE line and its fields with short descriptions; a field that means the
	// same in several actions is written once, in the family's own text; the rest is what_can_you_do {tool, action}
	/** @param {any} t */
	const line = (t) => say(withConsent(t.description, /** @type {Record<string, string>} */ (ACTION_BRIEF)[t.name] ?? brief(String(t.description ?? '').split('\n')[0], DIET.action)));
	const dieted = shareFields(actions.map(([action, t]) => [action, listedActionSchema(t)]));
	// 110 row 3: an action that is a second door into a fine tool (from_image) has its own line, keyed family.action
	const ownLine = (/** @type {string} */ action) => /** @type {Record<string, string>} */ (ACTION_BRIEF)[family + '.' + action];
	const lineOf = new Map(actions.map(([action, t]) => [action, ownLine(action) ? say(ownLine(action)) : line(t)]));
	const levelOf = new Map(actions.map(([action, t]) => [action, actionDetailLevel(t)]));
	for (const [action, schema] of dieted.actions) {
		// a level-3 action with no consent field lists no `properties` at all (shareFields hands back an empty one)
		const { properties: own, ...rest } = schema;
		const keep = levelOf.get(action) !== 3 || Object.keys(own ?? {}).length;
		properties[action] = { ...(keep ? schema : rest), description: lineOf.get(action) };
	}
	// 110 (listing-diet): the answer to a question is repeated as {action, <action>: {…}, confirmId, wait} (the needsConfirm
	// note; withAnswerFields carries the two into the action). `wait` was declared only inside each action, the agent wrote
	// it at the top, and an undeclared number arrived as a string: "args.wait: expected number, got string" was 16 of the
	// 29 refused calls of the tool-choice eval (20 of 34 with the diet). Its type is declared where the agent writes it.
	if (actions.some(([, t]) => t.inputSchema?.properties?.wait)) properties.wait = { type: 'number' };
	const example = actions[0][0];
	// 107b-tier3: one sentence for the three detail levels (fields with text / names only / none) and the help call
	let description =
		f.summary +
		'\nCall it as {"action": "' + example + '", "' + example + '": {…}}. An action with field names only, or with no fields, wants ' + helpCall(family, example).replace('"' + example + '"}', '"<action>"}') + ' first: its full schema.';
	if (dieted.shared.length) description += '\nThe same in every action that has it: ' + dieted.shared.map(([name, text]) => name + ' = ' + text).join('; ') + '.';
	if (batch) {
		// the batch list keeps its own size limit (maxItems): "up to 50" is the one number a first call needs
		const list = dietSchema(batch.tool.inputSchema?.properties?.[batch.key], DIET.field);
		properties[batch.key] = { ...(list ?? { type: 'array' }), description: line(batch.tool) };
		description += '\nMany at once: {"' + batch.key + '": [{"action": "' + example + '", "' + example + '": {…}}, …]} with no action — one call, one undo step.';
	}
	const all = batch ? [...actions, [batch.key, batch.tool]] : actions;
	const edits = all.filter(([, t]) => !t.annotations.readOnlyHint);
	const annotations = {
		title: f.title,
		readOnlyHint: false,
		destructiveHint: edits.some(([, t]) => t.annotations.destructiveHint !== false),
		openWorldHint: all.some(([, t]) => t.annotations.openWorldHint === true)
	};
	return { name: family, title: f.title, description, inputSchema: { type: 'object', properties, ...(batch ? {} : { required: ['action'] }) }, annotations };
}

/**
 * mcp-fix: the tab's list and the catalog must agree. Fails on a tool a connector tab answers that the catalog neither
 * lists nor leaves out on purpose, and on a listed tool no connector tab can answer. `tabTools` comes from a real
 * createConnectorAgent(); `conditional` = tools the tab offers only sometimes (status.missingTools says why).
 * @param {{tabTools: string[], own: string[], conditional?: string[], catalogTools: string[], excluded: string[]}} facts
 * @returns {string[]} the problems, in words
 */
export function connectorToolGaps(facts) {
	const { tabTools, own, conditional = [], catalogTools, excluded } = facts;
	const out = new Set(excluded);
	const listed = new Set(catalogTools.filter((n) => !out.has(n)));
	const answered = new Set([...tabTools, ...own, ...conditional].filter((n) => !out.has(n)));
	return [
		...[...answered].filter((n) => !listed.has(n)).map((n) => n + ': a connector tab answers it, but it is neither in the catalog nor in CONNECTOR_BLOCKED_TOOLS'),
		...[...listed].filter((n) => !answered.has(n)).map((n) => n + ': in the catalog, but no connector tab answers it')
	];
}
