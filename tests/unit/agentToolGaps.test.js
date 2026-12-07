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

import { graphNameRefusal, crossGraphEdgeText } from '../../src/lib/ai/flowEditCore.js';
import { recipeAnswer } from '../../src/lib/ai/recipes.js';

describe('(2) create_flow_nodes names the fix', () => {
	it('a name given as the graph answers the uuid to pass', () => {
		expect(graphNameRefusal('button', [{ uuid: 'U-1', name: 'button' }])).toMatch(/is the object's name: pass its uuid, graph: "U-1"/);
		expect(graphNameRefusal('crate', [{ uuid: 'a', name: 'crate' }, { uuid: 'b', name: 'Crate' }])).toMatch(/2 objects have that name \(a, b\)/);
		expect(graphNameRefusal('nope', [])).toMatch(/^unknown graph "nope"/);
	});
	it('a cross-graph edge names the graph holding the other end and both fixes', () => {
		const t = crossGraphEdgeText('e', 'B1.hit', 'scene', { id: 'B1', graph: 'U-1', owner: 'button' });
		expect(t).toContain('"B1" is in the flow of "button" (graph "U-1")');
		expect(t).toContain('Put the trigger in graph "U-1"');
		expect(t).toContain('or the behaviour on the object');
		expect(t).toContain('describe_node_types {recipe: "touch-behaviour"}');
		expect(recipeAnswer('touch-behaviour').steps.length).toBeGreaterThan(2);
	});
	it('flowTools uses both (red without the wiring)', () => {
		const src = readFileSync(new URL('../../src/lib/ai/flowTools.js', import.meta.url), 'utf8');
		expect(src).toContain('return { error: graphNameRefusal(args?.graph, objectsNamed(args?.graph)) };');
		expect(src).toMatch(/crossGraphEdgeText\(e\?\.from, e\?\.to, graphId, \{ id: otherId, graph: otherGraph/);
	});
});
