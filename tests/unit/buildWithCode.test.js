import { describe, it, expect } from 'vitest';
import { buildArgs, buildWithCodeTool } from '../../src/lib/ai/buildWithCode.js';
import { decide } from '../../src/lib/ai/trustLevelCore.js';
import { toolEntry } from '../../src/lib/agent/catalog/index.js';
import { runBuildProgram } from '../../src/lib/sandbox/buildCodeRun.js';
import { BUILD_LIMITS } from '../../src/lib/sandbox/buildCodeCore.js';

describe('build_with_code: the call', () => {
	it('checks its arguments before anyone is asked', () => {
		expect(buildArgs({})).toHaveProperty('error');
		expect(buildArgs({ code: '  ' })).toHaveProperty('error');
		expect(buildArgs({ code: 'x'.repeat(BUILD_LIMITS.code + 1) })).toHaveProperty('error');
		expect(buildArgs({ code: 'a', position: [0, NaN, 0] })).toHaveProperty('error');
		expect(buildArgs({ code: 'a', position: [0, 1] })).toHaveProperty('error');
		expect(buildArgs({ code: 'a', seed: Infinity })).toHaveProperty('error');
		expect(buildArgs({ code: 'a', name: ' Oak\nchair ', seed: 3, position: [1, 2, 3] })).toEqual({ code: 'a', name: 'Oakchair', seed: 3, position: [1, 2, 3] });
	});
	it('no trust level answers its question', () => {
		for (const level of ['ask', 'all', 'bypass']) expect(decide(level, { tool: 'build_with_code' }, { removing: false, credits: false, pictures: false })).toBe('ask');
	});
	it('the in-app assistant, whose calls are never asked about, cannot run a program', async () => {
		expect(await buildWithCodeTool({ code: 'add(box(1, 1, 1))' }, /** @type {any} */ ({ person: true }))).toMatchObject({ refused: true });
	});
	it('the example in its own help text builds, whole and touching', async () => {
		const text = String(toolEntry('build_with_code')?.description);
		const code = text.slice(text.indexOf('EXAMPLE: ') + 9, text.indexOf('\nAnswers '));
		const out = /** @type {any} */ (await runBuildProgram({ code, seed: 1, name: 'Table' }));
		expect(out.error).toBeUndefined();
		expect(out.bounds.size[1]).toBeCloseTo(0.75, 2);
		expect(out.loose.loose).toEqual([]);
	});
});

it('uv("turn") swaps the two directions of a texture and keeps it unmirrored', async () => {
	const out = /** @type {any} */ (await runBuildProgram({ seed: 1, name: 'T', code: `
		const p = cylinder(0.1, 1), a = p.items[0].uv.slice(), b = p.uv('turn').items[0].uv;
		let same = true; for (let i = 0; i < a.length; i += 2) same = same && b[i] === a[i + 1] && b[i + 1] === -a[i];
		log(same); add(p);` }));
	expect(out.log).toEqual(['true']);
});
