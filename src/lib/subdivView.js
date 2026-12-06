// fw-mesh-features stage 1: the DERIVED SURFACE of a subdivided object (DESIGN 4.2 as changed by AUDIT.md).
//
// The cage stays `object.geometry`. The surface is a mesh at SCENE ROOT, outside objectsGroup (the `__waterVisual`
// precedent), so no serialiser, outliner, clone, bake, raycast or physics walker ever sees it. It is drawn from the
// scene render bracket (lod.js / waterRuntime chain scene.onBeforeRender / onAfterRender): before each render every
// surface takes its cage's world matrix, visibility, layers, material and shadow flags, a cage whose geometry changed
// is rebuilt, and the CAGE's draw is emptied (drawRange.count = 0) until the bracket closes. Nothing is ever written
// to a saved field: raycast, Box3, edit tools and every serialiser see the full cage between renders.
//
// Rides the lazy mesh-operators chunk (meshOps/index.js re-exports it); subdivProp.js is the eager half.

import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalScene } from '../stores/sceneStore';
import { fromBufferGeometry, storedPartition } from './meshKernel/geometry.js';
import { derivedFacesOf } from './triFrameEdit';
import { storeFaces } from './meshTopology';
import { buildRefiner, evaluate, computeNormals, cageCornerValues, evaluateCorners, refinerBytesEstimate } from './meshKernel/subdiv.js';
import { frameTaps, keepingFullQuality, autoQuality } from './qualityGovernor';
import { session as editSession } from './editSessionState';
import { beginHistoryBatch, endHistoryBatch, historyBatchOpen } from './history';

// Stage 2 (DESIGN 4.2 Edit Mesh, 8.2 step 2): LIVE CAGE EDITING. A change of the cage's POSITIONS only (a grab, a
// vertex drag, a scrub writing in place) re-reads the moved cage columns, evaluates only the rows that read them
// (refiner.affectedRows) and rewrites the surface buffers in place: no refiner rebuild. Anything else (index, stored
// partition, uv, level, a weld that split) rebuilds. Edit tools pick and draw on the cage; the surface follows.
// THE PREVIEW LOWERS ITSELF: the judged frames the quality governor sees (qualityGovernor.frameTaps) drive a small
// governor here; frames over budget while a surface is drawn take the shown level down one (never below 1), calm
// frames bring it back, with a hold between steps and a flap lock. Its words and toast are auto quality's
// ("lowered to keep it smooth", subdivLowered -> AutoQualityNotice); "Keep full quality" and Auto quality off stop it.

/** display budgets (DESIGN 4.3): refined quads per object, and the stencil memory cap */
export const QUAD_BUDGET = { desktop: 160_000, light: 40_000 };
export const STENCIL_BYTES_MAX = 64 * 1024 * 1024;

/** @type {any} */
let deps = null;
/** @type {Map<string, any>} uuid -> entry */
const entries = new Map();
let renderDepth = 0;
let frames = 0;
let scanSoon = true;
/** @type {number | null} test seam: a pinned drop (the governor is not consulted) */
let pinnedDrop = null;
/** levels the preview governor takes off every shown level (0 = none) */
let previewDrop = 0;
/** @type {ReturnType<typeof createPreviewGovernor> | null} */
let previewGov = null;
/** test / bench counters: full refiner builds and incremental refreshes */
const counts = { builds: 0, refreshes: 0, lastRefreshMs: 0, lastBuildMs: 0 };
/** @type {any[]} cage geometries emptied for this render, with their counts */
const hidden = [];
/** @type {number | null} test / device-row override of the quad budget */
let budgetOverride = null;

/** @param {number | null} n */
export function setQuadBudget(n) {
	budgetOverride = n;
	for (const e of entries.values()) e.key = null;
}

/** this device's budget: a phone, tablet or headset gets the light one (the Deck row is the owner's) */
export function quadBudget() {
	if (budgetOverride) return budgetOverride;
	const nav = typeof navigator !== 'undefined' ? /** @type {any} */ (navigator) : null;
	const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
	const xr = !!get(globalScene) && !!(/** @type {any} */ (globalThis).__tpXrActive);
	return coarse || xr || /Mobile|Android|Quest/.test(nav?.userAgent ?? '') ? QUAD_BUDGET.light : QUAD_BUDGET.desktop;
}

/**
 * The level this device shows for `levels` on a cage of `faces` faces (quads ~ faces * 4^level after the first
 * level splits each n-gon into n quads; `corners` = the cage corner count, the exact first-level quad count).
 * @param {number} corners @param {number} levels @param {number} budget
 * @returns {{ shown: number, quads: number, why: string }}
 */
export function clampLevel(corners, levels, budget) {
	let shown = levels;
	const quadsAt = (/** @type {number} */ l) => corners * 4 ** (l - 1);
	let why = '';
	while (shown > 0 && quadsAt(shown) > budget) {
		shown--;
		why = 'too many faces for this device';
	}
	while (shown > 0 && refinerBytesEstimate(corners / 4, shown) > STENCIL_BYTES_MAX) {
		shown--;
		why = 'over the 64 MB memory limit';
	}
	return { shown, quads: shown > 0 ? quadsAt(shown) : 0, why: shown < levels ? `shown at level ${shown} on this device: ${why}` : '' };
}

/**
 * The preview's own governor (PURE: no clock, no stores; the suite drives it). One judged frame at a time:
 * `note(ms, t, {maxDrop, allowed})` -> `{drop, moved: 'down' | 'up' | null, reason}`. Over budget (median of the
 * window) lowers one step, calm restores one, each step held `holdMs`; a lower within `flapMs` of a restore locks the
 * level for `lockMs` ("held (flapped)", the governor's word). Not allowed (Keep full quality, Auto quality off) =
 * drop back to 0 at once.
 * @param {{ budgetMs?: number, calmMs?: number, window?: number, holdMs?: number, flapMs?: number, lockMs?: number }} [o]
 */
export function createPreviewGovernor(o = {}) {
	const budgetMs = o.budgetMs ?? 1000 / 45;
	const calmMs = o.calmMs ?? 1000 / 55;
	const win = o.window ?? 30;
	const holdMs = o.holdMs ?? 3000;
	const flapMs = o.flapMs ?? 10000;
	const lockMs = o.lockMs ?? 60000;
	let drop = 0;
	/** @type {number[]} */
	let samples = [];
	let lastMove = -Infinity;
	let lastRestore = -Infinity;
	let lockUntil = -Infinity;
	return {
		drop: () => drop,
		/** test seam: start from `n` levels down, the step just taken (held) @param {number} n @param {number} t */
		force(n, t) {
			drop = n;
			samples = [];
			lastMove = t;
		},
		forget() {
			samples = [];
		},
		/** @param {number} ms @param {number} t @param {{ maxDrop: number, allowed: boolean }} c */
		note(ms, t, c) {
			if (!c.allowed) {
				samples = [];
				if (drop > 0) {
					drop = 0;
					lastMove = t;
					return { drop, moved: /** @type {const} */ ('up'), reason: 'kept full quality' };
				}
				return { drop, moved: null, reason: 'kept full quality' };
			}
			if (drop > c.maxDrop) drop = Math.max(0, c.maxDrop);
			samples.push(ms);
			if (samples.length > win) samples.shift();
			if (samples.length < win) return { drop, moved: null, reason: 'measuring' };
			if (t - lastMove < holdMs) return { drop, moved: null, reason: 'held' };
			const sorted = [...samples].sort((a, b) => a - b);
			const median = sorted[sorted.length >> 1];
			if (median > budgetMs && drop < c.maxDrop) {
				drop++;
				lastMove = t;
				samples = [];
				if (t - lastRestore < flapMs) lockUntil = t + lockMs;
				return { drop, moved: /** @type {const} */ ('down'), reason: 'frames' };
			}
			if (median < calmMs && drop > 0) {
				if (t < lockUntil) return { drop, moved: null, reason: 'held (flapped)' };
				drop--;
				lastMove = lastRestore = t;
				samples = [];
				return { drop, moved: /** @type {const} */ ('up'), reason: 'recovered' };
			}
			return { drop, moved: null, reason: 'steady' };
		}
	};
}

/** the drawn surfaces' highest shown level before the drop (what the governor may take away, keeping level 1) */
function maxDropNow() {
	let m = 0;
	for (const e of entries.values()) if (e.surface?.visible && e.clampShown > 1) m = Math.max(m, e.clampShown - 1);
	return m;
}

/** @param {number} ms @param {number} t */
function onFrame(ms, t) {
	if (!previewGov || !entries.size || pinnedDrop !== null) return;
	const maxDrop = maxDropNow();
	if (maxDrop === 0 && previewDrop === 0) return previewGov.forget();
	const allowed = get(autoQuality) && !keepingFullQuality();
	const r = previewGov.note(ms, t, { maxDrop, allowed });
	if (r.drop !== previewDrop) setPreviewDrop(r.drop);
}

/** @param {number} n */
function setPreviewDrop(n) {
	previewDrop = n;
	for (const e of entries.values()) e.key = null;
	deps?.subdivLowered?.set({ subdiv: n > 0 });
}

/** @param {any} d */
export function start(d) {
	deps = d;
	installHooks();
	globalScene.subscribe(() => installHooks());
	previewGov ??= createPreviewGovernor();
	frameTaps.add(onFrame);
	d.subdivCageOnly?.subscribe(() => {
		for (const e of entries.values()) e.key = null;
	});
}

/**
 * test seam: PIN the preview drop at `n` (suites on a slow headless renderer would otherwise see the real governor
 * lower the level under them); `{ auto: true }` instead starts the real governor from `n` and lets it run; null
 * unpins. @param {number | null} n @param {{ auto?: boolean }} [o]
 */
export function setPreviewDropForTest(n, o = {}) {
	if (n === null) {
		pinnedDrop = null;
		return;
	}
	const d = Math.max(0, n | 0);
	pinnedDrop = o.auto ? null : d;
	previewGov ??= createPreviewGovernor();
	previewGov.force(d, performance.now());
	setPreviewDrop(d);
}

/** @param {any} object */
export function sync(object) {
	if (!deps) return;
	const sd = deps.subdivOf(object);
	if (!sd || !deps.isSubdivisible(object)) return drop(object.uuid);
	const e = entries.get(object.uuid);
	if (e) {
		e.object = object;
		e.key = null;
	} else entries.set(object.uuid, { object, surface: null, key: null, shown: 0 });
	installHooks();
}

export function reconcileSoon() {
	scanSoon = true;
}

/** scan objectsGroup: add every subdivided mesh, drop entries whose object left or lost the property */
export function reconcile() {
	scanSoon = false;
	const group = deps && get(deps.objectsGroup);
	if (!group) return;
	/** @type {Set<string>} */
	const seen = new Set();
	group.traverse((/** @type {any} */ n) => {
		if (deps.subdivOf(n) && deps.isSubdivisible(n)) {
			seen.add(n.uuid);
			const e = entries.get(n.uuid);
			if (!e || e.object !== n) sync(n);
		}
	});
	for (const uuid of [...entries.keys()]) if (!seen.has(uuid)) drop(uuid);
}

/** @param {string} uuid */
function drop(uuid) {
	const e = entries.get(uuid);
	if (!e) return;
	entries.delete(uuid);
	if (e.surface) {
		e.surface.removeFromParent();
		e.surface.geometry.dispose();
	}
	deps?.subdivDisplay.update((/** @type {any} */ m) => {
		const { [uuid]: _, ...rest } = m;
		return rest;
	});
}

/** the surface geometry a reader that needs it (file export) uses; null = draw / export the cage @param {any} object */
export function surfaceGeometry(object) {
	const e = object && entries.get(object.uuid);
	return e?.surface && e.shown > 0 && e.object === object ? e.surface.geometry : null;
}

/** the drawn surface mesh (outline, tests) @param {string} uuid */
export function surfaceOf(uuid) {
	return entries.get(uuid)?.surface ?? null;
}

/** @param {any} geometry */
/** everything but the cage positions: a change here rebuilds the refiner
 * @param {any} geometry @param {number} levels @param {string} uv @param {number} budget @param {number} drop @param {boolean} cageOnly */
function topologyKey(geometry, levels, uv, budget, drop, cageOnly) {
	const p = geometry.attributes.position;
	const t = geometry.userData?.__topo;
	return `${geometry.uuid}:${p.count}:${geometry.index?.version ?? -1}:${geometry.index?.count ?? -1}:${t?.counts?.length ?? -1}:${t?.tris?.length ?? -1}:${geometry.attributes.uv?.version ?? -1}:${levels}:${uv}:${budget}:${drop}:${cageOnly}:${edgesKey(geometry)}`;
}

/** K9 marks as a short key (a crease / sharp change rebuilds; the channel is small, one entry per marked edge)
 * @param {any} geometry */
export function edgesKey(geometry) {
	const ch = geometry.userData?.__edges;
	const n = ch?.at?.length ?? 0;
	if (!n) return '0';
	let h = 2166136261;
	for (let i = 0; i < n; i++) {
		h = Math.imul(h ^ Number(ch.at[i]), 16777619);
		h = Math.imul(h ^ Number(ch.val?.[i] ?? 0), 16777619);
	}
	return `${n}.${(h >>> 0).toString(36)}`;
}

/**
 * Which refiner cage column each cage-geometry vertex feeds (the kernel import welds EXACT positions, so a column is
 * a set of coincident geometry vertices); -1 = none (a vertex no live face uses).
 * @param {any} cageGeometry @param {any} R @param {any} mesh @returns {Int32Array}
 */
export function columnsOfSource(cageGeometry, R, mesh) {
	const p = cageGeometry.attributes.position;
	/** @type {Map<string, number>} */
	const byKey = new Map();
	for (let c = 0; c < R.cageVertexIds.length; c++) {
		const v = R.cageVertexIds[c] * 3;
		byKey.set(`${Math.fround(mesh.vPos[v])},${Math.fround(mesh.vPos[v + 1])},${Math.fround(mesh.vPos[v + 2])}`, c);
	}
	const out = new Int32Array(p.count).fill(-1);
	for (let i = 0; i < p.count; i++) out[i] = byKey.get(`${p.getX(i)},${p.getY(i)},${p.getZ(i)}`) ?? -1;
	return out;
}

/**
 * Stage 2: bring a built surface up to date after a POSITION-only cage change, in place. Returns false when the
 * change is not position-only after all (coincident vertices that moved apart = a weld split): rebuild instead.
 * @param {any} live @param {any} cageGeometry @returns {boolean}
 */
export function refreshSurface(live, cageGeometry) {
	const { R, srcCol, pos, nrm, geometry } = live;
	const p = cageGeometry.attributes.position;
	if (p.count !== srcCol.length) return false;
	const cage = R.cage;
	const seen = new Uint8Array(cage.length / 3);
	/** @type {number[]} */
	const moved = [];
	for (let i = 0; i < srcCol.length; i++) {
		const c = srcCol[i];
		if (c < 0) continue;
		const x = p.getX(i);
		const y = p.getY(i);
		const z = p.getZ(i);
		const o = c * 3;
		if (seen[c]) {
			if (cage[o] !== x || cage[o + 1] !== y || cage[o + 2] !== z) return false;
			continue;
		}
		seen[c] = 1;
		if (cage[o] !== x || cage[o + 1] !== y || cage[o + 2] !== z) {
			cage[o] = x;
			cage[o + 1] = y;
			cage[o + 2] = z;
			moved.push(c);
		}
	}
	if (!moved.length) return true;
	const rows = R.affectedRows(moved);
	evaluate(R, cage, pos, rows);
	computeNormals(R, pos, nrm);
	const P = geometry.attributes.position.array;
	const N = geometry.attributes.normal.array;
	const quads = R.quads;
	for (let c = 0; c < quads.length; c++) {
		const r = quads[c] * 3;
		const o = c * 3;
		P[o] = pos[r];
		P[o + 1] = pos[r + 1];
		P[o + 2] = pos[r + 2];
		N[o] = nrm[r];
		N[o + 1] = nrm[r + 1];
		N[o + 2] = nrm[r + 2];
	}
	geometry.attributes.position.needsUpdate = true;
	geometry.attributes.normal.needsUpdate = true;
	geometry.computeBoundingSphere();
	geometry.computeBoundingBox();
	return true;
}

/**
 * Build the surface geometry for a cage at `levels` (the arrays the view and the tests share).
 * Corner-split layout: 4 vertices per refined quad (position + normal by row, uv by corner), 6 indices, one group
 * per material slot.
 * @param {any} cageGeometry @param {number} levels @param {'linear' | 'smooth'} uv @param {boolean} slots
 */
export function buildSurfaceGeometry(cageGeometry, levels, uv, slots) {
	// the face editor's partition (stored, else derived the same way), so the surface equals Apply's result
	const partition = derivedFacesOf(cageGeometry, storedPartition(cageGeometry));
	const view = Object.create(cageGeometry);
	view.userData = { ...cageGeometry.userData, __topo: { counts: partition.map((f) => f.length), tris: partition.flat() } };
	const { mesh } = fromBufferGeometry(view, { weld: 0 });
	const hasUv = !!mesh.attrs.uv;
	const R = buildRefiner(mesh, { levels, ...(hasUv ? { uv } : {}) });
	const pos = new Float32Array(R.vertexCount * 3);
	evaluate(R, R.cage, pos);
	const nrm = computeNormals(R, pos, new Float32Array(R.vertexCount * 3));
	const cuv = hasUv ? evaluateCorners(R, cageCornerValues(R, mesh, 'uv'), 2) : null;
	const nq = R.quads.length / 4;
	const P = new Float32Array(nq * 12);
	const N = new Float32Array(nq * 12);
	const U = cuv ? new Float32Array(nq * 8) : null;
	for (let c = 0; c < nq * 4; c++) {
		const r = R.quads[c];
		for (let k = 0; k < 3; k++) {
			P[c * 3 + k] = pos[r * 3 + k];
			N[c * 3 + k] = nrm[r * 3 + k];
		}
		if (U && cuv) {
			U[c * 2] = cuv[c * 2];
			U[c * 2 + 1] = cuv[c * 2 + 1];
		}
	}
	const faces = mesh.faceIds();
	const slotOf = (/** @type {number} */ q) => (slots ? mesh.fMat[faces[R.quadParentFace[q]]] : 0);
	/** @type {Map<number, number[]>} */
	const bySlot = new Map();
	for (let q = 0; q < nq; q++) {
		const s = slotOf(q);
		if (!bySlot.has(s)) bySlot.set(s, []);
		/** @type {number[]} */ (bySlot.get(s)).push(q);
	}
	const index = new Uint32Array(nq * 6);
	const g = new THREE.BufferGeometry();
	let at = 0;
	for (const s of [...bySlot.keys()].sort((a, b) => a - b)) {
		const startAt = at;
		for (const q of /** @type {number[]} */ (bySlot.get(s))) {
			const b = q * 4;
			index.set([b, b + 1, b + 2, b, b + 2, b + 3], at);
			at += 6;
		}
		if (slots) g.addGroup(startAt, at - startAt, s);
	}
	g.setAttribute('position', new THREE.BufferAttribute(P, 3));
	g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
	if (U) g.setAttribute('uv', new THREE.BufferAttribute(U, 2));
	g.setIndex(new THREE.BufferAttribute(index, 1));
	g.computeBoundingSphere();
	g.computeBoundingBox();
	return { geometry: g, refiner: R, mesh, quads: nq, pos, nrm };
}

/** is this object open in Edit Mesh (either element mode) right now? @param {any} object */
function inEditMesh(object) {
	return editSession.face.object === object || editSession.vertex.object === object;
}

/** @param {any} e */
function rebuild(e) {
	const object = e.object;
	const sd = deps.subdivOf(object);
	const geo = object.geometry;
	// a cage with no STORED partition gets the derived one stored, once (the documented order of trust: derived once
	// and stored). Every peer derives it from the same cage, so all agree; without it a drag that pulls a corner off
	// its plane re-derives different faces each frame (and on each peer differently from the dragger's session).
	if (!geo.userData?.__topo) storeFaces(geo, derivedFacesOf(geo, null));
	const budget = quadBudget();
	const cageOnly = !!(deps.subdivCageOnly && get(deps.subdivCageOnly) && inEditMesh(object));
	const topo = topologyKey(geo, sd.levels, sd.uv, budget, previewDrop, cageOnly);
	const posVersion = geo.attributes.position.version;
	if (e.key === topo && e.posVersion === posVersion) return;
	// only with a STORED face partition: a derived one is re-derived from the moved positions on a rebuild (a corner
	// pulled off its plane splits a quad), so an in-place refresh would draw quads a rebuild / Apply would not
	if (e.key === topo && e.live && geo.userData?.__topo) {
		// stage 2: positions only -> evaluate the affected rows in place
		const t0 = performance.now();
		if (refreshSurface(e.live, geo)) {
			e.posVersion = posVersion;
			counts.refreshes++;
			counts.lastRefreshMs = performance.now() - t0;
			return;
		}
	}
	e.key = topo;
	e.posVersion = posVersion;
	e.live = null;
	const corners = geo.index ? geo.index.count : geo.attributes.position.count; // an upper bound on cage corners
	const clamp = clampLevel(corners, sd.levels, budget);
	e.clampShown = clamp.shown;
	let shown = clamp.shown;
	let why = clamp.why;
	if (shown > 1 && previewDrop > 0) {
		shown = Math.max(1, shown - previewDrop);
		why = `shown at level ${shown} on this device: lowered to keep it smooth`;
	}
	if (cageOnly) {
		shown = 0;
		why = 'showing the cage while editing: Cage only is on';
	}
	e.shown = shown;
	if (e.surface) {
		e.surface.removeFromParent();
		e.surface.geometry.dispose();
		e.surface = null;
	}
	if (shown > 0) {
		try {
			const t0 = performance.now();
			const built = buildSurfaceGeometry(geo, shown, sd.uv, Array.isArray(object.material));
			const surface = new THREE.Mesh(built.geometry, object.material);
			surface.name = 'subdiv-surface';
			surface.userData.__helper = true;
			surface.matrixAutoUpdate = false;
			surface.matrixWorldAutoUpdate = false;
			surface.raycast = () => {};
			e.surface = surface;
			e.quads = built.quads;
			e.live = { R: built.refiner, pos: built.pos, nrm: built.nrm, geometry: built.geometry, srcCol: columnsOfSource(geo, built.refiner, built.mesh) };
			counts.builds++;
			counts.lastBuildMs = performance.now() - t0;
		} catch (err) {
			console.warn('[subdiv] surface build failed; the cage is drawn', err);
			e.shown = 0;
			why = 'could not be subdivided: the cage is shown';
		}
	}
	deps.subdivDisplay.update((/** @type {any} */ m) => ({ ...m, [object.uuid]: { levels: sd.levels, shown: e.shown, why, quads: e.shown > 0 ? (e.quads ?? 0) : 0 } }));
}

/** is `object` still under objectsGroup, and visible all the way up? @param {any} object @param {any} group */
function liveAndVisible(object, group) {
	let visible = true;
	/** @type {any} */
	let n = object;
	while (n && n !== group) {
		if (!n.visible) visible = false;
		n = n.parent;
	}
	return n === group ? (visible ? 1 : 0) : -1;
}

/** @param {any} _r @param {any} scene */
function beforeRender(_r, scene) {
	prevBefore?.apply(scene, arguments);
	if (renderDepth++ > 0 || !deps) return;
	restoreCages();
	if (scanSoon || ++frames % 30 === 0) reconcile();
	const group = get(deps.objectsGroup);
	for (const e of entries.values()) {
		const object = e.object;
		const state = liveAndVisible(object, group);
		if (state < 0 || !deps.subdivOf(object)) {
			scanSoon = true;
			if (e.surface) e.surface.visible = false;
			continue;
		}
		rebuild(e);
		const s = e.surface;
		if (!s) continue;
		if (s.parent !== scene) scene.add(s);
		s.visible = state === 1;
		s.matrixWorld.copy(object.matrixWorld);
		s.matrix.copy(object.matrixWorld);
		s.layers.mask = object.layers.mask;
		s.material = object.material;
		s.castShadow = object.castShadow;
		s.receiveShadow = object.receiveShadow;
		s.renderOrder = object.renderOrder;
		const dr = object.geometry.drawRange;
		hidden.push(object.geometry, dr.count);
		dr.count = 0;
	}
}

function restoreCages() {
	for (let i = 0; i < hidden.length; i += 2) hidden[i].drawRange.count = hidden[i + 1];
	hidden.length = 0;
}

/** @param {any[]} args */
function afterRender(...args) {
	if (--renderDepth <= 0) {
		renderDepth = 0;
		restoreCages();
	}
	prevAfter?.(...args);
}

/** @type {any} */
let hooked = null;
/** @type {any} */
let prevBefore = null;
/** @type {any} */
let prevAfter = null;
function installHooks() {
	const scene = get(globalScene);
	if (!scene || hooked === scene || !entries.size) return;
	const proto = THREE.Object3D.prototype;
	prevBefore = scene.onBeforeRender !== proto.onBeforeRender ? scene.onBeforeRender : null;
	prevAfter = scene.onAfterRender !== proto.onAfterRender ? scene.onAfterRender : null;
	scene.onBeforeRender = beforeRender;
	scene.onAfterRender = afterRender;
	hooked = scene;
}

/** test / bench seam: full builds vs in-place refreshes, and the preview drop */
export function viewCounts() {
	return { ...counts, previewDrop };
}

/** test seam */
export function viewState() {
	return [...entries.values()].map((e) => ({ uuid: e.object.uuid, shown: e.shown, quads: e.quads ?? 0, drawn: !!e.surface?.parent && e.surface.visible }));
}

// ---- Apply and file export: the editor-only half of subdivProp.js, kept off the boot path ---------------------------

/**
 * Apply: today's destructive Catmull-Clark (subdivide_smooth, the kernel's one implementation) at the stored level,
 * then the property off: ONE undo step (a batch unless the caller already holds one).
 * @param {string} uuid
 * @returns {Promise<{ ok: true, triangles: number } | { ok: false, error: string }>}
 */
export async function applySubdivision(uuid) {
	const object = get(deps.objectsGroup)?.getObjectByProperty('uuid', uuid);
	const sd = object ? deps.subdivOf(object) : null;
	if (!object || !sd) return { ok: false, error: 'this object has no subdivision to apply' };
	const fe = await deps.loadFaceEdit();
	const geo = object.geometry;
	const triCount = (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
	const all = Array.from({ length: triCount }, (_, i) => i);
	const own = !historyBatchOpen();
	if (own) beginHistoryBatch();
	try {
		const r = fe.faceOpOnObject(uuid, 'subdivide_smooth', all, { levels: sd.levels });
		if (!r.ok) return r;
		deps.setSubdivision(uuid, null);
		return { ok: true, triangles: r.triangles };
	} finally {
		if (own) endHistoryBatch('Apply subdivision');
	}
}

/**
 * The geometry a FILE EXPORT (GLTF, STL, OBJ, 3MF, USDZ) writes for `object`: the subdivided surface at the STORED
 * level (never this device's clamp), or null for "write the object as it is". A scene SAVE (.tp / .tpscene) keeps the
 * cage + property instead: only exports for other tools bake. Null when the view is not loaded (nothing subdivided
 * has been seen) or the build fails (the cage is written, as it is drawn).
 * @param {any} object @returns {any}
 */
export function subdivExportGeometry(object) {
	const sd = deps?.subdivOf(object);
	if (!sd || !deps.isSubdivisible(object)) return null;
	const shown = get(deps.subdivDisplay)[object.uuid]?.shown;
	if (shown === sd.levels) {
		const g = surfaceGeometry(object);
		if (g) return g;
	}
	try {
		return buildSurfaceGeometry(object.geometry, sd.levels, sd.uv, Array.isArray(object.material)).geometry;
	} catch (err) {
		console.warn('[subdiv] export: the surface could not be built; the cage is written', err);
		return null;
	}
}

/** the export view patches (exportView.js) for every subdivided mesh under `roots`: the surface, userData without
 * `subdiv` (a file read back is a plain mesh) @param {any[]} roots @returns {Map<any, { geometry: any, userData: any }>} */
export function subdivExportPatches(roots) {
	/** @type {Map<any, { geometry: any, userData: any }>} */
	const patch = new Map();
	for (const root of roots)
		root?.traverse?.((/** @type {any} */ n) => {
			const g = subdivExportGeometry(n);
			if (!g) return;
			const { subdiv: _drop, ...userData } = n.userData;
			patch.set(n, { geometry: g, userData });
		});
	return patch;
}
