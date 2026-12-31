// 100 C1 — THE SKY AND THE ENVIRONMENT ACROSS A SWITCH (lazy chunk; WebGL side only).
//
// The environment map and an HDRI sky background are RENDER TARGETS of the WebGL context (a PMREM,
// a cube render target): their pixels exist only on that context's GPU. Releasing the context
// for the Cinematic view loses them twice over — the WebGPU renderer cannot read them (spike W16: the
// sky missing, grey), and after the restore they come back EMPTY (spike W19: the scene darker, no
// reflections) because three re-creates a render target's storage but not what was drawn into it.
//
// So before the release each one is unrolled to a CPU equirect (half float, mip 0), which the WebGPU
// renderer takes as an ordinary equirect environment / background; after the restore the SAME target
// objects are refilled in place from it (PMREMGenerator.fromEquirectangular(eq, target) /
// WebGLCubeRenderTarget.fromEquirectangularTexture), so every owner (hdriRuntime's caches, the
// `applied` checks in environment.js) still holds the texture it made.
import * as THREE from 'three';
import { createRenderTarget, readPixelsSync } from '../render/renderTargets.js';

const VERTEX = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const DIRECTION = `
	float phi = (vUv.x - 0.5) * 2.0 * PI;
	float theta = (vUv.y - 0.5) * PI;
	vec3 dir = vec3(cos(theta) * cos(phi), sin(theta), cos(theta) * sin(phi));`;

/** @param {any} t a PMREM (r187: a cube render target texture with prefiltered mips) */
const isPmrem = (t) => !!t?.isPMREMTexture;
/** @param {any} t is this texture's content only on the GL context? */
export const livesOnGpu = (t) => !!t && !!t.isTexture && !!t.isRenderTargetTexture;

/**
 * One full-screen pass that samples `tex` along every equirect direction, read back as half floats.
 * @param {any} gl the WebGL renderer (context alive) @param {any} tex a PMREM or another cube texture
 * @returns {THREE.DataTexture | null}
 */
export function unrollToEquirect(gl, tex) {
	if (!tex?.isCubeTexture) return null;
	const size = tex.image?.[0]?.height ?? tex.image?.height ?? tex.source?.data?.height;
	// a PMREM refill sizes its cube from the equirect's width / 4: keep that exact for a PMREM source
	const width = isPmrem(tex) ? Math.min(4096, size * 4) : Math.min(2048, Math.max(256, (size || 256) * 2));
	const height = width / 2;
	// three samples a cube RENDER TARGET unflipped and a loaded CubeTexture with x flipped (flipEnvMap)
	const flip = tex.isRenderTargetTexture ? 1 : -1;
	// level 0 asked for by name: a PMREM's other mips are blurrier on purpose
	const material = new THREE.ShaderMaterial({
		uniforms: { envMap: { value: tex } },
		vertexShader: VERTEX,
		fragmentShader: `uniform samplerCube envMap; varying vec2 vUv;
			#include <common>
			void main() { ${DIRECTION} gl_FragColor = vec4(textureLod(envMap, vec3(${flip.toFixed(1)} * dir.x, dir.yz), 0.0).rgb, 1.0); }`
	});
	material.depthTest = false;
	material.depthWrite = false;
	material.toneMapped = false;
	const target = createRenderTarget(width, height, { type: THREE.FloatType, format: THREE.RGBAFormat, depthBuffer: false, generateMipmaps: false });
	const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
	quad.frustumCulled = false;
	const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
	const prevTarget = gl.getRenderTarget();
	const prevXr = gl.xr?.enabled;
	try {
		if (gl.xr) gl.xr.enabled = false;
		gl.setRenderTarget(target);
		gl.render(quad, cam);
		const data = new Float32Array(width * height * 4);
		readPixelsSync(gl, target, 0, 0, width, height, data);
		// half floats: the WebGPU renderer filters them everywhere (float32 filtering is an optional feature)
		const half = new Uint16Array(data.length);
		for (let i = 0; i < data.length; i++) {
			const v = data[i];
			half[i] = THREE.DataUtils.toHalfFloat(v > 65000 ? 65000 : v >= 0 ? v : 0);
		}
		const eq = new THREE.DataTexture(half, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
		eq.mapping = THREE.EquirectangularReflectionMapping;
		eq.colorSpace = THREE.LinearSRGBColorSpace;
		eq.minFilter = THREE.LinearFilter;
		eq.magFilter = THREE.LinearFilter;
		eq.generateMipmaps = false;
		eq.flipY = false;
		eq.name = 'cinematic-equirect';
		/** @type {any} */ (eq).standsFor = tex; // hdriRuntime.js takes it off the scene as it would the original
		eq.needsUpdate = true;
		return eq;
	} catch {
		return null;
	} finally {
		gl.setRenderTarget(prevTarget);
		if (gl.xr) gl.xr.enabled = prevXr;
		target.dispose();
		material.dispose();
		quad.geometry.dispose();
	}
}

/**
 * Before the WebGL context goes: unroll what only lives on it, and point the scene at the copies.
 * @param {any} gl @param {any} scene
 * @returns {{ environment: any, background: any, eqEnv: any, eqBg: any, kind: string }}
 */
export function captureEnvironment(gl, scene) {
	/** @type {{ environment: any, background: any, eqEnv: any, eqBg: any, kind: string }} */
	const rec = { environment: scene.environment, background: scene.background, eqEnv: null, eqBg: null, kind: 'none' };
	if (livesOnGpu(scene.environment)) {
		rec.eqEnv = unrollToEquirect(gl, scene.environment);
		rec.kind = rec.eqEnv ? 'unrolled' : 'dropped';
	} else if (scene.environment) rec.kind = 'kept';
	if (livesOnGpu(scene.background))
		rec.eqBg = scene.background === scene.environment ? rec.eqEnv : unrollToEquirect(gl, scene.background);
	return rec;
}

/** the WebGPU view's scene: the copies in place of the GL-only textures @param {any} scene @param {ReturnType<typeof captureEnvironment>} rec */
export function useCopies(scene, rec) {
	// also before every frame: a change of light, fog or look while the view is on puts the originals back (hdriRuntime.js),
	// and this renderer reads them as black: no sky light, shadow sides black, water with nothing to mirror
	if (scene.environment === rec.environment && livesOnGpu(rec.environment)) scene.environment = rec.eqEnv;
	if (scene.background === rec.background && livesOnGpu(rec.background)) scene.background = rec.eqBg;
}

/**
 * After the WebGL context is back: the originals return and their targets are drawn again from the
 * copies (in place, same objects). The scene's CURRENT environment wins if somebody changed it while
 * the view was on (a sky picked in the view): then only the copies are dropped.
 * @param {any} gl @param {any} scene @param {ReturnType<typeof captureEnvironment>} rec
 */
export function restoreEnvironment(gl, scene, rec) {
	/** @type {any[]} */
	const refilled = [];
	/** @type {string[]} */
	const errors = [];
	/** @param {any} tex @param {any} eq */
	const refill = (tex, eq) => {
		if (!eq || !livesOnGpu(tex) || refilled.includes(tex)) return;
		const target = tex.renderTarget;
		if (!target) return;
		try {
			if (isPmrem(tex)) {
				// prefilter again into the SAME target (r187 takes a caller's target; r186 did not)
				const gen = new THREE.PMREMGenerator(gl);
				gen.fromEquirectangular(eq, target);
				gen.dispose();
			} else if (typeof target.fromEquirectangularTexture === 'function') {
				target.fromEquirectangularTexture(gl, eq);
			}
			refilled.push(tex);
		} catch (e) {
			// the original stays empty: the next environment change rebuilds it (said in the switch record)
			errors.push(String(/** @type {any} */ (e)?.message ?? e).slice(0, 200));
		}
	};
	if (scene.environment === rec.eqEnv) scene.environment = rec.environment;
	if (scene.background === rec.eqBg) scene.background = rec.background;
	// the view's renderer marks such a texture as new when it meets one (a sky set while the view was on): there is nothing to
	// upload, and the standard view threw on every frame
	for (const t of [rec.environment, rec.background, scene.environment, scene.background]) if (livesOnGpu(t)) t.version = 0;
	refill(rec.environment, rec.eqEnv);
	refill(rec.background, rec.eqBg);
	rec.eqEnv?.dispose?.();
	if (rec.eqBg !== rec.eqEnv) rec.eqBg?.dispose?.();
	return errors.length ? { refilled: refilled.length, errors } : { refilled: refilled.length };
}
