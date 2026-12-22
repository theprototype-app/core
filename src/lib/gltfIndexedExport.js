// @ts-ignore - no bundled three type declarations (project-wide)
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// A mesh built or edited in the app is a triangle soup (meshgeo applies one with no index), so a file export wrote
// every corner of every triangle: three vertices per triangle, no sharing. This exporter plugin hands the writer an
// INDEXED copy of each soup geometry (equal corners welded, every attribute compared), the export's own copy: the
// live mesh is never touched and the scene draws exactly as before. Same triangles, same order, same groups and
// userData (the stored face partition counts triangles, so it stays valid).

/** @param {any} mesh */
function soupMesh(mesh) {
	const g = mesh?.geometry;
	return !!(mesh?.isMesh && !mesh.isSkinnedMesh && g?.isBufferGeometry && !g.index && g.attributes?.position && g.attributes.position.count >= 3 && g.attributes.position.count % 3 === 0 && !g.attributes.position.isInterleavedBufferAttribute);
}

/**
 * Register the plugin on a GLTFExporter. Only the glTF file paths use it (fileHandler: downloads, prefabs, the
 * scatter look model); autosave and object sends keep their own exporter and bytes. Returns the exporter.
 * @template T
 * @param {T} exporter @returns {T}
 */
export function withIndexedSoups(exporter) {
	/** @type {any} */ (exporter).register((/** @type {any} */ writer) => {
		/** one indexed copy per geometry per export: meshes that share a geometry still share it in the file */
		const copies = new Map();
		const process = writer.processMeshAsync.bind(writer);
		writer.processMeshAsync = (/** @type {any} */ mesh) => {
			if (!soupMesh(mesh)) return process(mesh);
			let copy = copies.get(mesh.geometry);
			if (copy === undefined) {
				try {
					copy = mergeVertices(mesh.geometry);
				} catch {
					copy = null;
				}
				copies.set(mesh.geometry, copy);
			}
			if (!copy) return process(mesh);
			const view = Object.create(mesh);
			view.geometry = copy;
			return process(view);
		};
		return {
			afterParse() {
				for (const c of copies.values()) c?.dispose?.();
				copies.clear();
			}
		};
	});
	return exporter;
}
