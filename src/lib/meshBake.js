// bake-ao-normal: "Bake from a detailed mesh". The surface detail of one mesh (a sculpt, a high-poly model) goes
// into another mesh's normal and AO maps, so the light one looks like the heavy one. With no detailed mesh the
// target's own AO is baked. The rays run in workers (meshBake.worker.js, meshBakeCore.js), in row bands; the images
// go in through setObjectsMapSlot: the path every picked map takes (undo, every peer, the save), both maps as ONE
// undo step.
import { Box3, Vector3 } from 'three';
import { get } from 'svelte/store';
import { MAX_SNAPSHOT } from './meshBudget';
import { carrierRefusal } from './proxyCarrier.js';
import { objectsGroup } from '../stores/sceneStore.js';
import { bakeDesktop } from './shaderBake.js';
import { isShaderDriven } from './shaderGraph.js';
import { materialAt } from './materialsHandler.js';
import { setObjectsMapSlot } from './materialMaps.js';
import { texTransformOf, firstMapOf } from './materialMapTextures.js';
import { isIdentityTexTransform } from './materialParamRules.js';
import { slotIdsOf, ownMaterialsOf } from './slotDraw.js';
import { beginHistoryBatch, endHistoryBatch, historyBatchOpen } from '$lib/history';
import { reliefPlan } from './reliefCore.js';
// one lazy file for the makers of map pictures: load the relief ones through here, a direct import() makes them a build file of their own
export * from './relief/reliefActions.js';
import { padIslands } from './shaderBakeCore.js';
import {
	meshBakeRefusal,
	meshBakeSizeFor,
	worldMeshOf,
	bvhOf,
	aoReachOf,
	coarseShare,
	rowBands,
	mergeRowBands,
	AO_SAMPLES,
	AO_SAMPLES_MAX,
	MESH_BAKE_PAD,
	MESH_BAKE_LIMITS,
	DRAPE_MAX_POINTS
} from './meshBakeCore.js';

export { MESH_BAKE_LIMITS };

/** the map keys a bake writes, by the word a person or the AI asks with */
const MAP_KEY = { normal: 'normalMap', ao: 'aoMap' };

/** test seam: the worker a band runs in */
export let makeWorker = () => new Worker(new URL('./meshBake.worker.js', import.meta.url), { type: 'module' });
/** @param {(() => Worker) | null} f */
export function setMeshBakeWorker(f) {
	makeWorker = f ?? (() => new Worker(new URL('./meshBake.worker.js', import.meta.url), { type: 'module' }));
}

/** at most this many triangles of other objects are looked at (contact paint, soft shading between parts) */
export const NEAR_MAX_TRIS = 500_000;
/** a mesh past this is too heavy to send again with its colours (nine numbers a triangle) */
export const VERTEX_AO_MAX_TRIS = Math.floor(MAX_SNAPSHOT / 9);
/** contact paint runs on the page itself: fewer triangles around it, and it stops by the clock */
const CONTACT_MAX_TRIS = 200_000;
const CONTACT_MS = 2500;
/** one worker job may take this long, so an AI's call never outlives its own time limit and writes later */
export const JOB_MS = 90_000;

/**
 * The meshes standing within `reach` metres of an object: what it touches or almost touches. Hidden objects, decals,
 * splats, skinned and instanced meshes are left out (their drawn surface is not their geometry).
 * @param {any} object @param {number} reach @returns {any[]}
 */
export function nearbyMeshes(object, reach) {
	/** @type {any} */
	const group = get(objectsGroup);
	if (!group || !object?.geometry) return [];
	object.updateWorldMatrix(true, false);
	const mine = new Box3().setFromBufferAttribute(object.geometry.attributes.position).applyMatrix4(object.matrixWorld).expandByScalar(reach);
	const box = new Box3();
	/** @type {any[]} */
	const out = [];
	const walk = (/** @type {any} */ o) => {
		if (o.visible === false) return;
		if (o !== object && o.isMesh && !o.isSkinnedMesh && !o.isInstancedMesh && o.geometry?.attributes?.position?.count && !carrierRefusal(o, 'bake')) {
			o.updateWorldMatrix(true, false);
			if (box.setFromBufferAttribute(o.geometry.attributes.position).applyMatrix4(o.matrixWorld).intersectsBox(mine)) out.push(o);
		}
		for (const c of o.children) walk(c);
	};
	walk(group);
	return out;
}

/** Several meshes as one, in world space; null for none. @param {any[]} meshes @returns {import('./meshBakeCore.js').BakeMesh | null} */
export function mergedWorldMesh(meshes) {
	const parts = meshes.map((m) => worldMeshOf(m.geometry, m.matrixWorld.elements));
	if (!parts.length) return null;
	const count = parts.reduce((s, p) => s + p.position.length, 0);
	const position = new Float32Array(count);
	const normal = new Float32Array(count);
	const index = new Uint32Array(parts.reduce((s, p) => s + (p.index?.length ?? 0), 0));
	let at = 0, ix = 0;
	for (const p of parts) {
		position.set(p.position, at);
		normal.set(p.normal, at);
		for (const i of p.index ?? []) index[ix++] = i + at / 3;
		at += p.position.length;
	}
	return { position, normal, index };
}

/**
 * Paint by rule, contact: how far a point of `object` (its own space) is from the other objects near it. Has the
 * shape nearestSegment (meshPaintCore) reads: near(p, r), and `work` for its limit.
 * @param {any} object @param {number} width metres
 * @returns {{error: string} | {near: (p: number[], r: number) => number, work: number, objects: number}}
 */
export function contactGrid(object, width) {
	const meshes = nearbyMeshes(object, width);
	const tris = meshes.reduce((s, m) => s + trisOf(m.geometry), 0);
	if (tris > CONTACT_MAX_TRIS) return { error: 'the objects around it have ' + tris + ' triangles (at most ' + CONTACT_MAX_TRIS + '): hide the heavy ones or use a smaller width' };
	const merged = mergedWorldMesh(meshes);
	const bvh = merged ? bvhOf(merged) : null;
	const m = object.matrixWorld;
	const scale = new Vector3().setFromMatrixScale(m);
	const s = (scale.x + scale.y + scale.z) / 3 || 1;
	const q = new Vector3();
	/** @type {any} */
	const hit = {};
	let asked = 0;
	let until = 0; // from the first question: a dialog may stand between this and the painting
	const grid = {
		work: 0,
		objects: meshes.length,
		near(/** @type {number[]} */ p, /** @type {number} */ r) {
			if (!bvh) return Infinity;
			// too long by the clock: past any limit the painter has, so it stops and says so
			until ||= performance.now() + CONTACT_MS;
			if ((++asked & 255) === 0 && performance.now() > until) grid.work = Infinity;
			return bvh.closestPointToPoint(q.fromArray(p).applyMatrix4(m), hit, 0, r * s) && hit.distance <= r * s ? hit.distance / s : Infinity;
		}
	};
	return grid;
}

/** @param {string} uuid */
function objectOf(uuid) {
	/** @type {any} */
	const group = get(objectsGroup);
	return group?.getObjectByProperty?.('uuid', uuid) ?? null;
}

/** how many triangles a mesh draws @param {any} geometry */
function trisOf(geometry) {
	const n = geometry?.index ? geometry.index.count : (geometry?.attributes?.position?.count ?? 0);
	return Math.floor(n / 3);
}

/**
 * What a bake of `targetUuid`'s slot from `sourceUuid` (null: the target's own AO) would work on, or why it cannot.
 * @param {string} targetUuid @param {string | null} sourceUuid @param {number} [slot] @param {string[]} [want]
 * @returns {{error: string} | {target: any, source: any, slot: number, material: any, want: string[]}}
 */
export function meshBakeTarget(targetUuid, sourceUuid, slot = 0, want = ['normal', 'ao']) {
	const target = objectOf(targetUuid);
	const source = sourceUuid ? objectOf(sourceUuid) : target;
	const multi = Array.isArray(target?.material);
	if (multi && !(slot >= 0 && slot < target.material.length)) return { error: 'That object has no material slot ' + slot };
	if (!multi && slot) return { error: 'That object has one material: use slot 0' };
	const material = target?.isMesh ? materialAt(target, slot) : null;
	const slotId = multi ? slotIdsOf(ownMaterialsOf(target))[slot] : undefined;
	const refusal = meshBakeRefusal({
		desktop: bakeDesktop(),
		targetMesh: !!target?.isMesh && !!target.geometry,
		sourceMesh: !!source?.isMesh && !!source.geometry,
		same: source === target,
		hasUv: !!target?.geometry?.attributes?.uv,
		hasMaps: !!material && 'normalMap' in material && 'aoMap' in material,
		sourceTris: trisOf(source?.geometry),
		tiled: !!material && !isIdentityTexTransform(texTransformOf(material)),
		want
	});
	if (refusal) return { error: refusal };
	// a shader draws this material from its own copy: the maps would land where the next compile does not look
	if (multi ? isShaderDriven(targetUuid, slotId) : isShaderDriven(targetUuid))
		return { error: 'A shader drives this material; detach it (or bake it to texture first), then bake the maps' };
	return { target, source, slot, material, want: want.filter((w) => w in MAP_KEY) };
}

/** the flip a map written to `key` will be shown with (applyMapSlotTo inherits the slot's old map, else a sibling)
 * @param {any} material @param {string} key */
function flipYFor(material, key) {
	const previous = material?.[key] ?? firstMapOf(material);
	return previous ? previous.flipY !== false : true;
}

/** turn an image upside down (top row first <-> bottom row first) @param {Uint8ClampedArray} px @param {number} size */
function flipRows(px, size) {
	const row = size * 4;
	const tmp = new Uint8ClampedArray(row);
	for (let y = 0; y < size / 2; y++) {
		const a = y * row, b = (size - 1 - y) * row;
		tmp.set(px.subarray(a, a + row));
		px.copyWithin(a, b, b + row);
		px.set(tmp, b);
	}
	return px;
}

/** @param {Uint8ClampedArray} data @param {number} size @returns {Promise<Blob | null>} */
async function pngOf(data, size) {
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = size;
	const ctx = canvas.getContext('2d');
	if (!ctx) return null;
	ctx.putImageData(new ImageData(/** @type {any} */ (data), size, size), 0, 0);
	return await new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

/** how many workers a bake uses: every core but one, at most 8 */
function workerCount() {
	const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
	return Math.max(1, Math.min(8, cores - 1));
}

/** @type {{cancel: () => void} | null} the running bake (one at a time) */
let running = null;

/** is a mesh bake running here */
export function meshBakeRunning() {
	return !!running;
}

/** stop the running bake: nothing is written */
export function cancelMeshBake() {
	running?.cancel();
}

/** the other objects around `target`, merged, for a bake they shade @param {any} target @param {number} reach
 * @param {any} [skip] an object left out (the detailed mesh) @returns {{error: string} | {mesh: any, objects: number}} */
function nearOf(target, reach, skip) {
	const meshes = nearbyMeshes(target, reach).filter((m) => m !== skip);
	const tris = meshes.reduce((s, m) => s + trisOf(m.geometry), 0);
	if (tris > NEAR_MAX_TRIS) return { error: 'The objects around it have ' + tris + ' triangles (at most ' + NEAR_MAX_TRIS + '): hide the heavy ones, or bake it alone' };
	return { mesh: mergedWorldMesh(meshes), objects: meshes.length };
}

/**
 * Soft shading in the vertex colours: works on any material, tiled textures included, and needs no UVs. The parts
 * around it shade it too unless `around` is false. Only measures; meshPaint.shadeVertices writes it.
 * @param {string} uuid @param {{samples?: number, reach?: number, around?: boolean, ms?: number}} [opts] ms = the time it may take
 * @returns {Promise<{error: string, coarse?: boolean} | {open: Float32Array, reach: number, near: number, stamp: any}>}
 */
export async function measureVertexAo(uuid, opts = {}) {
	if (running) return { error: 'A bake is already running' };
	const object = objectOf(uuid);
	if (!object?.isMesh || !object.geometry?.attributes?.position) return { error: 'The target is not a mesh' };
	const carrier = carrierRefusal(object, 'shade');
	if (carrier) return { error: carrier };
	if (object.isSkinnedMesh || object.isInstancedMesh) return { error: 'A skinned or instanced mesh cannot take shading in its vertex colours' };
	if (Array.isArray(object.material)) return { error: 'A mesh with several material slots cannot take shading in its vertex colours yet; bake the AO map per slot' };
	if (trisOf(object.geometry) > VERTEX_AO_MAX_TRIS) return { error: 'More than ' + VERTEX_AO_MAX_TRIS + ' triangles; simplify it first' };
	object.updateWorldMatrix(true, false);
	const target = worldMeshOf(object.geometry, object.matrixWorld.elements);
	const reach = (opts.reach ?? 0) > 0 ? /** @type {number} */ (opts.reach) : aoReachOf(target.position);
	if (coarseShare(target, reach) > 0.5)
		return { coarse: true, error: 'Its triangles are too big to hold soft shading in vertex colours: bake the AO map instead (unwrap it first), subdivide it, or give a longer reach' };
	const near = opts.around === false ? null : nearOf(object, reach);
	if (near && 'error' in near) return near;
	const stamp = object.geometry.attributes.position;
	const result = await oneJob({ vertices: true, target, near: near?.mesh ?? null, samples: opts.samples, aoDistance: reach }, opts.ms);
	return 'error' in result ? result : { open: result.open, reach, near: near?.objects ?? 0, stamp };
}

/** One job in one worker, stopped by cancelMeshBake or after `ms`. @param {any} job @param {number} [ms] @returns {Promise<any>} the result or {error} */
async function oneJob(job, ms = JOB_MS) {
	const w = makeWorker();
	/** @type {any} */
	let timer;
	try {
		return await new Promise((resolve, reject) => {
			running = { cancel: () => reject(new Error('The bake was cancelled')) };
			w.onmessage = (e) => (e.data?.error ? reject(new Error(e.data.error)) : e.data?.result ? resolve(e.data.result) : undefined);
			w.onerror = (e) => reject(new Error(e.message || 'The bake worker failed'));
			timer = setTimeout(() => reject(new Error('It took too long and was stopped; nothing changed. Use a lighter mesh or less work in one call')), Math.max(0, ms));
			w.postMessage(job);
		});
	} catch (error) {
		return { error: String(/** @type {any} */ (error)?.message ?? error) };
	} finally {
		clearTimeout(timer);
		w.terminate();
		running = null;
	}
}

/**
 * Let a cloth mesh settle under its own weight onto the objects around and below it (drapeCore.js). Only works the
 * shape out: `position` is in the object's own space, corner by corner in the geometry's order; the caller commits it.
 * @param {string} uuid @param {{pins?: any, weight?: number, stiffness?: number, thickness?: number, seconds?: number, fall?: number, ground?: boolean}} opts
 * @returns {Promise<any>} {error} or {position, points, touching, pinned, moved, settled, near, stamp}
 */
export async function settleCloth(uuid, opts = {}) {
	if (running) return { error: 'A bake is already running' };
	const object = objectOf(uuid);
	if (!object?.isMesh || !object.geometry?.attributes?.position) return { error: 'Give a mesh object: a cloth with enough segments to fold' };
	const carrier = carrierRefusal(object, 'drape');
	if (carrier) return { error: carrier };
	if (object.isSkinnedMesh || object.isInstancedMesh) return { error: 'A skinned or instanced mesh cannot be draped' };
	// before anything is copied: a cloth of so many corners has too many points however they are joined
	if (Math.max(object.geometry.index?.count ?? 0, object.geometry.attributes.position.count) > DRAPE_MAX_POINTS * 12) return { error: 'It is too heavy to drape (at most ' + DRAPE_MAX_POINTS + ' points): simplify it first' };
	object.updateWorldMatrix(true, false);
	if (Math.abs(object.matrixWorld.determinant()) < 1e-12) return { error: 'The object is scaled flat to nothing' };
	const target = worldMeshOf(object.geometry, object.matrixWorld.elements);
	const near = nearOf(object, opts.fall ?? 2);
	if ('error' in near) return near;
	const stamp = object.geometry.attributes.position;
	const stood = object.matrixWorld.clone();
	// a cloth that already reaches below the ground (a cellar, a pit) has no floor at 0
	let low = Infinity;
	for (let i = 1; i < target.position.length; i += 3) low = Math.min(low, target.position[i]);
	const ground = opts.ground === false || low < 0 ? null : 0;
	const r = await oneJob({ drape: true, target, near: near.mesh, ground, pins: opts.pins, weight: opts.weight, stiffness: opts.stiffness, thickness: opts.thickness, seconds: opts.seconds });
	if ('error' in r) return r;
	object.updateWorldMatrix(true, false);
	if (!object.matrixWorld.equals(stood)) return { error: 'The cloth was moved while it settled; try again' };
	const back = stood.invert();
	const p = new Vector3();
	for (let i = 0; i < r.position.length; i += 3) p.fromArray(r.position, i).applyMatrix4(back).toArray(r.position, i);
	return { ...r, near: near.objects, stamp };
}

/**
 * Put a fine relief (reliefCore.js) on a material as its normal map, in real metres on this object. One undo step
 * through the path every picked map takes.
 * @param {string} uuid @param {number} slot @param {{kind?: any, scale?: any, depth?: any, size?: any, replace?: boolean, uvMetres: (tris: any[]) => any}} opts `uvMetres` = lookToolsCore's, handed in
 *   by the caller that has it: an import here would give that module a file of its own
 * @param {() => string | null} [refused] asked again right before the write (somebody may hold it by then)
 * @returns {Promise<any>} {error} or {kind, scale, depth, size, coarser}
 */
export async function addRelief(uuid, slot, opts, refused = () => null) {
	if (running) return { error: 'A bake is already running' };
	const object = objectOf(uuid);
	const geometry = object?.geometry;
	if (!object?.isMesh || !geometry?.attributes?.position) return { error: 'The target is not a mesh' };
	if (!geometry.attributes.uv) return { error: 'It has no UVs to lay the relief on; unwrap it first' };
	const multi = Array.isArray(object.material);
	if (multi ? !(slot >= 0 && slot < object.material.length) : slot) return { error: 'That object has no material slot ' + slot };
	const material = materialAt(object, slot);
	if (!material || !('normalMap' in material)) return { error: 'This material cannot hold a normal map' };
	const slotId = multi ? slotIdsOf(ownMaterialsOf(object))[slot] : undefined;
	if (multi ? isShaderDriven(uuid, slotId) : isShaderDriven(uuid)) return { error: 'A shader drives this material; detach it (or bake it to texture first)' };
	if (material.normalMap && opts.replace !== true) return { error: 'This material already has a normal map: replace true puts the relief in its place' };
	object.updateWorldMatrix(true, false);
	const mesh = worldMeshOf(geometry, object.matrixWorld.elements, { uv: true, slotGroups: multi ? [slot] : null });
	const ix = /** @type {Uint32Array} */ (mesh.index), uv = /** @type {Float32Array} */ (mesh.uv), pos = mesh.position;
	/** @type {{p: number[][], uv: number[][]}[]} */
	const tris = [];
	const every = Math.max(1, Math.floor(ix.length / 3 / 20000)); // a sample is enough for the size of the texture
	for (let t = 0; t + 2 < ix.length; t += 3 * every) {
		const c = [ix[t], ix[t + 1], ix[t + 2]];
		tris.push({ p: c.map((i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]), uv: c.map((i) => [uv[i * 2], uv[i * 2 + 1]]) });
	}
	const m = opts.uvMetres(tris);
	const tile = texTransformOf(material).repeat;
	const plan = reliefPlan(opts, m ? [m.perUv[0] / Math.abs(tile[0] || 1), m.perUv[1] / Math.abs(tile[1] || 1)] : [0, 0]);
	if ('error' in plan) return plan;
	const flipY = flipYFor(material, 'normalMap');
	const drawn = await oneJob({ relief: plan, flipY, invertGreen: !flipY && !geometry.attributes.tangent });
	if ('error' in drawn) return drawn;
	const png = await pngOf(drawn.data, plan.size);
	if (!png) return { error: 'The relief image could not be saved' };
	const uv0 = geometry.attributes.uv;
	/** @type {string | null} */
	let no = null;
	const allowed = () => {
		no = objectOf(uuid) !== object || materialAt(object, slot) !== material || object.geometry.attributes.uv !== uv0 ? 'the object changed meanwhile; try again' : refused();
		return !no;
	};
	if (!allowed()) return { error: no };
	if (!(await setObjectsMapSlot([uuid], 'normalMap', png, slot, allowed))) return { error: no ?? 'The relief could not be set on that material' };
	return { kind: plan.kind, scale: plan.scale, depth: plan.depth, size: plan.size, coarser: plan.coarser };
}

/**
 * Bake the target's normal and/or AO maps from the detailed mesh, in workers. Both maps are ONE undo step, sent to
 * every peer and saved with the scene.
 * @param {string} targetUuid @param {string | null} sourceUuid null = the target's own AO
 * @param {{slot?: number, size?: number, want?: string[], samples?: number, distance?: number, reach?: number, around?: boolean, ms?: number, refused?: () => string | null, onProgress?: (share: number) => void}} [opts]
 * @returns {Promise<{error: string} | {size: number, maps: string[], covered: number, hitShare: number, ms: number, distance: number}>}
 */
export async function bakeMeshMaps(targetUuid, sourceUuid, opts = {}) {
	if (running) return { error: 'A bake is already running' };
	const want = opts.want?.length ? opts.want : sourceUuid && sourceUuid !== targetUuid ? ['normal', 'ao'] : ['ao'];
	const t = meshBakeTarget(targetUuid, sourceUuid, opts.slot ?? 0, want);
	if ('error' in t) return t;
	if (!t.want.length) return { error: 'Nothing to bake: ask for normal, ao or both' };
	const t0 = performance.now();
	const stood = { position: t.target.geometry.attributes.position, uv: t.target.geometry.attributes.uv };
	const size = meshBakeSizeFor(opts.size);
	t.target.updateWorldMatrix(true, false);
	t.source.updateWorldMatrix(true, false);
	const multi = Array.isArray(t.target.material);
	const target = worldMeshOf(t.target.geometry, t.target.matrixWorld.elements, { uv: true, slotGroups: multi ? [t.slot] : null });
	const source = worldMeshOf(t.source.geometry, t.source.matrixWorld.elements); // all its faces: every slot shades
	const near = opts.around ? nearOf(t.target, opts.reach ?? aoReachOf(source.position), t.source) : null;
	if (near && 'error' in near) return near;
	if (!target.index?.length) return { error: 'That material slot has no faces to bake into' };
	const flipY = flipYFor(t.material, t.want.includes('normal') ? 'normalMap' : 'aoMap');
	const samples = Math.max(1, Math.min(AO_SAMPLES_MAX, Math.round(opts.samples ?? AO_SAMPLES)));
	const bands = rowBands(size, workerCount());
	/** @type {Worker[]} */
	const workers = [];
	const shares = bands.map(() => 0);
	let cancelled = false;
	/** @type {(reason: string) => void} */
	let stop = () => {};
	running = {
		cancel() {
			cancelled = true;
			stop('The bake was cancelled');
		}
	};
	let parts;
	/** @type {any} */
	let timer;
	try {
		parts = await new Promise((resolve, reject) => {
			stop = (reason) => reject(new Error(reason));
			// only a call that somebody waits for has a limit; a person sees the progress and can cancel
			if (opts.ms !== undefined) timer = setTimeout(() => stop('It took too long and was stopped; nothing changed. Use a smaller size, fewer samples or fewer objects'), Math.max(0, opts.ms));
			Promise.all(
				bands.map(
					(rows, i) =>
						new Promise((ok, no) => {
							const w = makeWorker();
							workers.push(w);
							w.onmessage = (e) => {
								if (e.data?.error) return no(new Error(e.data.error));
								if (typeof e.data?.progress === 'number') {
									shares[i] = e.data.progress;
									opts.onProgress?.(shares.reduce((s, x) => s + x, 0) / shares.length);
									return;
								}
								if (e.data?.result) ok(e.data.result);
							};
							w.onerror = (e) => no(new Error(e.message || 'The bake worker failed'));
							w.postMessage({ source, target, near: near?.mesh ?? null, aoDistance: opts.reach, size, want: t.want, samples, flipY, rows, distance: opts.distance });
						})
				)
			).then(resolve, reject);
		});
	} catch (error) {
		return { error: cancelled ? 'The bake was cancelled' : String(/** @type {any} */ (error)?.message ?? error) };
	} finally {
		clearTimeout(timer);
		for (const w of workers) w.terminate();
		running = null;
	}
	/** @type {any[]} */
	const results = /** @type {any} */ (parts);
	const covered = results.reduce((s, r) => s + r.covered, 0);
	const hits = results.reduce((s, r) => s + r.hits, 0);
	if (!covered) return { error: 'The bake drew nothing: check the target\'s UVs' };
	if (t.source !== t.target && !hits)
		return { error: 'No ray met the detailed mesh: put it where the target is (overlapping), then bake' };
	/** @type {[string, Blob][]} */
	const images = [];
	for (const w of t.want) {
		const data = mergeRowBands(
			results.map((r) => r[w]),
			bands,
			size
		);
		padIslands(data, size, MESH_BAKE_PAD);
		// the AO map inherits its own old map's flip, which can differ from the normal map's
		if (w === 'ao' && flipYFor(t.material, 'aoMap') !== flipY) flipRows(data, size);
		const png = await pngOf(data, size);
		if (!png) return { error: 'The baked image could not be saved' };
		images.push([MAP_KEY[/** @type {'normal' | 'ao'} */ (w)], png]);
	}
	/** @type {string | null} */
	let no = null;
	const allowed = () => {
		const same = objectOf(targetUuid) === t.target && t.target.geometry.attributes.position === stood.position && t.target.geometry.attributes.uv === stood.uv && materialAt(t.target, t.slot) === t.material;
		no = same ? (opts.refused?.() ?? null) : 'The object changed meanwhile; try again';
		return !no;
	};
	if (!allowed()) return { error: /** @type {any} */ (no) };
	const own = !historyBatchOpen();
	if (own) beginHistoryBatch();
	let applied = 0;
	try {
		for (const [key, png] of images) {
			// a refusal ends it: the next map must not land alone
			if (!(await setObjectsMapSlot([targetUuid], key, png, t.slot, allowed))) break;
			applied++;
		}
	} finally {
		if (own) endHistoryBatch(t.want.length > 1 ? 'Bake normal and AO' : t.want[0] === 'ao' ? 'Bake AO' : 'Bake normal map');
	}
	if (applied < images.length) return { error: (no ?? 'The baked maps could not be set on that material') + (applied ? '. The first map was set; undo takes it off' : '') };
	return {
		size,
		maps: t.want,
		covered: Math.round((covered / (size * size)) * 1000) / 1000,
		hitShare: Math.round((hits / covered) * 1000) / 1000,
		ms: Math.round(performance.now() - t0),
		distance: results[0].distance
	};
}
