import { embeddedOnlyManager, checkFbx, refusal, checkStl, checkGltf } from './loadGuard.js';
import { objectToJSON } from './slotGroups.js'; // an edited shape keeps its points
import { dropModuleStamps } from './moduleWorldItems.js'; // pp12: a model file never brings a module's stamp
import { addProvenance } from '$lib/provenance';
import { lockMessage } from './lockHeld';
import { APP_VERSION } from '$lib/version';
import { glbIsVrm } from '$lib/vrm/vrmDetect';
import * as THREE from 'three';
import { showChoice } from './confirmDialog.js';
import { containerType } from './download/containerType.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadGltfWriter, newGltfExporter } from './gltfWriter.js'; // the writer loads with the first export
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
// static like its sibling loaders: a lazy import of a three ADDON makes vite
// re-optimize deps on first use, which reloads the dev page mid-import (17-D2)
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { get, writable } from 'svelte/store';
import { scenePost } from '$lib/scenePost';
import { objectsGroup, TControls, selectedObject, selectedObjects, pokeScene } from '../stores/sceneStore.js';
import { sendObjects } from './commandsHandler.svelte';
import { recordObjectPresence, recordEntry } from '$lib/history';
import { registerHistoryKind } from '$lib/historyKinds';
// 17-D2: the .mtl texture path reuses the app's own downscale-to-dataURL step.
// STATIC on purpose — a lazy import of it from here never settled in dev, and
// materialsHandler does not import fileHandler, so this closes no cycle.
import { downscaleImage } from '$lib/materialsHandler';
import { shaderDrivenCount, shaderDrivenSlotCount } from '$lib/shaderGraph';
import { originOf, bakeOriginForExport } from '$lib/objectOrigin';
import { cloneSkinned } from './skeletonShare.js'; // a copied character binds to its copied bones
import { bakeAnimationsForExport } from '$lib/animationPreview';
// boot-diet-196: the look-animation writer (72 LK4) loads at the start of the first glTF export, before anything is
// parked; a load that fails exports without it (the scene's own animation still goes)
/** @type {typeof import('$lib/gltfLookExport') | null} */
let lookExport = null;
/** keys for helper bones, which only this app turns by itself @type {typeof import('$lib/rig/halfTracks.js') | null} */
let halfTracks = null;
function loadLookExport() {
	if (lookExport) return Promise.resolve(lookExport);
	return Promise.all([import('$lib/gltfLookExport'), import('$lib/rig/halfTracks.js')]).then(
		([m, h]) => ((halfTracks = h), (lookExport = m)),
		() => null
	);
}
/** @template {import('three/addons/exporters/GLTFExporter.js').GLTFExporter} T @param {T} exporter @param {any[]} roots @param {any[]} [exportRoots] @returns {T} */
function withLookAnimation(exporter, roots, exportRoots) {
	return lookExport ? /** @type {T} */ (lookExport.withLookAnimation(exporter, roots, exportRoots)) : exporter;
}
/** a triangle soup written indexed, one picture on many materials stored once @template T @param {T} exporter @returns {T} */
const withLeanFile = (exporter) => (lookExport ? lookExport.withSharedImages(lookExport.withIndexedSoups(exporter)) : exporter);
import { createGltfLoader, registerAnimatedImport, recordAnimatedImport, sendAnimatedImport, stampGltfPrimitives } from '$lib/animatedImports';
import { parseGltfSceneSafe, withTwins } from '$lib/ktx2Twins';
import { environment } from './environment';
import { parkAnimatedAtBase } from '$lib/flowRuntime';
import { withHiddenNodes, withOwnMeshes, readHiddenNodes } from './gltfTruth.js';
import { withParkedDrawings } from './parkHooks.js'; // a file export writes the letters of solid 3D text
import { withConstraintsPosed } from '$lib/rig/constraintHub.js'; // 102 M7: GLTF "Bake constraints"
import { stripEditOverlays } from '$lib/editOverlays';
import { stampPackRef } from '$lib/packRefs';
import { hashBytes, explorerItems, hiddenItems } from '$lib/explorer';
import { importSettings } from './importSettings.js'; // 48 F4: the leaf (no optimizer)
import { underImportThresholds } from './gltfOptimize/presets.js';
import { saveFileBase } from '$lib/saveName';
import { peers, fixLight, loadingFile, showToast, showInfoToast, dismissToastById } from '../stores/appStore';
import { safeStorage } from './safeStorage';
import { saveOptions } from './saveOptions';
import { admitModel, verdictFor } from './importGate';
import { reductionPlan, modelCost } from './importBudget';
import { reduceModel, plannedTriangles, retainOriginal, originalOf, textureCapFor } from './decimate';
import { shortCount } from './importBudget';
import { localOnlyRoots, withoutLocalObjects, noteLocalObjectsExcluded } from './objectPermissions'; // fix-batch-2
import { exportView } from './exportView.js'; // fix-autosave-stamp-2
import { subdivExportPatches } from './subdivProp'; // fw-mesh-features: exports write the subdivided surface
import { withoutScratchUserData } from './userDataKeys.js'; // fix-autosave-stamp: exports carry no scratch `__` keys

//Access objects Store
let sceneObjects = $state();
objectsGroup.subscribe(value => { sceneObjects = value });

//Access object controls
let controls = $state();
TControls.subscribe(value => { controls = value });

//Access peers Store
let peer = $state();
peers.subscribe(value => { peer = value });

//loadingFile Store
let loadingNames = $state();
loadingFile.subscribe(value => { loadingNames = value });

// 21-I5: which scene is on screen, for the `[name]` token. A PRIMED DYNAMIC import (the
// moduleSDK idiom) rather than a static one: levels.js imports sessions.js, which sits
// deep in the history family, and this module already reaches sessions dynamically for
// exactly that reason. Resolved once at boot, read synchronously afterwards — exportGltf
// is a callback, not an async function.
let sceneName = '';
import('./levels')
	.then((m) => m.currentLevel.subscribe((/** @type {any} */ at) => { sceneName = at?.name ?? ''; }))
	.catch(() => {});

/** The name a scene save goes out under: the open scene's, or '' for an unsaved one
 * (which `saveFileBase` turns into the old timestamp shape). */
export function currentSceneName() {
	return sceneName;
}

// B3: .tpscene export prefs (set from the Sidebar export-settings cog)
export function tpsceneOptions() {
	const read = (/** @type {string} */ k, /** @type {boolean} */ dflt) => {
		const v = typeof localStorage !== 'undefined' ? safeStorage.getItem(k) : null;
		return v === null ? dflt : v === 'true';
	};
	// 21-I5 REVISED: there is deliberately no `versions` option here. This path exports
	// whatever is in the viewport, which is not always a NAMED project scene — so the
	// checkbox that used to live here could not look a history up and silently bundled
	// nothing. Downloading versions is a per-scene action in the Explorer instead.
	return {
		assets: read('tpsceneAssets', true),
		packs: read('tpscenePacks', false),
		flow: read('tpsceneFlow', true)
	};
}

/** B3: save the scene as a .tpscene bundle (session.json + assets/ + packs/). Exported for the 141.2
 * stopped-proposal notice's Download scene button (proposalStopped.js), which reports a RangeError itself. */
export async function saveTpScene() {
	const { buildSessionPayload, exportSessionZip } = await import('./sessions');
	// 36-community (C4): a saved file carries the scene's permanent game id
	(await import('./gameIdentity.js')).ensureGameId();
	// fix-batch-2 (1.45.1): local objects are drafts — a downloaded scene carries what peers see
	const { result: payload, excluded } = withoutLocalObjects(() => buildSessionPayload('Scene export'));
	noteLocalObjectsExcluded(excluded);
	// 46 P3: the export preset (Save options, the last choice on this device)
	const preset = get(saveOptions).exportPreset;
	const progressId = 'tpscene-optimize';
	/** @type {any} */
	const opts = { ...tpsceneOptions(), preset };
	if (preset === 'quest') {
		showInfoToast(progressId, 'Making the scene for Quest / web… you can keep working while it runs.', [], undefined, true);
		opts.onProgress = (/** @type {any} */ p) => {
			if (p.step === 'textures' && p.total) showInfoToast(progressId, 'Making the scene for Quest / web: textures ' + Math.min(p.total, (p.done ?? 0) + 1) + ' / ' + p.total + '…', [], undefined, true);
		};
	}
	/** @type {any} */
	let zip;
	try {
		zip = await exportSessionZip(payload, opts);
	} finally {
		dismissToastById(progressId);
	}
	if (opts.report) {
		const { presetSummary } = await import('./exportPresetReport.js');
		lastExportReport.set({ kind: 'tpscene', preset, report: opts.report, bytes: zip.byteLength });
		showToast(presetSummary('tpscene', opts.report, zip.byteLength));
	}
	const blob = new Blob([zip], { type: containerType('.tpscene') });
	const a = document.createElement('a');
	document.body.appendChild(a);
	a.style.display = 'none';
	const url = window.URL.createObjectURL(blob);
	a.href = url;
	// 21-I5: the scene's NAME still names the file (the save-name template) — that is
	// the one thing the removed option and this line had in common and it stays
	a.download = `${saveFileBase(sceneName)}${preset === 'quest' ? '-quest' : ''}.tpscene`;
	a.click();
	window.URL.revokeObjectURL(url);
	const [{ overShareLimitNote }, { MAX_ITEM_BYTES }] = await Promise.all([import('./sessionSize.js'), import('./explorer')]);
	const note = overShareLimitNote(zip.byteLength, MAX_ITEM_BYTES);
	if (note) showToast(note);
}

/** The selected objects (union of the primary selection + the multi-select set),
 * resolved to live Object3D roots for export. @returns {any[]} */
function selectedRoots() {
	const uuids = new Set(get(selectedObjects) || []);
	const primary = get(selectedObject);
	if (primary && primary.uuid) uuids.add(primary.uuid);
	const roots = [];
	for (const uuid of uuids) {
		const obj = sceneObjects?.getObjectByProperty('uuid', uuid);
		if (obj) roots.push(obj);
	}
	return roots;
}

/**
 * The authored clips, in the shape GLTFExporter wants. With several roots it reads `animations` as one list
 * PER ROOT and walks each entry by index, so a flat list of clips was silently dropped: exporting two objects
 * lost the movement of both.
 * @param {any[]} roots @returns {any[] | null}
 */
function bakedForExporter(roots) {
	const perRoot = roots.map((root) => {
		const clips = bakeAnimationsForExport(root),
			more = clips.length ? halfTracks : null,
			helpers = more?.helpersIn([root]) ?? [];
		return more && helpers.length ? clips.map((/** @type {any} */ c) => more.withHalfTracks(c, helpers)) : clips;
	});
	if (!perRoot.some((clips) => clips.length)) return null;
	return roots.length === 1 ? perRoot[0] : perRoot;
}

/**
 * fix-autosave-stamp-2: the roots as a file export sees them — local objects (drafts) left out of an
 * EXPORT VIEW (exportView.js). They used to be spliced out of the LIVE tree until the async parse
 * finished, so an autosave in that window lost them from the recovery snapshot and a delete in it was
 * undone by the put-back. `excluded` counts every draft in the scene, as the lift did.
 * @param {any[]} roots @param {boolean} [keepLocal] @param {Map<any, any> | null} [lookPatch] gltf-bake-export
 * @returns {{roots: any[], excluded: number}}
 */
function draftsLeftOut(roots, keepLocal = false, lookPatch = null) {
	const skip = keepLocal ? [] : localOnlyRoots();
	// fw-mesh-features: a subdivided mesh exports its SURFACE (a GLTF is for other tools; a scene save keeps the cage)
	/** @type {Map<any, any>} */
	const patch = subdivExportPatches(roots);
	// gltf-bake-export: a baked look's material copy (the subdivided surface keeps the same UVs)
	// a subdivided surface wins over a baked light layout (its vertices are not the cage's): that mesh keeps it plain
	if (lookPatch) for (const [node, own] of lookPatch) if (!(patch.get(node)?.geometry && own.geometry)) patch.set(node, { ...(patch.get(node) ?? {}), ...own });
	if (!skip.length && !patch.size) return { roots, excluded: 0 };
	return { roots: roots.map((root) => exportView(root, { skip, patch })), excluded: skip.length };
}

/** 102b-embed row 16: KHR_materials_variants lives in the LAZY materialVariants chunk (neither boot
 * carries it); the first export loads it, then every export registers the plugin (it writes nothing
 * for an object without looks). @type {any} */
let variantsChunk = null;
/** @returns {Promise<void> | null} null = loaded already */
const variantsChunkFor = () => (variantsChunk ? null : import('$lib/materialVariants.js').then((m) => void (variantsChunk = m)));
/** @template T @param {T} exporter @returns {T} */
const withVariants = (exporter) => (variantsChunk ? variantsChunk.withVariants(exporter) : exporter);

/** Run the GLTFExporter over a root (or array of roots) and download it.
 * @param {string} format @param {any} input
 * @param {{filename?: string, shaderNote?: boolean, excludeLocal?: boolean, bakeLooks?: boolean, lookPatch?: Map<any, any> | null}=} opts (`excludeLocal`, fix-batch-2: a whole-scene export leaves local objects out)
 *   21-H2 (all three default to the pre-existing behaviour, so every old call site is
 *   byte-identical): `filename` names the download,
 *   `shaderNote:false` suppresses the scene-wide shader warning for a tree that is not
 *   in the scene. */
function exportGltf(format, input, opts = {}) {
	const roots = (Array.isArray(input) ? input : [input]).filter(Boolean);
	void Promise.all([loadGltfWriter(), loadLookExport()])
		.then(([writer]) => {
			if (writer) return opts.bakeLooks === false ? new Map() : lookPatchFor(roots);
			showToast('The export could not start. Check your connection, reload the app and try again.');
			return null;
		})
		.then((lookPatch) => lookPatch && exportGltfNow(format, input, { ...opts, lookPatch }));
}

/**
 * gltf-bake-export: "Bake looks into textures" (Save options, on by default). Shader looks and baked light become
 * texture copies of the materials, for the export view only: the scene is never changed. Resolves the patch
 * (empty when the option is off or nothing needs it), or null when the person cancelled: no file then.
 * @param {any[]} roots @returns {Promise<Map<any, any> | null>}
 */
export function lookPatchFor(roots) {
	const o = get(saveOptions);
	if (!o.bakeLooks) return Promise.resolve(new Map());
	return import('./gltfLookBake.js').then((m) => m.runLookBake(roots, { size: o.bakeLookSize }));
}
/** how many objects are hidden (one inside a hidden one is not counted again) @param {any[]} list @returns {number} */
const hiddenIn = (list) => list.reduce((n, o) => n + (o?.visible === false ? 1 : hiddenIn(o?.children ?? [])), 0);
/** exportGltf once the look writer had its chance to load @param {string} format @param {any} input @param {any} [opts] */
function exportGltfNow(format, input, opts = {}) {
	const waitVariants = variantsChunkFor(); // 102b-embed row 16
	if (waitVariants) return void waitVariants.then(() => exportGltfNow(format, input, opts));
	// the look writer could not load (offline, a file gone after an update): say what the file may lack
	if (!lookExport) showToast('Note: look animation (material, light, field of view) could not be added to this file. Reload the app and export again to keep it.');
	// SH4: glTF has no way to express a node-graph shader, so an exported object
	// carries its BASE material (parkAnimatedAtBase parks ours) and the graph is left
	// behind. Say so rather than letting the file look complete — the same honesty as
	// the Quest preset leaving look animation out.
	// `shaderDrivenCount` counts the SCENE's graphs, which says nothing about a detached
	// tree, so the prefab path opts out rather than warning about somebody else's object.
	// gltf-bake-export: with "Bake looks into textures" on, the bake's own summary names every shader left plain
	const noShaderNote = opts.shaderNote === false || (opts.bakeLooks !== false && get(saveOptions).bakeLooks);
	const shaderDriven = noShaderNote ? 0 : shaderDrivenCount();
	const shaderSlots = noShaderNote ? 0 : shaderDrivenSlotCount(); // 105-slot-shaders
	// fix-batch-2 (1.45.1): a WHOLE-SCENE export leaves local objects (drafts) out
	const drafts = draftsLeftOut(Array.isArray(input) ? input : [input], !opts.excludeLocal, opts.lookPatch);
	noteLocalObjectsExcluded(drafts?.excluded ?? 0);
	// saves store animation BASE poses, not the current swing (88)
	// 102 M7: "Bake constraints" keeps the constrained pose (everything else still parks)
	const restore = get(saveOptions).bakeConstraints ? withConstraintsPosed(parkAnimatedAtBase) : parkAnimatedAtBase();
	// 17-D: glTF nodes carry only TRS, so a per-object ORIGIN has to become real
	// geometry on the way out or the exported model pivots where it originally
	// did. Bake on CLONES — never the live objects, which would cost them their
	// parametric Geometry rows (meshgeo stamps faceEdited).
	const roots = drafts.roots;
	let carriesOrigin = false;
	for (const root of roots)
		root?.traverse?.((/** @type {any} */ object) => {
			if (originOf(object)) carriesOrigin = true;
		});
	const payload = carriesOrigin
		? roots.map((root) => bakeOriginForExport(cloneSkinned(root)))
		: drafts ? (Array.isArray(input) ? roots : roots[0]) : input;
	// 17-E A7: authored keyframes are OUR channels, which nothing downstream
	// understands — sample them into real KeyframeTracks so the movement leaves
	// with the model. Baked from the LIVE roots (the origin clones have the pivot
	// folded into their geometry already, and the bake reads the same origin).
	const animations = bakedForExporter(roots);
	// counted while the scene is parked: a layer or an isolation hides on this screen only
	const hidden = String(format).toLowerCase() === 'gltf' ? hiddenIn(roots) : 0;
	/** @type {any} */
	const parseOptions = { onlyVisible: false }; // the writer leaves hidden objects out unless told otherwise
	if (animations) parseOptions.animations = animations;
	// 72 LK4: look animation + camera markers (KHR_animation_pointer)
	const exporter = withVariants(withLookAnimation(withoutScratchUserData(withParkedDrawings(withLeanFile(withHiddenNodes(withOwnMeshes(newGltfExporter()))))), roots, carriesOrigin ? /** @type {any[]} */ (payload) : roots)); // 102b-embed row 16: + KHR_materials_variants
	exporter.parse(
		payload,
		function (result) {
			// 102 M7: serialize BEFORE the unpark — GLTFExporter keeps a REFERENCE to each node's live
			// `matrix.elements`, so restoring first wrote the posed pose into the file
			const blob = new Blob([JSON.stringify(result)], { type: 'application/json' });
			restore();
			const a = document.createElement('a');
			document.body.appendChild(a);
			a.style.display = 'none';
			const url = window.URL.createObjectURL(blob);
			a.href = url;
			// 21-I5: the save-name template names a scene export too; an explicit
			// `filename` (the prefab path) still wins, since that tree has its own identity
			a.download =
				opts.filename || `${saveFileBase(sceneName)}.${String(format).toLowerCase()}`;
			a.click();
			window.URL.revokeObjectURL(url);
			if (hidden)
				showToast(hidden === 1 ? '1 hidden object is in the file too, marked as hidden. Some apps show it.' : hidden + ' hidden objects are in the file too, marked as hidden. Some apps show them.');
			// glTF cannot express a node-graph shader: the file carries each object's
			// BASE material instead. Saying nothing would make the export look complete.
			if (shaderSlots > 0)
				// 105-slot-shaders: a slot list draws one shader per slot, so the note counts slots
				showToast(
					shaderDriven +
						(shaderDriven === 1 ? ' shader was' : ' shaders were') +
						' not exported (' + shaderSlots + ' on material slot' + (shaderSlots === 1 ? '' : 's') +
						'). GlTF has no node shaders, so each slot carries its plain material. Save a .tpscene to keep them.'
				);
			else if (shaderDriven > 0)
				showToast(
					shaderDriven === 1
						? 'One object’s shader graph was not exported. GlTF has no node shaders, so it carries the plain material. Save a .tpscene to keep it.'
						: shaderDriven + ' shader graphs were not exported. GlTF has no node shaders, so objects carry their plain materials. Save a .tpscene to keep them.'
				);
		},
		function (error) {
			restore();
			console.log(error);
		},
		// THE TRAP: GLTFExporter takes its options as parse()'s FOURTH argument (the
		// constructor takes none and silently discards them)
		parseOptions
	);
}

/**
 * R22 round 11 — THE SAME EXPORT, HANDED BACK AS BYTES instead of downloaded.
 *
 * "Save as… prefab (.glb)" needs the file itself, not a click on an anchor. It reuses
 * this module's whole ritual through `exportGltf`'s own preparation — parkAnimatedAtBase,
 * the `userData.origin` bake on CLONES, the authored-clip bake — because a second copy of
 * that ritual is how an export path drifts from the one people actually use.
 *
 * `binary` picks .glb (an ArrayBuffer) over .gltf (JSON text). Both keep
 * `onlyVisible: false`: a selection containing something hidden LOCALLY still contains
 * it, and dropping it silently is the documented GLTFExporter trap (options are parse()'s
 * FOURTH argument, and onlyVisible defaults to TRUE).
 * @param {any} roots one root or an array of them
 * @param {{binary?: boolean, excludeLocal?: boolean, dropLocal?: boolean, lookAnimation?: boolean, bakeConstraints?: boolean, lookPatch?: Map<any, any> | null}} [opts] `excludeLocal` (fix-batch-2) = a
 *   whole-scene export: local objects stay out; `lookAnimation: false` (72 LK4) = no pointer channels or cameras
 * @returns {Promise<ArrayBuffer|null>}
 */
export function gltfBytesFor(roots, opts = {}) {
	return Promise.all([loadGltfWriter(), loadLookExport()]).then(([writer]) => (writer ? gltfBytesNow(roots, opts) : null));
}
/** @param {any} roots @param {any} [opts] @returns {Promise<ArrayBuffer|null>} */
function gltfBytesNow(roots, opts = {}) {
	const waitVariants = variantsChunkFor(); // 102b-embed row 16
	if (waitVariants) return waitVariants.then(() => gltfBytesNow(roots, opts));
	let list = (Array.isArray(roots) ? roots : [roots]).filter(Boolean);
	if (!list.length) return Promise.resolve(null);
	// fix-batch-2 (1.45.1): the whole-scene export leaves local objects out (see exportGltf);
	// `dropLocal` leaves them out without the note (saveAs says it once for the whole save)
	{
		const drafts = draftsLeftOut(list, !(opts.excludeLocal || opts.dropLocal), opts.lookPatch); // gltf-bake-export: lookPatchFor's copies
		if (opts.excludeLocal) noteLocalObjectsExcluded(drafts.excluded);
		list = drafts.roots;
	}
	// 102 M7: "Bake constraints" (opts.bakeConstraints, else the save option) keeps the constrained pose
	const bake = opts.bakeConstraints ?? get(saveOptions).bakeConstraints;
	const restore = bake ? withConstraintsPosed(parkAnimatedAtBase) : parkAnimatedAtBase();
	let carriesOrigin = false;
	for (const root of list)
		root?.traverse?.((/** @type {any} */ object) => {
			if (originOf(object)) carriesOrigin = true;
		});
	const payload = carriesOrigin ? list.map((root) => bakeOriginForExport(cloneSkinned(root))) : list;
	const animations = bakedForExporter(list);
	/** @type {any} */
	const parseOptions = { onlyVisible: false, binary: !!opts.binary };
	if (animations) parseOptions.animations = animations;
	return new Promise((resolve) => {
		try {
			// 46: KTX2 twins ride along (KHR_texture_basisu beside the plain image)
			const exporter = withVariants(withoutScratchUserData(withTwins(withParkedDrawings(withLeanFile(withHiddenNodes(withOwnMeshes(newGltfExporter()))))))); // 102b-embed row 16: + KHR_materials_variants
			// 72 LK4: look animation + camera markers. The Quest preset's optimizer rewrites the file and
			// cannot keep pointer channels, so it opts out and says so.
			if (opts.lookAnimation !== false) withLookAnimation(exporter, list, /** @type {any[]} */ (payload));
			exporter.parse(
				payload,
				(/** @type {any} */ result) => {
					// binary hands back an ArrayBuffer; JSON hands back an object. Serialize BEFORE the
					// unpark (102 M7): the JSON keeps references to each node's live `matrix.elements`
					const bytes = result instanceof ArrayBuffer ? result : new TextEncoder().encode(JSON.stringify(result)).buffer;
					restore();
					resolve(bytes);
				},
				(/** @type {any} */ error) => {
					restore();
					console.log(error);
					resolve(null);
				},
				parseOptions
			);
		} catch (error) {
			restore();
			console.log(error);
			resolve(null);
		}
	});
}

/** 46 P3: what the last preset export did (the suite and the docs measurement read it). LOCAL.
 * @type {import('svelte/store').Writable<any>} */
export const lastExportReport = writable(null);

/**
 * 46 P3 — the GLTF "For Quest / web" export: the same export ritual as bytes (gltfBytesFor: the
 * origin bake, the clip bake, KTX2 twins carried), then the optimizer's quest preset in its Worker
 * (KTX2/Basis textures at most 2048 px, quantized + EXT_meshopt_compression geometry, the LOD
 * chain as MSFT_lod), downloaded as one .glb. Resolves the report, or null when nothing was made.
 * @param {any[]} roots @param {string} [filename] @param {boolean} [excludeLocal] fix-batch-2: a whole-scene export
 */
export async function exportGltfQuest(roots, filename, excludeLocal = false) {
	const lookPatch = await lookPatchFor(Array.isArray(roots) ? roots : [roots]); // gltf-bake-export
	if (!lookPatch) return null; // cancelled: said so
	const bytes = await gltfBytesFor(roots, { binary: true, excludeLocal, lookAnimation: false, lookPatch });
	if (lookExport?.hasLookAnimation(Array.isArray(roots) ? roots : [roots]))
		showToast('Note: look animation (material, light, field of view) is left out of the Quest / web file. A plain GLB keeps it.');
	if (!bytes) {
		showToast('Could not export the selection.');
		return null;
	}
	const progressId = 'gltf-optimize';
	showInfoToast(progressId, 'Making the GLB for Quest / web… you can keep working while it runs.', [], undefined, true);
	try {
		const { optimizeGltf, EXPORT_PRESETS } = await import('./gltfOptimize.js');
		const { bytes: out, report } = await optimizeGltf(new Uint8Array(bytes), EXPORT_PRESETS.quest.options, {
			onProgress: (p) => {
				if (p.step === 'textures' && p.total) showInfoToast(progressId, 'Making the GLB for Quest / web: textures ' + Math.min(p.total, (p.done ?? 0) + 1) + ' / ' + p.total + '…', [], undefined, true);
			}
		});
		const blob = new Blob([/** @type {any} */ (out)], { type: 'model/gltf-binary' });
		const a = document.createElement('a');
		document.body.appendChild(a);
		a.style.display = 'none';
		const url = window.URL.createObjectURL(blob);
		a.href = url;
		a.download = (filename || saveFileBase(sceneName)) + '-quest.glb';
		a.click();
		window.URL.revokeObjectURL(url);
		const { presetSummary } = await import('./exportPresetReport.js');
		lastExportReport.set({ kind: 'gltf', preset: 'quest', report, bytes: out.byteLength });
		showToast(presetSummary('gltf', report, out.byteLength));
		return report;
	} catch (error) {
		console.error('Quest/web export failed:', error);
		showToast('Could not make the Quest / web file: ' + String(/** @type {any} */ (error)?.message ?? error));
		return null;
	} finally {
		dismissToastById(progressId);
	}
}

/**
 * 21-H2: export an arbitrary object TREE as GLTF — a prefab parsed by `prefabObject`,
 * which is never in the scene. The seam exists so the prefab path reuses this module's
 * whole ritual (parkAnimatedAtBase, the `userData.origin` bake on CLONES, the animation
 * bake) instead of growing a second copy of it that would drift.
 * `{ onlyVisible: false }` in the options because a prefab captured with a hidden child still contains it:
 * dropping it silently is the documented GLTFExporter trap.
 * @param {any} roots one root or an array of them @param {string=} filename
 * @returns {boolean} false when there was nothing to export
 */
export function exportObjectsAsGltf(roots, filename) {
	const list = (Array.isArray(roots) ? roots : [roots]).filter(Boolean);
	if (!list.length) return false;
	exportGltf('gltf', list, { filename, shaderNote: false, bakeLooks: false });
	return true;
}

/**
 * gaps-play-3: a file save that fails says so. With the browser storage stuck (an IndexedDB read or write
 * timing out on a loaded machine) Save scene / project as file used to end in an "Unexpected error" toast
 * and no download, which reads as nothing happening. Now: "Not saved" with the reason and Try again.
 * Resolves true once the download was handed to the browser, false when it failed (and the toast said so).
 * @param {string} format @param {() => Promise<any>} run @returns {Promise<boolean>}
 */
export async function fileSaveOrSay(format, run) {
	try {
		await run();
		return true;
	} catch (/** @type {any} */ error) {
		console.warn('[save] ' + format + ' file not saved', error);
		// a fixed set of reasons: the raw error (store names, paths) stays in the console, since toasts reach the AI's logs
		const { isTooBigToWrite, TOO_BIG_TO_WRITE_TEXT } = await import('./sessionSize.js');
		const tooBig = isTooBigToWrite(error);
		const why = tooBig
			? TOO_BIG_TO_WRITE_TEXT
			: error?.timedOut
			? "the browser's storage did not answer in time (the device may be busy)"
			: error?.name === 'QuotaExceededError'
				? "the browser's storage is full"
				: 'something went wrong (the console has the details)';
		showToast(
			(format === 'tp' ? 'Project' : 'Scene') + ' not saved: ' + why + '. Nothing was downloaded.',
			// trying again cannot help a scene that is too big
			tooBig ? undefined : [{ label: 'Try again', action: () => void save(format) }],
			{ play: true }
		);
		return false;
	}
}

export function save(format) {
	console.log('Saving...');
	// 21-G8: TP saves the WHOLE PROJECT (fork 11) — the Explorer, the scene history,
	// the manifest. downloadProject owes its own honesty toasts (incl. "no project yet").
	if (format === 'tp') return fileSaveOrSay('tp', () => import('./projectFile').then((m) => m.downloadProject()));
	if (format === 'tpscene') return fileSaveOrSay('tpscene', saveTpScene); // B3: Scene bundle path
	// L2: glTF has nowhere to put a screen-space post stack, so a GLTF export
	// silently loses the scene's look. Say so rather than let someone discover it
	// downstream — the same honesty as the Quest preset's note about look animation.
	// .tpscene (above) and sessions carry it; only this path cannot.
	if (get(scenePost).effects.length)
		showToast('Note: the scene look (post-processing) is not part of a GLTF file. Save a Scene (.tpscene) to keep it.');
	// B1.2: GLTF exports the SELECTION (it used to export the whole scene). No
	// selection -> warn + offer the whole scene. JSON keeps its whole-scene behavior.
	if (String(format).toLowerCase() === 'gltf') {
		const roots = selectedRoots();
		// 46 P3: "For Quest / web" writes a .glb through the optimizer instead
		const quest = get(saveOptions).exportPreset === 'quest';
		if (roots.length) {
			if (quest) void exportGltfQuest(roots);
			else exportGltf(format, roots);
			showToast(roots.length === 1 ? 'Exported 1 selected object (GLTF)' : `Exported ${roots.length} selected objects (GLTF)`);
		} else {
			// 41 G16: a question that blocks the export is a modal, not a toast
			void showChoice({
				title: 'Nothing selected',
				message: 'GLTF exports the selection. Export the entire scene instead?',
				choices: [{ value: 'all', label: 'Export all' }]
			}).then((answer) => answer === 'all' &&
					(quest ? void exportGltfQuest([sceneObjects], undefined, true) : exportGltf(format, sceneObjects, { excludeLocal: true }))
			);
		}
		return;
	}
	// JSON (legacy, whole scene)
	exportGltf(format, sceneObjects, { excludeLocal: true, bakeLooks: false });
}

export async function loadFile(url, name) {
	const reader = new FileReader();
	let blob = await fetch(url).then((r) => r.blob());
	return new Promise((resolve, reject) => {
	reader.readAsText(blob);
	reader.onload = function (event) {
		try {
			// console.log(`Loaded file: ${url}`);
			if (url.endsWith('.json')) {
				resolve(JSON.parse(event.target.result));
			} else if (url.endsWith('.html')) {
				resolve(event.target.result);
			} else if (url.endsWith('.glb')) {
				importFile(blob, name, 'glb');
			} else {
				console.error(`Unsupported file type: ${url}`);
				reject(new Error(`Unsupported file type: ${url}`));
			}
			let index = loadingNames.findIndex(x => x.id == name);
			if (index) loadingNames.splice(index,1);
			loadingFile.update((value) => value);
		} catch (error) {
			console.error(`Error loading file: ${url}`, error);
			reject(error);
		}}});
		
}

/**
 * Animated imports keep their file bytes and replicate as ONE objectfile
 * message (rigs cannot survive the per-node pipeline).
 * @param {any} result @param {ArrayBuffer} buffer @param {string=} name
 * @param {'gltf'|'fbx'|'vrm'=} kind which parser the bytes need on the other side (17-D2; 57 M4 'vrm')
 * @param {number[]=} position 33 P2: the drop point
 */
function addAnimatedImport(result, buffer, name, kind, position) {
	const root = result.scene;
	root.name = name ?? 'Animated import';
	// 57 M7: where it came from (rides the bytes: animatedImports rootDataFields). A VRM's licence is
	// its own meta; anything else says nothing about its licence, which is honest
	if (!root.userData?.provenance) {
		const vrmLicence = root.userData?.vrmLicence ?? null;
		root.userData = root.userData ?? {};
		addProvenance(root.userData, { tool: 'import', model: kind === 'vrm' ? 'VRM' : kind === 'fbx' ? 'FBX' : 'glTF', version: APP_VERSION, source: root.name, licence: vrmLicence });
	}
	// 33 P2: an animated model lands where it was dropped, like every other import (the
	// position used to be ignored on this path, so a door dropped at the cursor appeared at
	// the origin). Set BEFORE the sync so peers receive the placed transform.
	if (position) root.position.fromArray(position);
	sceneObjects.add(root);
	pokeScene();
	controls.attach(root);
	registerAnimatedImport(root, result.animations, buffer, kind ?? 'gltf');
	recordAnimatedImport(root);
	sendAnimatedImport(peer, root);
	selectedObject.set(root);
	// 15-K3: the selection SET drives the outline + Ctrl+D — keep it in sync
	selectedObjects.set([root.uuid]);
	peer.send(lockMessage([root.uuid], peer.peer.id));
	// 33 P2: nothing autoplays any more (registerAnimatedImport); say what does play it
	showToast(
		root.userData.behavior
			? 'Placed "' + root.name + '". It opens with a click in Interact or Play'
			: result.animations.length
				? 'Animated model: ' + result.animations.length + ' clip(s): play them from the Animation panel'
				: 'Rigged character: Inspector ▸ Character ▸ Animations…, or drop an animation clip (.tpanim) on it'
	);
}

/** Shared tail for every import format: add to the scene, select, replicate.
 * @param {any} imported @param {string=} name @param {number[]=} position drop point (96)
 * @returns {Promise<boolean>} settles when the object's meshes are on the wire too (wire/sendTrack.js) */
export function addImported(imported, name, position) {
	if (name) imported.name = name;
	// position BEFORE the sync so peers receive the placed transform (96)
	if (position) imported.position.fromArray(position);
	sceneObjects.add(imported);
	//Trigger reactivity for UI list of objects
	pokeScene();
	controls.attach(imported);
	recordObjectPresence('create', imported);
	// the root leaves now, its meshes a little later: `sent` settles when they are on the wire (wire/sendTrack.js)
	const sent = sendObjects(/** @type {any} */ (null), imported);

	selectedObject.set(sceneObjects.getObjectByProperty('uuid', imported.uuid));
	// 15-K3: the selection SET drives the outline + Ctrl+D — keep it in sync
	selectedObjects.set([imported.uuid]);
	peer.send(lockMessage([imported.uuid], peer.peer.id));

	// the environment rig lights every preset except Classic — only nag about
	// missing lights there (same guard as /create in commandsHandler; imports
	// used to nag under ANY preset even though the scene was clearly lit)
	if (get(environment).preset === 'classic') {
		fixLight.set(true);
		sceneObjects.traverse((/** @type {any} */ object) => {
			if (object.isLight) {
				fixLight.set(false);
			}
		});
	}
	return sent;
}

/**
 * Import a GENERATED GLB (roadmap #11): parse the bytes, stamp AI provenance on the
 * root (survives GLTF sync + .tpscene), then place + replicate + record undo via the
 * SAME addImported path a dropped .glb uses. Returns the placed object's uuid.
 * @param {ArrayBuffer} buffer
 * @param {{name?: string, position?: number[], provenance?: any, stamp?: Record<string, any>}} [opts]
 * @returns {Promise<string>}
 */
export function importGeneratedGlb(buffer, opts = {}) {
	return new Promise((resolve, reject) => {
		try {
			// bytes from a generator service: the size half of the glTF check, as for any model file
			if (!checkGltf(buffer, 'file', 'model', { uris: false })) {
				reject(refusal('model'));
				return;
			}
			createGltfLoader(embeddedOnlyManager('file', 'model')).parse(
				buffer,
				'',
				async (/** @type {any} */ result) => {
					try {
						const root = result.scene;
						// 26-F: a generated mesh is a model like any other — the same ask,
						// and a cancel rejects so the job reports it rather than waiting
						const animated = result.animations?.length > 0 || hasSkin(root);
						const answer = await admitModel(root, {
							name: opts.name ?? 'Generated',
							extraChoices: animated ? undefined : (verdict) => reduceChoice(verdict, root),
							note: animated ? ANIMATED_NOTE : undefined
						});
						if (answer !== 'load' && answer !== 'reduce') {
							reject(new Error('Import cancelled: the model is above this device\'s budget'));
							return;
						}
						// a module-made model (api.placeModel): which module owns it and its own data rows
						if (opts.stamp) root.userData = { ...(root.userData || {}), ...opts.stamp };
						if (opts.provenance) {
							root.userData = { ...(root.userData || {}), aiGen: opts.provenance };
							// 57 M7: the shared provenance record beside the legacy aiGen stamp
							const p = opts.provenance;
							addProvenance(root.userData, { tool: 'generate', model: [p.provider, p.label].filter(Boolean).join(' / ') || undefined, version: APP_VERSION, prompt: p.prompt, date: p.at ? new Date(p.at).toISOString().slice(0, 19) + 'Z' : undefined });
						}
						if (answer === 'reduce') {
							const name = opts.name ?? 'Generated';
							const placed = await placeReduced(
								{ root, notes: [] },
								{ file: new File([buffer], name + '.glb', { type: 'model/gltf-binary' }), extension: 'glb' },
								name,
								opts.position,
								reductionPlan(verdictFor(root))
							);
							if (placed) resolve(placed);
							else reject(new Error('The reduction failed: nothing was imported'));
							return;
						}
						if (result.animations?.length > 0 || hasSkin(root)) {
							// rare for generated meshes; animated rigs keep the raw-bytes path (unplaced).
							// 57 M2: a RIGGED generation too (Meshy auto-rig), so clips can be applied to it
							addAnimatedImport(result, buffer, opts.name ?? 'Generated');
						} else {
							addImported(root, opts.name ?? 'Generated', opts.position);
						}
						resolve(root.uuid);
					} catch (e) {
						reject(e instanceof Error ? e : new Error(String(e)));
					}
				},
				(/** @type {any} */ error) => reject(error instanceof Error ? error : new Error('GLB parse failed'))
			);
		} catch (e) {
			reject(e instanceof Error ? e : new Error(String(e)));
		}
	});
}

/**
 * A module's REBUILD of a model it placed (api.replaceModel): the same checks a generated .glb
 * gets (size, embedded data only, no external URIs), parsed to a static tree. Animated or
 * skinned bytes are refused (a rebuild swaps a mesh, it does not bring a rig).
 * @param {ArrayBuffer} buffer @returns {Promise<any>} the parsed root
 */
export function parseGeneratedGlb(buffer) {
	return new Promise((resolve, reject) => {
		try {
			if (!checkGltf(buffer, 'file', 'model', { uris: false })) {
				reject(refusal('model'));
				return;
			}
			createGltfLoader(embeddedOnlyManager('file', 'model')).parse(
				buffer,
				'',
				(/** @type {any} */ result) => {
					if (result.animations?.length > 0 || hasSkin(result.scene)) reject(new Error('a rebuilt model may not carry animations or a skin'));
					else resolve(result.scene);
				},
				(/** @type {any} */ error) => reject(error instanceof Error ? error : new Error('GLB parse failed'))
			);
		} catch (e) {
			reject(e instanceof Error ? e : new Error(String(e)));
		}
	});
}

// ---- 17-D2: OBJ material libraries ---------------------------------------
// A .obj names its material library with `mtllib <file>` and the .mtl names its
// texture files — neither is inside the .obj, so both have to be handed over by
// the user (multi-select in the import dialog / a multi-file drop). Texture files
// are turned into DATA URLs first: a blob: URL would die with the page and could
// never reach a peer, while a data URL rides toJSON/GLTF sync like any other
// texture this app applies.

/** does this .obj reference a material library at all? @param {string} text */
function hasMtlReference(text) {
	return /^\s*mtllib\s+\S+/m.test(String(text ?? ''));
}

/** @param {any[]|undefined} extras @param {string} extension */
function companionsOf(extras, extension) {
	return (extras ?? []).filter((/** @type {any} */ f) =>
		String(f?.name ?? '').toLowerCase().endsWith('.' + extension)
	);
}

/**
 * Wire a material library into an OBJLoader when the .mtl came along.
 *
 * Texture references are resolved BEFORE parsing, by rewriting the .mtl text:
 * a `map_*` naming a companion image gets that image's data URL inlined, and a
 * `map_*` naming a file the user did not bring is DROPPED. Deciding here rather
 * than inspecting the parsed textures matters twice over — TextureLoader fills
 * `texture.image` asynchronously (so a post-parse check cannot tell "not loaded
 * yet" from "will never load"), and a texture left pointing at a missing file
 * aborts the object's own GLTF replication with "No valid image data found".
 *
 * @param {any} loader @param {any} objFile @param {any[]|undefined} extras
 * @returns {Promise<{applied: boolean, dropped: number, maps: Map<string,string>}>}
 */
async function applyObjMaterials(loader, objFile, extras) {
	const none = { applied: false, dropped: 0, maps: new Map() };
	const mtls = companionsOf(extras, 'mtl');
	if (!mtls.length) return none;
	const base = String(objFile?.name ?? '').toLowerCase().replace(/\.obj$/, '');
	// prefer the .mtl named after the .obj, else the only one supplied
	const mtl =
		mtls.find((/** @type {any} */ f) => String(f.name).toLowerCase().replace(/\.mtl$/, '') === base) ??
		mtls[0];
	try {
		/** @type {Map<string, string>} bare filename -> data URL */
		const textures = new Map();
		for (const file of extras ?? []) {
			if (!/\.(png|jpe?g|webp|bmp|gif)$/i.test(String(file?.name ?? ''))) continue;
			try {
				textures.set(String(file.name).toLowerCase(), await downscaleImage(file, 1024));
			} catch {
				/* unreadable image — that material just keeps its colour */
			}
		}
		/** @type {Map<string, string>} material name -> data URL (for userData) */
		const maps = new Map();
		let dropped = 0;
		let current = '';
		const rewritten = String(await readAs(mtl, 'text'))
			.split(/\r?\n/)
			.map((line) => {
				const named = line.match(/^\s*newmtl\s+(.+?)\s*$/);
				if (named) {
					current = named[1];
					return line;
				}
				// every line MTLLoader loads a texture from (map_*, and the bump/normal/displacement forms)
				const map = line.match(/^(\s*(?:map_\w+|norm|bump|disp|refl)\s+)(.+?)\s*$/i);
				if (!map) return line;
				const tokens = map[2].split(/\s+/);
				const filename = String(tokens[tokens.length - 1]).split(/[\\/]/).pop()?.toLowerCase() ?? '';
				const dataUrl = textures.get(filename);
				if (!dataUrl) {
					dropped++;
					return null; // the image was not supplied — drop the reference
				}
				tokens[tokens.length - 1] = dataUrl;
				if (/^\s*map_kd/i.test(map[1]) && current) maps.set(current, dataUrl);
				return map[1] + tokens.join(' ');
			})
			.filter((line) => line !== null)
			.join('\n');
		const materials = new MTLLoader(embeddedOnlyManager('file', 'model')).parse(rewritten, '');
		materials.preload();
		loader.setMaterials(materials);
		return { applied: true, dropped, maps };
	} catch (error) {
		console.error('Could not read the .mtl material library', error);
		showToast('Could not read ' + (mtl?.name ?? '.mtl') + '. Importing the mesh without materials');
		return none;
	}
}

/**
 * Stamp each textured material's data URL where the Inspector thumbnail and the
 * texture-replication path look for it. Keyed by MATERIAL NAME from the .mtl, so
 * it does not depend on the texture having finished loading.
 * @param {any} root @param {Map<string,string>} maps material name -> data URL
 */
function stampImportedTextures(root, maps) {
	if (!maps.size) return;
	root.traverse((/** @type {any} */ object) => {
		const list = Array.isArray(object.material) ? object.material : [object.material];
		for (const material of list) {
			const dataUrl = material?.name ? maps.get(material.name) : null;
			if (dataUrl) material.userData = { ...(material.userData || {}), mapDataUrl: dataUrl };
		}
	});
}

/** @param {any} file @param {'text' | 'buffer'} mode */
function readAs(file, mode) {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result);
		reader.onerror = () => reject(reader.error);
		if (mode === 'text') reader.readAsText(file);
		else reader.readAsArrayBuffer(file);
	});
}

/** the model formats the import dialog and the viewport drop both accept */
export const MODEL_EXT = /\.(glb|gltf|obj|stl|fbx|vrm)$/i; // 57 M4: .vrm
/** 57 M2: does this tree carry a skeleton? (a rig must ride its original bytes) @param {any} root */
export function hasSkin(root) {
	let found = false;
	root?.traverse?.((/** @type {any} */ o) => {
		if (o.isSkinnedMesh) found = true;
	});
	return found;
}

/** files that are not models themselves but belong to one (17-D2) */
export const COMPANION_EXT = /\.(mtl|png|jpe?g|webp|bmp|gif)$/i;

/**
 * Import a user's whole file SELECTION: every model file is imported, and the
 * non-model files ride along as companions (an .obj needs its .mtl and that
 * .mtl's textures — none of them are inside the .obj). 17-D2.
 * @param {any} list FileList or array
 * @returns {{models: number, companions: number, skipped: string[]}}
 */
export function importModelFiles(list) {
	const files = [...(list ?? [])];
	const models = files.filter((file) => MODEL_EXT.test(file.name ?? ''));
	const companions = files.filter((file) => COMPANION_EXT.test(file.name ?? ''));
	// 102: Gaussian splats go through the Explorer's splat gate, then into the scene at the origin
	const splats = files.filter((file) => /\.(ply|spz|splat)$/i.test(file.name ?? ''));
	if (splats.length) import('./splat/splatImport.js').then((m) => m.importSplatFiles(splats, null));
	const skipped = files
		.filter((file) => !models.includes(file) && !companions.includes(file) && !splats.includes(file))
		.map((file) => file.name);
	models.forEach((file) =>
		importFile(file, file.name.replace(MODEL_EXT, ''), undefined, undefined, companions)
	);
	if (!models.length && !splats.length && companions.length)
		showToast('Select the model file too. A .mtl or texture cannot be imported on its own');
	if (skipped.length) showToast('Unsupported: ' + skipped.join(', '));
	return { models: models.length, companions: companions.length, skipped };
}

/**
 * Parse a model file into a tree WITHOUT touching the scene. 26-F split this out of
 * `importFile` so the budget can look at the model between the parse and the add —
 * the one moment its cost is exact and nothing has been paid for it yet — and so a
 * reversible reduction can re-read the ORIGINAL from the same file later.
 *
 * Resolves `{root, animated, notes}`: `animated` is set for a rig that must ride the
 * raw-bytes path (it carries the clips, the bytes and the parser kind), and `notes` are
 * the toasts that belong AFTER a successful add (an OBJ whose .mtl was not brought).
 * Throws on a file the loader cannot read.
 * @param {any} file @param {string} extension @param {any[]=} extras
 * @returns {Promise<{root: any, animated: {result: any, buffer: ArrayBuffer, kind: string} | null, notes: string[]}>}
 */
export async function parseModelFile(file, extension, extras) {
	/** @type {string[]} */
	const notes = [];
	if (extension === 'obj') {
		const text = await readAs(file, 'text');
		const loader = new OBJLoader();
		// 17-D2: an .obj carries no materials of its own — when the user brought
		// the .mtl along (multi-select in the import dialog, or a multi-file
		// drop), parse it and hand the material library to OBJLoader.
		const { applied, dropped, maps } = await applyObjMaterials(loader, file, extras);
		const object = loader.parse(text);
		// stamp BEFORE addImported — that call is what replicates the object
		stampImportedTextures(object, maps);
		if (!applied && hasMtlReference(text))
			notes.push('This .obj references a .mtl. Pick both files together to import its materials');
		else if (dropped)
			notes.push(dropped + ' texture(s) named by the .mtl were not included. Add the image files to see them');
		return { root: object, animated: null, notes };
	}
	if (extension === 'stl') {
		const stlBytes = await readAs(file, 'buffer');
		if (!checkStl(stlBytes, 'file', 'model')) throw refusal('model');
		const geometry = new STLLoader().parse(stlBytes);
		geometry.computeVertexNormals();
		const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0xcccccc }));
		return { root: mesh, animated: null, notes };
	}
	if (extension === 'fbx') {
		const buffer = await readAs(file, 'buffer');
		if (!checkFbx(buffer, 'file', 'model')) throw refusal('model');
		// 102-boot-diet-2: the FBX parser (~13 KB gz) loads with the first .fbx, not with every page
		const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
		const object = new FBXLoader(embeddedOnlyManager('file', 'model')).parse(buffer, '');
		// 17-D2: FBX clips used to be dropped on the floor (the loader parsed
		// them, nothing read them). Animated rigs now take the SAME raw-bytes
		// route as animated GLB — peers reparse the original file.
		// 57 M1/M2: a RIG with no clips rides the same route — the per-node sync cannot carry a skeleton,
		// and clip assets / applied clips are assigned to it later
		const animated = object.animations?.length > 0 || hasSkin(object)
			? { result: { scene: object, animations: object.animations ?? [] }, buffer, kind: 'fbx' }
			: null;
		return { root: object, animated, notes };
	}
	// glb/gltf (default) — draco/meshopt capable. 46: KTX2-aware and SCENE-SAFE — a KTX2 texture
	// arrives as an ordinary texture with its compressed twin (ktx2Twins.js), never as a
	// CompressedTexture the wire/undo/saves could not write.
	const buffer = await readAs(file, 'buffer');
	// 57 M4: a VRM (.vrm, or a .glb carrying the VRM extension) parses through three-vrm — a lazy
	// chunk — and rides the raw-bytes path as kind 'vrm', so every peer gets its springs + face
	if (extension === 'vrm' || glbIsVrm(buffer)) {
		const { parseVrmBytes } = await import('./vrm/vrmRuntime.js');
		const vrm = await parseVrmBytes(buffer);
		stampGltfPrimitives(vrm.gltf);
		return { root: vrm.root, animated: { result: { scene: vrm.root, animations: vrm.animations }, buffer, kind: 'vrm' }, notes };
	}
	const result = await parseGltfSceneSafe(buffer);
	stampGltfPrimitives(result); // 57 M6: a weight edit writes back into the right primitive
	// 102b-embed row 16: KHR_materials_variants -> userData.variants (the lazy chunk, only for a file that has it)
	if (result?.parser?.json?.extensions?.KHR_materials_variants) await (await import('$lib/materialVariants.js')).readGltfVariants(result);
	// animated rigs keep their own pipeline (raw-bytes sync) — unplaced. 57 M1/M2: so does a rig
	// without clips (a VRM, a Meshy / UniRig character): clips get assigned / applied to it later
	const animated = result.animations?.length > 0 || hasSkin(result.scene) ? { result, buffer, kind: 'gltf' } : null;
	return { root: result.scene, animated, notes };
}

/** The name an import takes when the caller gave none — what each branch used before.
 * @param {string} extension @param {string=} name */
function defaultImportName(extension, name) {
	if (name) return name;
	if (extension === 'obj') return 'OBJ';
	if (extension === 'stl') return 'STL';
	if (extension === 'fbx') return 'FBX';
	if (extension === 'vrm') return 'VRM';
	return undefined;
}

/** 48 F4: the "not this one" of the optimize check (a model under the thresholds) */
const SKIP_OPTIMIZE = Symbol('skip-optimize');
/**
 * 48 F4: does this import need the optimize check at all? A model under BOTH thresholds (Settings ▸ Import) is
 * placed as parsed — the optimizer chunk (importOptimize + the engine and its worker) is never fetched and the
 * file is never hashed — unless a Library asset carries an `always` override: only that can push a small model
 * through, and which file it is takes the hash, so then the full check runs. Pack pieces, LOD rows and
 * `noOptimize` never optimize either way.
 * @param {any} parsed @param {any} opts
 */
function optimizeCheckNeeded(parsed, opts) {
	if (opts?.packRef || opts?.lod || opts?.noOptimize) return false;
	// 57 M4: a VRM is never rewritten — the optimizer would drop its VRM extension (springs, face, licence)
	if (parsed.animated?.kind === 'vrm') return false;
	const root = parsed.animated ? parsed.animated.result?.scene : parsed.root;
	const cost = modelCost(root);
	if (!underImportThresholds({ triangles: cost.triangles, maxTextureSide: cost.maxTextureSize }, get(importSettings))) return true;
	return [...get(explorerItems), ...get(hiddenItems)].some((/** @type {any} */ it) => it?.importSettings?.mode === 'always');
}

/**
 * Import a 3d file into the scene. GLB/GLTF, OBJ (+ .mtl when its companion file
 * comes along), STL and FBX (animated ones ride the raw-bytes path since 17-D2).
 *
 * 26-F: parse, then ASK when the model would take this device past its budget
 * (`importGate.admitModel`), then place. Cancel leaves the scene untouched — nothing was
 * added, sent or recorded.
 * @param {any} file @param {string=} name @param {string=} ext - explicit extension when the blob has no name (Library)
 * @param {number[]=} position - world drop point (Explorer drag-out, 96)
 * @param {any[]=} extras - companion files picked/dropped alongside (.mtl + its textures)
 * @param {{reduce?: boolean | import('./importBudget').ReductionPlan, packRef?: import('./packRefs').PackRef | null, lod?: any, behavior?: any, quaternion?: number[] | null, scale?: number[] | null, stamp?: any, admit?: 'load', onSent?: (sent: Promise<boolean>) => void, onVerdict?: (verdict: any) => void, noOptimize?: boolean, provenance?: any}} [opts]
 *   `provenance` (57 M7): a {tool, model, source, licence} step recorded on the placed root
 *   56 C9 (the model import): `scale` and `stamp` (userData merged onto the root, e.g. provenance) are set
 *   BEFORE the add like `quaternion`; `admit: 'load'` skips the budget ASK and hands `onVerdict` the verdict.
 *   `onSent`: handed the promise of the add's send (addImported): it settles when the meshes are on the wire.
 *   `quaternion` (39): the placed root's rotation — a drag-to-place drop turned with R / the wheel
 *   or aligned to a surface. Set BEFORE the add, so the create entry and the wire carry it.
 *   `behavior` (33 P2): the pack item's functional spec — a door, a lid, a fan
 *   26-F: `reduce` imports REDUCED. 30c: `packRef` names the PACK ITEM this file is — the
 *   placed root then carries the reference (packRefs.js), so a save and the wire write it
 *   as a small stub. Ignored for an animated or a reduced import (neither IS the file).
 * @returns {Promise<string|null>} the placed root's uuid, or null when nothing was placed
 */
export async function importFile(file, name, ext, position, extras, opts = {}) {
	const extension = String(ext ?? file.name ?? '').toLowerCase().split('.').pop() ?? '';
	/** @type {any} */
	let parsed;
	try {
		parsed = await parseModelFile(file, extension, extras);
		dropModuleStamps(parsed?.root);
		dropModuleStamps(parsed?.animated?.result?.scene);
	} catch (error) {
		console.error('Error importing file:', error);
		showToast('Could not import ' + (name ?? file.name ?? 'file') + '. The file may be corrupt or an unsupported version');
		return null;
	}
	const label = defaultImportName(extension, name);
	// 46 P2: AUTO-OPTIMIZE above the import thresholds (Settings ▸ Import, or the asset's own
	// override): resized + KTX2-twinned textures and an LOD group, the original kept in the
	// Library. Before the budget gate, so the gate measures what will actually be placed.
	/** @type {any} */
	let optimized = null;
	try {
		if (!optimizeCheckNeeded(parsed, opts)) throw SKIP_OPTIMIZE;
		const { maybeOptimizeImport } = await import('./importOptimize.js');
		optimized = await maybeOptimizeImport(parsed, { file, extension, label: label ?? file?.name ?? 'Model', opts });
		if (optimized) parsed = optimized.parsed;
	} catch (error) {
		if (error !== SKIP_OPTIMIZE) console.error('Import optimize skipped:', error);
	}
	// 26-F phase 2: `opts.reduce` asks for the reduced import directly (true = aim at the
	// budget the verdict names, or an explicit plan). Phase 3 routes the dialog's own
	// Reduce answer here. An animated rig is never reduced — it replicates as its original
	// BYTES, and decimating the tree would leave peers reparsing the unreduced file.
	// 56 C9: `admit: 'load'` = a caller with nobody at a dialog (an agent's import) — the
	// budget verdict goes back to it as a WARNING instead of an ask
	if (opts.admit === 'load') {
		try {
			opts.onVerdict?.(verdictFor(parsed.root));
		} catch {
			/* the warning is a courtesy */
		}
	}
	const answer =
		opts.reduce && !parsed.animated
			? 'reduce'
			: opts.admit === 'load'
				? 'load'
				: await admitModel(parsed.root, {
					name: label ?? file?.name,
					// 26-F phase 3: ONE dialog — the reduction is a third way out of the same ask
					extraChoices: parsed.animated ? undefined : (verdict) => reduceChoice(verdict, parsed.root),
					note: parsed.animated ? ANIMATED_NOTE : undefined
				});
	if (answer === 'reduce' && !parsed.animated) {
		const plan = opts.reduce && typeof opts.reduce === 'object' ? opts.reduce : reductionPlan(verdictFor(parsed.root));
		return placeReduced(parsed, { file, extension, extras }, label ?? file?.name ?? 'Model', position, plan);
	}
	if (answer !== 'load') {
		disposeParsed(parsed.root);
		return null;
	}
	try {
		// 39: the drop's rotation rides the first sync (one undo step, one replicated add)
		if (Array.isArray(opts.quaternion) && opts.quaternion.length === 4) {
			parsed.root?.quaternion?.fromArray(opts.quaternion);
			parsed.animated?.result?.scene?.quaternion?.fromArray(opts.quaternion);
		}
		// 56 C9: an agent import's scale + provenance ride the FIRST sync too (one replicated add)
		for (const root of [parsed.root, parsed.animated?.result?.scene].filter(Boolean)) {
			if (Array.isArray(opts.scale) && opts.scale.length === 3) root.scale?.fromArray(opts.scale);
			if (opts.stamp && typeof opts.stamp === 'object') root.userData = { ...(root.userData ?? {}), ...opts.stamp };
		}
		// 30c: stamp the pack reference BEFORE addImported, which is what replicates it
		if (opts.packRef && !parsed.animated && typeof file?.arrayBuffer === 'function')
			stampPackRef(parsed.root, opts.packRef, await hashBytes(await file.arrayBuffer()));
		// 33 (contract P1): a pack item's `lods` place as the object's LOD GROUP — on the
		// root BEFORE it replicates, so the block rides the same object message / stub
		if (opts.lod) {
			const root = parsed.animated ? parsed.animated.result?.scene : parsed.root;
			if (root) root.userData = { ...(root.userData ?? {}), lod: opts.lod };
		}
		// 33 P2: a pack item's `behavior` (its row) wins over one in the file's own extras
		if (opts.behavior && parsed.animated) parsed.root.userData.behavior = opts.behavior;
		// 33-scenes: an ANIMATED pack piece (a door, a chest) cannot be a kit stub — the mixer
		// binds the parsed tree — but its bytes ARE the pack's file, so a save names that file
		// instead of carrying it (animatedImports `animRef`; the wire still sends the bytes)
		if (opts.packRef?.path && parsed.animated)
			parsed.root.userData.animRef = { pack: opts.packRef.pack, item: opts.packRef.item, path: opts.packRef.path };
		// 57 M7: a caller that knows where the file came from (the Asset Browser's avatars) says so
		if (opts.provenance) {
			const root = parsed.animated ? parsed.animated.result?.scene : parsed.root;
			if (root) addProvenance((root.userData = root.userData ?? {}), { ...opts.provenance, version: APP_VERSION });
		}
		if (parsed.animated)
			addAnimatedImport(parsed.animated.result, parsed.animated.buffer, label, parsed.animated.kind, position);
		else {
			// added first, told after: inside `opts.onSent?.(...)` the add itself is skipped when nobody asks
			const sent = addImported(parsed.root, label, position);
			opts.onSent?.(sent);
		}
		for (const note of parsed.notes) showToast(note);
		if (optimized) void import('./importOptimize.js').then((m) => m.announceOptimized(parsed.root.uuid, label ?? 'Model', optimized));
		return parsed.root.uuid;
	} catch (error) {
		console.error('Error importing file:', error);
		showToast('Could not import ' + (name ?? file.name ?? 'file') + '. The file may be corrupt or an unsupported version');
		return null;
	}
}

// ---- 26-F phase 2: a REDUCED import, and the way back ----------------------
//
// A reduction is a quality judgement made on the user's behalf, so it must be undoable
// within the session: the ORIGINAL file is retained (the File, not the parsed tree — a
// 2.4M-triangle scan is ~100MB of geometry in memory and ~70MB on disk) and Restore
// re-parses it. The swap is a delete + a create at the SAME uuid in ONE history batch, so
// it rides three existing channels and invents none: peers get the ordinary `delete` then
// the ordinary GLTF object sync, and Ctrl+Z puts the reduced version back.
//
// What travels and persists is simply the reduced geometry — it is ordinary geometry, so
// the wire, autosave and a .tpscene carry it with no new field. The one addition is
// `userData.reduced` on the root (additive; rides toJSON and GLTF extras like `__uuid`):
// what was reduced and by how much, so a peer or a reopened file can still say so.

/** Why an animated model is not offered a reduction — said in the dialog, because an
 * option that is silently missing reads as a bug. */
const ANIMATED_NOTE =
	'It is animated, so it cannot be reduced here: its rig reaches your peers as the original file.';

/**
 * The dialog's Reduce choice for this verdict, or none when nothing that asked can be
 * reduced (draw calls alone; a model of skinned meshes). The LABEL is the quality
 * judgement made visible before anyone commits to it: it names the number of triangles
 * and the texture size the reduction aims at, from the same planner that will do it.
 * @param {any} verdict @param {any} root @returns {{value: string, label: string}[]}
 */
export function reduceChoice(verdict, root) {
	if (!verdict?.reducible) return [];
	const plan = reductionPlan(verdict);
	/** @type {string[]} */
	const parts = [];
	if (plan.room != null || plan.meshCap != null) {
		const planned = plannedTriangles(root, plan);
		if (planned < verdict.incoming.triangles) parts.push('~' + shortCount(planned) + ' triangles');
	}
	if (plan.textureCap != null || plan.textureBudget != null) {
		const cap = textureCapFor(root, plan);
		if (cap) parts.push(cap + 'px textures');
	}
	return parts.length ? [{ value: 'reduce', label: 'Reduce to ' + parts.join(', ') }] : [];
}

/** The sentence a finished reduction reports. PURE given the report. @param {string} name
 * @param {import('./decimate').ReduceReport} report @param {boolean} stillOver */
export function reductionSummary(name, report, stillOver) {
	/** @type {string[]} */
	const bits = [];
	if (report.trianglesAfter < report.trianglesBefore) {
		const cut = Math.round((1 - report.trianglesAfter / Math.max(1, report.trianglesBefore)) * 100);
		bits.push(
			shortCount(report.trianglesBefore) + ' → ' + shortCount(report.trianglesAfter) + ' triangles (−' + cut + '%)' +
				// the error is a fraction of the mesh's size: say it as the most any point moved
				', no point moved more than ' + Math.max(0.01, Math.round(report.error * 10000) / 100) + '% of its size'
		);
	}
	if (report.texturesScaled)
		bits.push('textures ' + report.textureMaxBefore + 'px → ' + report.textureMaxAfter + 'px');
	if (report.skipped.length)
		bits.push(report.skipped.length + ' mesh' + (report.skipped.length === 1 ? '' : 'es') + ' left as ' + (report.skipped.length === 1 ? 'it was' : 'they were') + ' (' + report.skipped[0].why + ')');
	return (
		'Reduced "' + name + '": ' + (bits.join('; ') || 'nothing needed reducing') +
		(stillOver ? ', still above what this device is recommended to hold.' : '.')
	);
}

/**
 * Reduce a parsed model off the main thread, stamp what was done, place it, and retain
 * the original. Resolves the placed uuid, or null (nothing placed) when the reduction
 * failed — a failed reduction never falls back to importing the heavy original
 * unasked: the user chose the reduced model, and a surprise 2.4M triangles is exactly
 * what they chose to avoid.
 * @param {{root: any, notes: string[]}} parsed
 * @param {{file: any, extension: string, extras?: any[]}} source
 * @param {string} label @param {number[] | undefined} position
 * @param {import('./importBudget').ReductionPlan} plan
 * @returns {Promise<string|null>}
 */
async function placeReduced(parsed, source, label, position, plan) {
	/** @type {import('./decimate').ReduceReport} */
	let report;
	// the Worker's run is seconds on a scan: say it is happening, and that the window is
	// still yours meanwhile (that is the point of the Worker)
	const progressId = 'import-reduce-' + parsed.root.uuid;
	showInfoToast(progressId, 'Reducing "' + label + '"… you can keep working while it runs.', [], undefined, true);
	try {
		report = await reduceModel(parsed.root, plan);
	} catch (error) {
		dismissToastById(progressId);
		console.error('Could not reduce the model:', error);
		showToast('Could not reduce "' + label + '". Nothing was imported. Import it again and choose Load anyway to keep the original.');
		disposeParsed(parsed.root);
		return null;
	}
	dismissToastById(progressId);
	const root = parsed.root;
	const after = verdictFor(root);
	root.userData = {
		...(root.userData || {}),
		reduced: {
			trianglesBefore: report.trianglesBefore,
			trianglesAfter: report.trianglesAfter,
			verticesBefore: report.verticesBefore,
			verticesAfter: report.verticesAfter,
			texturesScaled: report.texturesScaled,
			textureMaxBefore: report.textureMaxBefore,
			textureMaxAfter: report.textureMaxAfter,
			// the largest shape error the simplifier introduced, as a fraction of the mesh's size
			error: Math.round(report.error * 10000) / 10000,
			at: Date.now()
		}
	};
	addImported(root, label, position);
	retainOriginal(root.uuid, { file: source.file, extension: source.extension, extras: source.extras, name: label });
	lastReduction.set({ uuid: root.uuid, name: label, report, stillOver: after.gate, asking: after.asking.map((r) => r.key) });
	// THE WAY BACK is offered in the same breath as the report — and it outlasts the toast:
	// the object's menu carries "Restore original model" for the rest of the session
	const uuid = root.uuid;
	showToast(reductionSummary(label, report, after.gate), [
		{ label: 'Restore original', action: () => void restoreOriginalImport(uuid) },
		{ label: 'Keep', action: () => {} }
	]);
	for (const note of parsed.notes) showToast(note);
	return uuid;
}

/** The last reduction this device made: what, by how much, whether it still does not
 * fit. LOCAL — phase 3's toast renders it, the suite reads it.
 * @type {import('svelte/store').Writable<any>} */
export const lastReduction = writable(null);

/** Bytes of geometry a tree holds — what an `importswap` entry keeps alive, stated in
 * the unit meshBudget's history byte budget reads (`positions.byteLength`), so fifty of
 * these cannot quietly outgrow HISTORY_BYTES. @param {any} root */
function treeBytes(root) {
	let bytes = 0;
	root?.traverse?.((/** @type {any} */ o) => {
		const g = o.geometry;
		if (!g) return;
		for (const key of Object.keys(g.attributes ?? {})) bytes += g.attributes[key]?.array?.byteLength ?? 0;
		bytes += g.index?.array?.byteLength ?? 0;
	});
	return bytes;
}

/**
 * Put `incoming` where `live` stands — same uuid, same pose, same name — and replicate it
 * as the ordinary `delete` then the ordinary GLTF object sync. The one code path for the
 * restore AND for its undo/redo.
 *
 * WHY NOT the create/delete history kinds: their undo re-broadcasts the object as a
 * toJSON element, whose geometry is PLAIN NUMBER ARRAYS — and binarypack overflows its
 * stack past ~40k numbers, which `broadcast` swallows (golden rule 6). MEASURED: a
 * 6,000-triangle reduced model re-added by undo stayed on this machine and the peer was
 * left with nothing at that uuid. The GLTF path packs the same geometry as raw bytes.
 * And a live-object entry has no 5MB snapshot ceiling, so a restore is ALWAYS undoable.
 * @param {any} live @param {any} incoming
 */
function swapImport(live, incoming) {
	const group = get(objectsGroup);
	group.updateWorldMatrix(true, false);
	live.updateWorldMatrix(true, false);
	// the pose it stands in NOW (moved since the import, or since the last swap), in
	// objectsGroup's frame — the swap lands at the root, where both peers can agree on it
	const local = new THREE.Matrix4().copy(group.matrixWorld).invert().multiply(live.matrixWorld);
	local.decompose(incoming.position, incoming.quaternion, incoming.scale);
	incoming.name = live.name;
	const wasSelected = get(selectedObject)?.uuid === live.uuid;
	if (controls?.object?.uuid === live.uuid) controls.detach();
	live.parent?.remove(live);
	peer?.send?.({ type: 'delete', uuid: live.uuid, peerId: peer.peer.id });
	group.add(incoming);
	pokeScene();
	if (wasSelected) {
		selectedObject.set(incoming);
		controls?.attach?.(incoming);
	}
	sendObjects(/** @type {any} */ (null), incoming);
}

/** The `importswap` history kind: `state.which` names the version that should be in
 * the scene. Registered HERE — nothing in history's own import subtree reaches this
 * module (checked by walking the static graph), which is the rule for any module whose
 * body registers a kind. @param {any} entry @param {any} state */
function applyImportSwap(entry, state) {
	const want = state?.which === 'original' ? entry.original : entry.reduced;
	const live = get(objectsGroup)?.getObjectByProperty('uuid', entry.uuid);
	if (!live || !want) {
		showToast('Cannot undo/redo: that model is no longer in the scene');
		return false;
	}
	if (live === want) return true;
	// whatever is live now is what the OTHER side of the entry must hold (a later edit
	// to it — a material, a move — belongs to that version)
	if (want === entry.original) entry.reduced = live;
	else entry.original = live;
	swapImport(live, want);
	return true;
}
registerHistoryKind('importswap', applyImportSwap);

/**
 * Put the ORIGINAL model back in place of its reduced import — same uuid, same place,
 * same name — as ONE undoable step that replicates through the ordinary delete + create.
 * 46: also "Keep original only" after an auto-optimized import (`strip` names the userData
 * stamps the original must not keep — the optimize report and the LOD group it added).
 * @param {string} uuid the reduced root
 * @param {{strip?: string[], label?: string}} [opts]
 * @returns {Promise<boolean>} whether it was restored
 */
export async function restoreOriginalImport(uuid, opts = {}) {
	const source = originalOf(uuid);
	if (!source) {
		showToast('The original file is no longer held. Import it again to use it.');
		return false;
	}
	/** @type {any} */
	let parsed;
	try {
		parsed = await parseModelFile(source.file, source.extension, source.extras);
	} catch (error) {
		console.error('Could not re-read the original:', error);
		showToast('Could not re-read the original of "' + source.name + '".');
		return false;
	}
	const strip = opts.strip ?? ['reduced'];
	const ok = swapInFresh(uuid, parsed.animated ? null : parsed.root, strip, opts.label ?? 'Restore original model');
	if (!ok) return false;
	for (const note of parsed.notes) showToast(note);
	showToast(
		opts.label
			? 'Placed the original "' + source.name + '". Ctrl+Z to go back'
			: 'Restored the original "' + source.name + '". Ctrl+Z to go back to the reduced one'
	);
	return true;
}

/**
 * Swap `fresh` in where `uuid` stands (identity kept: the root's uuid, and every child's when the
 * tree has the same shape), recording ONE `importswap` entry. False when there is nothing to swap.
 * @param {string} uuid @param {any} fresh @param {string[]} strip userData keys the old root drops
 * @param {string} label
 */
function swapInFresh(uuid, fresh, strip, label) {
	const current = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	if (!current) {
		showToast('That model is no longer in the scene.');
		return false;
	}
	if (!fresh) {
		showToast('An animated model cannot be swapped in place. Import it again instead.');
		return false;
	}
	// IDENTITY: the root keeps its uuid (flows, notes, joints and selection are keyed by
	// it), and so does every child when the tree still has the shape it was imported with
	// — a reduction never changes the tree, so only a user's own edit can make them differ
	/** @type {any[]} */
	const was = [];
	/** @type {any[]} */
	const now = [];
	current.traverse((/** @type {any} */ o) => was.push(o));
	fresh.traverse((/** @type {any} */ o) => now.push(o));
	if (was.length === now.length) now.forEach((o, i) => (o.uuid = was[i].uuid));
	else fresh.uuid = current.uuid;
	/** @type {any} */
	const keep = { ...(current.userData ?? {}) };
	for (const key of strip) delete keep[key];
	fresh.userData = { ...(fresh.userData || {}), ...keep };
	swapImport(current, fresh);
	recordEntry({
		kind: 'importswap',
		label,
		uuid,
		reduced: current,
		original: fresh,
		before: { which: 'reduced', positions: { byteLength: treeBytes(current) } },
		after: { which: 'original', positions: { byteLength: treeBytes(fresh) } }
	});
	return true;
}

/**
 * 46 P2 REIMPORT: re-read `file` (an asset's ORIGINAL), run the import optimizer under the asset's
 * current settings, and swap the result in where `uuid` stands (one undo step). Resolves
 * `{optimized}` (the optimizer's result, or null when the settings say leave it) or null when
 * nothing was swapped.
 * @param {string} uuid @param {File} file @param {string} extension @param {string} name
 */
export async function replaceImportFrom(uuid, file, extension, name) {
	/** @type {any} */
	let parsed;
	try {
		parsed = await parseModelFile(file, extension, []);
	} catch (error) {
		console.error('Reimport: could not read the original:', error);
		showToast('Could not re-read the original of "' + name + '".');
		return null;
	}
	const { maybeOptimizeImport } = await import('./importOptimize.js');
	const optimized = await maybeOptimizeImport(parsed, { file, extension, label: name });
	if (optimized) parsed = optimized.parsed;
	const fresh = parsed.animated ? null : parsed.root;
	if (!fresh) {
		disposeParsed(parsed.root);
		showToast('"' + name + '" is animated: reimport it by placing it again.');
		return null;
	}
	const ok = swapInFresh(uuid, fresh, ['optimized', 'lod', 'reduced'], 'Reimport "' + name + '"');
	if (!ok) {
		disposeParsed(fresh);
		return null;
	}
	return { optimized };
}

/** Free a parsed tree that never reached the scene (a cancelled import). Geometry and
 * textures only — nothing else holds them yet. @param {any} root */
function disposeParsed(root) {
	root?.traverse?.((/** @type {any} */ o) => {
		o.geometry?.dispose?.();
		const list = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
		for (const material of list) {
			for (const key of Object.keys(material)) if (material[key]?.isTexture) material[key].dispose();
			material.dispose?.();
		}
	});
}

/**
 * 21-G8 fork 12: a loose .tpscene OPENED from disk is the current scene but not part
 * of the project — mark it UNSAVED and, on the FIRST real edit, offer to save it in.
 * Everything is a dynamic import on purpose: fileHandler already sits in the
 * history-import family (it imports history), and a static levels edge would pull
 * sessions into this module's static graph for a path only a file dialog reaches.
 *
 * R22 round 14 — AND THE NAME TRAVELS BARE, which is a decision and not an omission. The
 * Sessions manager's twin (`markOpenedFromSessions`) appends " (from Sessions)" because
 * the only name it has is a SNAPSHOT SLOT's label and there is no provenance field beside
 * the identity chip. A .tpscene — off disk, or out of a mounted project — carries the
 * scene's OWN name, and `currentLevel.name` is the manifest key `armSaveIntoProject` then
 * saves under: decorating it would file the scene into the project as
 * "Arena (from Yard)". A real name that saves correctly beats a hint about where the
 * bytes were read from, which the Explorer is already showing.
 * @param {any} payload the session payload that just applied
 */
async function markOpenedUnsaved(payload) {
	const { currentLevel, sceneSignature, armSaveIntoProject, payloadNeedsLiveSignature, liveSceneSignature } = await import('./levels');
	const name = String(payload?.name ?? '').trim() || 'Opened scene';
	// 80a migration: an old file holding drafts is compared as a file sees the scene (drafts out)
	const signature = payloadNeedsLiveSignature(payload) ? liveSceneSignature(name) : sceneSignature(payload);
	// strict "My files in a scene": a file opened from disk is marked, with the files it brought the bytes for
	const { noteOpenedFile } = await import('./sceneRefTrust');
	currentLevel.set({ hash: '', name, unsaved: true, signature, fromFile: noteOpenedFile() });
	// loose-scenes fix: the offer itself lives in levels.js now, because travel to a
	// scene file the project does not name reaches the identical state and the two
	// copies of this prompt would drift
	await armSaveIntoProject(name);
}

/**
 * R22 round 14 — OPEN A PARSED .tpscene PAYLOAD AS A LOOSE SCENE: apply it, and if the
 * apply HAPPENED, mark the identity unsaved. This is the flow the `.tpscene` branch of
 * `load()` has always run inline; it is exported because a second caller arrived that has
 * to run the same one — a scene inside a MOUNTED project, whose bytes sit in another
 * project's saved record rather than on a disk the file dialog can reach ("why cannot
 * open a scene from mounted project?").
 *
 * The two callers differ ONLY in where the payload came from — `importSessionZip` for a
 * file the user picked out of a dialog, `readSessionZip` for a volume's bytes — and
 * everything after that is identical, which is exactly why it may not be copied: whether
 * the load applied or became a proposal, and whether the scene is then named on screen,
 * have to stay one decision.
 * @param {any} payload a session payload (`readSessionZip` / `importSessionZip`)
 * @returns {Promise<boolean>} did the load APPLY now (false = it became a peer proposal)
 */
export async function openScenePayload(payload) {
	if (!payload) return false;
	const { requestLoadPayload } = await import('./sessions');
	const applied = await requestLoadPayload(payload);
	// the unsaved marker only makes sense for a load that HAPPENED — with peers the load
	// is a proposal, and marking a scene we may never load would lie
	if (applied) await markOpenedUnsaved(payload);
	return applied;
}

/** `openScenePayload` for a file a person opened: a failure is said, never an empty scene without a word.
 * @param {any} payload @param {string} name the file's name */
export async function openSceneOrSay(payload, name) {
	try {
		return await openScenePayload(payload);
	} catch (error) {
		console.error('Error loading scene:', error);
		const { stoppedOpeningText } = await import('./sessionSize.js');
		showToast(stoppedOpeningText(name, error));
		return false;
	}
}

export async function load(file) {
try {
	// B3: .tpscene bundles restore assets + packs, then apply the session (the
	// request path confirms/proposes like the Sessions manager Load). 21-G8
	// fork 12: a .tpscene OPENED here becomes the CURRENT scene, UNSAVED — it is a
	// loose file, not a member of the project, until the user saves it in.
	if (file.name?.toLowerCase().endsWith('.tpscene')) {
		const { importSessionZip } = await import('./sessions');
		/** @type {any} */
		let payload;
		try {
			payload = await importSessionZip(await file.arrayBuffer());
		} catch (error) {
			// a refused or unreadable file used to end in the console only
			console.error('Error loading scene:', error);
			const { cannotOpenText } = await import('./sessionSize.js');
			showToast(cannotOpenText(file.name, error));
			return;
		}
		if (!payload) return; // V4: user declined a newer-format confirm — silent
		await openSceneOrSay(payload, file.name);
		return;
	}
	// 21-G8 fork 12: a .tp through the Sidebar's Load is OPEN — it REPLACES the
	// project (warned inside openProject: library + folders + manifest swap; merging
	// without opening is the Explorer's IMPORT, importProjectAsFolder). It still
	// loads NOTHING into the scene: the user travels when they are ready.
	// ('.tpscene'.endsWith('.tp') is false, so the order of these two branches is a
	// readability choice, not a dependency.)
	if (file.name?.toLowerCase().endsWith('.tp')) {
		const { openProject } = await import('./projectFile');
		await openProject(await file.arrayBuffer());
		return;
	}
	const reader = new FileReader();
	reader.readAsText(file);
	await new Promise((resolve, reject) => {
		reader.onload = () => resolve(reader.result);
		reader.onerror = () => reject(reader.error);
	});
	const json = JSON.parse(reader.result);
	if (!checkGltf(json, 'file', 'model', { uris: false })) throw refusal('model');
	const loader = readHiddenNodes(new GLTFLoader(embeddedOnlyManager('file', 'model')));
	const result = await new Promise((resolve, reject) => {
		loader.parse(
			json,
			'',
			(gltf) => resolve(gltf),
			(error) => reject(error)
		);
	});
	// a file exported by an older build while a mesh-edit session was open carries
	// the edit wireframe as a real object — drop it before it is added AND
	// broadcast below (editOverlays.js)
	stripEditOverlays(result.scene);

    if (file.name.split('.').pop() == 'gltf') {
    let uuids = []
    result.scene.children.forEach(object => {
      let mesh = object.clone()
      uuids.push(mesh.uuid)
      console.log(object.name)
      sceneObjects.add(mesh)
    });
    //Trigger reactivity for UI list of objects
    pokeScene();
    //Send object to peers
    peer.send({type: 'object', element: json, uuids: uuids})
    } else if (file.name.split('.').pop() == 'json') {
	//AuxScene is default name for GLTFExporter
	const childs = result.scene.getObjectByName('AuxScene').children[0].children;

	// adding objectArray as mid transition
	// otherwise the child becomes undefined after third iteration, causing an error
	let objectsArray = []; //initialize object array
	childs.forEach((child) => {
		objectsArray.push(child);
	});
	objectsArray.forEach((child) => {
		sceneObjects.add(child);
        //Send object to peers
        peer.send({type: 'object', element: objectToJSON(child)})
	});
	//Trigger reactivity for UI list of objects
	pokeScene();
	// Free memory by emptying the array
	objectsArray.length = 0;
	console.log('Scene load complete');
	return result;
}
} catch (error) {
    console.error('Error loading scene:', error);
}
}
