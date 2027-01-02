import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { schemaErrors, shapeErrors, shapeOf, wrongInputHelp, wrongInputText, validateArgs, UUID_PLACEHOLDER } from '../../src/lib/connector/argsSchema.js';
import { createAgentCore } from '../../src/lib/agent/agentCore.js';

// 1.96 clearer wrong-input answers: a wrongly shaped call is answered with the expected shape of the offending
// field(s) and ONE example call that itself passes the tool's schema. The generic rows walk EVERY tool of the
// committed catalog (full schemas), so a tool added later is covered without a row of its own.

const catalog = JSON.parse(readFileSync(new URL('../../tools/agent/catalog.json', import.meta.url), 'utf8'));
/** @type {{name: string, inputSchema: any}[]} */
const TOOLS = catalog.tools;
const UUID = '0b6f1c1e-5a53-4d0c-9a3e-2f1b7c9d4e10';

/** the first type a schema takes @param {any} s @returns {string | undefined} */
const typeOfSchema = (s) => (Array.isArray(s?.type) ? s.type[0] : (s?.type ?? (s?.anyOf ? typeOfSchema(s.anyOf[0]) : undefined)));

/** a value of the WRONG shape for a field, or undefined when the schema takes anything @param {any} s @param {string} key */
function wrongFor(s, key) {
	if (Array.isArray(s?.enum)) return '__not_a_value__';
	switch (typeOfSchema(s)) {
		case 'array':
			return { not: 'a list' };
		case 'object':
			return 'not an object';
		case 'number':
		case 'integer':
			return 'twenty';
		case 'boolean':
			return 'maybe';
		case 'string':
			return /uuids?$/i.test(key) ? 'The Red Box' : { not: 'text' };
		default:
			return undefined;
	}
}

/** every wrong-shape call this file can make for one tool: [label, args] @param {{name: string, inputSchema: any}} tool */
function wrongCalls(tool) {
	const schema = tool.inputSchema ?? { type: 'object' };
	const props = schema.properties ?? {};
	const base = wrongInputHelp(tool.name, schema, [])?.example.args ?? {};
	/** @type {[string, any][]} */
	const out = [
		['args is a list', []],
		['args is text', 'do it']
	];
	for (const k of schema.required ?? []) {
		const { [k]: _gone, ...rest } = base;
		out.push(['missing ' + k, rest]);
	}
	for (const k of Object.keys(props)) {
		const wrong = wrongFor(props[k], k);
		// a field that takes several shapes may take this one too: only a value the field really refuses is a wrong call
		if (wrong !== undefined && shapeErrors(schema, { ...base, [k]: wrong }).length) out.push(['wrong ' + k, { ...base, [k]: wrong }]);
	}
	if (Object.keys(props).length) out.push(['unknown field', { ...base, bogus_field_x: 1 }]);
	return out;
}

describe('every tool: a wrong-shape call answers shape + an example that validates', () => {
	it('the catalog has the tools to walk', () => {
		expect(TOOLS.length).toBeGreaterThan(100);
	});

	for (const tool of TOOLS) {
		it(tool.name, () => {
			const schema = tool.inputSchema ?? { type: 'object' };
			const calls = wrongCalls(tool);
			expect(calls.length).toBeGreaterThanOrEqual(2);
			for (const [label, args] of calls) {
				const help = wrongInputHelp(tool.name, schema, args);
				expect(help, label).not.toBeNull();
				if (!help) continue;
				expect(help.problems.length, label).toBeGreaterThan(0);
				expect(Object.keys(help.expected).length, label + ' expected').toBeGreaterThan(0);
				for (const shape of Object.values(help.expected)) expect(shape.length, label + ' shape').toBeGreaterThan(0);
				expect(help.example.tool).toBe(tool.name);
				expect(schemaErrors(schema, help.example.args), label + ' example').toEqual([]);
				expect(validateArgs(schema, help.example.args).ok, label + ' example validates').toBe(true);
				expect(wrongInputText(help)).toContain('Example call: ' + tool.name + ' {');
			}
		});
	}

	it('a call of the right shape gets no help (the example of every tool is itself quiet)', () => {
		for (const tool of TOOLS) {
			const schema = tool.inputSchema ?? { type: 'object' };
			const example = wrongInputHelp(tool.name, schema, [])?.example.args;
			expect(schemaErrors(schema, example), tool.name).toEqual([]);
		}
		expect(wrongInputHelp('t', { type: 'object', properties: { a: { type: 'number' } } }, { a: 1 })).toBeNull();
		expect(wrongInputText(null)).toBe('');
	});
});

const CREATE = {
	type: 'object',
	properties: {
		objects: {
			type: 'array',
			minItems: 1,
			items: {
				type: 'object',
				properties: {
					type: { type: 'string', enum: ['box', 'sphere', 'cylinder'] },
					name: { type: 'string' },
					position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
					parentUuid: { type: 'string' }
				},
				required: ['type']
			}
		},
		select: { type: 'boolean' }
	},
	required: ['objects']
};

describe('the example is built from the caller\'s own values', () => {
	it('an object where a list belongs is wrapped, its values kept', () => {
		const help = wrongInputHelp('create_objects', CREATE, { objects: { type: 'sphere', name: 'Ball', position: [1, 2, 3] } });
		expect(help?.expected.objects).toBe('[{type: "box"|"sphere"|"cylinder", name?: string, position?: [number, number, number], parentUuid?: uuid string (from list_scene)}, ...]');
		expect(help?.example).toEqual({ tool: 'create_objects', args: { objects: [{ type: 'sphere', name: 'Ball', position: [1, 2, 3] }] } });
	});

	it('a list as JSON text is read; a one-item list where an object belongs is unwrapped', () => {
		expect(wrongInputHelp('create_objects', CREATE, { objects: '[{"type":"box","name":"A"}]' })?.example.args).toEqual({ objects: [{ type: 'box', name: 'A' }] });
		const s = { type: 'object', properties: { at: { type: 'object', properties: { x: { type: 'number' } }, required: ['x'] } }, required: ['at'] };
		expect(wrongInputHelp('t', s, { at: [{ x: 4 }] })?.example.args).toEqual({ at: { x: 4 } });
	});

	it('a missing required field is made from the schema, the rest kept', () => {
		const help = wrongInputHelp('create_objects', CREATE, { objects: [{ name: 'Wall', position: [0, 1, 0] }], select: true });
		expect(help?.problems).toEqual(['args.objects[0]: missing required "type"']);
		expect(Object.keys(help?.expected ?? {})).toEqual(['objects']);
		expect(help?.example.args).toEqual({ objects: [{ name: 'Wall', position: [0, 1, 0], type: 'box' }], select: true });
	});

	it('an enum miss takes the nearest value; a number as text is read; a short vector is filled', () => {
		const help = wrongInputHelp('create_objects', CREATE, { objects: [{ type: 'Sphere', position: ['1', 2] }] });
		expect(help?.example.args).toEqual({ objects: [{ type: 'sphere', position: [1, 2, 1] }] });
	});

	it('an unknown field names the real ones, and its value moves to the field it meant', () => {
		const help = wrongInputHelp('create_objects', CREATE, { object: [{ type: 'box' }] });
		expect(help?.problems).toContain('args: unknown field "object"');
		expect(help?.expected['(fields)']).toBe('objects, select');
		expect(help?.example.args).toEqual({ objects: [{ type: 'box' }] });
	});

	it('a vector written as text is read; a field under another spelling keeps its value (colour / color)', () => {
		const s = { type: 'object', properties: { position: { type: 'array', items: { type: 'number' } }, color: { type: 'string' }, objects: { type: 'array', items: { type: 'string' } } }, required: ['objects'] };
		const help = wrongInputHelp('set_material', s, { object: 'crate', colour: '#ff0000', position: '1, 2,3' });
		expect(help?.example.args).toEqual({ objects: ['crate'], color: '#ff0000', position: [1, 2, 3] });
		expect(wrongInputHelp('t', s, { objects: ['a'], position: [0, 1, 0], bogus: 1 })?.example.args).toEqual({ objects: ['a'], position: [0, 1, 0] });
	});

	it('a name where a uuid belongs: the placeholder, or the uuid when the name is unique in the scene', () => {
		const s = { type: 'object', properties: { uuid: { type: 'string' }, uuids: { type: 'array', items: { type: 'string' } } } };
		expect(shapeErrors(s, { uuid: 'Red Box' })).toEqual(['args.uuid: expected a uuid from list_scene, got a name']);
		expect(shapeErrors(s, { uuid: UUID, uuids: [UUID] })).toEqual([]);
		const blind = wrongInputHelp('t', s, { uuid: 'Red Box', uuids: ['Red Box', UUID] });
		expect(blind?.expected).toEqual({ uuid: 'uuid string (from list_scene)', uuids: '[uuid string (from list_scene), ...]' });
		expect(blind?.example.args).toEqual({ uuid: UUID_PLACEHOLDER, uuids: [UUID_PLACEHOLDER, UUID] });
		const seen = wrongInputHelp('t', s, { uuid: 'Red Box' }, { uuidOf: (n) => (n === 'Red Box' ? UUID : null) });
		expect(seen?.example.args).toEqual({ uuid: UUID });
	});

	it('a long text and a long list are cut short in the example, which still validates', () => {
		const s = { type: 'object', properties: { source: { type: 'string' }, points: { type: 'array', items: { type: 'number' } }, n: { type: 'number' } }, required: ['n'] };
		const help = wrongInputHelp('t', s, { source: 'x'.repeat(5000), points: Array.from({ length: 500 }, (_, i) => i) });
		expect(help?.example.args.source.length).toBe(80);
		expect(help?.example.args.points.length).toBe(16);
		const rows = { type: 'object', properties: { rows: { type: 'array', items: { type: 'object' } }, n: { type: 'number' } }, required: ['n'] };
		expect(wrongInputHelp('t', rows, { rows: [{ a: 1 }, { a: 2 }, { a: 3 }] })?.example.args.rows).toEqual([{ a: 1 }, { a: 2 }]);
		expect(schemaErrors(s, help?.example.args)).toEqual([]);
	});

	it('shapeOf stays compact: ranges, wide enums and deep nesting are capped', () => {
		expect(shapeOf({ type: 'number', minimum: 0, maximum: 1 })).toBe('number 0..1');
		expect(shapeOf({ anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] })).toBe('string | [string, ...]');
		expect(shapeOf({ enum: Array.from({ length: 20 }, (_, i) => 'v' + i) })).toContain('|... (20 values)');
		for (const tool of TOOLS)
			for (const [k, p] of Object.entries(tool.inputSchema?.properties ?? {})) expect(shapeOf(p, k, 1).length, tool.name + '.' + k).toBeLessThan(900);
	});
});

/** an agent page over fakes: one tool, whose own code answers `answer` @param {any} answer @param {any} [over] */
function page(answer, over = {}) {
	/** @type {any[]} */ const ran = [];
	const { agent } = createAgentCore({
		appVersion: '1.96.0',
		getTools: () => [
			{ type: 'function', function: { name: 'list_scene', description: 'd', parameters: { type: 'object', properties: {} } } },
			{ type: 'function', function: { name: 'create_objects', description: 'd', parameters: CREATE } },
			{ type: 'function', function: { name: 'delete_objects', description: 'd', parameters: { type: 'object', properties: { uuids: { type: 'array', items: { type: 'string' } } }, required: ['uuids'] } } }
		],
		runTool: async (/** @type {string} */ name, /** @type {any} */ args) => {
			ran.push([name, args]);
			if (answer instanceof Error) throw answer;
			return typeof answer === 'function' ? answer(name, args) : answer;
		},
		systemPrompt: () => 'P',
		summarize: () => ({ objects: [{ uuid: UUID, name: 'Red Box' }, { uuid: 'x', name: 'Twin' }, { uuid: 'y', name: 'Twin' }] }),
		beginBatch: () => {},
		endBatch: () => {},
		peerId: () => 'p1',
		role: () => null,
		host: () => 'host1',
		waiting: () => false,
		openPeers: () => [{ id: 'host1', name: 'A' }],
		inVR: () => false,
		missingTools: () => [],
		missingModules: () => [],
		onSceneChange: () => () => {},
		screenshot: async () => null,
		leave: async () => {},
		...over
	});
	return { agent, ran };
}

describe('agent page (tpAgent.exec): a failed call of the wrong shape carries expected + example', () => {
	it('the tool\'s own error stays, with the shape and one valid example from the caller\'s values', async () => {
		const { agent, ran } = page(new TypeError('args.objects.map is not a function'));
		const r = await agent.exec('create_objects', { objects: { type: 'sphere', name: 'Ball' } });
		expect(ran.length).toBe(1); // nothing new is refused: the tool ran and failed as before
		// 1.96 int: #979's guard names the tool and keeps the cause (tool-always-answers)
		expect(r.error).toMatch(/^create_objects: it stopped on an error.*args\.objects\.map is not a function/);
		expect(r.expected.objects).toMatch(/^\[\{type: "box"\|"sphere"\|"cylinder"/);
		expect(r.example).toEqual({ tool: 'create_objects', args: { objects: [{ type: 'sphere', name: 'Ball' }] } });
		expect(schemaErrors(CREATE, r.example.args)).toEqual([]);
	});

	it('a name where a uuid belongs: the example carries the uuid of the uniquely named object', async () => {
		const { agent } = page({ error: 'No object with uuid "Red Box"' });
		const r = await agent.exec('delete_objects', { uuids: ['Red Box'] });
		expect(r.expected).toEqual({ uuids: '[uuid string (from list_scene), ...]' });
		expect(r.example).toEqual({ tool: 'delete_objects', args: { uuids: [UUID] } });
		const twin = await agent.exec('delete_objects', { uuids: ['Twin'] });
		expect(twin.example.args).toEqual({ uuids: [UUID_PLACEHOLDER] });
	});

	it('a call the tool takes is not touched, whatever its shape', async () => {
		const { agent } = page({ created: [{ uuid: UUID }] });
		const r = await agent.exec('create_objects', { objects: { type: 'sphere' }, extra_field: 1 });
		expect(r).toEqual({ created: [{ uuid: UUID }] });
	});

	it('a failed call of the RIGHT shape gets no example (the error is about something else)', async () => {
		const { agent } = page({ error: 'the scene is full' });
		expect(await agent.exec('create_objects', { objects: [{ type: 'box' }] })).toEqual({ error: 'the scene is full' });
	});

	it('an answer with its own example or expected is kept as it is (the specific refusals are not doubled)', async () => {
		const own = { error: 'objects must be a list', example: { objects: [{ type: 'box' }] } };
		expect(await page(own).agent.exec('create_objects', { objects: {} })).toEqual(own);
		const exp = { error: 'bad', expected: 'a list' };
		expect(await page(exp).agent.exec('create_objects', { objects: {} })).toEqual(exp);
	});

	it('a refusal that is not about the arguments carries no example (a viewer)', async () => {
		const { agent, ran } = page({ ok: true }, { role: () => 'viewer' });
		const r = await agent.exec('create_objects', { objects: {} });
		expect(ran.length).toBe(0);
		expect(r.refused).toBe(true);
		expect(r.example).toBeUndefined();
	});

	it('text where a number or a switch belongs is still refused before the tool, now with the example', async () => {
		const { agent, ran } = page({ ok: true });
		const r = await agent.exec('create_objects', { objects: [{ type: 'box' }], select: 'maybe' });
		expect(ran.length).toBe(0);
		expect(r.error).toMatch(/^Invalid arguments for create_objects/);
		expect(r.expected).toEqual({ select: 'boolean' });
		expect(r.example).toEqual({ tool: 'create_objects', args: { objects: [{ type: 'box' }], select: true } });
	});
});
