// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { mapPreviewUrl } from './loadGuard.js';
import { isProxyCarrier } from './proxyCarrier.js'; // 102-int-2
import { writable, get } from 'svelte/store';
import { objectsGroup, pokeScene } from '../stores/sceneStore';
import { peers, showToast } from '../stores/appStore';
// UV3 painting commits through the EXISTING replicated texture path, so
// persistence (autosave / .tpscene / the object sync) and undo come free.
import { applyMap, materialAt, recordMaterialChange, copyTextureParams, onMapApplied } from './materialsHandler';
// the unwrap REGISTRY: built-in projections, plus whatever a module registers
import { unwrap } from './uvUnwrap';
import { activeMaterialSlot } from './slotDraw.js'; // 105-slots
import { MAX_SNAPSHOT } from './meshBudget';
import { refusePart } from './objectPermissions';
import { safeStorage } from './safeStorage';
// UV1: read-only reuse of the mesh snapshot pipeline. faceEdit owns the triangle
// <-> geometry conversion AND the 'meshgeo' history kind (which already accepts a
// {positions, groups, uvs} triple and re-broadcasts uvs on undo), so a UV commit
// needs NO new wire type, NO new history kind, and NOT ONE line changed in
// faceEdit.js — which matters because the mesh-hardening lane is rewriting it in
// parallel.
import { triangleCount, faceEditObject, faceEditSelectedTris } from './faceEditState';
import { readTriangles, trisToPositions, trisToGroups, trisToUVs } from './meshSoup';
import { faceEditNow, withFaceEdit, loadFaceEdit } from './faceEditLazy';
import { sendMeshGeo } from './meshCommit';
// 108 V1: the soup helpers for the UV tools, through this (already loaded) module: a dynamic import of meshSoup itself
// would make it a chunk of its own (the export-files ceiling)
export { readTriangles, trisToPositions, trisToGroups, trisToUVs };

// UV editor core (UV1). The editor is a 2D view of a mesh's `uv` attribute: the
// texture underneath, the UV triangles of ONE material slot on top, and draggable
// vertices. Editing UVs is a GEOMETRY edit as far as the app is concerned — there
// is no standalone uv channel — so a finished drag commits a full geometry
// snapshot through the existing meshgeo path: replicated, undoable, persisted.
//
// Everything here is math + stores; the component owns the canvas and the pointer
// gestures. No top-level DOM access (this module is imported during SSR prerender).

// The commit ceiling is shared with every other geometry path now (meshBudget.js).
// It used to be a local copy of 45000 — which is why `uvEditable` refused to drag
// the UVs of exactly the imported models this editor exists for.
export { MAX_SNAPSHOT };

/** quantization for "these two UV corners are the same point" (~1e-5) */
const UV_EPSILON = 1e-5;

/** which material slot the editor is showing — 105-slots: the app's ONE active slot (slotDraw.activeMaterialSlot),
 * shared with the Inspector; the old name stays as an alias @type {import('svelte/store').Writable<number>} */
export const uvActiveSlot = activeMaterialSlot;
/** the active selection tool: 'select' (pointer) | 'box' | 'lasso'. UV3 adds
 * 'paint'. @type {import('svelte/store').Writable<string>} */
export const uvTool = writable('select');
/** UV3 brush @type {import('svelte/store').Writable<string>} */
export const uvBrushColor = writable('#ff3b30');
/** UV3 brush @type {import('svelte/store').Writable<number>} */
export const uvBrushSize = writable(24);
/** 24-F1: what pen PRESSURE does to a stroke — 'size' (width, default) · 'opacity'
 * (alpha) · 'both' (103 H1: Size + opacity) · 'off'. LOCAL pref; the sender's mode rides
 * the stroke as an optional `pmode` / `pm` (absent = size) so a receiver draws the same
 * picture. A pen stroke in 'opacity' or 'both' paints through meshPaint's stroke layer
 * (one layer per stroke, per-point alpha by max), never this module's segment painter.
 * @type {import('svelte/store').Writable<'size'|'opacity'|'both'|'off'>} */
export const uvPenPressure = writable(
	/** @type {any} */ (
		typeof localStorage !== 'undefined' && ['size', 'opacity', 'both', 'off'].includes(safeStorage.getItem('uvPenPressure') || '')
			? safeStorage.getItem('uvPenPressure')
			: 'size'
	)
);
uvPenPressure.subscribe((value) => {
	if (typeof localStorage !== 'undefined') safeStorage.setItem('uvPenPressure', String(value));
});
/** a light touch still marks: the width/alpha factor at pressure 0 */
export const MIN_PRESSURE_FACTOR = 0.15;
/** @param {number} w 0..1 pressure */
const pressureFactor = (w) => MIN_PRESSURE_FACTOR + (1 - MIN_PRESSURE_FACTOR) * Math.max(0, Math.min(1, w));

/**
 * UV5: restrict the editor to the faces picked in Edit Mesh mode.
 *
 * Why this is needed at all: a primitive's faces routinely SHARE UV space. A
 * default BoxGeometry has 24 uv entries but only FOUR distinct coordinates — all
 * six sides map onto the same 0..1 square — so a welded cluster is six corners
 * from six different faces, and dragging one moves the whole cube's mapping.
 * Nothing in UV space can tell those faces apart; the only thing that can is the
 * 3D face selection. 'all' | 'selection'. LOCAL pref.
 * @type {import('svelte/store').Writable<string>}
 */
export const uvFaceFilter = writable(
	typeof localStorage !== 'undefined' ? safeStorage.getItem('uvFaceFilter') ?? 'all' : 'all'
);
if (typeof localStorage !== 'undefined')
	uvFaceFilter.subscribe((value) => {
		try {
			safeStorage.setItem('uvFaceFilter', value);
		} catch {}
	});

/**
 * The triangles picked in Edit Mesh mode for `uuid`, or null when the filter is
 * off / nothing is picked / the mode is on another object. Triangle indices line
 * up with ours: both walk `readTriangles` order, one triangle per 3 elements.
 * @param {string|undefined|null} uuid @returns {Set<number>|null}
 */
export function selectedFaceTris(uuid) {
	if (!uuid || get(uvFaceFilter) !== 'selection') return null;
	if (get(faceEditObject) !== uuid) return null;
	const picked = get(faceEditSelectedTris);
	return picked?.length ? new Set(picked) : null;
}

/** materials as an array, whatever the object wears (a mesh may carry ONE
 * material or an array of slots) @param {any} object */
export function materialsOf(object) {
	const material = object?.material;
	if (!material) return [];
	return Array.isArray(material) ? material : [material];
}

/**
 * Which object the UV editor should show, given the selection and edit mode.
 * Four reported problems come back to this one question:
 *
 * - `selectedObject` is STICKY (it keeps the last object after a deselect), so
 *   deselecting left the previous object's texture on screen. The SET is what
 *   answers "is anything selected".
 * - Right-click ▸ Edit Mesh enters face-edit WITHOUT making the object the
 *   primary selection, so the editor stayed empty until you clicked the object
 *   first. An active edit session now counts as the target.
 * - An imported .obj/.gltf arrives as a GROUP with no geometry of its own, so
 *   resolve down to a child mesh that actually has UVs.
 * - Multi-select: the editor edits ONE object, so it takes the primary and the
 *   UI says how many are selected.
 *
 * @param {any} primary `$selectedObject` @param {string[]} set `$selectedObjects`
 * @param {string|null} editing an active mesh/face edit uuid, if any
 * @returns {any}
 */
export function uvTargetOf(primary, set, editing) {
	const group = get(objectsGroup);
	// an active edit session wins: you are demonstrably working on that object
	if (editing) {
		const edited = group?.getObjectByProperty('uuid', editing);
		if (edited) return meshWithUvs(edited);
	}
	// nothing selected — do NOT fall back to the sticky primary
	if (!set?.length) return null;
	const candidate =
		primary && primary.uuid && set.includes(primary.uuid)
			? primary
			: group?.getObjectByProperty('uuid', set[0]);
	return candidate ? meshWithUvs(candidate) : null;
}

/** The object itself when it is a mesh, else its first descendant mesh WITH uvs
 * (an imported .obj/.gltf is a Group of meshes), else its first mesh.
 * @param {any} object @returns {any} */
export function meshWithUvs(object) {
	// 102-int-2: a decal / splat carrier draws nothing of its own: never the UV or Paint target
	if (!object || isProxyCarrier(object)) return null;
	if (object.geometry?.attributes?.position) return object;
	/** @type {any} */ let firstMesh = null;
	/** @type {any} */ let textured = null;
	object.traverse?.((/** @type {any} */ child) => {
		if (!child.geometry?.attributes?.position || isProxyCarrier(child)) return;
		if (!firstMesh) firstMesh = child;
		if (!textured && child.geometry.attributes.uv) textured = child;
	});
	return textured ?? firstMesh ?? null;
}

/**
 * The slot's texture IMAGE for the editor backdrop when there is no
 * `mapDataUrl`. An imported model's textures are real THREE.Textures that never
 * went through applyMap, so the editor drew an empty square for every OBJ/GLTF
 * import. `texture.image` is an HTMLImageElement / ImageBitmap / canvas, all of
 * which drawImage accepts — but an undecoded <img> has no size and would throw.
 * @param {any} object @param {number} slot @returns {any}
 */
export function textureImageOf(object, slot = 0) {
	const image = materialsOf(object)[slot]?.map?.image;
	if (!image) return null;
	return image.width || image.videoWidth ? image : null;
}

/**
 * Can the editor SHOW this object? Only needs geometry with a uv attribute.
 *
 * Deliberately separate from `uvEditable`: the snapshot cap exists because a
 * GEOMETRY commit has to fit one meshgeo message, which has nothing to do with
 * viewing a UV map or PAINTING (painting writes a texture, never the geometry).
 * Gating the whole editor on the cap meant any real model — a GLB over ~5000
 * triangles — showed no texture at all.
 * @param {any} object @returns {{ok: boolean, reason: string}}
 */
export function uvViewable(object) {
	if (!object?.geometry?.attributes?.position) return { ok: false, reason: 'Select a mesh to edit its UVs.' };
	if (!object.geometry.attributes.uv)
		return { ok: false, reason: 'This mesh has no texture coordinates to edit.' };
	return { ok: true, reason: '' };
}

/**
 * Can its UVs be DRAGGED? Viewable, and small enough that a commit fits one
 * snapshot message (a commit swaps the WHOLE geometry). Painting is unaffected.
 * @param {any} object @returns {{ok: boolean, reason: string}}
 */
export function uvEditable(object) {
	const viewable = uvViewable(object);
	if (!viewable.ok) return viewable;
	if (triangleCount(object) * 9 > MAX_SNAPSHOT)
		return {
			ok: false,
			reason: 'This mesh is too large to move UVs on (an edit could not sync), but you can still paint it.'
		};
	return { ok: true, reason: '' };
}

/** Above this triangle count the UV wireframe and its vertex handles are hidden:
 * a 100k-triangle model would draw 300k line segments and 300k handles every
 * frame. The texture still shows and painting still works. */
export const UV_WIRE_LIMIT = 20000;

/**
 * The UV triangles to draw, as flat screen-agnostic data: one entry per triangle
 * of the requested material slot, each carrying its three [u,v] corners AND the
 * uv-attribute INDICES those corners live at (so a drag can write them back).
 * Reads through `geometry.index` when the mesh is indexed.
 *
 * `geometry.groups` only MEAN a material slot when the object actually wears a
 * material ARRAY — three ignores groups entirely for a single material, and a
 * plain BoxGeometry ships six groups (materialIndex 0..5) so that a cube CAN be
 * six-material. Filtering an ordinary textured box by materialIndex therefore
 * hid ten of its twelve triangles. Same test as `preserveMaterialGroups`.
 * @param {any} object @param {number} slot
 * @param {Set<number>|null} [onlyTris] UV5: keep only these TRIANGLE indices
 *   (the Edit Mesh pick), so faces that share UV space can be edited apart
 * @returns {{corners: number[][], indices: number[], tri: number}[]}
 */
export function uvTriangles(object, slot, onlyTris = null) {
	const geometry = object?.geometry;
	const uv = geometry?.attributes?.uv;
	if (!uv) return [];
	const index = geometry.index;
	const count = index ? index.count : uv.count;
	const perSlot = Array.isArray(object.material) && object.material.length >= 2;
	const slotAt = perSlot ? slotRanges(geometry.groups, count) : () => 0;
	/** @type {{corners: number[][], indices: number[], tri: number}[]} */
	const out = [];
	for (let i = 0; i < count; i += 3) {
		if (slotAt(i) !== slot) continue;
		const tri = i / 3;
		if (onlyTris && !onlyTris.has(tri)) continue;
		const indices = [0, 1, 2].map((o) => (index ? index.getX(i + o) : i + o));
		out.push({ corners: indices.map((j) => [uv.getX(j), uv.getY(j)]), indices, tri });
	}
	return out;
}

/**
 * UV ISLANDS: triangles connected through SHARED UV CORNERS.
 *
 * Union-find over quantised (u,v), the shape of faceEdit's `shellsOfTris` — but keyed
 * in UV space, not position space, and that difference is the whole point. An island
 * is precisely a set of faces that is connected in 3D yet SEPARATE in UV space (a
 * seam), so welding by position would merge every island of a seamed mesh into one.
 * @param {{corners: number[][], indices: number[], tri: number}[]} tris
 * @returns {number[][]} groups of indices INTO `tris`
 */
export function uvIslandsOf(tris) {
	const n = tris.length;
	const parent = [...Array(n).keys()];
	const find = (/** @type {number} */ a) => {
		while (parent[a] !== a) {
			parent[a] = parent[parent[a]];
			a = parent[a];
		}
		return a;
	};
	const union = (/** @type {number} */ a, /** @type {number} */ b) => {
		parent[find(a)] = find(b);
	};
	/** @type {Map<string, number>} first triangle seen at each welded uv corner */
	const byCorner = new Map();
	tris.forEach((tri, ti) => {
		for (const corner of tri.corners) {
			const key = uvKey(corner[0], corner[1]);
			const first = byCorner.get(key);
			if (first === undefined) byCorner.set(key, ti);
			else union(first, ti);
		}
	});
	/** @type {Map<number, number[]>} */
	const groups = new Map();
	for (let ti = 0; ti < n; ti++) {
		const root = find(ti);
		let list = groups.get(root);
		if (!list) groups.set(root, (list = []));
		list.push(ti);
	}
	return [...groups.values()];
}

/** quantised uv key, at the same tolerance `weldedCluster` welds with
 * @param {number} u @param {number} v */
function uvKey(u, v) {
	const q = 1 / UV_EPSILON;
	return Math.round(u * q) + ',' + Math.round(v * q);
}

/**
 * Grow a selection to every uv index in the same ISLAND. "Select linked" — the
 * counterpart of faceEdit's `selectLinkedFaces`, in UV space.
 * @param {any} object @param {number} slot @param {number[]} selected
 * @param {Set<number>|null} [onlyTris] @returns {number[]}
 */
export function expandToIslands(object, slot, selected, onlyTris = null) {
	const tris = uvTriangles(object, slot, onlyTris);
	if (!tris.length || !selected.length) return selected;
	const picked = new Set(selected);
	/** @type {Set<number>} */
	const out = new Set(selected);
	for (const island of uvIslandsOf(tris)) {
		const touches = island.some((ti) => tris[ti].indices.some((i) => picked.has(i)));
		if (!touches) continue;
		for (const ti of island) for (const i of tris[ti].indices) out.add(i);
	}
	return [...out];
}

/**
 * The UV bounding box of some uv indices. Nothing computed a SELECTION's bounds
 * before — every transform needs it as the pivot.
 * @param {any} object @param {Iterable<number>} indices
 * @returns {{uMin:number,vMin:number,uMax:number,vMax:number,cu:number,cv:number}|null}
 */
export function uvBounds(object, indices) {
	const uv = object?.geometry?.attributes?.uv;
	if (!uv) return null;
	let uMin = Infinity;
	let vMin = Infinity;
	let uMax = -Infinity;
	let vMax = -Infinity;
	let seen = 0;
	for (const i of indices) {
		if (i < 0 || i >= uv.count) continue;
		const u = uv.getX(i);
		const v = uv.getY(i);
		uMin = Math.min(uMin, u);
		uMax = Math.max(uMax, u);
		vMin = Math.min(vMin, v);
		vMax = Math.max(vMax, v);
		seen++;
	}
	if (!seen) return null;
	return { uMin, vMin, uMax, vMax, cu: (uMin + uMax) / 2, cv: (vMin + vMax) / 2 };
}

/**
 * Rotate / scale / flip uv indices about a pivot (their bounds centre by default).
 * ABSOLUTE writes, unlike `moveUvCluster`'s delta — but the same in-place mutation,
 * so it commits through `beginUvDrag`/`endUvDrag` like any other gesture (that pair
 * diffs whole attribute snapshots, so ANY rewrite between them replicates + undoes).
 * @param {any} object @param {number[]} indices
 * @param {{rotate?: number, scaleU?: number, scaleV?: number, flipU?: boolean, flipV?: boolean, pivot?: {cu: number, cv: number}}} options
 * @returns {boolean}
 */
export function transformUvCluster(object, indices, options = {}) {
	const uv = object?.geometry?.attributes?.uv;
	if (!uv || !indices?.length) return false;
	// the geometry was swapped under us (remote commit / undo) — same guard as
	// moveUvCluster, or we would write into a detached buffer
	if (dragSession && dragSession.uv !== uv) {
		dragSession = null;
		return false;
	}
	const pivot = options.pivot ?? uvBounds(object, indices);
	if (!pivot) return false;
	const rotate = options.rotate ?? 0;
	const cos = Math.cos(rotate);
	const sin = Math.sin(rotate);
	const su = (options.scaleU ?? 1) * (options.flipU ? -1 : 1);
	const sv = (options.scaleV ?? 1) * (options.flipV ? -1 : 1);
	for (const i of indices) {
		const du = (uv.getX(i) - pivot.cu) * su;
		const dv = (uv.getY(i) - pivot.cv) * sv;
		uv.setXY(i, pivot.cu + du * cos - dv * sin, pivot.cv + du * sin + dv * cos);
	}
	uv.needsUpdate = true;
	pokeScene();
	return true;
}

// --- absolute transforms, for a live gesture ---------------------------------
// `transformUvCluster` reads the CURRENT uv values, so calling it once per
// pointermove MULTIPLIES (a 1.1x scale becomes 1.1^n) and its default pivot —
// the live bounds centre — DRIFTS as the cluster it is measuring moves. That is
// fine for the one-shot toolbar ops it was written for and wrong for a drag.
//
// A gesture therefore snapshots [u, v] per index at the start and re-applies the
// TOTAL every frame, against a pivot frozen at the same moment. Same rule as the
// animation timeline's keys; the engine that runs it is `$lib/modalGrab`.

/**
 * The current uv of some indices, to transform absolutely against.
 * @param {any} object @param {Iterable<number>} indices
 * @returns {{i: number, u: number, v: number}[]}
 */
export function uvSnapshotOf(object, indices) {
	const uv = object?.geometry?.attributes?.uv;
	if (!uv) return [];
	/** @type {{i: number, u: number, v: number}[]} */
	const out = [];
	for (const i of indices) {
		if (i < 0 || i >= uv.count) continue;
		out.push({ i, u: uv.getX(i), v: uv.getY(i) });
	}
	return out;
}

/**
 * Write an ABSOLUTE move / rotate / scale of a snapshot back onto the uv attribute.
 * Idempotent: calling it twice with the same arguments lands in the same place, which
 * is what makes it safe per pointermove.
 * @param {any} object
 * @param {{i: number, u: number, v: number}[]} snapshot
 * @param {{du?: number, dv?: number, rotate?: number, scaleU?: number, scaleV?: number,
 *          pivot?: {cu: number, cv: number}|null}} options
 * @returns {boolean}
 */
export function applyUvSnapshot(object, snapshot, options = {}) {
	const uv = object?.geometry?.attributes?.uv;
	if (!uv || !snapshot?.length) return false;
	// the geometry was swapped under us (remote commit / undo) — same guard as
	// moveUvCluster, or we would write into a detached buffer
	if (dragSession && dragSession.uv !== uv) {
		dragSession = null;
		return false;
	}
	const du = options.du ?? 0;
	const dv = options.dv ?? 0;
	const rotate = options.rotate ?? 0;
	const su = options.scaleU ?? 1;
	const sv = options.scaleV ?? 1;
	const cos = Math.cos(rotate);
	const sin = Math.sin(rotate);
	// no pivot given: the snapshot's own bounds centre, computed ONCE from the
	// snapshot (not from the moving attribute)
	let pivot = options.pivot ?? null;
	if (!pivot && (rotate || su !== 1 || sv !== 1)) {
		let uMin = Infinity;
		let uMax = -Infinity;
		let vMin = Infinity;
		let vMax = -Infinity;
		for (const s of snapshot) {
			uMin = Math.min(uMin, s.u);
			uMax = Math.max(uMax, s.u);
			vMin = Math.min(vMin, s.v);
			vMax = Math.max(vMax, s.v);
		}
		pivot = { cu: (uMin + uMax) / 2, cv: (vMin + vMax) / 2 };
	}
	for (const s of snapshot) {
		let u = s.u;
		let v = s.v;
		if (pivot) {
			const ru = (u - pivot.cu) * su;
			const rv = (v - pivot.cv) * sv;
			u = pivot.cu + ru * cos - rv * sin;
			v = pivot.cv + ru * sin + rv * cos;
		}
		uv.setXY(s.i, u + du, v + dv);
	}
	uv.needsUpdate = true;
	pokeScene();
	return true;
}

/**
 * Every uv index sitting at one of the given COORDINATES.
 *
 * A commit rebuilds the geometry index-EXPANDED (`applyMeshGeo`), which renumbers
 * every uv index: a box's 24 entries become 36. So a selection captured before a
 * commit addresses different corners afterwards — with the keyboard making a commit
 * per keypress, the second nudge would move points nobody picked. A selection has
 * always MEANT a set of uv coordinates, so it is re-derived from those.
 * @param {any} object @param {{u: number, v: number}[]} coords
 * @param {Set<number>|null} [scope] UV5 face scope
 * @returns {number[]}
 */
export function uvIndicesAt(object, coords, scope = null) {
	const uv = object?.geometry?.attributes?.uv;
	if (!uv || !coords?.length) return [];
	const wanted = new Set(coords.map((c) => uvKey(c.u, c.v)));
	/** @type {number[]} */
	const out = [];
	for (let i = 0; i < uv.count; i++) {
		if (scope && !scope.has(i)) continue;
		if (wanted.has(uvKey(uv.getX(i), uv.getY(i)))) out.push(i);
	}
	return out;
}

/**
 * Quantise uv indices onto TEXEL boundaries. A hand-placed corner sits at an
 * arbitrary fraction, which samples a blend of two texels — snapping makes pixel
 * art and hand-authored atlases land exactly.
 * @param {any} object @param {number[]} indices @param {number} w @param {number} h
 * @returns {boolean}
 */
export function snapUvToPixels(object, indices, w, h) {
	const uv = object?.geometry?.attributes?.uv;
	if (!uv || !indices?.length || !(w > 0) || !(h > 0)) return false;
	for (const i of indices) {
		if (i < 0 || i >= uv.count) continue;
		uv.setXY(i, Math.round(uv.getX(i) * w) / w, Math.round(uv.getY(i) * h) / h);
	}
	uv.needsUpdate = true;
	pokeScene();
	return true;
}

/**
 * The nearest uv index NOT already selected, in a given direction — the keyboard's
 * way of growing a selection (Ctrl+Shift+arrow). UV space has no linear order, so a
 * direction is the only traversal that means anything.
 *
 * The walk starts from the selected corner FURTHEST along that direction, so
 * repeating the key marches across the island instead of re-picking the same
 * neighbour. Candidates must lie beyond that anchor; the winner minimises distance
 * along the axis plus a penalty for straying off it, and ties break on the lower
 * index so a repeat press is deterministic.
 * @param {any} object @param {number} slot @param {number[]} selected
 * @param {number} du @param {number} dv unit direction in UV space (v is UP)
 * @param {Set<number>|null} [onlyTris] UV5 face scope
 * @returns {number} the uv index, or -1
 */
export function nearestUvInDirection(object, slot, selected, du, dv, onlyTris = null) {
	const uv = object?.geometry?.attributes?.uv;
	if (!uv || !selected?.length) return -1;
	const length = Math.hypot(du, dv) || 1;
	const dirU = du / length;
	const dirV = dv / length;
	const picked = new Set(selected);
	// how far along the direction the selection already reaches
	let anchorAlong = -Infinity;
	let anchor = null;
	for (const i of picked) {
		if (i < 0 || i >= uv.count) continue;
		const along = uv.getX(i) * dirU + uv.getY(i) * dirV;
		if (along > anchorAlong) {
			anchorAlong = along;
			anchor = { u: uv.getX(i), v: uv.getY(i) };
		}
	}
	if (!anchor) return -1;
	let best = -1;
	let bestCost = Infinity;
	for (const tri of uvTriangles(object, slot, onlyTris))
		tri.corners.forEach((corner, c) => {
			const index = tri.indices[c];
			if (picked.has(index)) return;
			const offU = corner[0] - anchor.u;
			const offV = corner[1] - anchor.v;
			const along = offU * dirU + offV * dirV;
			if (along <= UV_EPSILON) return; // behind the anchor, or level with it
			const perp = Math.abs(offU * -dirV + offV * dirU);
			const cost = along + perp * 3; // straying off the axis costs
			if (cost < bestCost - UV_EPSILON || (Math.abs(cost - bestCost) <= UV_EPSILON && index < best)) {
				bestCost = cost;
				best = index;
			}
		});
	return best;
}

/**
 * Fit uv indices into the 0..1 square, preserving aspect (a non-uniform fit would
 * shear the texture across those faces).
 * @param {any} object @param {number[]} indices @param {number} [margin]
 * @returns {boolean}
 */
export function fitUvToSquare(object, indices, margin = 0.02) {
	const bounds = uvBounds(object, indices);
	if (!bounds) return false;
	const width = bounds.uMax - bounds.uMin;
	const height = bounds.vMax - bounds.vMin;
	const span = Math.max(width, height);
	if (!span) return false;
	const scale = (1 - margin * 2) / span;
	const uv = object.geometry.attributes.uv;
	for (const i of indices) {
		const u = margin + (uv.getX(i) - bounds.uMin) * scale;
		const v = margin + (uv.getY(i) - bounds.vMin) * scale;
		uv.setXY(i, u, v);
	}
	uv.needsUpdate = true;
	pokeScene();
	return true;
}

/** every uv index the given triangles touch — the scope a drag may weld inside
 * @param {{indices: number[]}[]} tris @returns {Set<number>} */
export function uvIndicesOf(tris) {
	/** @type {Set<number>} */
	const set = new Set();
	for (const tri of tris) for (const i of tri.indices) set.add(i);
	return set;
}

/** element index -> material slot (0 for an ungrouped geometry). Same shape as
 * faceEdit's private slotLookup. @param {any[]} groups @param {number} count */
function slotRanges(groups, count) {
	if (!groups?.length) return () => 0;
	const slots = new Int32Array(count);
	for (const group of groups) {
		const start = Math.max(group.start | 0, 0);
		const end = Math.min(start + (group.count | 0), count);
		for (let i = start; i < end; i++) slots[i] = group.materialIndex || 0;
	}
	return (/** @type {number} */ i) => slots[i] || 0;
}

/** how many material slots the editor should list @param {any} object */
export function slotCount(object) {
	const materials = materialsOf(object);
	return Math.max(materials.length, 1);
}

/**
 * Every uv-attribute index sitting at the SAME uv coordinate as `uvIndex`.
 * Dragging moves the whole welded cluster — that is what every 3D package does,
 * and a non-indexed mesh (OBJ imports, and anything that has been through a mesh
 * op) stores each corner separately, so moving one index alone would tear the
 * mapping apart.
 * @param {any} geometry @param {number} uvIndex
 * @param {Set<number>|null} [scope] UV5: weld only WITHIN these uv indices. On a
 *   cube every side shares the same four UV corners, so an unscoped weld drags
 *   all six faces — scoping to the visible/selected faces is what makes editing
 *   one side possible at all.
 * @returns {number[]}
 */
export function weldedCluster(geometry, uvIndex, scope = null) {
	const uv = geometry?.attributes?.uv;
	if (!uv || uvIndex < 0 || uvIndex >= uv.count) return [];
	const u = uv.getX(uvIndex);
	const v = uv.getY(uvIndex);
	/** @type {number[]} */
	const cluster = [];
	for (let i = 0; i < uv.count; i++) {
		if (scope && !scope.has(i)) continue;
		if (Math.abs(uv.getX(i) - u) <= UV_EPSILON && Math.abs(uv.getY(i) - v) <= UV_EPSILON)
			cluster.push(i);
	}
	return cluster;
}

/**
 * The uv-attribute index nearest to (u, v), or -1 when nothing is within
 * `radius` (both in UV units, so the caller converts its pixel tolerance).
 * Restricted to the given slot's triangles so a hidden slot can't be grabbed.
 * @param {any} object @param {number} slot @param {number} u @param {number} v @param {number} radius
 * @param {Set<number>|null} [onlyTris] UV5 face scope
 */
export function nearestUvIndex(object, slot, u, v, radius, onlyTris = null) {
	let best = -1;
	let bestDist = radius * radius;
	for (const tri of uvTriangles(object, slot, onlyTris))
		tri.corners.forEach((corner, c) => {
			const du = corner[0] - u;
			const dv = corner[1] - v;
			const dist = du * du + dv * dv;
			if (dist <= bestDist) {
				bestDist = dist;
				best = tri.indices[c];
			}
		});
	return best;
}

/**
 * Grow a set of uv indices to the full welded cluster of each member. Selecting
 * or marquee-hitting one corner has to take its co-located twins with it, or a
 * drag tears the mapping at every seam.
 * @param {any} geometry @param {Iterable<number>} indices
 * @param {Set<number>|null} [scope] UV5: weld only within these uv indices
 * @returns {number[]}
 */
export function expandClusters(geometry, indices, scope = null) {
	/** @type {Set<number>} */
	const out = new Set();
	for (const i of indices) {
		if (out.has(i)) continue;
		for (const j of weldedCluster(geometry, i, scope)) out.add(j);
	}
	return [...out];
}

/**
 * Every uv index of `slot` inside an axis-aligned UV-space rect (box select).
 * Corners exactly on the edge count as inside.
 * @param {any} object @param {number} slot
 * @param {{u0: number, v0: number, u1: number, v1: number}} rect
 * @param {Set<number>|null} [onlyTris] UV5 face scope
 * @returns {number[]}
 */
export function uvIndicesInRect(object, slot, rect, onlyTris = null) {
	const uMin = Math.min(rect.u0, rect.u1);
	const uMax = Math.max(rect.u0, rect.u1);
	const vMin = Math.min(rect.v0, rect.v1);
	const vMax = Math.max(rect.v0, rect.v1);
	/** @type {Set<number>} */
	const hit = new Set();
	for (const tri of uvTriangles(object, slot, onlyTris))
		tri.corners.forEach((corner, c) => {
			if (corner[0] >= uMin && corner[0] <= uMax && corner[1] >= vMin && corner[1] <= vMax)
				hit.add(tri.indices[c]);
		});
	return [...hit];
}

/**
 * Every uv index of `slot` inside a freehand polygon (lasso select), by the
 * even-odd ray-crossing rule. `polygon` is [[u,v], ...] and is treated as
 * closed. Fewer than 3 points selects nothing.
 * @param {any} object @param {number} slot @param {number[][]} polygon
 * @param {Set<number>|null} [onlyTris] UV5 face scope
 * @returns {number[]}
 */
export function uvIndicesInPolygon(object, slot, polygon, onlyTris = null) {
	if (!polygon || polygon.length < 3) return [];
	/** @type {Set<number>} */
	const hit = new Set();
	for (const tri of uvTriangles(object, slot, onlyTris))
		tri.corners.forEach((corner, c) => {
			if (pointInPolygon(corner[0], corner[1], polygon)) hit.add(tri.indices[c]);
		});
	return [...hit];
}

/** even-odd point-in-polygon @param {number} u @param {number} v @param {number[][]} poly */
function pointInPolygon(u, v, poly) {
	let inside = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const [ui, vi] = poly[i];
		const [uj, vj] = poly[j];
		// does the edge straddle the horizontal ray, and is the crossing to the right?
		if (vi > v !== vj > v && u < ((uj - ui) * (v - vi)) / (vj - vi) + ui) inside = !inside;
	}
	return inside;
}

/** stage 4: the running seam unwrap (UV editor shows "island n of m" and a Cancel button) */
export const seamUnwrapProgress = writable(/** @type {{ uuid: string, done: number, total: number } | null} */ (null));
/** @type {AbortController|null} */
let seamUnwrapRun = null;
/** cancel the running seam unwrap: nothing is written */
export function cancelSeamUnwrap() {
	seamUnwrapRun?.abort();
}

/**
 * Run an unwrap backend over a mesh (or just the faces picked in Edit Mesh) and
 * commit the result.
 *
 * Scoped unwrap only rewrites the picked triangles' UVs and leaves every other face
 * exactly as it was — which is what makes it safe to unwrap one part of a model.
 * @param {string} uuid @param {string} backend @param {any} [options]
 * @param {Set<number>|null} [onlyTris]
 * @returns {Promise<boolean>}
 */
export async function unwrapObject(uuid, backend, options = {}, onlyTris = null) {
	const object = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	if (!object) return false;
	const editable = uvEditable(object);
	if (!editable.ok) {
		showToast(editable.reason);
		return false;
	}
	const triangles = readTriangles(object.geometry);
	// the backend sees only the faces in scope, but indices must map back to the FULL
	// triangle list so the commit can leave the rest untouched
	/** @type {number[]} */
	const targets = [];
	/** @type {any[]} */
	const faces = [];
	triangles.forEach((/** @type {any} */ tri, /** @type {number} */ i) => {
		if (onlyTris && !onlyTris.has(i)) return;
		targets.push(i);
		faces.push({ corners: [tri[0], tri[1], tri[2]], tri: i });
	});
	if (!faces.length) return false;
	// stage 4 (fw-mesh-features): the seams backend reads the geometry's marks, runs in a worker with
	// progress and Cancel, and says in words what it left alone
	/** @type {AbortController|null} */
	let controller = null;
	if (backend === 'seams') {
		controller = new AbortController();
		seamUnwrapRun = controller;
		seamUnwrapProgress.set({ uuid, done: 0, total: 0 });
		options = {
			...options,
			geometry: object.geometry,
			scoped: !!onlyTris,
			signal: controller.signal,
			onProgress: (/** @type {number} */ done, /** @type {number} */ total) => seamUnwrapProgress.set({ uuid, done, total })
		};
	}
	// AWAIT: a module backend may be wasm-backed and asynchronous (the P12 seam). A built-in
	// projection returns synchronously and awaiting it costs one microtask.
	/** @type {any} */
	let result;
	try {
		result = await unwrap(backend, faces, options);
	} finally {
		if (controller && seamUnwrapRun === controller) {
			seamUnwrapRun = null;
			seamUnwrapProgress.set(null);
		}
	}
	const report = result?.report ?? null;
	options.onReport?.(report);
	if (report?.cancelled) {
		if (!options.quiet) showToast('Unwrap cancelled: nothing changed');
		return false;
	}
	if (report?.error) {
		showToast('Unwrap failed: ' + report.error);
		return false;
	}
	const wrote = result?.uvs?.some((/** @type {any} */ corners) => corners);
	if (report?.problems?.length && !options.quiet) showToast(report.problems.slice(0, 2).join('. ') + (report.problems.length > 2 ? ` (and ${report.problems.length - 2} more)` : ''));
	if (!result?.uvs?.length || !wrote) {
		if (!report?.problems?.length && !options.quiet) showToast(backend === 'seams' ? 'No seams to unwrap from: mark seams in Edit Mesh first' : 'That unwrap produced nothing');
		return false;
	}
	const before = readUvSnapshot(object);
	before.groups = before.groups ?? null;
	targets.forEach((triIndex, k) => {
		const corners = result.uvs[k];
		if (corners) triangles[triIndex].uv = corners.map((/** @type {number[]} */ pair) => [pair[0], pair[1]]);
	});
	const positions = trisToPositions(triangles);
	if (positions.length > MAX_SNAPSHOT) {
		showToast('That edit is too large to sync');
		return false;
	}
	const after = { positions, groups: trisToGroups(triangles), uvs: trisToUVs(triangles) };
	await loadFaceEdit(); // 102-boot-diet-2: an async caller commits synchronously, as before (agent tools read the result)
	uvCommit(uuid, before, after);
	if (backend === 'seams' && report && !report.problems?.length && !options.quiet) showToast(`Unwrapped ${report.solved} island${report.solved === 1 ? '' : 's'} from seams`);
	return true;
}

/**
 * UV4: assign TRIANGLES to a material slot.
 *
 * A triangle's slot lives in `geometry.groups`, which `readTriangles` reads onto each
 * triangle as `mi` and `trisToGroups` writes back — every mesh op already carries
 * `mi` through, but nothing ever SET it, so there was no way to say "these faces use
 * material 2". This writes it and commits through the same meshgeo triple every mesh
 * op uses, so replication, undo and persistence come free: positions are unchanged,
 * only the groups differ.
 *
 * The object must already have the slot (see `addMaterialSlot`) — three renders slot
 * N by walking the groups, so pointing a group at a material that does not exist
 * would draw nothing.
 * @param {string} uuid @param {Iterable<number>} tris triangle indices
 * @param {number} slot @returns {boolean}
 */
export function assignTrisToSlot(uuid, tris, slot) {
	const object = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	if (!object) return false;
	const slots = materialsOf(object);
	if (slot < 0 || slot >= slots.length) {
		showToast('That object has no material slot ' + slot);
		return false;
	}
	const wanted = new Set(tris);
	if (!wanted.size) return false;
	const before = readUvSnapshot(object);
	// `trisToGroups` returns NULL when every triangle is slot 0 — meaning "no groups
	// needed", which is true for a single material but NOT here: on undo,
	// applyMeshGeo would see no groups and fall back to carrying the CURRENT
	// (post-assign) ones over, so the assignment would not be undone at all. Make
	// the all-slot-0 state explicit instead.
	before.groups = before.groups ?? [{ start: 0, count: before.positions.length / 3, materialIndex: 0 }];
	const triangles = readTriangles(object.geometry);
	let changed = 0;
	triangles.forEach((/** @type {any} */ tri, /** @type {number} */ i) => {
		if (!wanted.has(i) || (tri.mi || 0) === slot) return;
		tri.mi = slot;
		changed++;
	});
	if (!changed) return false;
	const positions = trisToPositions(triangles);
	if (positions.length > MAX_SNAPSHOT) {
		showToast('That edit is too large to sync');
		return false;
	}
	// 107b-faces: the same rule for the AFTER state — every face moved back onto slot 0 made `trisToGroups` answer null,
	// the applier then carried the OLD groups over, and the move never landed (here or on a peer)
	const after = { positions, groups: trisToGroups(triangles) ?? [{ start: 0, count: positions.length / 3, materialIndex: 0 }], uvs: trisToUVs(triangles) };
	uvCommit(uuid, before, after);
	return true;
}

/** a full {positions, groups, uvs} snapshot of an object's current geometry —
 * the shape the meshgeo wire message and the 'meshgeo' history kind both take
 * @param {any} object */
export function readUvSnapshot(object) {
	const tris = readTriangles(object.geometry);
	return { positions: trisToPositions(tris), groups: trisToGroups(tris), uvs: trisToUVs(tris) };
}

// --- drag session -----------------------------------------------------------
// A gesture is: beginUvDrag (snapshot the BEFORE) -> moveUvCluster xN (write the
// attribute in place for local feedback) -> endUvDrag (commit once). Positions
// never move, so there is no live preview broadcast: peers would pay a full
// snapshot per frame to watch a mapping they cannot see mid-drag. They get the
// result the moment the gesture ends.

/** @type {{uuid: string, before: any, uv: any} | null} */
let dragSession = null;

/**
 * Open a drag gesture on `uuid`. Stashes the BEFORE snapshot and the uv
 * attribute we are about to mutate — if a remote meshgeo or an undo swaps the
 * geometry mid-drag, `moveUvCluster` sees a different attribute object and
 * abandons the gesture rather than writing into a detached buffer.
 * @param {string} uuid @returns {boolean}
 */
export function beginUvDrag(uuid) {
	const object = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	if (!object || !uvEditable(object).ok) return false;
	dragSession = { uuid, before: readUvSnapshot(object), uv: object.geometry.attributes.uv };
	return true;
}

/** is a drag gesture open? */
export function uvDragging() {
	return !!dragSession;
}

/**
 * Move a welded cluster by (du, dv) in UV space. Writes the attribute in place
 * and pokes objectsGroup so the texture visibly slides on the model while the
 * user drags — THREE trees aren't reactive, the poke is the only signal.
 * @param {any} object @param {number[]} indices @param {number} du @param {number} dv
 */
export function moveUvCluster(object, indices, du, dv) {
	const uv = object?.geometry?.attributes?.uv;
	if (!uv || !indices?.length) return false;
	// the geometry was swapped under us (remote commit / undo) — drop the gesture
	if (dragSession && dragSession.uv !== uv) {
		dragSession = null;
		return false;
	}
	for (const i of indices) uv.setXY(i, uv.getX(i) + du, uv.getY(i) + dv);
	uv.needsUpdate = true;
	pokeScene();
	return true;
}

/**
 * Close the gesture: swap the geometry to the edited snapshot locally, replicate
 * it, and record ONE undo entry for the whole drag. `applyMeshGeo` normalizes our
 * local geometry to the same index-expanded form peers and the undo replay hold,
 * so undo/redo round-trips exactly.
 * @param {string} uuid @returns {boolean} true when something was committed
 */
export function endUvDrag(uuid) {
	const session = dragSession;
	dragSession = null;
	if (!session || session.uuid !== uuid) return false;
	const object = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	if (!object) return false;
	const after = readUvSnapshot(object);
	if (!after.uvs || sameFloats(session.before.uvs, after.uvs)) return false;
	if (after.positions.length > MAX_SNAPSHOT) {
		showToast('That edit is too large to sync');
		return false;
	}
	uvCommit(uuid, session.before, after);
	return true;
}

/** abandon an open gesture without committing (Esc / target changed) */
export function cancelUvDrag() {
	dragSession = null;
}

/** @param {number[] | null} a @param {number[] | null} b */
function sameFloats(a, b) {
	if (!a || !b || a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 1e-7) return false;
	return true;
}

// --- UV3: texture painting --------------------------------------------------
// A stroke draws onto an OFFSCREEN CANVAS per (uuid, slot) that becomes the
// material's map while painting, so the brush shows up on the model live. Peers
// see the stroke through throttled `uvpaint` segments (the drawMode cadence) and
// converge on the real thing when the stroke COMMITS: the finished canvas is
// encoded once and sent through the existing `objectparams`/`map` path, so
// it persists, replicates to late joiners and undoes like any other texture.
// Per-stroke, not per-move: the encoded image is ~100-300 KB.

/** how many px the painting canvas is when a material has no texture yet */
const PAINT_CANVAS = 1024;
/** live-stroke broadcast interval (drawMode uses the same cadence) */
const PAINT_THROTTLE = 66;
/** a live stroke nobody finished is dropped after this (a peer vanished mid-drag) */
const STROKE_STALE_MS = 5000;

/** @type {Map<string, {canvas: any, texture: any, uuid: string, slot: number, seededFrom: string|null, flipY: boolean, previousMap: any}>} */
const paintCanvases = new Map();
/** @type {Map<string, {ts: number, uuid?: string, slot?: number}>} */
const liveUvStrokes = new Map();
/** 103 H2: live strokes a peer cancelled (a second finger landed), so a segment still decoding draws nothing */
const cancelledUvStrokes = new Set();
/** @type {{id: string, uuid: string, slot: number, before: string|null, sent: number, points: number[][], pmode: 'size'|'opacity'|'both'|'off'} | null} */
let paintStroke = null;
let strokeSeq = 0;

/** @param {string} uuid @param {number} slot */
const paintKey = (uuid, slot) => uuid + '#' + slot;

/** uv-peer-latency: the open (or re-seed) of a surface in progress, per key. Two segments landing while a seed
 * decodes used to re-seed twice, and the second wiped the first one's marks: they now queue on this. @type {Map<string, Promise<any>>} */
const surfaceInFlight = new Map();
/** uv-peer-latency: a newly applied map decoding (off the main thread) AHEAD of the next stroke on a kept surface
 * @type {Map<string, {url: string, image: Promise<any>, taken: boolean}>} */
const seedDecodes = new Map();

/**
 * The offscreen canvas for one (uuid, slot), SEEDED from the slot's current
 * texture so a stroke edits the existing image instead of replacing it, and
 * installed as the material's live map.
 *
 * Async on purpose: decoding the seed image is async, and a brush move that
 * lands before the seed finishes paints onto a blank canvas — which then commits
 * over the previous texture and DESTROYS it. (That is exactly what a second
 * stroke did: it wiped the first.) Callers must await this before the first
 * segment. `seededFrom` caches which image the canvas currently represents, so
 * stroke-after-stroke on the same slot needs no reseed at all.
 * @param {string} uuid @param {number} slot @returns {Promise<any>}
 */
function paintSurface(uuid, slot) {
	const key = paintKey(uuid, slot);
	const prior = surfaceInFlight.get(key);
	const run = (prior ? prior.catch(() => null) : Promise.resolve()).then(() => openSurface(uuid, slot));
	surfaceInFlight.set(key, run);
	const settle = () => {
		if (surfaceInFlight.get(key) === run) surfaceInFlight.delete(key);
	};
	run.then(settle, settle);
	return run;
}

/** paintSurface's body: one at a time per key (see surfaceInFlight) @param {string} uuid @param {number} slot @returns {Promise<any>} */
async function openSurface(uuid, slot) {
	const object = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	const material = materialAt(object, slot);
	if (!material) return null;
	const url = mapPreviewUrl(material);
	// An IMPORTED texture (GLB/OBJ) never went through applyMap, so there is no
	// dataURL to seed from — seed from the live texture's own image instead, or
	// the first stroke commits a blank white sheet OVER the model's texture.
	const live = url ? null : textureImageOf(object, slot);
	const seedKey = url ?? (live ? liveSeedKey(material) : null);
	const key = paintKey(uuid, slot);
	const existing = paintCanvases.get(key);
	// reuse only while it still represents the CURRENT image — an undo, a peer's
	// commit or a dropped image all change it out from under us.
	// 24-F1 (found on the way): when the slot has NO dataURL the seed key comes from
	// the live texture — and after the first segment of a peer's stroke the live
	// texture IS this entry's own CanvasTexture, so the key changed, the canvas was
	// re-seeded (white, from itself) and every earlier segment vanished: a receiver
	// showed only the LAST segment of a live stroke on an untextured slot. Our own
	// installed canvas is the current image by definition.
	if (existing && (existing.seededFrom === seedKey || material.map === existing.texture)) {
		// remember what we are about to cover, so a cancel can restore it. Must be
		// re-read per install, not kept from the first one: after a commit the
		// material wears applyMap's texture, and a stale previousMap would restore
		// something from two strokes ago.
		existing.previousMap = mapToRestore(material, existing);
		install(material, existing);
		return existing;
	}
	const canvas = existing?.canvas ?? document.createElement('canvas');
	// Match the SOURCE resolution (clamped) rather than always 1024, and keep its
	// ASPECT: a square canvas built from max(w,h) stretched a 2048x1024 albedo to
	// 2048x2048, doubling everything vertically.
	// uv-peer-latency: a decode started when the map arrived is taken over, not repeated
	const seedImage = url ? await seedFor(key, url) : live;
	const size = paintSize(seedImage);
	canvas.width = size.w;
	canvas.height = size.h;
	const ctx = canvas.getContext('2d');
	if (!ctx) return null;
	// a material with no texture starts WHITE, not transparent: painting on a
	// transparent sheet reads as painting on nothing once it is on the model
	ctx.fillStyle = '#ffffff';
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	// the canvas always holds the texture in IMAGE orientation (row 0 = image top);
	// which UV row that corresponds to is `flipY`'s business, handled per stroke
	if (seedImage) ctx.drawImage(seedImage, 0, 0, canvas.width, canvas.height);
	if (url) closeImage(seedImage);
	const source = material.map ?? null;
	const texture = existing?.texture ?? new THREE.CanvasTexture(canvas);
	texture.colorSpace = THREE.SRGBColorSpace;
	// inherit the sampler state of the texture we are about to replace, or an
	// imported map's flipY/wrap/repeat are silently rewritten by the brush
	copyTextureParams(source, texture);
	texture.needsUpdate = true;
	const entry = {
		canvas,
		texture,
		uuid,
		slot,
		seededFrom: seedKey,
		// false for imported (glTF) textures — the stroke mapping depends on it
		flipY: source ? source.flipY !== false : true,
		// so a cancelled stroke can put the model back exactly as it was
		previousMap: mapToRestore(material, existing)
	};
	paintCanvases.set(key, entry);
	install(material, entry);
	return entry;
}

/**
 * What a cancelled stroke should put back: whatever is on the material right now,
 * unless that is already OUR canvas texture (a re-install during the same session),
 * in which case the previously remembered map still stands.
 * @param {any} material @param {any} existing @returns {any}
 */
function mapToRestore(material, existing) {
	const current = material.map ?? null;
	if (current && current === existing?.texture) return existing?.previousMap ?? null;
	return current;
}

/** show the paint canvas on the model @param {any} material @param {any} entry */
function install(material, entry) {
	if (material.map !== entry.texture) {
		material.map = entry.texture;
		material.needsUpdate = true;
	}
	entry.texture.needsUpdate = true;
	pokeScene();
}

/** A live texture identifies its seed by uuid+version, so a blank canvas (seed
 * key null) is never mistaken for one seeded from the model's own texture.
 * @param {any} material @returns {string} */
function liveSeedKey(material) {
	return 'tex:' + material.map.uuid + ':' + material.map.version;
}

/**
 * The paint canvas size: the source texture's own resolution, clamped, so a commit
 * never silently downscales it — and its ASPECT, so a 2048x1024 albedo does not
 * come back square with everything doubled vertically.
 * @param {any} image @returns {{w: number, h: number}}
 */
function paintSize(image) {
	const sw = image?.width ?? 0;
	const sh = image?.height ?? 0;
	if (!sw || !sh) return { w: PAINT_CANVAS, h: PAINT_CANVAS };
	const clamp = (/** @type {number} */ n) => Math.min(Math.max(Math.round(n), 8), 4096);
	// scale the LONG side into range and carry the short side with it
	const longest = Math.max(sw, sh);
	const scale = longest > 2048 ? 2048 / longest : longest < 256 ? Math.min(256 / longest, 8) : 1;
	return { w: clamp(sw * scale), h: clamp(sh * scale) };
}

/**
 * uv-peer-latency: decode a stored map as an ImageBitmap from its bytes, which the browser decodes OFF the main
 * thread (an <img> handed to drawImage can decode on it). A blob: address, or a browser without
 * createImageBitmap, takes the <img> route. @param {string} url @returns {Promise<any>}
 */
async function decodeSeed(url) {
	if (url.startsWith('data:') && typeof createImageBitmap === 'function') {
		try {
			return await createImageBitmap(dataUrlBlob(url));
		} catch {
			// a format createImageBitmap refuses: the <img> below still tries
		}
	}
	return decodeImage(url);
}

/** @param {string} url a data: URL @returns {Blob} */
function dataUrlBlob(url) {
	const comma = url.indexOf(',');
	const head = url.slice(5, comma);
	const type = head.split(';')[0] || 'application/octet-stream';
	const body = url.slice(comma + 1);
	if (!head.endsWith(';base64')) return new Blob([decodeURIComponent(body)], { type });
	/** @type {any} */
	const U8 = Uint8Array;
	if (typeof U8.fromBase64 === 'function') return new Blob([U8.fromBase64(body)], { type });
	const bin = atob(body);
	const bytes = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
	return new Blob([bytes], { type });
}

/** release an ImageBitmap's pixels now (an <img> has nothing to close) @param {any} image */
function closeImage(image) {
	if (image && typeof image.close === 'function') image.close();
}

/** the seed for a re-seed: the decode already running for this url, else a new one @param {string} key @param {string} url */
function seedFor(key, url) {
	const job = seedDecodes.get(key);
	if (job && job.url === url) {
		job.taken = true;
		seedDecodes.delete(key);
		return job.image;
	}
	return decodeSeed(url);
}

/** is a peer's live stroke drawing on this surface right now? @param {string} key */
function liveStrokeOn(key) {
	const now = Date.now();
	for (const s of liveUvStrokes.values())
		if (s.uuid != null && paintKey(s.uuid, s.slot ?? 0) === key && now - s.ts < STROKE_STALE_MS) return true;
	return false;
}

/** run when the page is idle (bounded), so a big drawImage stays out of a frame that is busy @param {() => void} fn */
function whenIdle(fn) {
	/** @type {any} */
	const g = globalThis;
	if (typeof g.requestIdleCallback === 'function') g.requestIdleCallback(fn, { timeout: 250 });
	else setTimeout(fn, 0);
}

/**
 * uv-peer-latency: a NEW map landed on a slot whose paint surface we keep (a peer's commit, an undo). Decode it
 * off the main thread now and redraw the kept canvas from it while nobody paints, so the next live stroke takes
 * paintSurface's fast path and draws on arrival, instead of decoding the committed map first (150-450 ms late,
 * and a main-thread hitch on a big map). Only when the canvas is not on the material: a stroke in progress owns it.
 * @param {string} key @param {any} entry @param {any} object @param {number} slot @param {string} url
 */
function preseedSurface(key, entry, object, slot, url) {
	closeJob(seedDecodes.get(key));
	const job = { url, image: decodeSeed(url), taken: false };
	seedDecodes.set(key, job);
	job.image.then((image) =>
		whenIdle(() => {
			if (job.taken) return; // a re-seed took it over and draws it itself
			if (seedDecodes.get(key) === job) seedDecodes.delete(key);
			else return closeImage(image); // superseded (closeJob already closes; harmless twice)
			const material = materialAt(object, slot);
			const busy =
				(paintStroke && paintKey(paintStroke.uuid, paintStroke.slot) === key) || liveStrokeOn(key) || surfaceInFlight.has(key);
			if (!image || busy || paintCanvases.get(key) !== entry || mapPreviewUrl(material) !== url || material.map === entry.texture)
				return closeImage(image);
			const size = paintSize(image);
			const canvas = entry.canvas;
			if (canvas.width !== size.w || canvas.height !== size.h) {
				canvas.width = size.w;
				canvas.height = size.h;
			}
			const ctx = canvas.getContext('2d');
			if (!ctx) return closeImage(image);
			ctx.fillStyle = '#ffffff';
			ctx.fillRect(0, 0, canvas.width, canvas.height);
			ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
			closeImage(image);
			const source = material.map ?? null;
			copyTextureParams(source, entry.texture);
			entry.flipY = source ? source.flipY !== false : true;
			entry.texture.needsUpdate = true;
			entry.seededFrom = url;
			uvPaintTick.update((n) => n + 1);
		})
	);
}

/** drop a pending decode nobody will draw @param {{image: Promise<any>, taken: boolean}|undefined} job */
function closeJob(job) {
	if (job && !job.taken) job.image.then(closeImage);
}

/**
 * uv-peer-latency: forget a kept surface and give its memory back: the GPU texture now, the canvas pixels now when
 * `zero` (its object is gone, nobody can still draw on it), else when nothing holds the canvas any more (a mesh
 * paint stroke still open on it keeps drawing and committing as before).
 * @param {string} key @param {boolean} [zero]
 */
function freeSurface(key, zero = false) {
	const entry = paintCanvases.get(key);
	closeJob(seedDecodes.get(key));
	seedDecodes.delete(key);
	if (!entry) return;
	paintCanvases.delete(key);
	const material = materialAt(get(objectsGroup)?.getObjectByProperty('uuid', entry.uuid), entry.slot);
	if (material?.map !== entry.texture) entry.texture?.dispose?.();
	if (!zero) return;
	entry.canvas.width = 0;
	entry.canvas.height = 0;
}

/** free the surfaces of objects no longer in the scene (deleted, or a scene switch) */
function pruneSurfaces() {
	const group = get(objectsGroup);
	for (const [key, entry] of [...paintCanvases])
		if (!group?.getObjectByProperty('uuid', entry.uuid)) freeSurface(key, true);
}

let pruneQueued = false;
function queuePrune() {
	if (pruneQueued) return;
	pruneQueued = true;
	setTimeout(() => {
		pruneQueued = false;
		pruneSurfaces();
	}, 0);
}

onMapApplied((object, slot, url) => {
	queuePrune();
	const key = paintKey(object?.uuid, slot);
	const entry = paintCanvases.get(key);
	if (!entry) return; // never painted here: nothing kept to keep current
	// the map went: free it, unless our own stroke is open on it (it commits over the cleared slot, as before)
	if (url == null) return paintStroke && paintKey(paintStroke.uuid, paintStroke.slot) === key ? undefined : freeSurface(key);
	if (entry.seededFrom === url) return; // our own commit: the canvas already IS this image
	preseedSurface(key, entry, object, slot, url);
});

/** @type {any} */
let watchedGroup = null;
objectsGroup.subscribe((group) => {
	if (group === watchedGroup) return;
	watchedGroup?.removeEventListener?.('childremoved', queuePrune);
	watchedGroup = group;
	group?.addEventListener?.('childremoved', queuePrune);
	if (paintCanvases.size) queuePrune();
});

/** uv-peer-latency (test hook + the memory statement): the kept paint surfaces and their canvas pixel bytes. The
 * GPU copy is the same size again (x1.33 with mipmaps) while a surface is the material's map.
 * @returns {{count: number, bytes: number, seeded: number, pending: number}} */
export function paintSurfaceStats() {
	let bytes = 0;
	for (const e of paintCanvases.values()) bytes += e.canvas.width * e.canvas.height * 4;
	return { count: paintCanvases.size, bytes, seeded: [...paintCanvases.values()].filter((e) => e.seededFrom).length, pending: seedDecodes.size };
}

/** @param {string} url @returns {Promise<any>} */
function decodeImage(url) {
	return new Promise((resolve) => {
		const image = new Image();
		image.onload = () => resolve(image);
		image.onerror = () => resolve(null);
		image.src = url;
	});
}

/**
 * Where a UV `v` lands on the paint canvas, which always holds the texture in
 * IMAGE orientation (row 0 = image top).
 *
 * `flipY` decides which image row a `v` samples, so it decides where a brush must
 * write. With three's default `flipY = true` the image is flipped at upload, so
 * v = 1 is the image top and canvas y = (1 - v) * h. An IMPORTED glTF texture is
 * `flipY = false` — no flip, so v = 0 is the image top and canvas y = v * h.
 * Painting a GLB with the flipY=true mapping wrote every stroke into the mirrored
 * half of the image. (Verified by the quadrant assertion in uv-texture-params:
 * reasoning alone had this backwards.)
 * @param {any} entry @param {number} v
 */
function canvasY(entry, v) {
	return (entry.flipY === false ? v : 1 - v) * entry.canvas.height;
}

/** Draw one segment in UV space onto a surface.
 * @param {any} entry @param {number[]} from @param {number[]} to
 * @param {string} color @param {number} size */
/**
 * One segment of a stroke. 24-F1: a point is `[u, v, w?]` where `w` is a pressure
 * factor in 0..1 and ABSENT means 1 — so a mouse stroke's wire is byte-identical to
 * before and an older peer indexing [0]/[1] ignores it. The segment takes its
 * factor from its END point: width for `pmode` 'size' (default), alpha for 'opacity'.
 * @param {any} entry @param {number[]} from @param {number[]} to @param {string} color
 * @param {number} size @param {'size'|'opacity'|'both'|'off'} [pmode]
 */
function strokeSegment(entry, from, to, color, size, pmode = 'size') {
	const ctx = entry.canvas.getContext('2d');
	if (!ctx) return;
	const w = pmode === 'off' ? 1 : Number.isFinite(to[2]) ? to[2] : 1;
	const factor = pressureFactor(w);
	ctx.strokeStyle = color;
	ctx.lineWidth = pmode === 'opacity' ? size : size * factor;
	ctx.globalAlpha = pmode === 'opacity' ? factor : 1;
	ctx.lineCap = 'round';
	ctx.lineJoin = 'round';
	ctx.beginPath();
	ctx.moveTo(from[0] * entry.canvas.width, canvasY(entry, from[1]));
	ctx.lineTo(to[0] * entry.canvas.width, canvasY(entry, to[1]));
	ctx.stroke();
	ctx.globalAlpha = 1;
	entry.texture.needsUpdate = true;
	// canvas pixels are not reactive: the UV editor redraws off this tick
	uvPaintTick.update((n) => n + 1);
}

/** a stroke whose canvas is still loading: what the pointer did meanwhile, played when it is ready
 * @type {{moves: any[][], end: [string, number] | null, gone?: boolean} | null} */
let opening = null;

/**
 * Open a paint stroke on one material slot. The canvas has to carry the existing texture first (or the stroke
 * commits a blank image over it), so this takes a moment: moves and the lift of a pointer that was faster are
 * kept and played once it is ready. `first` = the arguments of the first dab (paintMove's).
 * @param {string} uuid @param {number} slot @param {[number, number, string, number, number?] | null} [first]
 * @returns {Promise<boolean>}
 */
export async function beginPaintStroke(uuid, slot = 0, first = null) {
	const object = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	const material = materialAt(object, slot);
	if (!material || !('map' in material) || refusePart(object)) return false;
	/** @type {{moves: any[][], end: [string, number] | null, gone?: boolean}} */
	const mine = (opening = { moves: first ? [first] : [], end: null });
	const ready = await paintSurface(uuid, slot);
	const current = opening === mine;
	if (current) opening = null;
	// given up meanwhile, or another press took over while this pointer was still down
	if (!ready || mine.gone || (!current && !mine.end) || paintStroke) return false;
	strokeSeq++;
	paintStroke = {
		id: (get(peers)?.peer?.id ?? 'local') + ':' + strokeSeq,
		uuid,
		slot,
		before: material.userData?.mapDataUrl ?? null,
		sent: 0,
		points: [],
		pmode: get(uvPenPressure) // 24-F1: fixed for the stroke, so its segments agree
	};
	for (const move of mine.moves) paintMove(.../** @type {[number, number, string, number, number?]} */ (move));
	if (mine.end) endPaintStroke(...mine.end);
	return true;
}

/**
 * 102 M6: the base-colour paint surface for meshPaint.js — the SAME canvas this module paints, so a brush stroke
 * from either painter, the UV editor's live backdrop and the next stroke all see one image. Async for the reason
 * paintSurface is. @param {string} uuid @param {number} [slot] @returns {Promise<any>}
 */
export function openColorSurface(uuid, slot = 0) {
	return paintSurface(uuid, slot);
}

/** 102 M6: forget a colour surface (meshPaint cancelled a stroke on it) @param {string} uuid @param {number} [slot] */
export function dropColorSurface(uuid, slot = 0) {
	paintCanvases.delete(paintKey(uuid, slot));
}

/** 102 M6: the shared encoder and pressure curve, so both painters commit and taper alike */
export { canvasToDataUrl as encodePaintCanvas, pressureFactor as paintPressureFactor };

/** is a stroke open? */
export function painting() {
	return !!paintStroke;
}

let lastPaintSend = 0;

/**
 * Extend the open stroke to (u, v): draws locally and streams the unsent tail to
 * peers on a throttle. @param {number} u @param {number} v
 * @param {string} color @param {number} size
 * @param {number} [w] 24-F1: pen pressure 0..1; omitted (or 1, or the pref off) stores
 *   a plain `[u, v]` — the wire stays byte-identical for a mouse
 */
export function paintMove(u, v, color, size, w) {
	if (!paintStroke) {
		if (opening && !opening.end) opening.moves.push([u, v, color, size, w]);
		return false;
	}
	const entry = paintCanvases.get(paintKey(paintStroke.uuid, paintStroke.slot));
	if (!entry) return false;
	const previous = paintStroke.points[paintStroke.points.length - 1];
	const pressured = paintStroke.pmode !== 'off' && typeof w === 'number' && Number.isFinite(w) && w < 1;
	const point = pressured && typeof w === 'number' ? [u, v, Math.max(0, Math.min(1, Math.round(w * 1000) / 1000))] : [u, v];
	paintStroke.points.push(point);
	if (previous) strokeSegment(entry, previous, point, color, size, paintStroke.pmode);
	pokeScene();
	const now = performance.now();
	if (now - lastPaintSend < PAINT_THROTTLE) return true;
	lastPaintSend = now;
	flushStroke(color, size);
	return true;
}

/** send the points peers have not seen yet (small plain arrays — no raw-bytes
 * need, unlike a geometry snapshot) @param {string} color @param {number} size */
function flushStroke(color, size) {
	if (!paintStroke) return;
	// include the last SENT point so the receiver's line continues unbroken
	const start = Math.max(paintStroke.sent - 1, 0);
	const seg = paintStroke.points.slice(start);
	if (seg.length < 2) return;
	paintStroke.sent = paintStroke.points.length;
	/** @type {any} */
	const peer = get(peers);
	peer?.send({
		type: 'uvpaint',
		id: paintStroke.id,
		uuid: paintStroke.uuid,
		...(paintStroke.slot ? { slot: paintStroke.slot } : {}),
		seg,
		color,
		size,
		// 24-F1: only the non-default mode travels (rule 6: absent when it does not apply)
		...(paintStroke.pmode === 'opacity' ? { pmode: 'opacity' } : {})
	});
}

/**
 * Close the stroke: flush the tail, then COMMIT the canvas as the slot's texture
 * through the existing replicated map path — one undo entry for the stroke.
 * @param {string} color @param {number} size @returns {boolean} committed
 */
export function endPaintStroke(color, size) {
	const stroke = paintStroke;
	if (!stroke) {
		if (opening) opening.end ??= [color, size];
		return false;
	}
	flushStroke(color, size);
	/** @type {any} */
	const peer = get(peers);
	peer?.send({ type: 'uvpaintend', id: stroke.id });
	paintStroke = null;
	if (stroke.points.length < 1) return false;
	const entry = paintCanvases.get(paintKey(stroke.uuid, stroke.slot));
	const object = get(objectsGroup)?.getObjectByProperty('uuid', stroke.uuid);
	if (!entry || !object) return false;
	// a tap has no line to draw: it is one round dot (at the lift, so a stroke's start is not drawn twice)
	if (stroke.points.length === 1) strokeSegment(entry, stroke.points[0], stroke.points[0], color, size, stroke.pmode);
	const dataURL = canvasToDataUrl(entry.canvas);
	recordMaterialChange(stroke.uuid, 'map', null, stroke.before, dataURL, stroke.slot);
	applyMap(object, dataURL, stroke.slot);
	peer?.send({
		type: 'objectparams',
		parameter: 'map',
		uuid: stroke.uuid,
		map: dataURL,
		...(stroke.slot ? { slot: stroke.slot } : {})
	});
	// KEEP the canvas: its pixels already ARE the committed image, so the next
	// stroke reuses it with no decode and no reseed race. Marking what it now
	// represents is what lets paintSurface trust it (and re-seed when an undo or
	// a peer's commit changes the texture underneath).
	entry.seededFrom = dataURL;
	return true;
}

/**
 * Abandon an open stroke without committing, and put the model back: installing
 * the paint canvas REPLACED `material.map`, so bailing out used to leave the
 * CanvasTexture (with the brush marks, and previously with rewritten sampler
 * state) on the material with nothing ever committed.
 */
export function cancelPaintStroke() {
	if (opening) opening.gone = true;
	const stroke = paintStroke;
	paintStroke = null;
	if (!stroke) return;
	// 103 H2: peers already drawing it put their map back too (an older peer keeps the preview until the slot's
	// next commit, which replaces the whole image)
	if (stroke.sent > 0) {
		/** @type {any} */
		const peer = get(peers);
		peer?.send({ type: 'uvpaintend', id: stroke.id, cancel: 1 });
	}
	const entry = paintCanvases.get(paintKey(stroke.uuid, stroke.slot));
	const object = get(objectsGroup)?.getObjectByProperty('uuid', stroke.uuid);
	const material = materialAt(object, stroke.slot);
	if (!entry || !material) return;
	if (material.map === entry.texture) {
		material.map = entry.previousMap ?? null;
		material.needsUpdate = true;
		pokeScene();
	}
	// the canvas now disagrees with the material — drop it so the next stroke
	// re-seeds from whatever is actually on the model
	paintCanvases.delete(paintKey(stroke.uuid, stroke.slot));
}

/** webp when the browser can encode it, else jpeg — the downscaleImage rule
 * @param {any} canvas */
function canvasToDataUrl(canvas) {
	const webp = canvas.toDataURL('image/webp', 0.85);
	return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', 0.9);
}

/**
 * Receive side: draw a peer's live stroke segments. The committed `map` message
 * that follows overwrites this, so a dropped segment self-heals.
 * @param {any} data
 */
export async function applyUvPaint(data) {
	const slot = data?.slot ?? 0;
	const entry = await paintSurface(data?.uuid, slot);
	if (!entry) return;
	const seg = data.seg ?? [];
	// 24-F1: a point may carry a third number (pen pressure); the sender's mode rides
	// `pmode` when it is not the default
	const pmode = data.pmode === 'opacity' ? 'opacity' : 'size';
	if (cancelledUvStrokes.has(data.id)) return;
	for (let i = 1; i < seg.length; i++)
		strokeSegment(entry, seg[i - 1], seg[i], data.color ?? '#000000', data.size ?? 16, pmode);
	liveUvStrokes.set(data.id, { ts: Date.now(), uuid: data.uuid, slot });
	pokeScene();
}

/** Receive side: a peer finished a stroke — or CANCELLED it (103 H2: `cancel`), which puts the map back.
 * @param {any} data */
export function applyUvPaintEnd(data) {
	const live = liveUvStrokes.get(data?.id);
	liveUvStrokes.delete(data?.id);
	if (!data?.cancel) return;
	cancelledUvStrokes.add(data.id);
	if (cancelledUvStrokes.size > 64) cancelledUvStrokes.delete(cancelledUvStrokes.values().next().value);
	if (!live?.uuid) return;
	const slot = live.slot ?? 0;
	// our own open stroke on that slot keeps the canvas: the peer's marks go when either side commits
	if (paintStroke && paintStroke.uuid === live.uuid && paintStroke.slot === slot) return;
	const key = paintKey(live.uuid, slot);
	const entry = paintCanvases.get(key);
	const material = materialAt(get(objectsGroup)?.getObjectByProperty('uuid', live.uuid), slot);
	if (!entry || !material) return;
	if (material.map === entry.texture) {
		material.map = entry.previousMap ?? null;
		material.needsUpdate = true;
		pokeScene();
	}
	paintCanvases.delete(key);
	uvPaintTick.update((n) => n + 1);
}

/** how many live remote strokes we are tracking (test hook) */
export function liveStrokeCount() {
	return liveUvStrokes.size;
}

/**
 * The live paint canvas for one slot, for the UV editor to draw as its backdrop.
 *
 * Without this the UV view showed a stroke only on RELEASE: the backdrop is
 * decoded from `userData.mapDataUrl`, which only changes when the stroke commits,
 * while the 3D model (and a peer) sees the CanvasTexture updating per dab. The
 * canvas is only trustworthy while it represents the current image — mid-stroke
 * (it is the truth) or right after a commit (`seededFrom` matches). After an undo
 * or someone else's commit it is stale, so the caller falls back to the decoded
 * image until the next stroke re-seeds it.
 * @param {string|undefined|null} uuid @param {number} slot @returns {any}
 */
export function paintPreviewCanvas(uuid, slot = 0) {
	if (!uuid) return null;
	const entry = paintCanvases.get(paintKey(uuid, slot));
	if (!entry) return null;
	if (paintStroke && paintStroke.uuid === uuid && paintStroke.slot === slot) return entry.canvas;
	const material = materialAt(get(objectsGroup)?.getObjectByProperty('uuid', uuid), slot);
	const url = material?.userData?.mapDataUrl ?? null;
	return entry.seededFrom === url ? entry.canvas : null;
}

/** a monotonic counter bumped on every dab, local or remote — the UV editor
 * redraws off this, because canvas pixels are not reactive state */
export const uvPaintTick = writable(0);

// ---- texture tools ---------------------------------------------------------

/** the slot's texture size + a rough VRAM figure (RGBA plus ~33% for the mip chain)
 * @param {any} object @param {number} slot
 * @returns {{w: number, h: number, bytes: number}|null} */
export function textureInfo(object, slot = 0) {
	const image = textureImageOf(object, slot);
	if (!image) return null;
	const w = image.width ?? 0;
	const h = image.height ?? 0;
	if (!w || !h) return null;
	return { w, h, bytes: Math.round(w * h * 4 * 1.33) };
}

/**
 * Resize a slot's texture and commit it like any other texture change: replicated,
 * one undo entry, persisted (user decision). `longest` caps the LONG side and the
 * short side follows, so a non-square texture keeps its aspect.
 * @param {string} uuid @param {number} slot @param {number} longest
 * @returns {Promise<boolean>}
 */
export async function resizeSlotTexture(uuid, slot, longest) {
	const object = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	const material = materialAt(object, slot);
	const source = textureImageOf(object, slot);
	if (!material || !source) {
		showToast('That slot has no texture to resize');
		return false;
	}
	const scale = longest / Math.max(source.width, source.height);
	const w = Math.max(Math.round(source.width * scale), 1);
	const h = Math.max(Math.round(source.height * scale), 1);
	if (w === source.width && h === source.height) return false;
	const canvas = document.createElement('canvas');
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext('2d');
	if (!ctx) return false;
	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(source, 0, 0, w, h);
	const before = material.userData?.mapDataUrl ?? null;
	const dataURL = canvasToDataUrl(canvas);
	// a stale paint canvas would still hold the OLD resolution
	paintCanvases.delete(paintKey(uuid, slot));
	recordMaterialChange(uuid, 'map', null, before, dataURL, slot);
	applyMap(object, dataURL, slot);
	/** @type {any} */
	const peer = get(peers);
	peer?.send({
		type: 'objectparams',
		parameter: 'map',
		uuid,
		map: dataURL,
		...(slot ? { slot } : {})
	});
	showToast('Texture resized to ' + w + 'x' + h);
	return true;
}

/**
 * A LOCAL-ONLY UV test grid.
 *
 * Driven through `scene.overrideMaterial`, following the viewMode wireframe precedent
 * exactly — a per-material map swap would LEAK: the object sync and autosave both
 * serialize `material.map`, so a peer joining (or an autosave taken) while the
 * checker was on would bake the checker into the scene, and `userData.mapDataUrl`
 * would still claim the real texture. Scene-wide is the honest trade for never
 * corrupting anyone's asset.
 * @type {import('svelte/store').Writable<boolean>}
 */
export const uvCheckerOn = writable(false);

/** @type {any} */ let checkerMaterial = null;

/** the checker texture: RepeatWrapping matters — CanvasTexture defaults to
 * ClampToEdge, so a UV outside 0..1 would smear instead of tiling (the same default
 * that made painting a GLB break its tiling) */
function checkerTexture(size = 512, cells = 8) {
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = size;
	const ctx = canvas.getContext('2d');
	if (!ctx) return null;
	const step = size / cells;
	for (let y = 0; y < cells; y++)
		for (let x = 0; x < cells; x++) {
			const dark = (x + y) % 2 === 0;
			ctx.fillStyle = dark ? '#3d4653' : '#d7dde6';
			ctx.fillRect(x * step, y * step, step, step);
		}
	// a thin border per cell reads the stretch direction at a glance
	ctx.strokeStyle = 'rgba(255,120,26,0.9)';
	ctx.lineWidth = Math.max(size / 256, 1);
	for (let i = 0; i <= cells; i++) {
		ctx.beginPath();
		ctx.moveTo(i * step, 0);
		ctx.lineTo(i * step, size);
		ctx.moveTo(0, i * step);
		ctx.lineTo(size, i * step);
		ctx.stroke();
	}
	const texture = new THREE.CanvasTexture(canvas);
	texture.colorSpace = THREE.SRGBColorSpace;
	texture.wrapS = THREE.RepeatWrapping;
	texture.wrapT = THREE.RepeatWrapping;
	return texture;
}

/**
 * Apply / clear the checker override. The caller passes the scene so this module
 * stays free of scene-store plumbing.
 * @param {any} scene @param {boolean} on
 */
export function applyUvChecker(scene, on) {
	if (!scene) return;
	if (on) {
		if (!checkerMaterial) {
			const map = checkerTexture();
			checkerMaterial = new THREE.MeshBasicMaterial({ map });
		}
		scene.overrideMaterial = checkerMaterial;
	} else if (scene.overrideMaterial === checkerMaterial) {
		scene.overrideMaterial = null;
	}
}

/**
 * Does the slot's texture sample v = 0 from the image's TOP row? True for an
 * imported glTF texture (`flipY = false`).
 *
 * The editor draws the UV square with v UP (v = 1 at the top), so a flipY=true
 * texture's image can be blitted as-is, while a flipY=false one has to be drawn
 * vertically FLIPPED for the backdrop to agree with where the model samples.
 * @param {any} object @param {number} slot @returns {boolean}
 */
export function slotFlipsV(object, slot = 0) {
	return materialsOf(object)[slot]?.map?.flipY === false;
}

// A peer that vanished mid-stroke never sends its `uvpaintend`, so sweep stale
// entries (drawMode's pattern). Stroke-keyed, so no handleDisconnected hook.
if (typeof window !== 'undefined')
	setInterval(() => {
		const now = Date.now();
		for (const [id, stroke] of liveUvStrokes)
			if (now - stroke.ts > STROKE_STALE_MS) liveUvStrokes.delete(id);
	}, STROKE_STALE_MS);

/**
 * 99 K2: a UV edit's commit — faceEdit's one commit on the object, with this editor's message
 * (no colours, no topology: `wireFaces: 'none'`). The caller already applied its own size cap.
 * @param {string} uuid @param {any} before @param {{positions: number[], groups: any[] | null, uvs: number[] | null}} after
 */
export function uvCommit(uuid, before, after) {
	const c = /** @type {const} */ ({ uuid, apply: 'object', before, after, record: 'entry', cap: false, wireFaces: 'none' });
	// 102-boot-diet-2: the commit is the face editor's (a lazy chunk). Loaded (the editor prefetches it at idle) it
	// runs now and returns the entry, as before; else it runs in order once loaded (no caller reads the entry then)
	const fe = faceEditNow();
	if (fe) return fe.commitMesh(c);
	void withFaceEdit((m) => m.commitMesh(c));
	return null;
}
