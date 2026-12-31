// NODE-06: a custom node is a code node that holds its own node({...}) text. The definition list is
// only the palette's "Custom" entries a module ships (a provides.nodes row whose `run` is text): session-only, never saved, never sent.
// Counterfactual: put `nodeDefs` back into a save path or a `nodedef` message back on the wire and a row is red.
import { describe, test, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { get } from 'svelte/store';
import { customNodeDefs } from '../../src/stores/flowStore.js';
import * as customNodes from '../../src/lib/customNodes.js';
import { customModuleText, customModuleParts } from '../../src/lib/nodes/library/convertStep.js';

const src = (/** @type {string} */ f) => readFileSync(new URL('../../src/lib/' + f, import.meta.url), 'utf8');
const def = (/** @type {any} */ over = {}) => ({ id: 'mod-kit-wobble', name: 'Wobble', params: [{ key: 'speed', kind: 'range', min: 1, max: 10, step: 0.1 }], code: 'object.position.y = base.position.y + Math.sin(time * data.speed);\n', ...over });

beforeEach(() => customNodeDefs.set([]));

describe('the palette list of custom node definitions', () => {
	test('apply adds or replaces by id, delete removes, find reads', () => {
		customNodes.applyNodeDef(def());
		customNodes.applyNodeDef(def({ name: 'Wobble 2' }));
		customNodes.applyNodeDef(def({ id: 'mod-kit-spin' }));
		expect(get(customNodeDefs).map((d) => d.id + ':' + d.name)).toEqual(['mod-kit-wobble:Wobble 2', 'mod-kit-spin:Wobble']);
		expect(customNodes.findNodeDef('mod-kit-spin')?.id).toBe('mod-kit-spin');
		customNodes.applyNodeDefDelete('mod-kit-wobble');
		expect(customNodes.findNodeDef('mod-kit-wobble')).toBe(null);
	});
	test('the module is the three list functions and nothing that saves or sends', () => {
		expect(Object.keys(customNodes).sort()).toEqual(['applyNodeDef', 'applyNodeDefDelete', 'findNodeDef']);
		expect(src('customNodes.js')).not.toMatch(/peers|\.send\(/);
	});
	test('no save path writes or restores nodeDefs', () => {
		for (const f of ['autosave.js', 'restoreApply.js', 'sessions.js', 'sessionFormat.js', 'sessionZip.js', 'sessionApply.js', 'sessionHandshake.js', 'levels.js']) expect(src(f), f).not.toMatch(/nodeDefs|customNodeDefs/);
	});
	test('no definition message is on the wire', () => {
		for (const f of ['peerHandler.svelte.js', 'wire/receive.js', 'wire/apply.js', 'wire/handshake.js', 'wireValidate.js', 'cloudHooks.js', 'peerScenes.js', 'testPlayers/roles.js']) expect(src(f), f).not.toMatch(/nodedef/i);
	});
	test('a palette entry placed in a graph is a code node text the designer reads back whole', () => {
		const text = customModuleText(def());
		expect(text).toContain('controls:');
		expect(customModuleParts(text)).toEqual({ name: 'Wobble', params: def().params, code: def().code });
	});
});
