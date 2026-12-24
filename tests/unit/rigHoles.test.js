// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { bodyWeights } from '../../src/lib/rig/bodyWeights.js';
import { holes } from '../../src/lib/rig/holes.js';
import { bodyJob } from '../../src/lib/rig/bodyJob.js';
import { mouthOf, normalizeBones } from '../../src/lib/rig/bonesCore.js';
import baseline from './rigHoles.baseline.json';
import ratchet from '../../scripts/rig-holes-ratchet.cjs';

// a closed tube along x, 2 long, with a ball at each end
const tube = (rings = 41, around = 20) => {
	const positions = [], index = [];
	for (let i = 0; i < rings; i++) for (let k = 0; k < around; k++) {
		const t = i / (rings - 1), a = (k / around) * Math.PI * 2, r = 0.2 * Math.sqrt(Math.max(0, 1 - Math.pow(Math.abs(t * 2 - 1), 8)));
		positions.push(t * 2 - 1, Math.cos(a) * r, Math.sin(a) * r);
	}
	for (let i = 0; i + 1 < rings; i++) for (let k = 0; k < around; k++) {
		const a = i * around + k, b = i * around + ((k + 1) % around), c = a + around, d = b + around;
		index.push(a, b, c, b, d, c);
	}
	return { name: 'tube', positions: new Float32Array(positions), index: new Uint32Array(index) };
};
const bones = [
	{ name: 'A', parent: null, head: [-1, 0, 0], tail: [0, 0, 0] },
	{ name: 'B', parent: 'A', head: [0, 0, 0], tail: [1, 0, 0] }
];
// bone B turns round z at the middle
const bend = (positions, ofB, deg) => {
	const s = Math.sin((deg * Math.PI) / 180), c = Math.cos((deg * Math.PI) / 180), out = new Float32Array(positions.length);
	for (let v = 0; v < positions.length / 3; v++) {
		const [x, y, z] = positions.slice(v * 3, v * 3 + 3), w = ofB(v);
		out.set([x + (x * c - y * s - x) * w, y + (x * s + y * c - y) * w, z], v * 3);
	}
	return out;
};
const look = (part, posed) => holes([part], [part.positions], [['bend', [posed]]], { size: 2, min: 3 })[0].spots;

describe('holes: the inside of a closed skin must not show in a pose', () => {
	const part = tube();
	it('finds nothing at rest', () => expect(look(part, part.positions)).toEqual([]));
	it('finds nothing where bodyWeights bends the tube', () => {
		const w = bodyWeights([part], bones), one = w.parts?.[0] ?? w[0] ?? w, sum = (v) => [0, 1, 2, 3].reduce((s, k) => s + (one.skinIndex[v * 4 + k] === 1 ? one.skinWeight[v * 4 + k] : 0), 0);
		expect(sum(0)).toBeLessThan(0.05);
		expect(sum(part.positions.length / 3 - 1)).toBeGreaterThan(0.95);
		expect(look(part, bend(part.positions, sum, 50))).toEqual([]);
	});
	it('finds a hole that is torn into the skin', () => {
		const torn = { ...part, index: part.index.slice() }, posed = part.positions.slice();
		// the ring in the middle is pushed out through itself on one side
		for (let v = 20 * 20; v < 21 * 20; v++) if (posed[v * 3 + 1] > 0.05) posed[v * 3] += 0.35;
		expect(look(torn, posed).length).toBeGreaterThan(0);
	});
});

describe('holes: the known ones may only get fewer', () => {
	// the tube as a snout: its mouth cut and lined by the bones step's own job, the jaw opened
	const snout = (deg) => {
		const part = tube(), list = normalizeBones([{ name: 'head', head: [-1, 0, 0], tail: [1, 0, 0] }, { name: 'jaw', parent: 'head', head: [0, -0.05, 0], tail: [1, -0.1, 0] }]).bones;
		const m = mouthOf({ bone: 'jaw', corner: [0.2, 0, 0], lip: [1, 0, 0] }, list), jaw = m.bones.findIndex((b) => b.name === 'jaw');
		const out = bodyJob({ parts: [{ index: part.index, attributes: { position: { array: part.positions, size: 3 } } }], bones: m.bones, mouth: m.mouth });
		const prims = out.parts.map((p, i) => ({ name: i ? 'Mouth' : 'tube', positions: p.attributes.position.array, index: p.index }));
		const s = Math.sin((-deg * Math.PI) / 180), c = Math.cos((-deg * Math.PI) / 180), [hx, hy] = m.bones[jaw].head;
		const posed = out.parts.map((p) => {
			const P = p.attributes.position.array, o = new Float32Array(P.length);
			for (let v = 0; v < P.length / 3; v++) {
				const w = [0, 1, 2, 3].reduce((a, k) => a + (p.skinIndex[v * 4 + k] === jaw ? p.skinWeight[v * 4 + k] : 0), 0), x = P[v * 3] - hx, y = P[v * 3 + 1] - hy;
				o.set([P[v * 3] + (x * c - y * s - x) * w, P[v * 3 + 1] + (x * s + y * c - y) * w, P[v * 3 + 2]], v * 3);
			}
			return o;
		});
		return { lining: !!out.lining, prims, posed, count: (keep = () => true) => holes(prims.filter(keep), prims.filter(keep).map((q) => q.positions), [['jaw', posed.filter((_, i) => keep(prims[i]))]], { size: 2, min: 3 })[0].spots.length };
	};
	it('a snout with a cut mouth, the jaw open', () => {
		const found = Object.fromEntries([25, 10].map((d) => ['snout, jaw ' + d, snout(d).count()]));
		expect(ratchet.compare(baseline.madeUp, found)).toEqual({ more: [], fewer: [] });
	});
	it('the same mouth without its lining IS a hole (the test can fail)', () => {
		const s = snout(25);
		expect(s.lining).toBe(true);
		expect(s.count((p) => p.name !== 'Mouth')).toBeGreaterThan(0);
	});
	it('more spots, or a body nobody listed, is refused; fewer asks for a lower number', () => {
		const found = ratchet.readResults('HOLES wolf FAIL 3 9 s\nHOLES horse FAIL 1 8 s\nHOLES a10 PASS 8 s\nHOLES cow PASS 1 s\n');
		expect(found).toEqual({ wolf: 3, horse: 1, a10: 0, cow: 0 });
		const r = ratchet.compare({ wolf: 2, horse: 4, a10: 0 }, found);
		expect(r.more).toEqual(['wolf: 3 spots, known 2', 'cow: 0 spots, not in the baseline']);
		expect(r.fewer).toEqual(['horse: 1 spots, known 4']);
	});
});
