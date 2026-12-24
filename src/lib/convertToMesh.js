// CONVERT TO MESH, out of objectActions: only the object menu and the AI tools merge meshes, and Play downloaded it at start.
import { normalizeRelief } from './materialParamRules.js';
import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup, lockedObjects, pokeScene } from '../stores/sceneStore';
import { peers, showToast } from '../stores/appStore';
import { recordObjectPresence, beginHistoryBatch, endHistoryBatch, historyBatchOpen } from './history';
import { parkAnimatedAtBase } from './flowRuntime';
import { canEditObject, warnViewerReadOnly } from './objectPermissions';
import { applySelectionSet, deleteObjectsByUuid, selectionTintOriginals } from './objectActions';

// mergeGeometries wants every input to carry the SAME attribute set, so each
// source geometry is normalized down to this triple (extras like color/uv1/
// tangent/skinning are dropped, a missing normal/uv is generated).
const MERGE_ATTRIBUTES = ['position', 'normal', 'uv'];
/** the geometry's vertex colours as float rgb (white where it has none) @param {any} g */
function colorRgb(g) {
	const n = g.attributes.position.count;
	const out = new Float32Array(n * 3).fill(1);
	const c = g.attributes.color;
	if (c) for (let i = 0; i < n; i++) {
		out[i * 3] = c.getX(i);
		out[i * 3 + 1] = c.getY(i);
		out[i * 3 + 2] = c.getZ(i);
	}
	return new THREE.BufferAttribute(out, 3);
}

/** @param {any} ancestor @param {any} object */
function isAncestorOf(ancestor, object) {
	let current = object.parent;
	while (current) {
		if (current === ancestor) return true;
		current = current.parent;
	}
	return false;
}

/** Copy a vertex RANGE of a NON-INDEXED geometry into its own geometry.
 * @param {any} geometry @param {number} start @param {number} count */
function sliceGeometry(geometry, start, count) {
	const out = new THREE.BufferGeometry();
	for (const name of Object.keys(geometry.attributes)) {
		const attribute = geometry.attributes[name];
		const size = attribute.itemSize;
		out.setAttribute(
			name,
			new THREE.BufferAttribute(attribute.array.slice(start * size, (start + count) * size), size)
		);
	}
	return out;
}

/**
 * One normalized geometry per MATERIAL SLOT of a source mesh. A multi-material
 * source has to be split along its own geometry groups first: mergeGeometries
 * writes exactly ONE group per input geometry and ignores the groups already on
 * it, so a merged mesh would otherwise collapse every slot onto one material.
 * @param {any} mesh @returns {{ geometry: any, material: any }[]}
 */
function mergePieces(mesh, withColor = false) {
	const source = mesh.geometry;
	// toNonIndexed() returns a NEW geometry (and copies the groups, whose
	// start/count map 1:1 onto the expanded vertices)
	const base = source.index ? source.toNonIndexed() : source.clone();
	// vertex colours ride along when any source has them; one shape for all (float rgb), white where a source
	// has none (its material does not read them), since mergeGeometries needs the same attributes on every piece
	const color = withColor ? colorRgb(base) : null;
	for (const name of Object.keys(base.attributes))
		if (!MERGE_ATTRIBUTES.includes(name)) base.deleteAttribute(name);
	if (color) base.setAttribute('color', color);
	base.morphAttributes = {};
	if (!base.attributes.normal) base.computeVertexNormals();
	if (!base.attributes.uv)
		base.setAttribute(
			'uv',
			new THREE.BufferAttribute(new Float32Array(base.attributes.position.count * 2), 2)
		);
	const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
	if (materials.length < 2 || !base.groups.length)
		return [{ geometry: base, material: materials[0] }];
	const pieces = base.groups.map((/** @type {any} */ slot) => ({
		geometry: sliceGeometry(base, slot.start, slot.count),
		material: materials[slot.materialIndex ?? 0] ?? materials[0]
	}));
	base.dispose();
	return pieces;
}

/** the map slots a look compares by their image */
const LOOK_MAPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap'];

/**
 * gaps-ai-build-tools: a material's look as a key: two materials with equal fields and the same images draw the
 * same, so a merge by look gives them one slot. @param {any} m @returns {string}
 */
export function lookKeyOf(m) {
	/** @type {Record<string, any>} */
	const k = { type: m.type, side: m.side, transparent: !!m.transparent, vertexColors: !!m.vertexColors, flatShading: !!m.flatShading, wireframe: !!m.wireframe };
	for (const f of ['color', 'emissive', 'specular', 'sheenColor', 'attenuationColor']) if (m[f]?.isColor) k[f] = m[f].getHex();
	for (const f of ['opacity', 'roughness', 'metalness', 'emissiveIntensity', 'clearcoat', 'clearcoatRoughness', 'transmission', 'ior', 'thickness', 'sheen', 'shininess', 'alphaTest', 'bumpScale'])
		if (typeof m[f] === 'number') k[f] = Math.round(m[f] * 1e4) / 1e4;
	for (const f of LOOK_MAPS) {
		const t = m[f];
		if (!t) continue;
		k[f] = [t.source?.uuid ?? t.image?.src ?? t.uuid, t.repeat?.x, t.repeat?.y, t.offset?.x, t.offset?.y, t.rotation];
	}
	if (m.userData?.relief) k.relief = normalizeRelief(m.userData.relief);
	if (m.isShaderMaterial || m.onBeforeCompile?.toString?.().length > 20) k.own = m.uuid; // a shader is its own look
	return JSON.stringify(k);
}

/**
 * Merge a Group (or a 2+ multi-selection) into ONE new mesh: geometries baked
 * into a shared frame, every distinct source material kept as a slot of a
 * material ARRAY, the originals deleted — all as ONE undo entry.
 *
 * Replication goes through the `object` message (ObjectLoader on the receiver),
 * NOT `sendObjects`: that helper announces a GROUP for the root it is handed and
 * then walks its CHILDREN, so a bare mesh would arrive as an empty group. The
 * `object` path is also exactly what the create/delete history entries replay,
 * so undo/redo and the live convert stay byte-identical for peers.
 *
 * @param {string[]=} uuids - defaults to the current selection
 * @param {{select?: boolean, name?: string, byLook?: boolean, report?: (r: {uuid: string, name: string, merged: number, slots: number, drawGroups?: number}) => void, refuse?: (why: string) => void}} [options]
 *   107b-small: select false = leave the selection alone; report / refuse = the answer in words instead of a toast
 * @returns {Promise<string|null>} the merged mesh's uuid, or null when refused
 */
export async function convertToMesh(uuids, options = {}) {
	// 107b-small: the agent's convert hears a refusal in words (options.refuse) instead of a toast
	const say = (/** @type {string} */ text) => (options.refuse ? options.refuse(text) : showToast(text));
	const group = get(objectsGroup);
	const requested = uuids ?? [];
	/** @type {any[]} */
	let targets = requested.map((uuid) => group?.getObjectByProperty('uuid', uuid)).filter(Boolean);
	// a selection can hold a group AND one of its descendants — merging the child
	// twice (it is deleted with its parent anyway) would duplicate its geometry
	targets = targets.filter(
		(object) => !targets.some((other) => other !== object && isAncestorOf(other, object))
	);
	if (!targets.length) {
		say('Nothing selected to convert');
		return null;
	}

	const locks = get(lockedObjects);
	const lockedTarget = targets.find((object) => locks.find((lock) => lock[1] === object.uuid));
	if (lockedTarget) {
		say('Cannot convert: an object is locked by another peer');
		return null;
	}
	// viewer perms: converting DELETES the sources, so it needs edit rights on all
	if (!targets.every((object) => canEditObject(object))) {
		if (options.refuse) options.refuse('You can look but not edit here (a viewer)');
		else warnViewerReadOnly();
		return null;
	}

	/** @type {{ mesh: any, rootUuid: string }[]} */
	const sources = [];
	let skinned = false;
	for (const target of targets)
		target.traverse((/** @type {any} */ node) => {
			if (node.isSkinnedMesh) skinned = true;
			else if (node.isMesh && node.geometry?.attributes?.position)
				sources.push({ mesh: node, rootUuid: target.uuid });
		});
	if (skinned) {
		say('Cannot convert: rigged models keep their skeleton and cannot be merged');
		return null;
	}
	if (sources.length < 2) {
		say('Convert to mesh needs at least 2 meshes');
		return null;
	}

	const { mergeGeometries } = await import('three/addons/utils/BufferGeometryUtils.js');

	// serializer rule 10: bake the animation BASE pose, never a mid-swing one
	const restorePose = parkAnimatedAtBase();
	const withColor = sources.some(({ mesh }) => !!mesh.geometry?.attributes?.color);
	/** @type {any[]} */
	const geometries = [];
	/** @type {any[]} */
	const materials = [];
	/** @type {number[]} */
	const slotOfGroup = []; // merged group i -> index into `materials`
	/** @type {Map<string, number>} */
	const slotOfMaterial = new Map();
	const origin = new THREE.Vector3();
	try {
		targets[0].updateWorldMatrix(true, false);
		origin.setFromMatrixPosition(targets[0].matrixWorld);
		const toLocal = new THREE.Matrix4().makeTranslation(-origin.x, -origin.y, -origin.z);
		for (const { mesh, rootUuid } of sources) {
			mesh.updateWorldMatrix(true, false);
			const relative = new THREE.Matrix4().multiplyMatrices(toLocal, mesh.matrixWorld);
			for (const piece of mergePieces(mesh, withColor)) {
				piece.geometry.applyMatrix4(relative);
				geometries.push(piece.geometry);
				const material = piece.material ?? new THREE.MeshStandardMaterial();
				// gaps-ai-build-tools: byLook = one slot per LOOK (equal fields and the same images), not per material object
				const key = options.byLook ? lookKeyOf(material) : material.uuid;
				if (!slotOfMaterial.has(key)) {
					const clone = material.clone();
					// a multi-select member wears the emissive HIGHLIGHT, and the clone
					// bakes it in forever (the 15-B2 duplicate bug) — put the recorded
					// pre-selection emissive back on the copy
					const tint = selectionTintOriginals(rootUuid)?.[mesh.uuid];
					if (tint !== undefined && clone.emissive) clone.emissive.setHex(tint);
					slotOfMaterial.set(key, materials.length);
					materials.push(clone);
				}
				slotOfGroup.push(/** @type {number} */ (slotOfMaterial.get(key)));
			}
		}
	} finally {
		restorePose();
	}

	// gaps-ai-build-tools: byLook = the pieces of one look side by side, so each look is ONE draw group (one draw call)
	if (options.byLook) {
		const order = geometries.map((_, i) => i).sort((a, b) => slotOfGroup[a] - slotOfGroup[b] || a - b);
		const g = order.map((i) => geometries[i]);
		const sl = order.map((i) => slotOfGroup[i]);
		geometries.splice(0, geometries.length, ...g);
		slotOfGroup.splice(0, slotOfGroup.length, ...sl);
	}
	const merged = mergeGeometries(geometries, true);
	geometries.forEach((geometry) => geometry.dispose());
	if (!merged) {
		say('Cannot convert: these geometries could not be merged');
		return null;
	}
	// mergeGeometries numbers its groups by INPUT order; re-point them at the
	// de-duplicated material slots (two boxes sharing one material = one slot)
	merged.groups.forEach((/** @type {any} */ slot, /** @type {number} */ index) => {
		slot.materialIndex = slotOfGroup[index] ?? 0;
	});
	if (options.byLook) {
		/** @type {any[]} */
		const joined = [];
		for (const g of merged.groups) {
			const last = joined[joined.length - 1];
			if (last && last.materialIndex === g.materialIndex && last.start + last.count === g.start) last.count += g.count;
			else joined.push({ ...g });
		}
		merged.clearGroups();
		for (const g of joined) merged.addGroup(g.start, g.count, g.materialIndex);
	}
	if (materials.length === 1) merged.clearGroups();
	merged.computeBoundingSphere();

	const mesh = new THREE.Mesh(merged, materials.length === 1 ? materials[0] : materials);
	mesh.name =
		options.name || (targets.length === 1 && targets[0].name ? targets[0].name + ' (mesh)' : 'Merged mesh');
	mesh.castShadow = sources[0].mesh.castShadow;
	mesh.receiveShadow = sources[0].mesh.receiveShadow;

	// keep the merge where the sources were, and inside the same parent group
	const parent = targets[0].parent && targets[0].parent !== group ? targets[0].parent : null;
	const parentUuid = parent?.uuid ?? null;

	/** @type {any} */
	const peer = get(peers);
	// 107b-small: inside an open batch (an agent call) that batch is the one step; beginHistoryBatch would flush it
	const own = !historyBatchOpen();
	if (own) beginHistoryBatch();
	// delete FIRST so the batch replays as "restore the originals, then drop the
	// merge" on undo, and so deselectObject's gizmo detach cannot fight the
	// selection we set at the end
	deleteObjectsByUuid(targets.map((object) => object.uuid));
	group.add(mesh);
	mesh.position.copy(origin);
	if (parent) parent.attach(mesh); // keeps the world pose, rewrites the local one
	mesh.updateMatrix();
	recordObjectPresence('create', mesh);
	if (peer)
		peer.send({
			type: 'object',
			element: mesh.toJSON(),
			groupuuid: parentUuid ?? undefined
		});
	if (own) endHistoryBatch('Convert to mesh');

	pokeScene();
	// 107b-small: the agent's convert leaves the person's selection alone (selecting is show's, under its own question)
	if (options.select !== false) applySelectionSet([mesh.uuid]);
	if (options.report) options.report({ uuid: mesh.uuid, name: mesh.name, merged: sources.length, slots: materials.length, drawGroups: Math.max(1, merged.groups.length) });
	else showToast(`Merged ${sources.length} meshes into "${mesh.name}"` + (sources.some(({ mesh: m }) => m.morphTargetInfluences?.length) ? '. Its face shapes (shape keys) are not kept; Undo brings them back' : ''));
	return mesh.uuid;
}
