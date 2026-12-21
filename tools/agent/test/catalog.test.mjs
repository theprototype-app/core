// The static tool catalog (roadmap 86 T4 + 56 C19) and its voice instructions (86 T3). Pure: no browser.
// Run: node test/catalog.test.mjs
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { buildCatalog, connectorInstructions, annotate, guidanceGaps, withGuidance, CATALOG_FORMAT, CONNECTOR_FAMILIES, CONNECTOR_STANDALONE, connectorView, listedTool, withConsent, LIKE_FIELDS, helpCall, HELPED, BRIDGE_ONLY_FIELDS, LEAN_FIELDS, CONSENT_TOOLS, resolveFamilyCall, audienceOf, permissionOf, familyTable, actionTier, sayFamilyNames, sayToolNames, familyNames, actionDetailLevel } from '../src/catalog.js';
import { BRIDGE_TOOL_NAMES } from '../src/mcpTools.js';
import { DIET, LISTING_BUDGET, MORE, CONSENT, askFirstSchema, bareRepeats, brief, consentSentences, dietSchema, impliedObjects, leanSchema, repeatsName, sentences, shareFields, slimSchema } from '../src/listingDiet.js';
import { CONNECTOR_BRIEF, ACTION_BRIEF, DESCRIBED_ACTIONS, FIELDS_KEPT } from '../src/listingBriefs.js';
// 2.0 AGEN-03: an app tool's short text is the app's own (a module that imports nothing)
import { TOOL_BRIEF } from '../../../src/lib/agent/toolBriefs.js';
import { TOOL_CAP, listedCatalogTools, listedBridgeTools, bridgeHelp, appTexts } from '../src/catalog.js';
import { bridgeTools } from '../src/mcpTools.js';

let pass = 0;
let fail = 0;
const check = (name, cond) => {
	if (cond) {
		pass++;
		console.log('PASS ' + name);
	} else {
		fail++;
		console.log('FAIL ' + name);
	}
};

const host = [
	{ type: 'function', function: { name: 'list_scene', description: 'look', parameters: { type: 'object', properties: {} } } },
	{ type: 'function', function: { name: 'create_objects', description: 'make', parameters: { type: 'object', properties: { objects: { type: 'array' } } } } },
	{ type: 'function', function: { name: 'status', description: 'a host tool shadowing a bridge tool', parameters: {} } },
	{ type: 'function', function: { name: 'bad name!', description: 'dropped' } }
];
const c = buildCatalog(host, { provenance: { coreRef: 'v9.9.9' } });
check('format is stamped', c.format === CATALOG_FORMAT);
check('host tools first, schemas verbatim', c.tools[1].name === 'create_objects' && c.tools[1].inputSchema.properties.objects.type === 'array');
check('the bridge tools follow (connect, status, screenshot, wait_for_edit)', BRIDGE_TOOL_NAMES.every((n) => c.tools.some((t) => t.name === n)));
check('a host tool shadowing a bridge tool and an invalid name are dropped and reported', c.generator.dropped.includes('status') && c.generator.dropped.includes('bad name!'));
check('provenance is kept', c.generator.coreRef === 'v9.9.9' && c.generator.hostTools === 4);
let threw = false;
try {
	buildCatalog([]);
} catch {
	threw = true;
}
check('an empty host list is refused (a broken capture must not publish an empty catalog)', threw);

// the connector directory: every tool has a title and a read-only or destructive hint
check('every tool has a title and readOnlyHint (+ destructiveHint on edits)', c.tools.every((t) => t.title && t.annotations.title === t.title && typeof t.annotations.readOnlyHint === 'boolean' && (t.annotations.readOnlyHint || typeof t.annotations.destructiveHint === 'boolean')));
check('list_scene reads, create_objects only adds, delete_objects destroys', annotate({ name: 'list_scene' }).annotations.readOnlyHint === true && annotate({ name: 'create_objects' }).annotations.destructiveHint === false && annotate({ name: 'delete_objects' }).annotations.destructiveHint === true);
const unknown = annotate({ name: 'brand_new_tool', description: '', inputSchema: {} });
check('an unlisted tool fails closed: a destructive edit with a title from its name', unknown.title === 'Brand new tool' && unknown.annotations.readOnlyHint === false && unknown.annotations.destructiveHint === true);

// T3: the instructions speak only about tools that exist
const base = connectorInstructions(['status', 'list_scene', 'create_objects']);
check('voice rules are always there', /VOICE/.test(base) && /Never read out uuids/.test(base) && /turn on AI building/.test(base));
check('no line about a missing tool', !/in front of me|describe_node_types|screenshot|what_can_you_do|attach_to_user/.test(base));
const full = connectorInstructions(['status', 'list_scene', 'create_flow_nodes', 'describe_node_types', 'join_session', 'attach_to_user', 'screenshot', 'what_can_you_do']);
check('spatial (85 S1) and prop (85 P1) lines appear once the tools land (2.0 AGEN-13: a person\'s tab, where status {users: true} answers)', /For "in front of me", call status \{users: true\}/.test(full) && /flashlight/.test(full));
check('describe_node_types is named beside flow nodes', /describe_node_types before wiring/.test(full));
// 2.0 AGEN-13: this list is a person's tab (join_session), so it carries the "You act as this person" line too; without it the text is under 1200
check('the instructions stay short (< 1600 chars with every line a person\'s tab can carry)', full.length < 1600 && connectorInstructions(['status', 'list_scene', 'create_flow_nodes', 'describe_node_types', 'attach_to_user', 'screenshot', 'what_can_you_do']).length < 1200);

// 86-fix B4: claude.ai drops server instructions — every instruction line lives in a tool description too
check('every instruction line is in some tool description (built catalog)', guidanceGaps(c).length === 0);
// 110 (listing-diet): data first. Before, these two checks held "Take a screenshot after each change to check your work."
// on every edit tool and off every read tool; now they hold that NO tool says it, and that the one data-first line sits on
// the screenshot tool only (it is about when to take a picture).
const SHOT_LINE = 'Check an edit by its answer\'s `changed` (short; `verbose: true` on the edit adds boxes, sizes and counts): take a screenshot when the look matters, not after every change.';
check('no tool says to take a screenshot after each change', c.tools.length > 0 && c.tools.every((t) => !/screenshot after each change/i.test(t.description)));
check('the data-first line is on the screenshot tool and on no other', c.tools.filter((t) => t.description.includes(SHOT_LINE)).map((t) => t.name).join() === 'screenshot' && c.instructions.includes(SHOT_LINE));
check('status says to call it first and carries the voice rules', /Call status first/.test(c.tools.find((t) => t.name === 'status').description) && /VOICE/.test(c.tools.find((t) => t.name === 'status').description));
check('a tool keeps its own text first', c.tools.find((t) => t.name === 'create_objects').description.startsWith('make'));
check('a line only the instructions carry is a gap (the check catalog:agent --check runs)', guidanceGaps({ instructions: 'Say hello.\n' + c.instructions, tools: c.tools }).join() === 'Say hello.');
check('withGuidance never repeats a line a description already holds', withGuidance([{ name: 'status', description: 'Call status first: it says whether you may edit (a viewer can only look).', annotations: { readOnlyHint: true } }])[0].description.split('Call status first').length === 2);
check('status {users: true} (86-fix, 2.0 AGEN-13) is listed read-only, names the person you act as, and where_are_users is gone', c.tools.some((t) => t.name === 'status' && t.annotations.readOnlyHint === true && t.inputSchema.properties.users?.type === 'boolean' && t.inputSchema.properties.pings?.type === 'boolean' && /"you": true/.test(t.description) && /in front of me/.test(t.description)) && !c.tools.some((t) => t.name === 'where_are_users'));
check('status says you act as the person in their own tab', /You act as this person in their own tab/.test(c.tools.find((t) => t.name === 'status').description));
check('join_session (86-fix N2) is listed as an edit that asks the person', c.tools.some((t) => t.name === 'join_session' && t.annotations.destructiveHint === true && /presses Join/.test(t.description)));

// 85a TB: the connector's families (owner tool budget 2026-11-01)
{
	const fine = (name, extra = {}) => annotate({ name, description: 'about ' + name + ', see set_pivot', inputSchema: { type: 'object', properties: { x: { type: 'number' } } }, ...extra });
	const plain = [fine('list_scene'), fine('create_lathe'), fine('set_pivot'), fine('get_material'), fine('set_material'), fine('history'), fine('playtest')];
	const v = connectorView(plain, ['playtest']);
	const names = v.tools.map((t) => t.name);
	check('TB: family members are replaced by their family, standalone + excluded tools stay', names.join() === 'list_scene,create_shape,edit_shape,set_look,history,playtest');
	check('TB: a family lists only the actions whose tool exists', JSON.stringify(v.families.create_shape) === '{"lathe":"create_lathe"}' && Object.keys(v.families.set_look).join() === 'material,get_material');
	const look = v.tools.find((t) => t.name === 'set_look');
	// 2.0 connector-trim: every set_look action lists no fields (ASKED_FIRST); a described action (lathe) and a kept one (pivot) carry the tool's own
	check('TB: the action is required and an enum; each action carries its tool\'s own schema, or none when its help is asked first', look.inputSchema.required.join() === 'action' && look.inputSchema.properties.action.enum.join() === 'material,get_material' && !('properties' in look.inputSchema.properties.material) && 'x' in v.tools.find((t) => t.name === 'create_shape').inputSchema.properties.lathe.properties && 'x' in v.tools.find((t) => t.name === 'edit_shape').inputSchema.properties.pivot.properties);
	// 110 (listing-diet): the check above used to read material.properties.x.type === 'number' (the action's object was the
	// fine schema with its scalar types); a listed action carries its field NAMES now, and the types are the help's
	check('110: a described action lists its fields without scalar types', v.tools.find((t) => t.name === 'create_shape').inputSchema.properties.lathe.properties.x.type === undefined);
	// listing-diet (1.95): the action's object read material.type === 'object' here; its `properties` say it now (impliedObjects)
	check('listing-diet: a listed action object drops "type": "object" (its properties say it); the tool\'s root keeps it', v.tools.find((t) => t.name === 'create_shape').inputSchema.properties.lathe.type === undefined && look.inputSchema.type === 'object');
	const imp = impliedObjects({ type: 'object', properties: { a: { type: 'object', properties: { b: { type: 'array', items: { type: 'object', properties: { c: {} } } } } }, bag: { type: 'object' }, list: { type: 'array' }, either: { anyOf: [{ type: 'object', properties: { d: {} } }, { type: 'string' }] } } });
	check('listing-diet: impliedObjects drops a nested object / array type only where its properties / items say it; root, bare objects and arrays, and anyOf alternatives keep theirs', JSON.stringify(imp) === '{"type":"object","properties":{"a":{"properties":{"b":{"items":{"properties":{"c":{}}}}}},"bag":{"type":"object"},"list":{"type":"array"},"either":{"anyOf":[{"type":"object","properties":{"d":{}}},{"type":"string"}]}}}');
	// 2.0 AGEN-19: pivot has a written line now, so the check reads an action whose line is cut from its own text (simplify)
	{
		const s = connectorView([fine('simplify_mesh'), fine('set_pivot')], []).tools.find((t) => t.name === 'edit_shape').inputSchema.properties.simplify.description;
		check('TB: fine names inside a family say the connector\'s way', /edit_shape \{action: 'pivot'\}/.test(s) && !/\bset_pivot\b/.test(s));
	}
	check('TB: a family is an edit; read-only only when every action is (it never is)', look.annotations.readOnlyHint === false && typeof look.annotations.destructiveHint === 'boolean');
	check('TB: the connector view has its own instructions and no guidance gap', typeof v.instructions === 'string' && guidanceGaps(v).length === 0);
	let stray = '';
	try {
		connectorView([...plain, fine('brand_new_tool')], ['playtest']);
	} catch (e) {
		stray = String(e.message);
	}
	check('TB: a tool in no family, not standalone and not excluded fails the generator (a new name needs an owner row)', /brand_new_tool/.test(stray));
	const fam = { set_look: { material: 'set_material', get_material: 'get_material' } };
	check('TB resolve: {action, <action>: {...}} → the fine tool with the inner fields', JSON.stringify(resolveFamilyCall(fam, 'set_look', { action: 'material', material: { objects: ['a'], color: '#f00' } })) === '{"tool":"set_material","args":{"objects":["a"],"color":"#f00"}}');
	check(
		'mcp-diorama2 17: a repeat with confirmId / wait beside the action object keeps them (the host\'s Allow reaches the call)',
		JSON.stringify(resolveFamilyCall(fam, 'set_look', { action: 'material', material: { color: '#f00' }, confirmId: 'c1', wait: 30 }).args) === '{"color":"#f00","confirmId":"c1","wait":30}'
	);
	check('TB resolve: flattened fields still work', JSON.stringify(resolveFamilyCall(fam, 'set_look', { action: 'get_material', uuid: 'u' })) === '{"tool":"get_material","args":{"uuid":"u"}}');
	check('fw-mcp-enhance M1: verbose written beside the action reaches the fine tool', JSON.stringify(resolveFamilyCall(fam, 'set_look', { action: 'material', material: { color: '#f00' }, verbose: true }).args) === '{"color":"#f00","verbose":true}');
	check('TB resolve: an unknown action names the ones there are', /one of material, get_material/.test(resolveFamilyCall(fam, 'set_look', { action: 'paint' }).error ?? ''));
	check('107-int-2 Q5: an unknown action names the help call', /\. Its actions in full: what_can_you_do \{"tool": "set_look"\}\.$/.test(resolveFamilyCall(fam, 'set_look', { action: 'paint' }).error ?? ''));
	check('TB resolve: not a family = null', resolveFamilyCall(fam, 'list_scene', {}) === null);
	// mcp-shapes: create_shape {shapes: [...]} = the batch tool, no action
	{
		const withBatch = connectorView([...plain, fine('create_mesh'), fine('create_shapes', { inputSchema: { type: 'object', properties: { shapes: { type: 'array', maxItems: 50 } }, required: ['shapes'] } })], ['playtest']);
		const shape = withBatch.tools.find((t) => t.name === 'create_shape');
		check('batch: the family map carries the batch key, create_shapes is not listed on its own', JSON.stringify(withBatch.families.create_shape) === '{"lathe":"create_lathe","mesh":"create_mesh","shapes":"create_shapes"}' && !withBatch.tools.some((t) => t.name === 'create_shapes'));
		check('batch: shapes is a top-level list, not an action, and action is then optional', shape.inputSchema.properties.shapes.type === 'array' && shape.inputSchema.properties.shapes.maxItems === 50 && !shape.inputSchema.properties.action.enum.includes('shapes') && shape.inputSchema.required === undefined && /Many at once/.test(shape.description));
		const bf = withBatch.families;
		check('batch resolve: {shapes: [...]} with no action → create_shapes', JSON.stringify(resolveFamilyCall(bf, 'create_shape', { shapes: [{ action: 'mesh' }] })) === '{"tool":"create_shapes","args":{"shapes":[{"action":"mesh"}]}}');
		// 2.0 AGEN-18: the batch key is a list with no action, never an action (no second door)
		check('AGEN-18: {action: "shapes"} is refused and says the list form', /shapes is not an action of create_shape: send the list as \{"shapes": \[\.\.\.\]\} with no action/.test(resolveFamilyCall(bf, 'create_shape', { action: 'shapes', shapes: { shapes: [{ action: 'mesh' }] } }, withBatch.batch).error ?? ''));
		check('D9 round 4: {action: "shapes", shapes: [...]} with no batch table is refused too (the list never drops)', /shapes is not an action of create_shape/.test(resolveFamilyCall(bf, 'create_shape', { action: 'shapes', shapes: [{ action: 'mesh' }] }).error ?? ''));
		check('AGEN-18: an unknown action does not name the batch key as one', /one of lathe, mesh\./.test(resolveFamilyCall(bf, 'create_shape', { action: 'paint' }, withBatch.batch).error ?? ''));
		check('AGEN-18: the list form still runs with the batch table given', resolveFamilyCall(bf, 'create_shape', { shapes: [{ action: 'mesh' }] }, withBatch.batch).tool === 'create_shapes');
		check('batch resolve: the single form is unchanged', JSON.stringify(resolveFamilyCall(bf, 'create_shape', { action: 'mesh', mesh: { vertices: [] } })) === '{"tool":"create_mesh","args":{"vertices":[]}}');
		check('batch: create_shapes is said the connector\'s way', sayFamilyNames('use create_shapes or create_mesh') === "use create_shape {shapes: […]} or create_shape {action: 'mesh'}");
		check('batch: a family with a batch keeps the other families required:[action]', withBatch.tools.find((t) => t.name === 'set_look').inputSchema.required.join() === 'action');
	}
	check('TB: the 22 published tools + history are standalone', ['list_scene', 'create_objects', 'update_objects', 'delete_objects', 'group_objects', 'clear_scene', 'animate_parts', 'create_flow_nodes', 'update_flow_nodes', 'describe_node_types', 'create_behaviour', 'edit_behaviour', 'set_physics', 'create_joints', 'control_simulation', 'what_can_you_do', 'status', 'screenshot', 'wait_for_edit', 'join_session', 'history'].every((n) => CONNECTOR_STANDALONE.includes(n)));
	// 110 row 3: one family may open the same tool by two actions (create_shape vector and from_image = create_vector);
	// two FAMILIES never share a tool (a call's family is still one), and a family member is never standalone
	check('TB: no tool is in two families, and none is also standalone', (() => {
		const per = Object.values(CONNECTOR_FAMILIES).map((f) => [...new Set(Object.values(f.actions))]);
		const all = per.flat();
		return new Set(all).size === all.length && !all.some((t) => CONNECTOR_STANDALONE.includes(t));
	})());
	check('TB: a tool with two actions is said by its first (create_vector = vector, not from_image)', sayFamilyNames('use create_vector') === "use create_shape {action: 'vector'}");
	check('TB: from_image runs create_vector with its fields', JSON.stringify(resolveFamilyCall({ create_shape: CONNECTOR_FAMILIES.create_shape.actions }, 'create_shape', { action: 'from_image', from_image: { kind: 'trace', trace: { at: [1, 2] } } })) === '{"tool":"create_vector","args":{"kind":"trace","trace":{"at":[1,2]}}}');
	check('TB: sayFamilyNames leaves other words alone', sayFamilyNames('use set_material, not set_materials or list_scene') === "use set_look {action: 'material'}, not set_materials or list_scene");
	// mcp-diorama2 item 4: the 1.60 rewrite replaced English words that are also tool names and JSON keys
	check('diorama2: a one-word tool name in prose stays a word', sayFamilyNames('Build a campfire with logs and a warm light; scatter rocks on the terrain by the water, keep it as a prefab') === 'Build a campfire with logs and a warm light; scatter rocks on the terrain by the water, keep it as a prefab');
	check('diorama2: a one-word tool name written as code is rewritten', sayFamilyNames('read `logs` for the error') === "read `inspect {action: 'logs'}` for the error");
	check('diorama2: a JSON key and a JSON value that IS the name are data', sayFamilyNames('{"logs":[],"tool":"create_mesh","note":"use set_geometry"}') === '{"logs":[],"tool":"create_mesh","note":"use edit_shape {action: \'params\'}"}');
	check('diorama2: the longest name wins (create_shapes, not create_shape + s)', sayToolNames('create_shapes', new Map([['create_shape', 'A'], ['create_shapes', 'B']])) === 'B');
}

// mcp-diorama2 item 4 — THE GUARD: no one-word family member ever turns up rewritten in the committed connector text
// outside backticks (the "as a assets {action: 'prefab'}" / "the effects {action: 'terrain'}'s centre" corruption)
{
	const words = [...familyNames()].filter(([fine]) => !fine.includes('_'));
	const texts = [];
	const walk = (x) => (typeof x === 'string' ? texts.push(x) : x && typeof x === 'object' ? Object.values(x).forEach(walk) : null);
	walk(JSON.parse(fs.readFileSync(new URL('../catalog.json', import.meta.url), 'utf8')).connector?.tools ?? []);
	const bad = [];
	for (const t of texts) for (const [, say] of words) for (let i = t.indexOf(say); i >= 0; i = t.indexOf(say, i + 1)) if (t[i - 1] !== '`') bad.push(t.slice(Math.max(0, i - 30), i + say.length + 10));
	check('diorama2: no English word in the connector catalog was rewritten into a tool reference' + (bad.length ? ' — ' + bad.slice(0, 3).join(' | ') : ''), words.length > 3 && bad.length === 0);
}

// the committed catalog (written by core scripts/agent-tool-catalog.cjs) parses and has the instructions
const committed = JSON.parse(fs.readFileSync(new URL('../catalog.json', import.meta.url), 'utf8'));
check('catalog.json carries tools + instructions', committed.tools.length > 10 && committed.instructions === connectorInstructions(committed.tools.map((t) => t.name)));
check('catalog.json: no guidance only in the instructions', guidanceGaps(committed).length === 0);
check('catalog.json tools all carry titles + hints', committed.tools.every((t) => t.title && t.annotations && typeof t.annotations.readOnlyHint === 'boolean'));
check('catalog.json lists describe_node_types and what_can_you_do', ['describe_node_types', 'what_can_you_do'].every((n) => committed.tools.some((t) => t.name === n)));

check('catalog.json carries the connector view: the 5 new names of 1.56 and every family action runnable', (() => {
	const v = committed.connector;
	const names = v.tools.map((t) => t.name);
	const fine = new Set(committed.tools.map((t) => t.name));
	return ['create_shape', 'edit_shape', 'set_look', 'assets', 'history'].every((n) => names.includes(n)) && Object.values(v.families).every((a) => Object.values(a).every((t) => fine.has(t))) && guidanceGaps(v).length === 0;
})());

check('catalog.json: 85-scene adds hud + game_setup and set_look {sky, light, environment}', (() => {
	const v = committed.connector;
	const f = v.families;
	return (
		f.hud?.create === 'create_hud' && f.hud?.list === 'list_hud' && f.hud?.update === 'edit_hud' && f.hud?.panel === 'hud_panel' &&
		f.game_setup?.spawn === 'place_spawn' && f.game_setup?.play_camera === 'set_play_camera' &&
		f.set_look?.sky === 'set_sky' && f.set_look?.light === 'set_light' && f.set_look?.environment === 'get_environment'
	);
})());

// 85b (1.60): `run` joins; playtest stays agent-page only (B4b) — out of the family, left out by the Worker.
// 107b P1 (roadmap 107 Q5, owner 29 Nov): play {play} = play_mode, the person's OWN Play (a person tool, its own first-use
// question, never VR / AR), and play {press} = press_game; never playtest, which drives the page it runs in
check('catalog.json: the inspect and play families (2.0, were run) = inspect / validate / logs + play / press on the person\'s own Play, playtest left out of the connector', (() => {
	const inspect = committed.connector.families.inspect ?? {};
	const play = committed.connector.families.play ?? {};
	return inspect.inspect === 'inspect_runtime' && inspect.validate === 'validate_scene' && inspect.logs === 'logs' && play.play === 'play_mode' && play.press === 'press_game' && !Object.values(play).includes('playtest') && committed.connector.families.run === undefined && (committed.connectorExcluded ?? []).includes('playtest');
})());

// 2.0 arg-coerce (TEST-21): an action's fields or a batch list written as JSON text resolve as the object / list would.
// Table = the committed catalog: every family, every action.
{
	const families = committed.connector.families;
	let cases = 0;
	const wrong = [];
	for (const [family, actions] of Object.entries(families)) {
		for (const [action, tool] of Object.entries(actions)) {
			cases++;
			const inner = { uuid: 'u', points: [[0, 0], [1, 0]], on: true };
			const plain = JSON.stringify(resolveFamilyCall(families, family, { action, [action]: inner, confirmId: 'c1' }));
			for (const text of [JSON.stringify(inner), ' ' + JSON.stringify(inner, null, 1) + '\n']) {
				const got = JSON.stringify(resolveFamilyCall(families, family, { action, [action]: text, confirmId: 'c1' }));
				if (got !== plain || !got.includes('"tool":"' + tool + '"')) wrong.push(family + '.' + action);
			}
			// text that is not an object's JSON is not read: the fields are dropped as before (the tab names what is missing)
			for (const text of ['{"uuid":', '[1,2]', 'box', '"{}"', '12']) {
				const r = resolveFamilyCall(families, family, { action, [action]: text });
				if (r.tool !== tool || JSON.stringify(r.args) !== '{}') wrong.push(family + '.' + action + ' kept ' + text);
			}
			// a batch (the action key holds a list, no action) is read from its text too, and only from a list's text
			const list = [{ action: 'mesh' }];
			const batch = JSON.stringify(resolveFamilyCall(families, family, { [action]: list }));
			if (JSON.stringify(resolveFamilyCall(families, family, { [action]: JSON.stringify(list) })) !== batch) wrong.push(family + '.' + action + ' batch');
			if (!resolveFamilyCall(families, family, { [action]: '{"a":1}' }).error) wrong.push(family + '.' + action + ' batch from an object');
		}
	}
	check('arg-coerce: every family action (' + cases + ') resolves its fields from JSON text as from the object; other text is not read', cases > 60 && wrong.length === 0);
	if (wrong.length) console.log('  ' + wrong.slice(0, 8).join(', '));
	const hud = resolveFamilyCall(families, 'hud', { action: 'create', create: '{"screens":[{"name":"Timer"}]}' });
	check('arg-coerce: the TEST-21 call hud {action: "create", create: "<json>"} reaches create_hud with its screens', hud.tool === 'create_hud' && hud.args.screens[0].name === 'Timer');
	check('arg-coerce: a text over the cap and a forbidden-key text are left for the tab to refuse', JSON.stringify(resolveFamilyCall(families, 'hud', { action: 'create', create: '{"a":"' + 'x'.repeat(200000) + '"}' }).args) === '{}' && Object.keys(resolveFamilyCall(families, 'hud', { action: 'create', create: '{"__proto__":{"x":1}}' }).args).join() === '__proto__' && {}.x === undefined);
}

// 64-text TX7: 3D text rides existing families — create_shape {text}, assets {fonts}; no new top-level name
check('catalog.json: 64-text adds create_shape {text} + assets {fonts}, no new connector name', (() => {
	const v = committed.connector;
	const f = v.families;
	const names = new Set([...Object.keys(f), ...(v.tools ?? []).map((/** @type {any} */ t) => t.name)]);
	return f.create_shape?.text === 'create_text' && f.assets?.fonts === 'list_fonts' && !names.has('create_text') && !names.has('list_fonts') && !names.has('text');
})());

// 78 F4: the Path object rides create_shape {path}; no new connector name
check('catalog.json: 78 adds create_shape {path}, no new connector name', (() => {
	const v = committed.connector;
	const f = v.families;
	const names = new Set([...Object.keys(f), ...(v.tools ?? []).map((/** @type {any} */ t) => t.name)]);
	return f.create_shape?.path === 'create_path' && !names.has('create_path') && !names.has('path');
})());

// ── 107 T0: the connector's listing diet ─────────────────────────────────────────────────────────────────────
{
	const size = (/** @type {string} */ s) => new TextEncoder().encode(s).length;
	check('diet: brief keeps a text that fits, whole', brief('Short text. Two sentences.', 100) === 'Short text. Two sentences.');
	check('diet: brief keeps whole sentences and marks the cut', brief('First sentence here. Second sentence that is rather long and will not fit.', 30) === 'First sentence here. ' + MORE);
	check('diet: a first sentence that is too long is cut at a clause, never inside a word', (() => {
		const out = brief('uuid of a group (or any object, not a light or camera) to nest under — position and rotation are then LOCAL to it', 60);
		return out.endsWith(MORE) && size(out) <= 60 && /^uuid of a group/.test(out) && !/\s…$/.test(out);
	})());
	check('diet: "e.g." does not end a sentence', sentences('Spin a rotor, e.g. A fan. Then stop.').length === 2);
	check('diet: a description that only repeats the field name goes', repeatsName('parentUuid', 'the parent uuid') && repeatsName('name', 'Name.') && !repeatsName('rotation', 'Euler radians'));
	const schema = { type: 'object', properties: { name: { type: 'string', description: 'the name' }, at: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'x'.repeat(40) + '. ' + 'y'.repeat(200) }, kind: { type: 'string', enum: ['a', 'b'], description: 'which' }, confirmId: { type: 'string', description: 'the id a needsConfirm answer gave: ' + 'z'.repeat(200) } }, required: ['at'] };
	const d = dietSchema(schema, 64);
	check('diet: dietSchema keeps every name, type, enum, limit and required', Object.keys(d.properties).join() === 'name,at,kind,confirmId' && d.properties.at.minItems === 3 && d.properties.at.items.type === 'number' && d.properties.kind.enum.join() === 'a,b' && d.required.join() === 'at');
	check('diet: dietSchema shortens prose and drops a name echo', d.properties.name.description === undefined && size(d.properties.at.description) <= 64 && d.properties.kind.description === 'which');
	check('diet: a consent text is never shortened', d.properties.confirmId.description === schema.properties.confirmId.description && leanSchema(schema).properties.confirmId.description === schema.properties.confirmId.description);
	const lean = leanSchema(schema);
	check('diet: a lean schema keeps names, structure, enums and required; no scalar types, limits or prose', Object.keys(lean.properties).join() === 'name,at,kind,confirmId' && lean.properties.at.type === 'array' && lean.properties.at.minItems === undefined && lean.properties.kind.enum.join() === 'a,b' && lean.properties.kind.type === undefined && lean.properties.kind.description === undefined && lean.required.join() === 'at');
	// 107b-tier3: the third tier keeps only consent fields and `required`
	const ask = askFirstSchema(schema);
	check('tier3: an ask-first schema keeps the consent field word for word and required, nothing else', Object.keys(ask.properties).join() === 'confirmId' && ask.properties.confirmId.description === schema.properties.confirmId.description && ask.required.join() === 'at');
	check('tier3: an ask-first schema with no consent field and nothing required is a bare object', JSON.stringify(askFirstSchema({ type: 'object', properties: { x: { type: 'number', description: 'x' } } })) === '{"type":"object"}');
	const longLean = { name: 'rare_tool', inputSchema: { type: 'object', properties: Object.fromEntries(Array.from({ length: 20 }, (_, i) => ['field' + i, { type: 'object', properties: { a: { enum: ['one', 'two'] } } }])) } };
	check('tier3: a rarer action whose names cost >= DIET.askFirst is tier 3; a short one stays tier 2', actionDetailLevel(longLean) === 3 && actionDetailLevel({ name: 'rare_small', inputSchema: { type: 'object', properties: { x: { type: 'number' } } } }) === 2);
	check('tier3: a described action is tier 1 whatever its size', actionDetailLevel({ ...longLean, name: [...DESCRIBED_ACTIONS][0] }) === 1);
	const sh = shareFields([['a', { type: 'object', properties: { color: { type: 'string', description: 'hex' }, x: { type: 'number', description: 'only a' } } }], ['b', { type: 'object', properties: { color: { type: 'string', description: 'hex' } } }]]);
	check('diet: a field described the same in two actions is written once', JSON.stringify(sh.shared) === '[["color","hex"]]' && sh.actions[0][1].properties.color.description === undefined && sh.actions[0][1].properties.color.type === 'string' && sh.actions[0][1].properties.x.description === 'only a');
	check('diet: withConsent appends a consent sentence the short form left out, word for word', withConsent('Sets the sky. It answers needsConfirm, then repeat with confirmId. One undo step.', 'Sets the sky.') === 'Sets the sky. It answers needsConfirm, then repeat with confirmId.');
	// 110 (listing-diet): a described schema = a lean frame + its texts; consent is cut to its own sentence
	const slim = slimSchema(dietSchema({ ...schema, properties: { ...schema.properties, slot: { type: ['integer', 'string'], description: 'index or name' }, bare: { type: 'number', minimum: 0, default: 2 }, rows: { type: 'array', items: { type: 'object', properties: { n: { type: 'integer' } }, required: ['n'] } } } }, 64));
	check('110: a described schema keeps every name, text, enum, required, default, array / object and union type', Object.keys(slim.properties).join() === 'name,at,kind,confirmId,slot,bare,rows' && slim.properties.kind.description === 'which' && slim.properties.kind.enum.join() === 'a,b' && slim.required.join() === 'at' && slim.properties.at.type === 'array' && slim.properties.slot.type.join() === 'integer,string' && slim.properties.bare.default === 2 && slim.properties.rows.items.required.join() === 'n' && Object.keys(slim.properties.rows.items.properties).join() === 'n');
	check('110: a described schema carries no scalar type, no numeric limit and no items that say only a scalar type', slim.properties.kind.type === undefined && slim.properties.bare.type === undefined && slim.properties.bare.minimum === undefined && slim.properties.at.minItems === undefined && slim.properties.at.items === undefined && slim.properties.rows.items.properties.n.type === undefined && slim.type === 'object');
	check('110: a described schema keeps the scalar alternatives of an anyOf (the type is the union there)', JSON.stringify(slimSchema({ anyOf: [{ type: 'number' }, { type: 'array', items: { type: 'number' }, minItems: 3 }], description: 'one number or [x, y, z]' })) === '{"anyOf":[{"type":"number"},{"type":"array"}],"description":"one number or [x, y, z]"}');
	check('110: a described schema leaves a consent text whole', slim.properties.confirmId.description === schema.properties.confirmId.description);
	const run = 'Where it is: state and role. top = the heavy objects. openQuestions lists what waits, each with its confirmId: use that id, e.g. with wait. assistant says who is free. The first call returns needsConfirm; call again.';
	check('110: a consent sentence is cut out of a lower-case run, word for word; "e.g." does not end it', JSON.stringify(consentSentences(run)) === JSON.stringify(['openQuestions lists what waits, each with its confirmId: use that id, e.g. with wait.', 'The first call returns needsConfirm; call again.']));
	check('110: a text with no consent word has no consent sentence; one whole consent sentence comes back as it is', consentSentences('Sets the sky. One undo step.').length === 0 && consentSentences('It answers needsConfirm, then repeat with confirmId.').join() === 'It answers needsConfirm, then repeat with confirmId.');
	check('110: withConsent appends the consent sentence of a lower-case run and nothing else of it', withConsent(run, 'Where it is.') === 'Where it is. openQuestions lists what waits, each with its confirmId: use that id, e.g. with wait. The first call returns needsConfirm; call again.');
	const long = annotate({ name: 'brand_new', description: ('A long sentence about the tool. '.repeat(30)).trim(), inputSchema: { type: 'object', properties: { x: { type: 'number' } } } });
	const listed = listedTool(long);
	check('diet: a long tool with no written brief is cut to its first sentences and names the help call', size(listed.description) < DIET.tool + 80 && listed.description.includes(helpCall('brand_new')));
	check('diet: a short tool with nothing to shorten is listed as it is', listedTool(annotate({ name: 'tiny', description: 'Does one thing.', inputSchema: { type: 'object', properties: {} } })).description === 'Does one thing.');

	// listing-headroom (1.95): a field whose name and text repeat one met earlier is listed bare; consent text stays whole
	{
		const seen = new Map();
		const a = bareRepeats({ type: 'object', properties: { tint: { description: 'a hex colour' }, wait: { description: 'with confirmId: seconds' }, rows: { type: 'array', items: { properties: { tint: { description: 'a hex colour', enum: ['red'] }, other: { description: 'a hex colour' } } } } } }, seen);
		check('listing-headroom: a repeated name + text is listed bare, its enum and structure stay; a new name with the same text keeps it', !('description' in a.properties.rows.items.properties.tint) && a.properties.rows.items.properties.tint.enum.join() === 'red' && a.properties.tint.description === 'a hex colour' && a.properties.rows.items.properties.other.description === 'a hex colour' && a.properties.rows.type === 'array');
		const b = bareRepeats({ properties: { tint: { description: 'a hex colour' }, wait: { description: 'with confirmId: seconds' } } }, seen);
		const c = bareRepeats({ properties: { wait: { description: 'with confirmId: seconds' } } }, seen);
		check('listing-headroom: seen carries over between tools; a consent text is never listed bare', !('description' in b.properties.tint) && c.properties.wait.description === 'with confirmId: seconds');
		const listed = committed.connector.tools;
		const make = listed.find((/** @type {any} */ t) => t.name === 'create_objects')?.inputSchema?.properties?.objects?.items?.properties ?? {};
		const upd = listed.find((/** @type {any} */ t) => t.name === 'update_objects');
		const updF = upd?.inputSchema?.properties?.updates?.items?.properties ?? {};
		check('listing-headroom: update_objects lists the fields create_objects describes bare, and its listing says where they are written', LIKE_FIELDS.update_objects === 'create_objects' && typeof make.intensity?.description === 'string' && updF.intensity && !('description' in updF.intensity) && /A field listed with no text works as in create_objects\./.test(upd.description));
		const fineUpd = committed.tools.find((/** @type {any} */ t) => t.name === 'update_objects')?.inputSchema?.properties?.updates?.items?.properties ?? {};
		const eb = listed.find((/** @type {any} */ t) => t.name === 'edit_behaviour');
		check('listing-headroom: edit_behaviour lists source bare and still says it is the create_behaviour format', LIKE_FIELDS.edit_behaviour === 'create_behaviour' && eb && !('description' in eb.inputSchema.properties.source) && /Same format as create_behaviour/.test(eb.description));
		check('listing-headroom: the fine update_objects schema (what_can_you_do) keeps every text', typeof fineUpd.intensity?.description === 'string' && typeof fineUpd.face_user?.description === 'string');
	}

	// the committed catalog: the budget, and the contract (rule 5: nothing removed or renamed)
	const v = committed.connector;
	const fineBy = new Map(committed.tools.map((/** @type {any} */ t) => [t.name, t]));
	// 2.0 AGEN-42: what the connector does not list is every tool with an audience mark; no list of its own here
	const out = new Set(Object.keys(committed.audience ?? {}));
	check('AGEN-42: the audience marks are the excluded tools + generate_mesh, each `agent page` or `local`', JSON.stringify([...out].sort()) === JSON.stringify([...committed.connectorExcluded, 'generate_mesh'].sort()) && Object.values(committed.audience).every((m) => m === 'agent page' || m === 'local') && audienceOf(committed, 'connect') === 'local' && audienceOf(committed, 'generate_mesh') === 'agent page' && audienceOf(committed, 'list_scene') === 'connector');
	check('AGEN-42: no connector family reaches a marked tool', !Object.values(v.families).some((actions) => Object.values(actions).some((tool) => out.has(tool))));
	// 2.0 AGEN-49: the permission tier per tool (the owner's tiers), read through the package
	{
		const perm = committed.permission ?? {};
		const TIERS = ['free', 'ask once', 'prepare only'];
		const tiersOf = (/** @type {any} */ row) => (typeof row === 'string' ? [row] : [row.default, ...Object.values(row.cases ?? {})]);
		check('AGEN-49: the catalog has a permission table; every row is a tool that exists, with the three tiers only', Object.keys(perm).length > 20 && Object.entries(perm).every(([name, row]) => fineBy.has(name) && tiersOf(row).every((x) => TIERS.includes(x))));
		check('AGEN-49: a tool with no row is free; clear_scene only prepares; this device\'s quality asks once', permissionOf(committed, 'create_objects') === 'free' && permissionOf(committed, 'clear_scene') === 'prepare only' && permissionOf(committed, 'set_quality') === 'ask once');
		check('AGEN-49: a family is asked with its action (set_look quality / post / material)', permissionOf(committed, 'set_look', 'quality') === 'ask once' && permissionOf(committed, 'set_look', 'post') === 'prepare only' && permissionOf(committed, 'set_look', 'material') === 'free' && permissionOf(committed, 'play', 'play') === 'ask once');
		check('AGEN-49: a tool whose calls differ answers its default, or the case asked for', permissionOf(committed, 'delete_objects') === 'free' && permissionOf(committed, 'delete_objects', 'more than 10') === 'prepare only' && permissionOf(committed, 'show') === 'ask once' && permissionOf(committed, 'show', 'publish') === 'prepare only' && permissionOf(committed, 'show', 'nothing like it') === 'ask once');
		const asking = committed.tools.filter((/** @type {any} */ t) => JSON.stringify(t.inputSchema).includes('"confirmId"')).map((/** @type {any} */ t) => t.name);
		check('AGEN-49: every tool that takes a confirmId has a row', asking.length > 20 && asking.every((/** @type {string} */ n) => n in perm));
		check('AGEN-49: the marks are data beside the tools: no listed tool carries a permission or audience field', ![...committed.tools, ...v.tools].some((/** @type {any} */ t) => 'permission' in t || 'audience' in t));
		check('AGEN-49: nothing left out of the connector is given a tier', !Object.keys(perm).some((n) => out.has(n)));
	}
	check('AGEN-49: the listing\'s three steps are detail levels; the old name still answers', actionTier === actionDetailLevel);
	// 2.0 AGEN-40: the batch key is told apart from the actions
	check('AGEN-40: connector.batch names each family\'s batch key, and the package\'s table is the catalog\'s', JSON.stringify(v.batch) === '{"create_shape":"shapes"}' && CONNECTOR_FAMILIES.create_shape.batch?.tool === v.families.create_shape.shapes && JSON.stringify(familyTable(v.families, v.batch)) === JSON.stringify(CONNECTOR_FAMILIES));
	check('AGEN-40: buildCatalog takes the families it is handed (a family the app does not have is not listed)', (() => {
		const { hud: _hud, ...rest } = v.families;
		const built = buildCatalog(committed.tools.map((/** @type {any} */ t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } })).filter((/** @type {any} */ t) => !Object.values(_hud).includes(t.function.name) && !BRIDGE_TOOL_NAMES.includes(t.function.name)), { connectorExcluded: committed.connectorExcluded, families: rest, batch: v.batch });
		return !('hud' in (built.connector?.families ?? { hud: 1 })) && 'set_look' in built.connector.families;
	})());
	// 2.0 AGEN-41: the call half is one file another runtime can take as it is
	{
		const src = fs.readFileSync(new URL('../src/connectorCalls.js', import.meta.url), 'utf8');
		check('AGEN-41: connectorCalls.js imports nothing and uses no node API', !/^\s*import\s|\brequire\(|\bprocess\.|\bBuffer\b|from\s+['"]node:/m.test(src));
		check('AGEN-41: it holds the resolver, the name rewrite, the help call and the marks\' readers', ['resolveFamilyCall', 'sayToolNames', 'withAnswerFields', 'helpCall', 'audienceOf', 'permissionOf'].every((n) => new RegExp('^export (function|const) ' + n + '\\b', 'm').test(src)));
	}
	const list = v.tools.filter((/** @type {any} */ t) => !out.has(t.name));
	const total = list.reduce((/** @type {number} */ n, /** @type {any} */ t) => n + size(JSON.stringify({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations })), 0);
	console.log('     the connector listing: ' + list.length + ' tools, ' + total + ' bytes (budget ' + LISTING_BUDGET + ')');
	// agent-tooling-l2 (a): over budget, say which tools carry the bytes (name, bytes, share), largest first
	if (total > LISTING_BUDGET) {
		const rows = list.map((/** @type {any} */ t) => ({ name: t.name, bytes: size(JSON.stringify({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations })) })).sort((a, b) => b.bytes - a.bytes);
		console.log('     listing over budget by ' + (total - LISTING_BUDGET) + ' bytes; per tool, largest first:');
		for (const r of rows) console.log('       ' + r.name.padEnd(28) + String(r.bytes).padStart(7) + ' B  ' + ((100 * r.bytes) / total).toFixed(1).padStart(5) + '%');
	}
	// ai-window-wording (claude:9, 2 Dec): the AI window has an AI building switch now, no Connect AI button: the AI says so
	const words = JSON.stringify(committed);
	check('ai-window-wording: the instructions say turn on AI building, never press Connect AI', words.includes('turn on AI building') && !/press Connect AI/i.test(words));
	check('diet: the connector listing fits the budget (107 T0 110 KB, raised once to 125 KB in 107b-int-1, to 135 KB in 107b-int-3, the 108 union ratchets it to 128,000, 110 listing-diet to 110,000, the 1.91 union to 112,000, the 1.92 union to 116,000)', total <= LISTING_BUDGET);
	// 2.0 AGEN-10 / 12 / 20: the words that keep neighbour tools apart, in the listing (connector) and in the fine text (the full list)
	{
		const text = (/** @type {any} */ t) => String(t?.description ?? '');
		const tool = (/** @type {string} */ n) => list.find((/** @type {any} */ t) => t.name === n);
		const said = [...list, ...committed.tools].map((t) => JSON.stringify({ d: t.description, s: t.inputSchema, a: t.annotations })).join('\n');
		check('words: no listed or fine text calls a flow node a "behavior" (US) node; flow nodes are wired, logic is a behaviour', !/behaviors?\b/i.test(said) && /WIRE/.test(text(tool('create_flow_nodes'))) && /LOGIC/.test(text(tool('create_flow_nodes'))) && /LOGIC/.test(text(tool('create_behaviour'))) && /one flow node, not a behaviour/.test(text(tool('create_behaviour'))) && /LOGIC/.test(text(fineBy.get('create_behaviour'))));
		const lightLine = text(tool('set_look')?.inputSchema?.properties?.light);
		check('words: one path makes a light (create_objects) and one changes it (update_objects); the scene light says so', /made HERE \(kind light\) and changed with update_objects/.test(text(tool('create_objects'))) && /a light\'s intensity/.test(text(tool('update_objects'))) && /A lamp or spot is an object: create_objects kind light makes it, update_objects changes it/.test(lightLine) && /made HERE, kind light, and changed with update_objects/.test(text(fineBy.get('create_objects'))) && /never a lamp/.test(text(fineBy.get('set_light'))));
		const shape = tool('create_shape')?.inputSchema?.properties ?? {};
		const WORDS = { lathe: /ROUND, turned/, tube: /ROUND pipe through 3D points.*profile along a path is loft/, extrude: /SOLID from a 2D outline.*is vector/, mesh: /RAW vertices and faces/, path: /ROUTE and not a visible shape/, vector: /FLAT 2D.*is extrude/, loft: /a profile \(a circle, a square, any vector shape\) carried along a path/ };
		const missed = Object.entries(WORDS).filter(([k, rx]) => !rx.test(text(shape[k]))).map(([k]) => k);
		check('words: each of the seven shape kinds says what it is made from, whole (no cut line): ' + (missed.join(', ') || 'all'), missed.length === 0 && Object.keys(WORDS).every((k) => !text(shape[k]).startsWith(MORE) && !/^[^.]*…$/.test(text(shape[k]))));
		check('words: the fine shape texts name the neighbour (tube -> loft sweep, extrude -> vector, vector -> extrude)', /create_loft mode sweep/.test(text(fineBy.get('create_tube'))) && /create_vector/.test(text(fineBy.get('extrude_shape'))) && /extrude_shape/.test(text(fineBy.get('create_vector'))) && /ROUTE and not a visible shape/.test(text(fineBy.get('create_path'))) && /RAW vertices and faces/.test(text(fineBy.get('create_mesh'))));
	}
	// 96 R6 (claude:9, 1 Dec): a spring field is listed by name only (110 listing-diet slimSchema); its type and limits stay in the fine schema what_can_you_do answers
	{
		const listedRig = list.find((/** @type {any} */ t) => t.name === 'rig')?.inputSchema?.properties?.constraints?.items?.properties ?? {};
		const fineRig = fineBy.get('rig')?.inputSchema?.properties?.constraints?.items?.properties ?? {};
		check('diet: rig spring fields are listed lean (name only) and the fine schema keeps their limits', ['damp', 'stiffness', 'damping', 'gravity', 'max_offset'].every((n) => JSON.stringify(listedRig[n]) === '{}' && typeof fineRig[n]?.maximum === 'number') && fineRig.weight?.maximum === 1); // 191-int: under #782's slimSchema no listed field keeps a limit, so weight's 0-1 is checked in the fine schema
	}
	/** every field path of a schema, with its enum @param {any} s @param {string} at @param {Map<string, string>} into */
	const paths = (s, at, into) => {
		if (!s || typeof s !== 'object') return into;
		if (Array.isArray(s)) {
			for (const x of s) paths(x, at, into);
			return into;
		}
		if (Array.isArray(s.required)) into.set(at + '#required', s.required.join());
		for (const [k, x] of Object.entries(s)) {
			if (k === 'properties' && x && typeof x === 'object') for (const [name, p] of Object.entries(x)) paths(p, at + '.' + name, into.set(at + '.' + name, Array.isArray(/** @type {any} */ (p)?.enum) ? /** @type {any} */ (p).enum.join() : ''));
			else if (k !== 'enum' && k !== 'required') paths(x, at, into);
		}
		return into;
	};
	/** @type {string[]} */
	const lost = [];
	/** @type {string[]} */
	const tier3 = [];
	const same = (/** @type {any} */ fine, /** @type {any} */ shown, /** @type {string} */ where) => {
		const got = paths(shown, '', new Map());
		// 113: a bridge-only field (BRIDGE_ONLY_FIELDS: an agent of its own sets it, the AI in a person's tab is that person) is left out
		const bridgeOnly = /** @type {Record<string, string[]>} */ (BRIDGE_ONLY_FIELDS)[where] ?? [];
		// build-one-call: a LEAN field is listed as its bare kind; what is inside it is another tool's listed shape (checked below)
		const lean = /** @type {Record<string, string[]>} */ (LEAN_FIELDS)[where] ?? [];
		for (const [p, e] of paths(fine, '', new Map())) if (got.get(p) !== e && !bridgeOnly.some((f) => p === '.' + f || p.startsWith('.' + f + '.')) && !lean.some((f) => p.startsWith('.' + f + '.') || p.startsWith('.' + f + '#'))) lost.push(where + p);
	};
	for (const t of list) {
		const actions = v.families[t.name];
		if (!actions) {
			if (fineBy.has(t.name)) same(fineBy.get(t.name).inputSchema, t.inputSchema, t.name);
			else lost.push(t.name + ' (no source)');
			continue;
		}
		const batch = CONNECTOR_FAMILIES[t.name].batch;
		for (const [action, fine] of Object.entries(actions)) {
			if (batch?.key === action) same(fineBy.get(fine).inputSchema.properties[action], t.inputSchema.properties[action], t.name + '.' + action);
			// 107b-tier3: a third-tier action lists no fields; its required names and consent fields stay whole, and
			// what_can_you_do {tool, action} answers the fine tool's own schema (toolHelp.test.js)
			else if (actionDetailLevel(fineBy.get(fine)) === 3) {
				const shown = t.inputSchema.properties[action];
				const fs0 = fineBy.get(fine).inputSchema;
				if ((fs0.required ?? []).join() !== (shown.required ?? []).join()) lost.push(t.name + '.' + action + '#required');
				for (const [name, p] of Object.entries(fs0.properties ?? {}))
					if (typeof p?.description === 'string' && CONSENT.test(p.description) && !(shown.properties?.[name] || v.families[t.name] && t.description.includes(name + ' = '))) lost.push(t.name + '.' + action + '.' + name + ' (consent)');
				tier3.push(t.name + '.' + action);
			} else same(fineBy.get(fine).inputSchema, t.inputSchema.properties[action], t.name + '.' + action);
			if (batch?.key !== action && !t.inputSchema.properties.action.enum.includes(action)) lost.push(t.name + ' action ' + action);
		}
	}
	if (lost.length) console.log('     lost: ' + lost.slice(0, 12).join(', '));
	// build-one-call row 16: create_objects' build fields are listed lean, and their fine item shapes ARE the source tools' (one source, no copy)
	{
		const co = list.find((/** @type {any} */ t) => t.name === 'create_objects');
		const fineCo = fineBy.get('create_objects')?.inputSchema?.properties ?? {};
		const fineAp = fineBy.get('animate_parts')?.inputSchema?.properties ?? {};
		const lean = Object.fromEntries(['groups', 'rig', 'clip', 'onError'].map((k) => [k, co?.inputSchema?.properties?.[k]]));
		const sentence = String(committed.listed?.create_objects?.description).match(/ A whole build in one call[^.]*\./)?.[0] ?? '';
		console.log('     build-one-call: listed ' + (size(JSON.stringify(lean)) - 2 + size(sentence)) + ' bytes (fields ' + (size(JSON.stringify(lean)) - 2) + ' + sentence ' + size(sentence) + ')');
		check('build-one-call: create_objects lists groups / rig / clip / onError lean, and the brief names the build', JSON.stringify(lean) === '{"groups":{"type":"array"},"rig":{"type":"array"},"clip":{"type":"object"},"onError":{"enum":["skip","stop","rollback"]}}' && co.description.includes(sentence.trim()) && /\[\{name, members, pivot\}\]/.test(sentence));
		check('build-one-call: the fine rig items deep-equal rig set\'s constraint items', JSON.stringify(fineCo.rig?.items) === JSON.stringify(fineBy.get('rig')?.inputSchema?.properties?.constraints?.items) && !!fineCo.rig?.items?.properties?.target);
		check('build-one-call: the fine clip fields deep-equal animate_parts\' own', ['object', 'clip', 'tracks', 'loop', 'mode', 'play'].every((k) => fineCo.clip?.properties?.[k] && JSON.stringify(fineCo.clip.properties[k]) === JSON.stringify(fineAp[k])) && Object.keys(fineCo.clip?.properties ?? {}).length === 6);
		check('build-one-call: the fine schema keeps the limits (what_can_you_do answers them)', fineCo.groups?.maxItems === 50 && fineCo.rig?.maxItems === 32 && /2,000 keys in all/.test(fineBy.get('create_objects').description));
	}
	const stConn = list.find((/** @type {any} */ t) => t.name === 'status');
	check('113: status {name, task, model} is the bridge\'s (an agent of its own), not in the connector listing', !!fineBy.get('status')?.inputSchema.properties.model && !!fineBy.get('status')?.inputSchema.properties.name && !['name', 'task', 'model'].some((f) => stConn?.inputSchema?.properties?.[f]));
	check('diet: no argument, enum value or required field of any tool or action is missing from the listing (tier 3: required + consent fields)', lost.length === 0);
	console.log('     tier 3 (no fields listed): ' + tier3.length + ' actions: ' + tier3.join(', '));
	check('tier3: the committed listing has third-tier actions, and every family text says how to read one', tier3.length > 0 && list.filter((/** @type {any} */ t) => v.families[t.name]).every((/** @type {any} */ t) => t.description.includes('or with no fields, wants what_can_you_do {"tool": "' + t.name + '", "action": "<action>"} first')));
	check('tier3: no consent tool and no action named in FIELDS_KEPT is in the third tier', ![...CONSENT_TOOLS, ...FIELDS_KEPT].some((n) => tier3.some((a) => v.families[a.split('.')[0]]?.[a.split('.')[1]] === n)));
	// consent: every needsConfirm / confirmId sentence of a tool's own text is in its listing, word for word
	const own = (/** @type {any} */ t) => String(t.description).split('\n').filter((/** @type {string} */ l) => !v.instructions.split('\n').includes(l) && !committed.instructions.split('\n').includes(l)).join('\n');
	/** @type {string[]} */
	const shortened = [];
	for (const t of list) {
		const actions = v.families[t.name];
		const pairs = actions ? Object.entries(actions).map(([action, fine]) => [fineBy.get(fine), String(t.inputSchema.properties[action].description ?? '')]) : fineBy.has(t.name) ? [[fineBy.get(t.name), t.description]] : [];
		// 110 (listing-diet): before, a "sentence" here ended only before a capital letter, so a lower-case run that named
		// confirmId once (status: its whole text) had to be in the listing whole; now it is each consent SENTENCE of
		// such a run (consentSentences), still word for word
		for (const [fine, shown] of pairs) for (const s of consentSentences(own(fine))) if (!shown.includes(sayFamilyNames(s)) && !shown.includes(s)) shortened.push(fine.name + ': ' + s.slice(0, 60));
	}
	if (shortened.length) console.log('     shortened consent: ' + shortened.join(' | '));
	check('diet: no consent sentence (needsConfirm / confirmId) is shortened', shortened.length === 0);
	check('110: every tool or action whose own text names needsConfirm / confirmId has a consent sentence in its listing', list.every((/** @type {any} */ t) => {
		const actions = v.families[t.name];
		const pairs = actions ? Object.entries(actions).map(([action, fine]) => [fineBy.get(fine), String(t.inputSchema.properties[action].description ?? '')]) : fineBy.has(t.name) ? [[fineBy.get(t.name), t.description]] : [];
		return pairs.every(([fine, shown]) => !CONSENT.test(own(fine)) || (consentSentences(own(fine)).length > 0 && CONSENT.test(shown)));
	}));
	// 110 (listing-diet-2, reviewer ruling on #782): the consent sentences of today's listing are frozen in
	// test/consent-sentences.json, per tool ("tool") and per family action ("tool.action"). Each must stay in that
	// listing word for word, and the listing may carry no consent sentence the fixture lacks: an edit to one, or a new
	// one, is still possible but never silent. After the review, refresh with UPDATE_CONSENT_SENTENCES=1.
	{
		const FIX = new URL('./consent-sentences.json', import.meta.url);
		/** @type {Record<string, string>} */
		const shownOf = {};
		// every listed tool, the excluded ones too, so a consent sentence added to any of them needs the read
		for (const t of v.tools) {
			shownOf[t.name] = own(t);
			for (const action of Object.keys(v.families[t.name] ?? {})) shownOf[t.name + '.' + action] = String(t.inputSchema.properties[action].description ?? '');
		}
		const now = Object.fromEntries(Object.entries(shownOf).map(([k, s]) => [k, consentSentences(s)]).filter(([, ss]) => ss.length));
		if (process.env.UPDATE_CONSENT_SENTENCES) fs.writeFileSync(FIX, JSON.stringify(now, null, '\t') + '\n');
		/** @type {Record<string, string[]>} */
		const fixture = JSON.parse(fs.readFileSync(FIX, 'utf8'));
		const drift = (/** @type {Record<string, string[]>} */ fx, /** @type {Record<string, string>} */ shown) => {
			/** @type {string[]} */
			const bad = [];
			for (const [k, ss] of Object.entries(fx)) for (const s of ss) if (!String(shown[k] ?? '').includes(s)) bad.push('gone from ' + k + ': ' + s.slice(0, 80));
			for (const [k, s] of Object.entries(shown)) for (const c of consentSentences(s)) if (!(fx[k] ?? []).includes(c)) bad.push('not in the fixture, ' + k + ': ' + c.slice(0, 80));
			return bad;
		};
		const bad = drift(fixture, shownOf);
		if (bad.length) console.log('     a consent sentence changed: this needs the reviewer\'s read, then update the fixture in the same PR\n     ' + bad.slice(0, 12).join('\n     '));
		check('110: the consent sentences of every listing match test/consent-sentences.json word for word, none missing and none new (' + Object.values(fixture).flat().length + ' sentences)', bad.length === 0 && Object.keys(fixture).length > 0);
		// the counterfactual: one word changed in a listing, and one new consent sentence, are both caught
		const k0 = Object.keys(fixture)[0];
		const s0 = fixture[k0][0];
		const edited = { ...shownOf, [k0]: shownOf[k0].replace(s0, s0.replace(/\b(\w+)\b/, 'Never')) };
		const added = { ...shownOf, [k0]: shownOf[k0] + ' Then repeat with confirmId twice.' };
		check('110: the consent fixture catches one changed word and one new consent sentence (counterfactual)', drift(fixture, edited).length > 0 && drift(fixture, added).some((b) => b.startsWith('not in the fixture')));
	}
	check('110: a family\'s action field carries no text of its own (the family text says how to call it, once)', list.filter((/** @type {any} */ t) => v.families[t.name]).every((/** @type {any} */ t) => t.inputSchema.properties.action.description === undefined && t.inputSchema.properties.action.type === 'string' && t.description.includes('\nCall it as {"action": "')));
	check('110: a family that has an action with `wait` declares wait as a number at the top, where the repeat of a question writes it; no other family does', (() => {
		const fams = list.filter((/** @type {any} */ t) => v.families[t.name]);
		const asks = (/** @type {any} */ t) => Object.entries(v.families[t.name]).some(([action, fine]) => CONNECTOR_FAMILIES[t.name].batch?.key !== action && fineBy.get(fine).inputSchema?.properties?.wait);
		return fams.some(asks) && fams.every((/** @type {any} */ t) => (asks(t) ? t.inputSchema.properties.wait?.type === 'number' : t.inputSchema.properties.wait === undefined)) && fams.find((/** @type {any} */ t) => t.name === 'set_look').inputSchema.properties.wait.type === 'number';
	})());
	check('110: no listed schema of a shortened tool carries a numeric limit, bar a batch list\'s own size', (() => {
		const LIM = ['minimum', 'maximum', 'minItems', 'maxItems', 'minLength', 'maxLength'];
		const has = (/** @type {any} */ x) => !!x && typeof x === 'object' && (Array.isArray(x) ? x.some(has) : Object.entries(x).some(([k, y]) => (k === 'properties' ? Object.values(/** @type {any} */ (y)).some(has) : LIM.includes(k) || (k !== 'enum' && k !== 'required' && has(y)))));
		const shortTools = list.filter((/** @type {any} */ t) => t.description.includes('what_can_you_do {"tool": "' + t.name + '"'));
		return shortTools.length > 20 && shortTools.every((/** @type {any} */ t) => !has(Object.fromEntries(Object.entries(t.inputSchema.properties ?? {}).filter(([k]) => CONNECTOR_FAMILIES[t.name]?.batch?.key !== k))));
	})());
	check('diet: the consent tools and the dispatcher\'s unhelped tools are listed whole', [...CONSENT_TOOLS, 'join_session', 'wait_for_edit'].every((n) => own(list.find((/** @type {any} */ t) => t.name === n)) === own(fineBy.get(n))));
	check('diet: show still names every refused surface', /Never opens sign-in, account, settings, consent, publishing or export, connected apps or payment \(each refused by name, with its reason\)/.test(list.find((/** @type {any} */ t) => t.name === 'show').description));
	// a shortened tool names its help call; a family names it once for its actions
	const noHelp = list.filter((/** @type {any} */ t) => {
		const fine = fineBy.get(t.name);
		const cut = v.families[t.name] || (fine && (own(t) !== own(fine) || JSON.stringify(t.inputSchema) !== JSON.stringify(fine.inputSchema)));
		return cut && !t.description.includes('what_can_you_do {"tool": "' + t.name + '"');
	});
	check('diet: every shortened tool names what_can_you_do {tool} for its full text', noHelp.length === 0);
	check('diet: what_can_you_do takes tool + action', (() => {
		const w = list.find((/** @type {any} */ t) => t.name === 'what_can_you_do');
		return w.inputSchema.properties.tool?.type === 'string' && w.inputSchema.properties.action?.type === 'string' && w.annotations.readOnlyHint === true;
	})());
	// 110 row 3: an ACTION_BRIEF key may also be family.action (its own line for a second action of a tool): that action exists
	const isAction = (/** @type {string} */ n) => { const [fam, act] = n.split('.'); return !!act && !!(/** @type {any} */ (CONNECTOR_FAMILIES))[fam]?.actions?.[act]; };
	check('diet: every written brief and described action is a tool that exists', [...Object.keys(CONNECTOR_BRIEF), ...Object.keys(TOOL_BRIEF), ...Object.keys(ACTION_BRIEF), ...DESCRIBED_ACTIONS, ...HELPED].every((n) => fineBy.has(n) || isAction(n)));
	// 107-int-2 (claude:9 Q6): a hand-written brief (listingBriefs.js, and since 2.0 the app's toolBriefs.js) is pinned to the description it was written
	// from. A tool's own description that changed while its brief did not = a stale listing: fix the brief, then
	// refresh the pins with UPDATE_BRIEF_PINS=1 node test/catalog.test.mjs (it rewrites test/listing-brief-pins.json).
	{
		const PINS = new URL('./listing-brief-pins.json', import.meta.url);
		const h = (/** @type {string} */ s) => createHash('sha256').update(String(s)).digest('hex').slice(0, 12);
		const now = Object.fromEntries(
			[...Object.entries(CONNECTOR_BRIEF), ...Object.entries(TOOL_BRIEF), ...Object.entries(ACTION_BRIEF)].map(([n, b]) => [n, { description: h(own(fineBy.get(n) ?? { description: '' })), brief: h(String(b)) }])
		);
		if (process.env.UPDATE_BRIEF_PINS) fs.writeFileSync(PINS, JSON.stringify(now, null, '\t') + '\n');
		const pins = JSON.parse(fs.readFileSync(PINS, 'utf8'));
		const staleOf = (/** @type {any} */ p) => Object.keys(now).filter((n) => p[n] && p[n].description !== now[n].description && p[n].brief === now[n].brief);
		const stale = staleOf(pins);
		const moved = Object.keys(now).filter((n) => !stale.includes(n) && (!pins[n] || pins[n].description !== now[n].description || pins[n].brief !== now[n].brief));
		check('diet: no tool description changed while its written brief stayed (stale: ' + (stale.join(', ') || 'none') + ')', stale.length === 0);
		check('diet: the brief pins are current (refresh with UPDATE_BRIEF_PINS=1 after checking: ' + (moved.join(', ') || 'none') + ')', moved.length === 0);
		// the counterfactual: a description edit with the brief untouched is caught
		const n0 = Object.keys(now)[0];
		const fake = { ...pins, [n0]: { ...pins[n0], description: 'not-the-hash' } };
		check('diet: the pin catches a changed description with its brief untouched (counterfactual)', staleOf(fake).join() === n0);
	}
	check('diet: the connector\'s instructions keep the standing lines only, each still in a description', v.instructions.split('\n').length === 6 && /VOICE/.test(v.instructions) && /history/.test(v.instructions) && /Call status first/.test(v.instructions) && guidanceGaps(v).length === 0 && committed.instructions.split('\n').length > 6);
}

// 102b-publish (AI tier "prepare only, the person presses", claude:9 1 Dec; canonical cloud #563): the connector may run
// the publish check and fill the Publish form, and nothing more. No tool, family action or field publishes, updates or
// unpublishes, show's publish action says so in words the model reads, and the consent-shaped fields are absent.
{
	const PUBLISHES = /(^|_)(un|re)?publish/i;
	const views = [committed.tools, committed.connector.tools];
	check('102b: no tool name publishes or unpublishes (app view and connector view)', views.every((tools) => tools.every((t) => !PUBLISHES.test(t.name))));
	const famActions = Object.entries(committed.connector.families ?? {}).flatMap(([fam, f]) => Object.entries(f.actions ?? f).map(([a, tool]) => fam + '.' + a + '=' + tool));
	check('102b: no family action publishes or unpublishes', famActions.length > 20 && famActions.every((x) => !PUBLISHES.test(x)));
	check('102b: no family action names a tool outside the catalog that could', Object.values(CONNECTOR_FAMILIES).every((f) => Object.values(f.actions).every((tool) => !PUBLISHES.test(tool))));
	for (const [label, tools] of [['app', committed.tools], ['connector', committed.connector.tools]]) {
		const show = tools.find((t) => t.name === 'show');
		const props = show?.inputSchema?.properties ?? {};
		check('102b ' + label + ': show offers publish as an action', (props.action?.enum ?? []).includes('publish') && (props.publish?.properties?.state?.enum ?? []).includes('check'));
		check('102b ' + label + ': show publish fills text only (no visibility, licence, contest, publish or unpublish field)', !['visibility', 'license', 'licence', 'contest', 'unpublish', 'confirmPublish'].some((k) => k in props) && !['visibility', 'license', 'licence', 'contest', 'publish', 'unpublish', 'confirmPublish'].some((k) => k in (props.publish?.properties ?? {})) && ['title', 'summary', 'tags'].every((k) => k in (props.publish?.properties ?? {})));
		check('102b ' + label + ': the wording says the person presses Publish and Unpublish', /cannot publish, update or unpublish|Publish, update and Unpublish are the person/i.test(show?.description ?? ''));
	}
	check('102b: the short text the app lists says it too', /Unpublish are the person/i.test(committed.listed?.show?.description ?? ''));
}

// 113 (agents together): the connector listing carries files append + ifVersion and wait_for_edit {path}, no new name
{
	const listed = JSON.parse(fs.readFileSync(new URL('../catalog.json', import.meta.url), 'utf8')).connector.tools;
	const files = listed.find((/** @type {any} */ t) => t.name === 'files');
	const wait = listed.find((/** @type {any} */ t) => t.name === 'wait_for_edit');
	check('113: files lists append and ifVersion, and its listing says what version does', files.inputSchema.properties.action.enum.includes('append') && !!files.inputSchema.properties.ifVersion && /ifVersion\} is refused, with the text now/.test(files.description));
	check('113: wait_for_edit lists path', /Library file/.test(wait.inputSchema.properties.path?.description ?? ''));
	check('113: the find detail is in the full text (what_can_you_do), not the listing', !/every node's code, the \.js files/.test(files.description));
}

// 2.0 AGEN-03 / AGEN-46: the list an agent is sent carries the app's short text; the full text is one help call away
{
	const bytes = (/** @type {any} */ t) => new TextEncoder().encode(JSON.stringify(t)).length;
	const full = committed.tools;
	const sent = listedCatalogTools(committed);
	const fullBy = new Map(full.map((/** @type {any} */ t) => [t.name, t]));
	const over = sent.filter((/** @type {any} */ t) => bytes(t) > TOOL_CAP).map((/** @type {any} */ t) => t.name + ' ' + bytes(t));
	const total = (/** @type {any[]} */ l) => l.reduce((n, t) => n + bytes(t), 0);
	console.log('     AGEN-03: the list a bridge sends: ' + sent.length + ' tools, ' + total(sent) + ' bytes (their full form ' + total(full) + '), heaviest ' + Math.max(...sent.map(bytes)) + ' (cap ' + TOOL_CAP + ')');
	check('AGEN-03: no tool in the list is over ' + TOOL_CAP + ' bytes (over: ' + (over.join(', ') || 'none') + ')', over.length === 0);
	check('AGEN-03: the cap check can fail: the full forms hold tools over it', full.filter((/** @type {any} */ t) => bytes(t) > TOOL_CAP).length >= 5);
	// 2.0 connector-trim: the cap holds for the CONNECTOR's list too, families included (1.99: set_look 13,256, edit_shape 9,751, create_shape 8,565, show 6,965, create_objects 6,503)
	{
		const listed = committed.connector.tools.filter((/** @type {any} */ t) => !(t.name in (committed.audience ?? {})));
		const overC = listed.filter((/** @type {any} */ t) => bytes(t) > TOOL_CAP).map((/** @type {any} */ t) => t.name + ' ' + bytes(t));
		console.log('     connector-trim: the connector list: heaviest ' + Math.max(...listed.map(bytes)) + ' (cap ' + TOOL_CAP + ')');
		check('connector-trim: no tool of the connector list is over ' + TOOL_CAP + ' bytes, a family counted whole (over: ' + (overC.join(', ') || 'none') + ')', overC.length === 0);
		const fam = committed.connector.families;
		const fineOf = (/** @type {string} */ f) => Object.values(fam[f]).map((n) => fullBy.get(n));
		check('connector-trim: the cap check can fail: the fine tools of set_look, edit_shape and create_shape together weigh several caps', ['set_look', 'edit_shape', 'create_shape'].every((f) => fineOf(f).reduce((n, t) => n + bytes(t), 0) > 3 * TOOL_CAP));
		const look = listed.find((/** @type {any} */ t) => t.name === 'set_look').inputSchema.properties;
		const shape = listed.find((/** @type {any} */ t) => t.name === 'edit_shape').inputSchema.properties;
		check('connector-trim: an action that lists no fields still has its line, and its fine tool (what what_can_you_do {tool, action} answers) has the fields', [[look.material, 'set_material'], [look.sky, 'set_sky'], [look.light, 'set_light'], [shape.mesh, 'edit_mesh']].every(([a, n]) => Object.keys(a.properties ?? {}).every((k) => k === 'confirmId' || k === 'wait') && a.description.length > 60 && Object.keys(fullBy.get(n).inputSchema.properties).length > 5));
		check('connector-trim: every family says to ask what_can_you_do {tool, action} first for such an action', ['set_look', 'edit_shape', 'create_shape'].every((f) => listed.find((/** @type {any} */ t) => t.name === f).description.includes('what_can_you_do {"tool": "' + f + '", "action": "<action>"} first')));
		check('connector-trim: create_objects keeps the guidance of its neighbours out (still on list_scene, status)', (() => {
			const d = (/** @type {string} */ n) => listed.find((/** @type {any} */ t) => t.name === n).description;
			return !/VOICE conversation/.test(d('create_objects')) && /VOICE conversation/.test(d('status')) && /in front of me/.test(d('status')) && /Call list_scene before editing/.test(d('list_scene'));
		})());
	}
	check('AGEN-03: the catalog keeps every tool\'s full text and fields beside the listed form', sent.length === full.length && Object.keys(committed.listed).every((n) => fullBy.has(n) && bytes(fullBy.get(n)) > bytes(sent.find((/** @type {any} */ t) => t.name === n))));
	check('AGEN-03: a listed form keeps the name, the title, the annotations and every top-level field', sent.every((/** @type {any} */ t) => { const f = fullBy.get(t.name); return t.title === f.title && JSON.stringify(t.annotations) === JSON.stringify(f.annotations) && JSON.stringify(Object.keys(t.inputSchema.properties ?? {})) === JSON.stringify(Object.keys(f.inputSchema.properties ?? {})) && JSON.stringify(t.inputSchema.required ?? []) === JSON.stringify(f.inputSchema.required ?? []); }));
	check('AGEN-03: every shortened tool names the call that answers its full text', Object.entries(committed.listed).every(([n, t]) => /** @type {any} */ (t).description.includes('what_can_you_do {"tool": "' + n + '"')));
	check('AGEN-03: consent sentences are in the listed form word for word', Object.entries(committed.listed).every(([n, t]) => consentSentences(fullBy.get(n).description).every((s) => /** @type {any} */ (t).description.includes(s))));
	check('AGEN-03: every app brief is listed as written', Object.entries(TOOL_BRIEF).every(([n, b]) => committed.listed[n]?.description.startsWith(b)));
	// the connector takes the app's text and keeps its own field diet
	const conn = new Map(committed.connector.tools.map((/** @type {any} */ t) => [t.name, t]));
	check('AGEN-46: the connector lists the app\'s short text for an app tool', Object.keys(TOOL_BRIEF).filter((n) => conn.has(n)).length >= 14 && Object.entries(TOOL_BRIEF).every(([n, b]) => !conn.has(n) || conn.get(n).description.startsWith(b)));
	check('AGEN-46: the package writes briefs only for its own tools', JSON.stringify(Object.keys(CONNECTOR_BRIEF)) === JSON.stringify(HELPED) && !Object.keys(TOOL_BRIEF).some((n) => n in CONNECTOR_BRIEF));
	check('AGEN-46: appTexts = the descriptions that differ', (() => { const m = appTexts([{ name: 'a', description: 'short' }, { name: 'b', description: 'same' }], [{ name: 'a', description: 'long' }, { name: 'b', description: 'same' }]); return m.size === 1 && m.get('a') === 'short'; })());
	check('AGEN-46: a description that already names its help call is listed whole (a list that came from a page)', (() => { const d = 'x'.repeat(900) + ' More: ' + helpCall('long_one') + '.'; return listedTool(annotate({ name: 'long_one', description: d, inputSchema: { type: 'object', properties: {} } })).description === d; })());
	// the bridge's own tools
	const own = bridgeTools();
	const shown = listedBridgeTools(own);
	const shot = shown.find((t) => t.name === 'screenshot');
	const fullShot = own.find((t) => t.name === 'screenshot');
	check('AGEN-03: the bridge lists its screenshot short and its other tools as they are', !!shot && !!fullShot && shot.description !== fullShot.description && shot.description.includes(helpCall('screenshot')) && shown.every((t, i) => t.name === 'screenshot' || t === own[i]));
	const help = bridgeHelp({ tool: 'screenshot' }, own, shown);
	check('AGEN-03: the bridge answers screenshot\'s full text itself, and leaves every other tool to the page', help?.help === fullShot?.description && help?.fields === fullShot?.inputSchema && bridgeHelp({ tool: 'status' }, own, shown) === null && bridgeHelp({ tool: 'create_objects' }, own, shown) === null && bridgeHelp({}, own, shown) === null);
}

// 114 (114-settings-map): every Settings row has one tier; the listing keeps one clause, the rows and tiers are one help call away
{
	const { toolHelp } = await import('../../../src/lib/agent/toolHelp.js');
	const listedShow = committed.connector.tools.find((/** @type {any} */ t) => t.name === 'show');
	check('114: the listing says preference in one short clause, without the row examples', /preference \(a Settings row by name; name \+ value changes it if its tier allows\)/.test(listedShow.description) && !/quality, controls, gizmo, layout rows/.test(listedShow.description));
	const help = toolHelp(committed.tools, { tool: 'show', action: 'preference' });
	check('114: what_can_you_do {tool: "show", action: "preference"} answers the tiers and nothing of show\'s other actions', help.action === 'preference' && /^preference = one Settings row by name; every row has ONE tier: ask once/.test(help.help) && /prepare \(you fill it, a card asks the person, only their Apply changes it/.test(help.help) && /never \(refused by name with its reason/.test(help.help) && /5 nearest rows/.test(help.help) && !/back = |guide_marks = /.test(help.help) && !!help.fields?.properties?.preference?.properties?.value && !help.fields.properties.camera && !!help.fields.properties.confirmId);
	const whole = toolHelp(committed.tools, { tool: 'show' });
	check('114: what_can_you_do {tool: "show"} still answers the whole text', /panels = /.test(whole.help) && /preference = /.test(whole.help) && /back = /.test(whole.help));
	check('114: an action with no part of its own answers the whole text', /back = /.test(toolHelp(committed.tools, { tool: 'show', action: 'nope' }).help));
}

// 114 (114-allow-all): "allow everything" is a value of show's existing preference action (no new tool, no new field):
// the agent package sends the call as it is (the person answers it on their screen). 857 follow-up: the listing does NOT
// name it (its flag is off as shipped, and a device's own): the tab's preference list names it while the flag is on
{
	const cat = JSON.parse(fs.readFileSync(new URL('../catalog.json', import.meta.url), 'utf8'));
	const show = cat.connector.tools.find((/** @type {any} */ t) => t.name === 'show');
	check('114: show\'s listing does not name the flagged "all" (the preference clause ends at the single change)', /changes it if its tier allows\) \| publish /.test(show?.description ?? '') && !/name all|"all"/.test(show?.description ?? ''));
	check('114: show still has the preference action and the name field, and no new tool name', show.inputSchema.properties.action.enum.includes('preference') && !!show.inputSchema.properties.preference?.properties?.name && !cat.connector.tools.some((/** @type {any} */ t) => /allow/i.test(t.name)));
	const r = resolveFamilyCall(cat.connector.families, 'show', { action: 'preference', preference: { name: 'all' } });
	check('114: the agent package sends show {preference, name: "all"} as it is', r === null || (r.tool === 'show' && r.args.name === 'all' && r.args.action === 'preference'));
}

// 113-consent (flag ai-together-3): the committed listing reaches every row, with no new tool name
{
	const cat = JSON.parse(fs.readFileSync(new URL('../catalog.json', import.meta.url), 'utf8'));
	const fams = cat.connector.families;
	const tools = Object.fromEntries(cat.connector.tools.map((t) => [t.name, t]));
	check('2.0 AGEN-21: say, point and assistant left the inspect family', ['say', 'point', 'assistant'].every((a) => !(a in fams.inspect)));
	check('2.0 AGEN-16: inspect has no ui action and no tool is ui_state (the open dialogs ride show panels\' screen)', resolveFamilyCall(fams, 'inspect', { action: 'ui' })?.tool !== 'ui_state' && !committed.tools.some((/** @type {any} */ t) => t.name === 'ui_state') && /screen = what their screen shows now/.test(committed.tools.find((/** @type {any} */ t) => t.name === 'show')?.description ?? ''));
	const sp = tools.show?.inputSchema?.properties ?? {};
	check('2.0 AGEN-21: show lists say, point and assistant, each with its own object', ['say', 'point', 'assistant'].every((a) => sp.action?.enum?.includes(a) && sp[a]?.type === 'object') && /say \{text\}.*point \{id\}.*assistant \{task\}/.test(tools.show?.description ?? ''));
	check('113-consent rows 1, 3, 4: show lists pace tour, action dialog + choice, state close_tab', sp.pace?.enum?.includes('tour') && sp.action?.enum?.includes('dialog') && JSON.stringify(sp.dialog?.properties?.choice?.enum) === '["save","cancel","discard"]' && sp.code?.properties?.state?.enum?.includes('close_tab'));
	check('113-consent row 6: update_objects lists lock', /only you may change these objects/.test(tools.update_objects?.inputSchema?.properties?.lock?.description ?? ''));
	check('113-consent: no new tool name (no dialog / chat / lock / tour / say tool)', !['dialog', 'chat', 'lock', 'tour', 'say', 'chat' + '_say', 'point' + '_at', 'assistant' + '_task'].some((n) => n in tools));
}

// local-tool-compact (Q22): list_scene lists no default values; the fine text keeps them (what_can_you_do)
{
	const { withoutDefaults } = await import('../src/listingDiet.js');
	const fineLs = committed.tools.find((t) => t.name === 'list_scene');
	const listedLs = committed.connector.tools.find((t) => t.name === 'list_scene');
	check('Q22: the fine list_scene says its defaults (counterfactual)', /default/i.test(JSON.stringify(fineLs.inputSchema)));
	check('Q22: list_scene\'s listing has no default value', !!listedLs && !/default/i.test(JSON.stringify(listedLs.inputSchema)));
	check('Q22: withoutDefaults drops the key and the clauses, nothing else', JSON.stringify(withoutDefaults({ type: 'object', properties: { r: { type: 'number', default: 0.5, description: 'radius (default 0.5); by: origin = where it is, the default; touches' }, b: { description: 'origin (the default), touches' } } })) === JSON.stringify({ type: 'object', properties: { r: { type: 'number', description: 'radius; by: origin = where it is; touches' }, b: { description: 'origin, touches' } } }));
}

// local-tool-compact (Q22): a field the same tool accepts at two nesting levels. Every name below sits at the top AND one
// level in, and means a DIFFERENT thing there (so both stay); a new pair is either a second door into one field (pick one
// place, keep the other working with a `deprecated` note in the ANSWER, never in the listing: create_loft path.smooth ->
// smooth) or a new row here with its reason.
{
	const DIFFERENT = new Map([
		['update_objects: confirmId in updates', 'top = the person\'s press for taking objects out of view (102b); in updates = the "scene" row\'s own question'],
		['update_objects: wait in updates', 'with the top confirmId vs with a "scene" row\'s confirmId'],
		['create_objects: name in objects', 'top = the copies\' name (with from); in objects = each new object\'s'],
		['create_objects: name in groups', 'top = the copies\' name (with from); in groups = a new group\'s (build-one-call)'],
		['animate_parts: keys in tracks', 'top = a character motion\'s pose keys {t, joints, ease} (action motion); in tracks = one part\'s offset keys {t, rot, pos, scale}'],
		['create_objects: clip in clip', 'top = the build\'s parts clip; in clip = that clip\'s name (animate_parts\' own field)'],
		['edit_mesh: select in ops', 'top = the starting selection; in ops = that op\'s own'],
		['set_pivot: at in updates', 'top = the pivot GROUP\'s point (group: true; also "center" / "bottom" / "top" of the objects together); in updates = that one object\'s own point'],
		['set_pivot: local in updates', 'top = the group\'s point in the space of the objects\' parent; in updates = in that object\'s own space'],
		['edit_mesh: from in ops', 'top = a preview\'s first row (paging); in ops = derive_marks\' source (angle, uv_islands, sharp)'],
		['create_mesh: color in materials', 'top = the mesh colour; in materials = one slot\'s'],
		['create_mesh: name in materials', 'object name vs a material slot\'s'],
		['place_spawn: object in points', 'top = the object the ONE spawn stands on; in points = an object to mark as a start point (roadmap 112)'],
		['create_loft: closed in path', 'top = loft ring back to the first section; in path = a closed sweep path'],
		['set_material: roughness in maps', 'a value vs a texture map'],
		['set_material: metalness in maps', 'a value vs a texture map'],
		['set_material: emissive in maps', 'a colour vs a texture map'],
		['set_material: slot in from', 'the target slot vs the source object\'s slot'],
		['set_post: enabled in effects', 'the stack vs one effect'],
		['edit_hud: remove in screens', 'remove elements vs remove a screen'],
		['hud_panel: anchor in rows', 'the panel vs a row'],
		['hud_panel: x in rows', 'the panel vs a row'],
		['hud_panel: y in rows', 'the panel vs a row'],
		['hud_panel: w in rows', 'the panel vs a row'],
		['hud_panel: h in rows', 'the panel vs a row'],
		['hud_panel: style in rows', 'the panel vs a row'],
		['set_sky: background in hdri', 'a colour vs show the HDRI as the background'],
		['add_image: height in canvas', 'metres of the card vs pixels of its canvas'],
		['inspect_runtime: object in motion', 'whose nodes vs whose motion'],
		['rig: object in constraints', 'list/remove target vs what a constraint moves'],
		['rig: part in constraints', 'list/remove target vs a constraint\'s part'],
		['show: select in camera', 'top = the select action\'s own object; in camera = true selects the framed objects'],
		['show: select in code', 'top = the select action\'s own object; in code = a range to highlight'],
		['show: select in reveal', 'top = the select action\'s own object; in reveal = a file in the opened folder'],
		['show: select in flow', 'top = the select action\'s own object; in flow = false keeps the selection']
	]);
	/** @type {string[]} */
	const found = [];
	for (const t of committed.tools) {
		const top = t.inputSchema?.properties ?? {};
		/** @param {any} sch @param {string} at @param {number} depth */
		const walk = (sch, at, depth) => {
			if (!sch || typeof sch !== 'object' || depth > 3) return;
			const props = sch.properties || sch.items?.properties;
			if (props)
				for (const [k, v] of Object.entries(props)) {
					if (depth > 0 && top[k]) found.push(t.name + ': ' + k + ' in ' + at);
					walk(v, at + '.' + k, depth + 1);
				}
			for (const alt of [...(sch.anyOf ?? []), ...(sch.oneOf ?? [])]) walk(alt, at, depth);
		};
		for (const [k, v] of Object.entries(top)) walk(v, k, 1);
	}
	const fresh = found.filter((f) => !DIFFERENT.has(f));
	check('Q22: no field is accepted at two nesting levels unless it means something different there' + (fresh.length ? ': ' + fresh.join('; ') : ''), fresh.length === 0);
	check('Q22: create_loft lists smooth once, at the top (path.smooth is answered, not listed)', !found.includes('create_loft: smooth in path') && !!committed.tools.find((t) => t.name === 'create_loft')?.inputSchema?.properties?.smooth);
	const stale = [...DIFFERENT.keys()].filter((k) => !found.includes(k));
	check('Q22: every DIFFERENT row still exists (remove one that is gone)' + (stale.length ? ': ' + stale.join('; ') : ''), stale.length === 0);
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
