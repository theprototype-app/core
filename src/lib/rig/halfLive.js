// HELPER BONES, LIVE (on the boot graph through threeFixes.js, so keep it small). A helper takes its pose from the bone
// beside it whenever its own matrix is made: a clip, a pose, a constraint, a script or a peer moves the real bone and the
// helper goes along, on every copy of the model. Nothing sends it, saves it or keys it.
//
// A helper does not say `isBone`: that is how every list of bones, signature and rest pose in the app leaves it out. It
// stays in its skeleton's `bones`, where the skin finds it. So whoever walks `skeleton.bones` has to expect one.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { followsOf, halfTurn, plumpOfNode, swell } from './halfMark.js';

const proto = /** @type {any} */ (THREE.Bone.prototype);
if (!Object.prototype.hasOwnProperty.call(proto, 'isBone')) {
	Object.defineProperty(proto, 'isBone', {
		configurable: true,
		/** @this {any} */
		get() {
			return !followsOf(this);
		},
		set() {} // three's constructor writes true
	});
	const updateMatrix = proto.updateMatrix;
	/** @this {any} */
	proto.updateMatrix = function () {
		const name = followsOf(this);
		const bone = name && this.parent?.children.find((/** @type {any} */ c) => c.name === name && c.isBone);
		if (bone) {
			const q = bone.quaternion.toArray();
			this.position.copy(bone.position);
			this.quaternion.fromArray(halfTurn(q));
			this.scale.copy(bone.scale).addScalar(1).multiplyScalar(0.5 * swell(q, plumpOfNode(this)));
		}
		updateMatrix.call(this);
	};
}
