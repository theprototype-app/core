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
import { geometryArrays, storedPartition, plainAttribute, storedEdgeChannel } from './meshKernel/geometry.js';
import { evaluateModifiers, normalizeModifier, MODIFIER_TYPES } from './meshOps/modifiers.js';
import { buildSurfaceArrays, columnsOfPositions, writeCorners, unpackSurface } from './meshKernel/subdivSurface.js';
import { derivedFacesOf } from './triFrameEdit';
import { storeFaces, storeEdges } from './meshTopology';
import { evaluate, computeNormals, refinerBytesEstimate } from './meshKernel/subdiv.js';
import { frameTaps, keepingFullQuality, autoQuality } from './qualityGovernor';
import { session as editSession } from './editSessionState';
import { beginHistoryBatch, endHistoryBatch, historyBatchOpen, recordEntry } from './history';
import { registerHistoryKind } from './historyKinds';
import { peers } from '../stores/appStore';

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
const counts = { builds: 0, refreshes: 0, lastRefreshMs: 0, lastBuildMs: 0, workerBuilds: 0, workerDiscards: 0, lastPostMs: 0, lastLandMs: 0, stackBuilds: 0, lastStackMs: 0 };
/** modifier-stack: has this object anything derived to draw (a subdivision, a modifier stack or both)? @param {any} o */
const derived = (o) => !o.userData.cloth && (deps.subdivOf(o) || deps.modifiersOf?.(o)); // a cloth draws itself (softbody/)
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
	if (!derived(object) || !deps.isSubdivisible(object)) return drop(object.uuid);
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
		if (derived(n) && deps.isSubdivisible(n)) {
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
	e.pending = null;
	dropSurface(e);
	e.stackGeo?.dispose();
	e.stackGeo = null;
	deps?.subdivDisplay.update((/** @type {any} */ m) => {
		const { [uuid]: _, ...rest } = m;
		return rest;
	});
}

/** the surface geometry a reader that needs it (file export) uses; null = draw / export the cage @param {any} object */
export function surfaceGeometry(object) {
	const e = object && entries.get(object.uuid);
	// not while a Worker build is pending or a rebuild is owed: a file never gets a surface older than its cage
	return e?.surface && e.shown > 0 && e.object === object && !e.pending && e.key != null ? e.surface.geometry : null;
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
	return columnsOfPositions(cageGeometry.attributes.position.array, R, mesh);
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
	writeCorners(R, pos, nrm, geometry.attributes.position.array, geometry.attributes.normal.array);
	geometry.attributes.position.needsUpdate = true;
	geometry.attributes.normal.needsUpdate = true;
	geometry.computeBoundingSphere();
	geometry.computeBoundingBox();
	return true;
}

/**
 * What a surface build reads of a cage, as plain arrays (the page build and the Worker build take the same input).
 * The partition is the face editor's (stored, else derived the same way), so the surface equals Apply's result.
 * @param {any} cageGeometry @returns {import('./meshKernel/arrays.js').MeshArrays}
 */
export function surfaceInput(cageGeometry) {
	const { arrays } = geometryArrays(cageGeometry);
	const uv = arrays.attributes?.uv;
	return {
		positions: arrays.positions,
		index: arrays.index,
		attributes: uv ? { uv } : {},
		groups: arrays.groups ? arrays.groups.map((/** @type {any} */ g) => ({ start: g.start, count: g.count, materialIndex: g.materialIndex })) : null,
		faces: derivedFacesOf(cageGeometry, storedPartition(cageGeometry)),
		edges: arrays.edges
	};
}

/**
 * A built surface (`buildSurfaceArrays`, here or back from the Worker) as a BufferGeometry.
 * @param {{ P: Float32Array, N: Float32Array, U: Float32Array | null, index: Uint32Array, groups: { start: number, count: number, slot: number }[] }} built
 */
export function geometryFromSurface(built) {
	const g = new THREE.BufferGeometry();
	for (const gr of built.groups) g.addGroup(gr.start, gr.count, gr.slot);
	g.setAttribute('position', new THREE.BufferAttribute(built.P, 3));
	g.setAttribute('normal', new THREE.BufferAttribute(built.N, 3));
	if (built.U) g.setAttribute('uv', new THREE.BufferAttribute(built.U, 2));
	g.setIndex(new THREE.BufferAttribute(built.index, 1));
	g.computeBoundingSphere();
	g.computeBoundingBox();
	return g;
}

/**
 * Build the surface geometry for a cage at `levels` (the arrays the view and the tests share).
 * Corner-split layout: 4 vertices per refined quad (position + normal by row, uv by corner), 6 indices, one group
 * per material slot.
 * @param {any} cageGeometry @param {number} levels @param {'linear' | 'smooth'} uv @param {boolean} slots
 */
export function buildSurfaceGeometry(cageGeometry, levels, uv, slots) {
	const built = buildSurfaceArrays(surfaceInput(cageGeometry), levels, uv, slots);
	return { geometry: geometryFromSurface(built), refiner: built.refiner, mesh: built.mesh, quads: built.quads, pos: built.pos, nrm: built.nrm, srcCol: built.srcCol };
}

/** is this object open in Edit Mesh (either element mode) right now? @param {any} object */
function inEditMesh(object) {
	return editSession.face.object === object || editSession.vertex.object === object;
}

/** @param {any} e */
function rebuild(e) {
	const object = e.object;
	const sd = deps.subdivOf(object);
	const cage = object.geometry;
	const cageOnly = cageOnlyFor(object);
	// modifier-stack: the stack's result stands in for the cage from here on (the cage itself when there is no
	// stack, when it could not be evaluated, or while Cage only is on)
	const mods = deps.modifiersOf?.(object) ?? null;
	if (!mods && e.stackKey != null) clearStack(e);
	const geo = (!cageOnly && mods && stackGeometry(e, object, mods)) || cage;
	if (!sd) {
		// modifiers only: the stack geometry IS the drawn surface
		e.pending = null;
		e.live = null;
		e.key = null;
		e.shown = 0;
		if (geo === cage) dropSurface(e);
		else if (e.surface?.geometry !== geo) {
			dropSurface(e);
			mount(e, geo);
		}
		const sig = e.stackKey + ':' + (geo === cage);
		if (e.pubSig !== sig) {
			e.pubSig = sig;
			deps.subdivDisplay.update((/** @type {any} */ m) => ({ ...m, [object.uuid]: { levels: 0, shown: 0, why: '', quads: 0, ...modInfo(e) } }));
		}
		return;
	}
	e.pubSig = null;
	// a cage with no STORED partition gets the derived one stored, once (the documented order of trust: derived once
	// and stored). Every peer derives it from the same cage, so all agree; without it a drag that pulls a corner off
	// its plane re-derives different faces each frame (and on each peer differently from the dragger's session).
	if (!geo.userData?.__topo) storeFaces(geo, derivedFacesOf(geo, null));
	// a Worker build is on its way: what is drawn stays drawn until it lands (`landed` checks it is still wanted)
	if (e.pending) return;
	const budget = quadBudget();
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
	e.why = why;
	const work = corners * 4 ** Math.max(0, shown - 1);
	if (shown > 0 && msPerWork * work > workerMs() && postBuild(e, { key: topo, posVersion, work, shown }, geo, sd.uv)) return;
	dropSurface(e);
	if (shown > 0) {
		try {
			const t0 = performance.now();
			const built = buildSurfaceArrays(surfaceInput(geo), shown, sd.uv, Array.isArray(object.material));
			install(e, built);
			counts.builds++;
			counts.lastBuildMs = performance.now() - t0;
			learnRate(built.ms, work);
		} catch (err) {
			console.warn('[subdiv] surface build failed; the cage is drawn', err);
			e.shown = 0;
			why = 'could not be subdivided: the cage is shown';
		}
	}
	deps.subdivDisplay.update((/** @type {any} */ m) => ({ ...m, [object.uuid]: { levels: sd.levels, shown: e.shown, why, quads: e.shown > 0 ? (e.quads ?? 0) : 0, ...modInfo(e) } }));
}

/** @param {any} object */
function cageOnlyFor(object) {
	return !!(deps.subdivCageOnly && get(deps.subdivCageOnly) && inEditMesh(object));
}

/** @param {any} e */
function dropSurface(e) {
	if (!e.surface) return;
	e.surface.removeFromParent();
	if (e.surface.geometry !== e.stackGeo) e.surface.geometry.dispose();
	e.surface = null;
}

/** @param {any} e @param {any} geometry */
function mount(e, geometry) {
	const surface = new THREE.Mesh(geometry, e.object.material);
	surface.name = 'subdiv-surface';
	surface.userData.__helper = true;
	surface.matrixAutoUpdate = false;
	surface.matrixWorldAutoUpdate = false;
	surface.raycast = () => {};
	e.surface = surface;
	e.quads = 0;
}

// ---- modifier-stack (1.96): the stack geometry --------------------------------------------------------------------
// meshOps/modifiers.js evaluates the stored stack over the cage; the result is a plain soup geometry with its face
// partition and marks stored, so the subdivision build reads it exactly as it reads a cage. Cached per entry on
// everything the evaluation reads; a cage edit re-evaluates the whole stack (no in-place path).

/** input triangles over which a stack is not evaluated for drawing (the mesh is drawn as it is, with the words) */
export const MODIFIER_TRIS_MAX = 200_000;

/** a cage as the evaluator's soup @param {any} geometry */
export function cageSoup(geometry) {
	let positions = plainAttribute(geometry.attributes.position).array;
	let uvs = geometry.attributes.uv ? plainAttribute(geometry.attributes.uv).array : null;
	if (geometry.index) {
		const index = plainAttribute(geometry.index).array;
		const p = new Float32Array(index.length * 3);
		const u = uvs ? new Float32Array(index.length * 2) : null;
		for (let c = 0; c < index.length; c++) {
			const v = index[c];
			p[c * 3] = positions[v * 3];
			p[c * 3 + 1] = positions[v * 3 + 1];
			p[c * 3 + 2] = positions[v * 3 + 2];
			if (u && uvs) {
				u[c * 2] = uvs[v * 2];
				u[c * 2 + 1] = uvs[v * 2 + 1];
			}
		}
		positions = p;
		uvs = u;
	}
	return { positions, uvs, groups: geometry.groups?.length ? geometry.groups : null, faces: storedPartition(geometry) ?? derivedFacesOf(geometry, null), edges: storedEdgeChannel(geometry) };
}

/** an evaluated soup as a geometry (flat normals, partition and marks stored) @param {any} out @param {boolean} slots */
export function geometryFromSoup(out, slots) {
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.BufferAttribute(out.positions, 3));
	if (out.uvs) g.setAttribute('uv', new THREE.BufferAttribute(out.uvs, 2));
	if (out.groups) for (const gr of out.groups) g.addGroup(gr.start, gr.count, gr.materialIndex);
	else if (slots) g.addGroup(0, out.positions.length / 3, 0);
	g.computeVertexNormals();
	storeFaces(g, out.faces);
	if (out.edges) storeEdges(g, out.edges);
	g.computeBoundingSphere();
	g.computeBoundingBox();
	return g;
}

/** @param {any} geo @param {any[]} mods */
function stackKey(geo, mods) {
	const p = geo.attributes.position;
	const t = geo.userData?.__topo;
	return `${geo.uuid}:${p.version}:${p.count}:${geo.index?.version ?? -1}:${t?.counts?.length ?? -1}:${t?.tris?.length ?? -1}:${geo.attributes.uv?.version ?? -1}:${geo.groups?.length ?? 0}:${edgesKey(geo)}:${JSON.stringify(mods)}`;
}

/** the stack's geometry for `object` (cached on `e`), or null when it could not be made: draw the mesh as it is
 * @param {any} e @param {any} object @param {any[]} mods */
function stackGeometry(e, object, mods) {
	const cage = object.geometry;
	const key = stackKey(cage, mods);
	if (e.stackKey === key) return e.stackGeo ?? null;
	const old = e.stackGeo;
	e.stackKey = key;
	e.stackGeo = null;
	e.stackNotes = [];
	const t0 = performance.now();
	try {
		const tris = (cage.index ? cage.index.count : cage.attributes.position.count) / 3;
		if (tris > MODIFIER_TRIS_MAX) e.stackNotes = ['not shown: the mesh has over ' + MODIFIER_TRIS_MAX.toLocaleString('en-US') + ' triangles'];
		else {
			const out = evaluateModifiers(cageSoup(cage), mods);
			e.stackNotes = out.notes;
			if (out.positions.length) e.stackGeo = geometryFromSoup(out, Array.isArray(object.material));
		}
	} catch (err) {
		console.warn('[modifiers] the stack could not be evaluated; the mesh is drawn as it is', err);
		e.stackNotes = ['could not be evaluated: the mesh is shown as it is'];
	}
	if (old) {
		if (e.surface?.geometry === old) {
			e.surface.removeFromParent();
			e.surface = null;
		}
		old.dispose();
	}
	counts.stackBuilds++;
	counts.lastStackMs = performance.now() - t0;
	return e.stackGeo;
}

/** @param {any} e */
function clearStack(e) {
	if (e.stackGeo && e.surface?.geometry === e.stackGeo) {
		e.surface.removeFromParent();
		e.surface = null;
	}
	e.stackGeo?.dispose();
	e.stackGeo = null;
	e.stackKey = null;
	e.stackNotes = [];
}

/** what the property rows print about the stack @param {any} e */
function modInfo(e) {
	return e.stackKey != null ? { mods: { triangles: e.stackGeo ? e.stackGeo.attributes.position.count / 3 : 0, notes: e.stackNotes ?? [] } } : {};
}

/** a finished build (page or Worker) becomes the entry's drawn surface @param {any} e @param {any} built */
function install(e, built) {
	const geometry = geometryFromSurface(built);
	mount(e, geometry);
	e.quads = built.quads;
	e.live = { R: built.refiner, pos: built.pos, nrm: built.nrm, geometry, srcCol: built.srcCol };
}

// ---- the Worker path: a build predicted over WORKER_MS leaves the page --------------------------------------------
// Prediction = ms per unit of work (cage corners x 4^(level-1): the count the level clamp already uses), learned from
// every finished build. Small cages never pay the round trip; a big one keeps what it draws now until the new
// surface lands, so a topology edit on a heavy cage costs the page a clone of the cage arrays, not the refiner build.

/** a build predicted to take longer than this on the page goes to the Worker */
export const WORKER_MS = 100;
// start value: 2400-quad cage at level 2 = 64.8 ms in node on an M-series Mac (14400 corners x 4)
let msPerWork = 0.0012;
/** @type {number | null} */
let workerMsOverride = null;
/** @type {any} */
let worker = null;
let workerBroken = false;
let jobSeq = 0;
/** @type {Map<number, any>} */
const jobs = new Map();
/** @type {() => any} */
let makeWorker = () => new Worker(new URL('./meshSession.worker.js', import.meta.url), { type: 'module' });
let customWorker = false;

function workerMs() {
	return workerMsOverride ?? WORKER_MS;
}

/** @param {number} ms @param {number} work */
function learnRate(ms, work) {
	if (work > 0 && ms > 0) msPerWork = msPerWork * 0.7 + (ms / work) * 0.3;
}

/** test seam: the threshold in ms (0 = every build in the Worker, Infinity = never); null = the default
 * @param {number | null} ms */
export function setWorkerThresholdForTest(ms) {
	workerMsOverride = ms;
}

/** test seam: the Worker factory (null = the real one); also forgets a broken Worker @param {(() => any) | null} f */
export function setWorkerFactoryForTest(f) {
	customWorker = !!f;
	makeWorker = f ?? (() => new Worker(new URL('./meshSession.worker.js', import.meta.url), { type: 'module' }));
	worker?.terminate?.();
	worker = null;
	workerBroken = false;
	for (const job of jobs.values()) {
		job.e.pending = null;
		job.e.key = null;
	}
	jobs.clear();
}

function workerFailed() {
	workerBroken = true;
	try {
		worker?.terminate?.();
	} catch {
		// already gone
	}
	worker = null;
	for (const job of jobs.values()) {
		job.e.pending = null;
		job.e.key = null; // the page builds it on the next frame
	}
	jobs.clear();
}

/**
 * Post a surface build. False = no Worker here (or it broke): the caller builds on the page.
 * @param {any} e @param {{ key: string, posVersion: number, work: number, shown: number }} job @param {any} geo @param {'linear' | 'smooth'} uv
 */
function postBuild(e, job, geo, uv) {
	if (workerBroken) return false;
	try {
		if (!worker) {
			if (typeof Worker === 'undefined' && !customWorker) return false;
			worker = makeWorker();
			worker.onmessage = (/** @type {any} */ ev) => landed(ev.data);
			worker.onerror = () => workerFailed();
		}
		const t0 = performance.now();
		const id = ++jobSeq;
		const a = surfaceInput(geo);
		// the partition as two flat tables: a nested array of small arrays is the slow part of a structured clone
		const faces = /** @type {number[][]} */ (a.faces);
		const faceCounts = new Uint32Array(faces.length);
		let n = 0;
		for (let f = 0; f < faces.length; f++) n += faceCounts[f] = faces[f].length;
		const faceTris = new Uint32Array(n);
		for (let f = 0, at = 0; f < faces.length; f++) for (const t of faces[f]) faceTris[at++] = t;
		const full = { id, e, ...job };
		jobs.set(id, full);
		e.pending = full;
		worker.postMessage({ type: 'subdivSurface', id, arrays: { ...a, faces: null }, faceCounts, faceTris, levels: job.shown, uv, slots: Array.isArray(e.object.material) }, [faceCounts.buffer, faceTris.buffer]);
		counts.lastPostMs = performance.now() - t0; // what the page paid to hand the build over
		return true;
	} catch (err) {
		console.warn('[subdiv] the surface Worker could not start; building on the page', err);
		jobs.delete(jobSeq);
		e.pending = null;
		workerFailed();
		return false;
	}
}

/** a Worker answer @param {any} data */
function landed(data) {
	const job = jobs.get(data?.id);
	if (!job) return;
	jobs.delete(job.id);
	const e = job.e;
	if (e.pending !== job) return;
	e.pending = null;
	if (entries.get(e.object.uuid) !== e) return;
	if (data.error || !data.surface) {
		console.warn('[subdiv] the surface Worker failed; building on the page', data.error);
		e.key = null;
		workerFailed();
		return;
	}
	const object = e.object;
	const mods = deps?.modifiersOf?.(object) ?? null;
	const geo = (mods && !cageOnlyFor(object) && stackGeometry(e, object, mods)) || object.geometry;
	const sd = deps?.subdivOf(object);
	// still the build the cage wants? (an edit, a level change or a mark while it ran = build again next frame)
	if (!sd || topologyKey(geo, sd.levels, sd.uv, quadBudget(), previewDrop, cageOnlyFor(object)) !== job.key) {
		e.key = null;
		counts.workerDiscards++;
		return;
	}
	const t0 = performance.now();
	const built = unpackSurface(data.surface);
	dropSurface(e);
	install(e, built);
	counts.builds++;
	counts.workerBuilds++;
	counts.lastBuildMs = built.ms;
	learnRate(built.ms, job.work);
	e.key = job.key;
	e.posVersion = job.posVersion;
	// positions that moved while it ran: the in-place path; a weld that split = build again
	if (geo.attributes.position.version !== job.posVersion) {
		if (refreshSurface(e.live, geo)) e.posVersion = geo.attributes.position.version;
		else e.key = null;
	}
	counts.lastLandMs = performance.now() - t0; // and to take the result
	deps.subdivDisplay.update((/** @type {any} */ m) => ({ ...m, [object.uuid]: { levels: sd.levels, shown: e.shown, why: e.why, quads: e.quads ?? 0, ...modInfo(e) } }));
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

const hasOwn = Object.prototype.hasOwnProperty;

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
		if (state < 0 || !derived(object)) {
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
		// ORDER: stored mesh -> subdivision -> deform. The surface is what is drawn, so whatever bends the cage's draw
		// (a lattice: its material clone above, and here its shadow materials and its per-draw hooks for override
		// passes) bends the surface; a bent cage keeps its own bounds, which are not this geometry's: never culled
		s.customDepthMaterial = object.customDepthMaterial;
		s.customDistanceMaterial = object.customDistanceMaterial;
		const bent = hasOwn.call(object, 'onBeforeRender');
		if (bent) {
			s.onBeforeRender = object.onBeforeRender;
			s.onAfterRender = object.onAfterRender;
		} else if (hasOwn.call(s, 'onBeforeRender')) {
			delete s.onBeforeRender;
			delete s.onAfterRender;
		}
		s.frustumCulled = !bent && object.frustumCulled;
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

/** scene brackets open right now: 0 between frames */
export const viewDepth = () => renderDepth;

/** test seam */
export function viewState() {
	return [...entries.values()].map((e) => ({ uuid: e.object.uuid, shown: e.shown, quads: e.quads ?? 0, drawn: !!e.surface?.parent && e.surface.visible }));
}

// ---- Apply and file export: the editor-only half of subdivProp.js, kept off the boot path ---------------------------

/** set (or clear, null) the object's shading flag and re-derive its normals with the one routine
 * @param {any} object @param {string | null} value */
function setShadingFlag(object, value) {
	if (value) object.userData.shading = value;
	else delete object.userData.shading;
	const g = object.geometry;
	if (!g?.attributes?.normal) return;
	g.computeVertexNormals();
	if (value === 'smooth') shadeTools?.smoothWeldedNormals(g);
	g.attributes.normal.needsUpdate = true;
}
/** faceEdit, once an Apply has loaded it (the undo of that Apply is the only caller that needs it) @type {any} */
let shadeTools = null;

registerHistoryKind('subdivShading', (entry, state) => {
	const object = get(deps.objectsGroup)?.getObjectByProperty('uuid', entry.uuid);
	if (!object) return false;
	setShadingFlag(object, state ?? null);
	/** @type {any} */ (get(peers))?.send({ type: 'objectparams', parameter: 'shading', uuid: entry.uuid, shading: state ?? 'flat' });
	return true;
});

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
	shadeTools = fe;
	const own = !historyBatchOpen();
	if (own) beginHistoryBatch();
	try {
		// modifier-stack: the stack sits UNDER the subdivision, so it goes into the mesh first (same undo step)
		if (deps.modifiersOf?.(object)) {
			const m = await applyModifiers(uuid, null);
			if (!m.ok) return m;
		}
		const geo = object.geometry;
		const triCount = (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
		const all = Array.from({ length: triCount }, (_, i) => i);
		// The live surface is drawn smooth (limit-surface normals); the baked mesh takes its normals from the object's
		// shading rule, which is flat by default. Switch the object to 'smooth' first so the commit welds the new
		// vertices' normals: the look stays what the live view showed. One undo step with the Apply.
		const shadingBefore = object.userData.shading ?? null;
		const switchShading = shadingBefore !== 'smooth';
		if (switchShading) setShadingFlag(object, 'smooth');
		const r = fe.faceOpOnObject(uuid, 'subdivide_smooth', all, { levels: sd.levels });
		if (!r.ok) {
			if (switchShading) setShadingFlag(object, shadingBefore);
			return r;
		}
		if (switchShading) {
			recordEntry({ kind: 'subdivShading', uuid, before: shadingBefore, after: 'smooth' });
			/** @type {any} */ (get(peers))?.send({ type: 'objectparams', parameter: 'shading', uuid, shading: 'smooth' });
		}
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
	const mods = deps?.modifiersOf?.(object) ?? null;
	if ((!sd && !mods) || !deps.isSubdivisible(object)) return null;
	// modifier-stack: the stack's result is what a file gets (and what the subdivision is built over)
	let base = object.geometry;
	if (mods) {
		const e = entries.get(object.uuid);
		base = stackGeometry(e && e.object === object ? e : {}, object, mods) ?? base;
	}
	if (!sd) return base === object.geometry ? null : base;
	const shown = get(deps.subdivDisplay)[object.uuid]?.shown;
	if (shown === sd.levels) {
		const g = surfaceGeometry(object);
		if (g) return g;
	}
	try {
		return buildSurfaceGeometry(base, sd.levels, sd.uv, Array.isArray(object.material)).geometry;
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
			const { subdiv: _drop, modifiers: _stack, ...userData } = n.userData;
			patch.set(n, { geometry: g, userData });
		});
	return patch;
}

// ---- modifier-stack (1.96): the editor-only half of the stack (Apply, the words) -----------------------------------

export { normalizeModifier, MODIFIER_TYPES };

/** a stack as stored: every entry normalized, unknown ones dropped, at most the cap @param {any} list @returns {any[]} */
export function normalizeStack(list) {
	return (Array.isArray(list) ? list : []).map(normalizeModifier).filter(Boolean).slice(0, 8);
}

/** what a stack would make of this object's mesh, without touching it (the agent's dry run and the tests)
 * @param {any} object @param {any[]} stack @returns {{ triangles: number, faces: number, notes: string[] }} */
export function measureStack(object, stack) {
	const out = evaluateModifiers(cageSoup(object.geometry), stack);
	return { triangles: out.positions.length / 9, faces: out.faces.length, notes: out.notes };
}

/**
 * Apply: entry `index` alone (as if it were first), or with null every enabled entry in order, becomes the mesh and
 * leaves the stack: ONE undo step (a batch unless the caller already holds one).
 * @param {string} uuid @param {number | null} [index]
 * @returns {Promise<{ ok: true, triangles: number } | { ok: false, error: string }>}
 */
export async function applyModifiers(uuid, index = null) {
	const object = get(deps.objectsGroup)?.getObjectByProperty('uuid', uuid);
	const mods = object ? deps.modifiersOf?.(object) : null;
	if (!object || !mods) return { ok: false, error: 'this object has no modifier to apply' };
	if (index !== null && !mods[index]) return { ok: false, error: 'no modifier at position ' + (Number(index) + 1) + ' (the stack has ' + mods.length + ')' };
	const list = index === null ? mods : [{ ...mods[index], off: false }];
	const fe = await deps.loadFaceEdit();
	const own = !historyBatchOpen();
	if (own) beginHistoryBatch();
	try {
		const r = fe.commitWholeMesh(uuid, () => evaluateModifiers(cageSoup(object.geometry), list));
		if (!r.ok) return r;
		deps.setModifiers(uuid, index === null ? null : mods.filter((/** @type {any} */ _m, /** @type {number} */ i) => i !== index));
		return { ok: true, triangles: r.triangles };
	} finally {
		if (own) endHistoryBatch(index === null ? 'Apply modifiers' : 'Apply modifier');
	}
}
