// fw-mesh-kernel stage 1c (channel half): the `__edges` channel on a geometry (DESIGN K9 + K-S).
// Store / read / carry / apply, the meshgeo `edges` field, the save-time stamp, the load gate (sceneSchema),
// the save / wire key lists, and a kernel operator carrying a mark through the op mesh.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import * as ops from '$lib/meshOps/index.js';
import {
	storeEdges,
	readStoredEdges,
	clearStoredEdges,
	carryEdges,
	applyEdges,
	dropStaleEdgesJson,
	positionsHash,
	edgesStamp
} from '$lib/meshTopology.js';
import {
	edgesWireFields
} from '$lib/meshTopologyEdit.js';
import { validateObjectJson } from '$lib/sceneSchema.js';
import { meshNormals, smoothWeldedNormals } from '$lib/meshGeoApply.js';
import { scrubUserData } from '$lib/userDataKeys.js';

const SHARP = 0x200;
const SEAM = 0x100;
const box = () => new THREE.BoxGeometry(1, 1, 1).toNonIndexed();

/** a side's two end positions, order-free, with its value @param {ArrayLike<number>} P @param {any} edges */
function sides(P, edges) {
	const out = new Set();
	const key = (/** @type {number} */ c) => [P[c * 3], P[c * 3 + 1], P[c * 3 + 2]].map((v) => v.toFixed(4)).join(',');
	for (let i = 0; i < edges.at.length; i++) {
		const c = Number(edges.at[i]);
		const t = Math.floor(c / 3);
		const d = t * 3 + ((c - t * 3 + 1) % 3);
		out.add([key(c), key(d)].sort().join('|') + ':' + Number(edges.val[i]));
	}
	return out;
}

/** the first corner of a triangle whose three corners all sit at y = `y` @param {any} g @param {number} y */
function cornerAtY(g, y) {
	const P = g.getAttribute('position').array;
	for (let t = 0; t < P.length / 9; t++)
		if ([0, 1, 2].every((k) => Math.abs(P[(t * 3 + k) * 3 + 1] - y) < 1e-6)) return t * 3;
	return -1;
}

describe('__edges store / read', () => {
	it('round-trips plain lists, typed arrays and the wire buffers', () => {
		const g = box();
		expect(storeEdges(g, { at: [0, 7], val: [200, SHARP | SEAM] })).toBe(true);
		expect(readStoredEdges(g)).toEqual({ at: [0, 7], val: [200, SHARP | SEAM] });
		const typed = { at: Uint32Array.from([3]), val: Uint16Array.from([SEAM]) };
		expect(storeEdges(g, typed)).toBe(true);
		expect(readStoredEdges(g)).toEqual({ at: [3], val: [SEAM] });
		expect(storeEdges(g, { at: typed.at.buffer, val: typed.val.buffer })).toBe(true);
		expect(readStoredEdges(g)).toEqual({ at: [3], val: [SEAM] });
	});

	it('refuses (and clears on) a channel that does not fit', () => {
		const g = box(); // 12 triangles, 36 corners
		const bad = [
			{ at: [36], val: [1] }, // corner out of range
			{ at: [-1], val: [1] },
			{ at: [1.5], val: [1] },
			{ at: [2, 2], val: [1, 2] }, // one corner twice
			{ at: [2], val: [0] }, // no mark
			{ at: [2], val: [0x400] }, // a bit past sharp
			{ at: [2, 3], val: [1] }, // length mismatch
			{ at: new ArrayBuffer(3), val: new ArrayBuffer(2) }, // not whole Uint32s
			{ at: 'x', val: [1] },
			null
		];
		for (const edges of bad) {
			storeEdges(g, { at: [0], val: [1] });
			expect(storeEdges(g, edges)).toBe(false);
			expect(g.userData.__edges).toBeUndefined();
		}
		storeEdges(g, { at: [], val: [] });
		expect(g.userData.__edges).toBeUndefined(); // empty = absent
	});

	it('a stored channel that no longer fits the triangle count reads as none', () => {
		const g = box();
		storeEdges(g, { at: [35], val: [SHARP] });
		const fewer = new THREE.BufferGeometry();
		fewer.setAttribute('position', new THREE.BufferAttribute(g.getAttribute('position').array.slice(0, 27 * 3), 3));
		fewer.userData.__edges = g.userData.__edges;
		expect(readStoredEdges(fewer)).toBeNull();
		clearStoredEdges(g);
		expect(readStoredEdges(g)).toBeNull();
	});
});

describe('__edges carry / apply (positions-only swaps keep marks, K-S)', () => {
	it('a move keeps the marks; a changed triangle count drops them', () => {
		const g = box();
		storeEdges(g, { at: [4], val: [SHARP] });
		const moved = new THREE.BufferGeometry();
		const P = g.getAttribute('position').array.slice();
		for (let i = 1; i < P.length; i += 3) P[i] += 2;
		moved.setAttribute('position', new THREE.BufferAttribute(P, 3));
		expect(carryEdges(moved, g)).toBe(true);
		expect(readStoredEdges(moved)).toEqual({ at: [4], val: [SHARP] });
		const grown = new THREE.BufferGeometry();
		grown.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P.length + 9), 3));
		grown.userData.__edges = { at: [1], val: [1] }; // whatever it held: the carry decides
		expect(carryEdges(grown, g)).toBe(false);
		expect(grown.userData.__edges).toBeUndefined();
	});

	it('applyEdges: undefined carries, null and an empty wire channel clear, a channel is the truth', () => {
		const prev = box();
		storeEdges(prev, { at: [4], val: [SHARP] });
		const next = () => {
			const g = new THREE.BufferGeometry();
			g.setAttribute('position', prev.getAttribute('position').clone());
			return g;
		};
		let g = next();
		expect(applyEdges(g, prev, undefined)).toBe(true);
		expect(readStoredEdges(g)?.at).toEqual([4]);
		g = next();
		expect(applyEdges(g, prev, null)).toBe(false);
		expect(readStoredEdges(g)).toBeNull();
		g = next();
		expect(applyEdges(g, prev, { at: new ArrayBuffer(0), val: new ArrayBuffer(0) })).toBe(false);
		expect(readStoredEdges(g)).toBeNull();
		g = next();
		expect(applyEdges(g, prev, { at: Uint32Array.from([9]).buffer, val: Uint16Array.from([SEAM]).buffer })).toBe(true);
		expect(readStoredEdges(g)).toEqual({ at: [9], val: [SEAM] });
	});
});

describe('meshgeo `edges` field', () => {
	it('sends the marks as raw bytes, nothing when none, empty buffers when cleared', () => {
		const g = box();
		expect(edgesWireFields(g)).toEqual({});
		const cleared = edgesWireFields(g, true).edges;
		expect(cleared?.at.byteLength).toBe(0);
		expect(cleared?.val.byteLength).toBe(0);
		storeEdges(g, { at: [5, 11], val: [17, SHARP] });
		const sent = /** @type {any} */ (edgesWireFields(g)).edges;
		expect(sent.at).toBeInstanceOf(ArrayBuffer);
		expect(Array.from(new Uint32Array(sent.at))).toEqual([5, 11]);
		expect(Array.from(new Uint16Array(sent.val))).toEqual([17, SHARP]);
		// a peer applies exactly that, a view inside a larger buffer included (binarypack may hand one back)
		const big = new Uint8Array(sent.at.byteLength + 8);
		big.set(new Uint8Array(sent.at), 4);
		const peer = new THREE.BufferGeometry();
		peer.setAttribute('position', g.getAttribute('position').clone());
		expect(applyEdges(peer, null, { at: new Uint32Array(big.buffer, 4, 2), val: sent.val })).toBe(true);
		expect(readStoredEdges(peer)).toEqual({ at: [5, 11], val: [17, SHARP] });
	});
});

describe('K-S stamp: saves and the load gate', () => {
	it('the saved stamp says the positions at SAVE time (in-place writers need not restamp)', () => {
		const g = box();
		storeEdges(g, { at: [0], val: [SHARP] });
		const P = g.getAttribute('position').array;
		P[1] += 0.25; // a sculpt pass / live drag writes in place
		const saved = JSON.parse(JSON.stringify(g.toJSON()));
		expect(saved.userData.__edges.stamp).toEqual({ n: 12, h: positionsHash(P) });
		expect(edgesStamp(g)).toEqual(saved.userData.__edges.stamp);
		expect(structuredClone(g.userData.__edges).stamp.h).toBe(positionsHash(P));
	});

	it('the hash is the same for the Float32 attribute and the plain numbers toJSON wrote', () => {
		const g = box();
		const json = JSON.parse(JSON.stringify(g.toJSON()));
		expect(positionsHash(json.data.attributes.position.array)).toBe(positionsHash(g.getAttribute('position').array));
	});

	it('a load keeps a matching channel and drops a stale one (never re-fitted)', () => {
		const g = box();
		storeEdges(g, { at: [0, 20], val: [SHARP, 99] });
		const good = JSON.parse(JSON.stringify(g.toJSON()));
		expect(dropStaleEdgesJson(good)).toBe(false);
		expect(good.userData.__edges.at).toEqual([0, 20]);
		const moved = JSON.parse(JSON.stringify(g.toJSON()));
		moved.data.attributes.position.array[4] += 1; // positions changed by something that did not know the marks
		expect(dropStaleEdgesJson(moved)).toBe(true);
		expect(moved.userData.__edges).toBeUndefined();
		const recount = JSON.parse(JSON.stringify(g.toJSON()));
		recount.userData.__edges.stamp.n = 11;
		expect(dropStaleEdgesJson(recount)).toBe(true);
		const hostile = JSON.parse(JSON.stringify(g.toJSON()));
		hostile.userData.__edges.at = [0, 9999];
		expect(dropStaleEdgesJson(hostile)).toBe(true);
	});

	it('validateObjectJson (load, paste, a peer object) runs the gate; ObjectLoader restores a readable channel', async () => {
		const g = box();
		storeEdges(g, { at: [6], val: [SEAM | SHARP | 40] });
		const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial());
		const json = JSON.parse(JSON.stringify(mesh.toJSON()));
		validateObjectJson(json);
		expect(json.geometries[0].userData.__edges.at).toEqual([6]);
		const loaded = /** @type {any} */ (await new THREE.ObjectLoader().parseAsync(json));
		expect(readStoredEdges(loaded.geometry)).toEqual({ at: [6], val: [SEAM | SHARP | 40] });
		const stale = JSON.parse(JSON.stringify(mesh.toJSON()));
		stale.geometries[0].data.attributes.position.array[0] = 7;
		validateObjectJson(stale);
		expect(stale.geometries[0].userData.__edges).toBeUndefined();
	});

	it('an old saved scene without the channel loads unchanged', () => {
		const mesh = new THREE.Mesh(box(), new THREE.MeshStandardMaterial());
		mesh.geometry.userData.__topo = { counts: [2, 2, 2, 2, 2, 2], tris: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] };
		const json = JSON.parse(JSON.stringify(mesh.toJSON()));
		const before = JSON.stringify(json);
		validateObjectJson(json);
		expect(JSON.stringify(json)).toBe(before);
	});

	it('saves keep __edges; object JSON to peers drops it (the meshgeo field is its wire path)', () => {
		const ud = { __edges: { at: [0], val: [1] }, keep: 1 };
		expect(scrubUserData(ud).__edges).toBeDefined();
		expect(scrubUserData(ud, true).__edges).toBeUndefined();
	});
});

describe('kernel operators carry the marks (op mesh import -> opOutput)', () => {
	it('a no-op round trip returns every mark on the same side', () => {
		const g = box();
		const c = cornerAtY(g, 0.5);
		storeEdges(g, { at: [c, 30], val: [SHARP | 200, SEAM] });
		const want = sides(g.getAttribute('position').array, readStoredEdges(g));
		const out = ops.opOutput(ops.beginOp(ops.opMeshFromGeometry(g, null, null)), { order: 'appearance' });
		expect(out.edges).not.toBeNull();
		expect(sides(out.positions, out.edges)).toEqual(want);
		// what commitMesh stores off it
		const next = new THREE.BufferGeometry();
		next.setAttribute('position', new THREE.BufferAttribute(out.positions, 3));
		expect(applyEdges(next, g, out.edges)).toBe(true);
		expect(sides(out.positions, readStoredEdges(next))).toEqual(want);
	});

	it('extrude: the moved copy of a marked top edge keeps its sharp mark, the new walls get none', () => {
		const g = box();
		const c = cornerAtY(g, 0.5);
		storeEdges(g, { at: [c], val: [SHARP] });
		const om = ops.beginOp(ops.opMeshFromGeometry(g, null, null));
		const top = [];
		const P = g.getAttribute('position').array;
		for (let t = 0; t < P.length / 9; t++) if ([0, 1, 2].every((k) => Math.abs(P[(t * 3 + k) * 3 + 1] - 0.5) < 1e-6)) top.push(t);
		ops.extrudeRegion(om, top, [0, 1, 0], 0.3);
		const out = ops.opOutput(om, { order: 'appearance' });
		expect(out.edges).not.toBeNull();
		const got = [...sides(out.positions, out.edges)];
		const sharpTop = got.filter((s) => s.endsWith(':' + SHARP) && s.split(':')[0].split('|').every((/** @type {string} */ p) => p.split(',')[1] === '0.8000'));
		expect(sharpTop.length).toBe(1);
		// the base side keeps its own mark
		expect(got.filter((s) => s.endsWith(':' + SHARP) && s.split(':')[0].split('|').every((/** @type {string} */ p) => p.split(',')[1] === '0.5000')).length).toBe(1);
		// no mark on a vertical (wall) side
		const vertical = got.filter((s) => {
			const [a, b] = s.split(':')[0].split('|').map((/** @type {string} */ p) => p.split(',').map(Number));
			return a[0] === b[0] && a[2] === b[2];
		});
		expect(vertical).toEqual([]);
	});

	it('inset: the inner copy of a marked side keeps the mark, the outer side keeps its own, spokes get none', () => {
		const g = box();
		const c = cornerAtY(g, 0.5);
		storeEdges(g, { at: [c], val: [SEAM] });
		const om = ops.beginOp(ops.opMeshFromGeometry(g, null, null));
		const top = [];
		const P = g.getAttribute('position').array;
		for (let t = 0; t < P.length / 9; t++) if ([0, 1, 2].every((k) => Math.abs(P[(t * 3 + k) * 3 + 1] - 0.5) < 1e-6)) top.push(t);
		ops.insetRegion(om, top, 0.25);
		const out = ops.opOutput(om, { order: 'appearance' });
		const got = [...sides(out.positions, out.edges)].filter((s) => s.endsWith(':' + SEAM));
		expect(got.length).toBe(2);
		// the two marked sides are parallel (a spoke would run at an angle to the base side)
		const dir = got.map((s) => {
			const [a, b] = s.split(':')[0].split('|').map((/** @type {string} */ p) => p.split(',').map(Number));
			const d = [b[0] - a[0], b[2] - a[2]];
			const l = Math.hypot(d[0], d[1]);
			return [d[0] / l, d[1] / l];
		});
		expect(Math.abs(dir[0][0] * dir[1][1] - dir[0][1] * dir[1][0])).toBeLessThan(1e-6);
	});

	it('an op mesh with no marks outputs none (null: the commit clears)', () => {
		const out = ops.opOutput(ops.beginOp(ops.opMeshFromGeometry(box(), null, null)));
		expect(out.edges).toBeNull();
	});
});

describe('K10: one normals routine, sharp-aware', () => {
	/** the box with smooth normals, its top border marked sharp (from the top triangles' axis-aligned sides) */
	const sharpTopBox = (/** @type {boolean} */ mark) => {
		const g = box();
		const P = g.getAttribute('position').array;
		const at = [];
		for (let t = 0; t < P.length / 9; t++) {
			if (![0, 1, 2].every((k) => Math.abs(P[(t * 3 + k) * 3 + 1] - 0.5) < 1e-6)) continue;
			for (let k = 0; k < 3; k++) {
				const c = t * 3 + k;
				const d = t * 3 + ((k + 1) % 3);
				const differ = [0, 1, 2].filter((x) => Math.abs(P[c * 3 + x] - P[d * 3 + x]) > 1e-6).length;
				if (differ === 1) at.push(c);
			}
		}
		if (mark) expect(storeEdges(g, { at, val: at.map(() => SHARP) })).toBe(true);
		meshNormals(g, true);
		return g;
	};

	it('flat: three\'s per-triangle normals, byte-identical to computeVertexNormals', () => {
		const a = box();
		a.computeVertexNormals();
		const b = box();
		meshNormals(b, false);
		expect(Array.from(b.getAttribute('normal').array)).toEqual(Array.from(a.getAttribute('normal').array));
	});

	it('smooth, no marks: byte-identical to the receiver\'s old rule (computeVertexNormals + smoothWeldedNormals)', () => {
		const a = box();
		a.computeVertexNormals();
		smoothWeldedNormals(a);
		const b = box();
		meshNormals(b, true);
		expect(Array.from(b.getAttribute('normal').array)).toEqual(Array.from(a.getAttribute('normal').array));
	});

	it('a sharp loop splits the normals: the top stays flat (0,1,0), the walls average sideways only', () => {
		const g = sharpTopBox(true);
		const P = g.getAttribute('position').array;
		const N = g.getAttribute('normal').array;
		let top = 0;
		let wall = 0;
		for (let t = 0; t < P.length / 9; t++) {
			const allTop = [0, 1, 2].every((k) => Math.abs(P[(t * 3 + k) * 3 + 1] - 0.5) < 1e-6);
			for (let k = 0; k < 3; k++) {
				const c = t * 3 + k;
				if (allTop) {
					expect([N[c * 3], N[c * 3 + 1], N[c * 3 + 2]].map((v) => +v.toFixed(5))).toEqual([0, 1, 0]);
					top++;
				} else if (Math.abs(P[c * 3 + 1] - 0.5) < 1e-6 && Math.abs(N[c * 3 + 1]) < 0.9) {
					// a wall corner on the top rim: no y in its normal (the top face no longer bends it)
					expect(Math.abs(N[c * 3 + 1])).toBeLessThan(1e-6);
					wall++;
				}
			}
		}
		expect(top).toBe(6);
		expect(wall).toBeGreaterThan(0);
		// unmarked control: the same corners bend toward the top
		const u = sharpTopBox(false).getAttribute('normal').array;
		expect(Math.abs(u[1])).toBeGreaterThan(0.1);
	});
});
