// 2.0 AGEN-17 — `import_asset`, assets {action: "import"}: ONE door for a file made outside the app. importAssetTool
// reads what the bytes are (importFileCore.importRoute) and hands a model to importShapeTool below and any other
// file (an image, JSON, a .tpanim clip, a font) to importFile.js. It replaces the three 1.x import tools and
// create_shape {action: "import"}.
//
// THE MODEL PATH (mcp-diorama2 item 9): a glTF / GLB / OBJ model from base64 (`data`, or `chunk` parts), or an https
// `url`, into the scene through the app's own import path (fileHandler.importFile — the path a dropped model takes:
// optimise, budget verdict, the replicated add and its undo entry). Named parts (glTF nodes, OBJ `o` / `g` groups)
// come back as named children with uuids, so animate_parts and update_objects can move them.
//
// THE URL RULES are the ones every agent URL fetch keeps (B4a, readHttpsBytes): https only, no user / password, no
// local or private address (checked again where a redirect LANDED), no credentials or referrer sent, a size cap
// read as it streams. The bytes are not believed: importShapeCore sniffs them, and a model is data — nothing in one
// runs; a uri pointing outside the file is refused. The file is COPIED INTO THE LIBRARY first (folder
// "Imported models", shared), so the scene never depends on the address again.
//
// THE CONNECTOR takes models only here (it has assets image and upload for pictures, sounds and skies): the other
// kinds stay a local agent's, as before 2.0 (protocol.js). A local `path` is the bridge's: it never reaches here.

import { agentRequested } from '$lib/agent/agentMode.js';
import { get } from 'svelte/store';
import { objectsGroup } from '../../stores/sceneStore.js';
import { peers, userdata } from '../../stores/appStore.js';
import { rolesInfo } from '$lib/cloudHooks';
import { beginHistoryBatch, endHistoryBatch, historyBatchOpen } from '$lib/history';
import { APP_VERSION } from '$lib/version.js';
import { addChunk, importRoute, takesAnyFile, MAX_FILE_BYTES } from './importFileCore.js';
import { checkTextureUrl } from './lookToolsCore.js';
import { FETCH_TIMEOUT_MS } from './imageToolCore.js';
import { parentTarget } from './parentTarget.js';
import { shapePose } from './shapeBatchCore.js';
import { applyShadowFlags } from './shadowFlags.js';
import { sniffModel, MAX_IMPORT_BYTES } from './importShapeCore.js';
import { aiTool } from '../agent/catalog/index.js';
import { sentWithin, LATE_NOTE } from '../wire/sendTrack.js';

export { sniffModel };

/** unfinished chunked uploads, by id (addChunk owns the rules) @type {Map<string, any>} */
const uploads = new Map();

/** @param {string} s base64 with or without a data: prefix */
function decodeBase64(s) {
	const b64 = s.startsWith('data:') ? s.slice(s.indexOf(',') + 1) : s;
	const bin = atob(b64.replace(/\s+/g, ''));
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

/** the named hierarchy as the agent addresses it, capped @param {any} root */
function partsOf(root, cap = 200) {
	/** @type {{name: string, uuid: string, type: string, path: string}[]} */
	const out = [];
	const walk = (/** @type {any} */ o, /** @type {string} */ path) => {
		if (out.length >= cap) return;
		const here = path ? path + '/' + (o.name || o.type) : o.name || o.type;
		if (o !== root) out.push({ name: o.name || '', uuid: o.uuid, type: o.type, path: here });
		for (const c of o.children ?? []) walk(c, here);
	};
	walk(root, '');
	return out;
}

/** @param {any} args @returns {Promise<{bytes: Uint8Array, source: string} | {partial: any} | {error: string}>} */
async function bytesOf(args) {
	if (typeof args.url === 'string' && args.url) {
		const checked = checkTextureUrl(args.url);
		if (!checked.ok) return { error: 'url: ' + checked.error };
		const { readHttpsBytes } = await import('./lookTools.js');
		const abort = new AbortController();
		const timer = setTimeout(() => abort.abort(), FETCH_TIMEOUT_MS);
		try {
			const got = await readHttpsBytes(checked.url, fetch, abort.signal, MAX_IMPORT_BYTES);
			if ('error' in got) return { error: 'url: ' + got.error };
			return { bytes: got.bytes, source: checked.url };
		} catch (e) {
			return { error: 'url: ' + (/** @type {any} */ (e)?.name === 'AbortError' ? 'it took over ' + FETCH_TIMEOUT_MS / 1000 + ' s' : 'could not read it') };
		} finally {
			clearTimeout(timer);
		}
	}
	if (typeof args.data !== 'string' || !args.data) return { error: 'give the model as data (base64; chunk: {id, index, total} for parts) or an https url' };
	let data = args.data;
	if (args.chunk) {
		const got = addChunk(uploads, args.chunk, data, Date.now());
		if ('error' in got) return { error: got.error };
		if (!got.done) return { partial: { received: got.received, of: got.total, partial: true, note: 'part kept; send the rest with the same chunk.id' } };
		data = got.data;
	}
	if (data.length > ((MAX_IMPORT_BYTES + 3) / 3) * 4 + 128) return { error: 'the model is over the ' + MAX_IMPORT_BYTES / 1048576 + ' MB limit' };
	try {
		return { bytes: decodeBase64(data), source: 'agent file' };
	} catch {
		return { error: 'data is not valid base64' };
	}
}

/**
 * The tool. Never throws. `{created: [{uuid, name}], uuid, format, parts: [{name, uuid, type, path}], file}` or `{error}`.
 * `made`: a model this page made itself (build_with_code): its bytes and the tool's name for the record.
 * @param {any} args `{data?, chunk?, url?, name?, position?, rotation? (radians), scale? (a number or [x, y, z]), parentUuid?, folder?, castShadow?, receiveShadow?, source?, licence?, prompt?}` @param {{bytes: Uint8Array, tool: string} | null} [made]
 */
export async function importShapeTool(args = {}, made = null) {
	if (typeof args.scale === 'number') args = { ...args, scale: [args.scale, args.scale, args.scale] };
	/** @type {any} */
	const roles = get(rolesInfo);
	if (roles?.myRole === 'viewer') return { error: 'view-only: this session made you a viewer, and viewers cannot import models' };
	if (args.replace != null && (typeof args.replace !== 'string' || !args.replace.trim())) return { error: 'replace: the uuid of the object whose model this file replaces (list_scene gives it)' };
	if (args.replace && args.parentUuid) return { error: 'replace keeps the object where it is: leave parentUuid out' };
	const target = args.replace ? null : parentTarget(args.parentUuid);
	if (target && 'error' in target) return { error: target.error };
	const pose = shapePose(args, !!target);
	if ('error' in pose) return { error: pose.error };
	const got = made ? { bytes: made.bytes, source: 'program' } : await bytesOf(args);
	if ('partial' in got) return got.partial;
	if ('error' in got) return got;
	const kind = sniffModel(got.bytes);
	if ('error' in kind) return { error: kind.error };
	const stem = String(args.name ?? '').trim().slice(0, 80) || (args.url ? decodeURIComponent(new URL(args.url).pathname.split('/').pop() || '').replace(/\.[a-z0-9]+$/i, '') : '') || 'Imported model';
	const fileName = stem.replace(/\.(glb|gltf|obj)$/i, '') + '.' + kind.ext;
	if (typeof args.replace === 'string' && args.replace) return replaceFromImport(args, got.bytes, fileName);

	const THREE = await import('three');
	const local = new THREE.Matrix4().compose(
		new THREE.Vector3(...(pose.position ?? [0, 0, 0])),
		new THREE.Quaternion().setFromEuler(new THREE.Euler(...(/** @type {[number, number, number]} */ (pose.rotation ?? [0, 0, 0])))),
		new THREE.Vector3(...(pose.scale ?? [1, 1, 1]))
	);
	// the pose is LOCAL to the parent: place at the matching world pose, then attach (it keeps the world pose)
	const world = target ? (target.parent.updateWorldMatrix(true, false), new THREE.Matrix4().multiplyMatrices(target.parent.matrixWorld, local)) : local;
	const p = new THREE.Vector3();
	const q = new THREE.Quaternion();
	const s = new THREE.Vector3();
	world.decompose(p, q, s);

	const who = importer();
	const provenance = {
		tool: made?.tool ?? 'import_asset',
		model: String(args.model ?? (who.name || 'agent')).slice(0, 120),
		version: String(APP_VERSION),
		licence: String(args.licence ?? '').slice(0, 120),
		...(args.prompt ? { prompt: String(args.prompt).slice(0, 500) } : {}),
		date: new Date().toISOString(),
		source: String(args.source ?? got.source).slice(0, 300),
		by: who,
		generator: String(kind.generator ?? '').slice(0, 120),
		bytes: got.bytes.length
	};
	/** @type {string[]} */
	const warnings = [...kind.warnings];
	const ownBatch = !historyBatchOpen();
	if (ownBatch) beginHistoryBatch();
	/** @type {string | null} */
	let uuid = null;
	/** @type {any} */
	let file = null;
	/** settles when the model's meshes are on the wire to the other peers @type {Promise<boolean> | null} */
	let sent = null;
	try {
		// a program's model is the scene's own: no Library file, or every try would leave one behind
		if (!made) file = await (await import('./importFile.js')).fileIntoLibrary(got.bytes, fileName, args.folder ?? 'Imported models');
		const { importFile } = await import('$lib/fileHandler.svelte.js');
		const { gateMessage } = await import('$lib/importGate');
		const exact = /** @type {ArrayBuffer} */ (got.bytes.buffer.slice(got.bytes.byteOffset, got.bytes.byteOffset + got.bytes.byteLength));
		const blob = new File([exact], fileName, { type: kind.mime });
		uuid = await importFile(blob, stem, kind.ext, p.toArray(), undefined, {
			quaternion: q.toArray(),
			scale: s.toArray(),
			stamp: { provenance: { ...provenance, ...(file ? { sha256: file.item.hash } : {}) } },
			admit: 'load',
			onSent: (/** @type {Promise<boolean>} */ p) => (sent = p),
			// a program's model is placed exactly as it was checked and measured
			...(made ? { noOptimize: true } : {}),
			onVerdict: (/** @type {any} */ v) => {
				if (v?.gate) warnings.push(gateMessage(v, stem) + ' Consider a lighter model (fewer triangles, smaller textures).');
			}
		});
		if (uuid && target) {
			const { moveObjectToGroup } = await import('$lib/objectActions');
			moveObjectToGroup(uuid, target.parent.uuid, { anyParent: true });
		}
		/** @type {any} */
		const placed = uuid ? get(objectsGroup)?.getObjectByProperty?.('uuid', uuid) : null;
		if (placed) warnings.push(...applyShadowFlags(placed, args));
		// an import ends selected, and on an agent's page nobody ever lets go of it: the lock would keep every person
		// from moving or deleting what was just built for them
		if (made && agentRequested()) (await import('$lib/objectActions')).deselectObject();
	} catch (e) {
		if (ownBatch) endHistoryBatch('Import ' + stem);
		return { error: 'the import failed: ' + String(/** @type {any} */ (e)?.message ?? e) };
	}
	if (ownBatch) endHistoryBatch('Import ' + stem);
	if (!uuid) return { error: 'the model could not be placed (the file may be damaged or use a glTF extension this app does not read)' + (file ? '; it is in the library as ' + fileName : '') };
	// "created" is said when the others can have it: the root left at once, the meshes leave after a wait and an export
	// each. Without this the caller's next edit (a coat, a part moved) overtook them, and while that edit kept this page
	// busy the others held an empty object. After the undo step is closed: what a person does meanwhile is their own.
	if ((await sentWithin(sent)) === 'late') warnings.push(LATE_NOTE);
	/** @type {any} */
	const root = get(objectsGroup)?.getObjectByProperty?.('uuid', uuid);
	const parts = root ? partsOf(root) : [];
	return {
		created: [{ uuid, name: root?.name ?? stem }],
		uuid,
		format: kind.format,
		parts,
		...(file && { file: { name: file.item.name, hash: file.item.hash, folder: file.folder, sharing: file.sharing, ...(file.created ? {} : { existed: true }) } }),
		...(target ? { parent: target.parent.uuid } : {}),
		...(warnings.length ? { warnings } : {}),
		note: 'One undo step; everyone sees it. Move named parts with animate_parts or update_objects by the uuids in parts.'
	};
}

/**
 * plan 90 A3: the imported model replaces the model of `args.replace` in place, through the Library and the shipped
 * files replace (the same refusals and the same "what is kept" rule). The Library file and the swap are ONE undo step.
 * @param {any} args @param {Uint8Array} bytes @param {string} fileName
 */
async function replaceFromImport(args, bytes, fileName) {
	// refusals first, so a refused replace leaves no file behind (files replace checks them again)
	const uuid = args.replace.trim();
	/** @type {any} */
	const group = get(objectsGroup);
	const obj = group?.getObjectByProperty?.('uuid', uuid);
	if (!obj || obj === group) return { error: 'replace: no object with that uuid (list_scene gives it)' };
	const [mr, { isReplaceableModel }, physics, refs, busy] = await Promise.all([import('$lib/modelReplace'), import('$lib/modelTarget'), import('$lib/physics'), import('$lib/packRefs'), import('$lib/busyMarkers.js')]);
	if (mr.modelLockedByOther(uuid)) return { error: '"' + (obj.name || 'that object') + '" is being edited by someone else: it can be replaced when they let go', refused: true };
	// plan 90 A3.4 : another page's busy marker holds the object (files replace checks this app's own too)
	const busyText = busy.busyRefusal(uuid);
	if (busyText) return { error: busyText, refused: true, busy: true };
	if (get(physics.simulating)) return { error: 'the simulation is running: stop it first (control_simulation), then replace', refused: true };
	if (!isReplaceableModel(obj) && !obj.userData?.packStub && !refs.isLoadingStub(obj)) return { error: '"' + (obj.name || 'that object') + '" has no model to replace (a light, camera, path, measurement, terrain or water)', refused: true };
	const who = importer();
	const ownBatch = !historyBatchOpen();
	if (ownBatch) beginHistoryBatch();
	/** @type {any} */
	let file = null;
	/** @type {any} */
	let out;
	try {
		const { fileIntoLibrary } = await import('./importFile.js');
		file = await fileIntoLibrary(bytes, fileName, args.folder ?? 'Imported models');
		const { filesTool } = await import('./filesTool.js');
		out = await filesTool({ action: 'replace', object: uuid, asset: 'lib:' + file.item.hash }, { by: who.name || 'The assistant' });
	} catch (e) {
		out = { error: 'the import failed: ' + String(/** @type {any} */ (e)?.message ?? e) };
	} finally {
		if (ownBatch) endHistoryBatch('Replace with ' + fileName);
	}
	if (!file) return out;
	return { ...out, file: { name: file.item.name, hash: file.item.hash, folder: file.folder, sharing: file.sharing, ...(file.created ? {} : { existed: true }) } };
}

/** who is importing: this page's peer, as the roster names it */
function importer() {
	/** @type {any} */
	const p = get(peers);
	const id = p?.peer?.id ?? '';
	const row = (/** @type {any[]} */ (get(userdata)) ?? []).find((u) => Array.isArray(u) && u[0] === id);
	return { peerId: id, name: row?.[1] ? String(row[1]) : '' };
}

/** unfinished chunked imports, by id: the route is only known when the whole file is here @type {Map<string, any>} */
const assetUploads = new Map();

/**
 * 2.0 AGEN-17, assets {action: "import"}: one file, routed by its bytes. Never throws.
 * @param {any} args the catalog's import_asset fields
 * @param {{agentPage?: boolean}} [opts] agentPage = a local agent page's call (any file); every other caller: models only
 */
export async function importAssetTool(args = {}, opts) {
	// a viewer is refused before a single part is kept
	if (/** @type {any} */ (get(rolesInfo))?.myRole === 'viewer') return { error: 'view-only: this session made you a viewer, and viewers cannot import files', refused: true, role: 'viewer' };
	if (args.path || args.spec_path) return { error: 'path: a local file is read by the agent bridge on its own machine; here send data (base64, chunk for parts) or, for a model, an https url' };
	if (typeof args.url === 'string' && args.url) return importShapeTool(args);
	if (typeof args.data !== 'string' || !args.data) return { error: 'give the file as data (base64; chunk: {id, index, total} for parts) or, for a model, an https url' };
	let data = args.data;
	if (args.chunk) {
		const got = addChunk(assetUploads, args.chunk, data, Date.now());
		if ('error' in got) return { error: got.error };
		if (!got.done) return { received: got.received, of: got.total, partial: true, note: 'part kept; send the rest with the same chunk.id' };
		data = got.data;
	}
	if (data.length > ((Math.max(MAX_FILE_BYTES, MAX_IMPORT_BYTES) + 3) / 3) * 4 + 128) return { error: 'the file is over the largest import takes (' + Math.max(MAX_FILE_BYTES, MAX_IMPORT_BYTES) / 1048576 + ' MB)' };
	/** @type {Uint8Array} */
	let bytes;
	try {
		bytes = decodeBase64(data);
	} catch {
		return { error: 'data is not valid base64' };
	}
	const { chunk: _part, ...whole } = { ...args, data };
	if (importRoute(bytes) === 'model') return importShapeTool(whole);
	if (!takesAnyFile(opts)) return { error: 'import takes a model file here (.glb, .gltf or .obj). Send an image with assets {action: "image"}, a sound or an HDR sky with assets {action: "upload"}.' };
	// the card's rotation is radians here like every other tool; the file importer keeps degrees inside
	const rotation = Array.isArray(args.rotation) ? args.rotation.map((/** @type {any} */ r) => (typeof r === 'number' ? (r * 180) / Math.PI : r)) : args.rotation;
	const m = await import('./importFile.js');
	return m.withAgentUpdateHint(await m.importFileTool({ ...whole, ...(rotation === undefined ? {} : { rotation }) }));
}

/** the shared registry schema */
export const IMPORT_ASSET_TOOL = aiTool('import_asset');
/** buildWithCode.js: the text only, so listing it loads none of the builder */
export const BUILD_WITH_CODE_TOOL = aiTool('build_with_code');
