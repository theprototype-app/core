// @ts-nocheck — fixture geometry built ad hoc (the checkJs rule for test fixtures)
// fw-mesh-features stage 3: a loop cut keeps the marks of the edges it splits (each half carries the edge's crease
// and sharp / seam bits, as in Blender); counterfactual = the rebuild alone drops them.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { readTriangles } from '$lib/faceEdit.js';
import * as ops from '$lib/meshOps/index.js';
import { editorPartition, opMeshOf, ringOf } from './fixtures/meshOps99Harness.js';
import { partnerOf } from './meshOps99Cut.test.js';

/** what the commit writes (the stored channel): one entry per used marked edge @param {any} om */
const written = (om) => {
	const val = ops.opOutput(om).edges?.val ?? [];
	let creased = 0;
	let sharp = 0;
	let seams = 0;
	for (const v of val) {
		if (v & 255) creased++;
		if (v & 512) sharp++;
		if (v & 256) seams++;
	}
	return { creased, sharp, seams };
};


describe('marks through a loop cut (stage 3)', () => {
	// A ring of 4 quads on a cube: the cut runs along the ring and splits the 8 edges it shares with the 2 end faces.
	// Those end faces keep the WHOLE edge (a T-junction), the ring faces use the halves: 4 untouched + 8 whole + 16
	// halves = 28 marked (before the fix: 12, the halves bare). The e2e (mesh-marks) covers the other case: an edge
	// both of whose faces are cut goes, and only its halves carry the mark.
	it('a cube with its 12 edges sharp + creased + seams: after one cut every half carries the marks (28)', () => {
		const geometry = new THREE.BoxGeometry(2, 2, 2).toNonIndexed();
		const tris = readTriangles(geometry);
		const partition = editorPartition(geometry, tris);
		const partner = partnerOf(geometry, tris);
		const ring = ringOf(tris, partner, 0, 1);
		expect(ring.length).toBe(4);
		const om = ops.beginOp(opMeshOf(geometry, partition));
		expect(ops.sharpFromAngle(om, 30)).toEqual({ changed: 12 });
		expect(ops.creaseFromSharp(om)).toEqual({ changed: 12 });
		ops.markEdges(om, ops.edgesOfKeys(om, ops.markedEdgeKeys(om, 'sharp')), { seam: true });
		expect(ops.markCounts(om.mesh)).toEqual({ creased: 12, sharp: 12, seams: 12 });
		expect(written(om)).toEqual({ creased: 12, sharp: 12, seams: 12 });
		ops.loopCutRegion(om, ring, partner, { cuts: 1 });
		// the 4 new loop edges run across flat faces: unmarked
		expect(written(om)).toEqual({ creased: 28, sharp: 28, seams: 28 });
	});
	it('two cuts: each split edge becomes 3 marked pieces (4 + 8 + 24 = 36)', () => {
		const geometry = new THREE.BoxGeometry(2, 2, 2).toNonIndexed();
		const tris = readTriangles(geometry);
		const partition = editorPartition(geometry, tris);
		const partner = partnerOf(geometry, tris);
		const ring = ringOf(tris, partner, 0, 1);
		const om = ops.beginOp(opMeshOf(geometry, partition));
		ops.sharpFromAngle(om, 30);
		ops.loopCutRegion(om, ring, partner, { cuts: 2 });
		expect(written(om).sharp).toBe(36);
	});
});
