// SPIKE mac-deform-lattice — THE LATTICE ON THE GPU (three + vertexDeform + the shadow marks; no stores).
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
// WHAT FOLLOWS THE DEFORMED SHAPE HERE: the lit pass (position + normal), the shadow passes (customDepthMaterial /
// customDistanceMaterial carry the same block), picking (an instance `raycast` that deforms on the CPU when asked),
// and culling (frustumCulled off while deformed: the geometry's own bounds no longer contain it).

import * as THREE from 'three';
import { addDeformer, removeDeformer, hasDeformer } from '../vertexDeform.js';
import { markShadowsDirty } from '../render/shadowUpdates.js';
import { normalizeLattice, latticeGlsl, latticeKey, deformPoints, pointCount, parseLatticeChannel, poseFromChannels, restPoint } from './latticeCore.js';

/**
 * @typedef {{ mesh: any, id: string, pre: boolean, uniforms: Record<string, { value: any }>, depth: any, distance: any,
 *   prev: { frustumCulled: boolean, depth: any, distance: any, ownRaycast: any }, pick: { key: string, geometry: any } | null }} MeshRec
 * @typedef {{ owner: any, raw: any, lat: import('./latticeCore.js').Lattice, shape: string, pose: Float32Array, poseVersion: number,
 *   drawnVersion: number, meshes: MeshRec[], weights: Record<string, number>, points: Map<number, number>, animated: boolean,
 *   animDirty: boolean, blend: { from: Float32Array, to: Float32Array, t0: number, seconds: number, ease: string } | null }} Rec
 */

/** @type {Map<any, Rec>} owner -> its live record */
const live = new Map();
let dirty = true;
let frame = 0;

/** Something that can carry a lattice changed (an applier, a load, an edit): rescan on the next tick. */
export function markLatticesDirty() {
	dirty = true;
}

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

/** @param {Rec} rec @param {any} mesh @param {boolean} pre @param {Record<string, { value: any }>} uniforms */
function specFor(rec, mesh, pre, uniforms) {
	const lit = isLit(mesh.material);
	const decl = latticeGlsl(rec.lat.n, rec.lat.mode) + NORMAL_FN;
	return {
		kind: 'lattice',
		prefix: 'lat',
		key: latticeKey(rec.lat.n, rec.lat.mode, (pre ? 'pre' : 'post') + (lit ? 'L' : 'U')),
		decl,
		vertex: pre ? PRE_POSITION : '#include <begin_vertex>',
		extra: pre ? (lit ? [{ anchor: 'beginnormal_vertex', code: PRE_NORMAL }] : []) : [{ anchor: 'skinning_vertex', code: lit ? POST_LIT : POST_POSITION }],
		uniforms
	};
}

/** the shadow pass's material for one deformed mesh @param {'depth' | 'distance'} kind @param {Rec} rec @param {boolean} pre @param {Record<string, { value: any }>} uniforms */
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
}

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
	if (!addDeformer(mesh, id, specFor(rec, mesh, pre, uniforms))) return null;
	/** @type {MeshRec} */
	const m = {
		mesh, id, pre, uniforms,
		depth: shadowMaterial('depth', rec, pre, uniforms),
		distance: shadowMaterial('distance', rec, pre, uniforms),
		prev: { frustumCulled: mesh.frustumCulled, depth: mesh.customDepthMaterial, distance: mesh.customDistanceMaterial, ownRaycast: Object.prototype.hasOwnProperty.call(mesh, 'raycast') ? mesh.raycast : undefined },
		pick: null
	};
	mesh.customDepthMaterial = m.depth;
	mesh.customDistanceMaterial = m.distance;
	mesh.frustumCulled = false;
	mesh.raycast = (/** @type {any} */ raycaster, /** @type {any[]} */ intersects) => latticeRaycast(rec, m, raycaster, intersects);
	updateMatrices(rec, m);
	return m;
}

/** @param {MeshRec} m */
function detachMesh(m) {
	removeDeformer(m.mesh, m.id);
	const { mesh, prev } = m;
	if (mesh.customDepthMaterial === m.depth) mesh.customDepthMaterial = prev.depth;
	if (mesh.customDistanceMaterial === m.distance) mesh.customDistanceMaterial = prev.distance;
	mesh.frustumCulled = prev.frustumCulled;
	if (prev.ownRaycast) mesh.raycast = prev.ownRaycast;
	else delete mesh.raycast;
	m.depth.dispose();
	m.distance.dispose();
	m.pick?.geometry.dispose();
}

/** the meshes a lattice on `owner` deforms @param {any} owner */
function meshesUnder(owner) {
	/** @type {any[]} */
	const out = [];
	owner.traverse((/** @type {any} */ o) => {
		if (!o.isMesh || o.isInstancedMesh || o.isBatchedMesh || o.userData?.isLatticeHelper) return;
		if (!o.geometry?.attributes?.position || !o.material || Array.isArray(o.material)) return;
		out.push(o);
	});
	return out;
}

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
			weights: {}, points: new Map(), animated: false, animDirty: false, blend: null
		};
		live.set(owner, rec);
		for (const mesh of meshesUnder(owner)) {
			const m = attachMesh(rec, mesh);
			if (m) rec.meshes.push(m);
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
	if (root && (dirty || frame % 30 === 0)) {
		dirty = false;
		/** @type {Set<any>} */
		const found = new Set();
		root.traverse((/** @type {any} */ o) => {
			if (o.userData?.lattice) found.add(o);
		});
		for (const o of found) sync(o);
		for (const rec of [...live.values()]) {
			if (!found.has(rec.owner)) detach(rec);
			else if (rec.meshes.length !== meshesUnder(rec.owner).length) {
				// a part was added or removed under the owner: rebuild its list
				const raw = rec.raw;
				detach(rec);
				rec.owner.userData.lattice = raw;
				sync(rec.owner);
			}
		}
	}
	for (const rec of live.values()) {
		if (rec.owner.userData?.lattice !== rec.raw) sync(rec.owner);
		if (!live.has(rec.owner)) continue;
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
		for (const m of rec.meshes) {
			// the material was swapped under us (an Inspector edit, a shader graph): put the deformer back
			if (!hasDeformer(m.mesh, m.id)) addDeformer(m.mesh, m.id, specFor(rec, m.mesh, m.pre, m.uniforms));
			updateMatrices(rec, m);
		}
		if (rec.drawnVersion !== rec.poseVersion) {
			rec.drawnVersion = rec.poseVersion;
			markShadowsDirty('lattice');
		}
	}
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
		if (skinned && !m.pre) mesh.getVertexPosition(i, _v);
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

const pickMesh = new THREE.Mesh();
pickMesh.matrixAutoUpdate = false;
let picks = 0;

/** `mesh.raycast` while deformed: the ray meets the DRAWN shape. @param {Rec} rec @param {MeshRec} m @param {any} raycaster @param {any[]} intersects */
function latticeRaycast(rec, m, raycaster, intersects) {
	const { mesh } = m;
	const geometry = mesh.geometry;
	updateMatrices(rec, m);
	// a skinned mesh's shape depends on its pose: recomputed per pick, as three's own skinned raycast does per vertex
	const key = mesh.isSkinnedMesh ? '' : rec.poseVersion + '|' + geometry.id + '|' + geometry.attributes.position.version + '|' + m.uniforms.latToUvw.value.elements.join(',');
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
 * APPLY, the maths half: every mesh under `owner` as it is drawn now, for the caller to commit. A skinned mesh bakes
 * only in 'pre' order (the bind pose is what a geometry holds; a 'post' lattice depends on the pose of the moment),
 * and is returned as `refused`.
 * @param {any} owner
 * @returns {{ mesh: any, positions?: Float32Array, normals?: Float32Array | null, refused?: string }[]}
 */
export function bakeLatticeMeshes(owner) {
	const rec = recOf(owner);
	if (!rec) return [];
	return rec.meshes.map((m) => {
		if (m.mesh.isSkinnedMesh && !m.pre) return { mesh: m.mesh, refused: 'post-skin' };
		if (m.mesh.isSkinnedMesh) {
			// bind-pose bake: deform the raw attribute, no bone transform
			const pos = m.mesh.geometry.attributes.position;
			const out = new Float32Array(pos.count * 3);
			for (let i = 0; i < pos.count; i++) _v.fromBufferAttribute(pos, i).toArray(out, i * 3);
			updateMatrices(rec, m);
			deformPoints(rec.lat, rec.pose, out, m.uniforms.latToUvw.value.elements, m.uniforms.latFromOwner.value.elements, null);
			return { mesh: m.mesh, positions: out, normals: null };
		}
		const { positions, normals } = deformedPositions(rec, m, true);
		return { mesh: m.mesh, positions, normals };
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
	return { owners: live.size, meshes, vertices, points, pickBuilds: picks };
}

/** Drop everything (a scene clear, tests). */
export function resetLattices() {
	for (const rec of [...live.values()]) detach(rec);
	dirty = true;
}
