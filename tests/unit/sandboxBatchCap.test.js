// api.sandbox.batch past the cap of engines a page may hold for code from elsewhere: it does not start, and never joins the
// engine other code runs in (sandbox/batch.js #slot). A file of its own: it uses up the page's engines.
import { it, expect } from 'vitest';
import { loadSandbox, foreignSettled, foreignSlot, foreignSlots, FOREIGN_RUNTIMES } from '../../src/lib/sandbox/engine.js';
import { Batch, BATCH_SLOT } from '../../src/lib/sandbox/batch.js';

it('is paused with a reason, and holds no engine', async () => {
	await loadSandbox();
	for (let i = 0; i < FOREIGN_RUNTIMES; i++) foreignSlot('item-' + i);
	await foreignSettled();
	const b = new Batch({ code: 'out.x = 5;', items: 1, output: { x: 0 } });
	expect([b.run(), b.state, b.reason]).toEqual([null, 'paused', 'too much code from elsewhere runs on this page']);
	expect(foreignSlots().some((s) => s.key === BATCH_SLOT)).toBe(false);
	b.dispose();
}, 60000);
