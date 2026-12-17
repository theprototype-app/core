// SPIKE (light-probes-spike): bake a fixed probe grid for the live scene ONCE and light each
// object from its own interpolated probe. Throwaway measuring code, reached only through the
// debug hooks (window.__tp.test.v1.probeSpike); nothing here is saved, shared or shown in the UI.
//
// Per-object probe: a lit material gets `uniform vec3 tpProbe[9]` and one line in
// lights_fragment_begin that adds three's own getLightProbeIrradiance(tpProbe, normal) to the
// indirect irradiance. Each mesh's onBeforeRender writes its probe (sampled at its world centre)
// into the material's uniform and asks for an upload, so meshes that share a material still get
// their own value per draw.

import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalScene, globalCamera, globalRenderer } from '../../stores/sceneStore.js';
import { collectBakeScene, whyNotStatic } from './bakeScene.js';
import { objectsGroup } from '../../stores/sceneStore.js';
import { buildBvh } from './bakeTraceCore.js';
import { sphereDirs, planProbeGrid, bakeProbes, sampleProbes } from './probeBakeCore.js';

/** @type {any} */
let state = null;

/** world-space triangle soup + per-triangle albedo from collectBakeScene's mesh entries */
function flatten(meshes) {
	let n = 0;
	for (const m of meshes) n += (m.index ? m.index.length : m.pos.length / 3) / 3;
	const tris = new Float32Array(n * 9);
	const albedo = new Float32Array(n * 3);
	const v = new THREE.Vector3();
	const mat = new THREE.Matrix4();
	const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
	let k = 0;
	for (const m of meshes) {
		mat.fromArray(m.world);
		const count = m.index ? m.index.length : m.pos.length / 3;
		for (let i = 0; i < count; i++) {
			const vi = m.index ? m.index[i] : i;
			v.set(m.pos[vi * 3], m.pos[vi * 3 + 1], m.pos[vi * 3 + 2]).applyMatrix4(mat);
			tris[k * 3] = v.x;
			tris[k * 3 + 1] = v.y;
			tris[k * 3 + 2] = v.z;
			min[0] = Math.min(min[0], v.x); min[1] = Math.min(min[1], v.y); min[2] = Math.min(min[2], v.z);
			max[0] = Math.max(max[0], v.x); max[1] = Math.max(max[1], v.y); max[2] = Math.max(max[2], v.z);
			if (k % 3 === 0) albedo.set(m.albedo, (k / 3) * 3);
			k++;
		}
	}
	return { tris, albedo, bounds: { min, max } };
}

/**
 * Bake the grid. Main thread on purpose (the spike times the kernel itself; a lane moves it to a Worker).
 * @param {{ spacing?: number, maxProbes?: number, rays?: number, bounds?: { min: number[], max: number[] } }} [o]
 */
export function bake(o = {}) {
	const t0 = performance.now();
	const sc = collectBakeScene();
	const t1 = performance.now();
	const { tris, albedo, bounds } = flatten(sc.meshes);
	const bvh = buildBvh(tris);
	const t2 = performance.now();
	const grid = planProbeGrid(o.bounds ?? bounds, o.spacing ?? 1, o.maxProbes ?? 512);
	const rays = o.rays ?? 256;
	const sh = new Float32Array(grid.count * 27);
	const valid = new Uint8Array(grid.count);
	const diag = Math.hypot(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]);
	bakeProbes({ bvh, albedo, lights: sc.lights, dirs: sphereDirs(rays), bias: Math.max(1e-3, diag * 1e-4), far: diag * 2 + 1 }, grid, sh, valid);
	const t3 = performance.now();
	state = { grid, sh, valid };
	let invalid = 0;
	for (const x of valid) invalid += x ? 0 : 1;
	let peak = 0;
	for (let p = 0; p < grid.count; p++) peak = Math.max(peak, sh[p * 27], sh[p * 27 + 1], sh[p * 27 + 2]);
	return {
		meshes: sc.meshes.length,
		tris: tris.length / 9,
		lights: sc.lights.length,
		grid: { dims: grid.dims, step: grid.step.map((s) => +s.toFixed(3)), count: grid.count },
		rays,
		invalid,
		peakDc: +peak.toFixed(4),
		ms: { collect: +(t1 - t0).toFixed(1), bvh: +(t2 - t1).toFixed(1), probes: +(t3 - t2).toFixed(1) },
		bytes: { sh: sh.byteLength, valid: valid.byteLength, float16: grid.count * 27 * 2 }
	};
}

const LINE = 'vec3 irradiance = getAmbientLightIrradiance( ambientLightColor );';
const center = new THREE.Vector3();
/** @type {Map<any, { uni: { value: Float32Array }, orig: any, key: any }>} */
const patched = new Map();
/** @type {Map<any, any>} */
const hooked = new Map();
let gain = 1;

function patchMaterial(m) {
	if (patched.has(m)) return patched.get(m);
	const uni = { value: new Float32Array(27) };
	const rec = { uni, orig: m.onBeforeCompile, key: m.customProgramCacheKey };
	m.onBeforeCompile = (shader, r) => {
		rec.orig?.call(m, shader, r);
		if (!shader.fragmentShader.includes('#include <lights_fragment_begin>')) return;
		shader.uniforms.tpProbe = uni;
		shader.fragmentShader = shader.fragmentShader
			.replace('#include <lights_pars_begin>', '#include <lights_pars_begin>\nuniform vec3 tpProbe[ 9 ];')
			.replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace(LINE, LINE + '\n\tirradiance += getLightProbeIrradiance( tpProbe, geometryNormal );'));
	};
	m.customProgramCacheKey = () => (rec.key ? rec.key.call(m) : '') + '|tpProbe';
	m.needsUpdate = true;
	patched.set(m, rec);
	return rec;
}

const isLit = (m) => !!(m && (m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial || m.isMeshToonMaterial));

/**
 * Light every lit mesh in the scene from the grid (worst case: in a lane only moving objects need it).
 * @param {{ gain?: number, perObject?: boolean, dynamicOnly?: boolean }} [o] perObject false = sample once at install
 *   (static value, no per-draw upload); dynamicOnly = only meshes the lightmap bake leaves out (moving / physics)
 */
export function apply(o = {}) {
	if (!state) return { error: 'bake first' };
	gain = o.gain ?? 1;
	const scene = get(globalScene);
	const tmp = new Float32Array(27);
	let meshes = 0, mats = 0;
	const group = get(objectsGroup);
	scene?.traverse((obj) => {
		if (!obj.isMesh || hooked.has(obj)) return;
		if (o.dynamicOnly) {
			const why = whyNotStatic(obj, group);
			if (!why || ['overlay', 'not a mesh', 'not in the scene', 'hidden'].includes(why)) return;
		}
		const list = (Array.isArray(obj.material) ? obj.material : [obj.material]).filter(isLit);
		if (!list.length) return;
		const recs = list.map(patchMaterial);
		meshes++;
		const prev = obj.onBeforeRender;
		const sampleInto = () => {
			if (!obj.geometry.boundingSphere) obj.geometry.computeBoundingSphere();
			center.copy(obj.geometry.boundingSphere.center).applyMatrix4(obj.matrixWorld);
			sampleProbes(state.grid, state.sh, state.valid, center.x, center.y, center.z, tmp);
			for (let k = 0; k < 27; k++) tmp[k] *= gain;
		};
		if (o.perObject === false) {
			sampleInto();
			for (const r of recs) r.uni.value.set(tmp);
		}
		obj.onBeforeRender = function (...args) {
			prev?.apply(this, args);
			if (o.perObject === false) return;
			sampleInto();
			for (const m of list) {
				patched.get(m).uni.value.set(tmp);
				m.uniformsNeedUpdate = true;
			}
		};
		hooked.set(obj, prev);
	});
	mats = patched.size;
	return { meshes, materials: mats };
}

/** take every patch off */
export function remove() {
	for (const [obj, prev] of hooked) obj.onBeforeRender = prev;
	hooked.clear();
	for (const [m, rec] of patched) {
		m.onBeforeCompile = rec.orig;
		m.customProgramCacheKey = rec.key;
		m.needsUpdate = true;
	}
	patched.clear();
}

/**
 * Time `frames` renders of the main scene with the current camera; a 1 px readPixels makes the GPU
 * finish before the clock stops. Returns ms per frame (CPU submit + GPU, end to end).
 * @param {number} [frames]
 */
export function timeFrames(frames = 120) {
	const r = get(globalRenderer), scene = get(globalScene), cam = get(globalCamera);
	if (!r || !scene || !cam) return { error: 'no renderer' };
	const gl = r.getContext();
	const px = new Uint8Array(4);
	const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
	for (let i = 0; i < 5; i++) r.render(scene, cam);
	sync();
	const t0 = performance.now();
	for (let i = 0; i < frames; i++) r.render(scene, cam);
	sync();
	const t1 = performance.now();
	return { msPerFrame: +((t1 - t0) / frames).toFixed(3), calls: r.info.render.calls, tris: r.info.render.triangles, programs: r.info.programs?.length ?? null };
}

/** read a block of pixels' mean (rgb 0..255) from the main canvas after one render @param {number[]} [rect] x,y,w,h in css-free gl pixels */
export function meanPixels(rect) {
	const r = get(globalRenderer), scene = get(globalScene), cam = get(globalCamera);
	r.render(scene, cam);
	const gl = r.getContext();
	const [x, y, w, h] = rect ?? [0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight];
	const buf = new Uint8Array(w * h * 4);
	gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
	let s0 = 0, s1 = 0, s2 = 0;
	for (let i = 0; i < buf.length; i += 4) {
		s0 += buf[i];
		s1 += buf[i + 1];
		s2 += buf[i + 2];
	}
	const n = buf.length / 4;
	return [+(s0 / n).toFixed(2), +(s1 / n).toFixed(2), +(s2 / n).toFixed(2)];
}

export function probeSpikeDebug() {
	return { baked: !!state, grid: state?.grid ?? null, patched: patched.size, hooked: hooked.size };
}
