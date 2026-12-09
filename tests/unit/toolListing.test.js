import { describe, it, expect } from 'vitest';
import { listedTool, listedTools, helpPointer, TOOL_CAP } from '../../src/lib/agent/toolListing.js';
import { TOOL_BRIEF } from '../../src/lib/agent/toolBriefs.js';

// 2.0 AGEN-03: the listed form of a tool. The real tools are held to the cap by the agent package's catalog test
// (tools/agent/test/catalog.test.mjs reads the generated catalog); here the rules, on made-up tools.

const enc = new TextEncoder();
const weight = (/** @type {any} */ t) => enc.encode(JSON.stringify({ name: t.function.name, description: t.function.description, inputSchema: t.function.parameters })).length;
const tool = (/** @type {string} */ name, /** @type {string} */ description, /** @type {any} */ properties = {}, /** @type {string[]} */ required = []) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } });
const words = (/** @type {number} */ n) => 'A field text that says a good deal about what the value is for. '.repeat(n).trim();

describe('listedTool', () => {
	it('a small tool with no brief is listed as it is (the same object)', () => {
		const t = tool('tiny', 'Does one thing.', { a: { type: 'number', description: 'how many' } });
		expect(listedTool(t, {})).toBe(t);
	});

	it('a briefed tool lists the brief, then the call that answers the full text; the schema is untouched when it fits', () => {
		const t = tool('paint', 'Paint an object. ' + words(30), { uuid: { type: 'string', description: 'which object' } }, ['uuid']);
		const l = listedTool(t, { paint: 'Paint an object: one colour per call.' });
		expect(l.function.description).toBe('Paint an object: one colour per call. ' + helpPointer('paint'));
		expect(l.function.parameters).toBe(t.function.parameters);
		expect(t.function.description.startsWith('Paint an object. A field text')).toBe(true); // the tool itself is not changed
	});

	it('consent sentences of the full text are listed word for word, once', () => {
		const consent = 'The first time the person is asked (needsConfirm, then call again with confirmId).';
		const t = tool('wipe', 'Wipe the scene. ' + words(20) + ' ' + consent);
		const l = listedTool(t, { wipe: 'Wipe the scene.' });
		expect(l.function.description).toContain(consent);
		const again = listedTool(tool('wipe', 'Wipe the scene. ' + consent), { wipe: 'Wipe the scene. ' + consent });
		expect(again.function.description.split(consent).length).toBe(2);
	});

	it('a brief that names its own help call (with an action) gets no second pointer', () => {
		const brief = 'Show something. One action: what_can_you_do {"tool": "show", "action": "camera"}.';
		const l = listedTool(tool('show', 'Show something. ' + words(30)), { show: brief });
		expect(l.function.description).toBe(brief);
	});

	it('a heavy tool comes under the cap: field texts shorten, every field name, enum and required stays', () => {
		/** @type {Record<string, any>} */
		const properties = {};
		for (let i = 0; i < 30; i++) properties['field' + i] = { type: 'string', description: words(6), enum: ['a', 'b'] };
		properties.items = { type: 'array', description: words(6), items: { type: 'object', properties: Object.fromEntries(Array.from({ length: 30 }, (_, i) => ['inner' + i, { type: 'number', description: words(4) }])) } };
		const t = tool('heavy', 'Does a great deal. ' + words(40), properties, ['field0']);
		expect(weight(t)).toBeGreaterThan(TOOL_CAP * 2);
		const l = listedTool(t, { heavy: 'Does a great deal.' });
		expect(weight(l)).toBeLessThanOrEqual(TOOL_CAP);
		expect(Object.keys(l.function.parameters.properties)).toEqual(Object.keys(properties));
		expect(l.function.parameters.required).toEqual(['field0']);
		expect(l.function.parameters.properties.field3.enum).toEqual(['a', 'b']);
		expect(Object.keys(l.function.parameters.properties.items.items.properties).length).toBe(30);
		expect(l.function.description.endsWith(helpPointer('heavy'))).toBe(true);
		expect(t.function.parameters.properties.field0.description).toBe(words(6)); // the full schema is not changed
	});

	it('a heavy tool with no brief keeps its own text and still says where the rest is', () => {
		/** @type {Record<string, any>} */
		const properties = {};
		for (let i = 0; i < 40; i++) properties['f' + i] = { type: 'string', description: words(5) };
		const t = tool('wide', 'Has many fields.', properties);
		const l = listedTool(t, {});
		expect(weight(l)).toBeLessThanOrEqual(TOOL_CAP);
		expect(l.function.description).toBe('Has many fields. ' + helpPointer('wide'));
	});

	it('anything that is not a tool comes back as it is', () => {
		expect(listedTool(null)).toBe(null);
		expect(listedTools(/** @type {any} */ (undefined))).toEqual([]);
	});
});

describe('TOOL_BRIEF', () => {
	it('every brief is a short text: under 1,800 bytes, no long dash', () => {
		for (const [name, text] of Object.entries(TOOL_BRIEF)) {
			expect(enc.encode(text).length, name).toBeLessThan(1800);
			expect(text.includes(String.fromCharCode(0x2014)), name).toBe(false);
		}
	});
});
