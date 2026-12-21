// 116 moderation (SR M9): past the foreign runtime cap, removed code is refused; it never joins the shared slot,
// whose reach is the whole scene and which is not paused. Its own file: the slots of a page outlive a test.
import { it, expect, beforeAll } from 'vitest';
import { loadSandbox, foreignSlot, foreignSlots, FOREIGN_RUNTIMES } from '../../src/lib/sandbox/engine.js';
import { runScriptValue } from '../../src/lib/scriptRuntime.js';
import { hashOf } from '../../src/lib/nodes/library/libraryState.js';
import { checkScene } from '../../src/lib/community/denyCheck.js';

const BAD = 'return { v: 41 + 1 };';
const api = { object: () => null, raycast: () => null, ground: () => null, keys: () => [], self: () => '', stamp: () => 0, version: 3 };

beforeAll(async () => {
	await loadSandbox();
});

it('past the runtime cap removed code is refused, never folded into the shared slot', async () => {
	for (let i = 0; i < FOREIGN_RUNTIMES * 2; i++) foreignSlot('kit:fill' + i, 'Fill');
	expect(foreignSlots().length).toBe(FOREIGN_RUNTIMES - 1); // premise: full, one runtime left for the shared slot
	expect(foreignSlots().some((s) => s.key === 'removed')).toBe(false);
	await checkScene({ graphs: { main: { nodes: [{ id: 'n', type: 'script', data: { code: BAD } }] } } }, { denylist: async () => ({ pieces: [hashOf(BAD)] }) });
	const out = /** @type {any} */ (runScriptValue('cap1', BAD, {}, 0, [{ name: 'v', type: 'number' }], api))?.__handles;
	expect(out).toBeUndefined();
});
