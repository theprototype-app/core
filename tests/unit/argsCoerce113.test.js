import { describe, it, expect } from 'vitest';
import { validateArgs, coerceArgs } from '../../src/lib/connector/argsSchema.js';
import { PERSON_AI_TOOLS } from '../../src/lib/ai/personTools.js';

// 113 row 1 (owner, 4 Dec): a call built by voice reads a number or a switch as a string. EVERY tool, in one place
// (argsSchema.js, the check every relayed call passes): an unambiguous number string ("20", "20.5") and "true" / "false"
// are read as meant and named in coerced; "yes", "1" / "0" for a switch and "20px" stay errors that name the form.

const filesSchema = PERSON_AI_TOOLS.find((t) => t.function.name === 'files').function.parameters;
const listScene = { type: 'object', properties: { brief: { type: 'boolean' }, limit: { type: 'integer' }, name: { type: 'string' } } };

describe('113 coercion: the owner\'s two calls', () => {
	it('files read {from: "20"} runs as from: 20, and says so', () => {
		const r = /** @type {any} */ (validateArgs(filesSchema, { action: 'read', path: 'Notes/agent-chat.md', from: '20' }));
		expect(r.ok).toBe(true);
		expect(r.args).toEqual({ action: 'read', path: 'Notes/agent-chat.md', from: 20 });
		expect(r.coerced).toEqual(['from: "20" -> 20']);
	});
	it('list_scene {brief: "true"} runs as brief: true; "false" is false (never a truthy string)', () => {
		expect(validateArgs(listScene, { brief: 'true' })).toMatchObject({ ok: true, args: { brief: true }, coerced: ['brief: "true" -> true'] });
		expect(validateArgs(listScene, { brief: 'false' })).toMatchObject({ ok: true, args: { brief: false } });
	});
});

describe('113 coercion: what is read and what stays an error', () => {
	it('reads "20.5", "-3", nested numbers (lines ["11", "11"]) and integers', () => {
		expect(validateArgs(filesSchema, { action: 'write', path: 'a.md', text: 'x', lines: ['11', '11'] })).toMatchObject({ ok: true, args: { lines: [11, 11] } });
		expect(coerceArgs({ type: 'number' }, '20.5').value).toBe(20.5);
		expect(coerceArgs({ type: 'number' }, '-3').value).toBe(-3);
		expect(validateArgs(listScene, { limit: '7' })).toMatchObject({ ok: true, args: { limit: 7 } });
	});
	it('a call with nothing to read differently answers no coerced list and the same args', () => {
		const args = { action: 'read', path: 'a.md', from: 3 };
		const r = validateArgs(filesSchema, args);
		expect(r).toEqual({ ok: true, args, coerced: [] });
	});
	it('a string where a string is allowed is never changed ("20" as a name, an anyOf with a string)', () => {
		expect(validateArgs(listScene, { name: '20' })).toMatchObject({ ok: true, args: { name: '20' }, coerced: [] });
		const either = { type: 'object', properties: { to: { anyOf: [{ type: 'string', enum: ['dock', 'left'] }, { type: 'number' }] } } };
		expect(validateArgs(either, { to: 'dock' })).toMatchObject({ ok: true, coerced: [] });
		expect(validateArgs(either, { to: '12' })).toMatchObject({ ok: true, args: { to: 12 }, coerced: ['to: "12" -> 12'] });
		const untyped = { type: 'object', properties: { value: { description: 'anything' } } };
		expect(validateArgs(untyped, { value: 'true' })).toMatchObject({ ok: true, args: { value: 'true' }, coerced: [] });
	});
	it('"20px", "1e3", " 20", "0x10" and "" stay errors that say to write the number alone', () => {
		for (const v of ['20px', '1e3', ' 20', '0x10', '', 'NaN', 'Infinity', '20.']) {
			const r = validateArgs(filesSchema, { action: 'read', path: 'a.md', from: v });
			expect(r.ok, v).toBe(false);
			expect(r.ok ? '' : r.problems.join(' '), v).toMatch(/args\.from: expected number, got string .*write the number alone, e\.g\. 20/);
		}
	});
	it('"yes", "1", "0", "TRUE" for a switch stay errors that say true or false', () => {
		for (const v of ['yes', '1', '0', 'TRUE', 'on']) {
			const r = validateArgs(listScene, { brief: v });
			expect(r.ok, v).toBe(false);
			expect(r.ok ? '' : r.problems.join(' '), v).toMatch(/args\.brief: expected boolean, got string .*write true or false, without quotes/);
		}
	});
	it('an integer field takes "7" but not "7.5" (the error names the form)', () => {
		const r = validateArgs(listScene, { limit: '7.5' });
		expect(r.ok).toBe(false);
		expect(r.ok ? '' : r.problems[0]).toMatch(/expected integer, got string/);
	});
	it('the caller\'s args object is never changed in place', () => {
		const args = { action: 'read', path: 'a.md', from: '20' };
		validateArgs(filesSchema, args);
		expect(args.from).toBe('20');
	});
	it('a deep object (additionalProperties schema) and array items are read too', () => {
		const s = { type: 'object', properties: { moves: { type: 'array', items: { type: 'object', properties: { ratio: { type: 'number' }, close: { type: 'boolean' } } } } } };
		const r = validateArgs(s, { moves: [{ ratio: '0.5' }, { close: 'true' }] });
		expect(r).toMatchObject({ ok: true, args: { moves: [{ ratio: 0.5 }, { close: true }] }, coerced: ['moves[0].ratio: "0.5" -> 0.5', 'moves[1].close: "true" -> true'] });
	});
});
