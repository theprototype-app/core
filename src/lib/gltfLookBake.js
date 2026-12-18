// gltf-bake-export: "Bake looks into textures" for a glTF / GLB export. Loaded by dynamic import from
// fileHandler only when the option is on (boot-diet). It reads the live scene and changes nothing in it: every
// result is a COPY of a material, handed to the exporter through an export view (exportView `material` patch).
//
// Per material slot:
//   · a shader (graph or own GLSL) draws it: its colour is drawn into a texture with the Bake to texture path
//     (shaderBake renderBake: the same draw, the same first-frame guard), and the copy carries that as its map;
//   · it shows the scene's baked light (Bake light): a light pass draws, in the object's own UVs, what the light
//     map adds (albedo × light / π × AO) as an emissive texture, and the bake's AO as the occlusion texture.
//     The light map itself sits on the bake's own UV channel, which no file carries.
// Light probes are runtime only and stay out. Maps a person baked from a detailed mesh (normal, AO) are plain
// maps already and leave as they are. A mesh without UVs is exported as before, named in the summary.
import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalRenderer } from '../stores/sceneStore.js';
import { showToast, showInfoToast, dismissToastById } from '../stores/appStore';
import { bakeDesktop, bakeTarget, renderBake } from './shaderBake.js';
import { isShaderDriven } from './shaderGraph.js';
import { slotIdsOf, ownMaterialsOf } from './slotDraw.js';
import { materialAt } from './materialsHandler.js';
import { createRenderTarget, readPixelsSync } from './render/renderTargets.js';
import { bakeSizeFor, bakedImage } from './shaderBakeCore.js';
import {
	lookBakeNeeds,
	lookBakeSize,
	decodeEmissive,
	exportMaterialFields,
	lookBakeSummary,
	lookBakeProgress,
	LOOK_BAKE_MAX,
	LOOK_BAKE_DESKTOP_ONLY,
	LOOK_BAKE_NO_UV
} from './gltfLookBakeCore.js';

/** @param {any} t a texture the scene's Bake light made */
const isBakeTexture = (t) => !!t?.userData?.bake;

/** @param {number} ch @returns {string} three's attribute name for a UV channel */
const uvName = (ch) => (ch ? 'uv' + ch : 'uv');

/**
 * Every material slot under the roots that needs a bake, in tree order.
 * @param {any[]} roots
 * @returns {{mesh: any, slot: number, multi: boolean, shader: boolean, light: any}[]} `light` = the material holding the bake maps
 */
export function lookBakeTargets(roots) {
	/** @type {any[]} */
	const out = [];
	const seen = new Set();
	for (const root of roots)
		root?.traverse?.((/** @type {any} */ o) => {
			if (!o?.isMesh || !o.geometry || seen.has(o)) return;
			seen.add(o);
			const multi = Array.isArray(o.material);
			const ids = multi ? slotIdsOf(ownMaterialsOf(o)) : [];
			const count = multi ? o.material.length : 1;
			for (let slot = 0; slot < count; slot++) {
				const shader = multi ? !!ids[slot] && isShaderDriven(o.uuid, ids[slot]) : isShaderDriven(o.uuid);
				const live = multi ? o.material[slot] : o.material;
				const own = materialAt(o, slot);
				const light = isBakeTexture(live?.lightMap) ? live : isBakeTexture(own?.lightMap) ? own : null;
				const needs = lookBakeNeeds({ shader, light: !!light });
				if (needs) out.push({ mesh: o, slot, multi, shader, light });
			}
		});
	return out;
}

/**
 * A copy of a material for the file. Material.copy deep-copies userData through JSON (it can hold textures):
 * the copy shares it instead, read-only.
 * @param {any} m
 */
function copyOf(m) {
	const userData = m.userData;
	m.userData = {};
	let c;
	try {
		c = m.clone();
	} finally {
		m.userData = userData;
	}
	c.userData = userData;
	c.onBeforeCompile = () => {};
	return c;
}

/** a texture from a baked image @param {{data: Uint8ClampedArray, size: number}} image @param {{flipY: boolean, srgb: boolean, name: string}} o */
function textureOf(image, o) {
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = image.size;
	const ctx = canvas.getContext('2d');
	if (!ctx) return null;
	ctx.putImageData(new ImageData(/** @type {any} */ (image.data), image.size, image.size), 0, 0);
	const t = new THREE.CanvasTexture(canvas);
	t.flipY = o.flipY;
	t.colorSpace = o.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
	t.name = o.name;
	t.needsUpdate = true;
	return t;
}

/** @param {any} t @returns {THREE.Matrix3} */
function uvMatrix(t) {
	if (!t) return new THREE.Matrix3();
	if (t.matrixAutoUpdate) t.updateMatrix();
	return t.matrix.clone();
}

/**
 * The light pass: draws the mesh in its UV0 square. mode 0 = the baked light as emissive (encoded e / (1 + e)),
 * mode 1 = the bake's AO (its R channel as it is).
 * @param {{map: any, light: any, ao: any, emissiveMap: any}} maps
 */
function lightPassMaterial(maps) {
	const ch = {
		map: maps.map?.channel ?? 0,
		light: maps.light?.channel ?? 0,
		ao: maps.ao?.channel ?? 0,
		em: maps.emissiveMap?.channel ?? 0
	};
	const attrs = [...new Set(['uv', uvName(ch.map), uvName(ch.light), uvName(ch.ao), uvName(ch.em)])];
	return new THREE.RawShaderMaterial({
		glslVersion: THREE.GLSL3,
		vertexShader: `precision highp float;
${attrs.map((a) => 'in vec2 ' + a + ';').join('\n')}
uniform mat3 mapT, lightT, aoT, emT;
out vec2 vMap, vLight, vAo, vEm;
void main() {
	vMap = (mapT * vec3(${uvName(ch.map)}, 1.0)).xy;
	vLight = (lightT * vec3(${uvName(ch.light)}, 1.0)).xy;
	vAo = (aoT * vec3(${uvName(ch.ao)}, 1.0)).xy;
	vEm = (emT * vec3(${uvName(ch.em)}, 1.0)).xy;
	gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}`,
		fragmentShader: `precision highp float;
uniform sampler2D map, lightMap, aoMap, emissiveMap;
uniform vec3 color, emissive;
uniform float hasMap, hasAo, hasEm, lightI, aoI, diffuseK;
uniform int mode;
in vec2 vMap, vLight, vAo, vEm;
out vec4 outColor;
void main() {
	float aoTexel = hasAo > 0.5 ? texture(aoMap, vAo).r : 1.0;
	if (mode == 1) { outColor = vec4(vec3(aoTexel), 1.0); return; }
	vec3 albedo = color * (hasMap > 0.5 ? texture(map, vMap).rgb : vec3(1.0));
	float ao = (aoTexel - 1.0) * aoI + 1.0;
	vec3 e = albedo * texture(lightMap, vLight).rgb * lightI * 0.3183098861837907 * diffuseK * ao;
	e += emissive * (hasEm > 0.5 ? texture(emissiveMap, vEm).rgb : vec3(1.0));
	e = max(e, vec3(0.0));
	outColor = vec4(e / (1.0 + e), 1.0);
}`,
		uniforms: {
			map: { value: maps.map ?? null },
			lightMap: { value: maps.light },
			aoMap: { value: maps.ao ?? null },
			emissiveMap: { value: maps.emissiveMap ?? null },
			mapT: { value: uvMatrix(maps.map) },
			lightT: { value: uvMatrix(maps.light) },
			aoT: { value: uvMatrix(maps.ao) },
			emT: { value: uvMatrix(maps.emissiveMap) },
			color: { value: new THREE.Color(1, 1, 1) },
			emissive: { value: new THREE.Color(0, 0, 0) },
			hasMap: { value: maps.map ? 1 : 0 },
			hasAo: { value: maps.ao ? 1 : 0 },
			hasEm: { value: maps.emissiveMap ? 1 : 0 },
			lightI: { value: 1 },
			aoI: { value: 1 },
			diffuseK: { value: 1 },
			mode: { value: 0 }
		},
		side: THREE.DoubleSide,
		depthTest: false,
		depthWrite: false,
		blending: THREE.NoBlending
	});
}

/**
 * Draw the light pass for one slot. `lit` = the live material with the bake maps; `albedo` = the colour the file
 * will carry (the shader bake's texture, else the material's own map).
 * @param {{mesh: any, slot: number, multi: boolean}} t @param {any} lit @param {any} albedo @param {any} base @param {number} size
 * @returns {{error: string} | {emissive: {map: any, strength: number}, ao: any}}
 */
function renderLight(t, lit, albedo, base, size) {
	/** @type {any} */
	const renderer = get(globalRenderer);
	if (!renderer?.readRenderTargetPixels) return { error: 'baking needs the 3D view' };
	const light = lit.lightMap;
	const bakeAo = isBakeTexture(lit.aoMap) ? lit.aoMap : null;
	// a material with its own AO keeps it, and that AO also scales the baked light (three's aomap does)
	const ao = lit.aoMap ?? null;
	for (const tex of [light, ao, albedo, base.emissiveMap])
		if (tex && !t.mesh.geometry.attributes[uvName(tex.channel ?? 0)]) return { error: 'its baked light could not be read' };
	const material = lightPassMaterial({ map: albedo, light, ao, emissiveMap: base.emissiveMap });
	const u = material.uniforms;
	u.color.value.copy(base.color ?? new THREE.Color(1, 1, 1));
	if (base.emissive) u.emissive.value.copy(base.emissive).multiplyScalar(base.emissiveIntensity ?? 1);
	u.lightI.value = lit.lightMapIntensity ?? 1;
	u.aoI.value = lit.aoMapIntensity ?? 1;
	u.diffuseK.value = 1 - Math.min(1, Math.max(0, base.metalness ?? 0));
	/** @type {any} */
	let materials = material;
	if (t.multi) {
		materials = new Array(t.mesh.material.length);
		materials[t.slot] = material;
	}
	const mesh = new THREE.Mesh(t.mesh.geometry, materials);
	mesh.frustumCulled = false;
	const scene = new THREE.Scene();
	scene.add(mesh);
	const camera = new THREE.OrthographicCamera();
	const target = createRenderTarget(size, size, { depthBuffer: false, type: THREE.UnsignedByteType });
	const before = { target: renderer.getRenderTarget(), autoClear: renderer.autoClear, color: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha() };
	/** @param {number} mode */
	const draw = (mode) => {
		u.mode.value = mode;
		const px = new Uint8Array(size * size * 4);
		renderer.setRenderTarget(target);
		renderer.setClearColor(0x000000, 0);
		renderer.clear(true, false, false);
		renderer.render(scene, camera);
		readPixelsSync(renderer, target, 0, 0, size, size, px);
		return px;
	};
	let emissivePx, aoPx;
	try {
		renderer.autoClear = false;
		emissivePx = draw(0);
		aoPx = bakeAo ? draw(1) : null;
	} finally {
		renderer.setRenderTarget(before.target);
		renderer.autoClear = before.autoClear;
		renderer.setClearColor(before.color, before.alpha);
		target.dispose();
		material.dispose();
	}
	const { strength } = decodeEmissive(emissivePx);
	const name = (t.mesh.name || 'object') + (t.multi ? ' slot ' + t.slot : '');
	const emissiveImage = bakedImage(emissivePx, size, { flipY: false });
	if (!emissiveImage.covered) return { error: 'its baked light drew nothing' };
	const emissive = { map: strength > 0 ? textureOf(emissiveImage, { flipY: false, srgb: true, name: name + ' baked light' }) : null, strength };
	const aoTex = aoPx ? textureOf(bakedImage(aoPx, size, { flipY: false }), { flipY: false, srgb: false, name: name + ' baked AO' }) : null;
	return { emissive, ao: aoTex };
}

/** a frame's breath between objects, so the progress row paints and Cancel can land */
const breathe = () => new Promise((r) => setTimeout(r, 0));

/**
 * Bake every slot under the roots that needs it. Reads the scene; writes nothing to it.
 * @param {any[]} roots
 * @param {{size?: number, signal?: AbortSignal, onProgress?: (done: number, total: number) => void}} [opts]
 * @returns {Promise<{patch: Map<any, {material: any}>, baked: number, skipped: {name: string, why: string}[], cancelled?: boolean, refused?: string}>}
 */
export async function bakeLooksForExport(roots, opts = {}) {
	/** @type {Map<any, {material: any}>} */
	const patch = new Map();
	/** @type {{name: string, why: string}[]} */
	const skipped = [];
	const targets = lookBakeTargets(roots);
	if (!targets.length) return { patch, baked: 0, skipped };
	if (!bakeDesktop()) return { patch, baked: 0, skipped, refused: LOOK_BAKE_DESKTOP_ONLY };
	/** @type {any} */
	const renderer = get(globalRenderer);
	const size = bakeSizeFor(lookBakeSize(opts.size), renderer?.capabilities?.maxTextureSize, LOOK_BAKE_MAX);
	/** @type {Map<any, any[] | any>} mesh -> its export material(s) */
	const out = new Map();
	const bakedMeshes = new Set();
	const failed = new Set();
	for (let i = 0; i < targets.length; i++) {
		if (opts.signal?.aborted) return { patch: new Map(), baked: 0, skipped, cancelled: true };
		opts.onProgress?.(i, targets.length);
		await breathe();
		if (opts.signal?.aborted) return { patch: new Map(), baked: 0, skipped, cancelled: true };
		const t = targets[i];
		const name = t.mesh.name || 'Unnamed';
		/** @param {string} why */
		const skip = (why) => {
			if (!failed.has(t.mesh)) skipped.push({ name: name + (t.multi ? ' (slot ' + t.slot + ')' : ''), why });
			failed.add(t.mesh);
		};
		if (!t.mesh.geometry.attributes?.uv) {
			skip(LOOK_BAKE_NO_UV);
			continue;
		}
		/** @type {any} */
		let base = t.light && !t.shader ? t.light : materialAt(t.mesh, t.slot);
		let albedo = null;
		if (t.shader) {
			const target = bakeTarget(t.mesh.uuid, t.slot);
			if ('error' in target) {
				skip(lowerFirst(target.error));
				continue;
			}
			base = target.own;
			const image = renderBake(target, size, LOOK_BAKE_MAX);
			if ('error' in image) {
				skip(lowerFirst(image.error));
				continue;
			}
			albedo = textureOf(image, { flipY: image.flipY, srgb: true, name: name + ' baked shader' });
		}
		/** @type {any} */
		let lightOut = null;
		if (t.light) {
			lightOut = renderLight(t, t.light, albedo ?? base.map ?? null, base, size);
			if ('error' in lightOut) {
				skip(lightOut.error);
				continue;
			}
		}
		const copy = copyOf(base);
		const fields = exportMaterialFields({
			albedo,
			emissive: lightOut?.emissive ?? null,
			ao: lightOut?.ao ?? null,
			aoIntensity: t.light?.aoMapIntensity,
			bakedAo: !!(t.light && isBakeTexture(t.light.aoMap))
		});
		for (const [k, v] of Object.entries(fields)) {
			if (k === 'emissive') copy.emissive?.setRGB?.(v[0], v[1], v[2], THREE.LinearSRGBColorSpace);
			else if (k in copy || k === 'lightMap') copy[k] = v;
		}
		if (isBakeTexture(copy.aoMap)) copy.aoMap = null; // never the atlas
		copy.needsUpdate = true;
		if (t.multi) {
			const list = out.get(t.mesh) ?? t.mesh.material.map((/** @type {any} */ m, /** @type {number} */ s) => materialAt(t.mesh, s) ?? m);
			list[t.slot] = copy;
			out.set(t.mesh, list);
		} else out.set(t.mesh, copy);
		bakedMeshes.add(t.mesh);
	}
	for (const [mesh, material] of out) patch.set(mesh, { material });
	return { patch, baked: bakedMeshes.size, skipped };
}

/** @param {string} s */
const lowerFirst = (s) => (s ? s[0].toLowerCase() + s.slice(1) : s);

/** the last run's outcome, for the suite and the docs measurement (LOCAL) @type {any} */
export let lastLookBake = null;

/**
 * The export's step: one progress row with Cancel, the bake, then the summary line. Resolves the material patch
 * for the export view, or null when the person cancelled (the export then stops: no file).
 * @param {any[]} roots @param {{size?: number}} [opts]
 * @returns {Promise<Map<any, {material: any}> | null>}
 */
export async function runLookBake(roots, opts = {}) {
	const progressId = 'gltf-look-bake';
	const controller = new AbortController();
	let shown = false;
	try {
		const r = await bakeLooksForExport(roots, {
			size: opts.size,
			signal: controller.signal,
			onProgress: (done, total) => {
				shown = true;
				showInfoToast(progressId, lookBakeProgress(done, total), [{ label: 'Cancel', action: () => controller.abort() }], () => controller.abort(), true);
			}
		});
		lastLookBake = { baked: r.baked, skipped: r.skipped, cancelled: !!r.cancelled, refused: r.refused ?? null, size: opts.size ?? null };
		if (r.cancelled) {
			showToast('Export cancelled: no file was made.');
			return null;
		}
		if (r.refused) showToast(r.refused);
		else {
			const line = lookBakeSummary(r);
			if (line) showToast(line);
		}
		return r.patch;
	} finally {
		if (shown) dismissToastById(progressId);
	}
}
