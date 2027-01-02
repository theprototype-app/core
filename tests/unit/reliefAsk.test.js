// @ts-nocheck
import { describe, it, expect, vi } from 'vitest';
import { parseRelief, DEPTH_MAX } from '../../src/lib/relief/reliefActions.js';
import { PATTERN_NAMES } from '../../src/lib/relief/reliefPatterns.js';
import { listedTool } from '../../src/lib/agent/toolListing.js';
import catalog from '../../tools/agent/catalog.json';
import set_look from '../../src/lib/agent/catalog/set_look.js';

describe('params.relief, as an AI writes it', () => {
	it('takes a name, a record, true and false', () => {
		expect(parseRelief('bricks')).toMatchObject({ surface: 'bricks', errors: [] });
		expect(parseRelief({ from: 'normal', depth: 0.02, cut: true })).toMatchObject({ from: 'normal', opts: { depth: 0.02, cut: true }, errors: [] });
		expect(parseRelief(true)).toMatchObject({ opts: {}, errors: [] });
		for (const off of [false, null]) expect(parseRelief(off).off).toBe(true);
		expect(parseRelief({ surface: 'planks', tint: '#ff0000' }).opts.tint).toEqual([1, 0, 0]);
	});
	it('says what is wrong and changes nothing', () => {
		for (const bad of [5, [], { surface: 'lava' }, { surface: '__proto__' }, { from: 'ao' }, { surface: 'bricks', from: 'color' }, { depth: DEPTH_MAX + 1 }, { depth: '0.1' }, { depth: NaN }, { metres: 0 }, { tint: 'red' }, { cut: 1 }, { deep: 2 }])
			expect(parseRelief(bad).errors.length, JSON.stringify(bad)).toBeGreaterThan(0);
	});
	it('the tool text names every ready surface', () => {
		const text = set_look.actions.material.parameters.properties.params.description;
		for (const n of PATTERN_NAMES) expect(text).toContain(n);
	});
});

describe('what an agent reads about relief', () => {
	it('set_material stays under the list\'s cap, so none of its field texts is cut', () => {
		const t = catalog.tools.find((x) => x.name === 'set_material');
		const listed = listedTool({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } });
		expect(listed.function.parameters).toBe(t.inputSchema);
		for (const name of PATTERN_NAMES) expect(t.inputSchema.properties.params.description).toContain(name);
	});
});
