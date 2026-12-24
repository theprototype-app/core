// HAIR LOOKS, THE LIVE HALF (lazy: arrayTick.js asks for it when its look at the tree meets a `userData.hair`). Every mesh
// under such an object draws through its own clone (vertexDeform.js) with the hair light model in it; nothing about
// the object, its material settings or its saves changes. Called after each look at the tree: once a scene change, else
// once a second.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { get, writable } from 'svelte/store';
import { globalRenderer, globalScene } from '../../stores/sceneStore';
import { shadowTier } from '../environment';
import { arraysChanged } from '../arrayTick.js';
import { addDeformer, removeDeformer, hasDeformer } from '../vertexDeform.js';
import { hairOf, hairNumbers } from './hairCore.js';
import { HAIR_DECL, HAIR_VERTEX, hairFragment } from './hairShader.js';
import { furOf, paintedCoat } from '../fur/furCore.js';
import { bareParts } from '../fur/furParts.js';
import { growHair, strandKey, headFrame, HEADS } from './hairStrands.js';
import { strandsLine } from './hairCore.js';

const ID = 'hair';
/** mesh -> what it draws with @type {Map<any, { u: any, low: boolean, geometry: any, source: any }>} */
let meshes = new Map();
/** mesh -> the strands on it @type {Map<any, { key: string, next: string, since: number, flat: boolean, geometry: any, holder: any, grown: ReturnType<typeof growHair> }>} */
const heads = new Map();

/** fur grows by its own rules (fur/furRuntime.js); here it is the painted coat under it @type {any} */
let fur;

/** @param {any} m */
const canBeHair = (m) => m?.type === 'MeshStandardMaterial' || m?.type === 'MeshPhysicalMaterial';

const box = new THREE.Box3();
const v = new THREE.Vector3();
const own = new THREE.Color();
const m3 = new THREE.Matrix3();
const CORNERS = 8;

/** Which way is down for this mesh's own vertices, its middle, and how far it reaches along that way. A skinned mesh is
 * measured through its first bone, so a model made lying down still has its hair falling. @param {any} mesh @param {any} holder @param {any} u */
function measure(mesh, holder, u) {
	const g = mesh.geometry;
	if (!g.boundingBox) g.computeBoundingBox();
	box.copy(g.boundingBox);
	if (!Number.isFinite(box.min.x + box.min.y + box.min.z + box.max.x + box.max.y + box.max.z)) box.set(v.set(-1, -1, -1).clone(), new THREE.Vector3(1, 1, 1));
	const down = new THREE.Vector3(0, -1, 0).applyMatrix3(m3.setFromMatrix4(headFrame(mesh, holder).invert()));
	if (!(down.lengthSq() > 1e-12) || !Number.isFinite(down.x + down.y + down.z)) down.set(0, -1, 0);
	down.normalize();
	u.hrDown.value.copy(down);
	// across the head, so that what is left over (down x side) is the way it faces
	const side = u.hrSide.value.set(1, 0, 0).applyMatrix3(m3.setFromMatrix4(headFrame(mesh, holder).invert()));
	side.addScaledVector(down, -side.dot(down));
	if (!(side.lengthSq() > 1e-12) || !Number.isFinite(side.x + side.y + side.z)) side.set(-down.y, down.x, 0).lengthSq() > 1e-6 || side.set(0, 1, 0);
	side.normalize();
	const face = new THREE.Vector3().crossVectors(down, side);
	box.getCenter(u.hrMid.value);
	u.hrCap.value.z = Math.max(1e-4, (Math.abs(face.x) * (box.max.x - box.min.x) + Math.abs(face.y) * (box.max.y - box.min.y) + Math.abs(face.z) * (box.max.z - box.min.z)) / 2);
	let lo = Infinity;
	let hi = -Infinity;
	for (let i = 0; i < CORNERS; i++) {
		const h = -v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(u.hrMid.value).dot(down);
		lo = Math.min(lo, h);
		hi = Math.max(hi, h);
	}
	u.hrSpan.value.set(hi, Math.max(hi - lo, 1e-4));
}

/** @param {any} u @param {import('./hairCore.js').Hair} h */
function write(u, h) {
	const { a, b } = hairNumbers(h);
	u.hrA.value.fromArray(a);
	u.hrB.value.fromArray(b);
	u.hrTint.value.set(h.tint ?? '#ffffff');
	const cap = u.hrCap.value;
	[cap.x, cap.y, cap.w] = [h.cover, h.comb === 'down' ? 0 : 1, h.length > 0 ? (h.comb === 'parted' ? 2 : 1) : 0];
	own.set(h.color ?? '#ffffff');
	u.hrOwn.value.set(own.r, own.g, own.b, h.color ? 1 : 0);
}

/** A cloth or a rope: what hangs in the picture is a surface of its own (softbody/), so what grows on the mesh would stand where it hung at first.
 * @param {any} o */
const hangs = (o) => !!(o.userData?.cloth || o.userData?.rope);

/** After each look at the tree. @param {any} root objectsGroup */
export function scanHair(root) {
	const tier = shadowTier(get(globalRenderer));
	const low = tier !== 'pc';
	/** @type {[any, any, any][]} */
	const long = [];
	/** @type {[any, any, any][]} */
	const furry = [];
	/** @type {typeof meshes} */
	const next = new Map();
	/** @param {any} o @param {any} hair @param {any} holder @param {any} [coat] @param {Set<any> | null} [bare] its parts without one */
	const walk = (o, hair, holder, coat = null, bare = null) => {
		const own = o.userData?.hair ? hairOf(o.userData.hair) : null;
		const grown = own ? null : furOf(o.userData?.fur);
		if (own) [hair, holder, coat] = [own, o, null];
		if (grown) [hair, holder, coat] = [hairOf(paintedCoat(grown)), o, grown];
		if (grown) bare = bareParts(o);
		// many copies drawn as one mesh (an array, scatter) keep the painted coat: one that grew would stand on none of them
		if (coat && bare?.has(o)) hair = coat = null; // its own children too: a pupil on an eye
		if (coat && o.isMesh && !o.isInstancedMesh && !hangs(o) && o.geometry?.attributes?.position && [o.material].flat().every(Boolean) && [o.material].flat().length) furry.push([o, coat, holder]);
		if (hair && o.isMesh && o.geometry?.attributes?.position && o.material && (Array.isArray(o.material) ? o.material : [o.material]).every(canBeHair)) {
			let e = meshes.get(o);
			if (!e || e.low !== low || e.geometry !== o.geometry || e.source !== holder || !hasDeformer(o, ID)) {
				const u = e?.u ?? {
					hrA: { value: new THREE.Vector4() },
					hrB: { value: new THREE.Vector4() },
					hrTint: { value: new THREE.Color() },
					hrSpan: { value: new THREE.Vector2(1, 1) },
					hrCap: { value: new THREE.Vector4(1, 0, 1, 0) },
					hrOwn: { value: new THREE.Vector4() },
					hrDown: { value: new THREE.Vector3(0, -1, 0) },
					hrSide: { value: new THREE.Vector3(1, 0, 0) },
					hrMid: { value: new THREE.Vector3() },
					hrBare: { value: 0 }
				};
				e = { u, low, geometry: o.geometry, source: holder };
				measure(o, holder, u);
				addDeformer(o, ID, { kind: ID, prefix: 'hr', key: low ? 'hairlow1' : 'hair1', decl: HAIR_DECL, vertex: HAIR_VERTEX, fragment: (/** @type {string} */ s) => hairFragment(s, low), uniforms: u }, { slots: true });
			}
			const shade = e.u.hrCap.value.w; // its coat's own to say (furRuntime.js)
			write(e.u, hair);
			if (coat && shade < 0.5) e.u.hrCap.value.w = shade;
			next.set(o, e);
			if (hair.length > 0 && !hangs(o)) long.push([o, hair, holder]);
		}
		for (const c of o.children) walk(c, hair, holder, coat, bare);
	};
	if (root) walk(root, null, null);
	for (const mesh of meshes.keys()) if (!next.has(mesh)) removeDeformer(mesh, ID);
	meshes = next;
	grow(long, tier);
	if (furry.length) fur ??= import('../fur/furRuntime.js').then((m) => ((fur = m), arraysChanged()), () => (fur = null));
	fur?.scanFur?.(furry, (/** @type {any} */ mesh) => meshes.get(mesh)?.u.hrCap.value ?? null);
	for (const [o, e] of meshes) e.u.hrBare.value = heads.get(o)?.grown ? 0 : 1;
}

/** a shape that is still being dragged waits until it has been the same for this long (ms) */
const QUIET = 300;
/** @type {any} */
let again = 0;
let due = 0;
/** look at the tree once more; the earliest wish wins @param {number} ms */
const lookAgain = (ms) => {
	const at = performance.now() + ms;
	if (again && due <= at) return;
	clearTimeout(again);
	due = at;
	again = setTimeout(() => ((again = 0), arraysChanged()), ms);
};
/** growing takes a while: no mesh grows again before its own time, and after a slow one none does @type {WeakMap<any, number>} */
const rested = new WeakMap();
let rest = 0;
const ball = new THREE.Sphere();
/** @param {any} mesh */
function sizeOf(mesh) {
	if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
	return ball.copy(mesh.geometry.boundingSphere).applyMatrix4(mesh.matrixWorld).radius || 0;
}

/** what this screen did with long hair at its last look: how many heads ask for strands, how many it grows, and which objects' hair it is
 * @type {import('svelte/store').Writable<{ asked: number, most: number, grows: string[], cannot: string[] }>} */
export const strandsHere = writable({ asked: 0, most: 0, grows: [], cannot: [] });
/** ... in words, for one object with long hair, after a look at the tree now @param {any} root objectsGroup @param {string} uuid */
export function strandsNote(root, uuid) {
	scanHair(root);
	return strandsLine(get(strandsHere), uuid);
}
/** how much of a head's strands there is to see: of two heads as big, the longer hair grows @param {any} hair */
const shows = (hair) => 0.4 + 0.6 * Math.min(1, hair.length);

/** The strands: on the biggest few meshes (HEADS), one grown per look, so a record over a whole building costs no more than
 * one over a head. @param {[any, any, any][]} long mesh, record, the object with the record @param {'pc' | 'phone' | 'quest'} tier */
function grow(long, tier) {
	const scene = get(globalScene);
	const asked = long.length;
	if (asked > HEADS[tier]) {
		// who has hair keeps it unless another is clearly bigger
		const size = new Map(long.map(([mesh, hair]) => [mesh, sizeOf(mesh) * shows(hair) * (heads.has(mesh) ? 1.5 : 1)]));
		long = [...long].sort((a, b) => (size.get(b[0]) ?? 0) - (size.get(a[0]) ?? 0)).slice(0, HEADS[tier]);
	}
	const wanted = new Set(scene ? long.map(([mesh]) => mesh) : []);
	for (const [mesh, e] of heads)
		if (!wanted.has(mesh)) {
			e.grown?.dispose();
			heads.delete(mesh);
		}
	let grew = false;
	for (const [mesh, hair, holder] of scene ? long : []) {
		const key = strandKey(hair, tier, long.length);
		const e = heads.get(mesh);
		const flat = !(Math.abs(mesh.matrixWorld.determinant()) > 1e-18);
		const other = !e || e.geometry !== mesh.geometry || e.holder !== holder || (e.grown && e.grown.mesh.parent !== scene) || (!e.grown && e.flat && !flat);
		if (e && !other) {
			e.grown?.write(hair);
			if (e.key === key) {
				e.next = '';
				continue;
			}
			const now = performance.now();
			if (e.next !== key) [e.next, e.since] = [key, now];
			if (now - e.since < QUIET) {
				lookAgain(QUIET + 20);
				continue;
			}
		}
		if (grew) {
			lookAgain(0);
			continue;
		}
		const start = performance.now();
		const ready = Math.max(rest, rested.get(mesh) ?? 0);
		if (start < ready) {
			lookAgain(ready - start + 5);
			continue;
		}
		grew = true;
		e?.grown?.dispose();
		/** @type {ReturnType<typeof growHair>} */
		let grown = null;
		try {
			grown = growHair(mesh, holder, hair, tier, long.length);
		} catch (err) {
			console.log('long hair could not grow', err); // not tried again until its shape changes
		}
		const cost = performance.now() - start;
		rested.set(mesh, start + cost + Math.max(grown ? QUIET : 0, cost * 10));
		if (cost > 40) rest = start + cost * 2;
		heads.set(mesh, { key, next: '', since: 0, flat, geometry: mesh.geometry, holder, grown });
		if (grown) scene.add(grown.mesh);
	}
	const uuids = (/** @type {any[]} */ list) => [...new Set(list.map(([, , holder]) => holder.uuid))];
	const failed = (/** @type {any} */ mesh) => !!heads.get(mesh) && !heads.get(mesh)?.grown;
	const here = { asked, most: HEADS[tier], grows: uuids(long.filter(([mesh]) => !failed(mesh))), cannot: uuids(long.filter(([mesh]) => failed(mesh))) };
	if (JSON.stringify(here) !== JSON.stringify(get(strandsHere))) strandsHere.set(here);
}

/** the strands this screen draws (tests) */
export const strandsDebug = () => [...heads].map(([mesh, e]) => ({ uuid: mesh.uuid, ...e.grown?.debug() }));

/** what this screen draws as hair (tests) */
export function hairDebug() {
	return [...meshes].map(([mesh, e]) => ({ uuid: mesh.uuid, low: e.low, live: hasDeformer(mesh, ID), a: e.u.hrA.value.toArray(), b: e.u.hrB.value.toArray(), down: e.u.hrDown.value.toArray(), span: e.u.hrSpan.value.toArray() }));
}
