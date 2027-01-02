import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { withIndexedSoups } from '../../src/lib/gltfIndexedExport.js';

/** a stand-in exporter + writer: the plugin wraps the writer's processMeshAsync, which records what it was handed */
function harness() {
	/** @type {any[]} */
	const seen = [];
	const writer = { processMeshAsync: async (/** @type {any} */ mesh) => seen.push(mesh) };
	/** @type {any[]} */
	const plugins = [];
	const exporter = { register: (/** @type {any} */ cb) => plugins.push(cb(writer)) };
	withIndexedSoups(exporter);
	return { writer, seen, plugins };
}

/** a 12-triangle box as a triangle soup, the shape meshgeo applies */
const soupBox = () => new THREE.BoxGeometry(1, 1, 1).toNonIndexed();

describe('gltfIndexedExport', () => {
	it('hands the writer an indexed copy of a soup mesh, the live geometry untouched', async () => {
		const { writer, seen } = harness();
		const geometry = soupBox();
		geometry.userData.__topo = { counts: [2, 2, 2, 2, 2, 2] };
		const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
		await writer.processMeshAsync(mesh);
		const out = seen[0].geometry;
		expect(geometry.index).toBe(null);
		expect(geometry.attributes.position.count).toBe(36);
		expect(out.index.count).toBe(36);
		expect(out.attributes.position.count).toBe(24);
		expect(out.userData.__topo).toEqual(geometry.userData.__topo);
		// the same triangles, in the same order
		const p = geometry.attributes.position;
		const q = out.attributes.position;
		for (let i = 0; i < 36; i++) expect([q.getX(out.index.getX(i)), q.getY(out.index.getX(i)), q.getZ(out.index.getX(i))]).toEqual([p.getX(i), p.getY(i), p.getZ(i)]);
		expect(seen[0].material).toBe(mesh.material);
	});

	it('keeps the slot groups of a multi-material soup', async () => {
		const { writer, seen } = harness();
		const geometry = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
		expect(geometry.groups.length).toBe(6);
		await writer.processMeshAsync(new THREE.Mesh(geometry, []));
		expect(seen[0].geometry.groups).toEqual(geometry.groups);
	});

	it('two meshes sharing one geometry share one copy; an indexed or skinned mesh passes as it is', async () => {
		const { writer, seen, plugins } = harness();
		const shared = soupBox();
		await writer.processMeshAsync(new THREE.Mesh(shared));
		await writer.processMeshAsync(new THREE.Mesh(shared));
		expect(seen[0].geometry).toBe(seen[1].geometry);
		const indexed = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
		await writer.processMeshAsync(indexed);
		expect(seen[2]).toBe(indexed);
		const skinned = new THREE.SkinnedMesh(soupBox());
		await writer.processMeshAsync(skinned);
		expect(seen[3]).toBe(skinned);
		plugins[0].afterParse();
	});
});
