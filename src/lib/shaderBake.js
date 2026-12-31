// bake-slot-shader: "Bake to texture". Draws one material slot's shader into the slot's colour image, so the image
// keeps the look and the shader can be detached. The shader stays until the person detaches it.
// How: a copy of the slot's COMPILED material draws the mesh in UV space (shaderBakeCore uvBakeVertex) into a render
// target. A graph shader writes the surface colour (three's diffuseColor, its albedo tap included) with the base
// colour set to white, so base colour x baked map is the look; own GLSL writes its own output. View-dependent parts
// see one fixed camera in front of the object; time is what it is at the bake. The image goes in through
// setObjectsTexture: the texture path every map takes (one undo step, every peer, the save), encoded like a picked map.
import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup, globalRenderer, isVRMode } from '../stores/sceneStore.js';
import { phoneShellActive } from './ui/phoneShell.js';
import { isShaderDriven, shaderProductOf, baseMaterialOf, shaderLayerOn } from './shaderGraph.js';
import { guardedCodeDraw } from './shaderCodeGuard.js';
import { createRenderTarget, readPixelsSync } from './render/renderTargets.js';
import { mainContextReleased } from './render/view.js';
import { slotIdsOf, ownMaterialsOf } from './slotDraw.js';
import { materialAt, setObjectsTexture } from './materialsHandler.js';
import { texTransformOf } from './materialMapTextures.js';
import { isIdentityTexTransform } from './materialParamRules.js';
import { bakeRefusal, bakeSizeFor, bakedImage, uvBakeVertex, albedoBakeFragment, BAKE_LIMITS } from './shaderBakeCore.js';

export { BAKE_LIMITS };
export { MESH_BAKE_LIMITS } from './shaderBakeCore.js';

/** the Cinematic view has the graphics card: a bake would come out empty */
export const BAKE_NOT_IN_CINEMATIC = 'Baking needs the standard view. Turn Cinematic off and try again';

/** is this a device a bake runs on (desktop: no phone shell, no coarse pointer, not in VR) */
export function bakeDesktop() {
	if (typeof window === 'undefined') return false;
	const coarse = !!window.matchMedia?.('(pointer: coarse)').matches;
	return !coarse && !get(phoneShellActive) && !get(isVRMode);
}

/** @param {string} uuid */
function objectOf(uuid) {
	/** @type {any} */
	const group = get(objectsGroup);
	return group?.getObjectByProperty?.('uuid', uuid) ?? null;
}

/**
 * What a bake of (object, slot) would work on, or why it cannot run.
 * @param {string} uuid @param {number} [slot]
 * @returns {{error: string} | {object: any, slot: number, slotId: string | null, product: any, own: any}}
 */
export function bakeTarget(uuid, slot = 0) {
	const object = objectOf(uuid);
	if (!object?.isMesh || !object.geometry) return { error: 'That is not a mesh' };
	const multi = Array.isArray(object.material);
	const ids = multi ? slotIdsOf(ownMaterialsOf(object)) : [];
	if (multi && !(slot >= 0 && slot < ids.length)) return { error: 'That object has no material slot ' + slot };
	if (!multi && slot) return { error: 'That object has one material: use slot 0' };
	const slotId = multi ? ids[slot] : null;
	// a material list driven by its all-slots shader is driven per slot (`<uuid>/<slot id>` targets)
	const product = shaderProductOf(uuid, slotId);
	const driven = !!product && (multi ? isShaderDriven(uuid, slotId) : isShaderDriven(uuid));
	const own = multi ? materialAt(object, slot) : (baseMaterialOf(uuid) ?? materialAt(object, 0));
	const map = own?.map;
	// own GLSL: only once its first frame passed the guard here (the program the view runs, not only the worker test)
	const code = product?.userData?.shaderCodeHash;
	const refusal = bakeRefusal({
		desktop: bakeDesktop(),
		shadersOn: shaderLayerOn(),
		driven,
		codeReady: !code || Number.isFinite(product.userData.shaderCodeFirstFrameMs),
		hasUv: !!object.geometry.attributes?.uv,
		tiled: !!own && !isIdentityTexTransform(texTransformOf(own)),
		hasMap: !!map,
		mapImage: !map?.isCompressedTexture
	});
	if (refusal) return { error: refusal };
	if (!own || !('map' in own)) return { error: 'This material cannot hold a colour texture' };
	return { object, slot, slotId, product, own };
}

/**
 * The material that draws the product in UV space. A copy: the live one, its program and its uniforms stay as they
 * are (a graph's uniform records are shared, so the bake sees today's values).
 * @param {any} product
 */
function bakeMaterialFor(product) {
	if (product.isShaderMaterial) {
		const vertexShader = uvBakeVertex(product.vertexShader);
		if (!vertexShader) return null;
		return new THREE.ShaderMaterial({
			vertexShader,
			fragmentShader: product.fragmentShader,
			uniforms: product.uniforms,
			defines: { ...(product.defines ?? {}) },
			glslVersion: product.glslVersion ?? null,
			side: THREE.DoubleSide,
			depthTest: false,
			depthWrite: false,
			blending: THREE.NoBlending
		});
	}
	// Material.copy deep-copies userData through JSON: keep it out of the copy (it can hold textures)
	const userData = product.userData;
	product.userData = {};
	let material;
	try {
		material = product.clone();
	} finally {
		product.userData = userData;
	}
	// three's MeshStandardMaterial.copy resets `defines`: a graph reading UV needs its USE_UV (shaderBackends)
	material.defines = { ...(product.defines ?? {}) };
	material.transparent = false;
	const compile = product.onBeforeCompile;
	material.onBeforeCompile = (/** @type {any} */ shader, /** @type {any} */ renderer) => {
		if (typeof compile === 'function') compile.call(product, shader, renderer);
		shader.vertexShader = uvBakeVertex(shader.vertexShader) ?? shader.vertexShader;
		shader.fragmentShader = albedoBakeFragment(shader.fragmentShader) ?? shader.fragmentShader;
	};
	const key = typeof product.customProgramCacheKey === 'function' ? product.customProgramCacheKey() : '';
	material.customProgramCacheKey = () => key + '|uvbake';
	material.color?.setRGB?.(1, 1, 1); // the base colour stays on the material: the map carries the rest
	material.vertexColors = false; // likewise vertex colours
	material.side = THREE.DoubleSide; // a UV island can be mirrored
	material.depthTest = false;
	material.depthWrite = false;
	material.transparent = false;
	material.blending = THREE.NoBlending;
	return material;
}

/** the one fixed view: in front of the object (+Z), a little above, looking at its middle @param {any} object */
function bakeCamera(object) {
	const sphere = new THREE.Box3().setFromObject(object).getBoundingSphere(new THREE.Sphere());
	const r = Math.max(sphere.radius, 1e-3);
	const camera = new THREE.PerspectiveCamera(40, 1, r * 0.01, r * 20);
	camera.position.copy(sphere.center).add(new THREE.Vector3(0, 0.35, 1).normalize().multiplyScalar(r * 3));
	camera.lookAt(sphere.center);
	camera.updateMatrixWorld(true);
	return camera;
}

/**
 * Draw the target's shader in UV space and read it back as an image (top row first, padded, opaque).
 * @param {{object: any, slot: number, product: any, own: any}} t @param {number} [asked] pixels
 * @param {number} [ceiling] the largest side (the glTF export offers 2048; the Inspector bake stays at 1024)
 * @returns {{error: string} | {data: Uint8ClampedArray, size: number, covered: number, flipY: boolean}}
 */
export function renderBake(t, asked, ceiling) {
	/** @type {any} */
	const renderer = get(globalRenderer);
	if (!renderer?.readRenderTargetPixels) return { error: 'Baking needs the 3D view' };
	if (renderer.xr?.isPresenting) return { error: 'Baking a shader works on a desktop only' };
	if (mainContextReleased()) return { error: BAKE_NOT_IN_CINEMATIC };
	const size = bakeSizeFor(asked, renderer.capabilities?.maxTextureSize, ceiling);
	const material = bakeMaterialFor(t.product);
	if (!material) return { error: 'This shader could not be drawn for baking' };
	const multi = Array.isArray(t.object.material);
	/** @type {any} */
	let materials = material;
	if (multi) {
		materials = new Array(t.object.material.length);
		materials[t.slot] = material; // the other slots' faces are not drawn
	}
	const mesh = new THREE.Mesh(t.object.geometry, materials);
	t.object.updateWorldMatrix(true, false);
	mesh.matrixAutoUpdate = false;
	mesh.matrix.copy(t.object.matrixWorld);
	mesh.frustumCulled = false; // the UV square is not where the mesh is
	const scene = new THREE.Scene();
	scene.add(new THREE.AmbientLight(0xffffff, 1)); // only for a material with no colour point (lit output)
	scene.add(mesh);
	const camera = bakeCamera(t.object);
	const target = createRenderTarget(size, size, { depthBuffer: false, type: THREE.UnsignedByteType });
	const pixels = new Uint8Array(size * size * 4);
	const hash = t.product?.userData?.shaderCodeHash;
	let refused = '';
	const before = {
		target: renderer.getRenderTarget(),
		autoClear: renderer.autoClear,
		color: renderer.getClearColor(new THREE.Color()),
		alpha: renderer.getClearAlpha()
	};
	try {
		renderer.setRenderTarget(target);
		renderer.setClearColor(0x000000, 0);
		renderer.clear(true, false, false);
		renderer.autoClear = false;
		const draw = () => {
			renderer.render(scene, camera);
			readPixelsSync(renderer, target, 0, 0, size, size, pixels); // synchronous: the guard times the whole draw
		};
		// own GLSL draws inside the first-frame guard and its journal, like every other draw of it
		// the bake variant compiles before the clock starts; its own compile failure says no to the bake only
		if (hash) refused = guardedCodeDraw(material, hash, draw, { warm: () => renderer.compile(scene, camera), variant: true });
		else draw();
	} finally {
		renderer.setRenderTarget(before.target);
		renderer.autoClear = before.autoClear;
		renderer.setClearColor(before.color, before.alpha);
		target.dispose();
		material.dispose();
	}
	if (refused) return { error: refused };
	// the image shows through a texture that inherits the old map's flipY (applyMap): a glTF map does not flip
	const flipY = t.own.map ? t.own.map.flipY !== false : true;
	const image = bakedImage(pixels, size, { flipY });
	if (!image.covered) return { error: 'The bake drew nothing: check the UVs and the shader' };
	return { ...image, flipY };
}

/** @param {{data: Uint8ClampedArray, size: number}} image @returns {Promise<Blob | null>} */
async function pngOf(image) {
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = image.size;
	const ctx = canvas.getContext('2d');
	if (!ctx) return null;
	ctx.putImageData(new ImageData(/** @type {any} */ (image.data), image.size, image.size), 0, 0);
	return await new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

/**
 * Bake one slot's shader into that slot's colour texture: one undo step, sent to every peer, saved with the scene.
 * The shader stays on until the person detaches it.
 * @param {string} uuid @param {number} [slot] @param {{size?: number}} [opts]
 * @returns {Promise<{error: string} | {size: number, covered: number}>}
 */
export async function bakeSlotShader(uuid, slot = 0, opts = {}) {
	const t = bakeTarget(uuid, slot);
	if ('error' in t) return t;
	const image = renderBake(t, opts.size);
	if ('error' in image) return image;
	const png = await pngOf(image);
	if (!png) return { error: 'The baked image could not be saved' };
	// the bake is opaque: it takes the compact encoding every picked map takes (downscaleImage), not a lossless PNG
	const applied = await setObjectsTexture([uuid], png, slot, { lossless: false });
	if (!applied) return { error: 'The baked image could not be set as the texture' };
	return { size: image.size, covered: Math.round(image.covered * 1000) / 1000 };
}
