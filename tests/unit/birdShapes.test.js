// @ts-nocheck
// The shut wing's own shape (rig/birdShapes.js): made on a built rig, written into its .glb, read back, blended in by the clips.
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { boneListOf, normalizeBones } from '../../src/lib/rig/bonesCore.js';
import { bodyJob } from '../../src/lib/rig/bodyJob.js';
import { halvesOf } from '../../src/lib/rig/halfBones.js';
import { buildRig, rigToGlb } from '../../src/lib/rig/bonesRig.js';
import { birdShapes, withShapes } from '../../src/lib/rig/birdShapes.js';
import { tpFromThreeClip, tpToThreeClip } from '../../src/lib/tpanim/format.js';
import { birdClipsFor, fitBird, shapeTracks, SHUT_SHAPE } from '../../src/lib/tpanim/birdClips.js';
import fixture from '../e2e/lib/birdFixture.cjs';

globalThis.FileReader ??= class { readAsArrayBuffer(b) { b.arrayBuffer().then((r) => { this.result = r; this.onloadend?.(); }); } };

const POINTS = {
	nose: [0.32, 0.35, 0], skull: [0.21, 0.36, 0], neckBase: [0.09, 0.28, 0],
	wingShoulder: [0.05, 0.3, 0.05], wingElbow: [0.02, 0.3, 0.2], wingWrist: [0.09, 0.3, 0.38], wingHand: [0.04, 0.3, 0.55], wingTip: [-0.02, 0.3, 0.7],
	hip: [-0.03, 0.24, 0.04], knee: [0.02, 0.19, 0.04], hock: [-0.035, 0.11, 0.04], hindPaw: [0, 0.02, 0.04], hindToe: [0.065, 0.01, 0.04],
	tail: [[-0.14, 0.25, 0], [-0.38, 0.22, 0]]
};
/** every triangle into four */
function finer({ vertices, faces }) {
	const V = vertices.slice(), mids = new Map();
	const mid = (a, b) => { const k = Math.min(a, b) + '_' + Math.max(a, b); if (!mids.has(k)) mids.set(k, V.push(V[a].map((v, e) => (v + V[b][e]) / 2)) - 1); return mids.get(k); };
	return { faces: faces.flatMap(([a, b, c]) => { const x = mid(a, b), y = mid(b, c), z = mid(c, a); return [[a, x, z], [x, b, y], [z, y, c], [x, y, z]]; }), vertices: V };
}
function birdRig(big = 1, cuts = 0) {
	let m = fixture.birdMesh();
	for (let i = 0; i < cuts; i++) m = finer(m);
	const list = boneListOf({ landmarks: Object.fromEntries(Object.entries(POINTS).map(([k, v]) => [k, k === 'tail' ? v.map((p) => p.map((x) => x * big)) : v.map((x) => x * big)])) });
	const bones = normalizeBones(list.bones).bones;
	const r = bodyJob({ parts: [{ index: Uint32Array.from(m.faces.flat()), attributes: { position: { array: Float32Array.from(m.vertices.flat(), (v) => v * big), size: 3 } } }], bones: bones.map((b) => ({ ...b, ...(list.extra?.[b.name] ?? {}) })), mouth: null, halves: halvesOf(bones) });
	const copies = r.parts.map((q) => {
		const geo = new THREE.BufferGeometry();
		geo.setAttribute('position', new THREE.BufferAttribute(q.attributes.position.array, 3));
		geo.setIndex(new THREE.BufferAttribute(q.index, 1));
		geo.computeVertexNormals();
		return { geo, material: new THREE.MeshStandardMaterial(), from: 'Body', skin: { skinIndex: q.skinIndex, skinWeight: q.skinWeight } };
	});
	return { rig: buildRig(copies, bones, { halves: r.halves }), bones };
}
const read = (glb) => new Promise((a, b) => new GLTFLoader().parse(glb, '', a, b));
const meshOf = (root) => { let m; root.traverse((o) => o.isSkinnedMesh && (m ??= o)); return m; };
/** how far out to the side the wings reach in a pose, with that much of the shape */
function posed(root, clip, share, key = 0) {
	const rows = [], nodes = [];
	root.traverse((o) => o.isBone && (rows.push(o.name), nodes.push(o)));
	for (const t of clip.tracks) nodes[t.row][t.path === 'rotation' ? 'quaternion' : t.path === 'scale' ? 'scale' : 'position'].fromArray(t.values, key * (t.path === 'rotation' ? 4 : 3));
	root.updateMatrixWorld(true);
	const m = meshOf(root), v = new THREE.Vector3(), out = [];
	if (m.morphTargetInfluences) m.morphTargetInfluences[0] = share;
	for (let i = 0; i < m.geometry.attributes.position.count; i++) out.push(m.getVertexPosition(i, v).toArray());
	return out;
}
const rowsOf = (root) => { const nodes = []; root.traverse((o) => o.isBone && nodes.push(o)); return nodes.map((b) => ({ name: b.name, parent: nodes.indexOf(b.parent), t: b.position.toArray(), q: b.quaternion.toArray(), s: b.scale.toArray() })); };

describe('the shape of a shut wing', () => {
	let rig, shapes, shape, plain, glb, back, made;
	beforeAll(async () => {
		({ rig } = birdRig());
		shapes = birdShapes(rig);
		shape = shapes[0].parts;
		plain = await rigToGlb(rig);
		glb = withShapes(plain, rig.parts, shapes);
		back = (await read(glb)).scene;
		made = birdClipsFor(fitBird(rowsOf(back)), 1);
	});
	it('is made for a bird, moves only the wings and leaves the rig at rest', () => {
		expect(shape[0].moved.length).toBeGreaterThan(20);
		expect(shape[0].position.every(Number.isFinite) && shape[0].normal.every(Number.isFinite)).toBe(true);
		rig.skeleton.bones.forEach((b, i) => expect(new THREE.Matrix4().multiplyMatrices(b.matrixWorld, rig.skeleton.boneInverses[i]).elements.every((v, k) => Math.abs(v - (k % 5 ? 0 : 1)) < 1e-5)).toBe(true));
	});
	it('comes back from the file under its name, off, and small', () => {
		const m = meshOf(back);
		expect(m.morphTargetDictionary).toEqual({ [SHUT_SHAPE]: 0 });
		expect(m.morphTargetInfluences).toEqual([0]);
		const p = m.geometry.morphAttributes.position[0], v = new THREE.Vector3();
		shape[0].moved.forEach((i, k) => { v.fromBufferAttribute(p, i); for (let c = 0; c < 3; c++) expect(v.getComponent(c)).toBeCloseTo(shape[0].position[k * 3 + c], 4); });
		const still = [...Array(p.count).keys()].filter((i) => !shape[0].moved.includes(i));
		expect(still.every((i) => v.fromBufferAttribute(p, i).length() === 0)).toBe(true);
		expect(glb.byteLength - plain.byteLength).toBeLessThan(shapes.reduce((n, s) => n + s.parts[0].moved.length, 0) * 11 + 3600);
	});
	it('lays the wings closer to the body than the bones can', () => {
		const idle = made.clips.find((c) => c.name === 'Idle'), wide = (P) => Math.max(...P.map((p) => Math.abs(p[2])));
		const bare = wide(posed(back, idle, 0)), laid = wide(posed(back, idle, 1));
		expect(laid).toBeLessThan(bare * 0.95);
		expect(laid).toBeGreaterThan(0.07); // over the body (0.085 wide), not inside it
	});
	it('leaves the body its own form, whatever stray wing weight its skin has, and lays both wings alike', async () => {
		const { rig: fine } = birdRig(1, 2), back = (await read(withShapes(await rigToGlb(fine), fine.parts, birdShapes(fine)))).scene;
		const idle = birdClipsFor(fitBird(rowsOf(back)), 1).clips[0], bare = posed(back, idle, 0), laid = posed(back, idle, 1), m = meshOf(back), g = m.geometry.attributes, v = new THREE.Vector3();
		const wingBone = m.skeleton.bones.map((b) => /^Wing/.test(b.userData.tpHalf ?? b.name)), M = m.skeleton.bones.map((b, i) => new THREE.Matrix4().multiplyMatrices(b.matrixWorld, m.skeleton.boneInverses[i]));
		let off = 0, offBare = 0, body = 0;
		const twins = new Map(); // a wing point and the one across the body from it
		for (let i = 0; i < g.position.count; i++) {
			let w = 0, leg = 0;
			const held = new THREE.Vector3();
			for (let e = 0; e < 4; e++) {
				const b = g.skinIndex.getComponent(i, e), much = g.skinWeight.getComponent(i, e);
				if (wingBone[b]) w += much;
				else if (/^Leg/.test(m.skeleton.bones[b].userData.tpHalf ?? m.skeleton.bones[b].name)) leg += much;
				else held.addScaledVector(v.fromBufferAttribute(g.position, i).applyMatrix4(M[b]), much);
			}
			const at = [g.position.getX(i), g.position.getY(i), Math.abs(g.position.getZ(i))].map((q) => q.toFixed(3)).join();
			if (w > 0.8) (twins.get(at) ?? twins.set(at, []).get(at)).push(laid[i][2]);
			if (w > 0.2 || w === 0 || leg > 0) continue;
			held.divideScalar(1 - w);
			body++;
			off = Math.max(off, held.distanceTo(v.fromArray(laid[i])));
			offBare = Math.max(offBare, held.distanceTo(v.fromArray(bare[i])));
		}
		expect(body).toBeGreaterThan(50);
		expect(off).toBeLessThan(0.028); // (under 3 cm of a gull's 150: more would show)
		expect(offBare).toBeGreaterThan(0.03); // (the bones alone pull it further)
		const mid = (/** @type {number[]} */ v) => v.sort((a, b) => a - b)[v.length >> 1];
		const sums = [...twins.values()].filter((t) => t.length === 2).map(([a, b]) => a + b), centre = mid(sums); // (the bird stands a little to one side)
		const apart = sums.map((v) => Math.abs(v - centre));
		expect(apart.length).toBeGreaterThan(5);
		expect(mid(apart)).toBeLessThan(0.004); // (one half of this bird has its faces turned inside out)
	});
	it('is on while the wings are shut and off in the air, and never jumps', () => {
		const share = (n) => made.clips.find((c) => c.name === n).shapes[0].values;
		for (const n of ['Idle', 'Walk', 'Run', 'Peck']) expect(Math.min(...share(n))).toBeGreaterThan(0.8);
		for (const n of ['Fly', 'Glide']) expect(Math.max(...share(n))).toBe(0);
		expect([share('TakeOff')[0], share('TakeOff').at(-1), share('Land')[0], share('Land').at(-1)].map((v) => +v.toFixed(2))).toEqual([1, 0, 0, 1]);
		for (const c of made.clips) c.shapes[0].values.forEach((v, i, all) => i && expect(Math.abs(v - all[i - 1])).toBeLessThan(0.65)); // (a take off opens them within three pictures)
		expect(shapeTracks(back, made.clips[0], THREE.NumberKeyframeTrack).map((t) => t.name)).toEqual([meshOf(back).name + '.morphTargetInfluences[' + SHUT_SHAPE + ']']);
	});
	it('lights the shut wing the way it lies, not the way its bones turned it', () => {
		posed(back, made.clips.find((c) => c.name === 'Idle'), 1);
		const m = meshOf(back), g = m.geometry, n = g.attributes.position.count, M = m.skeleton.bones.map((b, k) => new THREE.Matrix4().multiplyMatrices(b.matrixWorld, m.skeleton.boneInverses[k]).elements);
		const wing = m.skeleton.bones.map((b) => /^Wing/.test(b.userData.tpHalf ?? b.name)), v = new THREE.Vector3(), P = [], N = [], id = [], key = new Map(), own = [];
		for (let i = 0; i < n; i++) {
			P.push(m.getVertexPosition(i, new THREE.Vector3()));
			const at = [0, 1, 2].map((c) => Math.round(g.attributes.position.getComponent(i, c) * 1e5)).join();
			if (!key.has(at)) key.set(at, key.size);
			id.push(key.get(at));
			const r = new THREE.Vector3();
			let w = 0;
			for (let e = 0; e < 4; e++) {
				const k = g.attributes.skinIndex.getComponent(i, e), much = g.attributes.skinWeight.getComponent(i, e), t = M[k];
				v.fromBufferAttribute(g.attributes.normal, i).addScaledVector(new THREE.Vector3().fromBufferAttribute(g.morphAttributes.normal[0], i), 1);
				r.x += much * (t[0] * v.x + t[4] * v.y + t[8] * v.z), r.y += much * (t[1] * v.x + t[5] * v.y + t[9] * v.z), r.z += much * (t[2] * v.x + t[6] * v.y + t[10] * v.z);
				if (wing[k]) w += much;
			}
			N.push(r.normalize()), own.push(w);
		}
		const Q = Array.from(key, () => new THREE.Vector3()), I = g.index.array;
		for (let t = 0; t < I.length; t += 3) { const [a, b, c] = [P[I[t]], P[I[t + 1]], P[I[t + 2]]], f = b.clone().sub(a).cross(c.clone().sub(a)); for (let e = 0; e < 3; e++) Q[id[I[t + e]]].add(f); }
		const off = N.map((q, i) => (q.angleTo(Q[id[i]]) * 180) / Math.PI).filter((_, i) => own[i] > 0.9).sort((x, y) => x - y);
		expect(off[Math.floor(off.length / 2)]).toBeLessThan(30); // (15 on this coarse bird; over 100 when the bones' own turn is kept)
	});
	it('never moves the skin of a leg (it would tear at the hip as the leg bends)', () => {
		const { rig: fine } = birdRig(1, 2), g = fine.parts[0].geometry.attributes, leg = fine.skeleton.bones.map((b) => /^Leg/.test(b.userData.tpHalf ?? b.name));
		const share = (i) => [0, 1, 2, 3].reduce((sum, e) => sum + (leg[g.skinIndex.getComponent(i, e)] ? g.skinWeight.getComponent(i, e) : 0), 0);
		expect([...Array(g.position.count).keys()].filter((i) => share(i) > 0.2).length).toBeGreaterThan(50);
		const { moved, position } = birdShapes(fine)[0].parts[0]; // (points with a new light only are in it too)
		expect([...moved].filter((i, k) => share(i) > 0.2 && Math.hypot(...position.subarray(k * 3, k * 3 + 3)) > 0)).toEqual([]);
	});
	it('plays on a model that is called like the mesh in it (many imported ones are)', async () => {
		const root = (await read(glb)).scene, m = meshOf(root);
		root.name = m.name;
		const own = shapeTracks(root, made.clips[0], THREE.NumberKeyframeTrack), tp = tpFromThreeClip(root, new THREE.AnimationClip('Idle', 8, own), { fps: 30 });
		for (const clip of [tpToThreeClip(tp, root), new THREE.AnimationClip('Try', 8, shapeTracks(root, made.clips[0], THREE.NumberKeyframeTrack, true))]) {
			m.morphTargetInfluences.fill(0);
			const mixer = new THREE.AnimationMixer(root);
			mixer.clipAction(clip).play();
			mixer.update(0.5);
			expect(m.morphTargetInfluences[0]).toBeCloseTo(1, 5);
			mixer.stopAllAction();
		}
	});
	it('gives a bird without the shape no track, and an animal on four legs no shape', async () => {
		expect(shapeTracks((await read(plain)).scene, made.clips[0], THREE.NumberKeyframeTrack)).toEqual([]);
		const { rig: other } = birdRig();
		other.skeleton.bones.forEach((b) => (b.name = b.name.replace('Wing', 'Arm')));
		expect(birdShapes(other)).toBe(null);
	});
	it('keeps plain numbers for a bird so large that whole ones would not do', async () => {
		const { rig: huge } = birdRig(40), all = birdShapes(huge), s = all[0].parts;
		const m = meshOf((await read(withShapes(await rigToGlb(huge), huge.parts, all))).scene), p = m.geometry.morphAttributes.position[0];
		expect(p.array).toBeInstanceOf(Float32Array);
		expect(new THREE.Vector3().fromBufferAttribute(p, s[0].moved[0]).x).toBeCloseTo(s[0].position[0], 4);
	});
});
