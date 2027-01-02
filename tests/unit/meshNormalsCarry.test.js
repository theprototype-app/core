// @ts-nocheck — fixture geometry built ad hoc (the checkJs rule for test fixtures)
// 111 deform-core-2: the mesh commit CARRIES the normals it should keep (Apply of a deformation). An optional
// `normals` field on the `meshgeo` message, kept in history; absent = the receiver recomputes, exactly as before
// (and as an older peer does with the new message). Plus the lattice half: a corner the lattice does not move keeps
// its position and normal bit for bit, so an un-deformed Apply changes no byte.
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';

vi.mock('$lib/objectActions', () => ({ selectObject: () => {}, deselectObject: () => {}, moveObjectToGroup: () => {}, duplicateObject: () => null }));
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());

const { objectsGroup } = await import('../../src/stores/sceneStore');
const { meshGeoMessage, compactMeshState } = await import('../../src/lib/meshCommit.js');
const { entryBytes } = await import('../../src/lib/meshBudget.js');
const { applyMeshGeo } = await import('../../src/lib/meshGeoApply.js');
const { makeLattice, deformPoints, restPoint, pointCount } = await import('../../src/lib/lattice/latticeCore.js');

/** a message as comparable data: key order + every buffer's bytes */
const wire = (msg) => Object.entries(msg).map(([k, v]) => [k, v instanceof ArrayBuffer ? Array.from(new Uint8Array(v)) : v]);
const bytes = (a) => Array.from(new Uint8Array(new Float32Array(a).buffer));

/** a box drawn flat (24 corners, hard edges): non-indexed, its own normals */
function flatBox() {
	const g = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
	return g;
}

describe('1. the wire: an optional `normals` field', () => {
	const positions = Array.from(flatBox().attributes.position.array);
	const normals = Array.from(flatBox().attributes.normal.array);
	it('absent: the message is the one every build sends today (no key, same bytes)', () => {
		const plain = meshGeoMessage('u', positions, { uvs: [0, 1] });
		const nulled = meshGeoMessage('u', positions, { uvs: [0, 1], normals: null });
		expect('normals' in nulled).toBe(false);
		expect(wire(nulled)).toEqual(wire(plain));
	});
	it('present: raw Float32 bytes after the colours, before the topology', () => {
		const msg = meshGeoMessage('u', positions, { colors: [1, 1, 1], normals, faceFields: { faceCounts: new ArrayBuffer(4), faceTris: new ArrayBuffer(4) } });
		expect(Object.keys(msg)).toEqual(['type', 'uuid', 'positions', 'colors', 'normals', 'faceCounts', 'faceTris']);
		expect(msg.normals).toBeInstanceOf(ArrayBuffer);
		expect(Array.from(new Uint8Array(msg.normals))).toEqual(bytes(normals));
	});
	it('history keeps the field as Float32 and counts its bytes', () => {
		const state = compactMeshState({ positions, normals });
		expect(state.normals).toBeInstanceOf(Float32Array);
		expect(Array.from(state.normals)).toEqual(Array.from(new Float32Array(normals)));
		const without = entryBytes({ kind: 'meshgeo', before: compactMeshState({ positions }), after: null });
		const withN = entryBytes({ kind: 'meshgeo', before: state, after: null });
		expect(withN - without).toBe(normals.length * 4);
	});
});

describe('2. the applier keeps sent normals; absent recomputes as today', () => {
	function placed() {
		const mesh = new THREE.Mesh(flatBox(), new THREE.MeshStandardMaterial());
		get().clear();
		get().add(mesh);
		return mesh;
	}
	const get = () => {
		let g;
		objectsGroup.subscribe((v) => (g = v))();
		if (!g) {
			g = new THREE.Group();
			objectsGroup.set(g);
		}
		return g;
	};
	// a box squashed along y: recomputed flat normals stay axis-aligned, so "kept" is visible in the values
	const positions = Array.from(flatBox().attributes.position.array).map((v, i) => (i % 3 === 1 ? v * 0.5 : v));
	const smoothish = new Float32Array(positions.length);
	for (let i = 0; i < positions.length; i += 3) {
		const l = Math.hypot(positions[i], positions[i + 1], positions[i + 2]) || 1;
		smoothish[i] = positions[i] / l;
		smoothish[i + 1] = positions[i + 1] / l;
		smoothish[i + 2] = positions[i + 2] / l;
	}
	it('present (an ArrayBuffer off the wire): the geometry holds exactly those normals', () => {
		const mesh = placed();
		applyMeshGeo(mesh.uuid, new Float32Array(positions).buffer, null, null, null, null, null, undefined, undefined, smoothish.buffer.slice(0));
		expect(Array.from(mesh.geometry.attributes.normal.array)).toEqual(Array.from(smoothish));
	});
	it('present (a plain array, a history replay): the same', () => {
		const mesh = placed();
		applyMeshGeo(mesh.uuid, positions, null, null, null, null, null, undefined, undefined, Array.from(smoothish));
		expect(Array.from(mesh.geometry.attributes.normal.array)).toEqual(Array.from(smoothish));
	});
	it('absent: recomputed, the same bytes as a build without the field', () => {
		const a = placed();
		applyMeshGeo(a.uuid, positions);
		const recomputed = Array.from(a.geometry.attributes.normal.array);
		const ref = new THREE.BufferGeometry();
		ref.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
		ref.computeVertexNormals();
		expect(recomputed).toEqual(Array.from(ref.attributes.normal.array));
		expect(recomputed).not.toEqual(Array.from(smoothish));
	});
	it('not one per vertex (a short or malformed field): ignored, recomputed', () => {
		const a = placed();
		applyMeshGeo(a.uuid, positions, null, null, null, null, null, undefined, undefined, smoothish.slice(3));
		const b = placed();
		applyMeshGeo(b.uuid, positions, null, null, null, null, null, undefined, undefined, 'x');
		const c = placed();
		applyMeshGeo(c.uuid, positions);
		expect(Array.from(a.geometry.attributes.normal.array)).toEqual(Array.from(c.geometry.attributes.normal.array));
		expect(Array.from(b.geometry.attributes.normal.array)).toEqual(Array.from(c.geometry.attributes.normal.array));
	});
});

describe('3. the lattice: what it does not move keeps its bytes', () => {
	const BOX = { min: [-0.5, -0.5, -0.5], size: [1, 1, 1] };
	const toUvw = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.5, 0.5, 0.5, 1];
	const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
	for (const mode of ['tri', 'bez']) {
		it(`${mode}: an untouched lattice changes no position and no normal bit (also -0)`, () => {
			const lat = makeLattice([3, 3, 3], BOX, mode);
			const g = flatBox();
			const pos = Float32Array.from(g.attributes.position.array);
			pos[0] = -0; // a -0 coordinate stays -0 (x + 0 would make it +0)
			const nrm = Float32Array.from(g.attributes.normal.array);
			nrm[3] = 0.6; // a normal that is not unit length is not renormalized where nothing bends
			nrm[4] = 0.6;
			const p0 = Float32Array.from(pos), n0 = Float32Array.from(nrm);
			deformPoints(lat, new Float32Array(pointCount(lat.n) * 3), pos, toUvw, I3, nrm);
			expect(bytes(pos)).toEqual(bytes(p0));
			expect(Object.is(pos[0], -0)).toBe(true);
			expect(bytes(nrm)).toEqual(bytes(n0));
		});
	}
	it('tri: one corner point moved bends only its cell; the far cell keeps every byte, hard edges stay hard', () => {
		const lat = makeLattice([3, 3, 3], BOX, 'tri');
		const pose = new Float32Array(pointCount(lat.n) * 3);
		// the top-right-front lattice corner (index 26) moves out: only the cell next to it bends
		pose[26 * 3] = 0.2;
		pose[26 * 3 + 1] = 0.1;
		// a fine box: corners in the far (bottom-left-back) cell and in the bent one
		const g = new THREE.BoxGeometry(1, 1, 1, 4, 4, 4).toNonIndexed();
		const pos = Float32Array.from(g.attributes.position.array), nrm = Float32Array.from(g.attributes.normal.array);
		const p0 = Float32Array.from(pos), n0 = Float32Array.from(nrm);
		deformPoints(lat, pose, pos, toUvw, I3, nrm);
		let far = 0, bent = 0;
		const hard = new Map();
		for (let i = 0; i < pos.length; i += 3) {
			const x = p0[i], y = p0[i + 1], z = p0[i + 2];
			if (x < 0 && y < 0 && z < 0) {
				far++;
				expect(bytes(pos.slice(i, i + 3))).toEqual(bytes(p0.slice(i, i + 3)));
				expect(bytes(nrm.slice(i, i + 3))).toEqual(bytes(n0.slice(i, i + 3)));
			}
			if (x > 0 && y > 0 && z > 0 && pos[i] !== x) bent++;
			// the box's own corner (0.5, 0.5, 0.5) sits on three faces: three normals before, three apart after
			if (x === 0.5 && y === 0.5 && z === 0.5) hard.set(nrm.slice(i, i + 3).join(','), true);
		}
		expect(far).toBeGreaterThan(0);
		expect(bent).toBeGreaterThan(0);
		expect(hard.size).toBe(3);
		// sanity: restPoint of that lattice corner is the box corner
		expect(restPoint(lat, 26)).toEqual([0.5, 0.5, 0.5]);
	});
});
