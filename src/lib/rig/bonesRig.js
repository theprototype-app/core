// The rigged copy of a mesh and its .glb (pure three, nothing of the scene: bonesBuild.js places it).
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { restLocals, bonesInBox, partWeights } from './bonesCore.js';
import { helperBones } from './halfBones.js';
import { HALF_OF, HALF_PLUMP } from './halfMark.js';
import './halfLive.js'; // whoever reads the file back counts its bones, and a helper is none

/** @typedef {import('./bonesCore.js').Bone} Bone */

/**
 * Build the rigged copy (pure three: nothing in the scene changes).
 * @param {any[]} copies copiesOf(), some with `skin` weights already (weighCopies)
 * @param {Bone[]} bones normalized, in root-local space
 * @param {{blend?: number, parts?: Record<string, string[]>, halves?: number[], plump?: number[]}} [opts] parts = mesh name -> the bones it may follow;
 *   halves = bones that get a helper (halfBones.js): `skin` numbers helper k as bone `bones.length + k`; plump = how much each swells (halfPlump.js)
 */
export function buildRig(copies, bones, opts = {}) {
	const index = new Map(bones.map((b, i) => [b.name, i]));
	const locals = restLocals(bones);
	const nodes = bones.map((b, i) => {
		const bone = new THREE.Bone();
		bone.name = b.name;
		bone.position.fromArray(locals[i]);
		return bone;
	});
	const halves = opts.halves ?? [],
		helpers = helperBones(bones, halves);
	// after the bones, so their numbers stay; the helper's parent is in place already
	halves.forEach((i, k) => {
		const helper = new THREE.Bone();
		helper.name = helpers[k].name;
		helper.position.fromArray(locals[i]);
		helper.userData[HALF_OF] = helpers[k].half;
		if (opts.plump?.[k]) helper.userData[HALF_PLUMP] = opts.plump[k];
		nodes.push(helper);
	});
	/** the bone a skin index stands for @param {number} i */
	const real = (i) => (i < bones.length ? i : halves[i - bones.length]);
	/** @type {any[]} */
	const tops = [];
	halves.forEach((i, k) => nodes[bones[i].parent].add(nodes[bones.length + k]));
	bones.forEach((b, i) => (b.parent >= 0 ? nodes[b.parent].add(nodes[i]) : tops.push(nodes[i])));
	const holder = new THREE.Group();
	tops.forEach((t) => holder.add(t));
	holder.updateMatrixWorld(true);
	const skeleton = new THREE.Skeleton(nodes);
	/** @type {any[]} */
	const parts = [];
	/** @type {{part: string, vertices: number, bones: string[]}[]} */
	const report = [];
	const lead = bones.map(() => 0);
	const usedNames = new Set();
	for (const src of copies) {
		const geo = src.geo;
		const pos = geo.attributes.position;
		const positions = pos.isInterleavedBufferAttribute || !(pos.array instanceof Float32Array) || pos.array.length !== pos.count * 3 ? Float32Array.from({ length: pos.count * 3 }, (_, i) => pos.getComponent(Math.floor(i / 3), i % 3)) : pos.array;
		geo.computeBoundingBox();
		const box = { min: geo.boundingBox.min.toArray(), max: geo.boundingBox.max.toArray() };
		// a part may not share a bone's name ("head" the mesh and "head" the bone): the loader would
		// rename one of them and a track, a constraint or api.bone('head') could land on the mesh
		let name = src.from || 'part';
		if (index.has(name)) name += 'Mesh';
		while (usedNames.has(name) || index.has(name)) name += '_';
		usedNames.add(name);
		const pinned = opts.parts?.[src.from];
		/** @type {number[] | null} */
		let allowed = null;
		if (src.skin) allowed = [...new Set([...src.skin.skinIndex.filter((/** @type {number} */ _, /** @type {number} */ i) => src.skin.skinWeight[i] > 0)].map(real))].sort((a, b) => a - b);
		else if (Array.isArray(pinned)) allowed = /** @type {number[]} */ (pinned.map((n) => index.get(String(n))).filter((i) => i !== undefined));
		else if (copies.length > 1) allowed = bonesInBox(box, bones);
		if (allowed && !allowed.length) allowed = null;
		const w = src.skin ? { ...src.skin, perBone: leadOf(src.skin, bones.length, real) } : partWeights({ positions, index: geo.index ? geo.index.array : null }, bones, { blend: opts.blend, allowed });
		w.perBone.forEach((/** @type {number} */ n, /** @type {number} */ i) => (lead[i] += n));
		geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(w.skinIndex, 4));
		geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(w.skinWeight, 4));
		const mesh = new THREE.SkinnedMesh(geo, src.material);
		mesh.name = name;
		mesh.castShadow = src.castShadow;
		mesh.receiveShadow = src.receiveShadow;
		mesh.bind(skeleton, new THREE.Matrix4());
		if (src.shapes) {
			mesh.morphTargetDictionary = { ...src.shapes.names };
			mesh.morphTargetInfluences = [...src.shapes.weights];
		}
		parts.push(mesh);
		report.push({ part: name, vertices: pos.count, bones: (allowed ?? bones.map((_, i) => i)).map((i) => bones[i].name) });
	}
	return { tops, parts, skeleton, report, lead: Object.fromEntries(bones.map((b, i) => [b.name, lead[i]])) };
}

/** how many points each bone leads, a helper's counted with the bone it follows @param {{skinIndex: Uint16Array, skinWeight: Float32Array}} skin @param {number} n @param {(i: number) => number} real */
function leadOf(skin, n, real) {
	const out = new Array(n).fill(0);
	for (let v = 0; v < skin.skinWeight.length; v += 4) {
		let b = 0;
		for (let k = 1; k < 4; k++) if (skin.skinWeight[v + k] > skin.skinWeight[v + b]) b = k;
		out[real(skin.skinIndex[v + b])]++;
	}
	return out;
}

/** the rig as .glb bytes @param {{tops: any[], parts: any[]}} rig @param {any[]} [animations] @returns {Promise<ArrayBuffer>} */
export async function rigToGlb(rig, animations = []) {
	const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
	const scene = new THREE.Scene();
	for (const t of rig.tops) scene.add(t);
	for (const p of rig.parts) scene.add(p);
	scene.updateMatrixWorld(true);
	return /** @type {ArrayBuffer} */ (await new Promise((resolve, reject) => new GLTFExporter().parse(scene, (/** @type {any} */ b) => resolve(b), reject, { binary: true, onlyVisible: false, animations })));
}
