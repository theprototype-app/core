// @ts-nocheck
// A corner dragged, a sculpt stroke or painted corners on a plain box, sphere, plane... are still there when the shape is
// read back from the saved bytes. Such a shape used to be written as its size alone, so it came back plain.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { objectToJSON } from '../../src/lib/slotGroups.js';
import '../../src/lib/roundedBox.js';

const SHAPES = {
	Box: () => new THREE.BoxGeometry(1, 1, 1), 'Box with segments': () => new THREE.BoxGeometry(1, 2, 3, 2, 2, 2), Sphere: () => new THREE.SphereGeometry(0.5, 16, 16),
	Plane: () => new THREE.PlaneGeometry(2, 2), Cylinder: () => new THREE.CylinderGeometry(0.5, 0.5, 1, 16), Cone: () => new THREE.ConeGeometry(0.5, 1, 16),
	Torus: () => new THREE.TorusGeometry(0.5, 0.2, 8, 16), TorusKnot: () => new THREE.TorusKnotGeometry(0.5, 0.2, 32, 8), Capsule: () => new THREE.CapsuleGeometry(0.3, 0.6, 4, 8),
	Circle: () => new THREE.CircleGeometry(0.5, 16), Ring: () => new THREE.RingGeometry(0.2, 0.5, 16), Icosahedron: () => new THREE.IcosahedronGeometry(1), Dodecahedron: () => new THREE.DodecahedronGeometry(1),
	Octahedron: () => new THREE.OctahedronGeometry(1), Tetrahedron: () => new THREE.TetrahedronGeometry(1),
	Lathe: () => new THREE.LatheGeometry([new THREE.Vector2(0.1, 0), new THREE.Vector2(0.5, 0.5), new THREE.Vector2(0.2, 1)], 12),
	Extrude: () => new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(1, 0), new THREE.Vector2(0, 1)]), { depth: 0.3, bevelEnabled: false }),
	Shape: () => new THREE.ShapeGeometry(new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(1, 0), new THREE.Vector2(0, 1)]))
};
const mesh = (g) => new THREE.Mesh(g, new THREE.MeshStandardMaterial());
/** what a file, a prefab or an undo step gives back: from its bytes */
const readBack = (o) => new THREE.ObjectLoader().parse(JSON.parse(JSON.stringify(objectToJSON(o))));
const points = (o, name = 'position') => [...o.geometry.attributes[name].array].map((n) => n + 0); // (JSON has no -0)
const pull = (g) => { g.attributes.position.setXYZ(0, 3, 3, 3); g.attributes.position.needsUpdate = true; return g; };

describe('read from the saved bytes', () => {
	for (const [name, make] of Object.entries(SHAPES)) {
		it(name + ': a corner that was moved', () => {
			const m = mesh(pull(make()));
			expect(points(readBack(m))).toEqual(points(m));
		});
		it(name + ': untouched, it is written as before, byte for byte', () => {
			const m = mesh(make());
			m.updateMatrix();
			expect(JSON.stringify(objectToJSON(m).geometries)).toBe(JSON.stringify(m.toJSON().geometries));
			expect(objectToJSON(m).geometries[0].data).toBeUndefined();
		});
	}
	it('a copy of an edited shape, whose version counters start again', () => {
		const m = mesh(pull(new THREE.BoxGeometry(1, 1, 1)).clone());
		expect(m.geometry.attributes.position.version).toBe(0);
		expect(points(readBack(m))[0]).toBe(3);
	});
	it('edited again after a save, and put back again', () => {
		const m = mesh(new THREE.BoxGeometry(1, 1, 1)); const before = points(m);
		expect(points(readBack(m))).toEqual(before);
		pull(m.geometry);
		expect(points(readBack(m))[0]).toBe(3);
		m.geometry.attributes.position.setXYZ(0, ...before.slice(0, 3)); m.geometry.attributes.position.needsUpdate = true;
		expect(objectToJSON(m).geometries[0].data).toBeUndefined();
	});
	it('painted corners, moved uvs and stretched points', () => {
		const painted = mesh(new THREE.SphereGeometry(0.5, 8, 8));
		painted.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(painted.geometry.attributes.position.count * 3).fill(0.25), 3));
		expect(points(readBack(painted), 'color')[0]).toBe(0.25);
		const uv = mesh(new THREE.PlaneGeometry(1, 1)); uv.geometry.attributes.uv.setXY(0, 0.3, 0.4); uv.geometry.attributes.uv.needsUpdate = true;
		expect(points(readBack(uv), 'uv')).toEqual(points(uv, 'uv'));
		const long = mesh(new THREE.BoxGeometry(1, 1, 1).scale(1, 5, 1));
		expect(points(readBack(long))).toEqual(points(long));
	});
	it('a part inside another object, and two objects on one shape', () => {
		const top = mesh(new THREE.BoxGeometry(1, 1, 1)); const g = pull(new THREE.BoxGeometry(1, 1, 1));
		top.add(mesh(g), mesh(g));
		const back = readBack(top);
		expect(points(back)[0]).not.toBe(3);
		expect(back.children.map((c) => points(c)[0])).toEqual([3, 3]);
	});
	it('the uv set of a light bake stays out, as before', () => {
		const m = mesh(pull(new THREE.BoxGeometry(1, 1, 1)));
		m.geometry.setAttribute('uv1', new THREE.BufferAttribute(new Float32Array(48), 2)); m.geometry.userData.__bakeCh = 1;
		expect(readBack(m).geometry.attributes.uv1).toBeUndefined();
	});
	it('a big scene of plain shapes is still quick to write', () => {
		const top = new THREE.Group(); for (let i = 0; i < 2000; i++) top.add(mesh(new THREE.BoxGeometry(1, 1, 1)));
		const plain = performance.now(); top.toJSON(); const t0 = performance.now();
		objectToJSON(top); const t1 = performance.now(); objectToJSON(top); const t2 = performance.now();
		process.stdout.write(`TIMING plain ${(t0 - plain).toFixed(0)} first ${(t1 - t0).toFixed(0)} next ${(t2 - t1).toFixed(0)} ms\n`);
		expect(t2 - t1).toBeLessThan(5000);
	});
});
