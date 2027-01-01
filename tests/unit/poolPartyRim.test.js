// @ts-nocheck — reads a template def (CommonJS)
// 2.11.1: the pool's wall tops, the deck and the water all lay at y 0, and the deck lies over the walls: two faces in one
// place flicker in teeth. No two flat tops that cover the same ground may be closer than a centimetre.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const def = createRequire(import.meta.url)('../../scripts/templates/pool-party.cjs');
const box = (name) => def.objects.find((o) => o.name === name);
const top = (o) => o.pos[1] + o.size[1] / 2;
const shares = (a, b) => [0, 2].every((k) => Math.min(a.pos[k] + a.size[k] / 2, b.pos[k] + b.size[k] / 2) - Math.max(a.pos[k] - a.size[k] / 2, b.pos[k] - b.size[k] / 2) > 1e-6);

describe('pool party: the white rim', () => {
	it('no two tops over the same ground are in the same place', () => {
		const flat = def.objects.filter((o) => o.type === 'box' && !o.rot);
		const same = [];
		flat.forEach((a, i) => flat.slice(i + 1).forEach((b) => shares(a, b) && Math.abs(top(a) - top(b)) < 0.01 && same.push(`${a.name} / ${b.name}`)));
		expect(same).toEqual([]);
	});
	it('the rim stands 1 to 2 cm over the deck and the highest wave stays under it', () => {
		const water = box('Pool water');
		for (const side of 'NSWE') {
			const rim = top(box('Pool wall ' + side));
			expect(rim - top(box('Deck north'))).toBeGreaterThanOrEqual(0.01);
			expect(rim - top(box('Deck north'))).toBeLessThanOrEqual(0.02);
			expect(top(water) + water.water.waves.amplitude).toBeLessThan(rim);
		}
	});
	it('the walls still stand on the pool floor', () => {
		const floor = box('Pool floor');
		for (const side of 'NSWE') expect(box('Pool wall ' + side).pos[1] - box('Pool wall ' + side).size[1] / 2).toBeLessThanOrEqual(top(floor) + 1e-9);
	});
});
