// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Mesh input limits: a far or non-finite vertex must not stall the spatial-hash queries (weld by distance,
// merge by distance, the sculpt brush), and a mesh message off the wire must carry whole, finite triangles.
import { describe, it, expect, beforeEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { SpatialHash } from '../../src/lib/meshKernel/spatialHash.js';

const HASH_PATH = fileURLToPath(new URL('../../src/lib/meshKernel/spatialHash.js', import.meta.url));
const KERNEL_PATH = fileURLToPath(new URL('../../src/lib/meshKernel/kernel.js', import.meta.url));

/** run `code` (an ES module) in a child node with a deadline: a stalled loop shows as timedOut */
function runWithDeadline(code, ms = 4000) {
	const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { timeout: ms, encoding: 'utf8' });
	return { timedOut: r.error?.code === 'ETIMEDOUT' || r.signal === 'SIGTERM', stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

describe('spatial hash: far and non-finite points', () => {
	it('weldByDistance(0) returns with a vertex far from the origin', () => {
		const code = `import { MeshKernel } from ${JSON.stringify(KERNEL_PATH)};
			const m = new MeshKernel(); m.addVertex(1e8, 0, 0); m.addVertex(0, 0, 0);
			console.log('merged', m.weldByDistance(0));`;
		const r = runWithDeadline(code);
		expect({ timedOut: r.timedOut, out: r.stdout.trim() }).toEqual({ timedOut: false, out: 'merged 0' });
	});

	it('weldByDistance returns with an Infinity coordinate and still merges the finite pair', () => {
		const code = `import { MeshKernel } from ${JSON.stringify(KERNEL_PATH)};
			const m = new MeshKernel(); m.addVertex(Infinity, 0, 0); m.addVertex(0, 0, 0); m.addVertex(0, 0, 0);
			console.log('merged', m.weldByDistance(1e-4));`;
		const r = runWithDeadline(code);
		expect({ timedOut: r.timedOut, out: r.stdout.trim() }).toEqual({ timedOut: false, out: 'merged 1' });
	});

	it('a query window far wider than the point set returns and visits each near point once', () => {
		const code = `import { SpatialHash } from ${JSON.stringify(HASH_PATH)};
			const hash = new SpatialHash(new Float32Array([0, 0, 0, 0.5, 0, 0, 5, 5, 5]), { cellSize: 1e-6 });
			const seen = []; hash.query(0, 0, 0, 1, (i) => { seen.push(i); });
			console.log('seen', seen.sort().join(','));`;
		const r = runWithDeadline(code);
		expect({ timedOut: r.timedOut, out: r.stdout.trim() }).toEqual({ timedOut: false, out: 'seen 0,1' });
	});

	it('near points still cluster as before', () => {
		const pts = new Float32Array([0, 0, 0, 0.001, 0, 0, 1, 1, 1, 1.0005, 1, 1, 3, 3, 3]);
		const hash = new SpatialHash(pts, { cellSize: 0.004 });
		expect(Array.from(hash.clusters(0.002))).toEqual([0, 0, 2, 2, 4]);
	});
});

const { validateWireMessage } = await import('../../src/lib/wireValidate.js');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const { applyMeshGeo } = await import('../../src/lib/meshGeoApply.js');
const { applyVerts } = await import('../../src/lib/meshEdit.js');

let group;
beforeEach(() => {
	group = new THREE.Group();
	objectsGroup.set(group);
});

function box() {
	const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1).toNonIndexed(), new THREE.MeshStandardMaterial());
	group.add(m);
	return m;
}

describe('mesh messages off the wire', () => {
	it('refuses NaN positions, a length that is not whole triangles, and verts without a position', () => {
		const m = box();
		const nan = new Float32Array(36 * 3).fill(Number.NaN);
		const ragged = new Float32Array(10);
		const verdicts = {
			nan: validateWireMessage({ type: 'meshgeo', uuid: m.uuid, positions: nan.buffer }),
			ragged: validateWireMessage({ type: 'meshgeo', uuid: m.uuid, positions: ragged.buffer }),
			raggedArray: validateWireMessage({ type: 'meshgeo', uuid: m.uuid, positions: [0, 0, 0, 1] }),
			vertsNoPosition: validateWireMessage({ type: 'verts', uuid: m.uuid, indices: [0] }),
			vertsNaN: validateWireMessage({ type: 'verts', uuid: m.uuid, indices: [0], position: [NaN, 0, 0] }),
			vertsBadIndex: validateWireMessage({ type: 'verts', uuid: m.uuid, indices: [-1, 0.5], position: [0, 0, 0] })
		};
		expect(verdicts).toEqual({ nan: false, ragged: false, raggedArray: false, vertsNoPosition: false, vertsNaN: false, vertsBadIndex: false });
	});

	it('accepts the shapes the editor sends', () => {
		const m = box();
		const pos = m.geometry.attributes.position.array;
		expect(validateWireMessage({ type: 'meshgeo', uuid: m.uuid, positions: new Float32Array(pos).buffer })).toBe(true);
		expect(validateWireMessage({ type: 'meshgeo', uuid: m.uuid, positions: new Uint8Array(new Float32Array(pos).buffer) })).toBe(true);
		expect(validateWireMessage({ type: 'meshgeo', uuid: m.uuid, positions: Array.from(pos) })).toBe(true);
		expect(validateWireMessage({ type: 'meshgeo', uuid: m.uuid, positions: new ArrayBuffer(0) })).toBe(true);
		expect(validateWireMessage({ type: 'verts', uuid: m.uuid, indices: [0, 3], position: [0.1, 0.2, 0.3] })).toBe(true);
	});

	it('applyMeshGeo leaves the mesh alone for non-finite or ragged positions', () => {
		const m = box();
		const before = m.geometry;
		applyMeshGeo(m.uuid, new Float32Array(36 * 3).fill(Number.NaN).buffer);
		applyMeshGeo(m.uuid, new Float32Array(10).buffer);
		expect(m.geometry).toBe(before);
		applyMeshGeo(m.uuid, new Float32Array(before.attributes.position.array).buffer);
		expect(m.geometry).not.toBe(before);
		expect(Number.isFinite(m.geometry.boundingSphere?.radius)).toBe(true);
	});

	it('applyVerts leaves the mesh alone without a finite position', () => {
		const m = box();
		const pos = m.geometry.attributes.position;
		const x0 = pos.getX(0);
		applyVerts(m.uuid, [0], undefined);
		applyVerts(m.uuid, [0], [NaN, 0, 0]);
		expect(pos.getX(0)).toBe(x0);
		applyVerts(m.uuid, [0], [2, 0, 0]);
		expect(pos.getX(0)).toBe(2);
	});
});
