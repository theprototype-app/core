// Roadmap 99 K3: the edit session's kernel build, off the main thread (meshSession.js
// `buildSessionKernel`). In: the geometry's import arrays + the weld. Out: the kernel as
// transferable typed arrays (`toTransfer`) and its ID maps (`triFace`, `cornerVertex`).
import { MeshKernel, fromArrays, toArrays } from './meshKernel/index.js';
// stage 4 (lane fw-mesh-features): seam unwrap runs here too, one job per worker (cancel = terminate)
import { seamUnwrapArrays } from './meshKernel/seamUnwrap.js';
// lane mesh-followups: the subdivision view's surface build for a heavy cage (subdivView.js decides which)
import { buildSurfaceArrays, packSurface } from './meshKernel/subdivSurface.js';

// plan 99 K7: the built-in boolean runs here too, one job per worker (cancel = terminate). Static imports on
// purpose: a lazy import inside a worker is one more build file (ceiling 900)
import * as csg from 'three-bvh-csg';
import { booleanPacked } from './meshBooleanCore.js';

self.onmessage = (event) => {
	const { id, arrays, weld, type, options } = event.data ?? {};
	if (type === 'boolean') {
		try {
			const out = booleanPacked(csg, event.data.job, (done, total) => self.postMessage({ id, progress: [done, total] }));
			/** @type {any} */ (self).postMessage({ id, boolean: out.result }, out.transfer);
		} catch (error) {
			self.postMessage({ id, failed: true, error: String(/** @type {any} */ (error)?.message ?? error) });
		}
		return;
	}
	if (type === 'seamUnwrap') {
		try {
			const out = seamUnwrapArrays(arrays, weld, {
				...options,
				onProgress: (/** @type {number} */ done, /** @type {number} */ total) => self.postMessage({ id, progress: [done, total] })
			});
			/** @type {any} */ (self).postMessage({ id, ...out }, [out.uv.buffer]);
		} catch (error) {
			self.postMessage({ id, error: String(/** @type {any} */ (error)?.message ?? error) });
		}
		return;
	}
	if (type === 'subdivSurface') {
		try {
			const { faceCounts, faceTris, levels, uv, slots } = event.data;
			/** @type {number[][]} */
			const faces = [];
			for (let f = 0, at = 0; f < faceCounts.length; f++) {
				const face = new Array(faceCounts[f]);
				for (let k = 0; k < face.length; k++) face[k] = faceTris[at++];
				faces.push(face);
			}
			const { message, transfer } = packSurface(buildSurfaceArrays({ ...arrays, faces }, levels, uv, slots));
			/** @type {any} */ (self).postMessage({ id, surface: message }, transfer);
		} catch (error) {
			self.postMessage({ id, error: String(/** @type {any} */ (error)?.message ?? error) });
		}
		return;
	}
	const t0 = performance.now();
	try {
		const { mesh } = fromArrays(arrays, { weld });
		const out = toArrays(mesh);
		const packed = mesh.toTransfer();
		const ms = performance.now() - t0;
		/** @type {Set<any>} */
		const transfer = new Set(MeshKernel.transferList(packed));
		transfer.add(out.triFace.buffer);
		transfer.add(out.cornerVertex.buffer);
		/** @type {any} */ (self).postMessage(
			{ id, packed, triFace: out.triFace, cornerVertex: out.cornerVertex, ms },
			[...transfer]
		);
	} catch (error) {
		self.postMessage({ id, error: String(/** @type {any} */ (error)?.message ?? error) });
	}
};
