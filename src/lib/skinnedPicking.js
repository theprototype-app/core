// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { quietly } from './chunkReload';

// Measuring a RIGGED model. three keeps the first `boundingBox` / `boundingSphere` a SkinnedMesh is
// asked for, and every later ray test and culling test starts with them. Both are worked out in the
// mesh's own space through `bindMatrixInverse` and the bones' world matrices, and a frame is what
// brings those up to date: `Box3.setFromObject` on a model that was just placed refreshes the mesh's
// own matrix and neither of the others. The box then came out shifted by the model's position, stayed
// so for good, and every click, tap and hover went through the model to whatever stood behind it.
//
// So the matrices are made current BEFORE the measuring. A box measured like that is in the mesh's own
// space and stays right wherever the model is moved, turned or scaled to: nothing has to be cleared.

const stats = { built: 0, rays: 0, patches: 0, triangles: 0, plain: 0 };

/** @type {typeof import('./skinnedPatches.js').raycastPatches | null} the fast ray test, once it is here */
let fast = null;
/** @type {Promise<void> | null} */
let loading = null;
let retryAt = 0;

/** Fetch the fast ray test. A failed load says nothing (rays keep the full test) and is tried again later. @returns {Promise<void>} */
export function loadSkinnedPatches() {
	if (loading || performance.now() < retryAt) return loading ?? Promise.resolve();
	loading = quietly(() => import('./skinnedPatches.js')).then(
		(m) => void (fast = m.raycastPatches),
		() => {
			loading = null;
			retryAt = performance.now() + 30000;
		}
	);
	return loading;
}

const proto = /** @type {any} */ (THREE.SkinnedMesh.prototype);

/** Bring everything a skinned vertex is worked out from up to date @param {any} mesh */
export function freshSkinMatrices(mesh) {
	mesh.updateWorldMatrix(true, false);
	if (mesh.bindMode === THREE.DetachedBindMode) mesh.bindMatrixInverse.copy(mesh.bindMatrix).invert();
	else mesh.bindMatrixInverse.copy(mesh.matrixWorld).invert();
	for (const bone of mesh.skeleton?.bones ?? []) bone?.updateWorldMatrix(true, false);
}

for (const name of ['computeBoundingBox', 'computeBoundingSphere']) {
	const measure = proto[name];
	proto[name] = function () {
		freshSkinMatrices(this);
		void loadSkinnedPatches(); // the first frame with a rigged model measures it: here before the first ray, as a rule
		return measure.call(this);
	};
}

// THE RAY TEST. three works out every triangle of a rigged mesh with its bones, for every ray, which is slow on a
// detailed model. skinnedPatches.js finds the few triangles worth testing and gives the same answer; until it is
// loaded, or for a model it cannot cut up, every triangle is tested.
const localRay = new THREE.Ray();
const localInverse = new THREE.Matrix4();

/** @param {any} raycaster @param {any[]} intersects */
proto.raycast = function (raycaster, intersects) {
	const mesh = /** @type {any} */ (this);
	if (mesh.material === undefined || !mesh.geometry.attributes.position) return;
	if (mesh.bindMode !== THREE.DetachedBindMode) mesh.bindMatrixInverse.copy(mesh.matrixWorld).invert();
	localRay.copy(raycaster.ray).applyMatrix4(localInverse.copy(mesh.matrixWorld).invert());
	stats.rays++;
	if (fast) {
		if (fast(mesh, raycaster, intersects, localRay, stats)) return;
	} else void loadSkinnedPatches();
	// no old sphere before it: it may be from another pose
	stats.plain++;
	mesh._computeIntersections(raycaster, intersects, localRay);
};

/** the suites' view: how much work the rays were */
export function skinnedPickingDebug() {
	return { ...stats };
}
