// agent-tool-gaps: holes the tool-map tier 2 sequences found in the AI tools (toolmap-sequences, 7 Dec).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { physicsFieldsRefusal } from '../../src/lib/ai/shapeBatchCore.js';

describe('(1) update_objects refuses physics fields by name', () => {
	it('nested physics: {...} is named and points to set_physics', () => {
		const why = physicsFieldsRefusal({ uuid: 'u', physics: { mass: 3 } });
		expect(why).toMatch(/^physics: not applied/);
		expect(why).toContain('set_physics');
	});
	it('dotted "physics.mass" and bare mass / friction are named', () => {
		expect(physicsFieldsRefusal({ uuid: 'u', 'physics.mass': 3 })).toMatch(/^physics\.mass:/);
		expect(physicsFieldsRefusal({ uuid: 'u', mass: 3, friction: 0.2, color: '#fff' })).toMatch(/^mass, friction:/);
		expect(physicsFieldsRefusal({ uuid: 'u', mode: 'dynamic' })).toMatch(/^mode:/);
	});
	it('ordinary update rows and set {"physics.mass"} are untouched', () => {
		expect(physicsFieldsRefusal({ uuid: 'u', position: [0, 1, 0], color: '#f00', set: { 'physics.mass': 2 } })).toBeNull();
		expect(physicsFieldsRefusal({ uuid: 'u', array: { mode: 'grid' } })).toBeNull();
	});
	it('updateOne puts the refusal into the row errors (ok:false), not a silent ok', () => {
		const src = readFileSync(new URL('../../src/lib/ai/tools.js', import.meta.url), 'utf8');
		const body = src.slice(src.indexOf('async function updateOne(spec)'), src.indexOf('const TOOL_NAMES = ['));
		expect(body).toMatch(/const physicsWhy = physicsFieldsRefusal\(spec\);\s*if \(physicsWhy\) errors\.push\(physicsWhy\);/);
	});
});
