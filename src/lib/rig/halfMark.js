// The mark of a HELPER BONE that turns half as far as the bone beside it (halfBones.js says why). A LEAF: no imports.
// It sits in the node's userData, which a .glb carries as `extras`: saves, peers and copies keep it with no code of their own.

/** userData key of a helper: the name of the bone it follows */
export const HALF_OF = 'tpHalf';

/** the name of the bone a node follows, '' = it is no helper @param {any} o a node, or a glTF node's {userData: extras} */
export const followsOf = (o) => (typeof o?.userData?.[HALF_OF] === 'string' ? o.userData[HALF_OF] : '');

/** half a turn away from no turn at all, [x, y, z, w] @param {ArrayLike<number>} q */
export function halfTurn(q) {
	const s = q[3] < 0 ? -1 : 1,
		w = q[3] * s + 1,
		l = Math.hypot(q[0], q[1], q[2], w) || 1;
	return [(q[0] * s) / l, (q[1] * s) / l, (q[2] * s) / l, w / l];
}
