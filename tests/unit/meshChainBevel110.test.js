// @ts-nocheck: fixture geometry built ad hoc (the checkJs rule for test fixtures)
// Roadmap 110 (110-mesh-words): the edge bevel of a CHAIN (meshOps/chainBevel.js). The gate is the edge bevel's own
// (meshBevelP7c): 0 welded edges used other than twice AND 0 directed edges walked twice the same way, at every
// segment count and profile sign, plus the shape: the bounds stay, the volume drops by the chamfer.
import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import { readTriangles, bevelEdgesCore, facePartitionOf, loadKernelOps } from '$lib/faceEdit.js';
import { bevelEdgeChains } from '$lib/meshOps/chainBevel.js';

beforeAll(() => loadKernelOps());

const keyOf = (v) => `${Math.round(v.x * 1e4)},${Math.round(v.y * 1e4)},${Math.round(v.z * 1e4)}`;
const ek = (a, b) => (a < b ? a + '|' + b : b + '|' + a);

function gate(tris) {
	const use = new Map();
	const dir = new Set();
	let sameWay = 0;
	let volume = 0;
	const box = new THREE.Box3();
	for (const t of tris) {
		volume += t[0].dot(new THREE.Vector3().crossVectors(t[1], t[2])) / 6;
		for (let e = 0; e < 3; e++) {
			box.expandByPoint(t[e]);
			const a = keyOf(t[e]);
			const b = keyOf(t[(e + 1) % 3]);
			use.set(ek(a, b), (use.get(ek(a, b)) || 0) + 1);
			if (dir.has(a + '>' + b)) sameWay++;
			dir.add(a + '>' + b);
		}
	}
	let odd = 0;
	for (const n of use.values()) if (n !== 2) odd++;
	return { odd, sameWay, volume, box };
}

/** the welded edges whose two ends both pass `test`, diagonals of a face left out */
function edgesWhere(geometry, test) {
	const { tris, partition } = facePartitionOf(geometry);
	const keys = new Set();
	for (const face of partition) {
		const use = new Map();
		for (const ti of face)
			for (let e = 0; e < 3; e++) {
				const a = tris[ti][e];
				const b = tris[ti][(e + 1) % 3];
				const k = ek(keyOf(a), keyOf(b));
				use.set(k, { n: (use.get(k)?.n ?? 0) + 1, a, b });
			}
		for (const [k, u] of use) if (u.n === 1 && test(u.a) && test(u.b)) keys.add(k);
	}
	return { tris, partition, keys: [...keys] };
}

describe('110 mesh-words: the edge bevel of a chain', () => {
	it('the fault it answers: the single-edge bevel does every other edge of a loop', () => {
		const box = edgesWhere(new THREE.BoxGeometry(1, 1, 1), (v) => v.y > 0.4);
		expect(box.keys.length).toBe(4);
		expect(bevelEdgesCore(box.tris, box.keys, { width: 0.1, segments: 1, profile: 0 }).done).toBe(2);
		const rim = edgesWhere(new THREE.CylinderGeometry(0.5, 0.5, 1, 16), (v) => v.y > 0.4 && Math.hypot(v.x, v.z) > 0.4);
		expect(rim.keys.length).toBe(16);
		expect(bevelEdgesCore(rim.tris, rim.keys, { width: 0.02, segments: 1, profile: 0 }).done).toBe(8);
	});

	it('a box: the four top edges, every segment count and profile, closed and wound one way', () => {
		const { tris, partition, keys } = edgesWhere(new THREE.BoxGeometry(1, 1, 1), (v) => v.y > 0.4);
		for (const segments of [1, 2, 3, 4, 8])
			for (const profile of [0, 0.3, -0.3, 1]) {
				const r = bevelEdgeChains(tris, partition, keys, { width: 0.1, segments, profile });
				const g = gate(r.tris);
				expect([segments, profile, r.done, r.refusedBorder, r.refusedBranch, r.isolated.length, g.odd, g.sameWay]).toEqual([segments, profile, 4, 0, 0, 0, 0, 0]);
				// the box keeps its size (an edge bevel never grows it; the face bevel made it 10 cm taller)
				expect(g.box.min.toArray().map((n) => +n.toFixed(4))).toEqual([-0.5, -0.5, -0.5]);
				expect(g.box.max.toArray().map((n) => +n.toFixed(4))).toEqual([0.5, 0.5, 0.5]);
				expect(r.faces.flat().length).toBe(r.tris.length);
			}
		// the flat chamfer's volume, exactly: four prisms of w*w/2 by the edge, less the corner overlaps
		const flat = bevelEdgeChains(tris, partition, keys, { width: 0.1, segments: 1, profile: 0 });
		const cut = 1 - gate(flat.tris).volume;
		expect(cut).toBeGreaterThan(0.017);
		expect(cut).toBeLessThan(0.02);
		// the top face is a smaller square, 10 cm in from every side, still at y = 0.5
		const top = flat.tris.flat().filter((v) => v.y > 0.4999);
		expect(Math.max(...top.map((v) => Math.abs(v.x)))).toBeCloseTo(0.4, 4);
		expect(Math.max(...top.map((v) => Math.abs(v.z)))).toBeCloseTo(0.4, 4);
		// and the old rim sits 10 cm lower
		expect(Math.max(...flat.tris.flat().filter((v) => Math.abs(v.x) > 0.4999).map((v) => v.y))).toBeCloseTo(0.4, 4);
	});

	it('a 16-sided cylinder: the top rim by 2 cm (request 6)', () => {
		const { tris, partition, keys } = edgesWhere(new THREE.CylinderGeometry(0.5, 0.5, 1, 16), (v) => v.y > 0.4 && Math.hypot(v.x, v.z) > 0.4);
		for (const segments of [1, 2, 3]) {
			const r = bevelEdgeChains(tris, partition, keys, { width: 0.02, segments, profile: segments > 1 ? 0.3 : 0 });
			const g = gate(r.tris);
			expect([segments, r.done, r.refusedBorder, g.odd, g.sameWay]).toEqual([segments, 16, 0, 0, 0]);
		}
		const r = bevelEdgeChains(tris, partition, keys, { width: 0.02, segments: 1, profile: 0 });
		const pts = r.tris.flat();
		// the cap's rim came in about 2 cm (measured across each rim edge), the wall's top went down 2 cm
		const capRim = Math.max(...pts.filter((v) => v.y > 0.4999).map((v) => Math.hypot(v.x, v.z)));
		expect(capRim).toBeGreaterThan(0.47);
		expect(capRim).toBeLessThan(0.485);
		expect(Math.max(...pts.filter((v) => Math.hypot(v.x, v.z) > 0.4999).map((v) => v.y))).toBeCloseTo(0.48, 3);
	});

	it('an open path: two and three of a box top\'s edges, the ends closed', () => {
		const { tris, partition, keys } = edgesWhere(new THREE.BoxGeometry(1, 1, 1), (v) => v.y > 0.4);
		for (const n of [2, 3])
			for (const segments of [1, 2, 3])
				for (const profile of [0, 0.3]) {
					// connected picks: walk the loop
					const order = [keys[0]];
					while (order.length < n) order.push(keys.find((k) => !order.includes(k) && k.split('|').some((v) => order[order.length - 1].split('|').includes(v))));
					const r = bevelEdgeChains(tris, partition, order, { width: 0.1, segments, profile });
					const g = gate(r.tris);
					expect([n, segments, profile, r.done, g.odd, g.sameWay]).toEqual([n, segments, profile, n, 0, 0]);
				}
	});

	it('a path across a subdivided plane-topped box: ends with two faces between (the closing triangle)', () => {
		const geo = new THREE.BoxGeometry(1, 1, 1, 2, 1, 2);
		// the top's middle line along x (two edges), ending on the rim at valence-4 vertices
		const { tris, partition, keys } = edgesWhere(geo, (v) => v.y > 0.4 && Math.abs(v.z) < 1e-6);
		expect(keys.length).toBe(2);
		for (const segments of [1, 2]) {
			const r = bevelEdgeChains(tris, partition, keys, { width: 0.05, segments, profile: 0 });
			const g = gate(r.tris);
			expect([segments, r.done, g.odd, g.sameWay]).toEqual([segments, 2, 0, 0]);
		}
	});

	it('says what it leaves alone: a lone edge, a border, a branch', () => {
		const box = edgesWhere(new THREE.BoxGeometry(1, 1, 1), () => true);
		// all 12 edges of a box: every corner is a branch
		const all = bevelEdgeChains(box.tris, box.partition, box.keys, { width: 0.1 });
		expect([all.done, all.refusedBranch, all.tris]).toEqual([0, 12, box.tris]);
		// two edges that do not touch: handed back for the single-edge bevel
		const top = edgesWhere(new THREE.BoxGeometry(1, 1, 1), (v) => v.y > 0.4);
		const apart = [top.keys[0], top.keys.find((k) => !k.split('|').some((v) => top.keys[0].split('|').includes(v)))];
		const lone = bevelEdgeChains(top.tris, top.partition, apart, { width: 0.1 });
		expect([lone.done, lone.isolated.sort()]).toEqual([0, apart.sort()]);
		// an open plane's border edges have one face
		const plane = edgesWhere(new THREE.PlaneGeometry(1, 1, 2, 2), (v) => v.y > 0.4);
		const border = bevelEdgeChains(plane.tris, plane.partition, plane.keys, { width: 0.1 });
		expect([border.done, border.refusedBorder]).toEqual([0, 2]);
	});

	it('clamps the width under the shortest edge involved and says the width it used', () => {
		const { tris, partition, keys } = edgesWhere(new THREE.BoxGeometry(1, 0.1, 1), (v) => v.y > 0.04);
		const r = bevelEdgeChains(tris, partition, keys, { width: 0.5, segments: 1 });
		expect(r.width).toBeCloseTo(0.045, 5);
		expect(gate(r.tris).odd).toBe(0);
	});

	it('carries material slots and uvs', () => {
		const { tris, partition, keys } = edgesWhere(new THREE.BoxGeometry(1, 1, 1), (v) => v.y > 0.4);
		expect(tris.every((t) => t.uv)).toBe(true);
		const r = bevelEdgeChains(tris, partition, keys, { width: 0.1, segments: 2 });
		expect(r.tris.every((t) => Array.isArray(t.uv) && t.uv.length === 3 && t.uv.every((p) => p.every(Number.isFinite)))).toBe(true);
		expect(r.tris.every((t) => Number.isInteger(t.mi))).toBe(true);
	});
});
