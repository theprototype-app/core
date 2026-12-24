// ONE SKELETON PER ANIMAL. Every Skeleton sends its own picture of all the bones to the graphics card each frame. A file
// that names a skin per piece (GLTFExporter writes them so, create_bones with it) and three's SkeletonUtils.clone give
// each PIECE a Skeleton of its own: the same bones, sent once per piece. Here pieces that hold the very same skeleton get
// one object for it. Same bones in the same order with the same bind numbers, or they keep their own: nothing moves.
// @ts-ignore - three addons ship no declarations here (project-wide)
import { clone } from 'three/addons/utils/SkeletonUtils.js';

/** @param {any} a @param {any} b two Skeletons */
function same(a, b) {
	if (a.bones.length !== b.bones.length || a.boneInverses.length !== b.boneInverses.length) return false;
	for (let i = 0; i < a.bones.length; i++) if (!a.bones[i] || a.bones[i] !== b.bones[i]) return false;
	if (a.boneInverses === b.boneInverses) return true;
	for (let i = 0; i < a.boneInverses.length; i++) if (!a.boneInverses[i].equals(b.boneInverses[i])) return false;
	return true;
}

/** pieces under `root` with the same skeleton use one from now on @template T @param {T} root @returns {T} the same root */
export function shareSkeletons(root) {
	/** @type {any[]} */
	const kept = [];
	/** @type {any} */ (root)?.traverse?.((/** @type {any} */ o) => {
		if (!o.isSkinnedMesh || !o.skeleton?.bones?.length || kept.includes(o.skeleton)) return;
		const twin = kept.find((s) => same(s, o.skeleton));
		if (!twin) return void kept.push(o.skeleton);
		o.skeleton.dispose();
		o.skeleton = twin;
	});
	return root;
}

/** a copy of a model with its bones, for every place that copies one @param {any} source */
export const cloneSkinned = (source) => shareSkeletons(clone(source));
