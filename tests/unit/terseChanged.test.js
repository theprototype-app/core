// fw-mcp-enhance M1: the short `changed` block (the default on every editing tool's answer)
import { describe, it, expect } from 'vitest';
import { terseChanged } from '../../src/lib/agent/narrowAnswer.js';

const full = {
	say: 'Wall: 70 triangles added; DoorCut: removed',
	objects: [
		{ uuid: 'w', name: 'Wall', what: ['reshaped'], bounds: { before: { min: [0, 0, 0], max: [1, 1, 1] }, after: { min: [0, 0, 0], max: [1, 1, 1] } }, counts: { before: { triangles: 12 }, after: { triangles: 82 } } },
		{ uuid: 'd', name: 'DoorCut', what: ['removed'], bounds: { before: { min: [0, 0, 0], max: [1, 1, 1] } } },
		{ uuid: 'x', name: 'Lamp', what: ['moved'], bounds: { before: {}, after: {} } }
	],
	counts: { before: { triangles: 24 }, after: { triangles: 82 } },
	bounds: { before: {}, after: {} },
	added: 0,
	removed: 1,
	more: 0
};

describe('terseChanged', () => {
	it('keeps the sentence, drops numbers, and names only what the tool did not', () => {
		expect(terseChanged(full, ['w', 'd'])).toEqual({ say: full.say, objects: [{ uuid: 'x', name: 'Lamp', what: ['moved'] }], removed: 1 });
	});
	it('with every object named by the tool: the sentence and the non-zero totals', () => {
		expect(terseChanged(full, new Set(['w', 'd', 'x']))).toEqual({ say: full.say, removed: 1 });
	});
	it('keeps a tool-own record and extra fields; a preview and a non-block pass through', () => {
		expect(terseChanged({ say: 's', objects: 1, array: { mode: 'circle' }, added: 0, removed: 0, more: 0 })).toEqual({ say: 's', objects: 1, array: { mode: 'circle' } });
		const preview = { preview: true, say: 'if undone: x', objects: [{ uuid: 'a', bounds: {} }] };
		expect(terseChanged(preview)).toBe(preview);
		expect(terseChanged(null)).toBe(null);
	});
	it('is much shorter than the full block', () => {
		expect(JSON.stringify(terseChanged(full, ['w', 'd', 'x'])).length).toBeLessThan(JSON.stringify(full).length / 4);
	});
	it("keeps a tool's own flat counts and drops measured before / after sums", () => {
		expect(terseChanged({ say: 'x', counts: { created: 1, holes: 1 } }).counts).toEqual({ created: 1, holes: 1 });
		expect(terseChanged({ say: 'x', counts: { before: { triangles: 12 }, after: { triangles: 28 } } }).counts).toBeUndefined();
	});
});
