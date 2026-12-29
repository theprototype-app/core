// The session library's format half (FORM-08): the saved-sessions store and its meta list, the
// thumbnail, building a payload from the scene (whole, selection, empty), saving, reading, renaming
// and deleting a stored session, the file's format check and the module requirements a load asks
// about. A leaf of the four: it imports none of them. `sessions.js` re-exports its public names.

import { parseCheckedObject } from './loadGuard.js';
import { sessionTooLarge, TOO_LARGE_TOAST } from './sessionSize.js'; // 141.2: the size gate, a leaf
import { sharePictures } from './sharedPictures.js'; // a leaf
import { openPayload } from './format/open.js'; // 2.0: the one door a payload comes in through
import { SESSION_FORMAT, SESSION_FORMAT_MINOR } from './format/upgrades.js';
import * as THREE from 'three';
import { renderOffscreen } from './render/offscreen.js';
import './threeFixes.js'; // 36-fb-water F14: transmissive materials survive a JSON trip (the export runtime loads scenes here too)
import { writable, get } from 'svelte/store';
import { objectsGroup, globalCamera, globalScene, globalRenderer, orbitControls } from '../stores/sceneStore';
import { SCENE_GRAPH } from '../stores/flowStore';
import { serializeGraphs } from './flowGraphs';
import { writeSceneFields } from './format/sceneFields.js';
import { captureSceneFields, holdsAnyWork } from './sceneCapture.js';
import { usedNodeLibrary } from './nodes/library/libraryState.js'; // LIB-01
import { stampNodeVersions } from './nodes/index.js'; // 2.0-n3c: per-node `v`
import { serializeNode, serializeEdge } from './nodesHandler';
import { parkAnimatedAtBase } from './flowRuntime';
import { parkForSave } from './parkHooks.js'; // a leaf
import { withCleanView } from './cleanView'; // 50-window (C2): thumbnails without the editor's scaffolding
import { mainContextReleased, pictureOwed } from './render/view.js'; // a leaf
import { isPristinePackRef, stubElementOf } from './packRefs';
// B7: a spawner's copies exist only while the world runs — never in a scene file
import { isTransient, transientObjects } from './transientObjects';
import { exportView } from './exportView.js';
import { animatedImportUuids, animatedImportsSnapshot } from './animatedImports';
import { animationsSnapshot } from './animationPreview';
import { shaderGraphsSnapshot } from './shaderGraph';
import { showToast, showInfoToast, dismissToastById, modulesOpen, chatHistory } from '../stores/appStore';
import { annotationsSnapshot } from './autosave';
import { markKeptPrivate, withoutKeptPrivate } from './privateHold.js'; // a leaf
import { jointsSnapshot } from './joints';
import { NEW_SCENE_PHYSICS } from './scenePhysics';
import { classifyRequirements } from './moduleRequirements';
import { disabledModules } from './moduleSDK';
import { ensureGameModules } from './gameModules';
import { idbGet, idbPut, idbDelete, idbKeys } from './idb';
import { showConfirm, showChoice } from './confirmDialog';
// fix-play-link: the modules ask on a player page (/play, /p/<id>, the play origin) — leaves
import { planPlayerAsk, rememberLoadAnyway } from './play/moduleAsk.js';
import { playEntry } from './play/playEntry.js';
import { onPlayOrigin } from './playOrigin.js';
import { APP_VERSION } from './version.js';
import { localThumb } from './loadGuardCore.js';
import { objectToJSON } from './slotGroups.js'; // 105: one serializer for slot groups

const KEY = 'session:';

/** meta list for the manager: [{id, name, createdAt, count, thumbnail}] */
export const sessions = writable(/** @type {any[]} */ ([]));

/** Small offscreen render of the whole scene group @param {any} group */
/**
 * R22 round 11 — THE PICTURE COMES FROM THE VIEWPORT FIRST.
 *
 * The report was that saved entries showed the generic archive icon. MEASURED on this
 * branch, the offscreen path below works: a scene holding one box produced a 1567-byte
 * webp through the real UI, for both the scene save and the project save. So the
 * mechanism is not broken — which means the reported nulls came from one of the two ways
 * it can legitimately return null, and only one of those is acceptable:
 *
 *   · an EMPTY scene has nothing to picture, and a null there is honest;
 *   · anything the offscreen ritual can THROW on is not. It builds a SECOND WebGL context
 *     (browsers cap those), and it round-trips the whole scene through
 *     `ObjectLoader().parse(group.toJSON())` — which cannot rebuild every geometry a real
 *     scene contains (a WireframeGeometry is the documented one). Either failure is caught
 *     and turns into a silent null, and a silent null is exactly what "it shows the
 *     archive icon" looks like.
 *
 * So the primary path is now the one the cloud plugin's room thumbnails already use and
 * that has no second context and no serialization at all: render a fresh frame on the
 * LIVE renderer and read its canvas. It cannot throw on a geometry, it costs no context,
 * and it shows the scene the way the author is looking at it. The offscreen render stays
 * as the FALLBACK, for the one case the live path cannot serve (VR, where the canvas
 * belongs to the headset).
 *
 * A fresh render is what makes this work without `preserveDrawingBuffer`: the drawing
 * buffer is cleared after compositing, so it has to be read in the same tick it is drawn.
 * While the Cinematic view is on this renderer has no graphics context and would draw nothing: null here, and
 * the picture comes from render/cover.js (`viewThumb`, `addPicture` below).
 * @param {number} maxW @returns {string|null} a dataURL, or null
 */
export function viewportThumbnail(maxW = 256) {
	/** @type {any} */
	const renderer = get(globalRenderer);
	const scene = get(globalScene);
	const camera = get(globalCamera);
	if (!renderer || !scene || !camera || renderer.xr?.isPresenting || mainContextReleased()) return null;
	try {
		// 50-window (C2): the scene, not the editor — no gizmo, grid or helpers in the picture
		// (60 Q5: reference images sit on the helper layer, which withCleanView switches off)
		withCleanView(scene, camera, () => renderer.render(scene, camera));
		const source = renderer.domElement;
		const sw = source.width || maxW;
		const scale = Math.min(1, maxW / sw);
		const w = Math.max(1, Math.round(sw * scale));
		const h = Math.max(1, Math.round((source.height || maxW) * scale));
		const canvas = document.createElement('canvas');
		canvas.width = w;
		canvas.height = h;
		const ctx = canvas.getContext('2d');
		if (!ctx) return null;
		ctx.drawImage(source, 0, 0, w, h);
		return canvas.toDataURL('image/webp', 0.7);
	} catch (error) {
		console.log('viewport thumbnail failed', error);
		return null;
	}
}

/** The saved entry's picture. @param {any} group @returns {string|null} */
function renderSceneThumbnail(group) {
	try {
		if (!group || group.children.length === 0) return null;
		// the live viewport first — see viewportThumbnail for why
		const live = viewportThumbnail();
		if (live) return live;
		if (mainContextReleased()) return null; // `addPicture`
		const scene = new THREE.Scene();
		scene.background = new THREE.Color('#232a33');
		scene.add(new THREE.HemisphereLight(0xffffff, 0x444466, 2.2));
		const clone = parseCheckedObject(objectToJSON(group), 'device', 'thumbnail');
		scene.add(clone);
		const box = new THREE.Box3().setFromObject(clone);
		if (!isFinite(box.min.x)) return null;
		const size = Math.max(box.getSize(new THREE.Vector3()).length(), 1);
		const center = box.getCenter(new THREE.Vector3());
		const camera = new THREE.PerspectiveCamera(40, 256 / 160, size / 100, size * 10);
		camera.position.copy(center).add(new THREE.Vector3(size * 0.65, size * 0.5, size * 0.85));
		camera.lookAt(center);
		// 101 F3: the shared off-screen renderer — one WebGL context for every thumbnail, made on
		// first use and released after idle (Chromium caps live contexts at 16)
		return renderOffscreen(256, 160, (renderer) => {
			renderer.render(scene, camera);
			return renderer.domElement.toDataURL('image/webp', 0.7);
		}, { release: scene });
	} catch (error) {
		console.log('session thumbnail failed', error);
		return null;
	}
}

/** the longest a save waits for its picture */
const COVER_MS = 1500;

/**
 * The picture of a save built while the Cinematic view was on. Called where a payload is written. A save never waits long for
 * its picture (the file that makes it included), and never fails on it: without one by then it is written without one.
 * @param {any} payload
 * @param {{ small?: boolean }} [o] `small`: an automatic checkpoint's picture, drawn at its own size (a shorter stop)
 */
export async function addPicture(payload, { small = false } = {}) {
	const mark = payload && pictureOwed.get(payload);
	if (!mark) return;
	pictureOwed.delete(payload);
	const { objects, local } = mark;
	let open = true;
	// asked when it is drawn: one that comes too late, or none of the saved objects left (another scene) = no picture
	const still = () => {
		const now = get(objectsGroup)?.children ?? [];
		return open && objects.some((/** @type {any} */ o) => now.includes(o));
	};
	/** @type {any} */
	let timer;
	const late = new Promise((r) => (timer = setTimeout(() => r(null), COVER_MS)));
	try {
		// the file first, the picture after: a picture that fails inside the import's own chain reads as a lost code file
		// (vite:preloadError), and the page reloaded itself
		const picture = (async () => {
			const { viewThumb } = await import('./render/cover.js');
			return viewThumb(256, still, small, local); // a file's picture is drawn without the drafts, as the file was built
		})();
		payload.thumbnail = await Promise.race([picture, late]);
	} catch (error) {
		console.log('saved without a picture:', error);
	} finally {
		open = false;
		clearTimeout(timer);
	}
}

/**
 * R22 round 9: HOW BIG IS THIS ENTRY. Two halves measured differently because they are
 * stored differently — the library's files are real Blobs (idb structured-clones them, so
 * `.size` is the truth; read back through `readPayload`, so a Safari Private Browsing copy is one too) while everything else is JSON, whose size has to be encoded to be
 * known. Reported as one number, because the user is asking about disk and not about our
 * storage layout.
 *
 * An ESTIMATE, and labelled as one in the UI: idb's own overhead is not observable from
 * here. It is measured per payload at load, which is affordable because `loadSessions`
 * already reads every payload in full.
 * @param {any} payload @returns {number}
 */
function payloadBytes(payload) {
	let bytes = 0;
	try {
		const { library, ...rest } = payload ?? {};
		for (const row of [...(library?.items ?? []), ...(library?.versions ?? [])]) bytes += Number(row?.blob?.size) || 0;
		bytes += new TextEncoder().encode(JSON.stringify(rest)).length;
	} catch {}
	return bytes;
}

/**
 * Is there anything on screen that somebody made? Every place that asks before it replaces, skips or copies the scene
 * asks this one: objects are only the usual half, a menu, a graph, notes or a panel is work with no object beside it.
 * Cheap: with objects it stops at the first one, without them there is little to capture.
 * @returns {boolean}
 */
export function sceneHasWork() {
	const group = /** @type {any} */ (get(objectsGroup));
	if (group?.children?.length) return true;
	return holdsAnyWork(captureSceneFields('scene', group, { annotations: annotationsSnapshot() }));
}

/** @param {any} payload */
function metaOf(payload) {
	return {
		id: payload.id,
		name: payload.name,
		createdAt: payload.createdAt,
		count: payload.count,
		thumbnail: localThumb(payload.thumbnail),
		// R22 round 9: the PROJECT/SCENE distinction is not a new field to store — a project
		// entry is one that carries a library, which is exactly what `saveSessionWithLibrary`
		// adds. Derived, so every session ever saved answers correctly with no migration.
		hasLibrary: !!payload.library,
		libraryCount: payload.library?.items?.length ?? 0,
		bytes: payloadBytes(payload)
	};
}

/** a project-sync record, stored under the same prefix as the saves @param {string} key */
export const isSyncRecordKey = (key) => key === 'session:synckeys' || key.startsWith('session:sync:');

export async function loadSessions() {
	try {
		const keys = await idbKeys();
		const list = [];
		// `session:sync…` is the record of copied projects (sessionProjectSync.js), never a save
		for (const key of keys.filter((/** @type {any} */ k) => String(k).startsWith(KEY) && !isSyncRecordKey(String(k)))) {
			// the list reads a row's name, date and stored size only: the record as stored, not opened
			// one record that cannot be read costs its own row, never the list: an empty list calls every save unreadable
			try {
				const payload = await readStored(String(key));
				if (payload) list.push(metaOf(payload));
			} catch (error) {
				console.warn('A saved session could not be read:', key, error);
			}
		}
		list.sort((a, b) => b.createdAt - a.createdAt);
		sessions.set(list);
	} catch {
		sessions.set([]);
	}
}

/** Build a session payload from the current scene
 * @param {string} name
 * @param {{thumbnail?: boolean, refsOnly?: boolean, fullModels?: boolean}} [opts] 37 R25: `thumbnail: false` for an in-memory snapshot
 *   nobody will see (the Undo after Clear scene) — the picture is a fresh render */
export function buildSessionPayload(name, opts = {}) {
	const group = get(objectsGroup);
	// sessions store animation BASE poses, not the current swing (88);
	// toJSON + thumbnail read the graph synchronously
	const restore = parkAnimatedAtBase();
	const unstart = parkForSave(); // and, while physics runs, the places things started from
	const animatedUuids = animatedImportUuids(group);
	try {
		// FORM-09: written THROUGH the field table (format/sceneFields.js): its key order, an unset
		// optional field left out (so a plain scene's file does not grow), and a key without a row
		// there refused. The side fields are the ONE capture autosave shares (sceneCapture.js).
		const payload = writeSceneFields('scene', {
			id: crypto.randomUUID(),
			name: name || 'Session ' + new Date().toLocaleString(),
			createdAt: Date.now(),
			// V4: format gates loading (a NEWER int asks before importing);
			// appVersion is display-only provenance
			format: SESSION_FORMAT,
			formatMinor: SESSION_FORMAT_MINOR,
			appVersion: APP_VERSION,
			count: (group?.children ?? []).filter((/** @type {any} */ child) => !isTransient(child)).length,
			thumbnail: opts.thumbnail === false ? null : renderSceneThumbnail(group),
			// animated imports are saved as their ORIGINAL bytes (the `animated` field) instead:
			// toJSON carries no AnimationClip and mangles rigs, so a saved scene
			// used to come back with dead, static models
			// B7: and a TRANSIENT object is not saved at all: it exists only while the
			// simulation runs, so saving mid-run would bake a spawner's crates into the
			// scene file as permanent content
			// (one inside a group is left out of that group: the view is the scene itself when there is none)
			objects: (exportView(group, { skip: transientObjects(group) })?.children ?? [])
				.filter((/** @type {any} */ child) => !animatedUuids.includes(child.uuid))
				// 30c: a pristine KIT PIECE is written as a stub its pack refills (packRefs.js
				// has the measurement: one wall is 7.9 MB as toJSON)
				.map((/** @type {any} */ child) => (isPristinePackRef(child) ? stubElementOf(child) : objectToJSON(child))),
			...captureSceneFields('scene', group, {
				refsOnly: opts.refsOnly,
				fullModels: opts.fullModels,
				annotations: annotationsSnapshot(),
				camera: get(globalCamera),
				controls: get(orbitControls)
			})
		});
		if (opts.thumbnail !== false && mainContextReleased() && group?.children.length) pictureOwed.set(payload, { objects: [...group.children], local: true });
		return payload;
	} finally {
		unstart();
		restore();
	}
}

/**
 * R22 round 11 — A .tpscene OF A SELECTION, not of the world.
 *
 * The user picked the formats themselves: "prefab (.glb), prefab (.tpscene) — tooltip
 * when hovering that it includes animations/object-graph-nodes/shaders/etc". This is what
 * makes that sentence true, and it is a DIFFERENT ACT from buildSessionPayload rather
 * than an option on it. Two reasons to keep them apart: buildSessionPayload is on the
 * hot path that decides "has this scene changed" (sceneSignature, round 11 phase 1) and
 * an `only` flag there is one branch away from a wrong verdict; and what a selection
 * MEANS is different — a subtree, not a world.
 *
 * SO WHAT TRAVELS: the objects, their authored clips, their object flow graphs, their
 * shader graphs, and the joints whose BOTH ends are in the set. What does not: the
 * environment, the look, the gravity, the music, the HUD and the game shell. Those are
 * facts about a world, and a prefab dropped into somebody else's scene has no business
 * changing their sky. The menu's tooltip says both halves out loud.
 *
 * Every snapshot already takes a `pruneMissing` predicate for exactly this shape of
 * question, so the filtering is theirs and not a second copy here.
 * @param {string} name @param {string[]} uuids top-level objects
 * @returns {any} a payload readSessionZip/importObjects understand
 */
export function buildSelectionPayload(name, uuids) {
	const group = get(objectsGroup);
	const roots = (uuids ?? []).filter(Boolean);
	/** every uuid in the selected SUBTREES — a document may be keyed by a child */
	const inSet = new Set();
	for (const uuid of roots) {
		const object = group?.getObjectByProperty('uuid', uuid);
		object?.traverse?.((/** @type {any} */ node) => inSet.add(node.uuid));
	}
	const missing = (/** @type {string} */ id) => !inSet.has(id);
	/** @type {any} */
	let selGraphs; // 2.0-n3c
	const restore = parkAnimatedAtBase();
	const animatedUuids = animatedImportUuids(group);
	try {
		const objects = roots
			.map((uuid) => group?.getObjectByProperty('uuid', uuid))
			.filter((/** @type {any} */ object) => object && !animatedUuids.includes(object.uuid) && !isTransient(object))
			.map((/** @type {any} */ object) => (isPristinePackRef(object) ? stubElementOf(object) : objectToJSON(exportView(object, { skip: transientObjects(object) }))));
		const clips = animationsSnapshot();
		/** @type {any} */
		const animations = {};
		for (const [uuid, set] of Object.entries(clips ?? {})) if (inSet.has(uuid)) animations[uuid] = set;
		return {
			id: crypto.randomUUID(),
			name: name || 'Selection',
			createdAt: Date.now(),
			format: SESSION_FORMAT,
			formatMinor: SESSION_FORMAT_MINOR,			appVersion: APP_VERSION,
			count: objects.length,
			thumbnail: null,
			objects,
			// a rigged import replicates as its ORIGINAL bytes, so it rides the same way here
			animated: animatedImportsSnapshot(group).filter((/** @type {any} */ record) => inSet.has(record.uuid)),
			animations,
			// THE SCENE GRAPH IS NOT PART OF A SELECTION, and `pruneMissing` cannot say so:
			// it asks "is this graph's OBJECT still here", and the scene graph has no object,
			// so it survives every predicate. Measured while building the counterfactual —
			// the payload came out holding `{scene, <the box>}`, which would have travelled
			// the author's whole scene logic inside a prefab.
			graphs: (selGraphs = stampNodeVersions(Object.fromEntries(
				Object.entries(serializeGraphs(serializeNode, serializeEdge, { pruneMissing: missing })).filter(
					([key]) => key !== SCENE_GRAPH
				)
			))),
			...usedNodeLibrary(selGraphs),
			shaderGraphs: shaderGraphsSnapshot({ pruneMissing: missing }),
			annotations: annotationsSnapshot().filter((/** @type {any} */ note) => inSet.has(note.objectUuid)),
			// a joint with one end outside the set would arrive attached to nothing
			joints: jointsSnapshot().filter((/** @type {any} */ joint) => inSet.has(joint.a) && inSet.has(joint.b)),
			post: null,
			hud: null,
			game: null,
			camera: null
		};
	} finally {
		restore();
	}
}

/**
 * 21-F4: a payload with NOTHING in it — what "New scene…" saves as a fresh level asset.
 * The same shape buildSessionPayload writes, minus every capture: an empty level must not
 * inherit whatever scene happens to be open when it is created.
 * @param {string} name
 */
export function emptySessionPayload(name) {
	return writeSceneFields('scene', {
		id: crypto.randomUUID(),
		name: name || 'New level',
		createdAt: Date.now(),
		format: SESSION_FORMAT,
		formatMinor: SESSION_FORMAT_MINOR,
		appVersion: APP_VERSION,
		count: 0,
		thumbnail: null,
		objects: [],
		animated: [],
		animations: {},
		graphs: {},
		shaderGraphs: {},
		annotations: [],
		joints: [],
		post: null,
		hud: null,
		game: null,
		sequences: null,
		camera: null,
		// walker-feet-above-ground: a new scene walks with the default walker (an older file without it keeps the pin)
		physics: { play: { ...NEW_SCENE_PHYSICS.play } }
	});
}

/** Persist a payload as a slot @param {any} payload */
/** @param {any} payload @param {{listOnly?: boolean}} [opts] fix-batch-4 B1: `listOnly` adds this one row
 * to the Sessions list instead of re-reading every saved session (see the backup in applySessionNow) */
export async function persistSession(payload, opts = {}) {
	await addPicture(payload);
	// 37 R15: a SAVED SESSION keeps the conversation (Sessions manager saves, projects and the
	// "Backup before" stashes all come through here). Additive and local: absent when nobody
	// has said anything, never written into a .tpscene/.zip export (exportSessionZip strips it).
	if (!Array.isArray(payload.chat)) {
		const chat = chatHistory();
		if (chat.length) payload.chat = chat;
	}
	markKeptPrivate(payload);
	// a repeated picture is stored once, and the size limit counts it once (sharedPictures.js; `readPayload` puts it back)
	const stored = sharePictures(payload);
	if (sessionTooLarge(stored)) {
		showToast(TOO_LARGE_TOAST);
		return null;
	}
	await idbPut(KEY + payload.id, await storablePayload(stored));
	if (opts.listOnly) sessions.update((list) => [metaOf(stored), ...list.filter((m) => m.id !== payload.id)]);
	else await loadSessions();
	return payload;
}

/**
 * R22-R8 (locked answer) — SAVE THE PROJECT, THEN ADOPT THE HOST'S.
 *
 * "Save into session" saves the current project into sessions, CLEARS the Explorer and
 * downloads everything from the peers. The middle step is destructive, so the first one
 * has to be complete: an ordinary session payload is a SCENE snapshot and carries only
 * the assets that scene references, which means clearing the library afterwards would
 * throw away every file the scene does not happen to use.
 *
 * So this payload carries the LIBRARY as well — folders, item records and their bytes,
 * as real Blobs, which idb structured-clones for free. It rides BESIDE the scene the way
 * `animated` original bytes already do (the documented rule: anything the scene
 * serializer cannot round-trip travels beside the snapshot, not inside it).
 *
 * Additive: a session without the key restores exactly as it always did.
 * @param {string} name @returns {Promise<any>}
 */
export async function saveSessionWithLibrary(name) {
	const { explorerFolders, explorerItems, hiddenItems, itemBlob } = await import('./explorer');
	const { projectManifest } = await import('./projectManifest');
	const base = buildSessionPayload(name);
	if (!base) return null;
	/** @type {any[]} */
	const items = [];
	/** the scenes' OLD versions (the hidden shelf): "save, then clear" deletes them with the rest. Their own key, so
	 * nothing that lists a saved project's files shows them as files @type {any[]} */
	const versions = [];
	const shelves = /** @type {[any[], any[]][]} */ ([[get(explorerItems), items], [get(hiddenItems), versions]]);
	const scenes = get(projectManifest).scenes;
	for (const [shelf, out] of shelves) for (const item of shelf) {
		const blob = await itemBlob(item.id);
		if (!blob) continue; // an index row whose bytes are gone carries nothing
		// R22 round 11 (user): "would be nice to be able to see thumbnails from project
		// files". The picture is already on the library record and was simply not copied
		// across, so a saved project's files had nothing to show. Additive: a project saved
		// before this carries no `thumbnail` key and falls back to its kind icon.
		out.push({
			name: item.name,
			kind: item.kind,
			folderId: item.folderId,
			hash: item.hash,
			blob,
			...(item.thumbnail ? { thumbnail: item.thumbnail } : {})
		});
	}
	/** @type {any} */
	const payload = base;
	payload.library = {
		folders: get(explorerFolders).map((f) => ({ id: f.id, name: f.name, parentId: f.parentId })),
		items,
		...(versions.length ? { versions } : {}),
		// which versions belong to which scene: without it the old ones could not be found again
		...(Object.keys(scenes).length ? { scenes: structuredClone(scenes) } : {})
	};
	const saved = await persistSession(payload);
	if (saved) showToast('Session saved: ' + saved.name + ' (with ' + items.length + ' library file' + (items.length === 1 ? '' : 's') + ')');
	return saved;
}

/**
 * Put a saved session's library back. Called from the session RESTORE path; a payload
 * with no `library` key is a pre-R8 session and takes this as a no-op.
 * @param {any} payload @returns {Promise<number>} how many files were restored
 */
export async function restoreSessionLibrary(payload) {
	const lib = payload?.library;
	if (!lib) return 0;
	const { createFolder, addItemFromBytes, allItems, setItemHidden } = await import('./explorer');
	for (const f of lib.folders ?? []) createFolder(String(f.name ?? 'Folder'), f.parentId ?? null, { id: f.id });
	let n = 0;
	for (const row of lib.items ?? []) {
		try {
			const buffer = await row.blob.arrayBuffer();
			await addItemFromBytes(buffer, row.name, row.folderId ?? null);
			n++;
		} catch {}
	}
	// old scene versions go back to the hidden shelf; bytes the library already shows stay where they are
	for (const row of lib.versions ?? []) {
		try {
			const buffer = await row.blob.arrayBuffer();
			const had = new Set(allItems().map((i) => i.id));
			const item = await addItemFromBytes(buffer, row.name, row.folderId ?? null);
			if (item && !had.has(item.id)) setItemHidden(item.id, true);
		} catch {}
	}
	return n;
}

/** Snapshot the current scene into a named session @param {string} name */
/** @param {string} name @param {{listOnly?: boolean}} [opts] */
export async function saveSession(name, opts = {}) {
	const payload = await persistSession(buildSessionPayload(name), opts);
	if (payload) showToast('Session saved: ' + payload.name);
	return payload;
}

/** @param {string} id */
export function getSession(id) {
	return readPayload(KEY + id);
}

/**
 * A payload as it goes into IndexedDB: its library files (`library.items[].blob`) stay Blobs where the store keeps one,
 * and become the `explorer.storedBytes` shape where it refuses one (Safari Private Browsing), which used to fail the
 * whole save. The live payload is not written. @param {any} payload
 */
async function storablePayload(payload) {
	const { items, versions } = payload?.library ?? {};
	if (!items?.length && !versions?.length) return payload;
	const { packRowBlobs } = await import('./explorer');
	const packed = await packRowBlobs(items);
	const packedVersions = await packRowBlobs(versions);
	if (packed === items && packedVersions === versions) return payload;
	return { ...payload, library: { ...payload.library, items: packed, ...(versions ? { versions: packedVersions } : {}) } };
}

/** A stored payload with its library files as Blobs again, whichever shape they were kept in. @param {string} key */
async function readStored(key) {
	const payload = await idbGet(key);
	for (const rows of [payload?.library?.items, payload?.library?.versions])
		if (Array.isArray(rows) && rows.some((r) => r?.blob && !(r.blob instanceof Blob))) {
			const { unpackRowBlobs } = await import('./explorer');
			unpackRowBlobs(rows);
		}
	return payload;
}

/** A stored session, opened: a record stored by an older build comes back in the newest shape (2.0, the one door).
 * @param {string} key */
async function readPayload(key) {
	return openPayload(await readStored(key));
}

/** @param {string} id */
export async function deleteSession(id) {
	await idbDelete(KEY + id);
	await loadSessions();
}

/** @param {string} id @param {string} name */
export async function renameSession(id, name) {
	if (!name) return;
	const payload = await idbGet(KEY + id);
	if (!payload) return;
	payload.name = name;
	await idbPut(KEY + id, payload);
	await loadSessions();
}

/**
 * R22 round 13 P3b — SAVE A MOUNTED VOLUME BACK.
 *
 * Replace one saved record’s library block in place. The counterpart of
 * `saveSessionWithLibrary`, and deliberately NOT a variant of it: that one BUILDS a
 * payload from the live stores, while this one takes rows a mounted volume has been
 * editing and touches no live store at all — not the Explorer, not `projectManifest`,
 * not the scene. The record’s own scene snapshot is left exactly as it was saved.
 *
 * It lives here rather than as an idb reach from `mountedVolumes` because the key prefix
 * and the list refresh are this module’s business: a saved entry’s file COUNT is part of
 * its meta, so the card must be re-read or it goes on claiming the old number.
 * @param {string} id @param {{folders: any[], items: any[]}} library
 * @returns {Promise<boolean>} false when the record is gone
 */
export async function writeSessionLibrary(id, library) {
	const payload = await idbGet(KEY + id);
	if (!payload) return false;
	payload.library = { ...payload.library, folders: library?.folders ?? [], items: library?.items ?? [] };
	await idbPut(KEY + id, await storablePayload(payload));
	await loadSessions();
	return true;
}

/** JSON string for a .session.json download @param {any} payload */
export function exportSession(payload) {
	return JSON.stringify(withoutKeptPrivate(payload));
}


// the format numbers live beside the upgrade steps that read them (format/upgrades.js)
export { SESSION_FORMAT, SESSION_FORMAT_MINOR };

/** Parse + shape-validate a session JSON string. @param {string} json */
export function parseSessionJson(json) {
	// 102b: a file's repeated meshes come back where they were used before anything reads the objects;
	// 2.0: and an old file comes back in the newest shape (format/open.js)
	// (a FILE's word on what is private here counts for nothing: only this device's own stores carry the note)
	return withoutKeptPrivate(openPayload(json));
}

/** V4: true when the payload's format is loadable; a NEWER format asks first.
 * Older/absent formats (0) load silently — no noise after routine upgrades.
 * @param {any} payload */
export async function confirmSessionFormat(payload) {
	const format = Number(payload?.format) || 0;
	if (format <= SESSION_FORMAT) return true;
	return showConfirm({
		title: 'Newer scene format',
		message:
			'This scene was saved by app ' + (payload?.appVersion || 'unknown') + ' (format ' + format +
			'); this app supports format ' + SESSION_FORMAT + '. Some content may not load correctly.',
		confirmLabel: 'Load anyway'
	});
}


/** does the payload name any module at all (the cheap test before the boot-restore wait)
 * @param {any} payload */
function classifyHasNeeds(payload) {
	const { missing, disabled, outdated } = classifyRequirements(payload?.modules);
	return !!(missing.length || disabled.length || outdated.length);
}

/**
 * A6.2: the module-requirement prompt. A scene's `modules` field names what its
 * FLOW needs; this is where a player finds out before the scene lands looking
 * broken.
 *
 * Runs where `confirmSessionFormat` runs — after the format check and BEFORE any
 * restore or asset loop — because a cancelled import must not mutate anything.
 * Returns false only for an explicit Cancel; every other answer proceeds, because
 * this is ADVISORY by design (so is `checkModuleVersions`) and a scene the player
 * wants to look at should never be un-openable.
 *
 * The one sentence it must say out loud is that installing here installs for THIS
 * player: modules do not travel over the wire, so each peer needs their own copy.
 * @param {any} payload @returns {Promise<boolean>} false = cancel the import
 */
export async function confirmModuleRequirements(payload) {
	// 2.0 TEMP-19: a core game module the scene names loads now, before anything classifies or restores
	await ensureGameModules(Array.isArray(payload?.modules) ? payload.modules.map((/** @type {any} */ e) => e?.id) : []);
	if (!classifyHasNeeds(payload)) return true;
	// fix-play-link: a module this player installed last visit is restored at boot — wait for that
	// restore (bounded) before calling it "Not installed"
	try {
		const { userModulesRestored } = await import('./userModules');
		await Promise.race([userModulesRestored(), new Promise((r) => setTimeout(r, 8000))]);
	} catch {
		/* no idb: nothing was restored, the classification below is the truth */
	}
	let { missing, disabled, outdated } = classifyRequirements(payload?.modules);
	if (!missing.length && !disabled.length && !outdated.length) return true;
	// fix-play-link (Q1): on a PLAYER page the person chose this one game. A module the official
	// modules repo lists installs without asking (it is first-party code, pinned to the release tag);
	// "Load anyway" is remembered per module + version. Only what is left is asked about.
	if (playEntry || onPlayOrigin) {
		let official = new Set();
		try {
			const { loadModuleGallery, galleryModules } = await import('./moduleGallery');
			await loadModuleGallery();
			// official = an id this BUILD lists (its content is checked when it installs), not merely a gallery row
			const { officialEntry } = await import('./moduleIntegrity.js');
			official = new Set(get(galleryModules).map((/** @type {any} */ m) => m.id).filter((/** @type {string} */ id) => !!officialEntry(id)));
		} catch {
			/* gallery unreachable: everything is asked about, as before */
		}
		const plan = planPlayerAsk({ fetchable: [...missing, ...outdated], disabled, official });
		// a link opened this page, nobody was asked: on the app's own origin what it installs runs
		// for THIS PAGE ONLY (nothing stored, so nothing starts in the editor later); the play
		// origin has its own store and keeps it
		if (plan.autoInstall.length) await installRequired(plan.autoInstall, { pageOnly: !onPlayOrigin });
		if (plan.skipAsk) return true;
		const left = new Set(plan.ask.fetchable.map((e) => e.id));
		missing = missing.filter((e) => left.has(e.id));
		outdated = outdated.filter((e) => left.has(e.id));
		disabled = plan.ask.disabled;
	}
	const name = (/** @type {any} */ entry) => entry.id + (entry.version ? ' v' + entry.version : '');
	const lines = [];
	if (missing.length) lines.push('Not installed: ' + missing.map(name).join(', '));
	if (outdated.length)
		lines.push('Older version installed: ' + outdated.map((/** @type {any} */ e) => e.id + ' v' + e.have + ' (this scene needs v' + e.version + ')').join(', '));
	if (disabled.length) lines.push('Switched off: ' + disabled.map(name).join(', '));
	/** @type {{value: string, label: string, color?: string}[]} */
	const choices = [];
	// one button for both: an update IS an install from the gallery (installUrl replaces the
	// installed copy live), and the suites/players already know `#confirm-dialog-install`
	const fetchable = missing.length + outdated.length;
	if (fetchable)
		choices.push({
			value: 'install',
			label: (missing.length && outdated.length ? 'Install + update' : missing.length ? 'Install' : 'Update') + ' (' + fetchable + ')'
		});
	if (disabled.length) choices.push({ value: 'enable', label: 'Enable (' + disabled.length + ')' });
	choices.push({ value: 'anyway', label: 'Load anyway', color: 'alternative' });
	const answer = await showChoice({
		title: 'This scene uses modules',
		message:
			lines.join('\n') +
			'\n\nEach player needs this module. Installing it here installs it for you only.',
		choices
	});
	if (!answer) return false; // Cancel / Esc / outside-close: nothing has been touched
	if (answer === 'anyway' && (playEntry || onPlayOrigin)) rememberLoadAnyway([...missing, ...outdated, ...disabled]);
	if (answer === 'enable') await enableRequired(disabled);
	if (answer === 'install') await installRequired([...missing, ...outdated]);
	return true;
}

/** Switch requested modules back on (they are already installed) — LIVE, 33 (L2): a module
 * the scene-switch ask unloaded comes back the moment a scene that needs it is opened,
 * through this prompt, with no reload. A user module re-activates from its stored record,
 * a core one re-registers from the app's own list.
 * 37 R25: exported for the Undo after Clear everything, which brings the scene's modules
 * back the same way (`quiet` = no "Enabled …" toast; the Undo says what it did).
 * @param {{id: string}[]} entries @param {{quiet?: boolean}} [opts] */
export async function enableRequired(entries, opts = {}) {
	const ids = entries.map((entry) => entry.id);
	disabledModules.update((list) => list.filter((id) => !ids.includes(id)));
	const late = [];
	try {
		const { userModules, activateUserModule } = await import('./userModules');
		const { initModules, isModuleLoaded } = await import('./moduleSDK');
		const { coreModules } = await import('../modules/games.js');
		for (const id of ids) {
			if (isModuleLoaded(id)) continue;
			const record = get(userModules).find((/** @type {any} */ r) => r.id === id);
			if (record) await activateUserModule(record);
			else {
				const core = coreModules.find((/** @type {any} */ m) => m.id === id);
				if (core) initModules([core]);
			}
			if (!isModuleLoaded(id)) late.push(id);
		}
	} catch {
		late.push(...ids);
	}
	if (opts.quiet && !late.length) return;
	showToast(
		'Enabled ' + ids.join(', ') + (late.length ? '. Reload if a node still shows as missing' : '')
	);
}

/**
 * Install the missing modules from the gallery. Reuses the Browse tab's own
 * machinery (`loadModuleGallery` + `galleryInstallUrl` + `installUrl`), so there
 * is no second install path to keep correct — and a module the gallery does not
 * list is REPORTED rather than silently skipped.
 * @param {{id: string}[]} entries
 * @param {{pageOnly?: boolean}} [opts] pageOnly: run them for this page, store nothing
 */
async function installRequired(entries, opts = {}) {
	const { loadModuleGallery, galleryModules, galleryInstallUrl } = await import('./moduleGallery');
	const { installUrl } = await import('./userModules');
	await loadModuleGallery();
	const listed = get(galleryModules);
	const absent = [];
	let installed = 0;
	for (const entry of entries) {
		const found = listed.find((/** @type {any} */ item) => item.id === entry.id);
		if (!found) {
			absent.push(entry.id);
			continue;
		}
		if (await installUrl(galleryInstallUrl(found), { official: true, id: found.id, pageOnly: !!opts.pageOnly })) installed++;
		else absent.push(entry.id);
	}
	// page only: nothing was installed, the game just runs
	if (installed && !opts.pageOnly)
		showToast(
			'Installed ' + installed + ' module' + (installed === 1 ? '' : 's') + ' from the gallery' +
				'. Every player needs their own copy'
		);
	if (absent.length)
		showInfoToast(
			'scene-modules-missing',
			'Could not install: ' + absent.join(', ') + '. The scene loads without ' +
				(absent.length === 1 ? 'it' : 'them') + '. Nodes from ' +
				(absent.length === 1 ? 'that module' : 'those modules') + ' will show as missing.',
			[
				{
					label: 'Open Modules',
					// a sticky info toast is only removed by its id, so the action clears
					// its own prompt on the way out (the share-or-stash precedent)
					action: () => {
						dismissToastById('scene-modules-missing');
						modulesOpen.set(true);
					}
				}
			]
		);
}

/** Store an imported payload as a fresh slot. @param {any} payload */
export async function finishImport(payload) {
	delete payload.keptPrivate; // a file's word (parseSessionJson), whichever reader brought it
	payload.id = crypto.randomUUID(); // never collide with an existing slot
	payload.name = payload.name || 'Imported session';
	payload.createdAt = Date.now();
	await idbPut(KEY + payload.id, await storablePayload(sharePictures(payload)));
	await loadSessions();
	return payload;
}

/** Import a previously exported session file. Resolves NULL when the user cancels
 * a newer-format confirm (callers treat null as a silent no-op, not an error).
 * @param {string} json */
export async function importSession(json) {
	const payload = parseSessionJson(json);
	if (!(await confirmSessionFormat(payload))) return null;
	// A6.2: BEFORE finishImport writes the slot — a cancelled import must not mutate
	if (!(await confirmModuleRequirements(payload))) return null;
	return finishImport(payload);
}

/**
 * R22 round 13 — STORE A PAYLOAD BUILT OUT OF A FILE THIS MODULE CANNOT READ.
 *
 * `importSession` (a .session.json) and `importSessionZip` (a .tpscene) each parse their
 * own format and then do the same three things: confirm the scene format, confirm the
 * modules, write a fresh slot. `projectFile.importProjectAsSession` reads a THIRD format
 * whose shape belongs to that module, and needs exactly that ending. Exporting the ENDING
 * rather than teaching this module about `.tp` keeps the format knowledge where the format
 * is — the same line `exportProjectFromSession` draws from the other side.
 *
 * The confirms are not redundant just because the caller already asked about the PROJECT
 * format: `project.json` and the `session.json` inside its scene bundle carry different
 * version numbers, and a newer SCENE inside a readable project is precisely the case that
 * would otherwise land in silence.
 * @param {any} payload @returns {Promise<any|null>} the saved record, or null when a
 *   confirm was declined (a silent no-op for the caller, never an error)
 */
export async function importSessionPayload(payload) {
	if (!payload || typeof payload !== 'object') return null;
	if (!(await confirmSessionFormat(payload))) return null;
	if (!(await confirmModuleRequirements(payload))) return null;
	return finishImport(payload);
}
