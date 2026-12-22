// @ts-nocheck (small meshes stand in for objects)
// bake-ao-normal: the pure half of "Bake from a detailed mesh" (size, refusals, UV raster, tangent frame, the bake).
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
	MESH_BAKE_SIZE,
	MESH_BAKE_MAX_TRIS,
	meshBakeSizeFor,
	meshBakeRefusal,
	rasterUvTriangle,
	tangentSpaceOf,
	hemisphereDirections,
	worldMeshOf,
	bakeMeshMaps,
	rowBands,
	mergeRowBands,
	bakeVertexAo,
	coarseShare
} from '../../src/lib/meshBakeCore.js';

const I = new THREE.Matrix4().elements;
/** a 1 x 1 plane facing +Z, u along +X, v along +Y, `seg` squares a side */
const plane = (seg = 4) => new THREE.PlaneGeometry(1, 1, seg, seg);
/** the mean of one channel over the texels a triangle drew (alpha > 0) @param {Uint8ClampedArray} px @param {number} ch */
function meanOf(px, ch, pick = (/** @type {number} */ _i) => true) {
	let s = 0, k = 0;
	for (let i = 0; i < px.length / 4; i++) if (px[i * 4 + 3] && pick(i)) (s += px[i * 4 + ch]), k++;
	return k ? s / k : NaN;
}

describe('mesh bake size and refusals', () => {
	it('size is a power of two in 64..1024, default 1024', () => {
		expect(meshBakeSizeFor(undefined)).toBe(MESH_BAKE_SIZE);
		expect(meshBakeSizeFor(300)).toBe(256);
		expect(meshBakeSizeFor(5000)).toBe(1024);
		expect(meshBakeSizeFor(1)).toBe(64);
	});
	it('refuses in the order a person fixes things', () => {
		const ok = { desktop: true, targetMesh: true, sourceMesh: true, hasUv: true, hasMaps: true, sourceTris: 10, want: ['normal', 'ao'] };
		expect(meshBakeRefusal(ok)).toBe(null);
		expect(meshBakeRefusal({ ...ok, desktop: false })).toMatch(/desktop/);
		expect(meshBakeRefusal({ ...ok, targetMesh: false })).toMatch(/target is not a mesh/);
		expect(meshBakeRefusal({ ...ok, sourceMesh: false })).toMatch(/detailed object/);
		expect(meshBakeRefusal({ ...ok, same: true })).toMatch(/different detailed mesh/);
		expect(meshBakeRefusal({ ...ok, same: true, want: ['ao'] })).toBe(null); // own AO is fine
		expect(meshBakeRefusal({ ...ok, hasUv: false })).toMatch(/UVs/);
		expect(meshBakeRefusal({ ...ok, hasMaps: false })).toMatch(/cannot hold/);
		expect(meshBakeRefusal({ ...ok, sourceTris: MESH_BAKE_MAX_TRIS + 1 })).toMatch(/decimate/);
		expect(meshBakeRefusal({ ...ok, tiled: true })).toMatch(/tiling/);
		expect(meshBakeRefusal({ ...ok, desktop: false, hasUv: false })).toMatch(/desktop/);
	});
});

describe('UV raster', () => {
	it('a half-square triangle covers half the texels, at the right rows for each flip', () => {
		const size = 16;
		/** @type {[number, number][]} */
		const hit = [];
		rasterUvTriangle([0, 0, 1, 0, 0, 1], size, true, (x, y) => hit.push([x, y]));
		expect(hit.length).toBeGreaterThan(size * size * 0.4);
		expect(hit.length).toBeLessThan(size * size * 0.6);
		// v = 0 is the bottom row when the texture flips (three's default): the corner at u = 0, v = 0 is drawn
		expect(hit.some(([x, y]) => x === 0 && y === size - 1)).toBe(true);
		expect(hit.some(([x, y]) => x === size - 1 && y === 0)).toBe(false);
		/** @type {[number, number][]} */
		const flat = [];
		rasterUvTriangle([0, 0, 1, 0, 0, 1], size, false, (x, y) => flat.push([x, y]));
		expect(flat.some(([x, y]) => x === 0 && y === 0)).toBe(true);
	});
	it('weights sum to one; a zero-area triangle draws nothing', () => {
		rasterUvTriangle([0.1, 0.1, 0.9, 0.2, 0.4, 0.8], 32, true, (_x, _y, a, b, c) => expect(a + b + c).toBeCloseTo(1, 6));
		let n = 0;
		rasterUvTriangle([0, 0, 0.5, 0.5, 1, 1], 32, true, () => n++);
		expect(n).toBe(0);
	});
});

describe('tangent frame', () => {
	const T = new THREE.Vector3(1, 0, 0), B = new THREE.Vector3(0, 1, 0), N = new THREE.Vector3(0, 0, 1);
	it('the surface normal is flat blue; a tilt shows on its own axis', () => {
		expect(tangentSpaceOf(N, T, B, N)).toEqual([0, 0, 1]);
		const [x, y, z] = tangentSpaceOf(new THREE.Vector3(0.6, 0, 0.8), T, B, N);
		expect(x).toBeCloseTo(0.6, 6);
		expect(y).toBeCloseTo(0, 6);
		expect(z).toBeCloseTo(0.8, 6);
		expect(tangentSpaceOf(new THREE.Vector3(0, -0.6, 0.8), T, B, N)[1]).toBeCloseTo(-0.6, 6);
	});
	it('solves a skewed frame exactly (what the shader draws comes back)', () => {
		const t = new THREE.Vector3(1, 0.3, 0), b = new THREE.Vector3(0.2, 0.9, 0);
		const want = new THREE.Vector3(0.3, -0.2, 0.9).normalize();
		const [x, y, z] = tangentSpaceOf(want, t, b, N);
		const back = t.clone().multiplyScalar(x).addScaledVector(b, y).addScaledVector(N, z).normalize();
		expect(back.distanceTo(want)).toBeLessThan(1e-6);
	});
	it('hemisphere directions are unit, above the surface, cosine-heavy', () => {
		const d = hemisphereDirections(64);
		let zs = 0;
		for (let i = 0; i < 64; i++) {
			expect(Math.hypot(d[i * 3], d[i * 3 + 1], d[i * 3 + 2])).toBeCloseTo(1, 5);
			expect(d[i * 3 + 2]).toBeGreaterThan(0);
			zs += d[i * 3 + 2];
		}
		expect(zs / 64).toBeCloseTo(2 / 3, 1); // the mean cosine of a cosine-weighted hemisphere
	});
});

describe('world mesh', () => {
	it('moves positions and normals by the matrix, keeps one slot\'s faces', () => {
		const g = new THREE.BoxGeometry(1, 1, 1); // six groups, one per side
		const m = new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(5, 0, 0);
		const all = worldMeshOf(g, m.elements);
		expect(all.position[0]).toBeCloseTo(5.5, 5); // the first corner (0.5, 0.5, 0.5) turned and moved
		const side = worldMeshOf(g, I, { uv: true, slotGroups: [0] });
		expect(side.index?.length).toBe(6);
		expect(side.uv?.length).toBe(g.attributes.position.count * 2);
		expect(side.tangent).toBe(null);
	});
});

describe('bake', () => {
	const size = 32;
	it('a detailed surface on top of the target gives a flat normal map and every ray hits', async () => {
		const target = worldMeshOf(plane(), I, { uv: true });
		const source = worldMeshOf(plane(8), I);
		const r = await bakeMeshMaps({ target, source, size, want: ['normal'] });
		expect(r.covered).toBe(size * size);
		expect(r.hits).toBe(r.covered);
		expect(meanOf(/** @type {any} */ (r.normal), 0)).toBeCloseTo(128, -1);
		expect(meanOf(/** @type {any} */ (r.normal), 2)).toBeGreaterThan(250);
	});
	it('a detailed surface tilted towards +u reads red; towards +v green (inverted for a glTF-style map)', async () => {
		const target = worldMeshOf(plane(), I, { uv: true });
		const tiltU = worldMeshOf(plane(8), new THREE.Matrix4().makeRotationY(0.3).elements);
		const u = await bakeMeshMaps({ target, source: tiltU, size, want: ['normal'], distance: 0.5 });
		expect(meanOf(/** @type {any} */ (u.normal), 0)).toBeGreaterThan(160);
		expect(meanOf(/** @type {any} */ (u.normal), 1)).toBeCloseTo(128, -1);
		const tiltV = worldMeshOf(plane(8), new THREE.Matrix4().makeRotationX(-0.3).elements);
		const v = await bakeMeshMaps({ target, source: tiltV, size, want: ['normal'], distance: 0.5 });
		expect(meanOf(/** @type {any} */ (v.normal), 1)).toBeGreaterThan(160);
		const gl = await bakeMeshMaps({ target, source: tiltV, size, want: ['normal'], distance: 0.5, flipY: false });
		expect(meanOf(/** @type {any} */ (gl.normal), 1)).toBeLessThan(96);
	});
	it('AO: open ground is white, ground next to a wall darkens towards it', async () => {
		const target = worldMeshOf(plane(), I, { uv: true });
		const open = await bakeMeshMaps({ target, source: target, size, want: ['ao'], aoDistance: 0.5, samples: 16 });
		expect(meanOf(/** @type {any} */ (open.ao), 0)).toBeGreaterThan(250);
		// a wall standing on the plane's +u edge, facing -X
		const wall = new THREE.PlaneGeometry(1, 1).applyMatrix4(new THREE.Matrix4().makeRotationY(-Math.PI / 2).setPosition(0.5, 0, 0.5));
		const both = worldMeshOf(mergeTwo(plane(8), wall), I);
		const r = await bakeMeshMaps({ target, source: both, size, want: ['ao'], aoDistance: 0.5, samples: 32 });
		const ao = /** @type {Uint8ClampedArray} */ (r.ao);
		const nearWall = meanOf(ao, 0, (i) => i % size >= size - 4);
		const farFromWall = meanOf(ao, 0, (i) => i % size < 4);
		expect(nearWall).toBeLessThan(farFromWall - 40);
		expect(farFromWall).toBeGreaterThan(220);
	});
	it('the same image in bands (one per worker) as in one go; the distance is found by itself', async () => {
		const target = worldMeshOf(plane(), I, { uv: true });
		const source = worldMeshOf(new THREE.SphereGeometry(0.6, 24, 12).applyMatrix4(new THREE.Matrix4().makeScale(1, 1, 0.2)), I);
		const whole = await bakeMeshMaps({ target, source, size, want: ['normal', 'ao'], samples: 8 });
		expect(whole.distance).toBeGreaterThan(0.1);
		const bands = rowBands(size, 3);
		const parts = await Promise.all(bands.map((rows) => bakeMeshMaps({ target, source, size, want: ['normal', 'ao'], samples: 8, rows })));
		expect(Array.from(mergeRowBands(parts.map((p) => /** @type {any} */ (p.normal)), bands, size))).toEqual(Array.from(/** @type {any} */ (whole.normal)));
		expect(Array.from(mergeRowBands(parts.map((p) => /** @type {any} */ (p.ao)), bands, size))).toEqual(Array.from(/** @type {any} */ (whole.ao)));
	});
});

/** two indexed geometries as one (positions + index) @param {any} a @param {any} b */
function mergeTwo(a, b) {
	const pa = a.attributes.position.array, pb = b.attributes.position.array;
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute([...pa, ...pb], 3));
	const n = pa.length / 3;
	g.setIndex([...Array.from(a.index.array), ...Array.from(b.index.array, (i) => i + n)]);
	return g;
}

describe('soft shading in vertex colours and from objects around', () => {
	const floor = () => worldMeshOf(new THREE.PlaneGeometry(4, 4, 40, 40).rotateX(-Math.PI / 2), I);
	const box = () => worldMeshOf(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), I);
	const at = (mesh, open, x, z) => {
		let best = 0, d = Infinity;
		for (let i = 0; i < open.length; i++) {
			const e = Math.hypot(mesh.position[i * 3] - x, mesh.position[i * 3 + 2] - z);
			if (e < d) (d = e), (best = i);
		}
		return open[best];
	};
	it('a floor darkens at the foot of a box that stands on it, and not far away', () => {
		const f = floor();
		const { open } = bakeVertexAo({ target: f, near: box(), aoDistance: 0.4 });
		expect(at(f, open, 0.55, 0)).toBeLessThan(0.75);
		expect(at(f, open, 1.6, 0)).toBe(1);
		const alone = bakeVertexAo({ target: f, aoDistance: 0.4 });
		expect(Math.min(...alone.open)).toBe(1);
	});
	it('the map path takes the objects around too', async () => {
		const target = worldMeshOf(new THREE.PlaneGeometry(2, 2, 2, 2), I, { uv: true });
		const wall = worldMeshOf(new THREE.BoxGeometry(0.4, 2, 1), I);
		const job = { target, source: target, size: 64, want: ['ao'], aoDistance: 0.5, samples: 32 };
		const own = await bakeMeshMaps(job);
		const shaded = await bakeMeshMaps({ ...job, near: wall });
		expect(meanOf(own.ao, 0)).toBeCloseTo(255, 0);
		expect(meanOf(shaded.ao, 0)).toBeLessThan(235);
	});
	it('a plain box is too coarse for vertex colours, a divided one is not', () => {
		expect(coarseShare(box(), 0.17)).toBe(1);
		expect(coarseShare(worldMeshOf(new THREE.BoxGeometry(1, 1, 1, 12, 12, 12), I), 0.17)).toBe(0);
	});
});
