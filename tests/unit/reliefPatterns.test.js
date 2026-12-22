// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { drawPattern, PATTERNS, PATTERN_NAMES } from '../../src/lib/relief/reliefPatterns.js';

const SIZE = 96;
/** mean step between neighbouring columns / rows, and across the seam of a repeat */
function steps(px) {
	const at = (x, y) => px[(y * SIZE + x) * 4];
	let inside = 0, seam = 0;
	for (let i = 0; i < SIZE; i++) {
		seam += Math.abs(at(SIZE - 1, i) - at(0, i)) + Math.abs(at(i, SIZE - 1) - at(i, 0));
		for (let k = 0; k < SIZE - 1; k++) inside += Math.abs(at(k, i) - at(k + 1, i)) + Math.abs(at(i, k) - at(i, k + 1));
	}
	return { inside: inside / (2 * SIZE * (SIZE - 1)), seam: seam / (2 * SIZE) };
}

describe('deep relief surfaces', () => {
	for (const name of PATTERN_NAMES)
		it(name + ': a full height range, repeats without a seam, the same from the same seed', async () => {
			const a = await drawPattern(name, { size: SIZE, seed: 5 });
			const b = await drawPattern(name, { size: SIZE, seed: 5 });
			const c = await drawPattern(name, { size: SIZE, seed: 6 });
			expect(Buffer.compare(Buffer.from(a.height), Buffer.from(b.height))).toBe(0);
			expect(Buffer.compare(Buffer.from(a.color), Buffer.from(c.color))).not.toBe(0);
			const v = [...a.height].filter((_, i) => i % 4 === 0).sort((x, y) => x - y);
			expect(v[Math.floor(v.length * 0.97)] - v[Math.floor(v.length * 0.02)]).toBeGreaterThan(90);
			// a repeat may end on a joint, whose step is a wall: well above the mean, never the whole range
			const { inside, seam } = steps(a.height);
			expect(seam).toBeLessThan(Math.max(24, inside * 5));
			expect(PATTERNS[name].depth).toBeLessThan(PATTERNS[name].metres / 10);
		});
	it('refuses a name it does not have, own keys only', async () => {
		for (const n of ['nope', '__proto__', 'constructor']) expect(await drawPattern(n, { size: 8 })).toBe(null);
	});
	it('a tint keeps light and dark', async () => {
		const p = await drawPattern('bricks', { size: 64, seed: 1, tint: [0.2, 0.3, 0.8] });
		let r = 0, bl = 0;
		for (let i = 0; i < p.color.length; i += 4) (r += p.color[i]), (bl += p.color[i + 2]);
		expect(bl).toBeGreaterThan(r * 2);
	});
});
