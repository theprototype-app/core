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

import { nameTarget, namedObjectsOf, crossGraphEdgeText } from '../../src/lib/ai/flowEditCore.js';
import { recipeAnswer } from '../../src/lib/ai/recipes.js';

describe('(2) create_flow_nodes names the fix', () => {
	const all = [{ uuid: 'U-1', name: 'button' }, { uuid: 'a', name: 'crate' }, { uuid: 'b', name: 'Crate' }, { uuid: 'c', name: 'box called button' }];
	it('a unique object name resolves to its uuid (exact case first, then any case)', () => {
		expect(nameTarget('button', all)).toEqual({ uuid: 'U-1' });
		expect(nameTarget('  BUTTON ', all)).toEqual({ uuid: 'U-1' });
		expect(nameTarget('crate', all)).toEqual({ uuid: 'a' });
		expect(nameTarget('Crate', all)).toEqual({ uuid: 'b' });
	});
	it('an ambiguous name answers up to 5 candidates with uuids', () => {
		const many = Array.from({ length: 8 }, (_, i) => ({ uuid: 'u' + i, name: 'rock' }));
		const r = /** @type {any} */ (nameTarget('ROCK', many));
		expect(r.error).toMatch(/8 objects have that name/);
		expect(r.error.match(/u\d/g)).toHaveLength(5);
	});
	it('no match answers candidate names and uuids, else the first objects', () => {
		expect(/** @type {any} */ (nameTarget('butt', all)).error).toMatch(/Objects like that: "button" U-1; "box called button" c/);
		const none = /** @type {any} */ (nameTarget('nope', all)).error;
		expect(none).toMatch(/^unknown graph "nope" — pass "scene", an object name or an existing object uuid\. Objects: "button" U-1/);
		expect(/** @type {any} */ (nameTarget('x', [])).error).toMatch(/none in the scene/);
	});
	it('namedObjectsOf skips the group and unnamed objects', () => {
		const objs = [{ uuid: 'g', name: 'G' }, { uuid: 'n', name: '' }, { uuid: 'k', name: 'k' }];
		const group = { traverse: (/** @type {any} */ f) => { f(group); objs.slice(1).forEach(f); } };
		expect(namedObjectsOf(group)).toEqual([{ uuid: 'k', name: 'k' }]);
	});
	it('a cross-graph edge names the graph holding the other end and both fixes', () => {
		const t = crossGraphEdgeText('e', 'B1.hit', 'scene', { id: 'B1', graph: 'U-1', owner: 'button' });
		expect(t).toContain('"B1" is in the flow of "button" (graph "U-1")');
		expect(t).toContain('Put the trigger in graph "U-1"');
		expect(t).toContain('or the behaviour on the object');
		expect(t).toContain('describe_node_types {recipe: "touch-behaviour"}');
		expect(recipeAnswer('touch-behaviour').steps.length).toBeGreaterThan(2);
	});
	it('flowTools uses the name lookup and the cross-graph text (red without the wiring)', () => {
		const src = readFileSync(new URL('../../src/lib/ai/flowTools.js', import.meta.url), 'utf8');
		expect(src).toContain('nameTarget(id, namedObjectsOf(get(objectsGroup)))');
		expect(src).toMatch(/crossGraphEdgeText\(e\?\.from, e\?\.to, graphId, \{ id: otherId, graph: otherGraph/);
	});
});
