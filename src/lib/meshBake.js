// bake-ao-normal: "Bake from a detailed mesh". The surface detail of one mesh (a sculpt, a high-poly model) goes
// into another mesh's normal and AO maps, so the light one looks like the heavy one. With no detailed mesh the
// target's own AO is baked. The rays run in workers (meshBake.worker.js, meshBakeCore.js), in row bands; the images
// go in through setObjectsMapSlot: the path every picked map takes (undo, every peer, the save), both maps as ONE
// undo step.
import { Box3, Vector3 } from 'three';
import { get } from 'svelte/store';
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
import { padIslands } from './shaderBakeCore.js';
import {
	meshBakeRefusal,
	meshBakeSizeFor,
	worldMeshOf,
	bvhOf,
	rowBands,
	mergeRowBands,
	AO_SAMPLES,
	AO_SAMPLES_MAX,
	MESH_BAKE_PAD,
	MESH_BAKE_LIMITS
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
	if (tris > NEAR_MAX_TRIS) return { error: 'the objects around it have ' + tris + ' triangles (at most ' + NEAR_MAX_TRIS + '): hide the heavy ones or use a smaller width' };
	const merged = mergedWorldMesh(meshes);
	const bvh = merged ? bvhOf(merged) : null;
	const m = object.matrixWorld;
	const scale = new Vector3().setFromMatrixScale(m);
	const s = (scale.x + scale.y + scale.z) / 3 || 1;
	const q = new Vector3();
	/** @type {any} */
	const hit = {};
	const grid = {
		work: 0,
		objects: meshes.length,
		near(/** @type {number[]} */ p, /** @type {number} */ r) {
			if (!bvh) return Infinity;
			grid.work += 150; // about what one closest-point search costs against one segment distance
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

/**
 * Bake the target's normal and/or AO maps from the detailed mesh, in workers. Both maps are ONE undo step, sent to
 * every peer and saved with the scene.
 * @param {string} targetUuid @param {string | null} sourceUuid null = the target's own AO
 * @param {{slot?: number, size?: number, want?: string[], samples?: number, distance?: number, onProgress?: (share: number) => void}} [opts]
 * @returns {Promise<{error: string} | {size: number, maps: string[], covered: number, hitShare: number, ms: number, distance: number}>}
 */
export async function bakeMeshMaps(targetUuid, sourceUuid, opts = {}) {
	if (running) return { error: 'A bake is already running' };
	const want = opts.want?.length ? opts.want : sourceUuid && sourceUuid !== targetUuid ? ['normal', 'ao'] : ['ao'];
	const t = meshBakeTarget(targetUuid, sourceUuid, opts.slot ?? 0, want);
	if ('error' in t) return t;
	if (!t.want.length) return { error: 'Nothing to bake: ask for normal, ao or both' };
	const t0 = performance.now();
	const size = meshBakeSizeFor(opts.size);
	t.target.updateWorldMatrix(true, false);
	t.source.updateWorldMatrix(true, false);
	const multi = Array.isArray(t.target.material);
	const target = worldMeshOf(t.target.geometry, t.target.matrixWorld.elements, { uv: true, slotGroups: multi ? [t.slot] : null });
	const source = worldMeshOf(t.source.geometry, t.source.matrixWorld.elements); // all its faces: every slot shades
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
	try {
		parts = await new Promise((resolve, reject) => {
			stop = (reason) => reject(new Error(reason));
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
							w.postMessage({ source, target, size, want: t.want, samples, flipY, rows, distance: opts.distance });
						})
				)
			).then(resolve, reject);
		});
	} catch (error) {
		return { error: cancelled ? 'The bake was cancelled' : String(/** @type {any} */ (error)?.message ?? error) };
	} finally {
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
	const own = !historyBatchOpen();
	if (own) beginHistoryBatch();
	let applied = 0;
	try {
		for (const [key, png] of images) applied += await setObjectsMapSlot([targetUuid], key, png, t.slot);
	} finally {
		if (own) endHistoryBatch(t.want.length > 1 ? 'Bake normal and AO' : t.want[0] === 'ao' ? 'Bake AO' : 'Bake normal map');
	}
	if (applied < images.length) return { error: 'The baked maps could not be set on that material' };
	return {
		size,
		maps: t.want,
		covered: Math.round((covered / (size * size)) * 1000) / 1000,
		hitShare: Math.round((hits / covered) * 1000) / 1000,
		ms: Math.round(performance.now() - t0),
		distance: results[0].distance
	};
}
