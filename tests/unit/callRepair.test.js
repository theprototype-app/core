// AGEN-06: one import-free module reads a nearly-right call for the app and the agent package.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { nameKey, distance, nearestTool, coerceArgs } from '../../tools/agent/src/callRepair.js';
import * as profile from '../../tools/agent/src/toolProfile.js';

const read = (/** @type {string} */ p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
const NAMES = ['create_objects', 'create_lathe', 'search_assets', 'set_material', 'describe_node_types'];

describe('callRepair (AGEN-06)', () => {
	it('nameKey: prefix, camelCase, case and separators give the listed form', () => {
		expect(nameKey('functions.createLathe')).toBe('create_lathe');
		expect(nameKey('tool:Search-Assets')).toBe('search_assets');
		expect(nameKey(' Create Objects ')).toBe('create_objects');
		expect(nameKey('create_objects')).toBe('create_objects');
		expect(nameKey(null)).toBe('');
	});
	it('distance is the edit distance', () => {
		expect(distance('abc', 'abc')).toBe(0);
		expect(distance('', 'abc')).toBe(3);
		expect(distance('kitten', 'sitting')).toBe(3);
		expect(distance('Lamp', 'Lamb')).toBe(1);
	});
	it('nearestTool: a plural, a near spelling, nothing close', () => {
		expect(nearestTool('create_object', NAMES)).toBe('create_objects');
		expect(nearestTool('set_materal', NAMES)).toBe('set_material');
		expect(nearestTool('where_are_users', NAMES)).toBe(null);
	});
	it('coerceArgs reads a list sent as its JSON string and leaves a string field alone', () => {
		const schema = { type: 'object', properties: { name: { type: 'string' }, points: { type: 'array', items: { type: 'array' } }, kinds: { type: 'array', items: { type: 'string' } } } };
		const r = coerceArgs({ name: '[1,2]', points: '[[0,0,0],[1,0,0]]', kinds: 'model' }, schema);
		expect(r.args).toEqual({ name: '[1,2]', points: [[0, 0, 0], [1, 0, 0]], kinds: ['model'] });
		expect(r.fixed.sort()).toEqual(['kinds', 'points']);
	});
	it('there is ONE copy: the package profile re-exports it, the app and the object reference import it', () => {
		expect(profile.nearestTool).toBe(nearestTool);
		expect(profile.coerceArgs).toBe(coerceArgs);
		expect(read('tools/agent/src/callRepair.js')).not.toMatch(/^import /m);
		for (const p of ['tools/agent/src/toolProfile.js', 'src/lib/ai/objectRef.js']) expect(read(p)).not.toMatch(/function distance\(/);
		expect(read('src/lib/ai/tools.js')).toMatch(/const snake = nameKey\(original\)/);
		expect(read('src/lib/ai/objectRef.js')).toMatch(/import \{ distance \} from '..\/..\/..\/tools\/agent\/src\/callRepair\.js'/);
	});
	it('a remote caller still gets exact names only: the connector path does not import the repair module', () => {
		for (const p of ['src/lib/connector/dispatcher.js', 'src/lib/connector/argsSchema.js', 'src/lib/connector/protocol.js']) expect(read(p)).not.toMatch(/callRepair/);
	});
});
