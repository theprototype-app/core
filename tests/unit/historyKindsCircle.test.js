// @ts-nocheck
// A module that registers its undo kind in its body may run while history.js is only half loaded. The
// circle is made here on purpose: one of history's own imports loads that module, so history.js has not
// run its body yet. The registration must not die on history's "before initialization".
import { describe, it, expect, vi } from 'vitest';

const seen = vi.hoisted(() => ({ name: '', error: '' }));
vi.mock('../../src/lib/flowRuntime', async () => {
	await import(`../../src/lib/${seen.name}.js`).catch((e) => (seen.error = String(e?.message)));
	return { notifyExternalMove() {}, noteHandMove() {}, parkPosesAtBase() {} };
});

describe('undo registries inside an import circle with history.js', () => {
	it('joints.js registers before history.js has run', async () => {
		seen.name = 'joints';
		await import('../../src/lib/history.js').catch(() => {});
		expect(seen.error).not.toMatch(/before initialization/);
	});
});
