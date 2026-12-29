// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { RECIPES, recipeAnswer, stepText, wantsRecipe } from '../../src/lib/ai/recipes.js';
import { describeNodeTypes } from '../../src/lib/ai/nodeTypesCore.js';
import { findNodeSpec } from '../../src/lib/nodeCatalog';
import { parseGraphText, unescapeLineBreaks } from '../../src/lib/graphText.js';
import { libraryCatalog } from '../../src/lib/nodes/library/libraryCatalog.js';
import { resolveCodeNode } from '../../src/lib/nodes/library/codeNodes.js';
import { toolEntry, FAMILIES } from '../../src/lib/agent/catalog/index.js';
import { readFileSync } from 'node:fs';

// AGEN-31 = DOCS-11: the recipes behind what_can_you_do {recipe}, written code first (a step is a tool call with the
// args to send) and library first. Nine: eight flow / code builds and undo-extrude (a mesh repair, edit-mesh-hints).
const calls = (r) => r.steps.filter((s) => typeof s !== 'string');
const flows = (r) => calls(r).filter((s) => s.call === 'create_flow_nodes');
/** a recipe's graph text as the tool reads it, its <placeholders> outside strings made ids */
const parse = (text) => {
	const lines = unescapeLineBreaks(text).text.split('\n').map((l) => l.replace(/<([a-z ]+)>(?=[.\s]|$)/g, (_, w) => 'ID-' + w.replace(/ /g, '-')));
	return parseGraphText(lines.join('\n'));
};
const src = { vocabulary: [{ group: 'Logic', types: ['latch'] }], match: (t) => t, doc: () => '' };

describe('recipes (what_can_you_do {recipe})', () => {
	it('thirteen, each with a name, a when and steps; a call step has a tool and args', () => {
		expect(RECIPES).toHaveLength(13);
		for (const r of RECIPES) {
			expect(r.name && r.when && r.steps.length, r.name).toBeTruthy();
			for (const s of calls(r)) expect(typeof s.call === 'string' && s.args && typeof s.args === 'object', r.name).toBe(true);
		}
	});
	it('the answer: no name lists them; a name gives steps and how to read them; unknown says which exist', () => {
		expect(recipeAnswer('').recipes).toHaveLength(13);
		expect(recipeAnswer(undefined).recipes.map((r) => r.name)).toContain('pause-key');
		const one = recipeAnswer('Pickup');
		expect(one.steps.map(stepText).join(' ')).toMatch(/kit-pickups-collect/);
		// gaps-tools-2: the kit needs no sensor, so the recipe asks for no set_physics (that needs the Physics tools switch)
		expect(one.steps.some((/** @type {any} */ st) => st?.call === 'set_physics')).toBe(false);
		expect(one.how).toMatch(/send its args as they are/);
		expect(recipeAnswer('nope').error).toMatch(/pause-key/);
		expect([wantsRecipe({ recipe: '' }), wantsRecipe({ recipe: true }), wantsRecipe({ recipe: 'x' }), wantsRecipe({}), wantsRecipe({ recipe: null }), wantsRecipe({ tool: 'rig' })]).toEqual([true, true, true, false, false, false]);
	});
	it('AGEN-31: describe_node_types no longer answers them, and says where they are', () => {
		expect(describeNodeTypes({}, src).recipes).toBeUndefined();
		expect(describeNodeTypes({ recipe: 'pickup' }, src).error).toMatch(/what_can_you_do \{recipe: "pickup"\}/);
		expect(describeNodeTypes({ recipe: true }, src).error).toMatch(/what_can_you_do \{recipe: ""\}/);
	});
	it('code first: every call names a real tool and only fields that tool has', () => {
		const family = (name) => FAMILIES.find((f) => f.family === name);
		for (const r of RECIPES)
			for (const s of calls(r)) {
				const entry = toolEntry(s.call);
				expect(entry || family(s.call), r.name + ': ' + s.call).toBeTruthy();
				if (!entry) continue;
				const fields = Object.keys(entry.parameters?.properties ?? {});
				for (const k of Object.keys(s.args)) expect(fields, r.name + ': ' + s.call + '.' + k).toContain(k);
				for (const k of entry.parameters?.required ?? []) expect(Object.keys(s.args), r.name + ': ' + s.call + ' needs ' + k).toContain(k);
			}
	});
	it('NODE-08: a flow step is graph text (no nodes / edges arrays), and the text reads', () => {
		let n = 0;
		for (const r of RECIPES)
			for (const s of flows(r)) {
				expect(Object.keys(s.args).sort(), r.name).toEqual(['graph', 'text']);
				const { errors, graphs, order } = parse(s.args.text);
				expect(errors, r.name + ': ' + s.args.text).toEqual([]);
				expect(order.length, r.name).toBe(1);
				n += graphs[order[0]].nodes.length;
			}
		expect(n).toBeGreaterThan(40);
	});
	it('every node type a recipe names exists: a built-in type, or a library node the app ships', () => {
		const cat = libraryCatalog();
		const builtIn = new Set();
		const library = new Set();
		// a recipe of a module's node (parametric-part) names a type the module registers, not core
		for (const r of RECIPES.filter((x) => !x.module))
			for (const s of flows(r)) {
				const { graphs, order } = parse(s.args.text);
				const g = graphs[order[0]];
				const byId = new Map(g.nodes.map((n) => [n.id, n]));
				for (const node of g.nodes) {
					const lib = cat.find((m) => m.lib === node.type);
					if (lib) {
						library.add(node.type);
						for (const k of Object.keys(node.data?.params ?? {})) expect(Object.keys(lib.params), r.name + ': ' + node.type + ' param ' + k).toContain(k);
						for (const k of Object.keys(node.data?.values ?? {})) expect(lib.inputs.map((x) => x.id), r.name + ': ' + node.type + ' value ' + k).toContain(k);
						expect(Object.keys(node.data ?? {}).filter((k) => !['params', 'values', 'label'].includes(k)), r.name + ': ' + node.type).toEqual([]);
					} else {
						expect(findNodeSpec(node.type), r.name + ': ' + node.type).toBeTruthy();
						builtIn.add(node.type);
					}
				}
				// a wire into or out of a library node names one of its sockets
				for (const e of g.edges) {
					const from = cat.find((m) => m.lib === byId.get(e.source)?.type);
					const to = cat.find((m) => m.lib === byId.get(e.target)?.type);
					if (from) expect(from.outputs.map((x) => x.id), r.name + ': ' + e.source + '.' + e.sourceHandle).toContain(e.sourceHandle);
					if (to) expect(to.inputs.map((x) => x.id), r.name + ': ' + e.target + '.' + e.targetHandle).toContain(e.targetHandle);
				}
			}
		expect(builtIn.size).toBeGreaterThan(8);
		// library first: the shared game nodes and a value node are in the recipes
		for (const id of ['std/pickup', 'std/tally', 'std/timer', 'std/maprange', 'std/math']) expect([...library], id).toContain(id);
		// none of the six old type names is taught
		for (const t of ['math', 'compare', 'gate', 'select', 'maprange', 'random']) expect([...builtIn]).not.toContain(t);
	});
	it('a behaviour step is real code: it evaluates, and the wires that follow name its inputs and outputs', () => {
		let n = 0;
		for (const r of RECIPES) {
			const made = calls(r).filter((s) => s.call === 'create_behaviour');
			for (const s of made) {
				expect(s.args.source, r.name).toMatch(/^export default behaviour\(\{/);
				const def = new Function('behaviour', 'return ' + s.args.source.replace(/^export default /, ''))((d) => d);
				expect(def.name).toBe(s.args.name);
				for (const i of def.inputs) expect(typeof def.on[i], r.name + ': on.' + i).toBe('function');
				n++;
			}
			if (made.length !== 1) continue;
			const def = new Function('behaviour', 'return ' + made[0].args.source.replace(/^export default /, ''))((d) => d);
			for (const s of flows(r)) {
				for (const m of s.args.text.matchAll(/-> <behaviour>\.(\w+)/g)) expect(def.inputs, r.name).toContain(m[1]);
				for (const m of s.args.text.matchAll(/^<behaviour>\.(\w+) ->/gm)) expect(def.outputs, r.name).toContain(m[1]);
			}
		}
		expect(n).toBe(4);
	});
	it('edges stay in one graph: a step wiring a behaviour builds in the graph the behaviour is in', () => {
		// the N3b gate caught remembered-state wiring On Click in the lantern's graph into a scene behaviour (refused)
		// agent-tool-gaps: a behaviour made ON an object (target) is in that object's graph, so its wiring is too
		for (const r of RECIPES) {
			const home = calls(r).find((s) => s.call === 'create_behaviour')?.args.target ?? 'scene';
			for (const s of flows(r).filter((x) => x.args.text.includes('<behaviour>.')))
				expect(s.args.graph, r.name).toBe(/^INSTEAD of the step before, when the behaviour was made with no target/.test(s.note ?? '') ? 'scene' : home);
		}
	});
	it('agent-tool-gaps: touch-behaviour wires On Enter into the behaviour in the graph it lives in', () => {
		const steps = recipeAnswer('touch-behaviour').steps;
		expect(steps.some((s) => s.call === 'set_physics' && s.args.updates[0].sensor === true)).toBe(true);
		const wire = steps.find((s) => s.call === 'create_flow_nodes' && s.args.graph === '<button uuid>');
		expect(wire.args.text).toBe('e = onenter {who: "player"}\ne -> <behaviour>.hit');
	});
	it('the own-node step of library-value is one node({...}) module the app reads', () => {
		const own = recipeAnswer('library-value').steps.at(-1);
		const { graphs, order, errors } = parse(own.args.text);
		expect(errors).toEqual([]);
		const node = graphs[order[0]].nodes[0];
		expect(node.type).toBe('script');
		const read = resolveCodeNode(node.data);
		expect(read.ok, read.reason).toBe(true);
		// counterfactual: a module with a broken body is refused by the same reader
		expect(resolveCodeNode({ code: node.data.code.replace('eval(inputs)', 'eval(inputs') }).ok).toBe(false);
		expect(JSON.stringify(read)).toMatch(/"out"/);
	});
	it('the control set replays the same builds: every flow text of a control is graph text, none sends arrays', () => {
		const controls = JSON.parse(readFileSync(new URL('../../tools/agent/eval/controls-recipes.json', import.meta.url), 'utf8'));
		for (const [task, steps] of Object.entries(controls)) {
			if (!Array.isArray(steps)) continue;
			for (const s of steps.filter((x) => x.tool === 'create_flow_nodes')) expect(Object.keys(s.args).sort(), task).toEqual(['graph', 'text']);
			expect(JSON.stringify(steps), task).not.toMatch(/describe_node_types[^}]*recipe/);
		}
	});
});
