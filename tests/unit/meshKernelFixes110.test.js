// @ts-nocheck: fixture geometry built ad hoc (the checkJs rule for test fixtures)
// Roadmap 110 (110-mesh-kernel-fixes): three faults in the person's own Edit Mesh tools, found by 110-mesh-words.
//  1. edge Bevel on a RUN of edges bevels every edge of it (the single-edge bevel did every other one: 2 of 4 on a
//     box top), the toolbox and edit_mesh through one rule (bevelEdgeRunsCore);
//  2. Loop cut runs ALONG the loop it walks, so on a closed ring it closes (it sliced each quad across the walk: a
//     piece per quad, never a loop) and it says when the walk cannot close;
//  3. edge Delete removes whole faces (it dropped only the triangles on the edge: half of each quad stayed) and edge
//     Dissolve merges whole faces, a region through several picked edges into one face, or refuses with a sentence.
// The gate is the edge bevel's own (meshBevelP7c): 0 welded edges used other than twice AND 0 directed edges walked
// twice the same way, on the closed shapes.
import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import {
	readTriangles,
	bevelEdgesCore,
	bevelEdgeRunsCore,
	edgesFormRun,
	facePartitionOf,
	loadKernelOps,
	loopCutRingsOf,
	loopCutCore,
	loopCutSentence,
	dissolvedEdgesSentence
} from '$lib/faceEdit.js';
import * as ops from '$lib/meshOps/index.js';
import { opMeshOf, editorPartition } from './fixtures/meshOps99bHarness.js';

beforeAll(() => loadKernelOps());

const keyOf = (v) => `${Math.round(v.x * 1e4)},${Math.round(v.y * 1e4)},${Math.round(v.z * 1e4)}`;
const ek = (a, b) => (a < b ? a + '|' + b : b + '|' + a);

function gate(tris) {
	const use = new Map();
	const dir = new Set();
	let sameWay = 0;
	for (const t of tris)
		for (let e = 0; e < 3; e++) {
			const a = keyOf(t[e]);
			const b = keyOf(t[(e + 1) % 3]);
			use.set(ek(a, b), (use.get(ek(a, b)) || 0) + 1);
			if (dir.has(a + '>' + b)) sameWay++;
			dir.add(a + '>' + b);
		}
	let odd = 0;
	for (const n of use.values()) if (n !== 2) odd++;
	return { odd, sameWay, vertices: new Set(tris.flatMap((t) => t.map(keyOf))).size };
}

/** the welded edges of the faces (diagonals left out) whose two ends both pass `test` */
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

/** an op mesh output as triangles of Vector3 */
function trisOf(out) {
	const p = out.positions;
	const list = [];
	for (let i = 0; i < p.length; i += 9) list.push([0, 3, 6].map((o) => new THREE.Vector3(p[i + o], p[i + o + 1], p[i + o + 2])));
	return list;
}
/** an edge key whose two ends have one x (the plane's rungs) */
const vertical = (k) => k.split('|').map((p) => p.split(',')[0]).reduce((a, b) => a === b);
const area = (tris) => tris.reduce((s, t) => s + new THREE.Vector3().crossVectors(t[1].clone().sub(t[0]), t[2].clone().sub(t[0])).length() / 2, 0);

describe('110 kernel fixes 1: edge bevel of a run', () => {
	it('the box top: 4 of 4 edges (the single-edge bevel did 2), closed and wound one way, at every segment count', () => {
		const { tris, partition, keys } = edgesWhere(new THREE.BoxGeometry(1, 1, 1), (v) => v.y > 0.4);
		expect(keys.length).toBe(4);
		expect(edgesFormRun(keys)).toBe(true);
		// the fault, measured on the same pick: the per-edge kernel bevel the toolbox ran
		expect(bevelEdgesCore(tris, keys, { width: 0.1, segments: 1, profile: 0 }).done).toBe(2);
		for (const segments of [1, 2, 3])
			for (const profile of [0, 0.3]) {
				const r = bevelEdgeRunsCore(tris, partition, keys, { width: 0.1, segments: profile ? Math.max(segments, 2) : segments, profile });
				const g = gate(r.tris);
				expect([segments, profile, r.done, r.chains, r.refusedBranch, g.odd, g.sameWay]).toEqual([segments, profile, 4, 4, 0, 0, 0]);
				expect(r.faces.flat().length).toBe(r.tris.length);
			}
	});

	it('a cylinder rim: 16 of 16 (the single-edge bevel did 8)', () => {
		const rim = edgesWhere(new THREE.CylinderGeometry(0.5, 0.5, 1, 16), (v) => v.y > 0.4 && Math.hypot(v.x, v.z) > 0.4);
		expect(rim.keys.length).toBe(16);
		expect(bevelEdgesCore(rim.tris, rim.keys, { width: 0.02, segments: 1, profile: 0 }).done).toBe(8);
		const r = bevelEdgeRunsCore(rim.tris, rim.partition, rim.keys, { width: 0.02, segments: 1, profile: 0 });
		expect([r.done, r.chains]).toEqual([16, 16]);
		expect(gate(r.tris)).toMatchObject({ odd: 0, sameWay: 0 });
	});

	it('a lone edge with a run: the lone one by the single-edge bevel, the run as one, all done', () => {
		const top = edgesWhere(new THREE.BoxGeometry(1, 1, 1), (v) => v.y > 0.4).keys;
		const bottomFront = edgesWhere(new THREE.BoxGeometry(1, 1, 1), (v) => v.y < -0.4 && v.z > 0.4).keys;
		expect(bottomFront.length).toBe(1);
		const { tris, partition } = facePartitionOf(new THREE.BoxGeometry(1, 1, 1));
		const r = bevelEdgeRunsCore(tris, partition, [...top, ...bottomFront], { width: 0.1, segments: 1, profile: 0 });
		expect([r.done, r.chains]).toEqual([5, 4]);
		expect(gate(r.tris)).toMatchObject({ odd: 0, sameWay: 0 });
		// one edge alone is not a run: the toolbox keeps its single-edge bevel there
		expect(edgesFormRun(bottomFront)).toBe(false);
	});
});

describe('110 kernel fixes 2: loop cut along the loop', () => {
	it('a box, top face picked: the ring is closed and the cut closes around it (4 new vertices, watertight)', () => {
		const tris = readTriangles(new THREE.BoxGeometry(1, 1, 1));
		const top = facePartitionOf(new THREE.BoxGeometry(1, 1, 1)).partition.find((f) => f.every((ti) => tris[ti].every((v) => v.y > 0.4)));
		const rings = loopCutRingsOf(tris, top);
		expect([rings.pick.length, rings.closed, rings.alt.length, rings.altClosed]).toEqual([4, true, 4, true]);
		const out = loopCutCore(tris, rings.pick, rings.partner, { cuts: 1, position: 0.5 });
		expect(out.tris.length).toBe(20);
		// a cut along the ring puts ONE vertex on each rung, shared by the two quads either side: the loop
		const g = gate(out.tris);
		expect([g.vertices, g.odd, g.sameWay]).toEqual([12, 0, 0]);
		// three cuts: three closed loops
		const three = gate(loopCutCore(tris, rings.pick, rings.partner, { cuts: 3 }).tris);
		expect([three.vertices, three.odd, three.sameWay]).toEqual([8 + 12, 0, 0]);
		// the axis toggle's ring closes too
		expect(gate(loopCutCore(tris, rings.alt, rings.partner, { cuts: 1 }).tris)).toMatchObject({ vertices: 12, odd: 0, sameWay: 0 });
	});

	it('the four sides picked: the cut goes around the box at mid height', () => {
		const geometry = new THREE.BoxGeometry(1, 1, 1);
		const tris = readTriangles(geometry);
		const sides = facePartitionOf(geometry).partition.filter((f) => f.every((ti) => tris[ti].every((v) => Math.abs(v.y) < 0.6) && Math.abs(new THREE.Triangle(...tris[ti]).getNormal(new THREE.Vector3()).y) < 0.1)).flat();
		const rings = loopCutRingsOf(tris, sides);
		expect([rings.pick.length, rings.closed]).toEqual([4, true]);
		const out = loopCutCore(tris, rings.pick, rings.partner, { cuts: 1, position: 0.5 }).tris;
		const mids = new Set(out.flatMap((t) => t.filter((v) => Math.abs(v.y) < 1e-6).map(keyOf)));
		expect(mids.size).toBe(4);
		expect(gate(out)).toMatchObject({ odd: 0, sameWay: 0 });
	});

	it('an open strip: the walk does not close, and the sentence says so', () => {
		const geometry = new THREE.PlaneGeometry(3, 1, 3, 1);
		const tris = readTriangles(geometry);
		const middle = facePartitionOf(geometry).partition.find((f) => f.every((ti) => tris[ti].every((v) => Math.abs(v.x) < 0.6)));
		const rings = loopCutRingsOf(tris, middle);
		const long = rings.pick.length === 3 ? rings : { pick: rings.alt, closed: rings.altClosed };
		expect([long.pick.length, long.closed]).toEqual([3, false]);
		expect(loopCutSentence(1, 3, false)).toMatch(/does not close/);
		expect(loopCutSentence(1, 4, true)).toMatch(/closed all the way round/);
	});
});

describe('110 kernel fixes 3: edge delete and dissolve on whole faces', () => {
	const boxEdge = () => {
		const geometry = new THREE.BoxGeometry(1, 1, 1);
		const tris = readTriangles(geometry);
		const partition = editorPartition(geometry, tris);
		const key = edgesWhere(geometry, (v) => v.y > 0.4 && v.x > 0.4).keys;
		return { geometry, tris, partition, key };
	};

	it('delete: the two quads either side go whole (the triangles on the edge left half of each)', () => {
		const { geometry, partition, key } = boxEdge();
		expect(key.length).toBe(1);
		const om = opMeshOf(geometry, partition);
		const pairs = ops.edgesOfKeys(om, key);
		expect(ops.trianglesOnSides(om, pairs).length).toBe(2); // the fault: one triangle of each quad
		const drop = ops.facesOnSides(om, pairs);
		expect(drop.length).toBe(4);
		ops.deleteTriangles(om, drop);
		const out = ops.opOutput(om, { order: 'appearance' });
		expect(out.positions.length / 9).toBe(8);
		// every face left is a whole quad
		expect(out.faces.map((f) => f.length)).toEqual([2, 2, 2, 2]);
	});

	it('dissolve: two picked edges on one face make ONE face of the three (the quad-pair dissolve skipped the second)', () => {
		const geometry = new THREE.PlaneGeometry(3, 1, 3, 1);
		const tris = readTriangles(geometry);
		const partition = editorPartition(geometry, tris);
		const keys = edgesWhere(geometry, (v) => Math.abs(Math.abs(v.x) - 0.5) < 1e-6).keys.filter(vertical);
		expect(keys.length).toBe(2);
		const om = opMeshOf(geometry, partition);
		const r = ops.dissolveEdgeRegions(om, ops.edgesOfKeys(om, keys));
		expect(r).toMatchObject({ ok: true, dissolved: 2, faces: 1, border: 0, corner: 0, outline: 0 });
		const out = ops.opOutput(om, { order: 'appearance' });
		expect(out.faces.length).toBe(1);
		expect(area(trisOf(out))).toBeCloseTo(3, 6);
		expect(dissolvedEdgesSentence(r)).toBe('Dissolved 2 edges into 1 face');
	});

	it('dissolve beside an n-gon takes the WHOLE n-gon (the quad pairing took two of its four triangles)', () => {
		const geometry = new THREE.PlaneGeometry(3, 1, 3, 1);
		const tris = readTriangles(geometry);
		const partition = editorPartition(geometry, tris);
		const [left, right] = edgesWhere(geometry, (v) => Math.abs(Math.abs(v.x) - 0.5) < 1e-6).keys.filter(vertical).sort((a, b) => Number(a.split(',')[0]) - Number(b.split(',')[0]));
		const om = opMeshOf(geometry, partition);
		expect(ops.dissolveEdgeRegions(om, ops.edgesOfKeys(om, [left]))).toMatchObject({ dissolved: 1, faces: 1 });
		expect(ops.dissolveEdgeRegions(om, ops.edgesOfKeys(om, [right]))).toMatchObject({ dissolved: 1, faces: 1 });
		const out = ops.opOutput(om, { order: 'appearance' });
		expect(out.faces.length).toBe(1);
		expect(area(trisOf(out))).toBeCloseTo(3, 6);
	});

	it('refusals say why: a model corner, and a ring of edges that would leave a face with a hole', () => {
		const { geometry, partition, key } = boxEdge();
		const om = opMeshOf(geometry, partition);
		const r = ops.dissolveEdgeRegions(om, ops.edgesOfKeys(om, key));
		expect(r.error).toMatch(/TWO COPLANAR faces/);
		// a 3x3 grid: the eight edges joining the outer ring of quads make an annulus
		const grid = new THREE.PlaneGeometry(3, 3, 3, 3);
		const gt = readTriangles(grid);
		const ring = edgesWhere(grid, () => true).keys.filter((k) => {
			const [a, b] = k.split('|').map((p) => p.split(',').map(Number));
			const inner = (p) => Math.abs(p[0]) < 6000 && Math.abs(p[1]) < 6000; // on the inner square |x|,|y| = 0.5
			const onInner = inner(a) && inner(b);
			const radial = (a[0] === b[0] && Math.abs(a[0]) === 5000 && Math.abs(a[1]) + Math.abs(b[1]) === 20000) || (a[1] === b[1] && Math.abs(a[1]) === 5000 && Math.abs(a[0]) + Math.abs(b[0]) === 20000);
			return !onInner && radial;
		});
		expect(ring.length).toBe(8);
		const gom = opMeshOf(grid, editorPartition(grid, gt));
		const hole = ops.dissolveEdgeRegions(gom, ops.edgesOfKeys(gom, ring));
		expect(hole.error).toMatch(/hole/);
	});
});
