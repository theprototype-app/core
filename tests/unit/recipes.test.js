import { describe, it, expect } from 'vitest';
import { RECIPES, recipeAnswer } from '../../src/lib/ai/recipes.js';
import { describeNodeTypes } from '../../src/lib/ai/nodeTypesCore.js';
import { findNodeSpec } from '../../src/lib/nodeCatalog';

// 2.0-n3b step 3: six short recipes behind describe_node_types {recipe} (+ undo-extrude, edit-mesh-hints: a mesh repair)
const src = { vocabulary: [{ group: 'Logic', types: ['latch'] }], match: (/** @type {string} */ t) => t, doc: () => '' };
describe('2.0-n3b recipes', () => {
	it('nine, each with a name, a when and steps', () => {
		expect(RECIPES).toHaveLength(9);
		for (const r of RECIPES) expect(r.name && r.when && r.steps.length).toBeTruthy();
	});
	it('describe_node_types: no args names them; recipe "" lists them; a name gives steps; unknown says which exist', () => {
		expect(describeNodeTypes({}, /** @type {any} */ (src)).recipes).toContain('pause-key');
		expect(describeNodeTypes({ recipe: '' }, /** @type {any} */ (src)).recipes).toHaveLength(9);
		expect(describeNodeTypes({ recipe: 'Pickup' }, /** @type {any} */ (src)).steps.join(' ')).toMatch(/kit-pickups-collect/);
		expect(recipeAnswer('nope').error).toMatch(/pause-key/);
	});
	it('every node type a recipe names exists', () => {
		const types = new Set();
		for (const r of RECIPES) for (const step of r.steps.filter((s) => s.includes('create_flow_nodes'))) for (const m of step.matchAll(/= ([a-z][a-z0-9-]+)(?![\w/-]) ?\{?/g)) types.add(m[1]); // a library id (std/…) is not a built-in type: LIB-05's own test covers it
		const missing = [...types].filter((t) => !findNodeSpec(t));
		expect(missing).toEqual([]);
		expect(types.size).toBeGreaterThan(8);
	});
	it('edges stay in one graph: a step wiring a (scene) behaviour builds in the scene graph', () => {
		// the N3b gate caught remembered-state wiring On Click in the lantern's graph into a scene behaviour (refused)
		// agent-tool-gaps: a behaviour made ON an object ({target: "<x uuid>"}) is in that object's graph, so its wiring is too
		for (const r of RECIPES) {
			const home = r.steps.join(' ').match(/create_behaviour \w+ \{target: "(<[a-z ]+uuid>)"\}/)?.[1];
			for (const step of r.steps.filter((s) => s.includes('create_flow_nodes') && s.includes('<behaviour>.')))
				expect(step.startsWith('a behaviour made with no target') || !home ? step : step.replace(home, 'HOME'), r.name).toMatch(home && !step.startsWith('a behaviour made with no target') ? /create_flow_nodes HOME:/ : /create_flow_nodes scene\b/);
		}
	});
	it('agent-tool-gaps: touch-behaviour wires On Enter into the behaviour in the graph it lives in', () => {
		const steps = recipeAnswer('touch-behaviour').steps.join(' ');
		expect(steps).toMatch(/sensor: true/);
		expect(steps).toMatch(/create_flow_nodes <button uuid>: e = onenter \{who: "player"\}; e -> <behaviour>\.hit/);
	});
});
