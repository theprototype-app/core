// 96 P7 (PROTOTYPE) — THE AGENT SEES THE RIG: for one screenshot, the bones drawn on top of the
// model (a line per bone, a dot per joint, the feet / tips in a second colour) and, optionally, one
// bone's skin weights as a heat map (blue 0 → red 1) on the skinned parts. Both are built just for
// the shot and removed in `restore()` — nothing in the scene, the wire or the history changes.

import * as THREE from 'three';

/** @param {any} root @returns {any[]} */
function bonesOf(root) {
	/** @type {any[]} */
	const out = [];
	root.traverse((/** @type {any} */ o) => o.isBone && out.push(o));
	return out;
}

/**
 * @param {any[]} roots the objects whose rigs to draw
 * @param {{bones?: boolean, weights?: string}} opts
 * @returns {() => void} restore
 */
export function rigOverlay(roots, opts) {
	/** @type {(() => void)[]} */
	const undo = [];
	const scene = roots[0]?.parent ? topOf(roots[0]) : null;
	for (const root of roots) {
		const bones = bonesOf(root);
		if (!bones.length) continue;
		root.updateMatrixWorld(true);
		if (opts.bones) {
			const seg = [];
			const tips = [];
			const joints = [];
			const p = new THREE.Vector3(), q = new THREE.Vector3();
			for (const b of bones) {
				b.getWorldPosition(p);
				joints.push(p.x, p.y, p.z);
				if (b.parent?.isBone) {
					b.parent.getWorldPosition(q);
					seg.push(q.x, q.y, q.z, p.x, p.y, p.z);
				}
				if (!b.children.some((/** @type {any} */ c) => c.isBone)) tips.push(p.x, p.y, p.z);
			}
			const group = new THREE.Group();
			group.name = 'rig-overlay';
			const lines = new THREE.LineSegments(
				new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(seg, 3)),
				new THREE.LineBasicMaterial({ color: 0x40e0ff, depthTest: false, transparent: true })
			);
			const dots = new THREE.Points(
				new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(joints, 3)),
				new THREE.PointsMaterial({ color: 0xffffff, size: 6, sizeAttenuation: false, depthTest: false, transparent: true })
			);
			const ends = new THREE.Points(
				new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(tips, 3)),
				new THREE.PointsMaterial({ color: 0xff40a0, size: 9, sizeAttenuation: false, depthTest: false, transparent: true })
			);
			for (const o of [lines, dots, ends]) {
				o.renderOrder = 10000;
				group.add(o);
			}
			(scene ?? root).add(group);
			undo.push(() => {
				group.removeFromParent();
				for (const o of [lines, dots, ends]) {
					o.geometry.dispose();
					o.material.dispose();
				}
			});
		}
		if (opts.weights) {
			const want = bones.findIndex((b) => b.name === opts.weights || b.name.toLowerCase() === String(opts.weights).toLowerCase());
			root.traverse((/** @type {any} */ o) => {
				if (!o.isSkinnedMesh || !o.geometry.attributes.skinIndex) return;
				const bi = want < 0 ? -1 : o.skeleton.bones.indexOf(bones[want]);
				const si = o.geometry.attributes.skinIndex, sw = o.geometry.attributes.skinWeight;
				const colors = new Float32Array(si.count * 3);
				const c = new THREE.Color();
				for (let v = 0; v < si.count; v++) {
					let w = 0;
					for (let k = 0; k < 4; k++) if (si.getComponent(v, k) === bi) w += sw.getComponent(v, k);
					c.setHSL((1 - w) * 0.66, 1, 0.5);
					colors.set([c.r, c.g, c.b], v * 3);
				}
				const before = o.material;
				const hadColor = o.geometry.attributes.color;
				o.geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
				o.material = new THREE.MeshBasicMaterial({ vertexColors: true });
				undo.push(() => {
					o.material.dispose();
					o.material = before;
					if (hadColor) o.geometry.setAttribute('color', hadColor);
					else o.geometry.deleteAttribute('color');
				});
			});
		}
	}
	return () => undo.reverse().forEach((f) => f());
}

/** @param {any} o */
function topOf(o) {
	let x = o;
	while (x.parent) x = x.parent;
	return x;
}
