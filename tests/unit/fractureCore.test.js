// The pieces of a broken mesh fill it exactly, are closed, and are the same for everybody.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BoxGeometry, SphereGeometry, TorusKnotGeometry } from 'three';
import { breakableGeometry } from '../../src/lib/breaking/breakPresets.js';
import { webOf, unheld } from '../../src/lib/breaking/breakCore.js';
import { fracture, roughen, chipsOf, hullPoints, massOf, boundsOf, PATTERNS, MAX_PIECES } from '../../src/lib/breaking/fractureCore.js';

/** @param {any} geo */
function soup(geo) {
	const g = geo.index ? geo.toNonIndexed() : geo;
	const { position: p, normal: n, uv } = g.attributes;
	const corners = [];
	for (let i = 0; i < p.count; i++) corners.push(p.getX(i), p.getY(i), p.getZ(i), n.getX(i), n.getY(i), n.getZ(i), uv.getX(i), uv.getY(i));
	return { corners, mats: Array(p.count / 3).fill(0) };
}
const SHAPES = { wall: new BoxGeometry(4, 2.5, 0.4), pane: new BoxGeometry(2, 2, 0.02), ball: new SphereGeometry(1, 24, 16), knot: new TorusKnotGeometry(1, 0.3, 64, 10) };

describe('fracture', () => {
	for (const [name, geo] of Object.entries(SHAPES))
		for (const pattern of PATTERNS)
			it(`${name} in ${pattern}: nothing lost, every piece closed`, () => {
				const s = soup(geo);
				const pieces = fracture(s, { pattern, pieces: 40, seed: 5 });
				expect(pieces.length).toBeGreaterThan(20);
				expect(pieces.length).toBeLessThanOrEqual(MAX_PIECES);
				expect(pieces.filter((p) => p.open).length).toBe(0);
				const sum = pieces.reduce((a, p) => a + p.volume, 0);
				expect(Math.abs(sum / massOf(s.corners).volume - 1)).toBeLessThan(5e-4);
			}, 30000);

	it('is the same twice, and another with another seed', () => {
		const a = fracture(soup(SHAPES.wall), { pattern: 'stone', pieces: 30, seed: 2 });
		const b = fracture(soup(SHAPES.wall), { pattern: 'stone', pieces: 30, seed: 2 });
		const c = fracture(soup(SHAPES.wall), { pattern: 'stone', pieces: 30, seed: 3 });
		expect(b).toEqual(a);
		expect(c[0].center).not.toEqual(a[0].center);
	});
	it('both sides of a crack know each other and agree on its size', () => {
		const pieces = fracture(soup(SHAPES.wall), { pattern: 'stone', pieces: 30, seed: 2 });
		const by = new Map(pieces.map((p) => [p.id, p]));
		let pairs = 0;
		for (const p of pieces)
			for (const t of p.touches) {
				const back = by.get(t.to)?.touches.find((x) => x.to === p.id);
				if (t.area < 1e-4) continue;
				expect(Math.abs((back?.area ?? 0) - t.area)).toBeLessThan(1e-3);
				pairs++;
			}
		expect(pairs).toBeGreaterThan(60);
	});
	it('glass cracks out from where it was hit', () => {
		const near = (/** @type {number[]} */ at) => fracture(soup(SHAPES.pane), { pattern: 'glass', pieces: 50, seed: 1, at }).filter((p) => Math.hypot(p.center[0] - at[0], p.center[1] - at[1]) < 0.35).length;
		expect(near([0.7, 0.7, 0])).toBeGreaterThan(6);
		const away = fracture(soup(SHAPES.pane), { pattern: 'glass', pieces: 50, seed: 1, at: [-0.7, -0.7, 0] }).filter((p) => Math.hypot(p.center[0] - 0.7, p.center[1] - 0.7) < 0.35).length;
		expect(away).toBeLessThan(near([0.7, 0.7, 0]));
	});
	it('glass is dust at the hit and daggers further out, and every crack is known from both sides', () => {
		const at = [0.2, 0.1, 0];
		const pieces = fracture(soup(SHAPES.pane), { pattern: 'glass', pieces: 90, seed: 3, at });
		const by = new Map(pieces.map((p) => [p.id, p]));
		const far = (/** @type {any} */ p) => Math.hypot(p.center[0] - at[0], p.center[1] - at[1]);
		const wide = (/** @type {any} */ p) => Math.sqrt(p.volume / 0.02);
		expect(pieces.filter((p) => far(p) < 0.12 && wide(p) < 0.04).length).toBeGreaterThan(5);
		expect(pieces.filter((p) => far(p) > 0.7 && wide(p) > 0.12).length).toBeGreaterThan(8);
		for (const p of pieces)
			for (const t of p.touches) {
				const back = by.get(t.to)?.touches.find((x) => x.to === p.id);
				if (t.area > 1e-3) expect(back?.area ?? 0).toBeGreaterThan(t.area * 0.3);
			}
	});
	it('wood splits along its long side', () => {
		const pieces = fracture(soup(new BoxGeometry(3, 0.4, 0.4)), { pattern: 'wood', pieces: 20, seed: 1 });
		const span = (/** @type {any} */ p, /** @type {number} */ k) => {
			const v = Array.from(p.corners).filter((_, i) => i % 8 === k);
			return Math.max(.../** @type {number[]} */ (v)) - Math.min(.../** @type {number[]} */ (v));
		};
		const mean = (/** @type {number} */ k) => pieces.reduce((a, p) => a + span(p, k), 0) / pieces.length;
		expect(mean(0)).toBeGreaterThan(mean(1) * 2.5);
	});
	it('rough faces still fit: the rim stays, the two sides move together', () => {
		const pieces = fracture(soup(new BoxGeometry(1, 1, 1)), { pattern: 'stone', pieces: 4, seed: 1 });
		const rough = pieces.map((p) => roughen(p, { amount: 0.03, times: 2, scale: 0.2 }));
		expect(rough[0].mats.length).toBeGreaterThan(pieces[0].mats.length);
		const sum = rough.reduce((a, p) => a + massOf(p.corners).volume, 0);
		expect(Math.abs(sum - 1)).toBeLessThan(0.01);
		expect(rough.some((p, i) => Math.abs(massOf(p.corners).volume - pieces[i].volume) > 1e-4)).toBe(true);
	});
	it('stone breaks along a ragged line: a piece has more broken faces than neighbours', () => {
		const pieces = fracture(soup(SHAPES.wall), { pattern: 'stone', pieces: 30, seed: 2 });
		const faces = pieces.reduce((a, p) => a + new Set(p.mats.filter((m) => m < 0)).size, 0);
		expect(faces).toBeGreaterThan(pieces.reduce((a, p) => a + p.touches.length, 0) * 1.5);
	});
	it('the skin chips only along a broken edge, and never out over the end of the piece', () => {
		for (const [pattern, along, what, count] of /** @type {[string, number | undefined, any, number][]} */ ([['stone', undefined, SHAPES.wall, 12], ['wood', 0, SHAPES.wall, 12], ['wood', undefined, breakableGeometry(THREE, 'crate'), 70]])) {
			let [over, off, seen] = [0, 0, 0];
			for (const p of fracture(soup(what), { pattern, pieces: count, seed: 1 })) {
				const { min, max } = boundsOf(p.corners);
				/** @type {number[][]} places along the sides of the broken faces */
				const rims = [];
				p.mats.forEach((m, t) => {
					for (let q = 0; m < 0 && q < 3; q++) {
						const [i, j] = [(t * 3 + q) * 8, (t * 3 + ((q + 1) % 3)) * 8];
						const n = Math.ceil(Math.hypot(...[0, 1, 2].map((x) => p.corners[j + x] - p.corners[i + x])) / 0.05);
						for (let k = 0; k <= n; k++) rims.push([0, 1, 2].map((x) => p.corners[i + x] + ((p.corners[j + x] - p.corners[i + x]) * k) / (n || 1)));
					}
				});
				for (const { corners } of chipsOf(p, { wide: 0.05, step: 0.1, lift: 0.001, scale: 0.1, along }))
					for (let i = 0; i < corners.length; i += 6) {
						seen++;
						let near = Infinity;
						for (const r of rims) near = Math.min(near, (r[0] - corners[i]) ** 2 + (r[1] - corners[i + 1]) ** 2 + (r[2] - corners[i + 2]) ** 2);
						off = Math.max(off, Math.sqrt(near));
						for (const k of [0, 1, 2]) over = Math.max(over, min[k] - corners[i + k], corners[i + k] - max[k]);
					}
			}
			expect(seen).toBeGreaterThan(500);
			expect(over, pattern).toBeLessThan(0.003);
			// as wide as a chip may be, and a little for the places between the ones measured
			expect(off, pattern).toBeLessThan(0.065);
		}
	});
	it('a collider gets few points', () => {
		for (const p of fracture(soup(SHAPES.ball), { pattern: 'stone', pieces: 8, seed: 1 })) expect(hullPoints(p).length / 3).toBeLessThanOrEqual(28);
	});
});
describe('a thing nailed together', () => {
	it('every board splits along its own length and holds on to the ones it lies against', () => {
		const s = soup(breakableGeometry(THREE, 'crate'));
		const pieces = fracture(s, { pattern: 'wood', pieces: 70, seed: 1 });
		expect(pieces.length).toBeGreaterThan(50);
		expect(pieces.length).toBeLessThanOrEqual(MAX_PIECES);
		expect(new Set(pieces.map((p) => p.id)).size).toBe(pieces.length);
		expect(Math.abs(pieces.reduce((a, p) => a + p.volume, 0) / massOf(s.corners).volume - 1)).toBeLessThan(1e-3);
		// no piece is more than a board thick
		for (const p of pieces) expect(p.volume).toBeLessThan(0.8 * 0.19 * 0.031);
		// all of it hangs together
		const web = webOf(pieces.map((p) => ({ ...p, min: boundsOf(p.corners).min, max: boundsOf(p.corners).max })), 'bottom');
		expect(unheld(web, new Set())).toEqual([]);
	});
});
describe('what a file may bring', () => {
	it('brick is never more pieces than were asked for', () => {
		for (const pieces of [20, 90, 200]) for (let seed = 1; seed < 9; seed++) for (const g of [new BoxGeometry(3, 2.2, 0.24), new BoxGeometry(6, 3, 1)]) expect(fracture(soup(g), { pattern: 'brick', pieces, seed }).length).toBeLessThanOrEqual(pieces);
	});
	it('a sliver on a line or in a plane still has a hull', async () => {
		const RAPIER = (await import('@dimforge/rapier3d-simd-compat')).default;
		await RAPIER.init();
		const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
		for (const pts of [[[0, 0, 0], [1, 1, 1], [2, 2, 2]], [[0, 0, 0], [1, 0, 0], [0, 1, 0]], [[0, 0, 0], [0, 0, 0], [0, 0, 0]]]) {
			const hull = hullPoints(/** @type {any} */ ({ corners: Float64Array.from(pts.flatMap((p) => [...p, 0, 1, 0, 0, 0])) }));
			expect(() => world.createCollider(/** @type {any} */ (RAPIER.ColliderDesc.convexHull(hull)))).not.toThrow();
		}
		world.free();
	});
});
describe('boards', () => {
	it('one board of many skins too fine to tell apart is still one board', () => {
		/** @type {number[]} */
		const corners = [];
		const small = soup(new BoxGeometry(0.004, 0.004, 0.004)).corners;
		for (let k = 0; k < 40; k++) for (let i = 0; i < small.length; i += 8) corners.push(small[i] + k * 0.00401, small[i + 1], small[i + 2], ...small.slice(i + 3, i + 8));
		const far = soup(new BoxGeometry(400, 1, 1)).corners;
		for (let i = 0; i < far.length; i += 8) corners.push(far[i], far[i + 1] + 5, far[i + 2], ...far.slice(i + 3, i + 8));
		const pieces = fracture({ corners, mats: Array(corners.length / 24).fill(0) }, { pattern: 'wood', pieces: 120, seed: 1 });
		expect(pieces.length).toBeLessThanOrEqual(120);
		expect(new Set(pieces.map((p) => p.id)).size).toBe(pieces.length);
	});
});
