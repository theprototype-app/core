// @ts-nocheck — reads a template def (CommonJS)
// 2.11.1: the published scene had a new start view and a Sky fill that the template did not know: authoring it again would have undone both.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const def = createRequire(import.meta.url)('../../scripts/templates/storm-at-sea.cjs');
const ship = def.objects.find((o) => o.name === 'Ship');

describe('storm at sea: the template is the published scene', () => {
	it('starts from the starboard bow, with the weak cool fill on that side', () => {
		expect(def.view).toEqual({ pos: [14.3, 4.2, -7], target: [0, 2.6, -0.4] });
		const fill = def.objects.find((o) => o.name === 'Sky fill');
		expect(fill).toMatchObject({ type: 'light', kind: 'point', color: 0x8aa8dc, intensity: 70, distance: 30, decay: 2, pos: [9, 8, -8] });
	});
	it('the flat barrel lids do not mirror it', () => {
		const barrels = ship.children.filter((o) => /^Barrel/.test(o.name));
		expect(barrels.length).toBe(2);
		for (const b of barrels) {
			expect(b.roughness).toBeGreaterThanOrEqual(0.8);
			expect(b.clearcoat ?? 0).toBe(0);
		}
	});
});
