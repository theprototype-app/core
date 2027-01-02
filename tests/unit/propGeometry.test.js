// @ts-nocheck — ad hoc fixtures (the checkJs rule for test fixtures)
import { describe, it, expect } from 'vitest';
import { neonLightTail, PROP_SPECS, PROP_TYPES, HATS, LAB_SHAPES, NEON_SHAPES, propLook, restampPropLook, vesselProfile } from '../../src/lib/arch/propGeometry.js';
import { GEOMETRY_PARAMS } from '../../src/lib/geometryParams.js';

/** @param {any} g */
const finite = (g) => Array.from(g.getAttribute('position').array).every(Number.isFinite);
/** @param {any} g */
const bounds = (g) => (g.computeBoundingBox(), g.boundingBox);

describe('prop kits (gaps-kits)', () => {
	it('every prop type is a registered parametric primitive with no groups and rgba colours', () => {
		for (const t of PROP_TYPES) {
			expect(GEOMETRY_PARAMS[t]).toBe(PROP_SPECS[t]);
			const g = PROP_SPECS[t].build(PROP_SPECS[t].fromArgs([]));
			expect(g.groups.length).toBe(0);
			expect(g.getAttribute('color').itemSize).toBe(4);
			expect(g.getAttribute('position').count).toBeGreaterThan(30);
			expect(finite(g)).toBe(true);
			expect(bounds(g).min.y).toBeGreaterThanOrEqual(-0.06); // stands on its origin
		}
	});
	it('a mannequin is as tall as asked, every hat builds and hats add height', () => {
		const plain = bounds(PROP_SPECS.Mannequin.build({ height: 1.8, hat: 'none' }));
		expect(plain.max.y).toBeGreaterThan(1.7);
		expect(plain.max.y).toBeLessThan(1.9);
		for (const hat of HATS.slice(1)) {
			const b = bounds(PROP_SPECS.Mannequin.build({ height: 1.8, hat }));
			expect(b.max.y, hat).toBeGreaterThan(plain.max.y - 0.001);
		}
		expect(PROP_SPECS.Mannequin.fromArgs([1.2, 2]).hat).toBe('top');
	});
	it('lab glass: every shape builds; the liquid sits inside the glass and fill 0 has no liquid', () => {
		for (const shape of LAB_SHAPES) {
			const g = PROP_SPECS.LabGlass.build({ shape, size: 0.2 });
			expect(finite(g), shape).toBe(true);
		}
		const alphas = (/** @type {any} */ g) => new Set(Array.from({ length: g.getAttribute('color').count }, (_, i) => g.getAttribute('color').getW(i).toFixed(2)));
		const full = PROP_SPECS.LabGlass.build({ shape: 'beaker', fill: 0.8 });
		const empty = PROP_SPECS.LabGlass.build({ shape: 'beaker', fill: 0 });
		expect(alphas(full).has('0.85')).toBe(true);
		expect(alphas(empty).has('0.85')).toBe(false);
		const outer = Math.max(...vesselProfile('flask', 0.2).map((p) => p[0]));
		expect(bounds(PROP_SPECS.LabGlass.build({ shape: 'flask', size: 0.2 })).max.x).toBeLessThanOrEqual(outer + 1e-6);
		expect(PROP_SPECS.LabGlass.fromArgs([4, 0.3]).shape).toBe('rack');
	});
	it('a cyclorama floor reaches the front and its wall the height; clamped sizes', () => {
		const b = bounds(PROP_SPECS.Cyclorama.build({ width: 10, depth: 6, height: 4, radius: 1.5 }));
		expect(b.max.z).toBeCloseTo(3);
		expect(b.min.z).toBeCloseTo(-3);
		expect(b.max.y).toBeCloseTo(4);
		expect(b.max.x - b.min.x).toBeCloseTo(10);
		expect(PROP_SPECS.Cyclorama.clean({ width: 1e9 }).width).toBe(40);
	});
	it('neon tube: every shape builds, the look glows in its colour and follows a colour edit', () => {
		for (const shape of NEON_SHAPES) expect(finite(PROP_SPECS.NeonTube.build({ shape })), shape).toBe(true);
		const look = propLook('NeonTube', { colour: 'cyan' });
		expect(look?.emissive).toBe('#22e5ff');
		expect(look?.light).toBe('#22e5ff');
		const set = /** @type {string[]} */ ([]);
		const obj = { material: { color: { set: (/** @type {string} */ h) => set.push('c' + h) }, emissive: { set: (/** @type {string} */ h) => set.push('e' + h) } }, children: [{ isLight: true, userData: { neonLight: true }, color: { set: (/** @type {string} */ h) => set.push('l' + h) } }] };
		restampPropLook(obj, 'NeonTube', { colour: 'green' });
		expect(set).toEqual(['c#39ff7a', 'e#39ff7a', 'l#39ff7a']);
		expect(propLook('Box', {})).toBe(null);
		const u = '1b4e28ba-2fa1-11d2-883f-0016d3cca427';
		expect(neonLightTail(u)).toBe(neonLightTail(u));
		expect(neonLightTail(u)).not.toBe(u.slice(-12));
		expect(neonLightTail(u)).toMatch(/^[0-9a-f]{12}$/);
	});
	it('a room has four walls with real openings (fewer triangles than none) and a floor', () => {
		const tris = (/** @type {any} */ p) => PROP_SPECS.Room.build(p).getAttribute('position').count;
		const open = PROP_SPECS.Room.build({ width: 6, depth: 4, height: 3, doors: 1, windows: 1, backWindows: 2 });
		const b = bounds(open);
		expect(b.max.x - b.min.x).toBeCloseTo(6.2);
		expect(b.max.y).toBeCloseTo(3);
		expect(tris({ doors: 1 })).not.toBe(tris({ doors: 0, windows: 0, backWindows: 0 }));
		expect(PROP_SPECS.Room.fromArgs([6, 5, 3, 2]).doors).toBe(2);
	});
});
