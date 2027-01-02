// Section cut (scout-102 #3) — the RUNTIME. sectionCutCore.js holds the record and the plane math.
//
// Every frame (Scene's task) the cut markers' planes are refreshed in ONE shared array, and that array is
// what every scene material's `clippingPlanes` points at. three.js builds a program per clipping-plane
// COUNT, so adding, removing or switching a cut recompiles each material once; moving a cut (gizmo, a peer,
// a visitor's slider) only rewrites the plane numbers, which three uploads as uniforms. Materials are
// (re)assigned on a scene change (the poke) and every RESCAN_FRAMES while a cut is on (an LOD swap or a
// streamed-in model that did not poke). Clipped: the replicated objects and the scene-root holders that draw
// them (sprite batches, kit instancing, terrain scatter). Not clipped: the cut markers themselves, every
// editor helper, the gizmo, the UI (none of those sit under those roots).
// The planes are RUNTIME state: a park hook takes them off while a serializer reads the scene, and
// userDataKeys scrubs them from every object JSON (save, wire), so nothing ever stores a cut's planes.
import * as THREE from 'three';
import { get, writable } from 'svelte/store';
import { objectsGroup, globalScene, globalRenderer, sceneRevision, pokeScene, isLocked, editorMode } from '../stores/sceneStore';
import { peers } from '../stores/appStore';
import { recordEntry } from './history';
import { canEditObject, warnViewerReadOnly } from './objectPermissions';
import { registerParkHook } from './parkHooks';
import { noteRuntimeClip } from './userDataKeys.js';
import { cleanSectionCut, cutPlaneInto, slideReach } from './sectionCutCore.js';

/** the scene-root holders that draw replicated objects (their own module names them) */
const HOLDER_ROOTS = new Set(['sprite-batch-root', 'kit-instancing-root', 'terrain-scatter']);
const RESCAN_FRAMES = 60;

/** THE array every clipped material holds (one reference: a count change is seen by all of them at once) */
const planes = /** @type {THREE.Plane[] & {sectionCut?: boolean}} */ ([]);
planes.sectionCut = true; // spriteBatch reads this: a member clipped by a cut still batches
/** @type {THREE.Plane[]} */
const pool = [];
/** @type {{object: any, spec: import('./sectionCutCore.js').SectionCutSpec}[]} */
let markers = [];
/** materials holding `planes` -> the clipShadows they had before */
const tracked = new Map();
let markersDirty = true;
let materialsDirty = false;
let frame = 0;
const out = [0, 0, 0, 0];

/** Visitor / Play slides, uuid -> metres along the cut's normal. LOCAL: never saved, never sent. */
export const sectionSlides = writable(/** @type {Record<string, number>} */ ({}));
/** The cuts the Play slider lists: [{uuid, name, on, visitors}] (refreshed on every scene change). */
export const sectionCutRows = writable(/** @type {{uuid: string, name: string, on: boolean, visitors: boolean}[]} */ ([]));
/** @type {Record<string, number>} */
let slides = {};
sectionSlides.subscribe((v) => {
	slides = v;
});

let subscribed = false;
function subscribe() {
	if (subscribed) return;
	subscribed = true;
	sceneRevision.subscribe(() => {
		markersDirty = true;
	});
	// a slide is a Play view: it ends with Play (the editor shows the cut where its author put it)
	let locked = /** @type {any} */ (null);
	let mode = 'edit';
	const follow = () => {
		const now = locked === true || mode === 'interact';
		if (playing && !now && Object.keys(slides).length) sectionSlides.set({});
		playing = now;
	};
	isLocked.subscribe((v) => {
		locked = v;
		follow();
	});
	editorMode.subscribe((v) => {
		mode = v;
		follow();
	});
}
let playing = false;

/** Is this object a section-cut marker? @param {any} object */
export function isSectionCut(object) {
	return !!object?.userData?.sectionCut;
}

/** Settings of a cut, defaults filled in. @param {any} object */
export function sectionCutSpec(object) {
	return cleanSectionCut(object?.userData?.sectionCut);
}

/** @param {string} uuid */
function findCut(uuid) {
	const object = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	return isSectionCut(object) ? object : null;
}

/**
 * THE write path for a cut's settings (mirrors setCameraFor): one props undo entry, one replicated
 * `objectparams` message, a poke so the runtime and the Inspector re-read.
 * @param {string} uuid @param {Partial<import('./sectionCutCore.js').SectionCutSpec>} patch
 */
export function setSectionCutFor(uuid, patch) {
	const object = findCut(uuid);
	if (!object) return null;
	if (!canEditObject(object)) {
		warnViewerReadOnly(); // a viewer slides a cut in Play (local); the shared settings are the editors'
		return null;
	}
	const before = sectionCutSpec(object);
	const next = cleanSectionCut({ ...before, ...patch });
	object.userData.sectionCut = next;
	recordEntry({ kind: 'props', uuid, before: { sectionCut: before }, after: { sectionCut: next } });
	/** @type {any} */
	const peer = get(peers);
	if (peer) peer.send({ type: 'objectparams', parameter: 'sectionCut', uuid, sectionCut: next });
	pokeScene();
	return next;
}

/** Applier for a remote `objectparams` sectionCut write (wireValidate checked the shape). @param {any} data */
export function applyRemoteSectionCut(data) {
	const object = get(objectsGroup)?.getObjectByProperty('uuid', data?.uuid);
	if (!object) return;
	if (data.sectionCut) object.userData.sectionCut = cleanSectionCut(data.sectionCut);
	else delete object.userData.sectionCut;
	pokeScene();
}

/** A local slide (the Play slider). @param {string} uuid @param {number} metres */
export function setSectionSlide(uuid, metres) {
	sectionSlides.update((s) => ({ ...s, [uuid]: Number.isFinite(metres) ? metres : 0 }));
}

/** The slider's reach for the scene as it stands (the objects' bounding sphere, markers left out). */
export function sectionSlideReach() {
	const group = get(objectsGroup);
	if (!group) return slideReach(0);
	const box = new THREE.Box3();
	const part = new THREE.Box3();
	for (const child of /** @type {any[]} */ (group.children)) {
		if (isSectionCut(child)) continue;
		part.setFromObject(child);
		if (!part.isEmpty()) box.union(part);
	}
	if (box.isEmpty()) return slideReach(0);
	return slideReach(box.getBoundingSphere(new THREE.Sphere()).radius);
}

function rescanMarkers() {
	markersDirty = false;
	const group = get(objectsGroup);
	/** @type {typeof markers} */
	const found = [];
	group?.traverse?.((/** @type {any} */ node) => {
		if (isSectionCut(node)) found.push({ object: node, spec: sectionCutSpec(node) });
	});
	markers = found;
	materialsDirty = true;
	const rows = found.map((m) => ({ uuid: m.object.uuid, name: m.object.name || 'Section cut', on: m.spec.on, visitors: m.spec.visitors }));
	const was = get(sectionCutRows);
	if (rows.length !== was.length || rows.some((r, i) => JSON.stringify(r) !== JSON.stringify(was[i]))) sectionCutRows.set(rows);
}

/** @param {any} m @param {Set<any>} seen @param {boolean} on */
function clipMaterial(m, seen, on) {
	if (!m || seen.has(m)) return;
	seen.add(m);
	if (!on) return;
	if (m.clippingPlanes !== planes) {
		if (!tracked.has(m)) tracked.set(m, !!m.clipShadows);
		m.clippingPlanes = planes;
		m.clipShadows = true; // the part cut away casts no shadow into the part you look at
		noteRuntimeClip(m.uuid, tracked.get(m));
	}
}

/** @param {any} node @param {Set<any>} seen @param {boolean} on */
function walk(node, seen, on) {
	if (!node || isSectionCut(node)) return; // a marker (and anything parented to it) is never cut
	const mat = node.material;
	if (mat) {
		if (Array.isArray(mat)) for (const m of mat) clipMaterial(m, seen, on);
		else clipMaterial(mat, seen, on);
	}
	const kids = node.children;
	if (kids) for (let i = 0; i < kids.length; i++) walk(kids[i], seen, on);
}

/** @param {any} m @param {boolean} clipShadows */
function release(m, clipShadows) {
	if (m.clippingPlanes === planes) m.clippingPlanes = null;
	m.clipShadows = clipShadows;
	noteRuntimeClip(m.uuid, undefined);
}

function applyMaterials() {
	materialsDirty = false;
	const on = planes.length > 0;
	/** @type {Set<any>} */
	const seen = new Set();
	if (on) {
		walk(get(objectsGroup), seen, on);
		const scene = /** @type {any} */ (get(globalScene));
		if (scene?.children) for (const child of scene.children) if (HOLDER_ROOTS.has(child.name)) walk(child, seen, on);
		const renderer = /** @type {any} */ (get(globalRenderer));
		if (renderer && !renderer.localClippingEnabled) renderer.localClippingEnabled = true;
	}
	for (const [m, clipShadows] of tracked) {
		if (on && seen.has(m)) continue;
		release(m, clipShadows);
		tracked.delete(m);
	}
}

/** Per frame, from Scene's task. Nothing to do (one flag read) in a scene without cuts. */
export function updateSectionCuts() {
	subscribe();
	if (markersDirty) rescanMarkers();
	if (!markers.length && !planes.length) return;
	let n = 0;
	for (const { object, spec } of markers) {
		if (!spec.on || !object.parent) continue;
		object.updateWorldMatrix(true, false);
		cutPlaneInto(object.matrixWorld.elements, spec.flip, playing && spec.visitors ? (slides[object.uuid] ?? 0) : 0, out);
		const plane = pool[n] ?? (pool[n] = new THREE.Plane());
		plane.normal.set(out[0], out[1], out[2]);
		plane.constant = out[3];
		n++;
	}
	if (n !== planes.length) {
		planes.length = 0;
		for (let i = 0; i < n; i++) planes.push(pool[i]);
		materialsDirty = true;
	}
	if (n > 0 && ++frame % RESCAN_FRAMES === 0) materialsDirty = true;
	if (materialsDirty) applyMaterials();
}

/** For the tests and the perf probe: how many planes are live, how many materials hold them. */
export function sectionCutStats() {
	return { planes: planes.map((p) => [p.normal.x, p.normal.y, p.normal.z, p.constant]), materials: tracked.size, markers: markers.length };
}

// A serializer reads the scene with the materials as the author left them (the planes are runtime).
registerParkHook(() => {
	if (!tracked.size) return null;
	const held = [...tracked];
	for (const [m, clipShadows] of held) {
		if (m.clippingPlanes === planes) m.clippingPlanes = null;
		m.clipShadows = clipShadows;
	}
	return () => {
		for (const [m] of held) {
			if (!tracked.has(m)) continue;
			m.clippingPlanes = planes;
			m.clipShadows = true;
		}
	};
});
