// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';

// Measuring a RIGGED model. three keeps the first `boundingBox` / `boundingSphere` a SkinnedMesh is
// asked for, and every later ray test and culling test starts with them. Both are worked out in the
// mesh's own space through `bindMatrixInverse` and the bones' world matrices, and a frame is what
// brings those up to date: `Box3.setFromObject` on a model that was just placed refreshes the mesh's
// own matrix and neither of the others. The box then came out shifted by the model's position, stayed
// so for good, and every click, tap and hover went through the model to whatever stood behind it.
//
// So the matrices are made current BEFORE the measuring. A box measured like that is in the mesh's own
// space and stays right wherever the model is moved, turned or scaled to: nothing has to be cleared.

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
		return measure.call(this);
	};
}
