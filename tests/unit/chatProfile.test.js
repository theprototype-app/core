// 197 chat-compact — the in-app assistant's tool list per provider (src/lib/ai/chatProfile.js)
import { describe, it, expect } from 'vitest';
import {
	chatProfileFor,
	chatTools,
	chatSystemPrompt,
	chatHelp,
	revealTool,
	withFields,
	compactNames,
	toolListSetting,
	HELP_TOOL,
	MAX_REVEALED
} from '../../src/lib/ai/chatProfile.js';

/** @param {string} name @param {string} description @param {any} [properties] */
const tool = (name, description, properties = {}) => ({
	type: 'function',
	function: { name, description, parameters: { type: 'object', properties } }
});
const LONG = 'Makes water. ' + 'It has many options that are explained at length here. '.repeat(30);
const ALL = [
	tool('create_objects', 'Create objects. ' + 'More words about it. '.repeat(40), {
		objects: {
			type: 'array',
			description: 'the objects',
			items: {
				type: 'object',
				properties: { name: { type: 'string', description: 'x'.repeat(200) } }
			}
		},
		rig: {
			type: 'object',
			description: 'a rig',
			properties: {
				bones: {
					type: 'array',
					items: { type: 'object', properties: { name: { type: 'string' } } }
				}
			}
		}
	}),
	tool('list_scene', 'List the scene.'),
	tool('water', LONG, {
		level: {
			type: 'number',
			description: 'the water level in metres above the ground plane',
			minimum: 0
		},
		objects: { type: 'array', items: { type: 'string' } }
	}),
	tool('place_sound', 'Place a sound in the scene.', { url: { type: 'string' } }),
	tool('create_hud', 'Create a HUD element: a score, a bar.')
];
const names = (/** @type {any[]} */ l) => l.map((t) => t.function.name);

describe('chatProfileFor', () => {
	it('is the setting when one is set', () => {
		expect(chatProfileFor({ baseUrl: 'https://api.x.ai/v1', toolList: 'compact' })).toBe('compact');
		expect(chatProfileFor({ baseUrl: 'https://api.groq.com/openai/v1', toolList: 'full' })).toBe(
			'full'
		);
	});
	it('auto: full for the large-context hosts, compact for the rest', () => {
		for (const u of [
			'https://api.x.ai/v1',
			'https://generativelanguage.googleapis.com/v1beta/openai',
			'https://api.anthropic.com/v1',
			'https://api.openai.com/v1'
		])
			expect(chatProfileFor({ baseUrl: u })).toBe('full');
		for (const u of [
			'https://api.groq.com/openai/v1',
			'http://localhost:8000/v1',
			'https://api.cerebras.ai/v1',
			'',
			'not a url',
			'https://api.x.ai.example.com/v1'
		])
			expect(chatProfileFor({ baseUrl: u, toolList: 'auto' })).toBe('compact');
		expect(chatProfileFor(null)).toBe('compact');
	});
	it('auto: a router is full only for a paid route of a large model', () => {
		const base = 'https://openrouter.ai/api/v1';
		expect(chatProfileFor({ baseUrl: base, model: 'anthropic/claude-sonnet-4.5' })).toBe('full');
		expect(chatProfileFor({ baseUrl: base, model: 'google/gemini-2.0-flash-exp:free' })).toBe(
			'compact'
		);
		expect(chatProfileFor({ baseUrl: base, model: 'meta-llama/llama-3.3-70b-instruct' })).toBe(
			'compact'
		);
	});
	it('reads any other stored value as auto', () => {
		expect(toolListSetting('basic')).toBe('auto');
		expect(toolListSetting(undefined)).toBe('auto');
		expect(toolListSetting('full')).toBe('full');
	});
});

describe('chatTools', () => {
	it('full is the list itself, then the worked builds (AGEN-31: what_can_you_do {recipe} only)', () => {
		const list = chatTools(ALL, 'full');
		expect(list.slice(0, -1)).toEqual(ALL);
		expect(list.at(-1).function.name).toBe(HELP_TOOL);
		expect(Object.keys(list.at(-1).function.parameters.properties)).toEqual(['recipe']);
	});
	it('compact: the help tool takes a tool or a recipe', () => {
		const help = chatTools(ALL, 'compact').find((t) => t.function.name === HELP_TOOL);
		expect(Object.keys(help.function.parameters.properties)).toEqual(['tool', 'recipe']);
	});
	it('compact lists the everyday tools short, then the help tool', () => {
		const list = chatTools(ALL, 'compact');
		expect(names(list)).toEqual(['create_objects', 'list_scene', HELP_TOOL]);
		const create = list[0].function;
		expect(create.description.length).toBeLessThanOrEqual(200);
		// a nested field keeps its name and type and loses its text; a rare nested field is its bare kind
		expect(create.parameters.properties.objects.items.properties.name).toEqual({ type: 'string' });
		expect(create.parameters.properties.rig).toEqual({ type: 'object' });
		expect(JSON.stringify(list).length).toBeLessThan(JSON.stringify(ALL).length / 2);
	});
	it('lists generate_mesh when the assistant has it (the core prompt names it)', () => {
		const withMesh = [
			...ALL,
			tool('generate_mesh', 'Generate a mesh from a description.', { prompt: { type: 'string' } })
		];
		expect(names(chatTools(withMesh, 'compact'))).toEqual([
			'create_objects',
			'list_scene',
			'generate_mesh',
			HELP_TOOL
		]);
	});
	it('does not change the full list it was built from', () => {
		const before = JSON.stringify(ALL);
		chatTools(ALL, 'compact', ['water']);
		expect(JSON.stringify(ALL)).toBe(before);
	});
	it('a tool asked about is listed from then on, with its types', () => {
		const list = chatTools(ALL, 'compact', ['water', 'no_such_tool', 'list_scene']);
		expect(names(list)).toEqual(['create_objects', 'list_scene', HELP_TOOL, 'water']);
		expect(list[3].function.parameters.properties.level).toEqual({ type: 'number', minimum: 0 });
	});
});

describe('chatSystemPrompt', () => {
	it('compact names every tool the list leaves out, and the help call', () => {
		const text = chatSystemPrompt('CORE', ALL, 'compact');
		expect(text.startsWith('CORE\n')).toBe(true);
		for (const n of ['water', 'place_sound', 'create_hud']) expect(text).toContain(n);
		expect(text).toContain(HELP_TOOL + ' {"tool": "<name>"}');
		expect(text.split('More tools, not listed')[1]).not.toContain('create_objects');
	});
	it('full is the prompt as it is', () => {
		expect(chatSystemPrompt('WHOLE', ALL, 'full')).toBe('WHOLE');
	});
});

describe('chatHelp', () => {
	it('a name answers its text and fields and reveals it', () => {
		const { answer, reveal } = chatHelp(ALL, { tool: 'water' });
		expect(reveal).toBe('water');
		expect(answer.tool).toBe('water');
		expect(answer.help.length).toBeLessThanOrEqual(900);
		expect(answer.fields.properties.level.description).toContain('water level');
		expect(answer.note).toContain('call water');
	});
	it('a near spelling finds the tool; a listed tool is not revealed twice', () => {
		expect(chatHelp(ALL, { tool: 'placeSound' }).reveal).toBe('place_sound');
		expect(chatHelp(ALL, { name: 'functions.create_hud' }).reveal).toBe('create_hud');
		const listed = chatHelp(ALL, { tool: 'create_objects' });
		expect(listed.reveal).toBe(null);
		expect(listed.answer.fields.properties.rig.properties.bones).toBeTruthy();
	});
	it('a word answers the tools about it, without revealing', () => {
		const { answer, reveal } = chatHelp(ALL, { tool: 'score' });
		expect(reveal).toBe(null);
		expect(Object.keys(answer.tools)).toEqual(['create_hud']);
	});
	it('nothing found, or nothing asked, is an error that says what to do', () => {
		expect(chatHelp(ALL, { tool: 'zzzz' }).answer.error).toContain('More tools');
		const none = chatHelp(ALL, {});
		expect(none.answer.error).toContain(HELP_TOOL);
		expect(none.answer.tools).toEqual(['water', 'place_sound', 'create_hud']);
	});
});

describe('revealTool', () => {
	it('keeps the most recent, each once', () => {
		let r = /** @type {string[]} */ ([]);
		for (let i = 0; i < MAX_REVEALED + 2; i++) r = revealTool(r, 't' + i);
		expect(r.length).toBe(MAX_REVEALED);
		expect(r[0]).toBe('t2');
		expect(revealTool(r, 't3').at(-1)).toBe('t3');
		expect(revealTool(r, 't3').length).toBe(MAX_REVEALED);
	});
});

describe('withFields', () => {
	it('a failed call to an unlisted tool answers with its fields', () => {
		const out = withFields(ALL, compactNames(ALL), 'water', { error: 'level must be a number' });
		expect(out.error).toBe('level must be a number');
		expect(Object.keys(out.fields.properties)).toEqual(['level', 'objects']);
	});
	it('leaves a success, a listed tool and an unknown name alone', () => {
		const ok = { ok: true };
		expect(withFields(ALL, compactNames(ALL), 'water', ok)).toBe(ok);
		const err = { error: 'x' };
		expect(withFields(ALL, compactNames(ALL), 'create_objects', err)).toBe(err);
		expect(withFields(ALL, compactNames(ALL), 'nope', err)).toBe(err);
	});
});

describe('everyday tools that are looked up', () => {
	const WITH = [...ALL, tool('probe', 'Measure the scene.'), tool('check_shapes', 'Check shapes.')];
	it('probe and check_shapes are named, not listed, and one question lists them', () => {
		expect(names(chatTools(WITH, 'compact'))).not.toContain('probe');
		expect(names(chatTools(WITH, 'compact'))).not.toContain('check_shapes');
		expect(chatSystemPrompt('core', WITH, 'compact')).toMatch(/probe/);
		const help = chatHelp(WITH, { tool: 'probe' });
		expect(help.reveal).toBe('probe');
		expect(names(chatTools(WITH, 'compact', revealTool([], 'probe')))).toContain('probe');
	});
	it('a bare field keeps its note', () => {
		const made = tool('create_objects', 'Create objects.', {
			rig: {
				type: 'object',
				description: 'bones to pose the object with',
				properties: { bones: { type: 'array' } }
			}
		});
		const rig = chatTools([made], 'compact')[0].function.parameters.properties.rig;
		expect(rig).toEqual({ type: 'object', description: 'bones to pose the object with' });
	});
});
