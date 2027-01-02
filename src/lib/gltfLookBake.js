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
import { bakeDesktop, bakeTarget, renderBake, BAKE_NOT_IN_CINEMATIC } from './shaderBake.js';
import { mainContextReleased } from './render/view.js';
import { isShaderDriven } from './shaderGraph.js';
import { slotIdsOf, ownMaterialsOf } from './slotDraw.js';
import { materialAt } from './materialsHandler.js';
import { selectionTintOriginals } from './objectActions';
import { createRenderTarget, readPixelsSync } from './render/renderTargets.js';
import { looksBack } from './parkHooks.js';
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

/**
 * The emissive a mesh has under the selection set's tint (the tint is a selection look, parked for every export),
 * or null when it is not tinted. @param {any} mesh @returns {number | null}
 */
function untintedEmissive(mesh) {
	for (let o = mesh; o; o = o.parent) {
		const original = selectionTintOriginals(o.uuid);
		if (original && original[mesh.uuid] !== undefined) return original[mesh.uuid];
	}
	return null;
}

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
 * The light pass: draws the mesh in the bake's own layout (`tpBakeLayout`: the light atlas island of this mesh,
 * scaled to fill the square; unlike UV0 it never overlaps, so every face keeps its own light). mode 0 = the baked
 * light as emissive (encoded e / (1 + e)), mode 1 = the bake's AO (its R channel as it is). The material's own
 * maps are read on their own channels.
 * @param {{map: any, light: any, ao: any, aoOnBake: boolean, emissiveMap: any}} maps
 */
function lightPassMaterial(maps) {
	/** @param {any} tex */
	const own = (tex) => uvName(tex?.channel ?? 0);
	const ownAttrs = [maps.map, maps.emissiveMap, maps.aoOnBake ? null : maps.ao].filter(Boolean).map(own);
	const attrs = [...new Set(['tpBakeLayout', 'tpBakeAtlas', ...ownAttrs])];
	const aoUv = maps.aoOnBake ? 'tpBakeAtlas' : own(maps.ao);
	return new THREE.RawShaderMaterial({
		glslVersion: THREE.GLSL3,
		vertexShader: `precision highp float;
${attrs.map((a) => 'in vec2 ' + a + ';').join('\n')}
uniform mat3 mapT, lightT, aoT, emT;
out vec2 vMap, vLight, vAo, vEm;
void main() {
	vMap = (mapT * vec3(${maps.map ? own(maps.map) : 'tpBakeLayout'}, 1.0)).xy;
	vLight = (lightT * vec3(tpBakeAtlas, 1.0)).xy;
	vAo = (aoT * vec3(${maps.ao ? aoUv : 'tpBakeLayout'}, 1.0)).xy;
	vEm = (emT * vec3(${maps.emissiveMap ? own(maps.emissiveMap) : 'tpBakeLayout'}, 1.0)).xy;
	gl_Position = vec4(tpBakeLayout * 2.0 - 1.0, 0.0, 1.0);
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

/** a geometry that shares the live one's buffers (index, groups, every attribute) @param {any} g */
function shallowGeometry(g) {
	const c = new THREE.BufferGeometry();
	for (const name in g.attributes) c.setAttribute(name, g.attributes[name]);
	for (const name in g.morphAttributes) c.morphAttributes[name] = g.morphAttributes[name];
	c.morphTargetsRelative = g.morphTargetsRelative;
	if (g.index) c.setIndex(g.index);
	for (const group of g.groups) c.addGroup(group.start, group.count, group.materialIndex);
	c.name = g.name;
	c.userData = g.userData;
	if (g.boundingBox) c.boundingBox = g.boundingBox.clone();
	if (g.boundingSphere) c.boundingSphere = g.boundingSphere.clone();
	return c;
}

/**
 * The bake layout of one mesh, once per mesh: its light atlas island scaled to fill 0..1 (aspect kept), drawn into
 * by the light pass and written to the file as the copy's next free UV set (uv1 when the mesh has none).
 * @param {any} mesh @param {any} light the light map texture (its channel = the atlas UV attribute)
 * @returns {{error: string} | {draw: any, file: any, channel: number}}
 */
function bakeLayoutOf(mesh, light) {
	const g = mesh.geometry;
	const atlasName = uvName(light.channel ?? 0);
	const atlas = g.attributes[atlasName];
	if (!atlas || atlas.itemSize !== 2) return { error: 'its baked light could not be read' };
	let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
	for (let i = 0; i < atlas.count; i++) {
		const u = atlas.getX(i), v = atlas.getY(i);
		if (u < minU) minU = u;
		if (u > maxU) maxU = u;
		if (v < minV) minV = v;
		if (v > maxV) maxV = v;
	}
	const span = Math.max(maxU - minU, maxV - minV);
	if (!(span > 0)) return { error: 'its baked light could not be read' };
	const layout = new Float32Array(atlas.count * 2);
	for (let i = 0; i < atlas.count; i++) {
		layout[i * 2] = (atlas.getX(i) - minU) / span;
		layout[i * 2 + 1] = (atlas.getY(i) - minV) / span;
	}
	let channel = 1;
	while (channel < 3 && g.attributes[uvName(channel)] && uvName(channel) !== atlasName) channel++;
	if (g.attributes[uvName(channel)] && uvName(channel) !== atlasName) return { error: 'it has no free UV set for the baked light' };
	const draw = shallowGeometry(g);
	draw.setAttribute('tpBakeLayout', new THREE.BufferAttribute(layout, 2));
	draw.setAttribute('tpBakeAtlas', atlas);
	const file = shallowGeometry(g);
	// the atlas UV is the scene's runtime decoration: the file carries the layout instead
	file.deleteAttribute(atlasName);
	file.setAttribute(uvName(channel), new THREE.BufferAttribute(layout, 2));
	return { draw, file, channel };
}

/**
 * Draw the light pass for one slot. `lit` = the live material with the bake maps; `albedo` = the colour the file
 * will carry (the shader bake's texture, else the material's own map).
 * @param {{mesh: any, slot: number, multi: boolean}} t @param {any} lit @param {any} albedo @param {any} base
 * @param {{draw: any, channel: number}} layout @param {number} size
 * @returns {{error: string} | {emissive: {map: any, strength: number}, ao: any}}
 */
function renderLight(t, lit, albedo, base, layout, size) {
	/** @type {any} */
	const renderer = get(globalRenderer);
	if (!renderer?.readRenderTargetPixels) return { error: 'baking needs the 3D view' };
	if (mainContextReleased()) return { error: BAKE_NOT_IN_CINEMATIC };
	const light = lit.lightMap;
	const aoOnBake = isBakeTexture(lit.aoMap);
	// a material with its own AO keeps it, and that AO also scales the baked light (three's aomap does)
	const ao = lit.aoMap ?? null;
	for (const tex of [albedo, base.emissiveMap, aoOnBake ? null : ao])
		if (tex && !t.mesh.geometry.attributes[uvName(tex.channel ?? 0)]) return { error: 'its baked light could not be read' };
	const material = lightPassMaterial({ map: albedo, light, ao, aoOnBake, emissiveMap: base.emissiveMap });
	const u = material.uniforms;
	u.color.value.copy(base.color ?? new THREE.Color(1, 1, 1));
	const untinted = base === t.mesh.material ? untintedEmissive(t.mesh) : null;
	if (base.emissive) u.emissive.value.copy(base.emissive);
	if (untinted !== null) u.emissive.value.setHex(untinted);
	u.emissive.value.multiplyScalar(base.emissiveIntensity ?? 1);
	u.lightI.value = lit.lightMapIntensity ?? 1;
	u.aoI.value = lit.aoMapIntensity ?? 1;
	u.diffuseK.value = 1 - Math.min(1, Math.max(0, base.metalness ?? 0));
	/** @type {any} */
	let materials = material;
	if (t.multi) {
		materials = new Array(t.mesh.material.length);
		materials[t.slot] = material;
	}
	const mesh = new THREE.Mesh(layout.draw, materials);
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
		aoPx = aoOnBake ? draw(1) : null;
	} finally {
		renderer.setRenderTarget(before.target);
		renderer.autoClear = before.autoClear;
		renderer.setClearColor(before.color, before.alpha);
		target.dispose();
		material.dispose();
	}
	let peak = 0;
	for (let i = 0; i < emissivePx.length; i += 4) if (emissivePx[i + 3]) peak = Math.max(peak, emissivePx[i], emissivePx[i + 1], emissivePx[i + 2]);
	const { strength } = decodeEmissive(emissivePx);
	lightDebug.push({ name: t.mesh.name, ch: light.channel, out: layout.channel, lightI: u.lightI.value, diffuseK: u.diffuseK.value, ao: !!ao, peak, strength, size });
	const name = (t.mesh.name || 'object') + (t.multi ? ' slot ' + t.slot : '');
	const emissiveImage = bakedImage(emissivePx, size, { flipY: false });
	if (!emissiveImage.covered) return { error: 'its baked light drew nothing' };
	/** @param {any} tex */
	const onLayout = (tex) => {
		if (tex) tex.channel = layout.channel;
		return tex;
	};
	const emissive = { map: strength > 0 ? onLayout(textureOf(emissiveImage, { flipY: false, srgb: true, name: name + ' baked light' })) : null, strength };
	const aoTex = aoPx ? onLayout(textureOf(bakedImage(aoPx, size, { flipY: false }), { flipY: false, srgb: false, name: name + ' baked AO' })) : null;
	return { emissive, ao: aoTex };
}

/** what each light pass saw (the suite and a bug report read it through lastLookBake) @type {any[]} */
const lightDebug = [];

/** a breath between objects, so the progress row paints and Cancel can land; an autosave that began meanwhile has the baked
 * light off the objects until it is written */
const breathe = () => looksBack();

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
	await breathe();
	const targets = lookBakeTargets(roots);
	if (!targets.length) return { patch, baked: 0, skipped };
	if (!bakeDesktop()) return { patch, baked: 0, skipped, refused: LOOK_BAKE_DESKTOP_ONLY };
	/** @type {any} */
	const renderer = get(globalRenderer);
	const size = bakeSizeFor(lookBakeSize(opts.size), renderer?.capabilities?.maxTextureSize, LOOK_BAKE_MAX);
	/** @type {Map<any, any[] | any>} mesh -> its export material(s) */
	const out = new Map();
	const bakedMeshes = new Set();
	/** @type {Map<any, any>} mesh -> its bake layout (the light pass draws in it; the file carries it) */
	const layouts = new Map();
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
		/** @type {any} */
		let base = t.light && !t.shader ? t.light : materialAt(t.mesh, t.slot);
		// the shader colour and a colour map live in UV0; baked light alone has its own layout
		if (!t.mesh.geometry.attributes?.uv && (t.shader || base?.map)) {
			skip(LOOK_BAKE_NO_UV);
			continue;
		}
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
			let layout = layouts.get(t.mesh);
			if (!layout) layouts.set(t.mesh, (layout = bakeLayoutOf(t.mesh, t.light.lightMap)));
			if ('error' in layout) {
				skip(layout.error);
				continue;
			}
			lightOut = renderLight(t, t.light, albedo ?? base.map ?? null, base, layout, size);
			if ('error' in lightOut) {
				skip(lightOut.error);
				continue;
			}
		}
		const copy = copyOf(base);
		const untinted = base === t.mesh.material ? untintedEmissive(t.mesh) : null;
		if (untinted !== null) copy.emissive?.setHex(untinted);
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
	for (const [mesh, material] of out) {
		const layout = layouts.get(mesh);
		// the draw geometry shares the live buffers: dropped, never disposed (a dispose frees the live mesh's GPU buffers)
		patch.set(mesh, layout && !('error' in layout) ? { material, geometry: layout.file } : { material });
	}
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
		lastLookBake = { light: lightDebug.splice(0), baked: r.baked, skipped: r.skipped, cancelled: !!r.cancelled, refused: r.refused ?? null, size: opts.size ?? null };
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
