// 96 R1 — BONES FOR A MESH YOU BUILT, the scene half (LAZY: loads on the first call, never on a
// player's boot graph). `createBones` puts a skeleton into an object made in the app (one mesh, or a
// group of part meshes such as body / head / legs / tail) and skins it with the shipped automatic
// weights (bonesCore.partWeights -> weightsCore.heatWeights).
//
// THE ROUTE: the rigged result is written as a .glb (SkinnedMesh parts + bones), parsed back (what
// peers will parse IS what we place) and swapped in with modelReplace.installRebuild, the swap
// Simplify uses: the object keeps its uuid, name, pose and its own userData rows, the swap is ONE
// `modelreplace` undo entry, and from then on the object IS a rigged import: it replicates as its
// file (`objectfile`), saves, late-joins and exports like any other, the Skeleton window edits it,
// `rig {set}` constrains its bones and a Script node reaches them with api.bone(name). No new
// message, no new history kind.
//
// TWO WAYS TO WEIGH: part by part (partWeights, here), or the whole body as ONE skin with an area per bone and a mouth
// (bodyJob.js, seconds on a dense animal, so in the weights worker). A call that names areas, a mouth or landmarks, or
// says skin: "body", takes the second. A skinned model needs no clip to travel as a file (fileHandler's
// `hasSkin` rule), so none is written.

// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { refProblem } from '../ai/objectRefScene.js';
import { get } from 'svelte/store';
import { objectsGroup } from '../../stores/sceneStore';
import { simulating } from '../physics';
import { editingObject } from '../meshEdit';
import { faceEditObject } from '../faceEditState';
import { installRebuild, modelLockedByOther } from '../modelReplace';
import { hasAnimatedImport, parseImportBytes } from '../animatedImports';
import { parkAnimatedAtBase } from '../flowRuntime';
import { isProxyCarrier } from '../proxyCarrier.js';
import { addProvenance } from '../provenance';
import { isViewer } from '../objectPermissions';
import { whileAsking } from '../askWait.js';
import { APP_VERSION } from '../version';
import { boneListOf, normalizeBones, restLocals, bonesInBox, partWeights, builtBonesRow, clampBlend, mouthOf, toLocalBones, toLocalMouth, usesBody, BLEND_DEFAULT } from './bonesCore.js';
import { bodyTooBig } from './bodyJob.js';

/** @typedef {import('./bonesCore.js').Bone} Bone */

/** @param {string} ref uuid, or the exact name of an object */
function objectOf(ref) {
	/** @type {any} */
	const group = get(objectsGroup);
	if (!group || !ref) return null;
	return group.getObjectByProperty('uuid', ref) ?? group.children.find((/** @type {any} */ c) => c.name === ref) ?? group.getObjectByName(ref) ?? null;
}

/** the meshes a rig is skinned from, in traversal order @param {any} root */
function sourcesOf(root) {
	/** @type {any[]} */
	const out = [];
	root.traverse((/** @type {any} */ o) => {
		if (o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh && o.visible !== false && o.geometry?.attributes?.position && !o.userData?.helper && !isProxyCarrier(o)) out.push(o);
	});
	return out;
}

/**
 * Why `root` cannot be given bones right now ('' = it can).
 * @param {any} root
 */
export function bonesBlocker(root) {
	if (!root) return 'That object is no longer in the scene.';
	const name = '"' + (root.name || 'This object') + '"';
	let bones = false,
		instanced = false,
		scatter = false;
	root.traverse((/** @type {any} */ o) => {
		if (o.isBone || o.isSkinnedMesh) bones = true;
		if (o.isInstancedMesh) instanced = true;
		if (o.userData?.isScatterProxy || o.userData?.terrainScatter || o.userData?.terrainScatterOf) scatter = true;
	});
	if (bones) return name + ' already has a skeleton. Change it in the Skeleton window, or undo and call again with the new bones.';
	if (hasAnimatedImport(root.uuid)) return name + ' is an animated model: its clips move its parts by name. Bones are for objects built in the app.';
	if (scatter || instanced) return name + ' is scattered copies, which cannot be skinned. Give bones to the object they copy.';
	if (!sourcesOf(root).length) return name + ' has no mesh to skin.';
	if (modelLockedByOther(root.uuid)) return name + ' is being edited by someone else. Ask for control first.';
	if (get(simulating)) return 'Stop the simulation to add bones.';
	/** @type {any} */
	const editing = get(editingObject) ?? get(faceEditObject);
	if (editing && (editing.uuid === root.uuid || root.getObjectByProperty('uuid', editing.uuid))) return 'Finish the mesh edit first (Done or Esc), then add bones.';
	return '';
}

/** a mirrored part (negative scale) would come out inside out: turn its triangles back @param {any} geo */
function flipWinding(geo) {
	if (!geo.index) {
		const n = geo.attributes.position.count;
		const index = new (n > 65535 ? Uint32Array : Uint16Array)(n);
		for (let i = 0; i < n; i++) index[i] = i;
		geo.setIndex(new THREE.BufferAttribute(index, 1));
	}
	const a = geo.index.array;
	for (let i = 0; i + 2 < a.length; i += 3) {
		const t = a[i + 1];
		a[i + 1] = a[i + 2];
		a[i + 2] = t;
	}
	geo.index.needsUpdate = true;
}

/** a baked copy of every source, in root-local space (pure: the scene keeps its own) @param {any} root */
export function copiesOf(root) {
	root.updateMatrixWorld(true);
	const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
	const m = new THREE.Matrix4();
	return sourcesOf(root).map((src) => {
		const geo = src.geometry.clone();
		m.multiplyMatrices(inv, src.matrixWorld);
		geo.applyMatrix4(m);
		if (m.determinant() < 0) flipWinding(geo);
		for (const key of ['skinIndex', 'skinWeight']) if (geo.attributes[key]) geo.deleteAttribute(key);
		geo.morphAttributes = {};
		const material = Array.isArray(src.material) ? src.material.map((/** @type {any} */ mat) => mat.clone()) : src.material.clone();
		return { src, from: String(src.name || ''), geo, material, castShadow: src.castShadow, receiveShadow: src.receiveShadow };
	});
}

/**
 * The copies with the look their meshes have NOW: a colour somebody set while the worker ran is kept. (Not a reason to
 * refuse: an effect may change a colour every frame.)
 * @param {any[]} copies
 */
export function withLookNow(copies) {
	return copies.map((c) => {
		const now = c.slot === undefined ? c.src?.material : c.src?.material?.[c.slot];
		if (!now) return c;
		return { ...c, material: Array.isArray(now) ? now.map((/** @type {any} */ m) => m.clone()) : now.clone() };
	});
}

/** the SHAPE a rig is made from, as one string: another one after a wait = the object was edited meanwhile @param {any} root */
export function stampOf(root) {
	const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(),
		m = new THREE.Matrix4();
	return sourcesOf(root)
		.map((o) => {
			const g = o.geometry;
			const points = Object.entries(g.attributes).map(([k, a]) => k + ':' + /** @type {any} */ (a).count + ':' + (/** @type {any} */ (a).version ?? /** @type {any} */ (a).data?.version));
			return [o.uuid, o.name, g.uuid, ...points, g.index?.count, g.index?.version, JSON.stringify(g.groups), [o.material].flat().length, ...m.multiplyMatrices(inv, o.matrixWorld).elements.map((/** @type {number} */ v) => v.toFixed(5))].join();
		})
		.join('|');
}

/** an attribute as plain floats @param {any} a */
function floatsOf(a) {
	if (!a.isInterleavedBufferAttribute && !a.normalized && a.array instanceof Float32Array && a.array.length === a.count * a.itemSize) return a.array.slice();
	return Float32Array.from({ length: a.count * a.itemSize }, (_, i) => a.getComponent(Math.floor(i / a.itemSize), i % a.itemSize));
}

/** the longest one body may take before it is stopped */
const LONGEST_BODY = 90000;
/** a body is being weighed in this tab */
let weighing = false;
/**
 * Whole-body weights, off the main thread, in a worker that ends with the job. ONE body at a time and no queue: each takes
 * hundreds of MB at its largest, and one that waited its turn would land after its call was answered.
 * @param {any} job @param {Transferable[]} transfer @returns {Promise<ReturnType<typeof import('./bodyJob.js').bodyJob>>}
 */
function weighBody(job, transfer) {
	return new Promise((resolve, reject) => {
		const w = new Worker(new URL('./weightsWorker.js', import.meta.url), { type: 'module' });
		weighing = true;
		const end = (/** @type {() => void} */ then) => {
			clearTimeout(timer);
			w.terminate();
			weighing = false;
			then();
		};
		const timer = setTimeout(() => end(() => reject(new Error('it took longer than ' + LONGEST_BODY / 1000 + ' s: simplify the model first'))), LONGEST_BODY);
		w.onmessage = (e) => end(() => (e.data?.error ? reject(new Error(e.data.error)) : resolve(e.data.body)));
		w.onerror = () => end(() => reject(new Error('the weights worker stopped')));
		try {
			w.postMessage({ ...job, op: 'body', id: 1 }, transfer);
		} catch (error) {
			end(() => reject(error));
		}
	});
}

/** how much one job would get: a mesh with material slots counts what its slots draw @param {any[]} meshes {geo, material} */
function tooBig(meshes) {
	let vertices = 0,
		triangles = 0;
	for (const { geo, material } of meshes) {
		const n = geo.attributes.position.count,
			all = geo.index?.count ?? n;
		const runs = Array.isArray(material) ? geo.groups.map((/** @type {any} */ g) => Math.max(0, Math.min(all - g.start, g.count))) : [all];
		for (const r of runs) {
			vertices += Math.min(n, r);
			triangles += r / 3;
		}
	}
	return bodyTooBig([vertices], Math.round(triangles));
}

/**
 * The copies as ONE body: the mouth cut, its lining added, `skin` weights on each. A mesh with several material slots
 * becomes one copy per slot (the cut gives triangles new places, a slot is a run of them).
 * @param {any[]} copies @param {Bone[]} bones @param {{mouth?: any, softness?: number, extra?: Record<string, any>}} opts
 */
async function weighCopies(copies, bones, opts) {
	const list = copies.flatMap((c) => {
		if (!Array.isArray(c.material)) return [c];
		const n = c.geo.attributes.position.count,
			all = c.geo.index ? c.geo.index.array : Uint32Array.from({ length: n }, (_, i) => i);
		const plain = Object.entries(c.geo.attributes).map(([k, a]) => ({ k, size: /** @type {any} */ (a).itemSize, from: floatsOf(a) }));
		return c.geo.groups.flatMap((/** @type {any} */ g) => {
			const material = c.material[g.materialIndex ?? 0];
			const index = all.slice(g.start, Math.min(all.length, g.start + g.count));
			if (!material || !index.length) return [];
			// only the points this slot draws
			const place = new Map();
			for (const i of index) if (!place.has(i)) place.set(i, place.size);
			const used = [...place.keys()];
			const geo = new THREE.BufferGeometry();
			for (const { k, size, from } of plain) {
				geo.setAttribute(k, new THREE.BufferAttribute(Float32Array.from({ length: used.length * size }, (_, i) => from[used[Math.floor(i / size)] * size + (i % size)]), size));
			}
			geo.setIndex(new THREE.BufferAttribute(Uint32Array.from(index, (i) => place.get(i)), 1));
			return [{ ...c, geo, material, slot: g.materialIndex ?? 0 }];
		});
	});
	const parts = list.map((c) => ({
		index: c.geo.index ? Uint32Array.from(c.geo.index.array) : null,
		attributes: Object.fromEntries(Object.entries(c.geo.attributes).map(([k, a]) => [k, { array: floatsOf(a), size: /** @type {any} */ (a).itemSize }]))
	}));
	const body = await weighBody(
		{ parts, bones: bones.map((b) => ({ ...b, ...(opts.extra?.[b.name] ?? {}) })), mouth: opts.mouth ?? null, softness: opts.softness },
		parts.flatMap((p) => [...Object.values(p.attributes).map((a) => a.array.buffer), ...(p.index ? [p.index.buffer] : [])])
	);
	return body.parts.map((p, i) => {
		const geo = new THREE.BufferGeometry();
		for (const [k, a] of Object.entries(p.attributes)) geo.setAttribute(k, new THREE.BufferAttribute(a.array, a.size));
		if (p.index) geo.setIndex(new THREE.BufferAttribute(/** @type {Uint32Array} */ (p.index), 1));
		const skin = { skinIndex: p.skinIndex, skinWeight: p.skinWeight };
		if (list[i]) return { ...list[i], geo, skin };
		geo.computeVertexNormals();
		return { from: 'Mouth', lining: true, geo, skin, material: new THREE.MeshStandardMaterial({ name: 'Mouth', vertexColors: true, roughness: 0.45, side: THREE.DoubleSide }), castShadow: false, receiveShadow: true };
	});
}

/**
 * Build the rigged copy (pure three: nothing in the scene changes).
 * @param {any[]} copies copiesOf(), some with `skin` weights already (weighCopies)
 * @param {Bone[]} bones normalized, in root-local space
 * @param {{blend?: number, parts?: Record<string, string[]>}} [opts] parts = mesh name -> the bones it may follow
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
	/** @type {any[]} */
	const tops = [];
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
		if (src.skin) allowed = [...new Set(src.skin.skinIndex.filter((/** @type {number} */ _, /** @type {number} */ i) => src.skin.skinWeight[i] > 0))].sort((a, b) => a - b);
		else if (Array.isArray(pinned)) allowed = /** @type {number[]} */ (pinned.map((n) => index.get(String(n))).filter((i) => i !== undefined));
		else if (copies.length > 1) allowed = bonesInBox(box, bones);
		if (allowed && !allowed.length) allowed = null;
		const w = src.skin ? { ...src.skin, perBone: leadOf(src.skin, bones.length) } : partWeights({ positions, index: geo.index ? geo.index.array : null }, bones, { blend: opts.blend, allowed });
		w.perBone.forEach((/** @type {number} */ n, /** @type {number} */ i) => (lead[i] += n));
		geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(w.skinIndex, 4));
		geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(w.skinWeight, 4));
		const mesh = new THREE.SkinnedMesh(geo, src.material);
		mesh.name = name;
		mesh.castShadow = src.castShadow;
		mesh.receiveShadow = src.receiveShadow;
		mesh.bind(skeleton, new THREE.Matrix4());
		parts.push(mesh);
		report.push({ part: name, vertices: pos.count, bones: (allowed ?? bones.map((_, i) => i)).map((i) => bones[i].name) });
	}
	return { tops, parts, skeleton, report, lead: Object.fromEntries(bones.map((b, i) => [b.name, lead[i]])) };
}

/** how many points each bone leads @param {{skinIndex: Uint16Array, skinWeight: Float32Array}} skin @param {number} n */
function leadOf(skin, n) {
	const out = new Array(n).fill(0);
	for (let v = 0; v < skin.skinWeight.length; v += 4) {
		let b = 0;
		for (let k = 1; k < 4; k++) if (skin.skinWeight[v + k] > skin.skinWeight[v + b]) b = k;
		out[skin.skinIndex[v + b]]++;
	}
	return out;
}

/** the rig as .glb bytes @param {{tops: any[], parts: any[]}} rig @returns {Promise<ArrayBuffer>} */
export async function rigToGlb(rig) {
	const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
	const scene = new THREE.Scene();
	for (const t of rig.tops) scene.add(t);
	for (const p of rig.parts) scene.add(p);
	scene.updateMatrixWorld(true);
	return /** @type {ArrayBuffer} */ (await new Promise((resolve, reject) => new GLTFExporter().parse(scene, (/** @type {any} */ b) => resolve(b), reject, { binary: true, onlyVisible: false })));
}

/**
 * Give the object at `args.object` (uuid or exact name) bones: `bones` and / or `chains`, `space`
 * ('local' default | 'world'), `blend` (joint softness, 0-2 x the bone length, default 0.2), `parts`
 * {meshName: [bone names]} pins a part to some bones. `landmarks` (a four-leg skeleton from named points), a bone's
 * `limits` / `first`, `mouth` and `skin: 'body'` weigh all parts as one skin (see the top). One undo step, replicated as one replace.
 * `opts` = the call's own identity (tools.js ToolOpts: by / owner / person); `owner` names whose undo step waits.
 * @param {any} args @param {{by?: string, owner?: string, person?: boolean}} [opts]
 */
export async function createBones(args, opts = {}) {
	const viewer = isViewer();
	const ref = String(args?.object ?? args?.uuid ?? '');
	const root = objectOf(ref);
	if (!root) return { error: refProblem(ref) };
	const uuid = root.uuid;
	const why = bonesBlocker(root);
	if (why) return { error: why };
	const list = boneListOf(args);
	if ('error' in list) return list;
	if (args.space !== undefined && args.space !== 'local' && args.space !== 'world') return { error: 'space: "local" (the object\'s own, default) or "world"' };
	if (args.skin !== undefined && args.skin !== 'body' && args.skin !== 'parts') return { error: 'skin: "parts" (each part by itself) or "body" (all parts as one skin)' };
	const whole = usesBody(args);
	if (whole && args.skin === 'parts') return { error: 'skin: "parts" cannot take limits, first, mouth or landmarks: leave skin out' };
	if (args.space === 'world') {
		// heads / tails given in the SCENE's space (where the parts were built): into the object's own
		const unpark = parkAnimatedAtBase();
		try {
			root.updateMatrixWorld(true);
			const at = root.matrixWorld.toArray();
			list.bones = toLocalBones(list.bones, at);
			if (list.mouth) list.mouth = toLocalMouth(list.mouth, at);
		} finally {
			unpark();
		}
	}
	const norm = normalizeBones(list.bones);
	if ('error' in norm) return norm;
	let { bones } = norm;
	/** @type {any} */
	let mouth = null;
	if (list.mouth) {
		const m = mouthOf(list.mouth, bones);
		if ('error' in m) return m;
		({ bones, mouth } = m);
	}
	const blend = clampBlend(args.blend);
	const parts = args.parts && typeof args.parts === 'object' && !Array.isArray(args.parts) ? args.parts : undefined;
	for (const [part, names] of Object.entries(parts ?? {})) {
		const missing = Array.isArray(names) ? names.filter((n) => !bones.some((b) => b.name === n)) : null;
		if (!missing) return { error: 'parts.' + part + ': a list of bone names' };
		if (missing.length) return { error: 'parts.' + part + ': no bone ' + missing.map((n) => '"' + String(n).slice(0, 40) + '"').join(', ') };
	}
	const started = performance.now();
	// the parts are read where they were AUTHORED, never where an effect holds them this frame
	const unpark = parkAnimatedAtBase();
	/** @type {any[]} */
	let copies;
	/** @type {ReturnType<typeof buildRig> | null} */
	let rig = null;
	let stamp = '';
	try {
		if (whole) {
			if (weighing) return { error: 'Another body is being weighed in this tab, one at a time. Try again when it is done.' };
			const big = tooBig(sourcesOf(root).filter((o) => !Array.isArray(parts?.[o.name])).map((o) => ({ geo: o.geometry, material: o.material })));
			if (big) return { error: big };
		}
		copies = copiesOf(root);
		stamp = stampOf(root);
		if (!whole) rig = buildRig(copies, bones, { blend, parts });
	} finally {
		unpark();
	}
	if (!rig) {
		// a part the call pins to some bones is weighed by itself, as ever
		const pinned = copies.filter((c) => Array.isArray(parts?.[c.from])),
			skin = copies.filter((c) => !pinned.includes(c));
		if (!skin.length) return { error: 'parts pins every part: nothing is left to weigh as one body' };
		try {
			// what the person does while the worker runs is a step of their own, not a part of this call's
			const weighed = await whileAsking(() => weighCopies(skin, bones, { mouth, extra: list.extra, softness: args.blend === undefined ? undefined : (0.9 * blend) / BLEND_DEFAULT }), opts.owner);
			if (mouth && !weighed.some((c) => c.lining)) return { error: 'mouth: no skin crosses the line from corner to lip, so nothing was cut. Check the two points, or give cut: false when the model has an open mouth.' };
			rig = buildRig(withLookNow([...weighed, ...pinned]), bones, { blend, parts });
		} catch (error) {
			return { error: 'Could not weigh the skin: ' + String(/** @type {any} */ (error)?.message ?? error) };
		}
	}
	/** @type {ArrayBuffer} */
	let bytes;
	/** @type {any} */
	let parsed;
	try {
		bytes = await rigToGlb(rig);
		parsed = await parseImportBytes(bytes, 'gltf');
	} catch (error) {
		console.error('create_bones: could not write the rigged model', error);
		return { error: 'Could not build the rigged model: ' + String(/** @type {any} */ (error)?.message ?? error) };
	}
	/** @type {string[]} */
	const found = [];
	parsed.root.traverse((/** @type {any} */ o) => o.isBone && found.push(o.name));
	if (found.length !== bones.length || bones.some((b) => !found.includes(b.name))) return { error: 'The rigged model did not read back with its ' + bones.length + ' bones (' + found.length + ' found). Nothing changed.' };
	if (objectOf(uuid) !== root) return { error: 'That object changed while its bones were being built. Try again.' };
	const again = bonesBlocker(root);
	if (again) return { error: again };
	if (isViewer() && !viewer) return { error: 'You can only look in this session now. Nothing changed.' };
	const unpark3 = parkAnimatedAtBase();
	try {
		root.updateMatrixWorld(true);
		if (stampOf(root) !== stamp) return { error: 'That object changed while its bones were being built. Try again.' };
	} finally {
		unpark3();
	}
	parsed.root.userData = { ...(parsed.root.userData ?? {}), builtBones: builtBonesRow(bones, blend) };
	const history = { provenance: root.userData?.provenance };
	addProvenance(history, { tool: 'bones', model: 'automatic weights', version: APP_VERSION });
	const unpark2 = parkAnimatedAtBase();
	/** @type {any} */
	let entry;
	try {
		entry = installRebuild(uuid, parsed.root, { label: 'Add bones', anim: { bytes, kind: 'gltf', animations: parsed.animations ?? [], state: null }, provenance: history.provenance });
	} finally {
		unpark2();
	}
	if (!entry) return { error: 'That object is no longer in the scene.' };
	return {
		ok: true,
		uuid,
		bones: bones.map((b) => b.name),
		parts: rig.report,
		...(mouth ? { mouth: 'cut' } : {}),
		verticesPerBone: rig.lead,
		bytes: bytes.byteLength,
		ms: Math.round(performance.now() - started),
		undo: 'one step'
	};
}
