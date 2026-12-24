// Module SDK: api.loadModel (34 R7 / E1): a glTF through the app's own loader; api.placeModel: a
// module-made .glb into the shared scene.
// One slice of the api object makeApi() assembles (sdk/index.js, the ONE table).

import { get } from 'svelte/store';
import { objectsGroup } from '../../stores/sceneStore';
import { moduleAssets } from './registries.js';

/** @param {string} uuid @returns {any} the scene object at uuid, or null */
function objectOf(uuid) {
	return /** @type {any} */ (get(objectsGroup))?.getObjectByProperty?.('uuid', uuid) ?? null;
}

/** @param {import('./context.js').SdkContext} ctx */
export function sdkModels(ctx) {
	const { moduleId, onDispose } = ctx;
	/** the loader module once this module has used it (teardown must stay synchronous) @type {any} */
	let loader = null;
	let dead = false;
	/** the faces this module shows, once it has shown one (as `loader`) @type {any} */
	let faces = null;
	onDispose(() => {
		dead = true;
		faces?.stop();
		loader?.releaseModelsOf(moduleId);
	});
	return {
		/**
		 * 34 R7: LOAD A MODEL (.glb / .gltf) with core's loader — Draco, Meshopt and KTX2 (the
		 * transcoder is fetched only for a file that needs it), THE SAME `THREE` as the scene,
		 * parsed ONCE per URL and shared by every module that asks. `url` is a file your module
		 * PACKAGED (`'assets/enemy.glb'` — listed in the manifest's `files`) or any URL.
		 * Resolves to a HANDLE:
		 *   `scene`        your own copy (add it to your group)
		 *   `instance(o?)` another copy of `scene` as it is now — its own bones when skinned;
		 *                  `{ownMaterials: true}` gives that copy its own materials
		 *   `animations`   the clips (bind a THREE.AnimationMixer per copy)
		 *   `info`         {meshes, triangles, materials, textures, skinned}
		 *   `release(obj)` forget one copy · `dispose()` forget them all
		 * Options: `lod` — absent/'auto' = automatic levels (31-perf; a pack item URL whose row
		 * lists `lods` uses those files), `false` = none, `{ratios, distances, minTriangles}` =
		 * tuned automatic levels, `[{file, ratio}]` = pre-built level files beside the model;
		 * `castShadow`/`receiveShadow` (every mesh; absent = as the file says, which is off);
		 * `collider: 'box'|'sphere'|'capsule'|'cylinder'|'cone'|'hull'|'trimesh'` = the physics shape a
		 * copy takes once it is SCENE content with physics; `ownMaterials`. Rejects when the
		 * file is missing or cannot be parsed. LOCAL; everything is released when the module
		 * is disabled or unloaded (copies you put in objectsGroup stay — they are the scene's).
		 * @param {string} url
		 * @param {{lod?: any, castShadow?: boolean, receiveShadow?: boolean, collider?: string, ownMaterials?: boolean}} [options]
		 */
		async loadModel(url, options) {
			// the module's files as the CALL found them (an unload deletes them)
			const assets = moduleAssets[moduleId] ?? null;
			const unloaded = () => new Error('loadModel: the module was unloaded while "' + url + '" loaded');
			if (dead) throw unloaded();
			let handle;
			try {
				loader ??= await import('../modelLoader');
				if (dead) throw unloaded();
				handle = await loader.loadModel(url, options ?? {}, moduleId, assets);
			} catch (error) {
				// an unload revokes the module's blob URLs, so a fetch under way fails: say why
				throw dead ? unloaded() : error;
			}
			if (dead) {
				// unloaded while the file was on its way: nothing may outlive the module
				handle.dispose();
				throw unloaded();
			}
			return handle;
		},
		/**
		 * PLACE A MODEL the module MADE (a .glb as bytes) in the SHARED scene: the same path a
		 * dropped .glb and a generated mesh take, so peers receive the mesh itself (a peer
		 * without the module sees it too), it saves with the scene, it is one undo entry, and
		 * the device budget check asks first when the model is big. Resolves to the new
		 * object's uuid; rejects when the bytes are not a glTF binary or the person cancels.
		 * The object is the scene's: it stays when the module unloads.
		 * The object is stamped as THIS module's (`userData.moduleModel = {module, data}`, synced and
		 * saved with it): `data` is the module's own JSON rows (a recipe), at most 16 KB. Only the
		 * module that placed an object may `replaceModel` it.
		 * @param {ArrayBuffer | Uint8Array} bytes
		 * @param {{name?: string, at?: number[], data?: any}} [opts]
		 * @returns {Promise<string>}
		 */
		async placeModel(bytes, opts) {
			if (dead) throw new Error('placeModel: the module was unloaded');
			const buffer = glbBuffer(bytes, 'placeModel');
			const data = modelDataRow(opts?.data, 'placeModel');
			const files = await import('../fileHandler.svelte');
			if (dead) throw new Error('placeModel: the module was unloaded');
			const at = Array.isArray(opts?.at) && opts.at.length === 3 && opts.at.every(Number.isFinite) ? opts.at : undefined;
			const stamp = { moduleModel: { module: moduleId, ...(data === undefined ? {} : { data }) } };
			return files.importGeneratedGlb(buffer, { name: String(opts?.name ?? moduleId).slice(0, 80), position: at, stamp });
		},
		/**
		 * REBUILD A MODEL THIS MODULE PLACED, IN PLACE: the object at `uuid` (placed by this
		 * module's placeModel) takes the new .glb's mesh and keeps its uuid, name, transform,
		 * parent, links, flows and physics rows; materials a person changed stay. Synced (peers
		 * without the module see the new mesh as a normal object) and ONE undo step; pass
		 * `history: false` when the edit that caused it is already an undo step of yours (your
		 * node's data). `data` replaces the object's module data rows (absent = kept).
		 * Rejects for an object this module did not place, one another person holds, or while
		 * the simulation runs, and (error code `rebuild-loses-work`) a rebuild that would replace hand
		 * work: a hand-edited mesh under it or objects parented under it. Static meshes only.
		 * @param {string} uuid @param {ArrayBuffer | Uint8Array} bytes
		 * @param {{data?: any, label?: string, history?: boolean}} [opts]
		 * @returns {Promise<string>} the uuid (unchanged)
		 */
		async replaceModel(uuid, bytes, opts) {
			if (dead) throw new Error('replaceModel: the module was unloaded');
			const buffer = glbBuffer(bytes, 'replaceModel');
			const data = modelDataRow(opts?.data, 'replaceModel');
			const id = String(uuid ?? '');
			if (objectOf(id)?.userData?.moduleModel?.module !== moduleId) throw new Error('replaceModel: that object was not placed by this module');
			const [files, replace] = await Promise.all([import('../fileHandler.svelte'), import('../modelReplace')]);
			const root = await files.parseGeneratedGlb(buffer);
			if (dead) throw new Error('replaceModel: the module was unloaded');
			replace.replaceModuleModel(moduleId, id, root, {
				data,
				label: opts?.label ? String(opts.label).slice(0, 60) : undefined,
				history: opts?.history === false ? false : undefined
			});
			return id;
		},
		/**
		 * FACE SHAPES for a model the PERSON has in the scene and has SELECTED (official modules only): each row names a mesh of
		 * it and gives shapes, how far every point moves (dx, dy, dz in the mesh's own space, as many points as it has; no points
		 * can be added). A shape of the same name is replaced, `remove` takes named ones off, others stay. They go into the
		 * model's file, so everyone sees them, they save with the scene, and it is ONE undo step. At most 4 meshes a call, 8
		 * shapes a mesh, 200,000 points a mesh, 12 MB for the finished model; one call at a time, two seconds apart. Rejects with a
		 * plain sentence: nothing selected, only a viewer, held by another person, the simulation runs, a VRM, another module's model.
		 * @param {string} uuid @param {{mesh: string, shapes?: {name: string, position: Float32Array, normal?: Float32Array}[], remove?: string[]}[]} parts
		 * @param {{label?: string}} [opts]
		 * @returns {Promise<{shapes: string[]}>} the shapes those meshes have now
		 */
		async setShapes(uuid, parts, opts) {
			try {
				return await (await import('../faceShapes.js')).setShapes(moduleId, String(uuid ?? ''), parts, opts, () => !dead);
			} catch (error) {
				throw new Error('setShapes: ' + String(/** @type {any} */ (error)?.message ?? error));
			}
		},
		/**
		 * SHOW A FACE: `weights` = {shape name: 0..1}, at most 16, names the model has. On THIS screen only, nothing sent or saved,
		 * gone when the module unloads; `null` ends it. `{keep: true}` = as the Inspector's slider does it: held for everyone, one
		 * undo step a gesture; official modules, on the selected model only.
		 * @param {string} uuid @param {Record<string, number> | null} weights @param {{keep?: boolean}} [opts]
		 * @returns {Promise<boolean>} false = it was not done
		 */
		async holdFace(uuid, weights, opts) {
			const keep = opts?.keep === true;
			if (!faces) {
				const { faceHolder } = await import('../faceHold.js');
				if (!dead) faces ??= faceHolder(moduleId);
			}
			return !dead && faces.hold(String(uuid ?? ''), weights, keep);
		},
		/**
		 * The data rows this module stored on an object it placed (a copy), or null when the
		 * object is gone or is not this module's. Works for a copy a person duplicated too.
		 * @param {string} uuid @returns {any}
		 */
		modelData(uuid) {
			const obj = objectOf(String(uuid ?? ''));
			const row = obj?.userData?.moduleModel;
			if (!row || row.module !== moduleId) return null;
			return row.data === undefined ? null : JSON.parse(JSON.stringify(row.data));
		}
	};
}

/** the .glb bytes as an ArrayBuffer of their own @param {any} bytes @param {string} who @returns {ArrayBuffer} */
function glbBuffer(bytes, who) {
	const buffer =
		bytes instanceof ArrayBuffer ? bytes : ArrayBuffer.isView(bytes) ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : null;
	if (!buffer) throw new Error(who + ': pass the .glb bytes (ArrayBuffer or Uint8Array)');
	return /** @type {ArrayBuffer} */ (buffer);
}

/** a module's data rows: plain JSON, at most 16 KB (undefined = none) @param {any} data @param {string} who */
export function modelDataRow(data, who) {
	if (data === undefined) return undefined;
	let text;
	try {
		text = JSON.stringify(data);
	} catch {
		throw new Error(who + ': data must be plain JSON');
	}
	if (text === undefined) throw new Error(who + ': data must be plain JSON');
	if (text.length > 16384) throw new Error(who + ': data is over 16 KB');
	return JSON.parse(text);
}

/** 34 R6 (T2): what each member does to the module's lifecycle — see SURFACE_KINDS in
 * sdk/lifecycle.js. A loaded model is held per module and released on unload. */
sdkModels.surface = {
	loadModel: 'registers',
	placeModel: 'content',
	replaceModel: 'content',
	setShapes: 'content',
	holdFace: 'registers',
	modelData: 'read'
};
