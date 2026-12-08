// 111 DEFORM — THE LATTICE ON THE GPU (three + vertexDeform + the shadow marks; no stores).
//
// `object.userData.lattice` (latticeCore.normalizeLattice) deforms every mesh under that object: the object itself
// when it is a mesh, every part of an imported model, every member of a group. Non-destructive: the geometry is never
// written; each mesh gets the lattice as a vertex-stage deformer on vertexDeform's ONE material clone, reading a POSE
// buffer (three floats per control point) that all of the owner's meshes share by reference. Moving a control point
// is therefore a write of three floats, no geometry upload and no recompile.
//
// THE POSE is not the stored block. `lattice.p` is what the person authored (saved, sent); the pose is what is drawn:
// `p`, or a blend on its way to a form, or what a timeline clip says at this instant. So a scrubbed clip or a running
// blend never reaches a save (the rule parkAuthoredAtBase keeps for transforms).
//
// ORDER AGAINST SKINNING (`lattice.order`): 'post' (default) deforms the posed vertex, so the lattice stays where it
// was put and the character moves through it (squash a walking figure against the floor); 'pre' deforms the bind
// pose, so the shape change rides the bones (a fatter arm that still bends). On a mesh with no skeleton they are the
// same thing and the 'post' anchor is used (one evaluation, after morph targets).
//
// WHAT FOLLOWS THE DEFORMED SHAPE HERE
//   the lit pass          position + normal, the block compiled into vertexDeform's clone
//   the shadow passes     customDepthMaterial / customDistanceMaterial carry the same block
//   every OVERRIDE pass   Wireframe, the selection outline's mask, a draw-as mode: `scene.overrideMaterial` draws all
//                         objects with one material, so that material gets the uniform-driven block ONCE
//                         (latticeCore LATTICE_GLSL_ANY) and each deformed mesh hands it its own lattice for its own
//                         draw (`onBeforeRender` / `onAfterRender`, see OVERRIDE PASSES below)
//   picking               an instance `raycast` that deforms on the CPU when asked, cached per pose
//   BOUNDS                `mesh.boundingBox` / `mesh.boundingSphere` as own properties: three's frustum test and
//                         Box3.setFromObject read them before the geometry's, so culling, Frame (F), fly-to and
//                         every box taken of the object follow, and the SHARED geometry's bounds stay untouched.
//                         While a pose moves the box is the cheap one that can only be too large (the geometry's
//                         box grown by the range of the offsets); once it rests for a few frames it is exact.
//                         `mesh.getVertexPosition` deforms too, so a PRECISE box (setFromObject(o, true)) follows.
//
// WHAT IS REFUSED: an instanced or batched mesh (it draws many copies of one mesh, a lattice would bend each copy
// by itself) and a mesh with no positions. `latticeSkipped` lists them with a sentence; the rest of the owner deforms.
//
// A block MADE WITH A NEWER VERSION (latticeCore.latticeIsNewer) is kept on the object and never drawn here.

import * as THREE from 'three';
import { addDeformer, removeDeformer, hasDeformer } from '../vertexDeform.js';
import { markShadowsDirty } from '../render/shadowUpdates.js';
import { markLatticesDirty, takeLatticesDirty } from './latticeMark.js';
import { normalizeLattice, latticeIsNewer, latticeGlsl, latticeKey, deformPoints, evalUvw, offsetRange, pointCount, parseLatticeChannel, poseFromChannels, restPoint, LATTICE_GLSL_ANY, LATTICE_MAX_POINTS } from './latticeCore.js';

/**
 * @typedef {{ mesh: any, id: string, pre: boolean, uniforms: Record<string, any>, depth: any, distance: any,
 *   prev: { frustumCulled: boolean, depth: any, distance: any, own: Record<string, any> }, pick: { key: string, geometry: any } | null,
 *   box: THREE.Box3 | null, sphere: THREE.Sphere | null, boundsKey: string, exact: boolean, matrixVersion: number, last: Float32Array }} MeshRec
 * @typedef {{ owner: any, raw: any, lat: import('./latticeCore.js').Lattice, shape: string, pose: Float32Array, poseVersion: number,
 *   drawnVersion: number, meshes: MeshRec[], weights: Record<string, number>, points: Map<number, number>, animated: boolean,
 *   animDirty: boolean, rest: number, failed: WeakSet<any>, blend: { from: Float32Array, to: Float32Array, t0: number, seconds: number, ease: string } | null }} Rec
 */

/** @type {Map<any, Rec>} owner -> its live record */
const live = new Map();
let frame = 0;
/** the root whose own `childadded` / `childremoved` raise the flag (a load swaps top-level objects with no applier in between) @type {any} */
let hookedRoot = null;
/** owners holding a block made with a newer version (kept, not drawn) @type {Set<any>} */
const newer = new Set();
/** suites: counters, and `lazy` = find new lattices only by the 30-frame fallback (the counterfactual of "deformed
 * on the first frame") */
export const latticeRuntimeForTest = { lazy: false, scans: 0, exactBounds: 0, overrideDraws: 0, overrideArmed: 0 };

export { markLatticesDirty };

const NORMAL_FN = /* glsl */ `
vec3 latNormal(mat3 m, vec3 n) {
	vec3 r = mat3(cross(m[1], m[2]), cross(m[2], m[0]), cross(m[0], m[1])) * n;
	return dot(m[0], cross(m[1], m[2])) < 0.0 ? -r : r;
}
`;

/** does this material's vertex shader carry `vNormal`? @param {any} m */
const isLit = (m) => !!(m?.isMeshStandardMaterial || m?.isMeshPhongMaterial || m?.isMeshLambertMaterial || m?.isMeshToonMaterial || m?.isMeshMatcapMaterial || m?.isMeshNormalMaterial);

const POST_POSITION = /* glsl */ `#include <skinning_vertex>
{ mat3 jm; transformed += latEval(transformed, jm); }`;
const POST_LIT = /* glsl */ `#include <skinning_vertex>
{
	mat3 jm; transformed += latEval(transformed, jm);
	#ifndef FLAT_SHADED
		vec3 ln = latNormal(jm, objectNormal);
		#ifdef FLIP_SIDED
			ln = -ln;
		#endif
		vNormal = normalize(normalMatrix * ln);
	#endif
}`;
const PRE_POSITION = /* glsl */ `#include <begin_vertex>
{ mat3 jm; transformed += latEval(transformed, jm); }`;
const PRE_NORMAL = /* glsl */ `#include <beginnormal_vertex>
{ mat3 jm; latEval(position, jm); objectNormal = normalize(latNormal(jm, objectNormal)); }`;

/** @param {Rec} rec @param {any} mesh @param {boolean} pre @param {Record<string, any>} uniforms */
function specFor(rec, mesh, pre, uniforms) {
	const decl = latticeGlsl(rec.lat.n, rec.lat.mode) + NORMAL_FN;
	/** the block for ONE material: a lit one also turns its normal (an unlit shader has no vNormal to write) @param {any} material */
	const variant = (material) => {
		const lit = isLit(material);
		return {
			key: latticeKey(rec.lat.n, rec.lat.mode, (pre ? 'pre' : 'post') + (lit ? 'L' : 'U')),
			vertex: pre ? PRE_POSITION : '#include <begin_vertex>',
			extra: pre ? (lit ? [{ anchor: 'beginnormal_vertex', code: PRE_NORMAL }] : []) : [{ anchor: 'skinning_vertex', code: lit ? POST_LIT : POST_POSITION }]
		};
	};
	// a mesh with several material slots gets the block in each slot's own clone (vertexDeform `variant`)
	const first = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
	return { kind: 'lattice', prefix: 'lat', decl, ...variant(first), variant, uniforms };
}

/** the shadow pass's material for one deformed mesh @param {'depth' | 'distance'} kind @param {Rec} rec @param {boolean} pre @param {Record<string, any>} uniforms */
function shadowMaterial(kind, rec, pre, uniforms) {
	const m = kind === 'distance' ? new THREE.MeshDistanceMaterial() : new THREE.MeshDepthMaterial();
	const decl = latticeGlsl(rec.lat.n, rec.lat.mode);
	m.onBeforeCompile = (/** @type {any} */ shader) => {
		Object.assign(shader.uniforms, uniforms);
		shader.vertexShader = decl + shader.vertexShader.replace(pre ? '#include <begin_vertex>' : '#include <skinning_vertex>', pre ? PRE_POSITION : POST_POSITION);
	};
	const key = latticeKey(rec.lat.n, rec.lat.mode, (pre ? 'pre' : 'post') + ':' + kind);
	m.customProgramCacheKey = () => key;
	m.userData.isLatticeShadow = true;
	return m;
}

const _ownerInv = new THREE.Matrix4();
const _rel = new THREE.Matrix4();
const _box = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _rest = [0, 0, 0];

/** mesh-local -> box coordinates, and owner-local vectors -> mesh-local @param {Rec} rec @param {MeshRec} m */
function updateMatrices(rec, m) {
	const { owner, lat } = rec;
	if (m.mesh === owner) _rel.identity();
	else {
		owner.updateWorldMatrix(true, false);
		m.mesh.updateWorldMatrix(true, false);
		_rel.copy(_ownerInv.copy(owner.matrixWorld).invert()).multiply(m.mesh.matrixWorld);
	}
	const { min, size } = lat.box;
	_box.makeScale(1 / size[0], 1 / size[1], 1 / size[2]).multiply(_ownerInv.makeTranslation(-min[0], -min[1], -min[2]));
	m.uniforms.latToUvw.value.multiplyMatrices(_box, _rel);
	m.uniforms.latFromOwner.value.setFromMatrix4(_ownerInv.copy(_rel).invert());
	// did the mesh move inside its owner (a member dragged in a group)? its bounds and its pick cache depend on it
	const a = m.uniforms.latToUvw.value.elements, b = m.uniforms.latFromOwner.value.elements, last = m.last;
	let changed = false;
	for (let i = 0; i < 16; i++) if (last[i] !== a[i]) { last[i] = a[i]; changed = true; }
	for (let i = 0; i < 9; i++) if (last[16 + i] !== b[i]) { last[16 + i] = b[i]; changed = true; }
	if (changed) m.matrixVersion++;
}

const _range = [0, 0, 0, 0, 0, 0];
const _dbox = new THREE.Box3();
/** vertices a rested mesh may cost for its exact box (one pass over them, once per rest) */
const EXACT_BOUNDS_MAX = 120000;

/**
 * Keep `mesh.boundingBox` / `boundingSphere` around the DRAWN shape. Not exact: the geometry's own box grown by the
 * range of the offsets (O(points), can only be too large). Exact: one CPU pass over the vertices.
 * @param {Rec} rec @param {MeshRec} m @param {boolean} exact
 */
function updateBounds(rec, m, exact) {
	if (!m.box || !m.sphere) return;
	const geometry = m.mesh.geometry;
	const pos = geometry.attributes.position;
	if (exact && pos.count <= EXACT_BOUNDS_MAX) {
		m.box.setFromArray(deformedPositions(rec, m).positions);
		m.exact = true;
		latticeRuntimeForTest.exactBounds++;
	} else {
		if (!geometry.boundingBox) geometry.computeBoundingBox();
		offsetRange(rec.pose, _range);
		// owner-local displacements seen from the mesh: inside the box of the eight transformed corners
		_dbox.makeEmpty();
		const f = m.uniforms.latFromOwner.value;
		for (let c = 0; c < 8; c++) _dbox.expandByPoint(_v.set(_range[c & 1 ? 3 : 0], _range[c & 2 ? 4 : 1], _range[c & 4 ? 5 : 2]).applyMatrix3(f));
		m.box.copy(geometry.boundingBox);
		m.box.min.add(_dbox.min);
		m.box.max.add(_dbox.max);
		m.exact = false;
	}
	m.box.getBoundingSphere(m.sphere);
	m.boundsKey = boundsKeyOf(rec, m);
}

/** @param {Rec} rec @param {MeshRec} m */
const boundsKeyOf = (rec, m) => rec.poseVersion + '|' + m.matrixVersion + '|' + m.mesh.geometry.id + '|' + m.mesh.geometry.attributes.position.version;

/** @param {Rec} rec @param {any} mesh */
function attachMesh(rec, mesh) {
	const pre = rec.lat.order === 'pre' && !!mesh.isSkinnedMesh;
	const uniforms = {
		latToUvw: { value: new THREE.Matrix4() },
		latFromOwner: { value: new THREE.Matrix3() },
		latMix: { value: 1 },
		latPts: { value: rec.pose },
		// not a uniform (no `value`): what the Cinematic view's node twin needs to build the same sum (fxCover.js)
		latInfo: { n: rec.lat.n, mode: rec.lat.mode, key: rec.shape }
	};
	const id = 'lattice:' + rec.owner.uuid;
	if (!addDeformer(mesh, id, specFor(rec, mesh, pre, uniforms), { slots: true })) return null;
	/** @type {MeshRec} */
	const m = {
		mesh, id, pre, uniforms,
		depth: shadowMaterial('depth', rec, pre, uniforms),
		distance: shadowMaterial('distance', rec, pre, uniforms),
		prev: { frustumCulled: mesh.frustumCulled, depth: mesh.customDepthMaterial, distance: mesh.customDistanceMaterial, own: {} },
		pick: null, box: null, sphere: null, boundsKey: '', exact: false, matrixVersion: 0, last: new Float32Array(25)
	};
	// the instance properties this record puts on the mesh; what was there (an own property only) comes back on detach
	for (const key of OWN_KEYS) if (Object.prototype.hasOwnProperty.call(mesh, key)) m.prev.own[key] = mesh[key];
	mesh.customDepthMaterial = m.depth;
	mesh.customDistanceMaterial = m.distance;
	mesh.raycast = (/** @type {any} */ raycaster, /** @type {any[]} */ intersects) => latticeRaycast(rec, m, raycaster, intersects);
	mesh.getVertexPosition = (/** @type {number} */ index, /** @type {THREE.Vector3} */ target) => drawnVertex(rec, m, index, target);
	const before = m.prev.own.onBeforeRender, after = m.prev.own.onAfterRender;
	mesh.onBeforeRender = (/** @type {any[]} */ ...args) => {
		before?.apply(mesh, args);
		overrideBefore(rec, m, args[0], args[1], args[4]);
	};
	mesh.onAfterRender = (/** @type {any[]} */ ...args) => {
		overrideAfter(args[0], args[1], args[4]);
		after?.apply(mesh, args);
	};
	if (mesh.isSkinnedMesh) {
		// a skinned mesh's bounds depend on its pose of the moment: never culled while deformed
		mesh.frustumCulled = false;
	} else {
		m.box = new THREE.Box3();
		m.sphere = new THREE.Sphere();
		mesh.boundingBox = m.box;
		mesh.boundingSphere = m.sphere;
	}
	updateMatrices(rec, m);
	updateBounds(rec, m, false);
	return m;
}

const OWN_KEYS = ['raycast', 'getVertexPosition', 'onBeforeRender', 'onAfterRender', 'boundingBox', 'boundingSphere'];

/** @param {MeshRec} m */
function detachMesh(m) {
	removeDeformer(m.mesh, m.id);
	const { mesh, prev } = m;
	if (mesh.customDepthMaterial === m.depth) mesh.customDepthMaterial = prev.depth;
	if (mesh.customDistanceMaterial === m.distance) mesh.customDistanceMaterial = prev.distance;
	mesh.frustumCulled = prev.frustumCulled;
	for (const key of OWN_KEYS) {
		if (mesh.isSkinnedMesh && (key === 'boundingBox' || key === 'boundingSphere')) continue; // three's own, never ours
		if (key in prev.own) mesh[key] = prev.own[key];
		else delete mesh[key];
	}
	m.depth.dispose();
	m.distance.dispose();
	m.pick?.geometry.dispose();
}

/** why a mesh cannot be bent by a lattice, or '' @param {any} o @returns {'' | 'instanced' | 'batched' | 'empty'} */
function refusalOf(o) {
	if (o.isInstancedMesh) return 'instanced';
	if (o.isBatchedMesh) return 'batched';
	if (!o.geometry?.attributes?.position || !o.material || (Array.isArray(o.material) && !o.material.length)) return 'empty';
	return '';
}

/** the meshes a lattice on `owner` deforms @param {any} owner */
function meshesUnder(owner) {
	/** @type {any[]} */
	const out = [];
	owner.traverse((/** @type {any} */ o) => {
		if (!o.isMesh || o.userData?.isLatticeHelper || refusalOf(o)) return;
		out.push(o);
	});
	return out;
}

/** @type {Record<string, string>} */
const REFUSAL_TEXT = {
	instanced: 'it draws many copies of one mesh (instanced), and a lattice would bend each copy by itself',
	batched: 'it draws many meshes in one batch, and a lattice would bend each one by itself',
	empty: 'it has no mesh to bend'
};

/**
 * The parts under `owner` a lattice leaves alone, each with the reason as words (the Deform section and the AI's
 * `edit_shape` say them). `deformable` = how many meshes DO deform; 0 means the lattice is refused for this object.
 * @param {any} owner @returns {{ deformable: number, skipped: { uuid: string, name: string, why: string, text: string }[], sentence: string }}
 */
export function latticeSkipped(owner) {
	/** @type {{ uuid: string, name: string, why: string, text: string }[]} */
	const skipped = [];
	let deformable = 0;
	owner?.traverse((/** @type {any} */ o) => {
		if (!o.isMesh || o.userData?.isLatticeHelper) return;
		const why = refusalOf(o);
		if (!why) deformable++;
		else skipped.push({ uuid: o.uuid, name: String(o.name || o.type || 'mesh'), why, text: REFUSAL_TEXT[why] });
	});
	let sentence = '';
	if (!deformable && !skipped.length) sentence = 'This object has no mesh, so there is nothing for a lattice to bend.';
	else if (!deformable) sentence = 'A lattice cannot bend this object: ' + skipped[0].text + '. Turn it into separate objects first.';
	else if (skipped.length) {
		const names = skipped.slice(0, 3).map((x) => x.name).join(', ') + (skipped.length > 3 ? ' and ' + (skipped.length - 3) + ' more' : '');
		sentence = skipped.length + (skipped.length === 1 ? ' part is' : ' parts are') + ' left as ' + (skipped.length === 1 ? 'it is' : 'they are') + ' (' + names + '): ' + skipped[0].text + '.';
	}
	return { deformable, skipped, sentence };
}

/** Does this object hold a deformation made with a newer version (kept, not drawn, not editable here)? @param {any} owner */
export const latticeMadeNewer = (owner) => latticeIsNewer(owner?.userData?.lattice);

/** @param {Rec} rec */
function detach(rec) {
	for (const m of rec.meshes) detachMesh(m);
	rec.meshes = [];
	live.delete(rec.owner);
	markShadowsDirty('lattice');
}

/** Bring `owner`'s record in line with its stored block. @param {any} owner @returns {Rec | null} */
function sync(owner) {
	const raw = owner.userData?.lattice;
	let rec = live.get(owner) ?? null;
	if (!raw) {
		if (rec) detach(rec);
		return null;
	}
	if (rec && rec.raw === raw) return rec;
	const lat = normalizeLattice(raw);
	if (!lat) {
		if (rec) detach(rec);
		if (latticeIsNewer(raw) && !newer.has(owner)) {
			newer.add(owner);
			newerListener?.(owner);
		}
		return null;
	}
	const shape = lat.n.join('x') + lat.mode + (lat.order ?? 'post');
	if (rec && rec.shape !== shape) {
		detach(rec);
		rec = null;
	}
	if (!rec) {
		rec = {
			owner, raw, lat, shape, pose: Float32Array.from(lat.p), poseVersion: 1, drawnVersion: 0, meshes: [],
			weights: {}, points: new Map(), animated: false, animDirty: false, rest: 0, failed: new WeakSet(), blend: null
		};
		live.set(owner, rec);
		for (const mesh of meshesUnder(owner)) {
			const m = attachMesh(rec, mesh);
			if (m) rec.meshes.push(m);
			else rec.failed.add(mesh);
		}
		return rec;
	}
	rec.raw = raw;
	rec.lat = lat;
	// a new authored shape: draw it, unless a blend is on its way there or a clip owns the pose
	if (!rec.blend && !rec.animated) {
		rec.pose.set(lat.p);
		rec.poseVersion++;
	} else rec.animDirty = rec.animated;
	return rec;
}

/** @type {Record<string, (k: number) => number>} */
const EASE = {
	linear: (k) => k,
	in: (k) => k * k,
	out: (k) => 1 - (1 - k) * (1 - k),
	inout: (k) => k * k * (3 - 2 * k),
	// overshoots by ~10 % and settles: a form change that reads as rubber
	spring: (k) => 1 + 2.70158 * (k - 1) ** 3 + 1.70158 * (k - 1) ** 2
};
export const LATTICE_EASES = Object.keys(EASE);

/**
 * The one per-frame entry (Scene's task, after clips and the sim): finds lattices that appeared or went, advances
 * blends, folds a clip's channels into the pose, keeps each mesh's matrices current and marks the shadows when a
 * pose moved.
 * @param {any} root the objects group @param {number} [now] performance.now()
 */
export function tickLattices(root, now = performance.now()) {
	frame++;
	// DEFORMED ON THE FIRST FRAME: this runs before the frame is drawn, and it looks for new lattices whenever an
	// applier said so (markLatticesDirty: an arriving object, an undo, a restore) or an object joined or left the
	// root (a load, with no applier in between). The 30-frame scan stays as the net under both.
	if (root !== hookedRoot) {
		hookedRoot?.removeEventListener?.('childadded', markLatticesDirty);
		hookedRoot?.removeEventListener?.('childremoved', markLatticesDirty);
		hookedRoot = root ?? null;
		root?.addEventListener?.('childadded', markLatticesDirty);
		root?.addEventListener?.('childremoved', markLatticesDirty);
		markLatticesDirty();
	}
	const raised = takeLatticesDirty();
	if (root && ((raised && !latticeRuntimeForTest.lazy) || frame % 30 === 0)) {
		latticeRuntimeForTest.scans++;
		/** @type {Set<any>} */
		const found = new Set();
		root.traverse((/** @type {any} */ o) => {
			if (o.userData?.lattice) found.add(o);
		});
		for (const o of found) sync(o);
		for (const rec of [...live.values()]) if (!found.has(rec.owner)) detach(rec);
		for (const o of [...newer]) if (!found.has(o) || !latticeIsNewer(o.userData?.lattice)) newer.delete(o);
	}
	for (const rec of [...live.values()]) {
		if (rec.owner.userData?.lattice !== rec.raw) sync(rec.owner);
		if (live.get(rec.owner) !== rec) continue;
		// a part arrived or left under the owner (a model's meshes land after its root, a member joins a group):
		// counted every frame for the few owners that have a lattice, so the part is bent on the frame it shows
		if (rec.meshes.length !== countMeshesUnder(rec.owner, rec.failed)) reattach(rec);
	}
	for (const rec of live.values()) {
		if (rec.blend) {
			const b = rec.blend;
			const k = b.seconds > 0 ? Math.min(1, Math.max(0, (now - b.t0) / (b.seconds * 1000))) : 1;
			const e = (EASE[b.ease] ?? EASE.inout)(k);
			for (let i = 0; i < rec.pose.length; i++) rec.pose[i] = b.from[i] + (b.to[i] - b.from[i]) * e;
			rec.poseVersion++;
			if (k >= 1) rec.blend = null;
		} else if (rec.animDirty) {
			rec.animDirty = false;
			if (rec.animated) poseFromChannels(rec.lat, rec.weights, rec.points, rec.pose);
			else rec.pose.set(rec.lat.p);
			rec.poseVersion++;
		}
		const cur = rec;
		let moved = cur.drawnVersion !== cur.poseVersion;
		for (const m of cur.meshes) {
			// the material was swapped under us (an Inspector edit, a shader graph): put the deformer back
			if (!hasDeformer(m.mesh, m.id)) addDeformer(m.mesh, m.id, specFor(cur, m.mesh, m.pre, m.uniforms), { slots: true });
			const before = m.matrixVersion;
			updateMatrices(cur, m);
			if (m.matrixVersion !== before) moved = true;
		}
		cur.rest = moved ? 0 : cur.rest + 1;
		for (const m of cur.meshes) {
			if (m.boundsKey !== boundsKeyOf(cur, m)) updateBounds(cur, m, false);
			else if (!m.exact && cur.rest >= REST_FRAMES && exactBudget > 0) {
				exactBudget--;
				updateBounds(cur, m, true);
			}
		}
		if (cur.drawnVersion !== cur.poseVersion) {
			cur.drawnVersion = cur.poseVersion;
			markShadowsDirty('lattice');
		}
	}
	exactBudget = 1;
}

/** frames a pose must rest before a mesh's box is made exact, and how many meshes get theirs in one frame */
const REST_FRAMES = 12;
let exactBudget = 1;

/** the owner's mesh list changed: attach the new parts, let go of the gone ones, keep the pose @param {Rec} rec */
function reattach(rec) {
	const now = new Set(meshesUnder(rec.owner));
	rec.meshes = rec.meshes.filter((m) => {
		if (now.has(m.mesh)) return true;
		detachMesh(m);
		return false;
	});
	const have = new Set(rec.meshes.map((m) => m.mesh));
	for (const mesh of now) {
		if (have.has(mesh)) continue;
		const m = attachMesh(rec, mesh);
		if (m) rec.meshes.push(m);
		else rec.failed.add(mesh);
	}
	markShadowsDirty('lattice');
}

/** @param {any} owner @param {WeakSet<any>} failed meshes the deformer registry would not take */
function countMeshesUnder(owner, failed) {
	let n = 0;
	owner.traverse((/** @type {any} */ o) => {
		if (o.isMesh && !o.userData?.isLatticeHelper && !refusalOf(o) && !failed.has(o)) n++;
	});
	return n;
}

/** @type {((owner: any) => void) | null} */
let newerListener = null;
/** Told once per object when a block made with a newer version is first met (latticeActions shows the notice). @param {((owner: any) => void) | null} fn */
export function onLatticeNewer(fn) {
	newerListener = fn;
}

// --- OVERRIDE PASSES ------------------------------------------------------------------------------------------
// `scene.overrideMaterial` (the Wireframe view, a draw-as mode, postprocessing's outline mask and depth passes) draws
// every object with ONE material, so the block compiled into a mesh's own material is not in that draw and the pass
// showed the plain mesh. The override material is given the uniform-driven block once (`armOverride`: its
// onBeforeCompile is wrapped, whatever it was stays first). three uploads a material's uniforms only when the
// material or the program changes between two draws, so a deformed mesh, just before its own draw, writes its lattice
// into the shared holders and drops the bound program (`state.useProgram(null)`): the draw that follows uploads
// them. Just after, the holders go back to "no lattice" the same way, so the next plain mesh is drawn plain.

/** @type {WeakMap<any, { holders: Record<string, { value: any }>, ok: boolean | null }>} */
const armed = new WeakMap();
const NO_POINTS = new Float32Array(LATTICE_MAX_POINTS * 3);

/** @param {any} shader @param {{ holders: Record<string, { value: any }>, ok: boolean | null }} a */
function patchOverride(shader, a) {
	let vs = String(shader.vertexShader ?? '');
	const BEGIN = '#include <begin_vertex>', SKIN = '#include <skinning_vertex>', NORMAL = '#include <beginnormal_vertex>';
	if (!vs.includes(BEGIN) || vs.includes('lovEval')) {
		a.ok = vs.includes('lovEval');
		return;
	}
	const at = (/** @type {string} */ cond) => `\n\tif (${cond}) { mat3 lovJ; transformed += lovEval(transformed, lovJ); }\n`;
	if (vs.includes(SKIN)) {
		vs = vs.replace(BEGIN, BEGIN + at('lovOn > 0.5 && lovPre > 0.5'));
		vs = vs.replace(SKIN, SKIN + at('lovOn > 0.5 && lovPre < 0.5'));
	} else vs = vs.replace(BEGIN, BEGIN + at('lovOn > 0.5'));
	if (vs.includes(NORMAL)) vs = vs.replace(NORMAL, NORMAL + '\n\tif (lovOn > 0.5) { mat3 lovJ; lovEval(position, lovJ); objectNormal = normalize(lovNormal(lovJ, objectNormal)); }\n');
	// declarations go after a #version line when the shader has its own, else first
	const version = /^\s*#version[^\n]*\n/.exec(vs);
	vs = version ? version[0] + LATTICE_GLSL_ANY + vs.slice(version[0].length) : LATTICE_GLSL_ANY + vs;
	shader.vertexShader = vs;
	Object.assign(shader.uniforms, a.holders);
	a.ok = true;
}

/** @param {any} material */
function armOverride(material) {
	let a = armed.get(material);
	if (a) return a;
	a = {
		holders: {
			lovOn: { value: 0 }, lovPre: { value: 0 }, lovBez: { value: 0 }, lovN: { value: new THREE.Vector3(2, 2, 2) },
			lovToUvw: { value: new THREE.Matrix4() }, lovFromOwner: { value: new THREE.Matrix3() }, lovPts: { value: NO_POINTS }
		},
		ok: null
	};
	armed.set(material, a);
	const entry = a;
	const previous = material.onBeforeCompile;
	const hadKey = Object.prototype.hasOwnProperty.call(material, 'customProgramCacheKey') ? material.customProgramCacheKey : null;
	const baseKey = hadKey ? null : String(previous);
	material.onBeforeCompile = function (/** @type {any} */ shader, /** @type {any} */ renderer) {
		if (typeof previous === 'function') previous.call(this, shader, renderer);
		patchOverride(shader, entry);
	};
	material.customProgramCacheKey = function () {
		return (hadKey ? hadKey.call(this) : baseKey) + '|lov1';
	};
	material.needsUpdate = true;
	latticeRuntimeForTest.overrideArmed++;
	return a;
}

/** @param {Rec} rec @param {MeshRec} m @param {any} renderer @param {any} scene @param {any} material */
function overrideBefore(rec, m, renderer, scene, material) {
	if (!material || !scene || scene.overrideMaterial !== material || !renderer?.isWebGLRenderer) return;
	if (material === m.depth || material === m.distance) return;
	const a = armOverride(material);
	if (a.ok === false) return; // its vertex shader has no place for the block: this pass draws the plain mesh
	const h = a.holders, u = m.uniforms;
	h.lovOn.value = 1;
	h.lovPre.value = m.pre ? 1 : 0;
	h.lovBez.value = rec.lat.mode === 'bez' ? 1 : 0;
	h.lovN.value.set(rec.lat.n[0], rec.lat.n[1], rec.lat.n[2]);
	h.lovToUvw.value.copy(u.latToUvw.value);
	h.lovFromOwner.value.copy(u.latFromOwner.value);
	h.lovPts.value = rec.pose;
	renderer.state.useProgram(null);
	latticeRuntimeForTest.overrideDraws++;
}

/** @param {any} renderer @param {any} scene @param {any} material */
function overrideAfter(renderer, scene, material) {
	const a = material && scene?.overrideMaterial === material ? armed.get(material) : null;
	if (!a || a.holders.lovOn.value === 0) return;
	a.holders.lovOn.value = 0;
	a.holders.lovPts.value = NO_POINTS;
	renderer.state?.useProgram(null);
}

/** the record of an owner, made now if its block is there but no tick has seen it yet @param {any} owner */
function recOf(owner) {
	const rec = live.get(owner);
	if (rec && owner.userData?.lattice === rec.raw) return rec;
	return owner?.userData?.lattice ? sync(owner) : null;
}

/** The drawn offsets of an owner (three per point), or null. A live view: do not keep it across a count change. @param {any} owner */
export function latticePoseOf(owner) {
	return recOf(owner)?.pose ?? null;
}

/**
 * Write one control point of the POSE (a gizmo drag's preview: nothing stored, nothing sent).
 * @param {any} owner @param {number} index @param {number} x @param {number} y @param {number} z
 */
export function previewLatticePoint(owner, index, x, y, z) {
	const rec = recOf(owner);
	if (!rec || index < 0 || index >= pointCount(rec.lat.n)) return;
	rec.blend = null;
	rec.pose[index * 3] = x;
	rec.pose[index * 3 + 1] = y;
	rec.pose[index * 3 + 2] = z;
	rec.poseVersion++;
}

/**
 * Blend the drawn pose from where it is to `target` (offsets, three per point) over `seconds`.
 * @param {any} owner @param {ArrayLike<number>} target @param {number} seconds @param {string} [ease] @param {number} [now]
 */
export function blendLatticeTo(owner, target, seconds, ease = 'inout', now = performance.now()) {
	const rec = recOf(owner);
	if (!rec || target.length !== rec.pose.length) return false;
	rec.blend = { from: Float32Array.from(rec.pose), to: Float32Array.from(target), t0: now, seconds: Math.max(0, Number(seconds) || 0), ease };
	return true;
}

/** Is a blend still running on this owner? @param {any} owner */
export const latticeBlending = (owner) => !!live.get(owner)?.blend;

/**
 * A timeline channel's value for this instant (`lat.<i>.<axis>` or `lat.form.<name>`); the next tick folds every
 * channel written since `clearLatticeChannels` into the pose. @param {any} owner @param {string} channel @param {number} v
 */
export function setLatticeChannel(owner, channel, v) {
	const ch = parseLatticeChannel(channel);
	const rec = ch ? recOf(owner) : null;
	if (!rec || !ch) return false;
	if (ch.form) rec.weights[ch.form] = v;
	else rec.points.set(ch.index * 3 + ch.axis, v);
	rec.animated = true;
	rec.animDirty = true;
	rec.blend = null;
	return true;
}

/** A clip let go of the object (its base pose is being restored): back to the authored shape. @param {any} owner */
export function clearLatticeChannels(owner) {
	const rec = live.get(owner);
	if (!rec || !rec.animated) return;
	for (const k in rec.weights) delete rec.weights[k];
	rec.points.clear();
	rec.animated = false;
	rec.animDirty = true;
}

/** Can a clip drive this channel on this object? @param {any} owner @param {string} channel */
export function latticeChannelApplies(owner, channel) {
	const ch = parseLatticeChannel(channel);
	const lat = owner?.userData?.lattice;
	if (!ch || !lat?.n) return false;
	return ch.form ? !!lat.forms?.[ch.form] : ch.index < lat.n[0] * lat.n[1] * lat.n[2];
}

/** What a channel reads NOW from the authored block (a key at t > 0 starts from it). @param {any} owner @param {string} channel */
export function latticeChannelValue(owner, channel) {
	const ch = parseLatticeChannel(channel);
	const lat = owner?.userData?.lattice;
	if (!ch || !lat) return 0;
	if (ch.form) return lat.form === ch.form ? 1 : 0;
	return Number(lat.p?.[ch.index * 3 + ch.axis]) || 0;
}

/** World position of control point `index` as drawn (rest + pose). @param {any} owner @param {number} index @param {THREE.Vector3} out */
export function latticeWorldPoint(owner, index, out) {
	const rec = recOf(owner);
	if (!rec) return null;
	restPoint(rec.lat, index, _rest);
	out.set(_rest[0] + rec.pose[index * 3], _rest[1] + rec.pose[index * 3 + 1], _rest[2] + rec.pose[index * 3 + 2]);
	owner.updateWorldMatrix(true, false);
	return out.applyMatrix4(owner.matrixWorld);
}

/** A box for a new lattice: the owner-local bounds of every mesh under it (a skinned mesh as posed now). @param {any} owner */
export function fitLatticeBox(owner) {
	const box = new THREE.Box3();
	const part = new THREE.Box3();
	owner.updateWorldMatrix(true, true);
	_ownerInv.copy(owner.matrixWorld).invert();
	for (const mesh of meshesUnder(owner)) {
		if (mesh.isSkinnedMesh) {
			mesh.computeBoundingBox();
			part.copy(mesh.boundingBox);
		} else {
			if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
			part.copy(mesh.geometry.boundingBox);
		}
		box.union(part.applyMatrix4(_rel.multiplyMatrices(_ownerInv, mesh.matrixWorld)));
	}
	if (box.isEmpty()) return null;
	const size = box.getSize(new THREE.Vector3());
	return { min: box.min.toArray(), size: [Math.max(size.x, 1e-3), Math.max(size.y, 1e-3), Math.max(size.z, 1e-3)] };
}

/**
 * One mesh's positions as drawn, on the CPU (three per vertex, mesh-local; a skinned mesh as posed). `normals` are
 * filled when asked and the mesh is not skinned.
 * @param {Rec} rec @param {MeshRec} m @param {boolean} [withNormals]
 */
function deformedPositions(rec, m, withNormals = false) {
	const { mesh } = m;
	const pos = mesh.geometry.attributes.position;
	const out = new Float32Array(pos.count * 3);
	const skinned = !!mesh.isSkinnedMesh;
	for (let i = 0; i < pos.count; i++) {
		if (skinned && !m.pre) THREE.SkinnedMesh.prototype.getVertexPosition.call(mesh, i, _v);
		else _v.fromBufferAttribute(pos, i);
		out[i * 3] = _v.x;
		out[i * 3 + 1] = _v.y;
		out[i * 3 + 2] = _v.z;
	}
	/** @type {Float32Array | null} */
	let normals = null;
	const na = mesh.geometry.attributes.normal;
	if (withNormals && na && !skinned) {
		normals = new Float32Array(na.count * 3);
		for (let i = 0; i < na.count; i++) {
			_v.fromBufferAttribute(na, i);
			normals[i * 3] = _v.x;
			normals[i * 3 + 1] = _v.y;
			normals[i * 3 + 2] = _v.z;
		}
	}
	updateMatrices(rec, m);
	deformPoints(rec.lat, rec.pose, out, m.uniforms.latToUvw.value.elements, m.uniforms.latFromOwner.value.elements, normals);
	if (skinned && m.pre)
		for (let i = 0; i < pos.count; i++) {
			mesh.applyBoneTransform(i, _v.fromArray(out, i * 3));
			_v.toArray(out, i * 3);
		}
	return { positions: out, normals };
}

const _d = [0, 0, 0];
/**
 * `mesh.getVertexPosition` while deformed: one vertex AS DRAWN (morphs, the lattice, the bones, in the lattice's
 * order), so a precise box or any reader of posed vertices sees the shape on screen.
 * @param {Rec} rec @param {MeshRec} m @param {number} index @param {THREE.Vector3} target
 */
function drawnVertex(rec, m, index, target) {
	const { mesh } = m;
	const skinned = !!mesh.isSkinnedMesh;
	if (skinned && !m.pre) THREE.SkinnedMesh.prototype.getVertexPosition.call(mesh, index, target);
	else THREE.Mesh.prototype.getVertexPosition.call(mesh, index, target);
	const e = m.uniforms.latToUvw.value.elements, f = m.uniforms.latFromOwner.value.elements;
	const { x, y, z } = target;
	evalUvw(rec.lat.n, rec.lat.mode, rec.pose, e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14], _d, null);
	target.set(x + f[0] * _d[0] + f[3] * _d[1] + f[6] * _d[2], y + f[1] * _d[0] + f[4] * _d[1] + f[7] * _d[2], z + f[2] * _d[0] + f[5] * _d[1] + f[8] * _d[2]);
	if (skinned && m.pre) mesh.applyBoneTransform(index, target);
	return target;
}

// made on the first pick, not at module load: a three object draws its uuid from Math.random, and a draw at boot
// shifts every seeded run's peer id (template-parity: the starter-game avatar is picked from that id)
/** @type {THREE.Mesh | null} */
let pickMesh_ = null;
let picks = 0;

/** `mesh.raycast` while deformed: the ray meets the DRAWN shape. @param {Rec} rec @param {MeshRec} m @param {any} raycaster @param {any[]} intersects */
function latticeRaycast(rec, m, raycaster, intersects) {
	const { mesh } = m;
	const geometry = mesh.geometry;
	updateMatrices(rec, m);
	// a skinned mesh's shape depends on its pose: recomputed per pick, as three's own skinned raycast does per vertex
	const key = mesh.isSkinnedMesh ? '' : boundsKeyOf(rec, m);
	if (!m.pick || !key || m.pick.key !== key) {
		m.pick?.geometry.dispose();
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.BufferAttribute(deformedPositions(rec, m).positions, 3));
		if (geometry.index) g.setIndex(geometry.index);
		for (const grp of geometry.groups) g.addGroup(grp.start, grp.count, grp.materialIndex);
		g.setDrawRange(geometry.drawRange.start, geometry.drawRange.count);
		m.pick = { key, geometry: g };
		picks++;
	}
	if (!pickMesh_) {
		pickMesh_ = new THREE.Mesh();
		pickMesh_.matrixAutoUpdate = false;
	}
	const pickMesh = pickMesh_;
	pickMesh.geometry = m.pick.geometry;
	pickMesh.material = mesh.material;
	pickMesh.matrixWorld.copy(mesh.matrixWorld);
	/** @type {any[]} */
	const hits = [];
	THREE.Mesh.prototype.raycast.call(pickMesh, raycaster, hits);
	for (const h of hits) {
		h.object = mesh;
		intersects.push(h);
	}
}

/**
 * APPLY, the frames half: every mesh a lattice on `owner` bends, with the two matrices that take a point of that
 * mesh into the lattice's box and an owner-local offset back (latticeCore.deformPoints takes them as they are).
 * @param {any} owner @returns {{ mesh: any, toUvw: number[], fromOwner: number[] }[]}
 */
export function latticeMeshFrames(owner) {
	const rec = recOf(owner);
	if (!rec) return [];
	return rec.meshes.map((m) => {
		updateMatrices(rec, m);
		return { mesh: m.mesh, toUvw: m.uniforms.latToUvw.value.elements.slice(), fromOwner: m.uniforms.latFromOwner.value.elements.slice() };
	});
}

/**
 * Every mesh under `owner` AS DRAWN, on the CPU (mesh-local, a skinned mesh posed, in the lattice's own order): the
 * ground truth a suite draws beside the GPU's result, and what picking tests against.
 * @param {any} owner @returns {{ mesh: any, positions: Float32Array }[]}
 */
export function latticeDrawnPositions(owner) {
	const rec = recOf(owner);
	return rec ? rec.meshes.map((m) => ({ mesh: m.mesh, positions: deformedPositions(rec, m).positions })) : [];
}

/** What is live (suites, the report's numbers). */
export function latticeStats() {
	let meshes = 0, vertices = 0, points = 0;
	for (const rec of live.values()) {
		points += pointCount(rec.lat.n);
		for (const m of rec.meshes) {
			meshes++;
			vertices += m.mesh.geometry.attributes.position.count;
		}
	}
	return { owners: live.size, meshes, vertices, points, pickBuilds: picks, newer: newer.size };
}

/** Drop everything (a scene clear, tests). */
export function resetLattices() {
	for (const rec of [...live.values()]) detach(rec);
	newer.clear();
	markLatticesDirty();
}
