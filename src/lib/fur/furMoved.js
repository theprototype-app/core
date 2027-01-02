// A COAT ON A FACE THAT MOVES: shape keys (a blink, a snarl) move the corners of the mesh, and the hairs were rooted when it was at
// rest. One small picture says how far every corner has moved, a pixel a corner; a hair adds its nearest corner's way to its
// root, the layers of the undercoat their own, before the bones. It is filled again only when a weight changes, and only
// where a shape moves anything: a blink is a few hundred corners of a whole animal.
import * as THREE from 'three';

/** has this geometry shapes a coat can follow @param {any} g */
export const hasShapes = (g) => !!g.morphAttributes?.position?.length;

/**
 * @param {any} g a geometry with shapes @param {{ x: number, y: number, z: number }} even how the coat's own space is stretched
 * @returns {{ texture: THREE.DataTexture, follow: (weights: ArrayLike<number> | undefined) => boolean }} follow = true when it moved
 */
export function movedCorners(g, even) {
	const base = g.attributes.position;
	const wide = Math.max(1, Math.ceil(Math.sqrt(base.count)));
	const data = new Float32Array(wide * Math.ceil(base.count / wide) * 4);
	const texture = new THREE.DataTexture(data, wide, data.length / 4 / wide, THREE.RGBAFormat, THREE.FloatType);
	texture.needsUpdate = true;
	const shapes = g.morphAttributes.position;
	const by = [even.x, even.y, even.z];
	/** which corners a shape moves, and how far: read when it is first used @type {({ at: number[], way: number[] } | undefined)[]} */
	const known = [];
	const moves = (/** @type {number} */ i) => {
		if (known[i]) return known[i];
		const shape = shapes[i];
		const at = [], way = [];
		for (let v = 0; v < Math.min(base.count, shape.count); v++) {
			const d = by.map((s, k) => (shape.getComponent(v, k) - (g.morphTargetsRelative ? 0 : base.getComponent(v, k))) * s);
			if (!d.every(Number.isFinite) || Math.abs(d[0]) + Math.abs(d[1]) + Math.abs(d[2]) < 1e-9) continue;
			at.push(v);
			way.push(...d);
		}
		return (known[i] = { at, way });
	};
	/** @type {number[]} */
	let was = shapes.map(() => 0);
	return {
		texture,
		follow(weights) {
			const now = was.map((_, i) => (Number.isFinite(weights?.[i]) ? Number(weights?.[i]) : 0));
			if (now.every((w, i) => w === was[i])) return false;
			was.forEach((w, i) => w && moves(i).at.forEach((v) => data.fill(0, v * 4, v * 4 + 3)));
			now.forEach((w, i) => {
				if (!w) return;
				const { at, way } = moves(i);
				for (let n = 0; n < at.length; n++) for (let k = 0; k < 3; k++) data[at[n] * 4 + k] += way[n * 3 + k] * w;
			});
			was = now;
			return (texture.needsUpdate = true);
		}
	};
}
