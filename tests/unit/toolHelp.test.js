// @ts-nocheck
// Roadmap 107 T0 — what_can_you_do {tool, action}: the full text of one tool, the part the connector's listing
// shortens; and the two copies the app keeps of tables that live in the agent package.
import { describe, it, expect } from 'vitest';
import { toolHelp, registerHelpTools, helpTools, helpArgs } from '../../src/lib/agent/toolHelp.js';
import { FAMILY_ACTIONS, FAMILY_BATCH } from '../../src/lib/agent/toolFamilies.js';
import { BRIDGE_HELP } from '../../src/lib/connector/bridgeHelp.js';
import { WHAT_CAN_YOU_DO_SCHEMA } from '../../src/lib/agent/voiceHelp.js';
import { helpHint, BRIDGE_SCHEMAS, CONNECTOR_SCHEMAS } from '../../src/lib/connector/dispatcher.js';
import { CONNECTOR_FAMILIES, familyTable, HELPED, sayToolNames, familyNames, actionDetailLevel } from '../../tools/agent/src/catalog.js';
import { bridgeTools, connectorOnlyTools } from '../../tools/agent/src/mcpTools.js';
import { DESCRIBED_ACTIONS } from '../../tools/agent/src/listingBriefs.js';
import { validateArgs } from '../../src/lib/connector/argsSchema.js';
import { refusalFor } from '../agent-eval/refusal.mjs';
import catalogJson from '../../tools/agent/catalog.json';

const fn = (name, description, properties = {}) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties } } });
const tools = [
	fn('list_scene', 'List the scene. Second sentence.'),
	fn('set_material', 'Make objects look finished: colour and maps. Maps take a hash. One undo step.', { objects: { type: 'array' }, color: { type: 'string', description: 'hex or a CSS name' } }),
	fn('get_material', 'One object in full. Read only.'),
	fn('create_lathe', 'A lathed object. profile = [[radius, height], …].', { profile: { type: 'array' } })
];

describe('toolHelp (107 T0)', () => {
	it('AGEN-40: the app owns the family table; the committed catalog and the agent package read it, action for action and in order', () => {
		const names = new Set(catalogJson.tools.map((t) => t.name));
		const mine = Object.fromEntries(Object.entries(FAMILY_ACTIONS).map(([family, actions]) => [family, Object.fromEntries(Object.entries(actions).filter(([, tool]) => names.has(tool)))]));
		expect(JSON.stringify(catalogJson.connector.families)).toBe(JSON.stringify(mine));
		expect(catalogJson.connector.batch).toEqual(FAMILY_BATCH);
		const theirs = Object.fromEntries(Object.entries(CONNECTOR_FAMILIES).map(([family, f]) => [family, { ...f.actions, ...(f.batch ? { [f.batch.key]: f.batch.tool } : {}) }]));
		expect(JSON.stringify(theirs)).toBe(JSON.stringify(catalogJson.connector.families));
		expect(CONNECTOR_FAMILIES.create_shape.batch).toEqual({ key: 'shapes', tool: 'create_shapes' });
		expect('shapes' in CONNECTOR_FAMILIES.create_shape.actions).toBe(false);
		// the package writes a family's words only: no action table of its own
		expect(familyTable({ hud: { list: 'list_hud' } }).hud).toMatchObject({ title: 'Game HUD', actions: { list: 'list_hud' } });
		expect(() => familyTable({ no_such_family: { a: 'b' } })).toThrow(/no title and summary/);
	});

	it('the dispatcher\'s own tools the listing shortens keep their full text in the app, word for word', () => {
		const theirs = [...bridgeTools(), ...connectorOnlyTools()];
		expect(Object.keys(BRIDGE_HELP).sort()).toEqual([...HELPED].sort());
		for (const [name, text] of Object.entries(BRIDGE_HELP)) {
			expect(text).toBe(theirs.find((t) => t.name === name).description);
			expect(BRIDGE_SCHEMAS[name] ?? CONNECTOR_SCHEMAS[name]).toBeTruthy();
		}
	});

	it('107b-tier3: every third-tier action (no fields in the listing) answers its whole schema in one help call', () => {
		const fine = catalogJson.tools.map((t) => ({ name: t.name, description: t.description, parameters: t.inputSchema }));
		const byName = new Map(catalogJson.tools.map((t) => [t.name, t]));
		const tier3 = Object.entries(catalogJson.connector.families).flatMap(([family, actions]) => Object.entries(actions).filter(([, tool]) => byName.has(tool) && actionDetailLevel(byName.get(tool)) === 3).map(([action, tool]) => [family, action, tool]));
		expect(tier3.length).toBeGreaterThan(10);
		for (const [family, action, tool] of tier3) {
			const listed = catalogJson.connector.tools.find((t) => t.name === family).inputSchema.properties[action];
			expect(Object.keys(listed.properties ?? {}).every((k) => /needsConfirm|confirmId/.test(byName.get(tool).inputSchema.properties[k]?.description ?? ''))).toBe(true);
			const help = toolHelp(fine, { tool: family, action });
			expect(help.fields).toEqual(byName.get(tool).inputSchema);
			expect(help.help).toBe(byName.get(tool).description);
		}
	});

	it('a family action answers the full description and fields of the tool behind it', () => {
		const got = toolHelp(tools, { tool: 'set_look', action: 'material' });
		expect(got.tool).toBe('set_look');
		expect(got.action).toBe('material');
		expect(got.help).toBe(tools[1].function.description);
		expect(got.fields.properties.color.description).toBe('hex or a CSS name');
		expect(got.note).toContain('{"action": "material", "material": {');
	});

	it('a family with no action lists its actions (only those this page has), one sentence each', () => {
		const got = toolHelp(tools, { tool: 'set_look' });
		expect(Object.keys(got.actions)).toEqual(['material', 'get_material']);
		expect(got.actions.material).toBe('Make objects look finished: colour and maps.');
		expect(got.note).toContain('what_can_you_do {"tool": "set_look", "action": "material"}');
	});

	it('a tool is asked by its own name too (the name an argument refusal gives)', () => {
		expect(toolHelp(tools, { tool: 'set_material' }).help).toBe(tools[1].function.description);
		expect(toolHelp(tools, { tool: ' list_scene ' }).help).toBe('List the scene. Second sentence.');
	});

	it('an unknown action or tool is an error that lists what can be asked', () => {
		expect(toolHelp(tools, { tool: 'set_look', action: 'sky' }).error).toBe('set_look has no action "sky". Its actions: material, get_material.');
		const none = toolHelp(tools, { tool: 'nope' }, undefined, ['status']);
		expect(none.error).toContain('No tool "nope" here.');
		expect(none.error).toContain('create_shape, list_scene, set_look, status');
		expect(none.error).not.toContain('set_material');
		// a prototype key is not a family
		expect(toolHelp(tools, { tool: 'constructor' }).error).toContain('No tool "constructor"');
		expect(toolHelp(tools, { tool: 'set_look', action: 'toString' }).error).toContain('has no action');
	});

	it('a tool the page answers outside its list says its listing is whole; a registered one answers its text', () => {
		expect(toolHelp(tools, { tool: 'wait_for_edit' }, undefined, ['wait_for_edit']).note).toContain('already carries all of wait_for_edit');
		registerHelpTools([{ name: 'status', description: BRIDGE_HELP.status, parameters: BRIDGE_SCHEMAS.status }]);
		expect(toolHelp([...tools, ...helpTools()], { tool: 'status' }, undefined, ['status']).help).toBe(BRIDGE_HELP.status);
	});

	it('what_can_you_do takes tool and action, both optional', () => {
		expect(Object.keys(WHAT_CAN_YOU_DO_SCHEMA.parameters.properties)).toEqual(['tool', 'action', 'recipe']);
		expect(WHAT_CAN_YOU_DO_SCHEMA.parameters.required).toBeUndefined();
	});

	it('an argument refusal names the help call with the tool\'s own name, which the Worker\'s family wording leaves alone', () => {
		const hint = helpHint('set_material', false);
		expect(hint).toBe(' Every field of it: what_can_you_do {"tool": "set_material"}.');
		expect(sayToolNames('Invalid arguments for set_material — nothing ran.' + hint, familyNames())).toBe('Invalid arguments for set_look {action: \'material\'} — nothing ran. Every field of it: what_can_you_do {"tool": "set_material"}.');
		expect(helpHint('status', true)).toBe('');
	});

	// 107-int-2 (claude:9 Q2 condition): a LEAN action lists no scalar types or limits, so its refusal must carry them
	it('a lean action called with a wrong scalar is refused naming the field, its type or limit, and the help call', () => {
		const fine = Object.fromEntries(catalogJson.tools.map((/** @type {any} */ t) => [t.name, t]));
		const lean = Object.values(CONNECTOR_FAMILIES).flatMap((f) => Object.values(/** @type {any} */ (f).actions)).filter((n) => !DESCRIBED_ACTIONS.has(n));
		expect(lean).toContain('simplify_mesh');
		const schema = fine.simplify_mesh.inputSchema;
		const typed = refusalFor('simplify_mesh', schema, { uuid: 'ball-1', percent: 'a third' });
		expect(typed).toBe('Invalid arguments for simplify_mesh — nothing ran. args.percent: expected number, got string "a third": write the number alone, e.g. 20' + helpHint('simplify_mesh', false));
		expect(sayToolNames(typed, familyNames())).toMatch(/^Invalid arguments for edit_shape \{action: 'simplify'\} — nothing ran\. args\.percent: expected number, got string "a third": write the number alone, e\.g\. 20 Every field of it: what_can_you_do \{"tool": "simplify_mesh"\}\.$/);
		// a limit: the first lean action with a numeric minimum / maximum names it
		const [name, field, lim] = lean.flatMap((n) => Object.entries(fine[n]?.inputSchema?.properties ?? {}).filter(([, v]) => typeof v?.minimum === 'number' || typeof v?.maximum === 'number').map(([k, v]) => [n, k, v]))[0];
		const bad = typeof lim.minimum === 'number' ? lim.minimum - 1 : lim.maximum + 1;
		const why = refusalFor(name, fine[name].inputSchema, { [field]: bad });
		expect(why).toContain('args.' + field + ': must be ' + (typeof lim.minimum === 'number' ? '≥ ' + lim.minimum : '≤ ' + lim.maximum));
		expect(why).toContain('what_can_you_do {"tool": "' + name + '"}');
		// the eval's mock says what the dispatcher says (same check, same words)
		const check = validateArgs(schema, { percent: 'a third' });
		expect(check.ok).toBe(false);
		expect(refusalFor('simplify_mesh', schema, { percent: 'a third' })).toBe('Invalid arguments for simplify_mesh — nothing ran. ' + (check.ok ? '' : check.problems.join('; ')) + helpHint('simplify_mesh', false));
	});
});

describe('fw-mcp-enhance M2: the tool a help call names, however it is written', () => {
	it('reads tool, name, tool_name and family', async () => {
		const { helpArgs } = await import('../../src/lib/agent/toolHelp.js');
		expect(helpArgs({ tool: ' rig ' })).toEqual({ tool: 'rig', action: '' });
		expect(helpArgs({ name: 'rig' })).toEqual({ tool: 'rig', action: '' });
		expect(helpArgs({ tool_name: 'create_shape', action: 'tube' })).toEqual({ tool: 'create_shape', action: 'tube' });
		expect(helpArgs({ family: 'set_look' })).toEqual({ tool: 'set_look', action: '' });
	});
	it('splits "family.action" and keeps an action given on its own', async () => {
		const { helpArgs } = await import('../../src/lib/agent/toolHelp.js');
		expect(helpArgs({ tool: 'create_shape.tube' })).toEqual({ tool: 'create_shape', action: 'tube' });
		expect(helpArgs({ tool: 'create_shape tube' })).toEqual({ tool: 'create_shape', action: 'tube' });
		expect(helpArgs({ tool: 'create_shape.tube', action: 'lathe' })).toEqual({ tool: 'create_shape.tube', action: 'lathe' });
	});
	it('no tool = the summary', async () => {
		const { helpArgs } = await import('../../src/lib/agent/toolHelp.js');
		expect(helpArgs({})).toBeNull();
		expect(helpArgs({ tool: '  ' })).toBeNull();
		expect(helpArgs(undefined)).toBeNull();
	});
});

// 20-agent-papercuts (connector bench): what_can_you_do {tool: "game_setup"[, action]} answers that family, never the summary
describe('help for a family asked by its listed name', () => {
	const tools = catalogJson.tools.map((/** @type {any} */ t) => ({ name: t.name, description: t.description, parameters: t.inputSchema }));
	it('game_setup lists its actions; with an action, that tool\'s full text and fields', () => {
		const fam = toolHelp(tools, helpArgs({ tool: 'game_setup' }));
		expect(fam.error).toBeUndefined();
		expect(Object.keys(fam.actions)).toEqual(expect.arrayContaining(['spawn', 'play_camera']));
		const one = toolHelp(tools, helpArgs({ tool: 'game_setup', action: 'spawn' }));
		expect(one.help).toMatch(/Where Play starts/);
		expect(Object.keys(one.fields.properties)).toEqual(expect.arrayContaining(['position', 'facing', 'clear']));
		expect(toolHelp(tools, helpArgs({ tool: 'game_setup.spawn' })).help).toBe(one.help);
	});
	it('the connector checks the help call against the schema and keeps tool and action', () => {
		const check = validateArgs(WHAT_CAN_YOU_DO_SCHEMA.parameters, { tool: 'game_setup', action: 'spawn' });
		expect(check.ok).toBe(true);
		expect(helpArgs(check.args)).toEqual({ tool: 'game_setup', action: 'spawn' });
	});
});
