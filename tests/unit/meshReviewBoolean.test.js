// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// fw-mesh-review scout: BOOLEANS (meshBooleanCore + the meshBoolean wrapper, three-bvh-csg 0.0.18) and SIMPLIFY
// (meshSimplify -> decimateCore -> meshoptimizer 1.3.0). Every BUG-C<n> asserts the CORRECT behaviour, so it is red
// at this commit; `holds` are passing probes. Each scene is a named fixture function. Timings are logged, never asserted.
// Topology is judged two ways: `openEdgeCount` (the app's own 1e-4 welded-key rule) and the mesh kernel's
// topologyReport() after import with the app's kernel weld ({key: 1e4}, meshSession.SESSION_WELD / opMesh.OP_WELD).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import * as csg from 'three-bvh-csg';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import { get } from 'svelte/store';

vi.mock('$lib/objectActions', () => ({ moveObjectToGroup: () => {}, duplicateObject: () => null, deleteObjectsByUuid: () => {} }));
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());

const { booleanGeometry, openEdgeCount } = await import('$lib/meshBooleanCore.js');
const { readTriangles } = await import('$lib/meshSoup.js');
const { fromBufferGeometry } = await import('$lib/meshKernel/index.js');
const { simplifyGeometryData } = await import('$lib/meshSimplify.js');
const { storeFaces, readStoredFaces } = await import('$lib/meshTopology.js');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const { booleanObjectsResult } = await import('$lib/meshBoolean.js');

// ---------------------------------------------------------------- measuring
const vol = (tris) => {
	let v = 0;
	for (const t of tris) v += t[0].dot(new THREE.Vector3().crossVectors(t[1], t[2])) / 6;
	return v;
};
const M = (x = 0, y = 0, z = 0, sx = 1, sy = sx, sz = sx, q = new THREE.Quaternion()) =>
	new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, sy, sz));
const box = (s = 1) => new THREE.BoxGeometry(s, s, s);
function posOnly(g) {
	const p = new THREE.BufferGeometry();
	p.setAttribute('position', g.getAttribute('position'));
	if (g.index) p.setIndex(g.index);
	return p;
}
/** kernel topology after import with the app's weld (key 1e4) or exact (weld 0) */
function topo(g, weld = { key: 1e4 }) {
	const { mesh } = fromBufferGeometry(posOnly(g), { weld });
	return mesh.topologyReport();
}
function quality(tris) {
	let minAngle = 180;
	let zero = 0;
	for (const [a, b, c] of tris) {
		const area = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).length() / 2;
		const L = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
		if (area <= 1e-9 * L * L) zero++;
		for (const [p, q, r] of [[a, b, c], [b, c, a], [c, a, b]]) {
			const u = q.clone().sub(p), w = r.clone().sub(p);
			if (u.lengthSq() && w.lengthSq()) minAngle = Math.min(minAngle, (u.angleTo(w) * 180) / Math.PI);
		}
	}
	return { minAngle, zero };
}
/** run the pure core and measure; `scale` = the fixture's length unit (volumes compared relative to scale^3) */
function run(fx, op, lib = csg) {
	const t0 = performance.now();
	const g = booleanGeometry(lib, fx.a, fx.ma, fx.b, fx.mb, op);
	const ms = performance.now() - t0;
	const tris = readTriangles(g);
	const t = tris.length ? topo(g) : { closed: true, manifold: true, boundaryEdges: 0, nonManifoldEdges: 0, components: 0 };
	const s3 = (fx.scale ?? 1) ** 3;
	return { g, tris, ms, n: tris.length, vol: vol(tris) / s3, open: openEdgeCount(tris), ...quality(tris), ...t };
}
const shape = (r) => ({ n: r.n, vol: +r.vol.toPrecision(6), open: r.open, closed: r.closed, boundary: r.boundaryEdges, nonManifold: r.nonManifoldEdges, components: r.components, minAngle: +r.minAngle.toFixed(3), zero: r.zero });

// ---------------------------------------------------------------- reproducing scenes (fixtures)
/** two unit cubes overlapping by a 0.5 cube corner: union 1.875, subtract 0.875, intersect 0.125 */
const overlapCubes = () => ({ a: box(), ma: M(), b: box(), mb: M(0.5, 0.5, 0.5) });
/** two unit cubes sharing the x = 0.5 face exactly */
const sharedFaceCubes = () => ({ a: box(), ma: M(), b: box(), mb: M(1, 0, 0) });
/** a 0.5 cube sitting flush on top of a unit cube */
const flushCubes = () => ({ a: box(), ma: M(), b: box(0.5), mb: M(0, 0.75, 0) });
/** the same cube twice at the same place (and: a cube minus itself) */
const sameCubes = () => ({ a: box(), ma: M(), b: box(), mb: M() });
/** touching along an edge / at a vertex */
const edgeTouchCubes = () => ({ a: box(), ma: M(), b: box(), mb: M(1, 1, 0) });
const vertexTouchCubes = () => ({ a: box(), ma: M(), b: box(), mb: M(1, 1, 1) });
/** a 0.5 cube strictly inside a unit cube: subtract = a cavity (two shells), 0.875 */
const cubeInsideCube = () => ({ a: box(), ma: M(), b: box(0.5), mb: M() });
/** overlapCubes with the CUTTER mirrored on x (scale -1, 1, 1): same world solid, winding flipped by the matrix */
const mirroredCutter = () => ({ a: box(), ma: M(), b: box(), mb: M(0.5, 0.5, 0.5, -1, 1, 1) });
/** overlapCubes with the TARGET mirrored on x */
const mirroredTarget = () => ({ a: box(), ma: M(0, 0, 0, -1, 1, 1), b: box(), mb: M(0.5, 0.5, 0.5) });
/** overlapCubes with the cutter's triangles wound inside-out (signed volume -1, e.g. after a Flip) */
function invertedCutter() {
	const b = box();
	b.index.array.reverse();
	return { a: box(), ma: M(), b, mb: M(0.5, 0.5, 0.5) };
}
/** overlapCubes 1e4 units from the origin */
const farCubes = () => ({ a: box(), ma: M(1e4, 1e4, 1e4), b: box(), mb: M(1e4 + 0.5, 1e4 + 0.5, 1e4 + 0.5) });
/** overlapCubes at size s (1e-3 = millimetre parts, 1e-4 = 0.1 mm) */
const tinyCubes = (s) => ({ a: box(s), ma: M(), b: box(s), mb: M(s / 2, s / 2, s / 2), scale: s });
/** two unit cubes offset 0.5 on x, the cutter turned 1e-5 rad about y: near-coplanar top/bottom/front/back faces */
function nearCoplanarRotated() {
	const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 1e-5);
	return { a: box(), ma: M(), b: box(), mb: M(0.5, 0, 0, 1, 1, 1, q) };
}
/** non-uniform scales on both: A = 2 x 0.5 x 1 box, B = 1 x 3 x 1 at (0.5, 0.5, 0.5) */
const nonUniformScaled = () => ({ a: box(), ma: M(0, 0, 0, 2, 0.5, 1), b: box(), mb: M(0.5, 0.5, 0.5, 1, 3, 1) });
/** unwelded flat-shaded cubes (non-indexed, 36 corners each) */
const unweldedCubes = () => ({ a: box().toNonIndexed(), ma: M(), b: box().toNonIndexed(), mb: M(0.5, 0.5, 0.5) });
/** a target whose positions are KHR_mesh_quantization-style Int16 normalized, node scale 2; cutter = unit cube at (1,1,1).
 * World: a 2-cube (-1..1) minus a 0.5^3 corner => local volume (8 - 0.125) / 8 = 0.984375 */
function quantizedTarget() {
	const a = box();
	const src = a.getAttribute('position').array;
	const i16 = new Int16Array(src.length);
	for (let i = 0; i < src.length; i++) i16[i] = Math.round(src[i] * 32767);
	a.setAttribute('position', new THREE.BufferAttribute(i16, 3, true));
	return { a, ma: M(0, 0, 0, 2), b: box(), mb: M(1, 1, 1) };
}
/** a target with interleaved position/normal/uv (what some GLTF files give) */
function interleavedTarget() {
	const il = box().toNonIndexed();
	const p = il.getAttribute('position').array, n = il.getAttribute('normal').array, u = il.getAttribute('uv').array;
	const buf = new Float32Array((p.length / 3) * 8);
	for (let i = 0; i < p.length / 3; i++) buf.set([p[3 * i], p[3 * i + 1], p[3 * i + 2], n[3 * i], n[3 * i + 1], n[3 * i + 2], u[2 * i], u[2 * i + 1]], i * 8);
	const ib = new THREE.InterleavedBuffer(buf, 8);
	const a = new THREE.BufferGeometry();
	a.setAttribute('position', new THREE.InterleavedBufferAttribute(ib, 3, 0));
	a.setAttribute('normal', new THREE.InterleavedBufferAttribute(ib, 3, 3));
	a.setAttribute('uv', new THREE.InterleavedBufferAttribute(ib, 2, 6));
	return { a, ma: M(), b: box(), mb: M(0.5, 0.5, 0.5) };
}
/** a cutter that is two overlapping unit cubes in ONE geometry (what merging two objects gives); target = 2-cube at x=1.
 * Correct subtract: 8 - (cutter union inside A) = 8 - (0.5 + 0.8 - 0.5*0.7*0.7) = 6.945 */
function selfIntersectingCutter() {
	const a1 = box().toNonIndexed(), b1 = box().toNonIndexed().translate(0.3, 0.3, 0.3);
	const pa = a1.getAttribute('position').array, pb = b1.getAttribute('position').array;
	const pos = new Float32Array(pa.length + pb.length);
	pos.set(pa);
	pos.set(pb, pa.length);
	const b = new THREE.BufferGeometry();
	b.setAttribute('position', new THREE.BufferAttribute(pos, 3));
	return { a: box(2), ma: M(1, 0, 0), b, mb: M() };
}
/** open inputs */
const planeCutter = () => ({ a: box(), ma: M(), b: new THREE.PlaneGeometry(3, 3), mb: M() });
/** a 2-cube bored by 8 cylinders (r 0.3, 24 sides) at irrational angles, each cut on the previous result */
function boredBlockChain(lib = csg, steps = 8) {
	let g = box(2);
	const out = [];
	for (let k = 0; k < steps; k++) {
		const c = new THREE.CylinderGeometry(0.3, 0.3, 3, 24);
		const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(k * 0.37, k * 0.71, 0));
		const t0 = performance.now();
		g = booleanGeometry(lib, g, M(), c, M(Math.sin(k) * 0.7, Math.cos(k * 1.3) * 0.7, 0, 1, 1, 1, q), 'subtract');
		const tris = readTriangles(g);
		out.push({ k, ms: performance.now() - t0, n: tris.length, vol: vol(tris), open: openEdgeCount(tris), ...quality(tris) });
	}
	return out;
}
/** two 20k-triangle spheres, centres 0.61 apart */
const sphere20kPair = () => ({ a: new THREE.SphereGeometry(1, 128, 80), ma: M(), b: new THREE.SphereGeometry(1, 128, 80), mb: M(0.6, 0.1, 0.05) });
/** the library's experimental CDT clipping (fix-direction probe only; the app does not set it) */
class CDTEvaluator extends csg.Evaluator {
	constructor() {
		super();
		this.useCDTClipping = true;
	}
}
const csgCDT = { ...csg, Evaluator: CDTEvaluator };

// ---------------------------------------------------------------- the app wrapper harness (real stores, history, commit)
let group;
beforeEach(() => {
	group = new THREE.Group();
	objectsGroup.set(group);
	peers.set({ send: () => {} });
	history.undoStack.set([]);
	history.redoStack?.set?.([]);
});
function sceneMesh(geometry, matrix = M(), material = new THREE.MeshStandardMaterial()) {
	const m = new THREE.Mesh(geometry, material);
	matrix.decompose(m.position, m.quaternion, m.scale);
	group.add(m);
	m.updateMatrixWorld(true);
	return m;
}
/** a red, non-indexed unit cube (vertex colours) */
function colouredCube() {
	const g = box().toNonIndexed();
	g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 3).map((_, i) => (i % 3 === 0 ? 1 : 0)), 3));
	return g;
}
/** a 16-sided cylinder (non-indexed) whose stored partition makes each CAP one 16-triangle n-gon and each side a quad */
function cylinderWithNgonCaps() {
	const g = new THREE.CylinderGeometry(0.5, 0.5, 1, 16, 1).toNonIndexed();
	const tris = readTriangles(g);
	const faces = [];
	const top = [], bottom = [];
	for (let i = 0; i < tris.length; i++) {
		const ys = tris[i].map((v) => v.y);
		if (ys.every((y) => Math.abs(y - 0.5) < 1e-6)) top.push(i);
		else if (ys.every((y) => Math.abs(y + 0.5) < 1e-6)) bottom.push(i);
	}
	const side = [...tris.keys()].filter((i) => !top.includes(i) && !bottom.includes(i));
	for (let i = 0; i < side.length; i += 2) faces.push([side[i], side[i + 1]]);
	faces.push(top, bottom);
	expect(storeFaces(g, faces)).toBe(true);
	return g;
}
/** a unit cube (non-indexed) with its 6 faces stored as quads */
function cubeWithStoredQuads() {
	const g = box().toNonIndexed();
	expect(storeFaces(g, [[0, 1], [2, 3], [4, 5], [6, 7], [8, 9], [10, 11]])).toBe(true);
	return g;
}
const keyOf = (v) => `${Math.round(v.x * 1e4)},${Math.round(v.y * 1e4)},${Math.round(v.z * 1e4)}`;
const normalOf = (t) => new THREE.Vector3().crossVectors(t[1].clone().sub(t[0]), t[2].clone().sub(t[0])).normalize();

// ---------------------------------------------------------------- simplify fixtures
/** a closed sphere welded by position only (no uv seam) */
function weldedSphere() {
	const s = new THREE.SphereGeometry(1, 64, 48);
	s.deleteAttribute('uv');
	s.deleteAttribute('normal');
	return mergeVertices(s);
}
const torusKnot = () => new THREE.TorusKnotGeometry(1, 0.3, 256, 32);
/** the stock textured UV sphere: indexed, a uv SEAM meridian and split poles */
const uvSphere = () => new THREE.SphereGeometry(1, 64, 48);
/** the textured sphere as a triangle soup (non-indexed, with uvs): what a mesh edit commits */
const uvSphereSoup = () => new THREE.SphereGeometry(1, 64, 48).toNonIndexed();
/** a flat-shaded INDEXED sphere: every triangle owns its 3 vertices (how many exporters write hard-edged meshes) */
function flatShadedIndexedSphere() {
	const s = new THREE.SphereGeometry(1, 64, 48).toNonIndexed();
	s.deleteAttribute('uv');
	s.computeVertexNormals();
	s.setIndex([...Array(s.getAttribute('position').count).keys()]);
	return s;
}
function bumpyPlane() {
	const g = new THREE.PlaneGeometry(2, 2, 48, 48);
	g.deleteAttribute('uv');
	g.deleteAttribute('normal');
	const p = g.getAttribute('position');
	for (let i = 0; i < p.count; i++) p.setZ(i, 0.2 * Math.sin(p.getX(i) * 3) * Math.cos(p.getY(i) * 2));
	return g;
}
function twoMaterialSphere() {
	const s = weldedSphere();
	const n = s.index.count;
	const half = Math.floor(n / 6) * 3;
	s.addGroup(0, half, 0);
	s.addGroup(half, n - half, 1);
	return s;
}
function borderKeys(g) {
	const use = new Map();
	for (const t of readTriangles(g))
		for (let e = 0; e < 3; e++) {
			const a = keyOf(t[e]), b = keyOf(t[(e + 1) % 3]);
			const k = a < b ? a + '|' + b : b + '|' + a;
			use.set(k, (use.get(k) || 0) + 1);
		}
	const out = new Set();
	for (const [k, n] of use) if (n === 1) for (const v of k.split('|')) out.add(v);
	return out;
}
function dataOf(g) {
	const attributes = {};
	for (const [name, a] of Object.entries(g.attributes)) attributes[name] = { array: a.array, itemSize: a.itemSize };
	return { attributes, index: g.index ? Uint32Array.from(g.index.array) : null, groups: g.groups.map((x) => ({ ...x })) };
}
function geomOf(data) {
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(data.attributes.position.array), 3));
	if (data.index) g.setIndex(new THREE.BufferAttribute(Uint32Array.from(data.index), 1));
	return g;
}
function simp(make, pct) {
	const before = readTriangles(make());
	const v0 = vol(before);
	const r = simplifyGeometryData(MeshoptSimplifier, dataOf(make()), { percent: pct });
	const g = geomOf(r.data);
	const tris = readTriangles(g);
	const t = topo(g);
	return { before: before.length, after: tris.length, want: Math.round((before.length * pct) / 100), volErr: +((vol(tris) - v0) / v0).toFixed(4), open: openEdgeCount(tris), zero: quality(tris).zero, minAngle: +quality(tris).minAngle.toFixed(3), wind: t.windingConflicts, nonManifold: t.nonManifoldEdges, err: +r.error.toFixed(4) };
}

// =====================================================================================================================
describe('holds', () => {
	it('control: overlapping cubes — analytic volumes, closed, manifold, no zero-area triangles', () => {
		for (const [op, want] of [['union', 1.875], ['subtract', 0.875], ['intersect', 0.125]]) {
			const r = run(overlapCubes(), op);
			console.log('overlapCubes', op, JSON.stringify(shape(r)), Math.round(r.ms) + 'ms');
			expect(r.vol).toBeCloseTo(want, 5);
			expect(r.open).toBe(0);
			expect(r.closed && r.manifold).toBe(true);
			expect(r.zero).toBe(0);
			// exact weld too: the T-junction repair puts every split corner on the exact T vertex
			expect(topo(r.g, 0).closed).toBe(true);
		}
	});
	it('coplanar: shared face, flush, same place, cube minus itself', () => {
		const cases = [
			[sharedFaceCubes, 'union', 2, 1], [sharedFaceCubes, 'subtract', 1, 1], [sharedFaceCubes, 'intersect', 0, 0],
			[flushCubes, 'union', 1.125, 1], [flushCubes, 'subtract', 1, 1], [flushCubes, 'intersect', 0, 0],
			[sameCubes, 'union', 1, 1], [sameCubes, 'subtract', 0, 0], [sameCubes, 'intersect', 1, 1]
		];
		for (const [fx, op, want, comps] of cases) {
			const r = run(fx(), op);
			console.log(fx.name, op, JSON.stringify(shape(r)));
			expect(r.vol).toBeCloseTo(want, 5);
			expect(r.open).toBe(0);
			expect(r.closed).toBe(true);
			expect(r.components).toBe(comps);
		}
	});
	it('touching: edge-on-edge and vertex-on-vertex give the mathematically right (non-manifold where it must be) result', () => {
		const e = run(edgeTouchCubes(), 'union');
		const v = run(vertexTouchCubes(), 'union');
		console.log('edgeTouch union', JSON.stringify(shape(e)), 'vertexTouch union', JSON.stringify(shape(v)));
		expect(e.vol).toBeCloseTo(2, 5);
		expect(e.nonManifoldEdges).toBe(1); // the shared edge carries 4 faces: right for two cubes touching on an edge
		expect(v.vol).toBeCloseTo(2, 5);
		expect(v.closed).toBe(true);
		for (const fx of [edgeTouchCubes, vertexTouchCubes]) {
			expect(run(fx(), 'subtract').vol).toBeCloseTo(1, 5);
			expect(run(fx(), 'intersect').n).toBe(0);
		}
	});
	it('cubeInsideCube: subtract leaves a cavity — two closed shells, 0.875', () => {
		const r = run(cubeInsideCube(), 'subtract');
		console.log('cubeInsideCube subtract', JSON.stringify(shape(r)));
		expect(r.vol).toBeCloseTo(0.875, 5);
		expect(r.closed).toBe(true);
		expect(r.components).toBe(2);
	});
	it('far from the origin (1e4), unwelded inputs, interleaved attributes, non-uniform scale: right volume, closed (app weld)', () => {
		const cases = [[farCubes, 0.875], [unweldedCubes, 0.875], [interleavedTarget, 0.875], [nonUniformScaled, 0.75]];
		for (const [fx, want] of cases) {
			const r = run(fx(), 'subtract');
			console.log(fx.name, 'subtract', JSON.stringify(shape(r)), 'exact-weld closed:', topo(r.g, 0).closed);
			expect(r.vol).toBeCloseTo(want, 4);
			expect(r.open).toBe(0);
			expect(r.closed).toBe(true);
		}
	});
	it('millimetre parts (1e-3): right volume, closed under the app weld', () => {
		const r = run(tinyCubes(1e-3), 'subtract');
		console.log('tinyCubes(1e-3) subtract', JSON.stringify(shape(r)), 'exact-weld closed:', topo(r.g, 0).closed);
		expect(r.vol).toBeCloseTo(0.875, 4);
		expect(r.closed).toBe(true);
	});
	it('timing: two 20k-triangle spheres (logged, not asserted)', () => {
		for (const op of ['union', 'subtract', 'intersect']) {
			const r = run(sphere20kPair(), op);
			console.log('sphere20kPair', op, Math.round(r.ms) + 'ms', JSON.stringify(shape(r)));
		}
	}, 30000); // logged, not asserted: the default 5 s is too short on a loaded host
	it('wrapper: an empty result is refused with a reason (cube minus itself; disjoint intersect), nothing recorded', async () => {
		const a = sceneMesh(box());
		const b = sceneMesh(box());
		const r = await booleanObjectsResult(a.uuid, b.uuid, 'subtract');
		expect(r).toEqual({ ok: false, error: 'Nothing left: the second object swallows the first' });
		const c = sceneMesh(box(), M(5, 0, 0));
		const r2 = await booleanObjectsResult(a.uuid, c.uuid, 'intersect');
		expect(r2).toEqual({ ok: false, error: 'Nothing left: the two objects do not overlap' });
		expect(get(history.undoStack).length).toBe(0);
	});
	it('wrapper: both inputs textured keeps a full UV set; an open cutter is reported in the note', async () => {
		const a = sceneMesh(box());
		const b = sceneMesh(box(), M(0.5, 0.5, 0.5));
		const r = await booleanObjectsResult(a.uuid, b.uuid, 'subtract');
		expect(r.ok).toBe(true);
		expect(get(history.undoStack).length).toBe(1);
		expect(a.geometry.getAttribute('uv').count).toBe(a.geometry.getAttribute('position').count);
		const c = sceneMesh(box());
		const p = sceneMesh(new THREE.PlaneGeometry(3, 3));
		const r2 = await booleanObjectsResult(c.uuid, p.uuid, 'subtract');
		console.log('planeCutter via wrapper', JSON.stringify(r2));
		expect(r2.ok && r2.openEdges > 0 && /inputs were not closed/.test(r2.note)).toBe(true);
	});
	it('simplify: a welded closed sphere and a torus knot at 50/10/1 % stay closed, hit the target, keep volume', async () => {
		await MeshoptSimplifier.ready;
		for (const make of [weldedSphere, torusKnot])
			for (const pct of [50, 10, 1]) {
				const s = simp(make, pct);
				console.log('simplify', make.name, pct + '%', JSON.stringify(s));
				expect(s.after).toBeLessThanOrEqual(Math.ceil(s.want * 1.05));
				expect(s.open).toBe(0);
				expect(s.zero).toBe(0);
				expect(s.wind).toBe(0);
				expect(Math.abs(s.volErr)).toBeLessThan(pct === 1 ? 0.4 : 0.05);
			}
	});
	it('simplify: an open border stays where it was; a material border stays sealed', async () => {
		await MeshoptSimplifier.ready;
		const g = bumpyPlane();
		const border0 = borderKeys(g);
		const r = simplifyGeometryData(MeshoptSimplifier, dataOf(g), { percent: 10 });
		const out = geomOf(r.data);
		console.log('bumpyPlane 10%', r.data.index.length / 3, 'of', g.index.count / 3);
		for (const k of borderKeys(out)) expect(border0.has(k)).toBe(true);
		const s = twoMaterialSphere();
		const r2 = simplifyGeometryData(MeshoptSimplifier, dataOf(s), { percent: 20 });
		expect(r2.data.groups.map((x) => x.materialIndex)).toEqual([0, 1]);
		expect(openEdgeCount(readTriangles(geomOf(r2.data)))).toBe(0);
	});
});

// =====================================================================================================================
describe('bugs (red at v1.92.1)', () => {
	it('BUG-C1: a MIRRORED operand (negative scale) gives the wrong solid — union of overlapping cubes has volume 0', () => {
		const want = { union: 1.875, subtract: 0.875, intersect: 0.125 };
		const got = [];
		for (const fx of [mirroredCutter, mirroredTarget])
			for (const op of ['union', 'subtract', 'intersect']) {
				const r = run(fx(), op);
				got.push({ case: fx.name + ' ' + op, vol: +r.vol.toFixed(4), open: r.open });
			}
		console.log('BUG-C1', JSON.stringify(got));
		expect(got).toEqual(got.map((x) => ({ case: x.case, vol: want[x.case.split(' ')[1]], open: 0 })));
	});

	it('BUG-C2: an inside-out (negative-volume) operand is not detected or fixed — union gives volume 0, open', () => {
		const r = run(invertedCutter(), 'union');
		console.log('BUG-C2 invertedCutter union', JSON.stringify(shape(r)));
		expect({ vol: +r.vol.toFixed(4), open: r.open }).toEqual({ vol: 1.875, open: 0 });
		expect(r.g.userData.boolean.notes.join('; ')).toMatch(/cutter was inside out .*turned right way out/);
	});

	it('BUG-C3: quantized (Int16 normalized) positions give the wrong solid', () => {
		const r = run(quantizedTarget(), 'subtract');
		console.log('BUG-C3 quantizedTarget subtract', JSON.stringify(shape(r)));
		// K14: the exact volume of the QUANTIZED cube (round(+-0.5 * 32767) / 32767 is 16384 and -16383: the cube sits
		// 1.5e-5 off centre), not of the float cube it was made from — 0.984372, where the float cube gives 0.984375.
		// To 5 places: three-bvh-csg itself (either splitter) puts one cut corner 3e-5 off that 1.5e-5 offset (-1e-6 volume)
		const hi = 16384 / 32767, lo = -16383 / 32767;
		expect(r.vol).toBeCloseTo((hi - lo) ** 3 - (hi - 0.25) ** 3, 5);
		expect(r.open).toBe(0);
	});

	it('BUG-C4: chained cuts on closed inputs open the mesh — cracks, non-manifold edges and zero-area triangles accumulate', () => {
		const chain = boredBlockChain();
		for (const s of chain) console.log('BUG-C4 boredBlockChain', s.k, Math.round(s.ms) + 'ms', JSON.stringify({ n: s.n, vol: +s.vol.toFixed(5), open: s.open, minAngle: +s.minAngle.toFixed(3), zero: s.zero }));
		const cdt = boredBlockChain(csgCDT);
		console.log('BUG-C4 same chain with useCDTClipping (fix-direction probe)', JSON.stringify(cdt.map((s) => ({ k: s.k, n: s.n, vol: +s.vol.toFixed(5), open: s.open, zero: s.zero }))));
		expect(chain.map((s) => s.open)).toEqual(chain.map(() => 0));
	});

	it('BUG-C5: two closed 20k-triangle spheres give an open result (hundreds of open edges)', () => {
		const r = run(sphere20kPair(), 'subtract');
		const c = run(sphere20kPair(), 'subtract', csgCDT);
		console.log('BUG-C5 sphere20kPair subtract', Math.round(r.ms) + 'ms', JSON.stringify(shape(r)), 'CDT:', Math.round(c.ms) + 'ms', JSON.stringify(shape(c)));
		expect({ open: r.open, zero: r.zero }).toEqual({ open: 0, zero: 0 });
	});

	it('BUG-C6: a near-coplanar cutter (turned 1e-5 rad) gives an open result with 0-degree slivers', () => {
		const r = run(nearCoplanarRotated(), 'subtract');
		console.log('BUG-C6 nearCoplanarRotated subtract', JSON.stringify(shape(r)));
		expect({ open: r.open, closed: r.closed }).toEqual({ open: 0, closed: true });
	});

	it('BUG-C7: a self-intersecting cutter (two merged overlapping cubes) gives the wrong volume and holes, with no warning', () => {
		const r = run(selfIntersectingCutter(), 'subtract');
		console.log('BUG-C7 selfIntersectingCutter subtract', JSON.stringify(shape(r)));
		expect({ vol: +r.vol.toFixed(3), open: r.open }).toEqual({ vol: 6.945, open: 0 });
		// K14: and it SAYS so, in words a person and the agent can act on
		expect(r.g.userData.boolean.notes.join('; ')).toMatch(/cutter is made of 2 overlapping pieces .*merged \(union\) first/);
	});

	it('BUG-C8: 0.1 mm parts (1e-4) — the absolute 1e-4 weld / T-junction tolerance reports a closed union as open', () => {
		const r = run(tinyCubes(1e-4), 'union');
		console.log('BUG-C8 tinyCubes(1e-4) union', JSON.stringify(shape(r)));
		expect({ vol: +r.vol.toFixed(4), open: r.open }).toEqual({ vol: 1.875, open: 0 });
	});

	it('BUG-C9: wrapper — vertex colours of the target are wiped to white by any boolean', async () => {
		const a = sceneMesh(colouredCube());
		const b = sceneMesh(box(), M(0.5, 0.5, 0.5));
		const r = await booleanObjectsResult(a.uuid, b.uuid, 'subtract');
		expect(r.ok).toBe(true);
		const col = a.geometry.getAttribute('color');
		let red = 0;
		for (let i = 0; i < (col?.count ?? 0); i++) if (col.getX(i) === 1 && col.getY(i) === 0 && col.getZ(i) === 0) red++;
		console.log('BUG-C9 colours after subtract: red corners', red, 'of', col?.count);
		expect(red).toBe(a.geometry.getAttribute('position').count);
	});

	it("BUG-C10: wrapper — textured target minus an UNtextured cutter: the target's UVs are carried by index onto unrelated corners", async () => {
		const a = sceneMesh(box().toNonIndexed());
		const cutter = box();
		cutter.deleteAttribute('uv');
		const b = sceneMesh(cutter, M(0.5, 0.5, 0.5));
		const before = new Map();
		for (const t of readTriangles(a.geometry)) if (t.every((v) => Math.abs(v.x + 0.5) < 1e-6)) t.forEach((v, c) => before.set(keyOf(v), t.uv[c].join(',')));
		const r = await booleanObjectsResult(a.uuid, b.uuid, 'subtract');
		expect(r.ok).toBe(true);
		const bad = [];
		for (const t of readTriangles(a.geometry))
			if (t.every((v) => Math.abs(v.x + 0.5) < 1e-6))
				t.forEach((v, c) => {
					if (before.has(keyOf(v)) && (!t.uv || t.uv[c].join(',') !== before.get(keyOf(v)))) bad.push(keyOf(v) + ' uv ' + (t.uv?.[c] ?? 'none') + ' was ' + before.get(keyOf(v)));
				});
		console.log('BUG-C10 far-face corners that existed before and now carry a different uv:', bad.length, JSON.stringify(bad.slice(0, 3)));
		expect(bad).toEqual([]);
	});

	it('BUG-C11: wrapper — the stored n-gon partition of the UNTOUCHED parts is dropped (a cylinder cap n-gon is lost)', async () => {
		const a = sceneMesh(cylinderWithNgonCaps());
		const b = sceneMesh(box(0.3), M(0.5, 0, 0)); // nicks the side wall only; both caps untouched
		const r = await booleanObjectsResult(a.uuid, b.uuid, 'subtract');
		expect(r.ok).toBe(true);
		const tris = readTriangles(a.geometry);
		const top = [...tris.keys()].filter((i) => tris[i].every((v) => Math.abs(v.y - 0.5) < 1e-6));
		const faces = readStoredFaces(a.geometry);
		const capFace = faces?.find((f) => f.includes(top[0]));
		console.log('BUG-C11 stored partition after subtract:', faces ? faces.length + ' faces' : 'NONE', '| top-cap triangles', top.length, '| cap face size', capFace?.length);
		expect(capFace?.slice().sort((x, y) => x - y) ?? 'no stored face').toEqual(top);
	});

	it('BUG-C12: wrapper — when the result has the same triangle count as the target, the OLD partition is carried onto unrelated triangles', async () => {
		const a = sceneMesh(cubeWithStoredQuads());
		const b = sceneMesh(box(3), M(0.5, 0.5, 0)); // union with an enclosing box = the 3-box: 12 triangles, same count as the target
		const r = await booleanObjectsResult(a.uuid, b.uuid, 'union');
		expect(r.ok).toBe(true);
		const tris = readTriangles(a.geometry);
		const faces = readStoredFaces(a.geometry);
		const bent = (faces ?? []).filter((f) => f.some((i) => normalOf(tris[i]).dot(normalOf(tris[f[0]])) < 0.999));
		console.log('BUG-C12 result triangles', tris.length, '| stored faces', faces?.length, '| faces joining non-coplanar triangles', bent.length, JSON.stringify(bent));
		expect(bent).toEqual([]);
	});

	it('BUG-C13: simplify — a flat-shaded INDEXED mesh is a silent no-op (every edge is a locked border)', async () => {
		await MeshoptSimplifier.ready;
		const s = simp(flatShadedIndexedSphere, 50);
		console.log('BUG-C13 flatShadedIndexedSphere 50%', JSON.stringify(s));
		expect(s.after).toBeLessThanOrEqual(Math.ceil(s.want * 1.1));
	});

	it('BUG-C14: simplify — a uv-seamed sphere at 1 % collapses (most of its volume gone, target missed 4x)', async () => {
		await MeshoptSimplifier.ready;
		const s = simp(uvSphere, 1);
		const w = simp(weldedSphere, 1);
		console.log('BUG-C14 uvSphere 1%', JSON.stringify(s), '| same sphere welded:', JSON.stringify(w));
		expect(Math.abs(s.volErr)).toBeLessThan(0.4);
	});

	it('BUG-C15: simplify — the textured sphere as a soup at 1 % turns a closed mesh non-manifold', async () => {
		await MeshoptSimplifier.ready;
		const s = simp(uvSphereSoup, 1);
		console.log('BUG-C15 uvSphereSoup 1%', JSON.stringify(s));
		expect({ open: s.open, nonManifold: s.nonManifold }).toEqual({ open: 0, nonManifold: 0 });
	});
});
