// LIGHT PROBES, APPLY: moving objects (and any other mesh the lightmap does not cover) take the baked
// bounce light from the probe grid the Bake light run left in the bake record (`probes`). Loaded by
// dynamic import from bakeApply.js only when a record has a grid.
//
// Per lit material: `uniform vec3 tpProbe[9]` and one line in lights_fragment_begin that adds three's
// own getLightProbeIrradiance(tpProbe, normal) to the indirect light (onBeforeCompile; no serializer
// writes it). Per mesh: onBeforeRender samples the grid at the mesh's world centre, only when it moved,
// and uploads only when the material last drew another mesh or the value changed, so a material shared
// by many meshes stays right per draw and a still object costs nothing.
//
// NEVER on a lightmapped mesh (that would count the bounce twice): the record's objects are skipped.
// WebGL only: the cinematic view (WebGPU) does not draw this, its Global light lights them there.

import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup } from '../../stores/sceneStore';
import { explorerItems, itemByHash, itemBlob } from '../explorer';
import { requestAsset } from '../assetShare';
import { whyNotStatic } from './bakeScene.js';
import { sampleProbes, unpackProbeBlob } from './probeBakeCore.js';

/** whyNotStatic reasons that mean "not a mesh we light" (everything else that is not baked is lit) */
const SKIP = new Set(['not a mesh', 'overlay', 'not in the scene', 'instanced']);
const LINE = 'vec3 irradiance = getAmbientLightIrradiance( ambientLightColor );';

/** @param {any} m */
const isLit = (m) => !!(m && !m.isShaderMaterial && (m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial || m.isMeshToonMaterial));

/** the grid on screen @type {{ hash: string, grid: { origin: number[], step: number[], dims: number[] }, sh: Float32Array, flags: Uint8Array } | null} */
let state = null;
/** the record's probes entry now wanted (null = none) @type {any} */
let wanted = null;
let gain = 1;
/** uuids the lightmap covers @type {Set<string>} */
let baked = new Set();
/** @type {(() => void) | null} */
let unwatch = null;
/** a generation: bumping it makes every mesh resample (new grid, new strength) */
let gen = 0;

/** @typedef {{ uni: { value: Float32Array }, orig: any, key: any, owner: any, ver: number, compiled: boolean }} MatRec */
/** @type {Map<any, MatRec>} */
const patched = new Map();
/** @typedef {{ prev: any, sh: Float32Array, c: number[], gen: number, ver: number }} MeshRec */
/** @type {Map<any, MeshRec>} */
const hooked = new Map();
const center = new THREE.Vector3();

/** @param {any} m @returns {MatRec} */
function patchMaterial(m) {
	const have = patched.get(m);
	if (have) return have;
	/** @type {MatRec} */
	const rec = { uni: { value: new Float32Array(27) }, orig: m.onBeforeCompile, key: m.customProgramCacheKey, owner: null, ver: -1, compiled: false };
	m.onBeforeCompile = function (/** @type {any} */ shader, /** @type {any} */ renderer) {
		rec.orig?.call(this, shader, renderer);
		if (!shader.fragmentShader.includes('#include <lights_fragment_begin>') || !THREE.ShaderChunk.lights_fragment_begin.includes(LINE)) return;
		shader.uniforms.tpProbe = rec.uni;
		shader.fragmentShader = shader.fragmentShader
			.replace('#include <lights_pars_begin>', '#include <lights_pars_begin>\nuniform vec3 tpProbe[ 9 ];')
			.replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace(LINE, LINE + '\n\tirradiance += getLightProbeIrradiance( tpProbe, geometryNormal );'));
		rec.compiled = true;
	};
	m.customProgramCacheKey = function () {
		return (rec.key ? rec.key.call(this) : '') + '|tpProbe';
	};
	m.needsUpdate = true;
	patched.set(m, rec);
	return rec;
}

/** @param {any} m */
function unpatchMaterial(m) {
	const rec = patched.get(m);
	if (!rec) return;
	m.onBeforeCompile = rec.orig;
	m.customProgramCacheKey = rec.key;
	// a prototype method we shadowed goes back to the prototype's
	if (m.onBeforeCompile === THREE.Material.prototype.onBeforeCompile) delete m.onBeforeCompile;
	if (m.customProgramCacheKey === THREE.Material.prototype.customProgramCacheKey) delete m.customProgramCacheKey;
	m.needsUpdate = true;
	patched.delete(m);
}

/** @param {any} mesh */
function hook(mesh) {
	/** @type {MeshRec} */
	const rec = { prev: mesh.onBeforeRender, sh: new Float32Array(27), c: [NaN, NaN, NaN], gen: -1, ver: 0 };
	hooked.set(mesh, rec);
	mesh.onBeforeRender = function (/** @type {any[]} */ ...args) {
		rec.prev?.apply(this, args);
		const material = args[4];
		const mrec = patched.get(material);
		if (!mrec || !state) return;
		const g = this.geometry;
		if (!g.boundingSphere) g.computeBoundingSphere();
		center.copy(g.boundingSphere.center).applyMatrix4(this.matrixWorld);
		if (rec.gen !== gen || Math.abs(center.x - rec.c[0]) + Math.abs(center.y - rec.c[1]) + Math.abs(center.z - rec.c[2]) > 1e-4) {
			rec.c[0] = center.x;
			rec.c[1] = center.y;
			rec.c[2] = center.z;
			rec.gen = gen;
			sampleProbes(state.grid, state.sh, state.flags, center.x, center.y, center.z, rec.sh);
			if (gain !== 1) for (let k = 0; k < 27; k++) rec.sh[k] *= gain;
			rec.ver++;
		}
		if (mrec.owner !== rec || mrec.ver !== rec.ver) {
			mrec.uni.value.set(rec.sh);
			mrec.owner = rec;
			mrec.ver = rec.ver;
			material.uniformsNeedUpdate = true;
		}
	};
}

/** @param {any} mesh */
function unhook(mesh) {
	const rec = hooked.get(mesh);
	if (!rec) return;
	mesh.onBeforeRender = rec.prev;
	if (mesh.onBeforeRender === THREE.Object3D.prototype.onBeforeRender) delete mesh.onBeforeRender;
	hooked.delete(mesh);
}

/** take every patch off */
function removeAll() {
	for (const mesh of [...hooked.keys()]) unhook(mesh);
	for (const m of [...patched.keys()]) unpatchMaterial(m);
}

/** should this mesh take probe light? @param {any} o @param {any} group */
function wants(o, group) {
	if (!o?.isMesh || baked.has(o.uuid)) return false;
	const list = Array.isArray(o.material) ? o.material : [o.material];
	if (!list.some(isLit)) return false;
	return !SKIP.has(whyNotStatic(o, group));
}

/**
 * Hook every mesh that should take probe light and unhook the rest (objects arrive, move, get baked).
 * A material that a mesh WITHOUT probe light also draws with (a lightmapped static, an instanced copy)
 * is left alone: its uniform would carry the last probe value into that mesh's draw.
 */
export function rescanProbes() {
	if (!state || !wanted) return;
	/** @type {any} */
	const group = get(objectsGroup);
	/** @type {Set<any>} */
	const seen = new Set();
	/** @type {Set<any>} */
	const mats = new Set();
	/** @type {Set<any>} */
	const shared = new Set();
	group?.traverse?.((/** @type {any} */ o) => {
		if (!o.isMesh) return;
		const list = Array.isArray(o.material) ? o.material : [o.material];
		if (!wants(o, group)) {
			for (const m of list) shared.add(m);
			return;
		}
		seen.add(o);
		for (const m of list) if (isLit(m) && !m.lightMap?.userData?.bake) mats.add(m);
	});
	for (const m of shared) mats.delete(m);
	for (const mesh of [...hooked.keys()]) if (!seen.has(mesh)) unhook(mesh);
	for (const o of seen) if (!hooked.has(o)) hook(o);
	for (const m of mats) patchMaterial(m);
	for (const m of [...patched.keys()]) if (!mats.has(m)) unpatchMaterial(m);
}

/**
 * Show (or with no grid / the switch off, take away) the record's probe light.
 * @param {any} record the normalized bake record (or null)
 */
export async function syncProbes(record) {
	const p = record?.probes && !record.probes.off ? record.probes : null;
	wanted = p;
	baked = new Set((record?.objects ?? []).map((/** @type {any} */ o) => o.uuid));
	const nextGain = Number(record?.intensity?.light ?? 1);
	if (nextGain !== gain) {
		gain = nextGain;
		gen++;
	}
	if (!p) {
		unwatch?.();
		unwatch = null;
		removeAll();
		state = null;
		return;
	}
	if (state?.hash !== p.hash) {
		const loaded = await loadGrid(p);
		if (wanted !== p) return; // a newer record arrived while this one loaded
		if (!loaded) {
			removeAll();
			state = null;
			waitForBytes(p.hash, record);
			return;
		}
		state = loaded;
		gen++;
	}
	rescanProbes();
}

/** @param {any} p @returns {Promise<typeof state>} */
async function loadGrid(p) {
	const item = itemByHash(p.hash);
	if (!item) return null;
	const blob = await itemBlob(item.id);
	if (!blob) return null;
	const got = unpackProbeBlob(await blob.arrayBuffer(), p.count);
	if (!got) return null;
	return { hash: p.hash, grid: { origin: p.origin, step: p.step, dims: p.dims }, sh: got.sh, flags: got.flags };
}

/** @param {string} hash @param {any} record */
function waitForBytes(hash, record) {
	requestAsset(hash);
	unwatch?.();
	unwatch = explorerItems.subscribe(() => {
		if (!itemByHash(hash)) return;
		unwatch?.();
		unwatch = null;
		if (wanted?.hash === hash) syncProbes(record);
	});
}

/** test / debug view: which meshes and materials take probe light, and the value one mesh draws with */
export function probeApplyDebug(/** @type {string} */ uuid = '') {
	const mesh = uuid ? [...hooked.keys()].find((m) => m.uuid === uuid) : null;
	return {
		grid: state ? { hash: state.hash, dims: state.grid.dims, count: state.flags.length } : null,
		meshes: [...hooked.keys()].map((m) => m.uuid),
		materials: patched.size,
		compiled: [...patched.values()].filter((r) => r.compiled).length,
		sample: mesh ? Array.from(/** @type {MeshRec} */ (hooked.get(mesh)).sh) : null
	};
}
