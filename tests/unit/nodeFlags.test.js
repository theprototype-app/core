// NODE-20: the type lists the runtime and the tools kept by hand are flags on the definitions (`flags`), and
// the sets are generated. This pins the members each list had when it moved: a node joins a set by its
// definition AND here.
import { describe, test, expect } from 'vitest';
import { coreTypesFlagged, coreNodeTypes, coreRegistryErrors, coreCatalogGroups } from '../../src/lib/nodes/index.js';
import { registryErrors, NODE_FLAGS, HALVES } from '../../src/lib/nodes/registry.js';
import { DIRECT_TARGET_TYPES } from '../../src/lib/flowRuntime.js';
import { readFileSync } from 'node:fs';
import { CODE_NODE_TYPES } from '../../src/lib/graphContract.js';
import { CODE_NODE_TYPES as ASSET_CODE_NODE_TYPES } from '../../src/lib/scriptAssets.js';
import { FOLD_MATH, FOLD_GATE } from '../../src/lib/variadicNodes.js';

/** flag -> the hand-kept list as it read before the move */
const PINNED = {
	constraintEffect: ['constraintweight', 'constrainttarget', 'jointtarget'],
	poseFree: ['setcolor', 'setuniform', 'constraintweight', 'constrainttarget', 'walkonlegs', 'deviceparam', 'notetrigger', 'rotor', 'turntable', 'lightswitch', 'lightintensity', 'lightflicker', 'lightcycle', 'windsway', 'windzone', 'mistbank', 'lightbeam', 'holdcloth', 'ropelength', 'waterflow', 'wetness', 'wetzone', 'reliefdepth', 'highlight', 'jointtarget'],
	directTarget: ['charcontroller', 'setcolor', 'visibility', 'spin', 'tearcloth', 'break', 'oscillate', 'moveto', 'rotateto', 'scaleto', 'lightswitch', 'lightintensity', 'lightflicker', 'lightcycle', 'windsway', 'windzone', 'mistbank', 'lightbeam', 'holdcloth', 'ropelength', 'waterflow', 'wetness', 'wetzone', 'reliefdepth', 'ambientanimal', 'grabbable', 'highlight', 'pressbutton', 'sitspot', 'particle', 'sound'],
	tween: ['moveto', 'rotateto', 'scaleto'],
	toggleTween: ['moveto', 'rotateto', 'scaleto', 'lightswitch'],
	needsPhysics: ['mass', 'bounciness', 'friction', 'angularvelocity', 'motor', 'collider', 'onimpact', 'onenter', 'onexit', 'velocity'],
	ownCode: ['script', 'behaviour']
};
const sorted = (/** @type {Iterable<string>} */ list) => [...list].sort();

describe('NODE-20: type sets from the definitions', () => {
	test('every flag has its pinned members, and every pinned flag exists', () => {
		expect(sorted(Object.keys(PINNED))).toEqual(sorted(NODE_FLAGS));
		for (const flag of NODE_FLAGS) expect(sorted(coreTypesFlagged(flag)), flag).toEqual(sorted(PINNED[flag]));
		expect(coreRegistryErrors()).toEqual([]);
	});

	test('a generated set is in palette order', () => {
		const order = coreNodeTypes();
		for (const flag of NODE_FLAGS) {
			const got = coreTypesFlagged(flag);
			expect(got, flag).toEqual(order.filter((type) => got.includes(type)));
		}
	});

	test('the readers hold the generated sets', () => {
		expect(sorted(DIRECT_TARGET_TYPES)).toEqual(sorted(PINNED.directTarget));
		// ai/flowTools.js needs the app (stores) to load: its two sets are read from its source
		const tools = readFileSync(new URL('../../src/lib/ai/flowTools.js', import.meta.url), 'utf8');
		expect(tools).toContain("export const PHYSICS_NODE_TYPES = coreTypesFlagged('needsPhysics');");
		expect(tools).toContain("const DIRECT_TARGET_TOOL_TYPES = new Set(coreTypesFlagged('directTarget'));");
		// graphContract is a leaf under the code panel and the guest preload: it keeps its literal, held to the flag
		expect(sorted(CODE_NODE_TYPES)).toEqual(sorted(coreTypesFlagged('ownCode')));
		expect(ASSET_CODE_NODE_TYPES).toBe(CODE_NODE_TYPES);
	});

	test('the fold ops (op lists of math and gate, owned by variadicNodes) are as they were', () => {
		expect([...FOLD_MATH]).toEqual(['add', 'sub', 'mul', 'div', 'min', 'max']);
		expect([...FOLD_GATE]).toEqual(['and', 'or', 'xor']);
	});

	test('flags are a half: no palette spec carries them', () => {
		expect(HALVES).toContain('flags');
		for (const group of coreCatalogGroups) for (const item of group.items) expect('flags' in item, item.type).toBe(false);
	});

	test('the check names an unknown flag, a repeated flag and a non-array', () => {
		const def = { type: 'x', label: 'X', defaults: {}, sockets: { out: 'number' }, card: 'BinaryNode', eval: () => 0 };
		const errs = (/** @type {any} */ flags) => registryErrors([{ group: 'G', nodes: [/** @type {any} */ ({ ...def, flags })] }]).join();
		expect(errs(['tween'])).toBe('');
		expect(errs(['tweeen'])).toMatch(/is not one of NODE_FLAGS/);
		expect(errs(['tween', 'tween'])).toMatch(/given twice/);
		expect(errs('tween')).toMatch(/flags is not an array/);
	});
});
